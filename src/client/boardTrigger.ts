/**
 * 看板条目自动补全（@ 触发源）：
 *  - DSH 输入框的补全管线只支持 `/` 与 `@` 两个触发字符（ui-input-trigger 的 TriggerChar），
 *    因此看板补全挂在 `@` 下，用独立 source name（`wugu-board`）与内置的「文件与文件夹 /
 *    会话」补全（ui-reference / ui-plugin-manager）共存，不冲突。
 *  - 触发语法：
 *      `@kb`                → 看板条目（按标题 / 标签 / id / 正文首行 / 路径匹配；置顶优先）
 *      `@kb#关键词` / `@kb 关键词` → 同上，过滤关键词（`@kb 测试` 含空格也能查到）
 *      `@kb@板名`           → 只查该看板（板名 / id 包含匹配；不写则查全部可见看板）
 *      `@kb:状态`           → 只查任务状态 todo / doing / done（或 待办 / 进行中 / 已完成）
 *      `@kb:`               → 列出全部看板（选一条直接插入整板引用 `[看板 @B-xxxxxx] 板名`）
 *      `@#kb...`            → 等同 `@kb...`（让 `@#[kb` 风格也能工作）
 *    query 为空时返回空（不打扰普通 @ 文件补全）；只有以 kb / #kb 开头的 query 才出候选。
 *  - 选中后插入纯文本 `[看板 #KB-xxxxxx] 标题`（整板 `[看板 @B-xxxxxx] 板名`），由 Host 侧
 *    agent/pre-step 的既有手工引用解析在发送时注入【看板引用】快照（v0.5 能力），
 *    不改 core、不新增 Host 协议。
 *  - 只读：通过插件自己的 HTTP API（POST api/wugu.board）按会话工作区取可见条目；
 *    禁用（工作区 / 会话级）时反查 disabledState 后返回空（不注入副作用）。
 *
 * 依赖信息：workspaceHint 从 ctx.sessions.binding(sessionId) 的 workingDirectory 投影
 * （与 BoardPanel 的 useSession 口径一致），取不到时退化为 session:<id> 由 Host 解析。
 */

export interface TriggerCandidate {
  readonly name: string
  readonly label?: string
  readonly description?: string
  readonly value?: string
}

const TRIGGER_QUERY_RE = /^#?kb(?=$|[#@:：\s])/i
const TRIGGER_PREFIX_RE = /^#?kb/i

interface ParsedQuery {
  kind: 'items' | 'boards'
  keyword: string
  board: string
  status: '' | 'todo' | 'doing' | 'done'
}

const STATUS_ALIASES: Record<string, 'todo' | 'doing' | 'done'> = {
  todo: 'todo', '待办': 'todo', doing: 'doing', '进行中': 'doing', done: 'done', '已完成': 'done',
}

/** 解析 `kb` 之后的 query 部分（已去掉前缀）。返回 null 表示不是看板补全语法。 */
export function parseTriggerQuery(raw: string): ParsedQuery | null {
  let rest = raw.trim()
  if (!rest.startsWith('@') && !rest.startsWith(':') && !rest.startsWith('：')) {
    // `@kb#关键词` / `@kb 关键词` 形式：直接当关键词
    return { kind: 'items', keyword: rest.replace(/^#/, '').trim(), board: '', status: '' }
  }
  let kind: 'items' | 'boards' = 'items'
  let board = ''
  let status: ParsedQuery['status'] = ''
  // 顺序无关：可写 `@kb@板名:done 关键词`、`@kb:done 关键词 @板名`
  // 拆出 @板名 与 :状态 两个修饰符，剩余文本作为关键词
  let work = rest.replace(/@([^\s@:：]+)/g, (_all, name: string) => { board = name; return ' ' })
  work = work.replace(/[:：]([\p{L}\p{N}_]+)?/gu, (all, stat: string | undefined) => {
    if (stat === undefined) {
      if (!work.replace(all, ' ').trim()) kind = 'boards'
      return ' '
    }
    const s = STATUS_ALIASES[stat.toLowerCase()] ?? STATUS_ALIASES[stat]
    if (s !== undefined) { status = s; return ' ' }
    return all
  })
  const before = work.trim()
  if (kind !== 'boards' && /^[:：]$/.test(before)) kind = 'boards'
  const keyword = before.replace(/^[:：]\s*/, '').replace(/^#/, '').trim()
  return { kind, keyword, board, status }
}

export function isBoardTriggerQuery(query: string): boolean {
  return TRIGGER_QUERY_RE.test(query)
}

export interface BoardTriggerDeps {
  readonly api: (action: string, payload?: Record<string, unknown>) => Promise<any>
  readonly workspaceHintFor: (sessionId: string) => Promise<string | null> | string | null
  readonly kindsLabel: { readonly info: string; readonly task: string }
  readonly statusLabel: (status: string | null) => string
}

/** 去掉 `#?kb` 前缀，返回剩余 query（供解析）；`kb` 后面紧跟的 `#` 一并去掉（`@kb#关键词` 写法）。 */
function stripPrefix(query: string): string {
  return query.replace(/^#?kb#?/i, '')
}

function matches(text: string, needle: string): boolean {
  if (!needle) return true
  return text.toLowerCase().includes(needle.toLowerCase())
}

/** 组装候选：条目（`@kb…`）或看板（`@kb:`）。 */
export async function listBoardCandidates(deps: BoardTriggerDeps, sessionId: string, query: string, signal?: AbortSignal): Promise<TriggerCandidate[]> {
  if (!isBoardTriggerQuery(query)) return []
  const parsed = parseTriggerQuery(stripPrefix(query))
  if (!parsed) return []
  if (signal?.aborted) return []
  const ws = await deps.workspaceHintFor(sessionId)
  if (!ws || signal?.aborted) return []
  const payload: Record<string, unknown> = { workspaceHint: ws, sessionId }
  if (parsed.kind === 'boards') {
    const res = await deps.api('boards', payload)
    if (!res?.ok || signal?.aborted) return []
    const boards: any[] = res.value?.boards ?? []
    const kw = parsed.board
    const rows = boards.filter((b) => !b.archivedAt && matches(`${b.name} ${b.id}`, kw))
    rows.sort((a, b) => (b.pinnedAt ?? 0) - (a.pinnedAt ?? 0) || (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
    return rows.slice(0, 30).map((b) => {
      const name = `[看板 @${b.id}] ${b.name}`
      return {
        name: b.id,
        label: `📋 ${b.name}`,
        description: `看板 ${b.kind === 'shared' ? '共享' : '项目'} · #${b.id}`,
        value: name,
      }
    })
  }
  // 禁用检查（懒注入被禁用时不提供候选）；状态不可知时宁可不给候选（不误导）
  const dis = await deps.api('disabledState', payload)
  if (!dis?.ok || dis.value?.disabled === true) return []
  const res = await deps.api('boardItems', { ...payload, includeArchived: false, includeTerminal: true })
  if (!res?.ok || signal?.aborted) return []
  let items: any[] = res.value?.items ?? []
  if (parsed.status) {
    items = items.filter((it) => it.kind === 'task' && it.status === parsed.status)
  }
  if (parsed.board) {
    items = items.filter((it) => matches(`${it.boardName ?? ''} ${it.boardId}`, parsed.board))
  }
  if (parsed.keyword) {
    const kw = parsed.keyword
    items = items.filter((it) => {
      const path = Array.isArray(it.path) ? it.path.map((n: any) => n.title).join(' ') : ''
      return matches(`${it.title} ${it.body ?? ''} ${(it.tags ?? []).join(' ')} ${it.id} ${path}`, kw)
    })
  }
  const score = (it: any): number => {
    const kw = parsed.keyword.toLowerCase()
    if (kw) {
      const t = String(it.title ?? '').toLowerCase()
      if (t.startsWith(kw)) return 0
      if (t.includes(kw)) return 1
      if ((it.tags ?? []).some((x: string) => x.toLowerCase().includes(kw))) return 2
      return 3
    }
    return 0
  }
  items = items.slice().sort((a, b) => {
    const pa = a.pinnedAt === null || a.pinnedAt === undefined ? 1 : 0
    const pb = b.pinnedAt === null || b.pinnedAt === undefined ? 1 : 0
    return pa - pb || score(a) - score(b) || (b.updatedAt ?? 0) - (a.updatedAt ?? 0) || String(a.id).localeCompare(String(b.id))
  })
  return items.slice(0, 30).map((it) => {
    const kind = it.kind === 'task' ? deps.kindsLabel.task : deps.kindsLabel.info
    const status = it.kind === 'task' && it.status ? ` · ${deps.statusLabel(it.status)}` : ''
    const path = Array.isArray(it.path) && it.path.length > 0
      ? ` · ${it.path.map((n: any) => n.title).join(' › ')}`
      : ''
    const text = `[看板 #${it.id}] ${it.title}`
    return {
      name: it.id,
      label: it.title,
      description: `${kind}${status} · #${it.id}${path}`,
      value: text,
    }
  })
}

/**
 * 构建 @ 触发源（trigger: '@', name: 'wugu-board'）。
 * `candidates` 收到 `{ query }`（用户敲 @ 后输入的文字，已去掉 @）；
 * `onPick` 返回 `{ text: 插入的纯文本 }`，由输入框按既定流程替换当前 token。
 */
export function createBoardTriggerSource(deps: BoardTriggerDeps): any {
  return {
    trigger: '@',
    name: 'wugu-board',
    order: 2,
    showGroupTitle: false,
    async candidates(session: { sessionId: string }, req: { query: string; signal?: AbortSignal }) {
      return listBoardCandidates(deps, session.sessionId, req.query, req.signal)
    },
    onPick(pick: { candidate: TriggerCandidate }) {
      const value = pick.candidate?.value
      if (value === undefined) return undefined
      // 纯文本（与手工引用格式一致）：Host 的 agent/pre-step 会把它解析成【看板引用】快照。
      return { text: value }
    },
  }
}
