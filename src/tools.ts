/**
 * 5 个 Agent 工具（方案 4.6，仅条目读写；板结构管理只走 UI）。
 * 薄封装：校验参数 → 调 WuguBoardService → 输出精简文本。
 */
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import { WuguError } from './errors.js'
import type { WuguBoardService } from './service.js'
import { CATEGORY_STATUSES, type Category, type Item } from './types.js'

type ToolExec = ToolRunContext & {
  agent?: { session?: { header?: { cwd?: string; id?: string; origin?: string } } }
}

function ctxOf(exec: ToolExec): { workspaceId: string; sessionId: string; cwd: string | null } {
  const header = exec.agent?.session?.header
  const cwd = header?.cwd ?? null
  const sessionId = header?.id ?? 'unknown-session'
  return { workspaceId: '', sessionId, cwd }
}

function itemLine(it: Item, withBoard = false): string {
  const pin = it.pinnedAt !== null ? ' 📌' : ''
  const tags = it.tags.length > 0 ? ` [${it.tags.join(',')}]` : ''
  const board = withBoard && it.boardName ? ` @${it.boardName}` : ''
  return `${it.id}${pin} (${it.category}/${it.status}) ${it.title}${tags}${board} v${it.version}`
}

export function registerWuguTools(service: WuguBoardService, register: (t: Record<string, unknown>) => unknown, resolveSessionWorkspace: (sessionId: string, cwd: string | null) => string): Array<() => void> {
  const disposers: Array<() => void> = []
  const wsOf = (exec: ToolExec): string => {
    const { sessionId, cwd } = ctxOf(exec)
    if (!service) return ''
    return resolveSessionWorkspace(sessionId, cwd)
  }
  const actorOf = (exec: ToolExec): { actor: string; sessionId: string | null } => {
    const { sessionId } = ctxOf(exec)
    return { actor: `session:${sessionId}`, sessionId }
  }
  const add = (def: Record<string, unknown>): void => {
    const d = register(def)
    if (typeof d === 'function') disposers.push(d as () => void)
  }
  /** 会话级看板暂时禁用时，工具调用统一给出提示（数据不删，不报错）。 */
  const disabledHint = (exec: ToolExec): string | null => {
    const { sessionId, cwd } = ctxOf(exec)
    if (!service) return null
    const workspaceId = resolveSessionWorkspace(sessionId, cwd)
    const r = service.isDisabledFor(workspaceId, sessionId)
    if (!r.disabled) return null
    const where = r.scope === 'workspace' ? '当前工作区' : '当前对话'
    const resume = r.scope === 'workspace' ? '恢复工作区看板' : '恢复当前对话的看板'
    return `看板已对${where}暂时禁用：本轮不注入看板信息（懒注入、置顶变更提示、手工引用均暂停）。如需继续使用，请在右侧栏看板面板中点击「${resume}」。`
  }

  // 1) wugu_boards
  add({
    name: 'wugu_boards',
    description: '列出当前工作区可用的看板（主看板与用户指定给本工作区的共享板），含条目统计与归档状态。不返回条目正文。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        includeArchived: { type: 'boolean', description: '是否包含已归档的共享板（默认 false）' },
      },
    },
    output: {
      schema: { type: 'string' },
      render: (_a: unknown, value: unknown) => [{ type: 'text', text: String(value ?? '') }],
    },
    async execute(args: { includeArchived?: boolean }, exec: ToolExec) {
      const hint = disabledHint(exec)
      if (hint !== null) return hint
      const workspaceId = wsOf(exec)
      const boards = service.allBoardsOf(workspaceId, args.includeArchived === true)
      if (boards.length === 0) return '当前工作区没有可用看板。'
      const lines = boards.map((b) => {
        const arch = b.archivedAt !== null ? '（已归档）' : ''
        const kind = b.kind === 'shared' ? '共享板' : '主看板'
        const members = b.kind === 'primary' && b.memberWorkspaceIds.length > 1 ? `，${b.memberWorkspaceIds.length} 个工作区共用` : ''
        return `- ${b.id} ${b.name}（${kind}${members}${arch}）：活跃 ${b.stats.active} 条，置顶 ${b.stats.pinned}，终态 ${b.stats.terminal}，归档 ${b.stats.archived}`
      })
      return `当前工作区可用看板：\n${lines.join('\n')}\n默认写入/读取目标是不带 board 参数的“主看板”；共享板需在 wugu_add/wugu_read 中传 board。`
    },
  })

  // 2) wugu_read
  add({
    name: 'wugu_read',
    description: '读取当前工作区可见的看板条目：传 id 读单条详情（含完整正文）；或传 board（默认主看板）列出该板条目（可按 pinned/category/status/tag/query 过滤）。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        id: { type: 'string', description: '条目 id，例如 KB-a1b2c3' },
        board: { type: 'string', description: '看板 id 或名称（缺省=当前工作区主看板）' },
        pinned: { type: 'boolean', description: '只返回置顶（true）或未置顶（false）的条目' },
        category: { type: 'string', enum: ['work', 'issue', 'decision'] },
        status: { type: 'string' },
        tag: { type: 'string' },
        query: { type: 'string', description: '按标题/正文/标签做文字包含搜索' },
        includeArchived: { type: 'boolean', description: '是否包含已归档条目（默认 false）' },
        includeTerminal: { type: 'boolean', description: '列表是否包含终态条目（done/resolved/superseded）' },
        limit: { type: 'integer', description: '最多返回条数（默认 20，上限 100）' },
      },
    },
    output: {
      schema: { type: 'string' },
      render: (_a: unknown, value: unknown) => [{ type: 'text', text: String(value ?? '') }],
    },
    async execute(args: { id?: string; board?: string; pinned?: boolean; category?: Category; status?: string; tag?: string; query?: string; includeArchived?: boolean; includeTerminal?: boolean; limit?: number }, exec: ToolExec) {
      const hint = disabledHint(exec)
      if (hint !== null) return hint
      const workspaceId = wsOf(exec)
      if (args.id) {
        const it = service.getItem(workspaceId, args.id, { includeArchived: args.includeArchived === true })
        return formatItemDetail(it)
      }
      const limit = Math.min(Math.max(1, Number(args.limit ?? 20) || 20), 100)
      const res = service.listItems(workspaceId, {
        boardRef: args.board,
        pinned: args.pinned,
        category: args.category,
        status: args.status,
        tag: args.tag,
        query: args.query,
        includeArchived: args.includeArchived,
        includeTerminal: args.includeTerminal,
        limit,
      })
      if (res.items.length === 0) return `没有匹配的条目（当前板的条目数为 0 或均被过滤）。`
      const lines = res.items.map((it) => itemLine(it, true))
      const more = res.total > res.items.length ? `\n…共 ${res.total} 条，仅显示前 ${res.items.length} 条；可用 query/category/status/tag 过滤或调大 limit（上限 100）。` : ''
      return `共 ${res.total} 条：\n${lines.join('\n')}${more}`
    },
  })

  // 3) wugu_add
  add({
    name: 'wugu_add',
    description: '在当前工作区可见的看板中新增一条信息（默认主看板）。一条一事：标题自明，正文给足关键细节，tags 写准关键词（决定后续懒注入能否命中）。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['category', 'title'],
      properties: {
        category: { type: 'string', enum: ['work', 'issue', 'decision'], description: 'work=工作项/进行中与待办；issue=问题；decision=已定决议' },
        title: { type: 'string', description: '一句话标题（≤200 字，独立可读）' },
        body: { type: 'string', description: 'Markdown 正文：进展、复现步骤、决议理由与被否选项等' },
        status: { type: 'string', description: '缺省：work→todo，issue→open，decision→decided' },
        tags: { type: 'array', items: { type: 'string' }, description: '关键词数组（供懒注入匹配与检索）' },
        pinned: { type: 'boolean', description: '是否置顶（默认 false）；置顶会向相关会话发出极短变更提示' },
        board: { type: 'string', description: '目标看板 id 或名称；缺省=当前工作区主看板' },
        refs: { type: 'object', description: '可选引用：相关文件路径/消息/条目 id 等（自由结构 JSON）' },
      },
    },
    output: {
      schema: { type: 'string' },
      render: (_a: unknown, value: unknown) => [{ type: 'text', text: String(value ?? '') }],
    },
    async execute(args: { category: Category; title: string; body?: string; status?: string; tags?: string[]; pinned?: boolean; board?: string; refs?: Record<string, unknown> }, exec: ToolExec) {
      const hint = disabledHint(exec)
      if (hint !== null) return hint
      const workspaceId = wsOf(exec)
      const a = actorOf(exec)
      const it = service.addItem(workspaceId, {
        boardRef: args.board,
        category: args.category,
        title: args.title,
        body: args.body,
        status: args.status,
        tags: args.tags,
        pinned: args.pinned,
        refs: args.refs,
      }, { createdBy: a.actor, sessionId: a.sessionId })
      return `已新增看板条目：\n${formatItemDetail(it)}`
    },
  })

  // 4) wugu_update
  add({
    name: 'wugu_update',
    description: '更新当前工作区可见的看板条目（标题/正文/标签/状态/类别/置顶/refs）。带 version 做乐观校验（传入读取时的 version）；冲突时返回最新内容，请合并后重试。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['id'],
      properties: {
        id: { type: 'string' },
        title: { type: 'string' },
        body: { type: 'string' },
        tags: { type: 'array', items: { type: 'string' } },
        status: { type: 'string', description: 'work: todo|doing|done；issue: open|resolved；decision: decided|superseded' },
        category: { type: 'string', enum: ['work', 'issue', 'decision'] },
        pinned: { type: 'boolean', description: 'true=置顶，false=取消置顶' },
        refs: { type: 'object' },
        version: { type: 'integer', description: '读取时条目的 version（可选但推荐；不匹配返回 conflict 与最新内容）' },
      },
    },
    output: {
      schema: { type: 'string' },
      render: (_a: unknown, value: unknown) => [{ type: 'text', text: String(value ?? '') }],
    },
    async execute(args: { id: string; title?: string; body?: string; tags?: string[]; status?: string; category?: Category; pinned?: boolean; refs?: Record<string, unknown>; version?: number }, exec: ToolExec) {
      const hint = disabledHint(exec)
      if (hint !== null) return hint
      const workspaceId = wsOf(exec)
      const a = actorOf(exec)
      try {
        const it = service.updateItem(workspaceId, {
          id: args.id,
          title: args.title,
          body: args.body,
          tags: args.tags,
          status: args.status,
          category: args.category,
          pinned: args.pinned,
          refs: args.refs,
          version: typeof args.version === 'number' ? args.version : undefined,
        }, { actor: a.actor, sessionId: a.sessionId })
        return `已更新看板条目：\n${formatItemDetail(it)}`
      } catch (e) {
        if (e instanceof WuguError && e.code === 'conflict' && e.extra.latest) {
          const latest = e.extra.latest as Item
          return `更新冲突（conflict）：${e.message}\n最新内容：\n${formatItemDetail(latest)}\n请合并改动后带最新 version=${latest.version} 重试。`
        }
        throw e
      }
    },
  })

  // 5) wugu_archive
  add({
    name: 'wugu_archive',
    description: '归档（存档）或恢复当前工作区可见的看板条目。归档后的条目不参与懒注入、默认不出现在列表与工具查询中，但数据保留、可恢复。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['id'],
      properties: {
        id: { type: 'string' },
        restore: { type: 'boolean', description: 'true=恢复已归档条目（默认 false=归档）' },
        version: { type: 'integer', description: '可选：读取时条目的 version（乐观校验；不匹配返回 conflict）' },
      },
    },
    output: {
      schema: { type: 'string' },
      render: (_a: unknown, value: unknown) => [{ type: 'text', text: String(value ?? '') }],
    },
    async execute(args: { id: string; restore?: boolean; version?: number }, exec: ToolExec) {
      const hint = disabledHint(exec)
      if (hint !== null) return hint
      const workspaceId = wsOf(exec)
      const a = actorOf(exec)
      const it = service.archiveItem(workspaceId, args.id, args.restore === true, { actor: a.actor, sessionId: a.sessionId }, typeof args.version === 'number' ? args.version : undefined)
      return `${args.restore === true ? '已恢复' : '已归档'}看板条目：\n${itemLine(it, true)}`
    },
  })

  return disposers
}

function formatItemDetail(it: Item & { boardName?: string; boardKind?: string }): string {
  const pin = it.pinnedAt !== null ? '（置顶）' : ''
  const lines = [
    `#${it.id}${pin} [${it.category}/${it.status}] ${it.title}`,
    `看板：${it.boardName ?? it.boardId}${it.boardKind ? `（${it.boardKind === 'shared' ? '共享板' : '主看板'}）` : ''}｜version: ${it.version}${it.archivedAt !== null ? '｜已归档' : ''}`,
    `标签：${it.tags.length > 0 ? it.tags.join('、') : '—'}`,
    `来源：${it.createdWorkspace ?? '—'}${it.createdSession ? ` · 会话 ${it.createdSession}` : ''}｜创建者：${it.createdBy}｜更新于：${new Date(it.updatedAt).toLocaleString('zh-CN', { hour12: false })}`,
  ]
  if (Object.keys(it.refs ?? {}).length > 0) lines.push(`refs：${JSON.stringify(it.refs)}`)
  if (it.body.trim().length > 0) lines.push('', it.body)
  return lines.join('\n')
}
