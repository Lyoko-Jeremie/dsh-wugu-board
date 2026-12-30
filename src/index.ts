/**
 * dsh-wugu-board Host 入口：
 *  解析配置 → 打开/创建双库 → WuguBoardService → 注册工具 / 静态 guide /
 *  agent/pre-step 注入 / compaction 清理 / HTTP API 路由 / 定时 relay。
 *  全部资源用 ctx.effect 托管，插件卸载/重载时清理。
 */
import z from '@deepseek-ai/schemastery'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { DatabaseRouter } from './router.js'
import { WuguBoardService, type HostBridge } from './service.js'
import { registerWuguTools } from './tools.js'
import { injectIntoTurn, SYSTEM_GUIDE } from './inject.js'
import { buildHandlers, handleWuguApi, WUGU_API_PATH } from './remote.js'
import { relayAll } from './relay.js'
import type { WuguConfig } from './types.js'

export const name = 'dsh-wugu-board'
export const inject = ['tools'] as const

/** 默认全局库路径：$DSH_HOME/storages/wugu-board/global.sqlite */
export function defaultGlobalDbPath(): string {
  const home = process.env.DSH_HOME || join(homedir(), '.dsh')
  return join(home, 'storages', 'wugu-board', 'global.sqlite')
}

export const Config = z.object({
  globalDbPath: z.string().description('全局库路径（默认 $DSH_HOME/storages/wugu-board/global.sqlite）'),
  projectDirName: z.string().default('.dsh-wugu-board').description('项目工作区内的看板目录名'),
  lazyInject: z.object({
    enabled: z.boolean().default(true),
    topK: z.number().default(2),
    maxChars: z.number().default(200),
    pinnedBoost: z.number().default(1.5),
    includeTerminal: z.boolean().default(false),
    maxEntries: z.number().default(-1),
  }).default({}),
  pinnedNotices: z.object({
    enabled: z.boolean().default(true),
    includeTitle: z.boolean().default(false),
    maxItemsListed: z.number().default(5),
    replayAfterCompaction: z.boolean().default(false),
  }).default({}),
  quote: z.object({
    maxCharsPerItem: z.number().default(4000),
    maxBytes: z.number().default(8192),
  }).default({}),
  refresh: z.object({
    pollSeconds: z.number().default(10),
  }).default({}),
  boards: z.object({
    maxPinned: z.number().default(0),
  }).default({}),
})

type RawConfig = Partial<{
  globalDbPath: string
  projectDirName: string
  lazyInject: Partial<WuguConfig['lazyInject']>
  pinnedNotices: Partial<WuguConfig['pinnedNotices']>
  quote: Partial<WuguConfig['quote']>
  refresh: Partial<WuguConfig['refresh']>
  boards: Partial<WuguConfig['boards']>
}>

export function resolveConfig(raw: RawConfig = {}): WuguConfig {
  return {
    globalDbPath: raw.globalDbPath || defaultGlobalDbPath(),
    projectDirName: raw.projectDirName || '.dsh-wugu-board',
    lazyInject: {
      enabled: raw.lazyInject?.enabled !== false,
      topK: numOr(raw.lazyInject?.topK, 2),
      maxChars: numOr(raw.lazyInject?.maxChars, 200),
      pinnedBoost: numOr(raw.lazyInject?.pinnedBoost, 1.5),
      includeTerminal: raw.lazyInject?.includeTerminal === true,
      maxEntries: numOr(raw.lazyInject?.maxEntries, -1),
    },
    pinnedNotices: {
      enabled: raw.pinnedNotices?.enabled !== false,
      includeTitle: raw.pinnedNotices?.includeTitle === true,
      maxItemsListed: numOr(raw.pinnedNotices?.maxItemsListed, 5),
      replayAfterCompaction: raw.pinnedNotices?.replayAfterCompaction === true,
    },
    quote: {
      maxCharsPerItem: numOr(raw.quote?.maxCharsPerItem, 4000),
      maxBytes: numOr(raw.quote?.maxBytes, 8192),
    },
    refresh: { pollSeconds: numOr(raw.refresh?.pollSeconds, 10) },
    boards: { maxPinned: numOr(raw.boards?.maxPinned, 0) },
  }
}

function numOr(v: unknown, d: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : d
}

export interface WuguHostContext {
  tools?: { register: (t: Record<string, unknown>) => unknown }
  connection?: { fetch: { register: (route: { path: string; methods: string[]; requestBody: 'buffered'; fetch: (req: Request) => Promise<Response> }) => unknown } }
  get?: (name: string) => unknown
  on: (event: string, handler: (...args: any[]) => any) => unknown
  effect: (fn: () => unknown, label?: string) => unknown
  logger?: { info?: (...a: unknown[]) => void; warn?: (...a: unknown[]) => void }
  systemPrompt?: { section: (s: { name: string; order: number; text: string }) => unknown }
}

export function apply(ctx: WuguHostContext, rawConfig: RawConfig = {}): void {
  const config = resolveConfig(rawConfig)
  const router = new DatabaseRouter(config.globalDbPath, join(config.globalDbPath, '..', 'projects'))
  // 注：fallbackDir 指向 $DSH_HOME/storages/wugu-board/projects（global.sqlite 的兄弟目录）
  const bridge: HostBridge = {
    listWorkspaces: () => {
      const reg = ctx.get?.('workspaceRegistry') as { list?: () => Array<{ id?: string; workspaceId?: string; path: string; title?: string; sessionIds?: readonly string[] }> } | undefined
      if (!reg || typeof reg.list !== 'function') return []
      try {
        return reg.list().map((w) => ({
          workspaceId: w.id ?? w.workspaceId ?? `path:${w.path}`,
          path: w.path,
          title: w.title ?? w.path,
          sessionIds: w.sessionIds ? [...w.sessionIds] : undefined,
        }))
      } catch {
        return []
      }
    },
    onChanged: () => { /* 本进程事件通知：由客户端轮询/刷新，此处预留 */ },
  }
  const service = new WuguBoardService(router, config, bridge)

  // 恢复被中断的迁移（幂等）
  try { service.resumeMigrations() } catch (e) { ctx.logger?.warn?.('wugu-board: resumeMigrations failed: ' + msg(e)) }

  // 1) 工具
  const disposeTools = registerWuguTools(service, (t) => ctx.tools!.register(t), (sessionId, cwd) => service.resolveWorkspaceId({ sessionId, cwd }))
  ctx.effect(() => () => { for (const d of disposeTools) { try { d() } catch { /* ignore */ } } }, 'wugu-board: tools')

  // 2) 静态 guide（systemPrompt 可选服务，晚就绪时重试）
  let guideTimer: ReturnType<typeof setTimeout> | null = null
  let guideDispose: (() => void) | null = null
  const registerGuide = (attempt: number): void => {
    const svc = (ctx.get?.('systemPrompt') ?? ctx.systemPrompt) as { section?: (s: { name: string; order: number; text: string }) => unknown } | undefined
    if (!svc || typeof svc.section !== 'function') {
      if (attempt < 20) guideTimer = setTimeout(() => registerGuide(attempt + 1), 1000)
      return
    }
    try {
      const d = svc.section({ name: 'wugu-board:guide', order: 131, text: SYSTEM_GUIDE })
      if (typeof d === 'function') guideDispose = d as () => void
    } catch (e) {
      ctx.logger?.warn?.('wugu-board: guide section 注册失败: ' + msg(e))
    }
  }
  registerGuide(0)
  ctx.effect(() => () => {
    if (guideTimer) clearTimeout(guideTimer)
    if (guideDispose) { try { guideDispose() } catch { /* ignore */ } }
  }, 'wugu-board: guide')

  // 3) agent/pre-step：引用 / 懒注入 / 置顶提示
  //    首轮判定按会话持久化的“真实用户消息”计数：历史里不足 1 条（即本轮是首条）
  //    就是首轮；宿主 session 是 append-only 事件流。读不到时退回进程内 Set。
  //    meow-memory 同款口径：session.ownEvents() 优先（fork 继承前缀不计入），
  //    退回 session.events 数组；统计 type=user/message 且 source.kind=user 的帧。
  const firstUserHandled = new Set<string>()
  const sessionEventsOf = (session: any): readonly unknown[] => {
    if (typeof session?.ownEvents === 'function') {
      const evs = session.ownEvents()
      return Array.isArray(evs) ? evs : []
    }
    return Array.isArray(session?.events) ? session.events : []
  }
  ctx.on('agent/pre-step', async (payload: { agent?: any; signal?: { aborted: boolean } }, next: () => Promise<any>) => {
    const decision = await next()
    try {
      if (decision?.kind !== 'enter' || !Array.isArray(decision.messages) ||
          !decision.messages.some((m: { source?: { kind?: string } }) => m.source?.kind === 'user')) return decision
      const sid: string = payload.agent?.session?.header?.id ?? payload.agent?.session?.id ?? ''
      let firstUserTurn = false
      if (!firstUserHandled.has(sid)) {
        firstUserHandled.add(sid)
        let priorUser = 0
        for (const e of sessionEventsOf(payload.agent?.session)) {
          const evt = e as { type?: string; data?: { source?: { kind?: string } } }
          if (evt?.type === 'user/message' && evt.data?.source?.kind === 'user') priorUser++
        }
        firstUserTurn = priorUser === 0
      }
      // 工作区级 / 会话级“暂时禁用”：直接跳过注入（不解析引用、不懒注入、不发置顶提示）。
      const cwdForDisable: string | null = payload.agent?.session?.header?.cwd ?? null
      const disabledWorkspace = service.resolveWorkspaceId({ sessionId: sid, cwd: cwdForDisable })
      if (service.isDisabledFor(disabledWorkspace, sid).disabled) return decision
      const outcome = injectIntoTurn(
        {
          agent: payload.agent,
          decision,
          signal: payload.signal ?? { aborted: false },
          service,
          config,
          workspaceOfSession: (sessionId, cwd) => service.resolveWorkspaceId({ sessionId, cwd }),
          isFirstUserTurn: () => firstUserTurn,
        },
        { hasSeenFirstUser: () => !firstUserTurn },
      )
      if (outcome === null) return decision
      return { ...decision, messages: outcome.messages }
    } catch (e) {
      ctx.logger?.warn?.('wugu-board: pre-step 注入失败（fail-open）: ' + msg(e))
      return decision
    }
  })

  // 4) 会话压缩：清空该会话的懒注入去重（允许压缩后再次命中）。
  //    宿主的压缩事件经 `session/event` 广播：event.type = 'compaction/summary' | 'compaction/start' | 'compaction/end'
  //    （与 meow-memory 一致：compaction/summary 与 compaction/start 时释放已见记录）。
  ctx.on('session/event', (session: { id?: string; header?: { id?: string } } | undefined, event: { type?: string; data?: unknown } | undefined) => {
    const t = event?.type
    if (t !== 'compaction/summary' && t !== 'compaction/start') return
    const sid = session?.id ?? session?.header?.id
    if (typeof sid === 'string' && sid.length > 0) {
      try { service.clearDelivered(sid) } catch { /* ignore */ }
    }
  })

  // 5) HTTP API 路由（UI↔Host）
  const handlers = buildHandlers(service)
  const registerRoute = (scope: WuguHostContext): void => {
    const conn = (scope.get?.('connection') ?? (scope as any).connection) as WuguHostContext['connection'] | undefined
    const fetcher = conn?.fetch
    if (!fetcher || typeof fetcher.register !== 'function') return
    scope.effect(() => fetcher.register({
      path: WUGU_API_PATH,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: (request: Request) => handleWuguApi(service, handlers, request),
    }), 'wugu-board: api route')
  }
  if (typeof (ctx as any).inject === 'function') {
    // 连接服务可能晚于插件就绪：用 ctx.inject 等待它可用后再注册路由。
    ;(ctx as any).inject(['connection'], (scope: WuguHostContext) => registerRoute(scope))
  } else {
    registerRoute(ctx)
  }

  // 6) 定时 relay（项目库 outbox → 全局 events）+ 关闭连接
  const timer = setInterval(() => { try { relayAll(router) } catch { /* ignore */ } }, Math.max(2, config.refresh.pollSeconds) * 1000)
  ctx.effect(() => () => {
    clearInterval(timer)
    try { router.close() } catch { /* ignore */ }
  }, 'wugu-board: lifecycle')
}

function msg(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

export default { name, inject, Config, apply }
export { WuguBoardService, DatabaseRouter, SYSTEM_GUIDE }
export { injectIntoTurn, collectQuoteBlock, buildLazyBlock, buildPinnedNotice, extractText, PLUGIN_KIND } from './inject.js'
export { buildHandlers, handleWuguApi, WUGU_API_PATH } from './remote.js'
export { registerWuguTools } from './tools.js'
