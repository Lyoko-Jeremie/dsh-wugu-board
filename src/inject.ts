/**
 * 会话侧注入（方案 v0.5 §6）：
 *  - 静态 guide（system prompt，恒定文本，不含动态数据）
 *  - agent/pre-step：
 *      手工引用 [看板 #KB-xxx] → 节点详情（标题、类型/状态、置顶、tags、层级路径、来源、正文 ≤maxCharsPerItem、version/fieldVersions）
 *      整板引用 [看板 @B-xxx] → 看板置顶摘要（≤3 条可见置顶节点）
 *      懒注入 → 命中主题：标题/类型/条目数+正文；命中子条目：路径+正文（正文上限 lazyInject.maxChars）
 *      置顶变更提示 → 极短信号（数量+id，可选标题，绝不含正文；含置顶子树变化）
 *  - 编译压缩（compaction/*）清空该会话的懒注入去重 delivered
 * 全部插入独立 plugin snapshot 消息（不改写真实用户消息）；子代理不注入；暂时禁用时不注入。
 */
import { boundContextSummary, createUserMessage } from '@deepseek-ai/dsh-llm'
import { QUOTE_BOARD_RE, QUOTE_ITEM_RE, type Item, type WuguConfig } from './types.js'
import { formatLazySummary, rankLazyCandidates, clipBodyFirstLine } from './keywords.js'
import type { WuguBoardService } from './service.js'

export const PLUGIN_KIND = 'plugin:dsh-wugu-board' as const
export const PLUGIN_SOURCE = { kind: PLUGIN_KIND } as const

type UserMessage = ReturnType<typeof createUserMessage>

function snapshotMessage(sectionName: string, text: string, sections: Array<{ name: string; text: string }>): UserMessage {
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
    if (part && typeof part === 'object' && (part as { type?: string }).type === 'text' && typeof (part as { text?: string }).text === 'string') {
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
  return category === 'work' ? '工作' : category === 'issue' ? '问题' : category === 'decision' ? '决议' : category
}

function kindLabel(item: Pick<Item, 'kind' | 'status'>): string {
  if (item.kind === 'info') return '信息'
  return `任务/${item.status ?? 'todo'}`
}

export function pathString(item: Pick<Item, 'path' | 'title'>): string {
  const titles = (item.path ?? []).map((p) => p.title)
  if (titles.length === 0) return item.title
  return titles.join(' › ')
}

export function clipBody(body: string, maxChars: number): { text: string; clipped: boolean } {
  if (body.length <= maxChars) return { text: body, clipped: false }
  return { text: body.slice(0, maxChars), clipped: true }
}

/** 手工引用文本块：单个节点的完整详情（带上限 4000 字符）+ 路径 + fieldVersions。 */
export function formatQuoteDetail(item: Item, maxChars: number): string {
  const pin = item.pinnedAt !== null ? '（置顶）' : ''
  const tags = item.tags.length > 0 ? item.tags.join('、') : '—'
  const bodyClip = clipBody(item.body, maxChars)
  const lines = [
    `#${item.id}${pin} [${kindLabel(item)}｜${item.kind === 'info' ? '信息条目' : '任务条目'}] ${item.title}`,
    `路径：${pathString(item)}`,
    `标签：${tags}｜看板：${item.boardName ?? item.boardId}｜创建于：${item.createdWorkspace ?? '—'}${item.createdSession ? ` · 会话 ${shortSession(item.createdSession)}` : ''}`,
    `版本：version=${item.version}｜fieldVersions：${JSON.stringify(item.fieldVersions)}`,
  ]
  if (item.parentId === null) lines.push(`子条目：可见子树共 ${countNodes(item)} 个节点${item.progress.total > 0 ? `｜进度 ${item.progress.done}/${item.progress.total}` : ''}`)
  lines.push('', bodyClip.text || '（无正文）')
  if (bodyClip.clipped) lines.push('', `（正文已截断，仅显示前 ${maxChars} 字；可用 wugu_read(id="${item.id}") 读取全文）`)
  return lines.join('\n')
}

function countNodes(item: Item): number {
  return typeof (item as unknown as { totalNodes?: number }).totalNodes === 'number' ? (item as unknown as { totalNodes: number }).totalNodes : 1 + (item.path.length > 0 ? 0 : 0)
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
      const why = res.reason === 'archived' ? '已归档' : res.reason === 'not-visible' ? '不属于当前工作区的可用板' : '已删除'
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
      lines.push(`- #${it.id} [${kindLabel(it)}] ${pathString(it)}`)
    }
    if (!pushPart(`quote-board:${bid}`, lines.join('\n'))) break
  }
  if (parts.length === 0) return null
  return { text: `【看板引用】以下是用户在本消息中显式引用的看板信息（按需更新时用 wugu_update，状态用 wugu_status）：\n${parts.join('\n\n')}`, sections }
}

/**
 * 懒注入（v0.5）：从第二条真实用户消息起，每条真实用户消息跑一次关键词命中。
 * 命中主题：标题、类型、可见条目数（有任务时进度）+ 主题正文（≤maxChars）；命中子条目：路径 + 正文（≤maxChars）。
 */
export function buildLazyBlock(userText: string, args: { service: WuguBoardService; config: WuguConfig; workspaceId: string; sessionId: string }): { text: string; ids: string[]; sections: Array<{ name: string; text: string }> } | null {
  const cfg = args.config.lazyInject
  if (!cfg.enabled) return null
  const items = args.service.activeItemsFor(args.workspaceId)
  const pinSubtreeIds = new Set<string>()
  for (const it of items) {
    if (it.pinnedAt !== null) for (const p of it.path) pinSubtreeIds.add(p.id)
  }
  const pool = cfg.maxEntries > 0 ? items.slice(0, cfg.maxEntries) : items
  const hits = rankLazyCandidates(userText, pool, {
    topK: cfg.topK,
    pinnedBoost: cfg.pinnedBoost,
    includeTerminal: cfg.includeTerminal,
    delivered: args.service.deliveredOf(args.sessionId),
    maxEntries: cfg.maxEntries > 0 ? cfg.maxEntries : undefined,
    pinSubtreeIds,
  })
  if (hits.length === 0) return null
  // 主题的可见节点总数（统计同 rootId 且在 items 里的可见节点数）
  const countByRoot = new Map<string, number>()
  for (const it of items) countByRoot.set(it.rootId, (countByRoot.get(it.rootId) ?? 0) + 1)
  const summarize = (it: Item): string => formatLazySummary(it, cfg.maxChars, {
    maxChars: cfg.maxChars,
    totalNodes: it.parentId === null ? (countByRoot.get(it.id) ?? 1) : undefined,
    progress: it.parentId === null ? it.progress : undefined,
  })
  const lines = hits.map((h) => summarize(h.item))
  const text = [
    `【看板懒注入】以下看板条目与当前消息关键词相关（命中主题给标题/类型/条目数与正文；命中子条目给路径与正文；需要完整详情请用 wugu_read(id)，更新用 wugu_update，状态用 wugu_status，子条目用 wugu_children）：`,
    ...lines,
  ].join('\n')
  return {
    text,
    ids: hits.map((h) => h.item.id),
    sections: hits.map((h) => ({ name: `lazy:${h.item.id}`, text: summarize(h.item) })),
  }
}

/** 置顶变更提示（v0.5）：极短信号，只数量 + id（可选标题），绝不含正文。含置顶子树变化。 */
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

export { boundContextSummary }
export { QUOTE_BOARD_RE, QUOTE_ITEM_RE }
export const PLUGIN_MESSAGE_KIND = PLUGIN_KIND

function dedupe<T>(items: T[]): T[] {
  return [...new Set(items)]
}

/** 静态 guide 文本（恒定，不含动态数据；KV 缓存友好）。v0.5 树模型。 */
export const SYSTEM_GUIDE = `## 看板（wugu-board）
看板是会话之间的共享信息板，用来留下别的会话（或之后的自己）会需要的进展、待办、问题和已定决议；它不是任务认领/派发工具（没有负责人、抢占或认领）。
- 树模型：看板由「主题」（parent_id 为空的根节点）及其多级子条目组成，层数不限。主题和任意层级的子条目都分两类：信息条目（kind=info，无状态）与任务条目（kind=task，状态 todo/doing/done，可直接互切、不级联）。主题/子条目都可以用来归集信息，也可以承载任务进度；进度由未归档可见子树里的 done/总数实时统计。
- 工具：wugu_boards 列出当前工作区可用的板（主看板默认是读取与写入目标；还可能包括用户指定给本工作区的共享板）；wugu_read 读节点详情（id）或某板/某主题的节点；wugu_children 列出某节点的直接子条目（分页）；wugu_add 新建主题或（传 parentId）新建子条目；wugu_update 定向修改标题/正文/append 追加/标签/refs/类别（kind）/状态/置顶（带 version 或 base 字段版本）；wugu_status 切换任务状态；wugu_pin 置顶/取消置顶；wugu_move 移动节点（同板换父或同级排序）；wugu_archive 归档（级联折叠未归档后代，只写自身）或恢复；wugu_history 分页查看所有操作历史。
- 何时写：在会话中产出值得留给其他会话的信息时写入——进展/下一步写成任务条目（todo/doing/done），发现但当前不处理的问题写成信息条目，定下的影响决策写成信息条目；多条信息归集到同一主题下，优先挂在已有主题/子条目下面。用户明确要求记到看板时必须写。一条一事，标题自明，正文给足关键细节，tags 写准关键词（决定以后能否被懒注入命中）。
- 先查重再写：用 wugu_boards / wugu_read 看看是否已有相关主题或条目，优先更新已有条目而不是重复新建；不要认领，也不要创建共享板/指定工作区/连接断开工作区看板（这些只能由用户在管理界面操作）。
- 修改范式：wugu_read 拿到 version 与 fieldVersions；带 version 做整行乐观校验，或只传本次要改字段的 base 做字段级校验（content/meta/status/pinned）。冲突（conflict）时按返回的最新内容合并后重试；并发补充正文用 append（事务内追加，永不覆盖）。
- 用户消息里出现 [看板 #KB-xxxx] 或 [看板 @B-xxxx] 时，表示用户手工引用了看板：插件已把被引用条目的详情（含路径、正文、版本）注入该轮；需要更新时用 wugu_update / wugu_status / wugu_pin。
- 看板条目默认不进入上下文；只有用户引用、关键词命中（懒注入摘要：命中主题给标题/类型/条目数+正文，命中子条目给路径+正文）或置顶变更提示（极短信号，只给数量+id、不含正文）时才会出现。
- 用户可在右侧栏看板面板中暂时禁用「当前工作区」或「当前对话」的看板：禁用期间不注入看板信息、不解析看板引用；如需继续使用，请用户在那里恢复。`
