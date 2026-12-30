/**
 * 10 个 Agent 工具（方案 v0.5 §7，仅节点读写；板结构管理与物理删除只走 UI）：
 *  wugu_boards / wugu_read / wugu_children / wugu_add / wugu_update / wugu_status / wugu_pin / wugu_move / wugu_archive / wugu_history
 * 薄封装：校验参数 → 调 WuguBoardService（执行期间以会话身份 withActor）→ 输出精简文本。
 */
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import { WuguError } from './errors.js'
import type { WuguBoardService } from './service.js'
import type { AddNodeInput, HistoryOp, Item, MoveNodeInput, TaskStatus, UpdateNodeInput } from './types.js'
import { TASK_STATUSES } from './types.js'

type ToolExec = ToolRunContext & {
  agent?: { session?: { header?: { cwd?: string; id?: string; origin?: string } } }
}

function ctxOf(exec: ToolExec): { workspaceId: string; sessionId: string; cwd: string | null } {
  const header = exec.agent?.session?.header
  const cwd = header?.cwd ?? null
  const sessionId = header?.id ?? 'unknown-session'
  return { workspaceId: '', sessionId, cwd }
}

function statusLabel(status: string | null): string {
  if (status === null || status === undefined) return '—'
  return status
}

function nodeBadge(it: Item): string {
  const pin = it.pinnedAt !== null ? '📌' : ''
  const kind = it.kind === 'task' ? `任务/${statusLabel(it.status)}` : '信息'
  const progress = it.progress.total > 0 ? ` 进度${it.progress.done}/${it.progress.total}` : ''
  return `${pin}[${kind}]${progress}`
}

function itemLine(it: Item, withBoard = false): string {
  const tags = it.tags.length > 0 ? ` [${it.tags.join(',')}]` : ''
  const board = withBoard && it.boardName ? ` @${it.boardName}` : ''
  const depth = it.depth > 0 ? `${'  '.repeat(Math.min(it.depth, 6))}└ ` : ''
  return `${depth}${it.id} ${nodeBadge(it)} ${it.title}${tags}${board} v${it.version}`
}

function formatItemDetail(it: Item): string {
  const pin = it.pinnedAt !== null ? '（置顶）' : ''
  const kindText = it.kind === 'task' ? '任务条目' : '信息条目'
  const statusText = it.kind === 'task' ? `/${statusLabel(it.status)}` : ''
  const lines = [
    `#${it.id}${pin} [${kindText}${statusText}] ${it.title}`,
    `路径：${it.path.map((p) => p.title).join(' › ') || it.title}`,
    `看板：${it.boardName ?? it.boardId}${it.boardKind ? `（${it.boardKind === 'shared' ? '共享板' : '主看板'}）` : ''}｜parentId: ${it.parentId ?? '（根/主题）'}｜rootId: ${it.rootId}｜version: ${it.version}${it.archivedAt !== null ? '｜已归档' : ''}`,
    `fieldVersions：${JSON.stringify(it.fieldVersions)}（定向更新时传 base）`,
    `子树：任务进度 ${it.progress.done}/${it.progress.total}${it.progress.doing > 0 ? `（进行中 ${it.progress.doing}）` : ''}｜未完成任务 ${it.progress.pending}`,
    `标签：${it.tags.length > 0 ? it.tags.join('、') : '—'}`,
    `来源：${it.createdWorkspace ?? '—'}${it.createdSession ? ` · 会话 ${it.createdSession}` : ''}｜创建者：${it.createdBy}｜更新于：${new Date(it.updatedAt).toLocaleString('zh-CN', { hour12: false })}`,
  ]
  if (Object.keys(it.refs ?? {}).length > 0) lines.push(`refs：${JSON.stringify(it.refs)}`)
  if (it.body.trim().length > 0) lines.push('', it.body)
  return lines.join('\n')
}

function formatHistory(r: { id: number; itemId: string; rootId: string | null; op: string; field: string | null; oldValue: unknown; newValue: unknown; by: string; session: string | null; note: string | null; at: number }): string {
  const val = (v: unknown): string => {
    if (v === null || v === undefined) return '—'
    const s = typeof v === 'string' ? v : JSON.stringify(v)
    return s.length > 120 ? s.slice(0, 120) + '…' : s
  }
  return `- #${r.id} ${new Date(r.at).toLocaleString('zh-CN', { hour12: false })} ${r.op}${r.field ? `（${r.field}）` : ''} @${r.by}${r.session ? ` · ${r.session.slice(0, 8)}` : ''}：${val(r.oldValue)} → ${val(r.newValue)}${r.note ? `｜${r.note}` : ''} [${r.itemId}]`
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
  /** 暂时禁用时统一提示（数据不删，不报错）。 */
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

  const withA = <T>(exec: ToolExec, fn: () => T): T => {
    const a = actorOf(exec)
    return service.withActor(a, fn)
  }

  // 1) wugu_boards
  add({
    name: 'wugu_boards',
    description: '列出当前工作区可用的看板（主看板与用户指定给本工作区的共享板），含节点统计（活跃/置顶/归档/完成任务）与归档状态。不返回条目正文。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        includeArchived: { type: 'boolean', description: '是否包含已归档的共享板（默认 false）' },
      },
    },
    output: { schema: { type: 'string' }, render: (_a: unknown, value: unknown) => [{ type: 'text', text: String(value ?? '') }] },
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
        return `- ${b.id} ${b.name}（${kind}${members}${arch}）：活跃节点 ${b.stats.active}，置顶 ${b.stats.pinned}，完成任务 ${b.stats.terminal}，归档 ${b.stats.archived}`
      })
      return `当前工作区可用看板：\n${lines.join('\n')}\n默认写入/读取目标是不带 board 参数的“主看板”；共享板需在调用中传 board。用 wugu_read 查看节点；新建主题用 wugu_add（不传 parentId），新建子条目传 parentId。`
    },
  })

  // 2) wugu_read
  add({
    name: 'wugu_read',
    description: '读取当前工作区可见的看板节点：传 id 读节点详情（含完整正文、层级路径、子树任务进度、version 与 fieldVersions）；或传 board（默认主看板）列出该板节点（可传 rootId 取整棵主题，或 parentId 取该父节点的直接子条目；可按 kind/status/tag/query/pinned 过滤）。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        id: { type: 'string', description: '节点 id，例如 KB-a1b2c3' },
        board: { type: 'string', description: '看板 id 或名称（缺省=当前工作区主看板）' },
        rootId: { type: 'string', description: '只返回该主题（根节点）的整棵可见子树' },
        parentId: { type: 'string', description: '只返回该节点的直接子节点' },
        pinned: { type: 'boolean', description: '只返回置顶（true）或未置顶（false）的节点' },
        kind: { type: 'string', enum: ['info', 'task'], description: '条目类型：info=信息条目；task=任务条目' },
        status: { type: 'string', enum: ['todo', 'doing', 'done'] },
        tag: { type: 'string' },
        query: { type: 'string', description: '按标题/正文/标签做文字包含搜索' },
        includeArchived: { type: 'boolean', description: '是否包含已归档节点（默认 false）' },
        includeTerminal: { type: 'boolean', description: '列表是否包含已完成任务 done（默认 false）' },
        limit: { type: 'integer', description: '最多返回条数（默认 20，上限 100）' },
      },
    },
    output: { schema: { type: 'string' }, render: (_a: unknown, value: unknown) => [{ type: 'text', text: String(value ?? '') }] },
    async execute(args: { id?: string; board?: string; rootId?: string; parentId?: string; pinned?: boolean; kind?: 'info' | 'task'; status?: string; tag?: string; query?: string; includeArchived?: boolean; includeTerminal?: boolean; limit?: number }, exec: ToolExec) {
      const hint = disabledHint(exec)
      if (hint !== null) return hint
      const workspaceId = wsOf(exec)
      return withA(exec, () => {
        if (args.id) {
          const it = service.getNode(workspaceId, args.id, { includeArchived: args.includeArchived === true })
          return formatItemDetail(it)
        }
        const limit = Math.min(Math.max(1, Number(args.limit ?? 20) || 20), 100)
        const res = service.listItems(workspaceId, {
          boardRef: args.board, rootId: args.rootId, parentId: args.parentId,
          kind: args.kind, status: args.status as TaskStatus | undefined, tag: args.tag, query: args.query,
          pinned: args.pinned, includeArchived: args.includeArchived, includeTerminal: args.includeTerminal, limit,
        })
        if (res.items.length === 0) return `没有匹配的节点（当前板过滤后为 0）。`
        const lines = res.items.map((it) => itemLine(it, true))
        const more = res.total > res.items.length ? `\n…共 ${res.total} 个节点，仅显示前 ${res.items.length} 个；可用 query/kind/status/tag 过滤或调大 limit（上限 100）。` : ''
        return `共 ${res.total} 个节点：\n${lines.join('\n')}${more}`
      })
    },
  })

  // 3) wugu_children
  add({
    name: 'wugu_children',
    description: '列出某节点的直接子条目（分页；不递归）。同级顺序按当前展示顺序：置顶子条目在前，新子条目放末尾。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['parentId'],
      properties: {
        parentId: { type: 'string', description: '父节点 id（主题或任意子条目）' },
        includeArchived: { type: 'boolean', description: '是否包含已归档子条目（默认 false）' },
        limit: { type: 'integer', description: '每页条数（默认 50，上限 100）' },
        offset: { type: 'integer', description: '分页偏移（从 0 开始；上一页返回的 nextOffset）' },
      },
    },
    output: { schema: { type: 'string' }, render: (_a: unknown, value: unknown) => [{ type: 'text', text: String(value ?? '') }] },
    async execute(args: { parentId: string; includeArchived?: boolean; limit?: number; offset?: number }, exec: ToolExec) {
      const hint = disabledHint(exec)
      if (hint !== null) return hint
      const workspaceId = wsOf(exec)
      return withA(exec, () => {
        const res = service.listChildren(workspaceId, args.parentId, { includeArchived: args.includeArchived === true, limit: args.limit, offset: args.offset })
        if (res.total === 0) return `节点 ${args.parentId} 没有子条目。`
        const lines = res.children.map((it) => itemLine(it))
        const paging = res.nextOffset !== null ? `\n（下一页：offset=${res.nextOffset}，共 ${res.total} 条）` : `\n（共 ${res.total} 条，已列完）`
        return `节点 ${args.parentId} 的直接子条目（按展示顺序；置顶在前、新条目在末尾）：\n${lines.join('\n')}${paging}`
      })
    },
  })

  // 4) wugu_add
  add({
    name: 'wugu_add',
    description: '新建节点（默认主看板）：不传 parentId = 新建主题（根）；传 parentId = 挂到该节点下作为子条目（放在同级末尾）。kind=task 为任务条目（带状态 todo/doing/done），kind=info 为信息条目（无状态）。一条一事：标题自明，正文给足细节，tags 写准关键词。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['title'],
      properties: {
        parentId: { type: 'string', description: '父节点 id；省略/空=新建主题（根）' },
        kind: { type: 'string', enum: ['info', 'task'], description: '条目类型：info=信息条目（无状态，默认）；task=任务条目' },
        title: { type: 'string', description: '一句话标题（≤200 字，独立可读）' },
        body: { type: 'string', description: 'Markdown 正文：细节、进展、决策理由等' },
        status: { type: 'string', enum: ['todo', 'doing', 'done'], description: '仅任务条目：缺省 todo' },
        tags: { type: 'array', items: { type: 'string' }, description: '关键词数组（供懒注入匹配与检索）' },
        pinned: { type: 'boolean', description: '是否置顶（默认 false）；置顶会在父条目下排最前并向相关会话发出极短变更提示' },
        board: { type: 'string', description: '目标看板 id 或名称；缺省=当前工作区主看板' },
        refs: { type: 'object', description: '可选引用：相关文件路径/消息/条目 id 等（自由结构 JSON）' },
      },
    },
    output: { schema: { type: 'string' }, render: (_a: unknown, value: unknown) => [{ type: 'text', text: String(value ?? '') }] },
    async execute(args: { parentId?: string; kind?: 'info' | 'task'; title: string; body?: string; status?: string; tags?: string[]; pinned?: boolean; board?: string; refs?: Record<string, unknown> }, exec: ToolExec) {
      const hint = disabledHint(exec)
      if (hint !== null) return hint
      const workspaceId = wsOf(exec)
      return withA(exec, () => {
        const it = service.addNode(workspaceId, {
          boardRef: args.board, parentId: args.parentId ?? null, kind: args.kind, title: args.title,
          body: args.body, status: args.status, tags: args.tags, pinned: args.pinned, refs: args.refs,
        })
        return `${args.parentId ? '已新增子条目' : '已新增主题'}：\n${formatItemDetail(it)}`
      })
    },
  })

  // 5) wugu_update
  add({
    name: 'wugu_update',
    description: '定向更新当前工作区可见的节点（只提交要改的字段）：title/body（全文替换）/append（追加正文）/tags/kind/refs/status/pinned。带 version 做整行乐观校验；或带 base（读取时 fieldVersions 的子集：content/meta/status/pinned）做字段级校验——别的会话改了其它字段不会冲突。冲突时返回最新内容，请合并后重试。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['id'],
      properties: {
        id: { type: 'string' },
        title: { type: 'string' },
        body: { type: 'string', description: '全文替换正文（与 append 二选一）' },
        append: { type: 'string', description: '追加到正文末尾（事务内读最新正文，永不覆盖先前写入）' },
        tags: { type: 'array', items: { type: 'string' } },
        kind: { type: 'string', enum: ['info', 'task'], description: '修改节点类型（info↔task）；info→task 默认 todo，task→info 清空状态' },
        status: { type: 'string', enum: ['todo', 'doing', 'done'], description: '任务状态（也可用 wugu_status）' },
        pinned: { type: 'boolean', description: 'true=置顶，false=取消置顶（也可用 wugu_pin）' },
        refs: { type: 'object' },
        version: { type: 'integer', description: '整行乐观锁：读取时的 version（推荐带）' },
        base: { type: 'object', description: '字段级乐观锁：读取时的 fieldVersions 子集（如 {content: 2, status: 1}）', additionalProperties: { type: 'integer' } },
        mode: { type: 'string', enum: ['atomic', 'merge-ok'], description: '字段冲突时：atomic（默认）整次不写；merge-ok 不冲突字段照常落库' },
      },
    },
    output: { schema: { type: 'string' }, render: (_a: unknown, value: unknown) => [{ type: 'text', text: String(value ?? '') }] },
    async execute(args: { id: string; title?: string; body?: string; append?: string; tags?: string[]; kind?: 'info' | 'task'; status?: string; pinned?: boolean; refs?: Record<string, unknown>; version?: number; base?: Record<string, number>; mode?: 'atomic' | 'merge-ok' }, exec: ToolExec) {
      const hint = disabledHint(exec)
      if (hint !== null) return hint
      const workspaceId = wsOf(exec)
      try {
        return withA(exec, () => {
          const it = service.updateNode(workspaceId, {
            id: args.id, title: args.title, body: args.body, append: args.append, tags: args.tags, kind: args.kind,
            status: args.status, pinned: args.pinned, refs: args.refs, version: args.version,
            base: args.base as UpdateNodeInput['base'], mode: args.mode,
          })
          return `已更新节点：\n${formatItemDetail(it)}`
        })
      } catch (e) {
        if (e instanceof WuguError && e.code === 'conflict') {
          const latest = e.extra.latest as Item | undefined
          const parts = [`更新冲突（conflict）：${e.message}`]
          if (e.extra.conflicts) parts.push(`冲突字段：${(e.extra.conflicts as Array<{ field: string; baseVersion: number; currentVersion: number }>).map((c) => `${c.field}（base=${c.baseVersion} → 当前=${c.currentVersion}）`).join('，')}`)
          if (latest) parts.push(`最新内容：\n${formatItemDetail(latest)}\n请合并改动后重试（用最新 version=${latest.version}，或 base 用最新 fieldVersions）。`)
          return parts.join('\n')
        }
        throw e
      }
    },
  })

  // 6) wugu_status
  add({
    name: 'wugu_status',
    description: '切换任务条目（kind=task）的状态：todo / doing / done，可任意互切、不级联；只改该节点自身。信息条目请先用 wugu_update 把 kind 改为 task。支持 expectedVersion / baseStatus 乐观校验。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['id', 'status'],
      properties: {
        id: { type: 'string' },
        status: { type: 'string', enum: ['todo', 'doing', 'done'] },
        expectedVersion: { type: 'integer', description: '可选：读取时的 version' },
        baseStatus: { type: 'integer', description: '可选：读取时的 fieldVersions.status' },
      },
    },
    output: { schema: { type: 'string' }, render: (_a: unknown, value: unknown) => [{ type: 'text', text: String(value ?? '') }] },
    async execute(args: { id: string; status: string; expectedVersion?: number; baseStatus?: number }, exec: ToolExec) {
      const hint = disabledHint(exec)
      if (hint !== null) return hint
      const workspaceId = wsOf(exec)
      if (!(TASK_STATUSES as readonly string[]).includes(args.status)) throw new WuguError('bad-request', `任务状态 ${args.status} 不合法（可选：todo/doing/done）`)
      try {
        return withA(exec, () => {
          const it = service.setStatus(workspaceId, args.id, args.status as TaskStatus, { expectedVersion: args.expectedVersion, baseStatus: args.baseStatus })
          return `已切换状态：${itemLine(it, true)}\n${formatItemDetail(it)}`
        })
      } catch (e) {
        if (e instanceof WuguError && e.code === 'conflict') {
          const latest = e.extra.latest as Item | undefined
          return `状态冲突（conflict）：${e.message}${latest ? `\n最新：${itemLine(latest)}（用最新 version=${latest.version} / fieldVersions.status=${latest.fieldVersions.status} 重试）` : ''}`
        }
        throw e
      }
    },
  })

  // 7) wugu_pin
  add({
    name: 'wugu_pin',
    description: '置顶或取消置顶节点（置顶相对父条目：置顶节点排在其父的直接子条目最前；主题置顶则在看板顶层置顶区）。置顶/取消置顶会向相关会话发出极短变更提示（只含数量+id）。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['id', 'pinned'],
      properties: {
        id: { type: 'string' },
        pinned: { type: 'boolean', description: 'true=置顶，false=取消置顶' },
        expectedVersion: { type: 'integer', description: '可选：读取时的 version' },
      },
    },
    output: { schema: { type: 'string' }, render: (_a: unknown, value: unknown) => [{ type: 'text', text: String(value ?? '') }] },
    async execute(args: { id: string; pinned: boolean; expectedVersion?: number }, exec: ToolExec) {
      const hint = disabledHint(exec)
      if (hint !== null) return hint
      const workspaceId = wsOf(exec)
      try {
        return withA(exec, () => {
          const it = service.pinNode(workspaceId, args.id, args.pinned === true, { expectedVersion: args.expectedVersion })
          return `${args.pinned ? '已置顶' : '已取消置顶'}：${itemLine(it, true)}\n${formatItemDetail(it)}`
        })
      } catch (e) {
        if (e instanceof WuguError && e.code === 'conflict') {
          const latest = e.extra.latest as Item | undefined
          return `置顶操作冲突（conflict）：${e.message}${latest ? `\n最新：${itemLine(latest)}（version=${latest.version}），请读取后重试` : ''}`
        }
        throw e
      }
    },
  })

  // 8) wugu_move
  add({
    name: 'wugu_move',
    description: '移动节点或调整同级排序（只支持同板移动；不设层数上限；不能成环）。传 parentId 换父（子条目换到同板另一节点下；根主题不能换父）；传 index（0=同级最前，省略=目标父同级末尾）或 sortOrder 指定位置；同级置顶条目始终排在前。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['id'],
      properties: {
        id: { type: 'string' },
        parentId: { type: 'string', description: '新父节点 id（同板；子条目不能移到顶层）' },
        index: { type: 'integer', description: '目标位置索引（0=同级最前；省略=末尾）' },
        sortOrder: { type: 'integer', description: '直接指定排序值（越大越前；与 index 二选一）' },
        expectedVersion: { type: 'integer', description: '可选：读取时的 version' },
        basePlace: { type: 'integer', description: '可选：读取时的 fieldVersions.place' },
      },
    },
    output: { schema: { type: 'string' }, render: (_a: unknown, value: unknown) => [{ type: 'text', text: String(value ?? '') }] },
    async execute(args: { id: string; parentId?: string; index?: number; sortOrder?: number; expectedVersion?: number; basePlace?: number }, exec: ToolExec) {
      const hint = disabledHint(exec)
      if (hint !== null) return hint
      const workspaceId = wsOf(exec)
      try {
        return withA(exec, () => {
          const it = service.moveNode(workspaceId, {
            id: args.id, parentId: args.parentId, index: args.index, sortOrder: args.sortOrder,
            expectedVersion: args.expectedVersion, basePlace: args.basePlace,
          })
          return `${it.moved ? '已移动' : '位置未变'}：${itemLine(it, true)}\n路径：${it.path.map((p) => p.title).join(' › ')}（version=${it.version}，place=${it.fieldVersions.place}）`
        })
      } catch (e) {
        if (e instanceof WuguError && e.code === 'conflict') {
          const latest = e.extra.latest as Item | undefined
          return `移动冲突（conflict）：${e.message}${latest ? `\n最新：${itemLine(latest)}（version=${latest.version}）` : ''}`
        }
        throw e
      }
    },
  })

  // 9) wugu_archive
  add({
    name: 'wugu_archive',
    description: '归档（存档）或恢复节点（任意节点含主题）。归档只写该节点自身的归档位：其后代全部折叠不可见、不可写，直到恢复；恢复只清该节点自身的归档位，曾被单独归档的后代保持归档。归档节点不参与懒注入与默认列表，但保留数据与历史。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['id'],
      properties: {
        id: { type: 'string' },
        restore: { type: 'boolean', description: 'true=恢复已归档节点（默认 false=归档）' },
        version: { type: 'integer', description: '可选：读取时的 version（乐观校验；不匹配返回 conflict）' },
      },
    },
    output: { schema: { type: 'string' }, render: (_a: unknown, value: unknown) => [{ type: 'text', text: String(value ?? '') }] },
    async execute(args: { id: string; restore?: boolean; version?: number }, exec: ToolExec) {
      const hint = disabledHint(exec)
      if (hint !== null) return hint
      const workspaceId = wsOf(exec)
      try {
        return withA(exec, () => {
          const it = service.archiveNode(workspaceId, args.id, args.restore === true, { version: args.version })
          const extra = args.restore === true
            ? `${it.revealedIds && it.revealedIds.length > 0 ? `\n重新可见的后代：${it.revealedIds.length} 个（${it.revealedIds.slice(0, 10).join('、')}${it.revealedIds.length > 10 ? '…' : ''}）` : ''}${it.stillArchivedIds && it.stillArchivedIds.length > 0 ? `\n仍保持归档的后代：${it.stillArchivedIds.length} 个` : ''}`
            : `${it.foldedIds && it.foldedIds.length > 0 ? `\n被折叠的后代：${it.foldedIds.length} 个（恢复该节点即可重新显示）` : ''}`
          return `${args.restore === true ? '已恢复' : '已归档'}节点：${itemLine(it, true)}${extra}`
        })
      } catch (e) {
        if (e instanceof WuguError && e.code === 'conflict') {
          const latest = e.extra.latest as Item | undefined
          return `归档操作冲突（conflict）：${e.message}${latest ? `\n最新：${itemLine(latest)}（version=${latest.version}）` : ''}`
        }
        throw e
      }
    },
  })

  // 10) wugu_history
  add({
    name: 'wugu_history',
    description: '分页查看当前工作区可用板内的操作历史（history_log：创建、修改、状态切换、置顶、移动、归档/恢复、物理删除等所有操作，新→旧排序）。可传 id 看某节点、rootId 看整棵主题、op/field/by 过滤；翻页用上一页返回的 nextCursor。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        id: { type: 'string', description: '只看某节点的历史（节点可已被删除）' },
        rootId: { type: 'string', description: '只看某主题整棵树的历史（含主题创建记录）' },
        board: { type: 'string', description: '限定某看板 id 或名称' },
        op: { type: 'string', description: '操作类型：create/update/status/pin/move/archive/restore/delete' },
        field: { type: 'string', description: '字段过滤（如 title/body/status/pinned/parentId）' },
        by: { type: 'string', description: '操作者过滤（user 或 session:<id>）' },
        limit: { type: 'integer', description: '每页条数（默认 20，上限 100）' },
        cursor: { type: 'string', description: '上一页返回的 nextCursor' },
      },
    },
    output: { schema: { type: 'string' }, render: (_a: unknown, value: unknown) => [{ type: 'text', text: String(value ?? '') }] },
    async execute(args: { id?: string; rootId?: string; board?: string; op?: string; field?: string; by?: string; limit?: number; cursor?: string }, exec: ToolExec) {
      const hint = disabledHint(exec)
      if (hint !== null) return hint
      const workspaceId = wsOf(exec)
      return withA(exec, () => {
        const page = service.queryHistory(workspaceId, {
          id: args.id, rootId: args.rootId, board: args.board, op: args.op as HistoryOp | undefined, field: args.field, by: args.by,
          limit: args.limit, cursor: args.cursor,
        })
        if (page.records.length === 0) return args.cursor ? '没有更多历史记录了。' : '没有匹配的历史记录。'
        const lines = page.records.map((r) => formatHistory(r))
        const more = page.nextCursor ? `\n（下一页请传 cursor="${page.nextCursor}"）` : '\n（已到最早记录）'
        return `操作历史（共显示本页 ${page.records.length} 条，新→旧）：\n${lines.join('\n')}${more}`
      })
    },
  })

  return disposers
}
