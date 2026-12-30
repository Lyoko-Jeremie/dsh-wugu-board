/**
 * 会话侧注入（方案第 4 节）：
 *  - 静态 guide（system prompt，恒定文本）
 *  - agent/pre-step：手工引用 → 条目详情；懒注入 → 摘要；置顶变更提示 → 极短信号
 *  - 编译压缩（compaction/*）清空该会话的懒注入去重 delivered
 * 全部插入独立 plugin snapshot 消息（不改写真实用户消息）；子代理不注入。
 */
import { boundContextSummary, createUserMessage } from '@deepseek-ai/dsh-llm'
import { QUOTE_BOARD_RE, QUOTE_ITEM_RE, type Item, type WuguConfig } from './types.js'
import { formatLazySummary, rankLazyCandidates } from './keywords.js'
import type { WuguBoardService } from './service.js'

export const PLUGIN_KIND = 'plugin:dsh-wugu-board' as const
export const PLUGIN_SOURCE = { kind: PLUGIN_KIND } as const

type UserMessage = ReturnType<typeof createUserMessage>

function snapshotMessage(sectionName: string, text: string, sections: Array<{ name: string; text: string }>): UserMessage {
  // 注意：MessageSource.kind='plugin:...' 是自定义 producer kind（见 source.ts），
  // 宿主类型 MessageSourceMap 未扩展它，这里断言为 UserMessageSource 保持严格模式可编译。
  const source = {
    ...PLUGIN_SOURCE,
    form: 'snapshot',
    sections: [{ name: '__meta__', text: JSON.stringify({ kind: sectionName }) }, ...sections],
  } as unknown as UserMessage['source']
  return createUserMessage({
    content: [{ type: 'text', text }],
    source,
  })
}

export function extractText(message: { content?: unknown }): string {
  const content = message.content
  if (!Array.isArray(content)) return ''
  let out = ''
  for (const part of content) {
    if (part && typeof part === 'object' && (part as { type?: string }).type === 'text' && typeof (part as { text?: unknown }).text === 'string') {
      out += (part as { text: string }).text
    }
  }
  return out
}

export interface PreStepArgs {
  agent: any
  decision: any
  signal: { aborted: boolean }
  service: WuguBoardService
  config: WuguConfig
  /** 该会话是否已处理过首条真实用户消息（进程内首次判定用） */
  isFirstUserTurn: (sessionId: string) => boolean
  /** 当前会话的工作区 id（由 Host 解析） */
  workspaceOfSession: (sessionId: string, cwd: string | null) => string
}

function categoryLabel(category: string): string {
  return category === 'work' ? '工作' : category === 'issue' ? '问题' : '决议'
}

/** 手工引用文本块：单条详情（带上限）。 */
export function formatQuoteDetail(item: Item, maxChars: number): string {
  const pin = item.pinnedAt !== null ? '（置顶）' : ''
  const tags = item.tags.length > 0 ? item.tags.join('、') : '—'
  let body = item.body
  let clipped = false
  if (body.length > maxChars) {
    body = body.slice(0, maxChars)
    clipped = true
  }
  const lines = [
    `#${item.id} [${categoryLabel(item.category)}/${item.status}] ${item.title}${pin}`,
    `标签：${tags}｜看板：${item.boardName ?? item.boardId}｜创建于：${item.createdWorkspace ?? '—'}${item.createdSession ? ` · 会话 ${shortSession(item.createdSession)}` : ''}`,
    '',
    body || '（无正文）',
  ]
  if (clipped) lines.push('', `（正文已截断，仅显示前 ${maxChars} 字；可用 wugu_read(id="${item.id}") 读取全文）`)
  return lines.join('\n')
}

function shortSession(id: string): string {
  return id.length > 12 ? `${id.slice(0, 8)}…` : id
}

/** 手工引用注入：扫描用户消息里的 `[看板 #KB-xxx]` 与 `[看板 @B-xxx]`。 */
export function collectQuoteBlock(userText: string, args: Pick<PreStepArgs, 'service' | 'config' | 'workspaceOfSession'>, workspaceId: string): { text: string; sections: Array<{ name: string; text: string }> } | null {
  const itemIds: string[] = []
  const boardIds: string[] = []
  for (const m of userText.matchAll(/\[看板\s+#(KB-[0-9a-z]{6})\]/gi)) itemIds.push(m[1]!.toLowerCase().replace(/^kb-/, 'KB-'))
  for (const m of userText.matchAll(/\[看板\s+@(B-[0-9a-z]{6})\]/gi)) boardIds.push(m[1]!)
  if (itemIds.length === 0 && boardIds.length === 0) return null
  const maxItemChars = args.config.quote.maxCharsPerItem
  const maxBytes = args.config.quote.maxBytes
  const parts: string[] = []
  const sections: Array<{ name: string; text: string }> = []
  let usedBytes = 0
  const pushPart = (name: string, text: string): boolean => {
    const bytes = Buffer.byteLength(text, 'utf8')
    if (usedBytes + bytes > maxBytes && parts.length > 0) {
      parts.push(`（后续引用内容超出总量上限 ${maxBytes} 字节，已省略；可分别用 wugu_read 查看）`)
      return false
    }
    usedBytes += bytes
    parts.push(text)
    sections.push({ name, text })
    return true
  }
  for (const id of dedupe(itemIds)) {
    const res = args.service.resolveQuoteItem(workspaceId, id)
    if (res.item === null) {
      const why = res.reason === 'archived' ? '已归档' : '不存在或当前工作区不可见'
      pushPart(`quote:${id}`, `[看板引用] 条目 ${id} ${why}，未注入内容。`)
      continue
    }
    if (!pushPart(`quote:${id}`, formatQuoteDetail(res.item, maxItemChars))) break
  }
  for (const bid of dedupe(boardIds)) {
    const res = args.service.resolveQuoteBoard(workspaceId, bid, 3)
    if (res.board === null) {
      pushPart(`quote-board:${bid}`, `[看板引用] 看板 ${bid} 不存在、已归档或当前工作区不可用，未注入内容。`)
      continue
    }
    const lines = [`看板「${res.board.name}」（${res.board.id}，${res.board.kind === 'shared' ? '共享' : '主看板'}）置顶摘要（前 3 条）：`]
    if (res.pinned.length === 0) lines.push('（该板当前没有置顶条目）')
    for (const it of res.pinned) {
      lines.push(`- #${it.id} [${categoryLabel(it.category)}/${it.status}] ${it.title}`)
    }
    if (!pushPart(`quote-board:${bid}`, lines.join('\n'))) break
  }
  if (parts.length === 0) return null
  return { text: `【看板引用】以下是用户在本消息中显式引用的看板信息（按需更新时用 wugu_update）：\n${parts.join('\n\n')}`, sections }
}

/** 懒注入：从第二条真实用户消息起，每条真实用户消息跑一次关键词命中。 */
export function buildLazyBlock(userText: string, args: { service: WuguBoardService; config: WuguConfig; workspaceId: string; sessionId: string }): { text: string; ids: string[]; sections: Array<{ name: string; text: string }> } | null {
  const cfg = args.config.lazyInject
  if (!cfg.enabled) return null
  const items = args.service.activeItemsFor(args.workspaceId)
  const pool = cfg.maxEntries > 0 ? items.slice(0, cfg.maxEntries) : items
  const hits = rankLazyCandidates(userText, pool, {
    topK: cfg.topK,
    pinnedBoost: cfg.pinnedBoost,
    includeTerminal: cfg.includeTerminal,
    delivered: args.service.deliveredOf(args.sessionId),
  })
  if (hits.length === 0) return null
  const lines = hits.map((h) => formatLazySummary(h.item, cfg.maxChars))
  const text = [
    `【看板懒注入】以下看板条目与当前消息关键词相关（只给摘要；需要全文请用 wugu_read(id)，更新用 wugu_update）：`,
    ...lines,
  ].join('\n')
  return {
    text,
    ids: hits.map((h) => h.item.id),
    sections: hits.map((h) => ({ name: `lazy:${h.item.id}`, text: formatLazySummary(h.item, cfg.maxChars) })),
  }
}

/** 置顶变更提示（4.4）：极短信号，只数量 + id（可选标题），绝不含正文。 */
export function buildPinnedNotice(args: { service: WuguBoardService; config: WuguConfig; workspaceId: string; sessionId: string }): { text: string; lastSeq: number } | null {
  const cfg = args.config.pinnedNotices
  if (!cfg.enabled) return null
  const res = args.service.pinnedChangesFor(args.workspaceId, args.sessionId)
  const pinnedIds = dedupe(res.pinned.map((e) => e.itemId!).filter(Boolean))
  const updatedIds = dedupe(res.updated.map((e) => e.itemId!).filter(Boolean)).filter((id) => !pinnedIds.includes(id))
  if (pinnedIds.length === 0 && updatedIds.length === 0) return null
  const listed: string[] = []
  const describe = (ids: string[]): string => {
    const shown = ids.slice(0, cfg.maxItemsListed).map((id) => {
      if (!cfg.includeTitle) return `#${id}`
      const it = args.service.findItemQuiet(id)
      return it ? `「${it.title.length > 18 ? it.title.slice(0, 18) + '…' : it.title}」#${id}` : `#${id}`
    })
    listed.push(...shown)
    let s = shown.join('、')
    if (ids.length > shown.length) s += ` 等共 ${ids.length} 条`
    return s
  }
  const parts: string[] = []
  if (pinnedIds.length > 0) parts.push(`${pinnedIds.length} 条新置顶（${describe(pinnedIds)}）`)
  if (updatedIds.length > 0) parts.push(`${updatedIds.length} 条已更新（${describe(updatedIds)}）`)
  const text = `📌 看板置顶有更新：${parts.join('；')}。需要时用 wugu_read 查看，或在右侧栏看板中引用。`
  return { text, lastSeq: res.lastSeq }
}

export interface PreStepOutcome {
  messages?: unknown[]
  details?: { quotes: number; lazyIds: string[]; pinnedNotice: boolean; firstTurn: boolean }
}

/**
 * 在 agent/pre-step 的 decision 上做注入。
 * 只处理：decision.kind === 'enter' 且含真实用户消息（source.kind === 'user'）；
 * 子代理（agent.session.header.origin === 'subagent'）不注入。
 */
export function injectIntoTurn(
  args: PreStepArgs,
  turnCounter: { hasSeenFirstUser(sessionId: string): boolean },
): PreStepOutcome | null {
  const { agent, decision, signal } = args
  if (decision === undefined || decision.kind !== 'enter' || signal.aborted) return null
  if (!Array.isArray(decision.messages) || decision.messages.length === 0) return null
  const header = agent?.session?.header
  if (header?.origin === 'subagent') return null
  const userMsgs = decision.messages.filter((m: { source?: { kind?: string } }) => m.source?.kind === 'user')
  if (userMsgs.length === 0) return null
  const sessionId: string = header?.id ?? ''
  const cwd: string | null = header?.cwd ?? null
  const workspaceId = args.workspaceOfSession(sessionId, cwd)
  // 文本取自所有真实用户消息（去重连续重复），避免首轮紧邻的两条用户消息只看到后一条；
  // 注入位置仍固定在最后一条真实用户消息之前。
  const seenTexts = new Set<string>()
  const texts: string[] = []
  for (const m of userMsgs as Array<{ content?: unknown }>) {
    const t = extractText(m)
    if (t && !seenTexts.has(t)) { seenTexts.add(t); texts.push(t) }
  }
  const userText = texts.join('\n')
  const lastUser = userMsgs[userMsgs.length - 1]
  const firstTurn = !turnCounter.hasSeenFirstUser(sessionId)
  const inserted: UserMessage[] = []
  const details = { quotes: 0, lazyIds: [] as string[], pinnedNotice: false, firstTurn }

  // 0) 暂时禁用（工作区级 / 会话级）：禁用后不解析引用、不懒注入、不发置顶提示。
  if (args.service.isDisabledFor(workspaceId, sessionId).disabled) return null

  // 1) 手工引用：每次都注入（不写 delivered）
  const quote = collectQuoteBlock(userText, args, workspaceId)
  if (quote !== null) {
    inserted.push(snapshotMessage('quote', quote.text, quote.sections))
    details.quotes = quote.sections.length
  }
  // 首轮即使只有引用，也算处理过首条真实用户消息（下一轮才能进入懒注入）
  if (firstTurn && inserted.length > 0) {
    return insertBefore(decision.messages, lastUser, inserted, details)
  }
  // 2) 置顶变更提示：基于游标（新会话基线不补历史）
  if (!firstTurn || args.config.pinnedNotices.enabled) {
    const notice = buildPinnedNotice({ service: args.service, config: args.config, workspaceId, sessionId })
    if (notice !== null) {
      inserted.push(snapshotMessage('pinned-notice', notice.text, [{ name: '置顶变更', text: notice.text }]))
      args.service.setNoticeCursor(sessionId, notice.lastSeq)
      details.pinnedNotice = true
    }
  }
  // 3) 懒注入：首轮不跑；之后每条真实用户消息跑一次
  if (!firstTurn) {
    const lazy = buildLazyBlock(userText, { service: args.service, config: args.config, workspaceId, sessionId })
    if (lazy !== null) {
      inserted.push(snapshotMessage('lazy', lazy.text, lazy.sections))
      args.service.markDelivered(sessionId, lazy.ids)
      details.lazyIds = lazy.ids
    }
  }
  if (inserted.length === 0) return null
  return insertBefore(decision.messages, lastUser, inserted, details)
}

function insertBefore(
  messages: unknown[],
  anchor: unknown,
  inserted: UserMessage[],
  details: PreStepOutcome['details'],
): PreStepOutcome {
  const rewritten = [...messages]
  const idx = rewritten.indexOf(anchor as never)
  rewritten.splice(idx, 0, ...inserted)
  return { messages: rewritten, details }
}

/** 置顶提示/引用/懒注入消息的 source kind 常量（与 source.ts 一致） */
export { boundContextSummary }
export { QUOTE_BOARD_RE, QUOTE_ITEM_RE }
export const PLUGIN_MESSAGE_KIND = PLUGIN_KIND

function dedupe<T>(items: T[]): T[] {
  return [...new Set(items)]
}

/** 静态 guide 文本（恒定，不含动态数据；KV 缓存友好）。 */
export const SYSTEM_GUIDE = `## 看板（wugu-board）
看板是会话之间的共享信息板，用来留下别的会话（或之后的自己）会需要的进展、待办、问题和已定决议；它不是任务认领/派发工具（没有负责人、抢占或认领）。
- 工具：wugu_boards 列出当前工作区可用的板（主看板默认是读取与写入目标；还可能包括用户指定给本工作区的共享板）；wugu_read 读单条详情或某板条目列表（分页/筛选）；wugu_add 新增条目；wugu_update 修改标题/正文/标签/状态/置顶；wugu_archive 归档或恢复条目。
- 何时写：在会话中产出值得留给其他会话的信息时写入——工作进展/下一步（work：todo/doing/done）、发现但当前不处理的问题（issue：open/resolved）、定下的影响决策（decision：decided/superseded）。用户明确要求记到看板时必须写。不要记流水账，一条一事，标题自明，正文给足关键细节，tags 写准关键词（决定以后能否被懒注入命中）。
- 先查重再写：用 wugu_boards / wugu_read 看看是否已有相关条目，优先更新已有条目而不是重复新建。重要决议可置顶（pinned: true），便于用户在右侧栏顶部看到与快速引用；问题解决或结论被取代时更新状态或归档。
- 用户消息里出现 [看板 #KB-xxxx] 或 [看板 @B-xxxx] 时，表示用户手工引用了看板：插件已把被引用条目的详情注入该轮（若只有 id 没有详情，可调用 wugu_read）。需要更新时用 wugu_update，带上读到的 version；冲突（conflict）时重新读取最新内容再合并。
- 只读写当前工作区的可用板；不能创建共享板、指定工作区或连接/断开工作区看板（这些是用户管理界面的操作）。其它工作区未共享给你的板不可见。
- 看板条目默认不进入上下文；只有用户引用、关键词命中（懒注入摘要）或置顶变更提示（极短信号，不含正文）时才会出现。
- 用户可在右侧栏看板面板中暂时禁用「当前工作区」或「当前对话」的看板：禁用期间不注入看板信息、不解析看板引用；如需继续使用，请用户在那里恢复。`
