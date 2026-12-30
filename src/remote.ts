/**
 * Host 侧 HTTP API 路由（UI↔Host 通道，v0.5 树模型）。
 *
 * 使用宿主 connection.fetch.register({ path, methods, requestBody:'buffered', fetch })，路径位于
 * /api 前缀下，走宿主同一套 Host/Origin/认证栅栏。
 * 客户端以 fetch('api/wugu.board', { method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify({ action, payload }) }) 调用。
 *
 * 全部 action 都是“用户 UI 动作”；Agent 工具不经过这里（见 tools.ts）。
 * 板结构管理（共享板/指定/连接/断开）与物理删除 deleteNode 只在此暴露给 UI，不注册为 Agent 工具。
 */
import type { ApiResult, WuguConfig } from './types.js'
import type { BoardRowRaw } from './nodes.js'
import type { WuguBoardService } from './service.js'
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
  return hint
}

/** 取当前调用者（HTTP 请求是用户 UI 动作：actor='user'；带 sessionId）。 */
function actorOf(p: any): { actor: string; sessionId: string | null } {
  return { actor: 'user', sessionId: typeof p?.sessionId === 'string' && p.sessionId.length > 0 ? p.sessionId : null }
}

export function buildHandlers(service: WuguBoardService): Record<string, Handler> {
  const h: Record<string, Handler> = {
    // ---------------- 只读 ----------------
    boards: (p: any) => {
      const ws = resolveHint(service, p)
      return {
        boards: service.allBoardsOf(ws, p?.includeArchived === true),
        sharedBoards: p?.manage === true ? service.listSharedBoards() : undefined,
      }
    },
    boardItems: (p: any) => {
      const ws = resolveHint(service, p)
      return service.listBoardItemsView(ws, p?.boardId ?? null, { includeArchived: p?.includeArchived === true, includeTerminal: p?.includeTerminal === true })
    },
    item: (p: any) => {
      const ws = resolveHint(service, p)
      return service.getNode(ws, p.id, { includeArchived: p?.includeArchived === true })
    },
    events: (p: any) => {
      const ws = resolveHint(service, p)
      return service.eventsSince(ws, Number(p?.sinceSeq) || 0)
    },
    workspaces: () => service.listWorkspacesInfo(),
    migrations: () => service.listMigrations(),
    cursor: () => ({ seq: service.maxEventSeq() }),

    // ---------------- 暂时禁用（工作区级 / 会话级） ----------------
    disabledState: (p: any) => disabledStateFor(service, p),
    setWorkspaceDisabled: (p: any) => {
      const ws = resolveHint(service, p)
      const disabled = p?.disabled !== false
      service.setWorkspaceDisabled(ws, disabled)
      return disabledStateFor(service, { workspaceHint: ws, sessionId: p?.sessionId ?? null })
    },
    setSessionDisabled: (p: any) => {
      const ws = resolveHint(service, p)
      const sid = typeof p?.sessionId === 'string' && p.sessionId.length > 0 ? p.sessionId : ''
      if (!sid) throw new Error('缺少 sessionId（请从会话页面打开看板）')
      const disabled = p?.disabled !== false
      service.setSessionDisabled(sid, disabled)
      if (disabled) {
        try { service.resetSessionRuntime(sid) } catch { /* ignore */ }
      }
      return disabledStateFor(service, { workspaceHint: ws, sessionId: sid })
    },

    // ---------------- 节点读写（用户 UI 动作，actor='user'） ----------------
    addItem: (p: any) => {
      const ws = resolveHint(service, p)
      const a = actorOf(p)
      return service.withActor(a, () => service.addNode(ws, {
        boardRef: p.boardId ?? p.boardRef ?? null,
        parentId: p.parentId ?? null,
        kind: p.kind,
        title: p.title,
        body: p.body,
        status: p.status ?? undefined,
        tags: p.tags,
        pinned: p.pinned,
        refs: p.refs,
      }, a))
    },
    updateItem: (p: any) => {
      const ws = resolveHint(service, p)
      const a = actorOf(p)
      return service.withActor(a, () => service.updateNode(ws, {
        id: p.id,
        title: p.title,
        body: p.body,
        append: p.append,
        tags: p.tags,
        kind: p.kind,
        status: p.status,
        pinned: p.pinned,
        refs: p.refs,
        version: p.version,
        expectedVersion: p.expectedVersion,
        base: p.base,
        mode: p.mode,
      }, a))
    },
    archiveItem: (p: any) => {
      const ws = resolveHint(service, p)
      const a = actorOf(p)
      return service.withActor(a, () => service.archiveNode(ws, p.id, p.restore === true, { version: p.version ?? p.expectedVersion }, a))
    },
    /** 只读：某节点的直接子条目（分页） */
    children: (p: any) => {
      const ws = resolveHint(service, p)
      return service.listChildren(ws, p.parentId, { includeArchived: p?.includeArchived === true, limit: p?.limit, offset: p?.offset })
    },

    // ---------------- 树操作（UI） ----------------
    statusItem: (p: any) => {
      const ws = resolveHint(service, p)
      const a = actorOf(p)
      return service.withActor(a, () => service.setStatus(ws, p.id, p.status, { expectedVersion: p.expectedVersion ?? p.version, baseStatus: p.baseStatus }, a))
    },
    pinItem: (p: any) => {
      const ws = resolveHint(service, p)
      const a = actorOf(p)
      return service.withActor(a, () => service.pinNode(ws, p.id, p.pinned === true, { expectedVersion: p.expectedVersion ?? p.version }, a))
    },
    moveItem: (p: any) => {
      const ws = resolveHint(service, p)
      const a = actorOf(p)
      return service.withActor(a, () => service.moveNode(ws, {
        id: p.id, parentId: p.parentId, index: p.index, sortOrder: p.sortOrder,
        expectedVersion: p.expectedVersion ?? p.version, basePlace: p.basePlace,
      }, a))
    },
    deletionPreview: (p: any) => {
      const ws = resolveHint(service, p)
      return service.deletionPreview(ws, p.id)
    },
    /** 物理删除：仅 UI 二次确认后调用；不可恢复。 */
    deleteItem: (p: any) => {
      const ws = resolveHint(service, p)
      const a = actorOf(p)
      return service.withActor(a, () => service.deleteNode(ws, p.id, { version: p.version ?? p.expectedVersion }, a))
    },
    /** 历史查询（按节点/主题/看板，分页） */
    history: (p: any) => {
      const ws = resolveHint(service, p)
      if (p?.id) return service.historyOfNode(ws, p.id, { limit: p.limit, cursor: p.cursor })
      return service.queryHistory(ws, {
        id: p?.id, rootId: p?.rootId, board: p?.board ?? p?.boardId, op: p?.op, field: p?.field, by: p?.by,
        limit: p?.limit, cursor: p?.cursor,
      })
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
  return h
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
    return Response.json({ ok: false, error } satisfies ApiResult<never>, { status: error.code === 'internal' ? 500 : 200, headers: { 'cache-control': 'no-store' } })
  }
}

export type { BoardRowRaw, WuguConfig }
