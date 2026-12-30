/**
 * 树节点模块：WuguBoardService 继承本基类。
 * 负责：板/工作区/迁移与 outbox/事件转发之外的一切「条目（节点）」逻辑——
 *   - 读取与视图（含层级路径 path / 深度 depth / 子树进度 progress）
 *   - 新建（主题或子条目放在同级末尾；kind=info/task）
 *   - 定向更新（字段级版本 base、整行 expectedVersion、append 追加）
 *   - 状态切换（任意互切、不级联）、置顶、移动（同板、无环）、归档折叠/恢复、物理删除（仅 UI）
 *   - 历史 history_log 写入（与节点变更同事务；项目库经 outbox `history` 事件转发到全局）
 * 事务内一律「重新读取当前行 → 校验 → 更新」，避免跨进程竞态；SQLITE_BUSY 标记为 busy。
 */
import type { DatabaseSync } from 'node:sqlite'
import {
  TASK_STATUSES,
  isValidStatus,
  type Board,
  type EventRow,
  type FieldVersions,
  type HistoryOp,
  type HistoryRow,
  type Item,
  type ItemKind,
  type PathNode,
  type ProgressInfo,
  type TaskStatus,
} from './types.js'
import { WuguError } from './errors.js'
import { newBoardId, newEventKey, newItemId, newMigrationId } from './ids.js'
import { insertOutbox, tx } from './db.js'
import { relayAll } from './relay.js'
import type { DatabaseRouter } from './router.js'
import type { WuguConfig } from './types.js'

export interface HostWorkspace {
  workspaceId: string
  path: string
  title: string
  sessionIds?: string[]
}

export interface HostBridge {
  listWorkspaces(): HostWorkspace[]
  onChanged?: (info: { boardId: string | null; seq: number; kind: string }) => void
}

export interface BoardRowRaw {
  id: string
  kind: 'primary' | 'shared'
  name: string
  location: 'project' | 'global'
  project_path: string | null
  workspace_id: string | null
  merged_into: string | null
  archived_at: number | null
  created_by: string
  created_at: number
  updated_at: number
  version: number
}

export interface ItemRowRaw {
  id: string
  board_id: string
  parent_id: string | null
  root_id: string
  kind: ItemKind
  title: string
  body: string
  tags: string
  status: string | null
  pinned_at: number | null
  sort_order: number
  created_workspace: string | null
  created_session: string | null
  created_by: string
  updated_workspace: string | null
  updated_session: string | null
  refs: string
  archived_at: number | null
  archived_by: string | null
  created_at: number
  updated_at: number
  version: number
  fv_content: number
  fv_meta: number
  fv_status: number
  fv_pinned: number
  fv_place: number
  fv_visibility: number
}

export interface Actor {
  actor: string
  sessionId?: string | null
}

export interface AddNodeInput {
  boardRef?: string | null
  /** 父节点 id：缺省/空 = 新建主题（根）；否则挂到该节点下（新子条目放同级末尾）。 */
  parentId?: string | null
  kind?: ItemKind
  title: string
  body?: string
  status?: string | null
  tags?: string[]
  pinned?: boolean
  refs?: Record<string, unknown>
}

export interface FieldBase {
  content?: number
  meta?: number
  status?: number
  pinned?: number
  place?: number
  visibility?: number
}

export interface UpdateNodeInput {
  id: string
  title?: string
  body?: string
  /** 追加到正文末尾（事务内读最新正文再追加，永不覆盖先前写入）。 */
  append?: string
  tags?: string[]
  kind?: ItemKind
  status?: string
  pinned?: boolean
  refs?: Record<string, unknown>
  /** 字段级基准：只校验本次要改的字段组（读取时的 fieldVersions）。 */
  base?: FieldBase
  /** 行级乐观锁（兼容旧行为；不匹配返回 conflict + 最新行）。 */
  version?: number
  expectedVersion?: number
  /** 'merge-ok'：有冲突字段时仍落库不冲突的字段（默认原子拒绝，整次不写）。 */
  mode?: 'atomic' | 'merge-ok'
  /** 正文全文替换时显式指定（body 与 append 二选一）。 */
  note?: string
}

export interface MoveNodeInput {
  id: string
  /** 新父节点；缺省/undefined = 不换父。null 表示移到最外层（仅当原父为根时合法）。 */
  parentId?: string | null
  /** 目标位置索引（0 = 同级最前；缺省 = 末尾）。 */
  index?: number
  /** 直接指定排序值（越大越前）。 */
  sortOrder?: number
  expectedVersion?: number
  basePlace?: number
}

export type MoveNodeResult = Item & { moved?: boolean }

export interface ListNodesFilter {
  boardRef?: string | null
  board?: string | null
  rootId?: string
  parentId?: string
  kind?: ItemKind
  status?: TaskStatus
  tag?: string
  query?: string
  pinned?: boolean
  includeArchived?: boolean
  /** 是否包含终态（done）任务；缺省 false（但是显式 status/query/pinned 过滤时等价于 true） */
  includeTerminal?: boolean
  /** 只取可见节点（自身及祖先均未归档）；缺省 true */
  onlyVisible?: boolean
}

export interface HistoryQuery {
  id?: string
  rootId?: string
  board?: string | null
  includeArchived?: boolean
  op?: string
  field?: string
  by?: string
  limit?: number
  /** 上一页返回的 nextCursor：取比它更早（id 更小）的记录 */
  cursor?: string
  since?: number
}

export interface HistoryPage {
  records: HistoryRow[]
  nextCursor: string | null
}

const MAX_TITLE = 200
const MAX_BODY = 100_000
const MAX_TAGS = 32
const MAX_TAG_LEN = 40
/** 发给会话的极短提示里列出的 id 数上限 */
const MAX_NOTICE_IDS = 3
/** 历史记录里 old/new 值截断长度 */
const HISTORY_VALUE_MAX = 4000

export abstract class WuguBoardCore {
  readonly globalDb: DatabaseSync
  protected readonly cfg: WuguConfig
  /** 当前同步调用链里的操作者（工具/HTTP handler 在执行期间临时设置，finally 还原）。支持嵌套。 */
  private readonly actorStack: Array<{ actor: string; sessionId: string | null }> = []

  constructor(
    readonly router: DatabaseRouter,
    readonly cfgRef: WuguConfig,
    protected readonly host: HostBridge,
  ) {
    this.globalDb = router.globalDb
    this.cfg = cfgRef
  }

  // ── 供子类实现/调用的抽象钩子 ──
  protected abstract itemDbFor(row: BoardRowRaw): DatabaseSync | null
  protected abstract itemDbForWrite(row: BoardRowRaw, createProject?: boolean): DatabaseSync | null
  protected abstract resolveTargetBoard(workspaceId: string, boardRef?: string | null): BoardRowRaw
  protected abstract assertNotMigrating(boardId: string): void
  protected abstract primaryOf(workspaceId: string): BoardRowRaw
  protected abstract allBoardsOf(workspaceId: string, includeArchived: boolean): Board[]
  protected abstract boardToView(row: BoardRowRaw): Board
  protected abstract assertItemVisible(workspaceId: string, itemRow: ItemRowRaw, board: BoardRowRaw | undefined): void

  // ════════════════════════════════ 操作者（当前调用者） ════════════════════════════════

  /** 在给定操作者下执行同步函数（工具/HTTP handler 用）；finally 还原。 */
  withActor<T>(actor: { actor: string; sessionId?: string | null }, fn: () => T): T {
    this.actorStack.push({ actor: actor.actor, sessionId: actor.sessionId ?? null })
    try { return fn() } finally { this.actorStack.pop() }
  }

  protected currentActor(): { actor: string; sessionId: string | null } {
    return this.actorStack[this.actorStack.length - 1] ?? { actor: 'user', sessionId: null }
  }

  // ════════════════════════════════ 基础：DB 路由与行读取 ════════════════════════════════

  private newSqlContext(workspaceId: string, boardId: string): { db: DatabaseSync; kind: 'project' | 'global' } | null {
    const board = this.globalDb.prepare(`SELECT * FROM boards WHERE id = ?`).get(boardId) as BoardRowRaw | undefined
    if (!board) return null
    if (board.location === 'global') return { db: this.globalDb, kind: 'global' }
    // 项目库：该板对应的 project_path（可能已迁移/归档）
    if (board.project_path) {
      const db = this.itemDbFor(board)
      if (db) return { db, kind: 'project' }
    }
    // 兜底：当前工作区的各个项目板库
    const rows = this.globalDb
      .prepare(`SELECT * FROM boards WHERE location = 'project' AND (workspace_id = ? OR id IN (SELECT board_id FROM workspace_boards WHERE workspace_id = ?))`)
      .all(workspaceId, workspaceId) as unknown as BoardRowRaw[]
    for (const b of rows) {
      const db = this.itemDbFor(b)
      if (db && db.prepare(`SELECT 1 AS x FROM items WHERE board_id = ? LIMIT 1`).get(boardId)) return { db, kind: 'project' }
    }
    return null
  }

  /** 读某节点的原始行（按 id 在给定库/全局查）。 */
  protected readNodeRow(db: DatabaseSync, id: string): ItemRowRaw | undefined {
    return db.prepare(`SELECT * FROM items WHERE id = ?`).get(id) as unknown as ItemRowRaw | undefined
  }

  /** 按 id 在当前工作区可见的库里找节点（返回行 + 库 + 板）；找不到/不可见抛错。 */
  protected locateNode(workspaceId: string, id: string, opts: { includeBoardArchived?: boolean } = {}): { row: ItemRowRaw; db: DatabaseSync; board: BoardRowRaw } {
    if (typeof id !== 'string' || !/^KB-[0-9a-z]{6}$/i.test(id)) throw new WuguError('not-found', `节点 ${String(id)} 不存在`)
    const gRow = this.readNodeRow(this.globalDb, id)
    if (gRow) {
      const board = this.globalDb.prepare(`SELECT * FROM boards WHERE id = ?`).get(gRow.board_id) as BoardRowRaw | undefined
      this.assertItemVisible(workspaceId, gRow, board)
      return { row: gRow, db: this.globalDb, board: board! }
    }
    const projectBoards = this.globalDb
      .prepare(`SELECT * FROM boards WHERE location = 'project' AND (workspace_id = ? OR id IN (SELECT board_id FROM workspace_boards WHERE workspace_id = ?))`)
      .all(workspaceId, workspaceId) as unknown as BoardRowRaw[]
    const visibleBoards = new Set(this.allBoardsOf(workspaceId, true).map((x) => x.id))
    for (const b of projectBoards) {
      const pdb = this.itemDbFor(b)
      if (pdb === null) continue
      const pRow = this.readNodeRow(pdb, id)
      if (pRow) {
        const board = (this.globalDb.prepare(`SELECT * FROM boards WHERE id = ?`).get(pRow.board_id) as BoardRowRaw | undefined) ?? b
        if (!visibleBoards.has(board.id)) {
          throw new WuguError('not-visible', `节点 ${id} 不可见（不属于当前工作区的可用板）`)
        }
        return { row: pRow, db: pdb, board }
      }
    }
    const primary = this.primaryOf(workspaceId)
    const db = this.itemDbFor(primary)
    if (db !== null) {
      const pRow = this.readNodeRow(db, id)
      if (pRow) return { row: pRow, db, board: (this.globalDb.prepare(`SELECT * FROM boards WHERE id = ?`).get(pRow.board_id) as BoardRowRaw | undefined) ?? primary }
    }
    throw new WuguError('not-found', `节点 ${id} 不存在，或不属于当前工作区的可用板`)
  }

  /** 某板同库全部节点（board_id 匹配）。 */
  protected allNodesOfBoard(db: DatabaseSync, boardId: string): ItemRowRaw[] {
    return db.prepare(`SELECT * FROM items WHERE board_id = ? ORDER BY sort_order DESC, created_at ASC, id ASC`).all(boardId) as unknown as ItemRowRaw[]
  }

  private ancestorsOf(row: ItemRowRaw, byId: Map<string, ItemRowRaw>): ItemRowRaw[] {
    const out: ItemRowRaw[] = []
    let cur: ItemRowRaw | undefined = row
    let guard = 0
    while (cur && guard++ < 10_000) {
      const p = cur.parent_id ? byId.get(cur.parent_id) : undefined
      if (!p) break
      out.unshift(p)
      cur = p
    }
    return out
  }

  /** 节点自身是否可见：自身及所有祖先均未归档。 */
  protected isRowVisible(row: ItemRowRaw, byId: Map<string, ItemRowRaw>): boolean {
    if (row.archived_at !== null) return false
    return this.ancestorsOf(row, byId).every((a) => a.archived_at === null)
  }

  /** 直接子节点（可见者；可见父的子节点只要自身未归档就可见）。 */
  private childrenOf(parentId: string, byId: Map<string, ItemRowRaw>): ItemRowRaw[] {
    const out: ItemRowRaw[] = []
    for (const r of byId.values()) if (r.parent_id === parentId) out.push(r)
    // 展示顺序：置顶者在前（pinned_at 新→旧），其余按 sort_order 降序、created_at 升序、id。
    out.sort((x, y) => {
      const px = x.pinned_at, py = y.pinned_at
      if (px !== null && py !== null) return (px - py) || (y.sort_order - x.sort_order) || (x.created_at - y.created_at) || x.id.localeCompare(y.id)
      if (px !== null) return -1
      if (py !== null) return 1
      return (y.sort_order - x.sort_order) || (x.created_at - y.created_at) || x.id.localeCompare(y.id)
    })
    return out
  }

  /** 状态判定是否为任务终态（done 也算「完成」，但子树进度里都计入 done）。 */
  protected statusIsTerminal(status: string | null): boolean {
    return status === 'done' || status === 'resolved' || status === 'superseded'
  }

  /** 计算一个节点（未归档子树）的进度：自身（若 task 且未归档）+ 未归档后代。 */
  protected computeProgress(root: ItemRowRaw, byId: Map<string, ItemRowRaw>): ProgressInfo {
    let total = 0, done = 0, doing = 0
    const visit = (row: ItemRowRaw): void => {
      if (row.archived_at !== null) return
      if (row.kind === 'task') {
        total++
        if (row.status === 'done') done++
        else {
          if (row.status === 'doing') doing++
        }
      }
      for (const c of this.childrenOf(row.id, byId)) visit(c)
    }
    visit(root)
    return { total, done, pending: total - done, doing }
  }

  /** 可见子树中直接/间接未归档后代的 id 列表（不含自身），深优先。 */
  protected descendantsOf(root: ItemRowRaw, byId: Map<string, ItemRowRaw>, visibleOnly = true): ItemRowRaw[] {
    const out: ItemRowRaw[] = []
    const visit = (row: ItemRowRaw): void => {
      for (const c of this.childrenOf(row.id, byId)) {
        if (visibleOnly && c.archived_at !== null) continue
        out.push(c)
        visit(c)
      }
    }
    visit(root)
    return out
  }

  /** 子树里的全部节点（含自身；不受归档影响），用于物理删除/快照。 */
  protected fullSubtree(root: ItemRowRaw, byId: Map<string, ItemRowRaw>): ItemRowRaw[] {
    const out: ItemRowRaw[] = [root]
    const visit = (row: ItemRowRaw): void => {
      for (const c of this.childrenOf(row.id, byId)) {
        out.push(c)
        visit(c)
      }
    }
    visit(root)
    return out
  }

  /** 路径（根 → 本节点），每项 {id,title,kind,status}。 */
  protected pathOf(row: ItemRowRaw, byId: Map<string, ItemRowRaw>): PathNode[] {
    const chain = [...this.ancestorsOf(row, byId), row]
    return chain.map((n) => ({ id: n.id, title: n.title, kind: n.kind, status: n.status }))
  }

  /** 可见子树计数：直接子条目数 + 全部后代数（不含自身；跳过已归档节点及其子树）。 */
  protected computeTreeCounts(root: ItemRowRaw, byId: Map<string, ItemRowRaw>): { direct: number; total: number } {
    let children = 0
    let descendants = 0
    const visit = (row: ItemRowRaw): void => {
      for (const c of this.childrenOf(row.id, byId)) {
        if (c.archived_at !== null) continue
        descendants++
        visit(c)
      }
    }
    for (const c of this.childrenOf(root.id, byId)) {
      if (c.archived_at !== null) continue
      children++
    }
    visit(root)
    return { direct: children, total: descendants }
  }

  /** 行 → 对外视图（path/progress 由调用方传入，或现场计算）。 */
  protected rowToItem(row: ItemRowRaw, byId?: Map<string, ItemRowRaw>, board?: BoardRowRaw): Item {
    const map = byId ?? new Map<string, ItemRowRaw>([[row.id, row]])
    const progress = this.computeProgress(row, map)
    const tree = this.computeTreeCounts(row, map)
    return {
      id: row.id,
      boardId: row.board_id,
      ...(board ? { boardName: board.name, boardKind: board.kind } : {}),
      parentId: row.parent_id,
      rootId: row.root_id,
      path: this.pathOf(row, map),
      depth: this.ancestorsOf(row, map).length,
      kind: row.kind,
      title: row.title,
      body: row.body,
      tags: parseJsonArray(row.tags),
      status: row.status,
      pinnedAt: row.pinned_at,
      sortOrder: row.sort_order,
      createdWorkspace: row.created_workspace,
      createdSession: row.created_session,
      createdBy: row.created_by,
      updatedWorkspace: row.updated_workspace,
      updatedSession: row.updated_session,
      refs: parseJsonObject(row.refs),
      archivedAt: row.archived_at,
      archivedBy: row.archived_by,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      version: row.version,
      fieldVersions: {
        content: row.fv_content,
        meta: row.fv_meta,
        status: row.fv_status,
        pinned: row.fv_pinned,
        place: row.fv_place,
        visibility: row.fv_visibility,
      },
      progress,
      tree,
    }
  }

  /** 在某个板的完整节点视图里按 id 找并转视图（含 boardName/boardKind）。 */
  protected itemViewOf(workspaceId: string, row: ItemRowRaw, db: DatabaseSync, board: BoardRowRaw): Item {
    const byId = new Map<string, ItemRowRaw>()
    for (const r of this.allNodesOfBoard(db, row.board_id)) byId.set(r.id, r)
    byId.set(row.id, row)
    return this.rowToItem(row, byId, board)
  }

  // ════════════════════════════════ 写辅助：事件 / 历史 ════════════════════════════════

  /** 写一条事件到指定库的 outbox（项目库会经 relay 转发到全局 events）。 */
  protected emitEvent(db: DatabaseSync, kind: string, itemId: string | null, boardId: string, actor: Actor, workspace: string | null, data: Record<string, unknown>, now: number): void {
    insertOutbox(db, {
      eventKey: newEventKey(),
      kind,
      itemId,
      boardId,
      actor: actor.actor,
      workspace,
      session: actor.sessionId ?? null,
      data,
      at: now,
    })
  }

  private cleanHistoryValue(v: unknown): string | null {
    if (v === undefined || v === null) return null
    let text: string
    if (typeof v === 'string') text = v
    else {
      try { text = JSON.stringify(v) } catch { text = String(v) }
    }
    if (text.length > HISTORY_VALUE_MAX) return text.slice(0, HISTORY_VALUE_MAX) + '…（已截断）'
    return text
  }

  /**
   * 写一条操作历史（与节点变更同事务）。
   *  - 全局库节点：直接 INSERT 全局 history_log；
   *  - 项目库节点：INSERT 项目 history_log，并经 outbox `history` 事件转发到全局（带 relayKey 幂等）。
   */
  protected writeHistory(db: DatabaseSync, entry: {
    boardId: string
    itemId: string
    rootId: string | null
    op: HistoryOp
    field?: string | null
    oldValue?: unknown
    newValue?: unknown
    actor: Actor
    workspace: string | null
    note?: string | null
    at: number
  }): void {
    const oldJson = this.cleanHistoryValue(entry.oldValue)
    const newJson = this.cleanHistoryValue(entry.newValue)
    db.prepare(
      `INSERT INTO history_log (board_id, item_id, root_id, op, field, old_value, new_value, by, workspace, session, note, at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(
      entry.boardId, entry.itemId, entry.rootId, entry.op, entry.field ?? null, oldJson, newJson,
      entry.actor.actor, entry.workspace, entry.actor.sessionId ?? null, entry.note ?? null, entry.at,
    )
    if (db === this.globalDb) return
    // 项目库 → 经 outbox 转发到全局 history_log
    const relayKey = newEventKey()
    const row = {
      board_id: entry.boardId,
      item_id: entry.itemId,
      root_id: entry.rootId,
      op: entry.op,
      field: entry.field ?? null,
      old_value: oldJson,
      new_value: newJson,
      by: entry.actor.actor,
      workspace: entry.workspace,
      session: entry.actor.sessionId ?? null,
      note: entry.note ?? null,
      at: entry.at,
    }
    insertOutbox(db, {
      eventKey: newEventKey(),
      kind: 'history',
      itemId: entry.itemId,
      boardId: entry.boardId,
      actor: entry.actor.actor,
      workspace: entry.workspace,
      session: entry.actor.sessionId ?? null,
      data: { relayKey, row },
      at: entry.at,
    })
  }

  // ════════════════════════════════ 新建节点 ════════════════════════════════

  addNode(workspaceId: string, input: AddNodeInput, actor?: Actor): Item {
    const act: Actor = actor ?? this.currentActor()
    const kind: ItemKind = input.kind === 'info' ? 'info' : 'task'
    const title = normalizeTitle(input.title)
    const body = normalizeBody(input.body ?? '')
    const tags = normalizeTags(input.tags ?? [])
    let status: TaskStatus | null = null
    if (kind === 'task') {
      status = (input.status ?? 'todo') as TaskStatus
      if (!isValidStatus('task', status)) throw new WuguError('bad-request', `任务状态 ${String(input.status)} 不合法（可选：todo/doing/done）`)
    } else if (input.status !== undefined && input.status !== null) {
      throw new WuguError('bad-request', '信息条目（info）没有任务状态；请改传 kind="task" 或省略 status')
    }
    const board = this.resolveTargetBoard(workspaceId, input.boardRef)
    this.assertNotMigrating(board.id)
    const db = this.itemDbForWrite(board, true)
    if (db === null) throw new WuguError('not-found', '目标看板的数据存储不可用（项目库目录缺失）')
    const id = this.allocateItemId(db)
    const now = Date.now()
    const pinned = input.pinned === true

    return this.withBusy(() => {
      let parentId: string | null = null
      let rootId = id
      let sortOrder = 0
      let pinnedAt: number | null = pinned ? now : null
      const row: ItemRowRaw = {
        id, board_id: board.id, parent_id: null, root_id: id, kind, title, body, tags: JSON.stringify(tags),
        status, pinned_at: pinnedAt, sort_order: 0, created_workspace: workspaceId, created_session: act.sessionId ?? null,
        created_by: act.actor, updated_workspace: workspaceId, updated_session: act.sessionId ?? null,
        refs: JSON.stringify(input.refs ?? {}), archived_at: null, archived_by: null, created_at: now, updated_at: now,
        version: 1, fv_content: 1, fv_meta: 1, fv_status: 1, fv_pinned: 1, fv_place: 1, fv_visibility: 1,
      }
      tx(db, () => {
        if (input.parentId !== undefined && input.parentId !== null && String(input.parentId).length > 0) {
          const pid = String(input.parentId)
          const prow = this.readNodeRow(db, pid)
          if (!prow || prow.board_id !== board.id) {
            throw new WuguError('not-found', `父节点 ${pid} 不存在或不在本板（子条目只能挂到同板节点下）`)
          }
          const byId = new Map<string, ItemRowRaw>()
          for (const r of this.allNodesOfBoard(db, board.id)) byId.set(r.id, r)
          if (!this.isRowVisible(prow, byId)) throw new WuguError('archived', `父节点 ${pid} 已归档（或其祖先已归档），请先恢复父节点再加子条目`)
          parentId = pid
          rootId = prow.root_id
          // 新子条目放同级末尾（sort_order 最小）
          const sib = this.childrenOf(pid, byId)
          sortOrder = sib.length === 0 ? 0 : Math.min(...sib.map((s) => s.sort_order)) - 1
          // 置顶相对父条目：新子条目若有「已置顶的兄弟」，则插在最前已置顶兄弟之前；否则放同级末尾
          const firstPinned = sib.find((s) => s.pinned_at !== null)
          if (pinnedAt !== null && firstPinned) {
            pinnedAt = firstPinned.pinned_at !== null ? Math.max(firstPinned.pinned_at - 1, 1) : pinnedAt
            if (pinnedAt <= 0) pinnedAt = 1
          }
          row.parent_id = parentId
          row.root_id = rootId
          row.sort_order = sortOrder
          row.pinned_at = pinnedAt
        }
        db.prepare(
          `INSERT INTO items (id, board_id, parent_id, root_id, kind, title, body, tags, status, pinned_at, sort_order,
             created_workspace, created_session, created_by, updated_workspace, updated_session, refs, archived_at, archived_by,
             created_at, updated_at, version, fv_content, fv_meta, fv_status, fv_pinned, fv_place, fv_visibility)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        ).run(
          row.id, row.board_id, row.parent_id, row.root_id, row.kind, row.title, row.body, row.tags, row.status, row.pinned_at, row.sort_order,
          row.created_workspace, row.created_session, row.created_by, row.updated_workspace, row.updated_session, row.refs, row.archived_at, row.archived_by,
          row.created_at, row.updated_at, row.version, row.fv_content, row.fv_meta, row.fv_status, row.fv_pinned, row.fv_place, row.fv_visibility,
        )
        this.emitEvent(db, 'item_created', id, board.id, act, workspaceId, { kind, status, pinned: pinnedAt !== null, title, parentId, rootId }, now)
        this.writeHistory(db, { boardId: board.id, itemId: id, rootId, op: 'create', field: null, oldValue: null, newValue: { kind, title, status, parentId }, actor: act, workspace: workspaceId, at: now })
        if (pinnedAt !== null) {
          this.emitEvent(db, 'item_pinned', id, board.id, act, workspaceId, { title, kind, status, pinned: true }, now)
          this.writeHistory(db, { boardId: board.id, itemId: id, rootId, op: 'pin', field: 'pinned_at', oldValue: false, newValue: true, actor: act, workspace: workspaceId, at: now })
        }
      })
      this.afterWrite(board.id, pinned ? 'item_pinned' : 'item_created')
      const saved = this.readNodeRow(db, id)!
      // 置顶条目（或被置顶的祖先之下）的内容新增也提示：发 pinned_descendant_changed（不发 item_created，
      // 由 pinnedChangesFor 归并到最上层置顶祖先）；只看父链上是否有置顶祖先，不含自身。
      const hasPinnedAncestor = saved.parent_id !== null && this.ancestorsOf(saved, new Map([[saved.id, saved]])).some((a) => a.pinned_at !== null)
      if (hasPinnedAncestor) {
        this.emitEvent(db, 'pinned_descendant_changed', saved.id, board.id, act, workspaceId, { rootId: saved.root_id, parentId: saved.parent_id, change: 'created' }, now)
        this.afterWrite(board.id, 'pinned_descendant_changed')
      }
      return this.itemViewOf(workspaceId, saved, db, board)
    })
  }

  private allocateItemId(targetDb: DatabaseSync): string {
    for (let i = 0; i < 50; i++) {
      const candidate = newItemId()
      if (this.globalDb.prepare(`SELECT 1 AS x FROM items WHERE id = ?`).get(candidate)) continue
      let exists = false
      try {
        exists = targetDb !== this.globalDb && targetDb.prepare(`SELECT 1 AS x FROM items WHERE id = ?`).get(candidate) !== undefined
      } catch { /* ignore */ }
      if (exists) continue
      const p = this.router.projectFiles().some((file) => {
        try { return this.router.projectDb(file, false)?.prepare(`SELECT 1 AS x FROM items WHERE id = ?`).get(candidate) !== undefined } catch { return false }
      })
      if (!p) return candidate
    }
    throw new WuguError('internal', '无法分配唯一节点 id')
  }

  /** 写后：relay 到全局 events，并通知 Host 订阅者。返回最新 events seq。 */
  protected afterWrite(boardId: string | null, kind: string): number {
    try {
      relayAll(this.router)
    } catch { /* relay 失败留到下次轮询 */ }
    const seqRow = this.globalDb.prepare(`SELECT COALESCE(MAX(seq), 0) AS seq FROM events`).get() as { seq: number }
    try {
      this.host.onChanged?.({ boardId, seq: seqRow.seq, kind })
    } catch { /* ignore */ }
    return seqRow.seq
  }

  /** 执行写事务并把 SQLite 忙错误转成 WuguError('busy')。 */
  protected withBusy<T>(fn: () => T): T {
    try {
      return fn()
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e)
      if (/SQLITE_BUSY|database is locked|SQLITE_LOCKED/i.test(m)) {
        throw new WuguError('busy', '看板数据库正忙（并发写入），请稍后重试')
      }
      throw e
    }
  }

  // ════════════════════════════════ 读取 ════════════════════════════════

  /** 单节点详情（含路径/进度/字段版本）。已归档节点默认报 archived 错误（includeArchived 可读）。 */
  getNode(workspaceId: string, id: string, opts: { includeArchived?: boolean } = {}): Item {
    const { row, db, board } = this.locateNode(workspaceId, id)
    const byId = new Map<string, ItemRowRaw>()
    for (const r of this.allNodesOfBoard(db, row.board_id)) byId.set(r.id, r)
    byId.set(row.id, row)
    const visible = this.isRowVisible(row, byId)
    if (!visible && !opts.includeArchived) {
      const why = row.archived_at !== null ? '已归档' : '被已归档的祖先折叠'
      throw new WuguError('archived', `节点 ${id} ${why}（需先恢复；或传 includeArchived 读取）`)
    }
    return this.rowToItem(row, byId, board)
  }

  /**
   * 节点列表。语义（v0.5）：
   *  - 默认返回「可见节点」（自身及祖先均未归档），顶层为全部主题（含其子树行）；
   *  - includeArchived=true：同时返回自身被直接归档的节点（折叠节点在树视图里按可见性隐藏）；
   *  - parentId 指定：只返回该父的直接子节点（same board，且该父可见/或 includeArchived）；
   *  - rootId 指定：只返回该主题（must be visible）的整棵可见子树；
   *  - 旧参数 category/tag/query/pinned/status 仍支持。
   */
  listNodes(workspaceId: string, filter: ListNodesFilter = {}): Item[] {
    const board = this.resolveTargetBoard(workspaceId, filter.boardRef ?? filter.board ?? null)
    const db = this.itemDbFor(board)
    if (db === null) return []
    const rows = this.allNodesOfBoard(db, board.id)
    const byId = new Map<string, ItemRowRaw>()
    for (const r of rows) byId.set(r.id, r)
    const q = filter.query?.trim().toLowerCase() ?? ''
    const includeArchived = filter.includeArchived === true
    const includeTerminal = filter.includeTerminal !== undefined
      ? filter.includeTerminal
      : (filter.status !== undefined || filter.query !== undefined || filter.pinned === true)
    const pinnedOnly = filter.pinned === true
    const pinnedNot = filter.pinned === false
    let candidates: ItemRowRaw[]
    if (filter.parentId !== undefined) {
      const pid = filter.parentId
      const prow = byId.get(pid)
      if (!prow) throw new WuguError('not-found', `节点 ${pid} 不存在或不在本板`)
      if (!includeArchived && !this.isRowVisible(prow, byId)) {
        const hasVisible = this.childrenOf(pid, byId).some((c) => this.isRowVisible(c, byId))
        if (!hasVisible) throw new WuguError('archived', `节点 ${pid} 已归档或被折叠`)
      }
      candidates = this.childrenOf(pid, byId)
    } else if (filter.rootId !== undefined) {
      const rid = filter.rootId
      const root = byId.get(rid)
      if (!root) throw new WuguError('not-found', `主题 ${rid} 不存在或不在本板`)
      if (!includeArchived && !this.isRowVisible(root, byId)) throw new WuguError('archived', `主题 ${rid} 已归档`)
      candidates = this.fullSubtree(root, byId)
    } else {
      candidates = rows
    }
    const out: ItemRowRaw[] = []
    for (const r of candidates) {
      if (!includeArchived && r.archived_at !== null) continue
      if (!includeArchived && !this.isRowVisible(r, byId)) continue
      if (filter.kind !== undefined && r.kind !== filter.kind) continue
      if (filter.status !== undefined && r.status !== filter.status) continue
      if (!includeTerminal && filter.status === undefined && r.kind === 'task' && r.status === 'done') continue
      if (pinnedOnly && r.pinned_at === null) continue
      if (pinnedNot && r.pinned_at !== null) continue
      const tags = parseJsonArray(r.tags)
      if (filter.tag !== undefined && !tags.some((t) => t.toLowerCase() === filter.tag!.toLowerCase())) continue
      if (q !== '') {
        const hay = `${r.title}\n${r.body}\n${tags.join(' ')}`.toLowerCase()
        if (!hay.includes(q)) continue
      }
      out.push(r)
    }
    return out.map((r) => this.rowToItem(r, byId, board))
  }

  /** 兼容旧 listItems：按板列出节点（旧参数 category 映射到 kind）。 */
  listItems(workspaceId: string, filter: ListNodesFilter & { category?: string } = {}): { items: Item[]; total: number; truncated: boolean } {
    const kind = filter.kind ?? (filter.category === 'work' ? 'task' : filter.category === 'issue' || filter.category === 'decision' ? 'info' : undefined)
    const all = this.listNodes(workspaceId, { ...filter, kind })
    const limit = filter.limit
    if (limit === undefined) return { items: all, total: all.length, truncated: false }
    const n = Math.min(Math.max(1, Number(limit) || 100), 500)
    return { items: all.slice(0, n), total: all.length, truncated: all.length > n }
  }

  /** 直接子节点（分页）：只给父的直接子条目；新子条目在末尾、置顶兄弟在前。 */
  listChildren(workspaceId: string, parentId: string, opts: { includeArchived?: boolean; limit?: number; offset?: number } = {}): { parentId: string; children: Item[]; total: number; nextOffset: number | null } {
    const { row, db, board } = this.locateNode(workspaceId, parentId)
    const byId = new Map<string, ItemRowRaw>()
    for (const r of this.allNodesOfBoard(db, row.board_id)) byId.set(r.id, r)
    byId.set(row.id, row)
    if (!opts.includeArchived && !this.isRowVisible(row, byId)) {
      const hasVisible = this.childrenOf(parentId, byId).some((c) => this.isRowVisible(c, byId))
      if (!hasVisible) throw new WuguError('archived', `节点 ${parentId} 已归档或被折叠`)
    }
    let kids = this.childrenOf(parentId, byId)
    if (!opts.includeArchived) kids = kids.filter((k) => this.isRowVisible(k, byId))
    const limit = Math.min(Math.max(1, Number(opts.limit ?? 50) || 50), 100)
    const offset = Math.max(0, Number(opts.offset ?? 0) || 0)
    const page = kids.slice(offset, offset + limit)
    return {
      parentId,
      children: page.map((r) => this.rowToItem(r, byId, board)),
      total: kids.length,
      nextOffset: offset + page.length < kids.length ? offset + page.length : null,
    }
  }

  // ════════════════════════════════ 定向更新 / append / 状态 / 置顶 ════════════════════════════════

  /** 字段组 → 本次要校验的 base 字段与实际修改的列。 */
  private patchPlan(input: UpdateNodeInput, row: ItemRowRaw): {
    fields: Record<'content' | 'meta' | 'status' | 'pinned', boolean>
    next: { title: string; body: string; refs: string; tags: string[]; kind: ItemKind; status: string | null; pinnedAt: number | null }
    changed: string[]
    appendChanged: boolean
  } {
    const append = input.append
    if (input.body !== undefined && append !== undefined) {
      throw new WuguError('bad-request', 'body（全文替换）与 append（追加）不能同时给')
    }
    const nextKind: ItemKind = input.kind ?? row.kind
    const kindChanged = nextKind !== row.kind
    const tags = input.tags !== undefined ? normalizeTags(input.tags) : parseJsonArray(row.tags)
    const title = input.title !== undefined ? normalizeTitle(input.title) : row.title
    const refs = input.refs !== undefined ? input.refs : parseJsonObject(row.refs)
    let body = row.body
    if (input.body !== undefined) body = normalizeBody(input.body)
    let appendChanged = false
    if (append !== undefined) {
      if (typeof append !== 'string' || append.trim().length === 0) throw new WuguError('bad-request', 'append 必须是非空字符串')
      const act = this.currentActor()
      const stamp = `\n\n— 追加 by ${act.actor}${act.sessionId ? ` (session:${act.sessionId})` : ''} · ${new Date().toLocaleString('zh-CN', { hour12: false })} —\n`
      const candidate = row.body.length === 0 ? append : `${row.body}${stamp}${append}`
      body = normalizeBody(candidate)
      appendChanged = true
    }
    let nextStatus: string | null = row.status
    if (nextKind !== 'task') {
      if (input.status !== undefined && input.status !== null && input.status !== row.status) {
        throw new WuguError('bad-request', '信息条目（info）没有任务状态')
      }
      nextStatus = null
      if (kindChanged) nextStatus = null
    } else {
      if (kindChanged) nextStatus = input.status ?? 'todo'
      else if (input.status !== undefined) nextStatus = input.status
      if (!isValidStatus('task', nextStatus)) throw new WuguError('bad-request', `任务状态 ${String(nextStatus)} 不合法（可选：todo/doing/done）`)
    }
    const wasPinned = row.pinned_at !== null
    const pinnedNow = input.pinned !== undefined ? input.pinned : wasPinned
    const pinnedAt = pinnedNow ? (wasPinned ? row.pinned_at : Date.now()) : null
    const changed: string[] = []
    if (title !== row.title) changed.push('title')
    if (body !== row.body) changed.push(input.body !== undefined ? 'body' : 'append')
    if (JSON.stringify(tags) !== JSON.stringify(parseJsonArray(row.tags))) changed.push('tags')
    if (nextKind !== row.kind) changed.push('kind')
    if (nextStatus !== row.status) changed.push('status')
    if (pinnedAt !== row.pinned_at) changed.push('pinned')
    if (JSON.stringify(refs) !== JSON.stringify(parseJsonObject(row.refs))) changed.push('refs')
    return {
      fields: {
        content: title !== row.title || body !== row.body || JSON.stringify(refs) !== JSON.stringify(parseJsonObject(row.refs)),
        meta: JSON.stringify(tags) !== JSON.stringify(parseJsonArray(row.tags)) || nextKind !== row.kind,
        status: nextStatus !== row.status,
        pinned: pinnedAt !== row.pinned_at,
      },
      next: { title, body, refs: JSON.stringify(refs), tags, kind: nextKind, status: nextStatus, pinnedAt },
      changed,
      appendChanged,
    }
  }

  private fvOf(row: ItemRowRaw, field: 'content' | 'meta' | 'status' | 'pinned'): number {
    return field === 'content' ? row.fv_content : field === 'meta' ? row.fv_meta : field === 'status' ? row.fv_status : row.fv_pinned
  }

  /**
   * 定向更新节点（PATCH）。规则：
   *  - 只提交要改的字段；不给 body 不清空正文；append 在事务内读最新正文再追加；
   *  - base：本次修改涉及的字段组逐一校验，落后且值确实不同 → 字段冲突；默认整次原子拒绝；
   *    mode:'merge-ok' 时不冲突的字段组照常落库；缺失 base 字段组不做字段级校验；
   *  - version / expectedVersion：整行乐观锁（旧行为），与 base 同给时先校验；
   *  - 冲突时抛 WuguError('conflict', …, { conflicts, latest: Item })。
   */
  updateNode(workspaceId: string, input: UpdateNodeInput, actor?: Actor): Item {
    const nearActor = actor ?? this.currentActor()
    return this.withBusy(() => this.withActor(nearActor, () => {
      const { row: pre, db, board } = this.locateNode(workspaceId, input.id)
      this.assertNotMigrating(board.id)
      this.ensureNodeWritable(pre, board, db, workspaceId)
      const expected = input.expectedVersion ?? input.version
      let resultRow: ItemRowRaw | null = null
      const mode = input.mode === 'merge-ok' ? 'merge-ok' : 'atomic'
      const now0 = Date.now()
      tx(db, () => {
        // 事务内重新读取最新行：并发写以后到者为最新
        const row = this.readNodeRow(db, input.id)
        if (!row || row.board_id !== board.id) throw new WuguError('not-found', `节点 ${input.id} 不存在`)
        const byId = new Map<string, ItemRowRaw>()
        for (const r of this.allNodesOfBoard(db, board.id)) byId.set(r.id, r)
        byId.set(row.id, row)
        const latestItem = (): Item => this.rowToItem(row, byId, board)
        if (expected !== undefined && expected !== row.version) {
          throw new WuguError('conflict', `节点 ${input.id} 已被其他会话/界面更新（当前 version=${row.version}，你提交的是 ${expected}），请刷新后重试`, { latest: latestItem() })
        }
        // 显式的任务状态变更只能通过 status 字段（或 setStatus）；不允许在 task 上把 status 显式置空
        if (row.kind === 'task' && input.kind !== 'info' && input.status === null) {
          throw new WuguError('bad-request', '任务状态不能为空（可选：todo/doing/done）；要改为无状态请把 kind 设为 info')
        }
        const plan = this.patchPlan(input, row)
        const base = input.base ?? {}
        const conflicts: Array<{ field: string; baseVersion: number; currentVersion: number }> = []
        const blocked: Array<'content' | 'meta' | 'status' | 'pinned'> = []
        for (const field of ['content', 'meta', 'status', 'pinned'] as const) {
          if (!plan.fields[field]) continue
          const b = base[field]
          if (typeof b !== 'number') continue
          const cur = this.fvOf(row, field)
          if (b !== cur) {
            conflicts.push({ field, baseVersion: b, currentVersion: cur })
            blocked.push(field)
          }
        }
        if (conflicts.length > 0 && mode === 'atomic') {
          throw new WuguError('conflict', `字段版本冲突：${conflicts.map((c) => `${c.field}（base=${c.baseVersion}，当前=${c.currentVersion}）`).join('，')}；未写入任何字段，请读取最新内容后重试`, { conflicts, latest: latestItem() })
        }
        // 合并：不冲突的字段组照常落库；冲突字段组保持原值
        let title = row.title, body = row.body, refs = row.refs
        let tags = parseJsonArray(row.tags), kind: ItemKind = row.kind, status: string | null = row.status, pinnedAt = row.pinned_at
        const changed: string[] = []
        if (plan.fields.content && !blocked.includes('content')) {
          title = plan.next.title; body = plan.next.body; refs = plan.next.refs
          changed.push(...plan.changed.filter((f) => ['title', 'body', 'append', 'refs'].includes(f)))
        }
        if (plan.fields.meta && !blocked.includes('meta')) {
          tags = plan.next.tags; kind = plan.next.kind
          changed.push(...plan.changed.filter((f) => f === 'tags' || f === 'kind'))
        }
        if (plan.fields.status && !blocked.includes('status')) {
          if (kind !== 'task') {
            // status 只可能在「kind 不是 task」时变化：task→info 清空状态（或 info 的非法 status 被忽略）
            if (status !== null) { status = null; changed.push('status') }
          } else {
            status = plan.next.status
            if (status !== row.status) changed.push('status')
          }
        }
        // 若 kind 从 task 改成 info（无论 status 字段是否单独提交），任务状态清空
        if (kind !== 'task' && status !== null && (row.kind === 'task' || plan.fields.status)) {
          status = null
          if (!changed.includes('status')) changed.push('status')
        }
        // task→info 清空状态属于本事务的一部分；info→task 默认 todo（当未显式给 status 时）
        if (plan.fields.pinned && !blocked.includes('pinned')) {
          pinnedAt = plan.next.pinnedAt
          changed.push('pinned')
        }
        const statusChanged = status !== row.status
        if (changed.length === 0) {
          if (conflicts.length > 0) {
            throw new WuguError('conflict', `字段版本冲突：${conflicts.map((c) => `${c.field}（base=${c.baseVersion}，当前=${c.currentVersion}）`).join('，')}，且在 merge-ok 下没有可写入的改动`, { conflicts, latest: latestItem() })
          }
          resultRow = row
          return
        }
        const bumpContent = (plan.fields.content && !blocked.includes('content')) ? 1 : 0
        const bumpMeta = (plan.fields.meta && !blocked.includes('meta')) ? 1 : 0
        const bumpStatus = statusChanged ? 1 : 0
        const bumpPinned = pinnedAt !== row.pinned_at ? 1 : 0
        db.prepare(
          `UPDATE items SET title=?, body=?, tags=?, kind=?, status=?, pinned_at=?, refs=?, updated_at=?, updated_workspace=?, updated_session=?,
             version=version+1, fv_content=fv_content+?, fv_meta=fv_meta+?, fv_status=fv_status+?, fv_pinned=fv_pinned+? WHERE id=? AND version=?`,
        ).run(title, body, JSON.stringify(tags), kind, status, pinnedAt, refs, now0, workspaceId, nearActor.sessionId ?? null, bumpContent, bumpMeta, bumpStatus, bumpPinned, row.id, row.version)
        const newRow = this.readNodeRow(db, row.id)!
        // 事件：纯置顶变化 → item_pinned/item_unpinned；纯状态变化 → status_changed；其它 → item_updated
        const pinChange = pinnedAt !== row.pinned_at
        const onlyStatus = statusChanged && changed.length === 1
        const eventKind = pinChange ? (pinnedAt !== null ? 'item_pinned' : 'item_unpinned') : onlyStatus ? 'status_changed' : 'item_updated'
        this.emitEvent(db, eventKind, row.id, board.id, nearActor, workspaceId, {
          fields: changed, title, pinned: pinnedAt !== null, kind, status, from: row.status, to: status, rootId: newRow.root_id,
        }, now0)
        // 置顶提示：非「仅置顶变化」的修改，若节点自身或其祖先是置顶节点 → 追加 pinned_descendant_changed（不含正文）
        if (!pinChange) {
          const pinnedSelf = this.pinnedAncestorOf(newRow, db)
          if (pinnedSelf) {
            this.emitEvent(db, 'pinned_descendant_changed', pinnedSelf.id, board.id, nearActor, workspaceId, {
              changedId: row.id, pinnedId: pinnedSelf.id, change: 'content_changed', fields: changed, title: pinnedSelf.title, pinned: true,
            }, now0)
          }
        }
        // 历史：逐字段写（append 记录追加后的完整正文，便于审计）
        for (const f of changed) {
          const oldV = f === 'title' ? row.title : f === 'body' || f === 'append' ? row.body : f === 'refs' ? row.refs : f === 'tags' ? row.tags : f === 'kind' ? row.kind : f === 'status' ? row.status : f === 'pinned' ? row.pinned_at !== null : undefined
          const newV = f === 'title' ? title : f === 'body' || f === 'append' ? body : f === 'refs' ? refs : f === 'tags' ? JSON.stringify(tags) : f === 'kind' ? kind : f === 'status' ? status : f === 'pinned' ? pinnedAt !== null : undefined
          const op: HistoryOp = f === 'status' ? 'status' : f === 'pinned' ? 'pin' : 'update'
          this.writeHistory(db, { boardId: board.id, itemId: row.id, rootId: newRow.root_id, op, field: f, oldValue: oldV, newValue: newV, actor: nearActor, workspace: workspaceId, note: f === 'pinned' ? (pinnedAt !== null ? '置顶' : '取消置顶') : f === 'status' ? `${oldV ?? '—'} → ${newV ?? '—'}` : undefined, at: now0 })
        }
        resultRow = newRow
      })
      this.afterWrite(board.id, 'item_updated')
      const saved = resultRow ?? this.readNodeRow(db, input.id)!
      return this.itemViewOf(workspaceId, saved, db, board)
    }))
  }

  /** 返回 row 的祖先链（含自身）上最上层「置顶」节点（用于置顶子树变更提示）；没有则 null。 */
  private pinnedAncestorOf(row: ItemRowRaw, db: DatabaseSync): ItemRowRaw | null {
    const byId = new Map<string, ItemRowRaw>()
    for (const r of this.allNodesOfBoard(db, row.board_id)) byId.set(r.id, r)
    const self = byId.get(row.id) ?? row
    const chain = [...this.ancestorsOf(self, byId), self]
    return chain.find((a) => a.pinned_at !== null) ?? null
  }

  private locateNodeQuiet(boardId: string): DatabaseSync | null {
    const board = this.globalDb.prepare(`SELECT * FROM boards WHERE id = ?`).get(boardId) as BoardRowRaw | undefined
    if (!board) return null
    if (board.location === 'global') return this.globalDb
    return this.itemDbFor(board)
  }

  private ensureNodeWritable(row: ItemRowRaw, _board: BoardRowRaw, db: DatabaseSync, _workspaceId: string): void {
    if (row.archived_at !== null) throw new WuguError('archived', `节点 ${row.id} 已归档，请先恢复`)
    const byId = new Map<string, ItemRowRaw>()
    for (const r of this.allNodesOfBoard(db, row.board_id)) byId.set(r.id, r)
    byId.set(row.id, row)
    const ancestors = this.ancestorsOf(row, byId)
    const archivedAnc = ancestors.find((a) => a.archived_at !== null)
    if (archivedAnc) throw new WuguError('archived', `节点 ${row.id} 被已归档的祖先 ${archivedAnc.id} 折叠（不可写），请先恢复祖先 ${archivedAnc.id}`)
  }

  /** 切换任务状态（任意互切、不级联）。info 节点报错。 */
  setStatus(workspaceId: string, id: string, status: TaskStatus, opts: { expectedVersion?: number; baseStatus?: number } = {}, actor?: Actor): Item {
    const a = actor ?? this.currentActor()
    return this.withBusy(() => this.withActor(a, () => {
      const { row: pre, db, board } = this.locateNode(workspaceId, id)
      this.assertNotMigrating(board.id)
      this.ensureNodeWritable(pre, board, db, workspaceId)
      let out: ItemRowRaw | null = null
      const now = Date.now()
      tx(db, () => {
        const row = this.readNodeRow(db, id)
        if (!row || row.board_id !== board.id) throw new WuguError('not-found', `节点 ${id} 不存在`)
        const byId = new Map<string, ItemRowRaw>()
        for (const r of this.allNodesOfBoard(db, board.id)) byId.set(r.id, r)
        byId.set(row.id, row)
        if (row.kind !== 'task') throw new WuguError('bad-request', `节点 ${id} 是信息条目（info），没有任务状态；可用 wugu_update 传 kind='task' 转为任务`)
        if (!isValidStatus('task', status)) throw new WuguError('bad-request', `任务状态 ${String(status)} 不合法（可选：todo/doing/done）`)
        if (opts.expectedVersion !== undefined && opts.expectedVersion !== row.version) {
          throw new WuguError('conflict', `节点 ${id} 已被更新（当前 version=${row.version}，提交的是 ${opts.expectedVersion}），请重新读取后重试`, { latest: this.rowToItem(row, byId, board) })
        }
        if (opts.baseStatus !== undefined && opts.baseStatus !== row.fv_status) {
          throw new WuguError('conflict', `字段版本冲突：status（base=${opts.baseStatus}，当前=${row.fv_status}）`, { conflicts: [{ field: 'status', baseVersion: opts.baseStatus, currentVersion: row.fv_status }], latest: this.rowToItem(row, byId, board) })
        }
        // 同值：幂等（不写库、不写历史、不产生事件、不递增版本）
        if (row.status === status) {
          out = row
          return
        }
        db.prepare(`UPDATE items SET status=?, updated_at=?, updated_workspace=?, updated_session=?, version=version+1, fv_status=fv_status+1 WHERE id=? AND version=?`)
          .run(status, now, workspaceId, a.sessionId ?? null, id, row.version)
        const newRow = this.readNodeRow(db, id)!
        this.emitEvent(db, 'status_changed', id, board.id, a, workspaceId, { from: row.status, to: status, rootId: newRow.root_id, kind: 'task' }, now)
        this.writeHistory(db, { boardId: board.id, itemId: id, rootId: newRow.root_id, op: 'status', field: 'status', oldValue: row.status, newValue: status, actor: a, workspace: workspaceId, note: `${row.status} → ${status}`, at: now })
        // 置顶子树：置顶节点或其可见后代的状态变化 → 追加 pinned_descendant_changed（不含正文）
        const pinnedSelf = this.pinnedAncestorOf(newRow, db)
        if (pinnedSelf) {
          this.emitEvent(db, 'pinned_descendant_changed', pinnedSelf.id, board.id, a, workspaceId, {
            changedId: id, pinnedId: pinnedSelf.id, change: 'status', title: pinnedSelf.title, pinned: true, status,
          }, now)
        }
        out = newRow
      })
      this.afterWrite(board.id, 'status_changed')
      const saved = out ?? this.readNodeRow(db, id)!
      return this.itemViewOf(workspaceId, saved, db, board)
    }))
  }

  /** 置顶/取消置顶（独立工具 wugu_pin 与 wugu_update(pinned) 共用）。位置：置顶后在该父的子条目最前。 */
  pinNode(workspaceId: string, id: string, pinned: boolean, opts: { expectedVersion?: number } = {}, actor?: Actor): Item {
    return this.updateNode(workspaceId, { id, pinned, expectedVersion: opts.expectedVersion }, actor)
  }

  // ════════════════════════════════ 移动 / 排序 ════════════════════════════════

  moveNode(workspaceId: string, input: MoveNodeInput, actor?: Actor): MoveNodeResult {
    const a = actor ?? this.currentActor()
    return this.withBusy(() => this.withActor(a, () => {
      const { row: pre, db, board } = this.locateNode(workspaceId, input.id)
      this.assertNotMigrating(board.id)
      this.ensureNodeWritable(pre, board, db, workspaceId)
      let outRow: ItemRowRaw | null = null
      let moved = false
      const now = Date.now()
      tx(db, () => {
        const byId = new Map<string, ItemRowRaw>()
        for (const r of this.allNodesOfBoard(db, board.id)) byId.set(r.id, r)
        const row = byId.get(input.id)!
        if (input.expectedVersion !== undefined && input.expectedVersion !== row.version) {
          throw new WuguError('conflict', `节点 ${input.id} 已被更新（当前 version=${row.version}，提交的是 ${input.expectedVersion}），请重新读取后重试`, { latest: this.rowToItem(row, byId, board) })
        }
        if (input.basePlace !== undefined && input.basePlace !== row.fv_place) {
          throw new WuguError('conflict', `字段版本冲突：place（base=${input.basePlace}，当前=${row.fv_place}）`, { conflicts: [{ field: 'place', baseVersion: input.basePlace, currentVersion: row.fv_place }], latest: this.rowToItem(row, byId, board) })
        }
        const oldParent = row.parent_id
        // 目标父
        let newParent: string | null = oldParent
        if (input.parentId !== undefined) {
          if (row.parent_id === null) {
            // 根节点（主题）：parentId 必须仍为 null（不能挂到别的节点下）
            if (input.parentId !== null) throw new WuguError('bad-request', '主题（根节点）不能挂到其它节点下；只能对子条目换父或在同级调整顺序')
            newParent = null
          } else {
            if (input.parentId === null) throw new WuguError('bad-request', '只支持同板移动：子条目不能移到树的顶层（需指定同板内存在的父节点）')
            if (input.parentId === row.id) throw new WuguError('cycle', '不能把节点移动到它自己下面')
            const prow = byId.get(input.parentId)
            if (!prow) throw new WuguError('not-found', `父节点 ${input.parentId} 不存在或不在本板（只支持同板移动）`)
            if (!this.isRowVisible(prow, byId)) throw new WuguError('archived', `目标父节点 ${input.parentId} 已归档或被折叠，不能挂载`)
            // 无环：新父不能是自身后代
            const descIds = new Set(this.descendantsOf(row, byId, false).map((d) => d.id))
            if (descIds.has(input.parentId)) throw new WuguError('cycle', `不能把节点 ${row.id} 移动到它自己的后代 ${input.parentId} 下面（会成环）`)
            newParent = input.parentId
          }
        }
        const oldRoot = row.root_id
        // 新的 root_id：若换父，取新父链的根（newParent 的 root_id）；移出到同父不变
        let newRoot: string
        if (newParent === oldParent) newRoot = row.root_id
        else if (newParent === null) newRoot = row.id
        else newRoot = byId.get(newParent)!.root_id
        // 同级排序：同级按「置顶者在前（pinned_at 大者在前），其余按 sort_order 降序、created_at、id」
        // 为支持「插到第 index 位」且不破坏置顶者的相对位置，用稀疏整数 key（间距 1024）并重归一化该组。
        const all = [...byId.values()]
        const compareSib = (x: ItemRowRaw, y: ItemRowRaw): number => {
          const px = x.pinned_at !== null, py = y.pinned_at !== null
          if (px !== py) return px ? -1 : 1
          if (px && py) { if (x.pinned_at !== y.pinned_at) return (y.pinned_at! - x.pinned_at!); return (y.sort_order - x.sort_order) || (x.created_at - y.created_at) || x.id.localeCompare(y.id) }
          return (y.sort_order - x.sort_order) || (x.created_at - y.created_at) || x.id.localeCompare(y.id)
        }
        const sibs = all.filter((r) => r.parent_id === newParent && r.id !== row.id).sort(compareSib)
        const parentChanged = newParent !== oldParent
        const sortBefore = row.sort_order
        const updates: Array<{ id: string; sort: number }> = []
        let sort: number
        if (input.sortOrder !== undefined) {
          sort = Math.floor(Number(input.sortOrder))
          if (!Number.isFinite(sort)) throw new WuguError('bad-request', 'sortOrder 必须是数字')
        } else if (input.index !== undefined) {
          const ordered = [...sibs]
          const idx = Math.max(0, Math.min(ordered.length, Math.floor(Number(input.index) || 0)))
          ordered.splice(idx, 0, row)
          const n = ordered.length
          ordered.forEach((r, i) => updates.push({ id: r.id, sort: (n - i) * 1024 }))
          sort = (n - idx) * 1024
          if (!Number.isFinite(sort)) sort = Math.floor(Number(input.index) || 0) * 1024
        } else {
          // 默认：放到目标父同级末尾（置顶者仍在最前；未置顶按 sort_order 排在最后）
          if (row.pinned_at !== null) {
            // 置顶节点：放到「同层置顶者之后、非置顶者之前」的最末
            const pinnedSibs = sibs.filter((r) => r.pinned_at !== null)
            sort = pinnedSibs.length === 0 ? 0 : Math.min(...pinnedSibs.map((s) => s.sort_order)) - 1
          } else {
            sort = sibs.length === 0 ? 0 : Math.min(...sibs.map((s) => s.sort_order)) - 1
          }
        }
        if (!parentChanged && updates.length === 0 && sort === sortBefore) { outRow = row; return }
        // 更新自身
        db.prepare(`UPDATE items SET parent_id=?, root_id=?, sort_order=?, updated_at=?, updated_workspace=?, updated_session=?, version=version+1, fv_place=fv_place+1 WHERE id=? AND version=?`)
          .run(newParent, newRoot, sort, now, workspaceId, a.sessionId ?? null, row.id, row.version)
        // 更新同组兄弟排序（insertAt 归一化）
        for (const u of updates) {
          if (u.id === row.id) continue
          if (u.sort !== byId.get(u.id)!.sort_order) {
            db.prepare(`UPDATE items SET sort_order=? WHERE id=?`).run(u.sort, u.id)
          }
        }
        // 换父：整棵子树刷新 root_id（自身已在上面更新）
        if (newRoot !== oldRoot) {
          const desc = this.descendantsOf(row, byId, false)
          const upd = db.prepare(`UPDATE items SET root_id=? WHERE id=?`)
          for (const d of desc) upd.run(newRoot, d.id)
        }
        moved = true
        const newRow = this.readNodeRow(db, row.id)!
        this.emitEvent(db, 'node_moved', row.id, board.id, a, workspaceId, { fromParent: oldParent, toParent: newParent, fromRoot: oldRoot, toRoot: newRoot, fromSort: sortBefore, toSort: sort, rootId: newRoot }, now)
        this.writeHistory(db, { boardId: board.id, itemId: row.id, rootId: newRoot, op: 'move', field: parentChanged ? 'parentId' : 'sortOrder', oldValue: { parentId: oldParent, rootId: oldRoot, sortOrder: sortBefore }, newValue: { parentId: newParent, rootId: newRoot, sortOrder: sort }, actor: a, workspace: workspaceId, note: parentChanged ? `移动到 ${newParent ?? '根'} 下` : '调整排序', at: now })
        outRow = newRow
      })
      this.afterWrite(board.id, 'node_moved')
      const saved = outRow ?? this.readNodeRow(db, input.id)!
      const view = this.itemViewOf(workspaceId, saved, db, board)
      return { ...view, moved }
    }))
  }

  // ════════════════════════════════ 归档（级联折叠）/ 恢复 ════════════════════════════════

  archiveNode(workspaceId: string, id: string, restore: boolean, opts: { version?: number; expectedVersion?: number } = {}, actor?: Actor): Item & { foldedIds?: string[]; revealedIds?: string[]; stillArchivedIds?: string[] } {
    const a = actor ?? this.currentActor()
    return this.withBusy(() => this.withActor(a, () => {
      const { row: pre, db, board } = this.locateNode(workspaceId, id)
      this.assertNotMigrating(board.id)
      const expected = opts.expectedVersion ?? opts.version
      if (expected !== undefined && expected !== pre.version) {
        throw new WuguError('conflict', `节点 ${id} 已被更新（当前 version=${pre.version}），请刷新后重试`, { latest: this.itemViewOf(workspaceId, pre, db, board) })
      }
      let outRow: ItemRowRaw | null = null
      let foldedIds: string[] = []
      let revealedIds: string[] = []
      let stillArchivedIds: string[] = []
      const now = Date.now()
      tx(db, () => {
        const byId = new Map<string, ItemRowRaw>()
        for (const r of this.allNodesOfBoard(db, board.id)) byId.set(r.id, r)
        const row = byId.get(id)!
        if (expected !== undefined && expected !== row.version) {
          throw new WuguError('conflict', `节点 ${id} 已被更新（当前 version=${row.version}），请刷新后重试`, { latest: this.rowToItem(row, byId, board) })
        }
        const ancestors = this.ancestorsOf(row, byId)
        const archivedAnc = ancestors.find((x) => x.archived_at !== null)
        if (!restore) {
          if (row.archived_at !== null) { outRow = row; return }
          // 归档：只写自身 archived_at；未归档后代全部折叠（不写它们的 archived_at）
          const visibleDesc = this.descendantsOf(row, byId, true)
          foldedIds = visibleDesc.map((d) => d.id)
          db.prepare(`UPDATE items SET archived_at=?, archived_by=?, updated_at=?, version=version+1, fv_visibility=fv_visibility+1 WHERE id=? AND version=?`).run(now, a.actor, now, row.id, row.version)
          const newRow = this.readNodeRow(db, id)!
          this.emitEvent(db, 'node_archived', id, board.id, a, workspaceId, { title: row.title, foldedIds, rootId: newRow.root_id }, now)
          this.writeHistory(db, { boardId: board.id, itemId: id, rootId: newRow.root_id, op: 'archive', field: 'archived_at', oldValue: null, newValue: now, actor: a, workspace: workspaceId, note: foldedIds.length > 0 ? `归档并折叠 ${foldedIds.length} 个后代` : '归档', at: now })
          outRow = newRow
          return
        }
        // 恢复：只清自身 archived_at；被折叠的后代随祖先恢复可见（自身归档的保持归档）
        if (row.archived_at === null) {
          if (archivedAnc) throw new WuguError('archived', `节点 ${id} 未直接归档，但被已归档的祖先 ${archivedAnc.id} 折叠；请先恢复祖先 ${archivedAnc.id}`)
          outRow = row
          return
        }
        db.prepare(`UPDATE items SET archived_at=NULL, archived_by=NULL, updated_at=?, version=version+1, fv_visibility=fv_visibility+1 WHERE id=? AND version=?`).run(now, id, row.version)
        const revivedRow = { ...row, archived_at: null, archived_by: null }
        const revivedMap = new Map(byId); revivedMap.set(id, this.readNodeRow(db, id)!)
        if (!archivedAnc) {
          for (const d of this.descendantsOf(revivedRow, revivedMap, false)) {
            if (d.archived_at === null) revealedIds.push(d.id)
          }
        }
        // 仍被归档（自身归档，或被其它归档祖先折叠）的后代
        const descAll = this.descendantsOf(revivedRow, revivedMap, false)
        stillArchivedIds = descAll.filter((d) => d.archived_at !== null).map((d) => d.id)
        const newRow = this.readNodeRow(db, id)!
        this.emitEvent(db, 'node_restored', id, board.id, a, workspaceId, { title: row.title, revealedIds, stillArchivedIds, rootId: newRow.root_id }, now)
        this.writeHistory(db, { boardId: board.id, itemId: id, rootId: newRow.root_id, op: 'restore', field: 'archived_at', oldValue: row.archived_at, newValue: null, actor: a, workspace: workspaceId, note: `恢复（重新可见 ${revealedIds.length} 个后代，仍归档 ${stillArchivedIds.length} 个）`, at: now })
        outRow = newRow
      })
      this.afterWrite(board.id, restore ? 'node_restored' : 'node_archived')
      const saved = outRow ?? this.readNodeRow(db, id)!
      const view = this.itemViewOf(workspaceId, saved, db, board)
      return { ...view, foldedIds, revealedIds, stillArchivedIds }
    }))
  }

  // ════════════════════════════════ 物理删除（仅 UI） ════════════════════════════════

  /** 删除清单（UI 二次确认框用）：列出将删的全部节点（自身+全部后代，含已归档）。不产生侧效应。 */
  deletionPreview(workspaceId: string, id: string): { rootId: string; nodes: Array<{ id: string; kind: ItemKind; status: string | null; title: string; parentId: string | null; archived: boolean }>; total: number } {
    const { row, db } = this.locateNode(workspaceId, id)
    const byId = new Map<string, ItemRowRaw>()
    for (const r of this.allNodesOfBoard(db, row.board_id)) byId.set(r.id, r)
    byId.set(row.id, row)
    const all = this.fullSubtree(row, byId)
    return {
      rootId: id,
      total: all.length,
      nodes: all.map((n) => ({ id: n.id, kind: n.kind, status: n.status, title: n.title, parentId: n.parent_id, archived: !this.isRowVisible(n, byId) })),
    }
  }

  /** 物理删除节点及其全部后代（单事务、不可恢复；UI 二次确认后才可调用；模型无此入口）。 */
  deleteNode(workspaceId: string, id: string, opts: { version?: number } = {}, actor?: Actor): { deletedIds: string[]; total: number } {
    const a = actor ?? this.currentActor()
    return this.withBusy(() => this.withActor(a, () => {
      const { row: pre, db, board } = this.locateNode(workspaceId, id)
      this.assertNotMigrating(board.id)
      let deleted: ItemRowRaw[] = []
      const now = Date.now()
      tx(db, () => {
        const byId = new Map<string, ItemRowRaw>()
        for (const r of this.allNodesOfBoard(db, board.id)) byId.set(r.id, r)
        const row = byId.get(id)!
        if (opts.version !== undefined && opts.version !== row.version) {
          throw new WuguError('conflict', `节点 ${id} 已被更新（当前 version=${row.version}），请刷新后再删除`, { latest: this.rowToItem(row, byId, board) })
        }
        const all = this.fullSubtree(row, byId)
        deleted = all
        // 子先删、父后删（未来若加 FK 也安全）
        const del = db.prepare(`DELETE FROM items WHERE id = ? AND board_id = ?`)
        for (const n of [...all].reverse()) del.run(n.id, board.id)
        const snapshot = all.map((n) => ({ id: n.id, kind: n.kind, status: n.status, title: n.title, parentId: n.parent_id }))
        this.emitEvent(db, 'node_deleted', id, board.id, a, workspaceId, { title: row.title, deletedIds: all.map((n) => n.id), rootId: row.root_id }, now)
        this.writeHistory(db, { boardId: board.id, itemId: id, rootId: row.root_id, op: 'delete', field: null, oldValue: snapshot, newValue: null, actor: a, workspace: workspaceId, note: `物理删除（含自身及全部后代共 ${all.length} 个节点）`, at: now })
      })
      this.afterWrite(board.id, 'node_deleted')
      return { deletedIds: deleted.map((n) => n.id), total: deleted.length }
    }))
  }

  // ════════════════════════════════ 操作历史查询（分页） ════════════════════════════════

  /** 解析历史游标冲突：游标是一个全局历史行 id 的字符串数字（不透明即可）；返回比它更早的一页。 */
  queryHistory(workspaceId: string, q: HistoryQuery = {}): HistoryPage {
    const limit = Math.min(Math.max(1, Number(q.limit ?? 20) || 20), 100)
    const cursorId = q.cursor !== undefined && q.cursor !== null && q.cursor !== '' ? Number(q.cursor) : null
    if (cursorId !== null && (!Number.isFinite(cursorId) || cursorId < 0)) throw new WuguError('bad-request', '无效的 cursor')
    // 可见范围：当前工作区可用板（含归档板/归档节点：历史仍可查看）+ 指定 board 过滤
    const visibleBoards = this.allBoardsOf(workspaceId, true).map((b) => b.id)
    let boardIds: string[] = visibleBoards
    if (q.board !== undefined && q.board !== null && String(q.board).length > 0) {
      const b = this.resolveTargetBoard(workspaceId, String(q.board))
      boardIds = [b.id]
    }
    if (q.id) {
      // 校验节点可见性（存在且属于可用板）；节点可被物理删除后再查其历史 → 仅在历史里查找
      try { this.locateNode(workspaceId, q.id) } catch (e) {
        if (!(e instanceof WuguError) || (e.code !== 'not-found' && e.code !== 'not-visible' && e.code !== 'archived')) throw e
        if (e.code === 'not-visible') throw e
      }
    }
    if (q.rootId) {
      // 根必须对该工作区可见（不可见/不存在则拒绝）
      try { this.locateNode(workspaceId, q.rootId) } catch (e) {
        if (!(e instanceof WuguError) || (e.code !== 'not-found' && e.code !== 'not-visible' && e.code !== 'archived')) throw e
        if (e.code === 'not-visible') throw e
      }
    }
    const where: string[] = []
    const params: Array<string | number> = []
    if (boardIds.length === 0) return { records: [], nextCursor: null }
    where.push(`board_id IN (${boardIds.map(() => '?').join(',')})`)
    params.push(...boardIds)
    if (q.id) { where.push('item_id = ?'); params.push(q.id) }
    if (q.rootId) {
      // 整棵主题：root_id = 主题 id，或该主题本身的历史（含主题创建记录，root_id=自身）
      where.push('(root_id = ? OR item_id = ?)'); params.push(q.rootId, q.rootId)
    }
    if (q.op) { where.push('op = ?'); params.push(q.op) }
    if (q.field) { where.push('field = ?'); params.push(q.field) }
    if (q.by) { where.push(`"by" = ?`); params.push(q.by) }
    if (q.since !== undefined && Number.isFinite(Number(q.since))) { where.push('at >= ?'); params.push(Number(q.since)) }
    if (cursorId !== null) { where.push('id < ?'); params.push(cursorId) }
    const sql = `SELECT id, board_id, item_id, root_id, op, field, old_value, new_value, "by", workspace, session, note, at FROM history_log WHERE ${where.join(' AND ')} ORDER BY id DESC LIMIT ?`
    const rows = this.globalDb.prepare(sql).all(...params, limit + 1) as unknown as Array<{
      id: number; board_id: string; item_id: string; root_id: string | null; op: string; field: string | null; old_value: string | null; new_value: string | null; by: string; workspace: string | null; session: string | null; note: string | null; at: number
    }>
    const hasMore = rows.length > limit
    const page = hasMore ? rows.slice(0, limit) : rows
    const records: HistoryRow[] = page.map((r) => ({
      id: r.id, boardId: r.board_id, itemId: r.item_id, rootId: r.root_id, op: r.op, field: r.field,
      oldValue: parseMaybeJson(r.old_value), newValue: parseMaybeJson(r.new_value), by: r.by, workspace: r.workspace, session: r.session, note: r.note, at: r.at,
    }))
    return { records, nextCursor: hasMore && records.length > 0 ? String(records[records.length - 1]!.id) : null }
  }

  /** UI：某节点（含已删除节点）的历史分页。 */
  historyOfNode(workspaceId: string, itemId: string, opts: { limit?: number; cursor?: string } = {}): HistoryPage {
    if (typeof itemId !== 'string' || !/^KB-[0-9a-z]{6}$/i.test(itemId)) throw new WuguError('bad-request', '无效的节点 id')
    try { this.locateNode(workspaceId, itemId) } catch (e) {
      if (!(e instanceof WuguError) || (e.code !== 'not-found' && e.code !== 'archived')) throw e
    }
    return this.queryHistory(workspaceId, { id: itemId, limit: opts.limit, cursor: opts.cursor })
  }
}

// ── 通用工具函数（导出给同包的 service/inject/tools 复用） ──

export function normalizeTitle(value: unknown, label = '标题'): string {
  if (typeof value !== 'string') throw new WuguError('bad-request', `${label}必须是字符串`)
  const t = value.trim()
  if (t.length === 0) throw new WuguError('bad-request', `${label}不能为空`)
  if (t.length > MAX_TITLE) throw new WuguError('bad-request', `${label}过长（上限 ${MAX_TITLE} 字）`)
  return t
}

export function normalizeBody(value: unknown): string {
  if (typeof value !== 'string') throw new WuguError('bad-request', '正文必须是字符串')
  if (value.length > MAX_BODY) throw new WuguError('bad-request', `正文过长（上限 ${MAX_BODY} 字符）`)
  return value
}

export function normalizeTags(value: unknown): string[] {
  if (!Array.isArray(value)) throw new WuguError('bad-request', 'tags 必须是字符串数组')
  const out: string[] = []
  for (const raw of value) {
    if (typeof raw !== 'string') continue
    const t = raw.trim()
    if (t.length === 0) continue
    if (t.length > MAX_TAG_LEN) throw new WuguError('bad-request', `单个标签过长（上限 ${MAX_TAG_LEN} 字）：${t.slice(0, 20)}…`)
    if (!out.includes(t)) out.push(t)
  }
  if (out.length > MAX_TAGS) throw new WuguError('bad-request', `标签过多（上限 ${MAX_TAGS} 个）`)
  return out
}

export function parseJsonArray(text: string): string[] {
  try {
    const v = JSON.parse(text)
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []
  } catch {
    return []
  }
}

export function parseJsonObject(text: string): Record<string, unknown> {
  try {
    const v = JSON.parse(text)
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

function parseMaybeJson(text: string | null): unknown {
  if (text === null || text === undefined) return null
  try { return JSON.parse(text) } catch { return text }
}

export type { EventRow, Item }
