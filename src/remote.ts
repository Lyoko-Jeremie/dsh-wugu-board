/**
 * Host 侧 HTTP API 路由（UI↔Host 通道）。
 *
 * 使用宿主 connection.fetch.register({ path, methods, requestBody:'buffered', fetch })，路径位于
 * /api 前缀下，走宿主同一套 Host/Origin/认证栅栏（第三方插件可复用的公开路由机制）。
 * 客户端以 fetch('api/wugu.board', { method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify({ action, payload }) }) 调用。
 *
 * 全部 action 都是“用户 UI 动作”；Agent 工具不经过这里（见 tools.ts）。
 */
import type { ApiResult } from './types.js'
import { WuguBoardService } from './service.js'
import { toErrorInfo } from './errors.js'

export const WUGU_API_PATH = '/api/wugu.board'

/** 禁用状态快照：给 UI 面板显示「当前工作区 / 当前对话」的禁用状态。 */
export function disabledStateFor(service: WuguBoardService, p: any): { workspaceHint: string; sessionId: string | null; workspaceDisabled: boolean; sessionDisabled: boolean; disabled: boolean; scope: 'workspace' | 'session' | null } {
  const ws = resolveHint(service, p)
  const sid = typeof p?.sessionId === 'string' && p.sessionId.length > 0 ? p.sessionId : null
  const st = service.disabledState(ws, sid ?? '')
  return { workspaceHint: ws, sessionId: sid, ...st }
}

export interface WuguRouteAction {
  action: string
  payload?: Record<string, unknown>
}

type Handler = (payload: any) => unknown | Promise<unknown>

/** 把 UI 上报的工作区提示（WorkspaceId / path:/<cwd> / session:<id>）解析成稳定 workspaceId。 */
function resolveHint(service: WuguBoardService, p: any): string {
  const hint = p?.workspaceHint ?? p?.workspaceId
  if (typeof hint !== 'string' || hint.length === 0) {
    throw new Error('缺少 workspaceHint（请从会话页面打开看板）')
  }
  if (hint.startsWith('path:')) return service.resolveWorkspaceId({ cwd: hint.slice(5) })
  if (hint.startsWith('session:')) return service.resolveWorkspaceId({ sessionId: hint.slice(8) })
  // WorkspaceId 原样使用（需确认存在；不存在时回落为未知工作区）
  return hint
}

export function buildHandlers(service: WuguBoardService): Record<string, Handler> {
  return {
    // ---------------- 只读 ----------------
    /** 工作区可用板列表 + 共享板（管理视图给 manage=true 时返回全部共享板） */
    boards: (p: any) => {
      const ws = resolveHint(service, p)
      return {
        boards: service.allBoardsOf(ws, p?.includeArchived === true),
        sharedBoards: p?.manage === true ? service.listSharedBoards() : undefined,
      }
    },
    /** 某板全部条目 */
    boardItems: (p: any) => {
      const ws = resolveHint(service, p)
      return service.listBoardItemsView(ws, p?.boardId ?? null, { includeArchived: p?.includeArchived === true })
    },
    /** 单条详情 */
    item: (p: any) => {
      const ws = resolveHint(service, p)
      return service.getItem(ws, p.id, { includeArchived: p?.includeArchived === true })
    },
    /** 增量事件（轮询） */
    events: (p: any) => {
      const ws = resolveHint(service, p)
      return service.eventsSince(ws, Number(p?.sinceSeq) || 0)
    },
    /** 管理视图：工作区列表（主看板/连接组/指定共享板） */
    workspaces: () => service.listWorkspacesInfo(),
    /** 管理视图：迁移日志 */
    migrations: () => service.listMigrations(),
    /** 当前事件序号（轮询初始化） */
    cursor: () => ({ seq: service.maxEventSeq() }),

    // ---------------- 暂时禁用（工作区级 / 会话级） ----------------
    /** 禁用状态快照 */
    disabledState: (p: any) => disabledStateFor(service, p),
    /** 暂时禁用 / 恢复当前工作区 */
    setWorkspaceDisabled: (p: any) => {
      const ws = resolveHint(service, p)
      const disabled = p?.disabled !== false
      service.setWorkspaceDisabled(ws, disabled)
      return disabledStateFor(service, { workspaceHint: ws, sessionId: p?.sessionId ?? null })
    },
    /** 暂时禁用 / 恢复当前对话（会话级） */
    setSessionDisabled: (p: any) => {
      const ws = resolveHint(service, p)
      const sid = typeof p?.sessionId === 'string' && p.sessionId.length > 0 ? p.sessionId : ''
      if (!sid) throw new Error('缺少 sessionId（请从会话页面打开看板）')
      const disabled = p?.disabled !== false
      service.setSessionDisabled(sid, disabled)
      if (disabled) {
        // 禁用时清空该会话的懒注入去重与置顶游标：恢复后重新开始
        try { service.resetSessionRuntime(sid) } catch { /* ignore */ }
      }
      return disabledStateFor(service, { workspaceHint: ws, sessionId: sid })
    },

    // ---------------- 条目写入（用户 UI 动作，createdBy='user'） ----------------
    addItem: (p: any) => {
      const ws = resolveHint(service, p)
      return service.addItem(ws, {
        boardRef: p.boardId ?? null,
        category: p.category,
        title: p.title,
        body: p.body,
        status: p.status,
        tags: p.tags,
        pinned: p.pinned,
        refs: p.refs,
      }, { createdBy: 'user', sessionId: p.sessionId ?? null })
    },
    updateItem: (p: any) => {
      const ws = resolveHint(service, p)
      return service.updateItem(ws, {
        id: p.id,
        title: p.title,
        body: p.body,
        tags: p.tags,
        status: p.status,
        category: p.category,
        pinned: p.pinned,
        refs: p.refs,
        version: p.version,
      }, { actor: 'user', sessionId: p.sessionId ?? null })
    },
    archiveItem: (p: any) => {
      const ws = resolveHint(service, p)
      return service.archiveItem(ws, p.id, p.restore === true, { actor: 'user', sessionId: p.sessionId ?? null }, p.version)
    },

    // ---------------- 板结构管理（仅 UI） ----------------
    createSharedBoard: (p: { name: string }) => service.createSharedBoard(p.name),
    renameBoard: (p: { boardId: string; name: string }) => service.renameBoard(p.boardId, p.name),
    archiveBoard: (p: { boardId: string; restore?: boolean }) => service.archiveBoard(p.boardId, p.restore === true),
    assignShared: (p: { boardId: string; workspaceId: string }) => service.attachShared(p.boardId, p.workspaceId),
    unassignShared: (p: { boardId: string; workspaceId: string }) => service.detachShared(p.boardId, p.workspaceId),
    connectWorkspaces: (p: { workspaceIds: string[]; targetName?: string }) => service.connectWorkspaces(p.workspaceIds.map(String), { targetName: p.targetName }),
    disconnectWorkspace: (p: { workspaceId: string; moveOut?: boolean }) => service.disconnectWorkspace(p.workspaceId, { moveOut: p.moveOut !== false }),
  }
}

export async function handleWuguApi(service: WuguBoardService, handlers: Record<string, Handler>, request: Request): Promise<Response> {
  try {
    if (request.method !== 'POST') {
      return Response.json({ ok: false, error: { code: 'bad-request', message: 'method not allowed' } } satisfies ApiResult<never>, { status: 405 })
    }
    let body: WuguRouteAction
    try {
      body = (await request.json()) as WuguRouteAction
    } catch {
      return Response.json({ ok: false, error: { code: 'bad-request', message: '无效的 JSON 请求体' } } satisfies ApiResult<never>, { status: 400 })
    }
    if (!body || typeof body.action !== 'string') {
      return Response.json({ ok: false, error: { code: 'bad-request', message: '缺少 action' } } satisfies ApiResult<never>, { status: 400 })
    }
    const handler = handlers[body.action]
    if (handler === undefined) {
      return Response.json({ ok: false, error: { code: 'bad-request', message: `未知 action：${body.action}` } } satisfies ApiResult<never>, { status: 404 })
    }
    const payload = body.payload ?? {}
    const value = await handler(payload)
    return Response.json({ ok: true, value } satisfies ApiResult<unknown>, { headers: { 'cache-control': 'no-store' } })
  } catch (e) {
    const error = toErrorInfo(e)
    const status = error.code === 'conflict' || error.code === 'busy' ? 200 : error.code === 'internal' ? 500 : 400
    // 业务错误统一 200 返回 {ok:false,error}，方便客户端读取；内部错误 500
    return Response.json({ ok: false, error } satisfies ApiResult<never>, { status: error.code === 'internal' ? 500 : 200, headers: { 'cache-control': 'no-store' } })
  }
}
