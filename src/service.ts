/**
 * WuguBoardService：wugu-board 唯一业务实现（方案第 3、4、5 节）。
 *
 * - 条目读写（工具与 UI 共用）：add/get/list/update/archive
 * - 板结构管理（仅 UI/管理入口）：共享板新建/指定/取消/指定/重命名/归档/恢复、
 *   工作区连接/断开（连接共板与单成员回归经 migrations 日志幂等迁移）
 * - 查询：可用板、增量刷新、置顶变更游标、懒注入打分
 *
 * 所有对 SQLite 的访问都经 DatabaseRouter 路由；每个条目只存在于一个库。
 */
import type { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdirSync, realpathSync } from 'node:fs'
import { join, resolve, isAbsolute } from 'node:path'
import { createHash } from 'node:crypto'
import {
  CATEGORY_STATUSES,
  isTerminal,
  type Board,
  type Category,
  type EventRow,
  type Item,
  type SharedBoardView,
  type WuguConfig,
  type WorkspaceInfo,
} from './types.js'
import { WuguError } from './errors.js'
import { newBoardId, newEventKey, newItemId, newMigrationId } from './ids.js'
import { getMeta, insertOutbox, setMeta, tx } from './db.js'
import { relayAll } from './relay.js'
import type { DatabaseRouter } from './router.js'

export interface HostWorkspace {
  workspaceId: string
  path: string
  title: string
  /** 该工作区的会话 id 列表（可选；用于按会话反查工作区） */
  sessionIds?: string[]
}

export interface HostBridge {
  /** 列出宿主登记的工作区（workspaceRegistry.list()）。拿不到时返回空数组。 */
  listWorkspaces(): HostWorkspace[]
  /** 宿主为 default 写入的回调（可选）：当写入时给出 webhook 通知 */
  onChanged?: (info: { boardId: string | null; seq: number; kind: string }) => void
}

export interface ItemPayload {
  id: string
  boardId: string
  category: Category
  status: string
  title: string
  body: string
  tags: string[]
  pinnedAt: number | null
  createdWorkspace: string | null
  createdSession: string | null
  createdBy: string
  refs: Record<string, unknown>
  archivedAt: number | null
  createdAt: number
  updatedAt: number
  version: number
  boardName?: string
  boardKind?: 'primary' | 'shared'
}

interface BoardRowRaw {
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

interface ItemRowRaw {
  id: string
  board_id: string
  category: Category
  status: string
  title: string
  body: string
  tags: string
  pinned_at: number | null
  created_workspace: string | null
  created_session: string | null
  created_by: string
  refs: string
  archived_at: number | null
  created_at: number
  updated_at: number
  version: number
}

interface MigrationPayload {
  kind: 'connect' | 'disconnect' | 'rebalance'
  targetBoardId: string
  workspaceIds: string[]
  sources: Array<{ boardId: string; projectPath: string | null; itemIds: string[] }>
  moveOut?: boolean
}

const MAX_TITLE = 200
const MAX_BODY = 100_000
const MAX_TAGS = 32
const MAX_TAG_LEN = 40

export class WuguBoardService {
  readonly globalDb: DatabaseSync
  private readonly cfg: WuguConfig
  constructor(
    readonly router: DatabaseRouter,
    readonly cfgRef: WuguConfig,
    private readonly host: HostBridge,
  ) {
    this.globalDb = router.globalDb
    this.cfg = cfgRef
  }

  // ════════════════════════════════ 暂时禁用（工作区级 / 会话级） ════════════════════════════════
  //
  // 只影响「是否把看板加入会话上下文」：禁用后不自动注入（懒注入、置顶变更提示）
  // 与手工引用的解析；数据不删除，会话显式调用的 wugu_* 工具仍可正常读写。
  // 禁用记录保存在全局库 meta 表（跨进程、重启后仍然有效），键名：
  //   disabled:workspace:<workspaceId>  /  disabled:session:<sessionId>

  private disabledKey(scope: 'workspace' | 'session', id: string): string {
    return `disabled:${scope}:${id}`
  }

  private isDisabledKey(key: string): boolean {
    return getMeta(this.globalDb, key) === '1'
  }

  /** 暂时禁用 / 恢复某个工作区（workspaceId，或 path:<hash>/path:<cwd> 由调用方先解析成稳定 id）。 */
  setWorkspaceDisabled(workspaceId: string, disabled: boolean): boolean {
    const key = this.disabledKey('workspace', workspaceId)
    if (disabled) setMeta(this.globalDb, key, '1')
    else this.globalDb.prepare(`DELETE FROM meta WHERE key = ?`).run(key)
    return disabled
  }

  isWorkspaceDisabled(workspaceId: string): boolean {
    return this.isDisabledKey(this.disabledKey('workspace', workspaceId))
  }

  /** 暂时禁用 / 恢复某条会话的看板注入。 */
  setSessionDisabled(sessionId: string, disabled: boolean): boolean {
    const key = this.disabledKey('session', sessionId)
    if (disabled) setMeta(this.globalDb, key, '1')
    else this.globalDb.prepare(`DELETE FROM meta WHERE key = ?`).run(key)
    return disabled
  }

  isSessionDisabled(sessionId: string): boolean {
    return this.isDisabledKey(this.disabledKey('session', sessionId))
  }

  /** 某条会话的看板注入是否被禁用：工作区级禁用优先，其次会话级禁用。 */
  isDisabledFor(workspaceId: string, sessionId: string): { disabled: boolean; scope: 'workspace' | 'session' | null } {
    if (this.isWorkspaceDisabled(workspaceId)) return { disabled: true, scope: 'workspace' }
    if (sessionId && this.isSessionDisabled(sessionId)) return { disabled: true, scope: 'session' }
    return { disabled: false, scope: null }
  }

  /** 禁用状态快照（给 UI 面板显示当前状态）。 */
  disabledState(workspaceId: string, sessionId: string): { workspaceDisabled: boolean; sessionDisabled: boolean; disabled: boolean; scope: 'workspace' | 'session' | null } {
    const workspaceDisabled = this.isWorkspaceDisabled(workspaceId)
    const sessionDisabled = sessionId ? this.isSessionDisabled(sessionId) : false
    return {
      workspaceDisabled,
      sessionDisabled,
      disabled: workspaceDisabled || sessionDisabled,
      scope: workspaceDisabled ? 'workspace' : sessionDisabled ? 'session' : null,
    }
  }

  /** 清除一个会话的全部运行态残留（delivered 去重与置顶游标），禁用时调用，恢复后从头开始。 */
  resetSessionRuntime(sessionId: string): void {
    this.globalDb.prepare(`DELETE FROM delivered WHERE session_id = ?`).run(sessionId)
    this.globalDb.prepare(`DELETE FROM session_notice_cursors WHERE session_id = ?`).run(sessionId)
  }

  // ════════════════════════════════ 工作区标识 ════════════════════════════════

  /** 把所有宿主工作区同步进全局 workspaces 缓存表（展示缓存，权威是 workspaceRegistry）。 */
  syncWorkspaces(): WorkspaceInfo[] {
    this.refreshWorkspaces()
    return this.listWorkspacesView()
  }

  private refreshWorkspaces(): void {
    const list = this.host.listWorkspaces()
    const now = Date.now()
    for (const w of list) {
      this.globalDb
        .prepare(
          `INSERT INTO workspaces (workspace_id, path, title, updated_at) VALUES (?,?,?,?)
           ON CONFLICT(workspace_id) DO UPDATE SET path = excluded.path, title = excluded.title, updated_at = excluded.updated_at`,
        )
        .run(w.workspaceId, w.path, w.title, now)
    }
  }

  /** 根据会话的 cwd / id 解析稳定 workspaceId（找不到时退回 path:<hash>）。 */
  resolveWorkspaceId(input: { cwd?: string | null; workspaceId?: string | null; sessionId?: string | null }): string {
    if (input.workspaceId) return input.workspaceId
    const list = this.host.listWorkspaces()
    if (input.sessionId) {
      const bySession = list.find((w) => w.sessionIds?.includes(input.sessionId!))
      if (bySession) return bySession.workspaceId
    }
    const cwd = input.cwd ? normalizePath(input.cwd) : null
    if (cwd !== null) {
      const byPath = list.find((w) => normalizePath(w.path) === cwd)
      if (byPath) return byPath.workspaceId
      return `path:${shortHash(cwd)}`
    }
    return input.sessionId ? `session:${input.sessionId}` : 'unknown'
  }

  private workspaceCwd(workspaceId: string): string | null {
    const candidates = this.host.listWorkspaces().filter((w) => w.workspaceId === workspaceId)
    const cached = this.globalDb.prepare(`SELECT path FROM workspaces WHERE workspace_id = ?`).get(workspaceId) as
      | { path?: string }
      | undefined
    if (candidates[0]?.path) return candidates[0].path
    if (cached?.path) return cached.path
    return null
  }

  private projectDbPathFor(workspaceId: string): string | null {
    const cwd = this.workspaceCwd(workspaceId)
    if (cwd === null) {
      const fallback = this.router.fallbackDbPath(workspaceId)
      if (existsSync(fallback)) return fallback
      // 连目录名都没有的幽灵工作区（例如 session:xxx）：用兜底目录
      return fallback
    }
    return this.router.projectDbPath(cwd, this.cfg.projectDirName)
  }

  // ════════════════════════════════ 板与关系 ════════════════════════════════

  private readBoards(): BoardRowRaw[] {
    return this.globalDb.prepare(`SELECT * FROM boards ORDER BY created_at`).all() as unknown as BoardRowRaw[]
  }

  private readBoard(boardId: string): BoardRowRaw | undefined {
    return this.globalDb.prepare(`SELECT * FROM boards WHERE id = ?`).get(boardId) as unknown as BoardRowRaw | undefined
  }

  private boardMembers(boardId: string): string[] {
    const rows = this.globalDb
      .prepare(`SELECT workspace_id FROM workspace_boards WHERE board_id = ? AND role = 'primary' ORDER BY assigned_at`)
      .all(boardId) as unknown as Array<{ workspace_id: string }>
    return rows.map((r) => r.workspace_id)
  }

  private boardToView(row: BoardRowRaw): Board {
    return {
      id: row.id,
      kind: row.kind,
      name: row.name,
      location: row.location,
      workspaceId: row.workspace_id,
      archivedAt: row.archived_at,
      mergedInto: row.merged_into,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      version: row.version,
      memberWorkspaceIds: this.boardMembers(row.id),
      stats: this.boardStats(row),
    }
  }

  private boardStats(row: BoardRowRaw): Board['stats'] {
    const db = this.itemDbFor(row)
    if (db === null) return { active: 0, pinned: 0, archived: 0, terminal: 0 }
    const rows = db.prepare(`SELECT status, pinned_at, archived_at, category FROM items WHERE board_id = ?`).all(row.id) as unknown as Array<{
      status: string
      pinned_at: number | null
      archived_at: number | null
      category: string
    }>
    let active = 0, pinned = 0, archived = 0, terminal = 0
    for (const r of rows) {
      if (r.archived_at !== null) { archived++; continue }
      if (isTerminal(r.category, r.status)) { terminal++; continue }
      active++
      if (r.pinned_at !== null) pinned++
    }
    return { active, pinned, archived, terminal }
  }

  /** 读条目所在的库（project 板只读打开，不建空库）。 */
  private itemDbFor(row: BoardRowRaw): DatabaseSync | null {
    if (row.location === 'global') return this.globalDb
    if (!row.project_path) return null
    return this.router.projectDb(row.project_path, false)
  }

  /** 路由条目的库连接：先判断 id 在哪个库（项目库与全局库可能有相同 board_id 的历史残留）。 */
  private itemDbByRow(row: ItemRowRaw, preferred: BoardRowRaw): DatabaseSync {
    if (preferred.location === 'global') return this.globalDb
    const inPreferred = preferred.project_path ? this.router.projectDb(preferred.project_path, false) : null
    if (inPreferred && inPreferred.prepare(`SELECT 1 AS x FROM items WHERE id = ? AND board_id = ?`).get(row.id, row.board_id)) return inPreferred
    if (this.globalDb.prepare(`SELECT 1 AS x FROM items WHERE id = ?`).get(row.id)) return this.globalDb
    return inPreferred ?? this.globalDb
  }

  private itemDbForWrite(row: BoardRowRaw, createProject = true): DatabaseSync | null {
    if (row.location === 'global') return this.globalDb
    if (!row.project_path) return null
    return this.router.projectDb(row.project_path, createProject)
  }

  /** 为一个工作区懒创建 primary（若已存在则不创建，返回现有 primary 行）。 */
  ensurePrimary(workspaceId: string, cwd?: string | null): BoardRowRaw {
    const now = Date.now()
    return tx(this.globalDb, () => {
      const existing = this.globalDb
        .prepare(`SELECT b.* FROM workspace_boards wb JOIN boards b ON b.id = wb.board_id WHERE wb.workspace_id = ? AND wb.role = 'primary'`)
        .get(workspaceId) as unknown as BoardRowRaw | undefined
      if (existing) return existing
      const projectPath = cwd ? this.router.projectDbPath(cwd, this.cfg.projectDirName) : this.projectDbPathFor(workspaceId)
      const path = projectPath ?? this.router.fallbackDbPath(workspaceId)
      const boardId = newBoardId()
      this.globalDb
        .prepare(
          `INSERT INTO boards (id, kind, name, location, project_path, workspace_id, merged_into, archived_at, created_by, created_at, updated_at, version)
           VALUES (?, 'primary', ?, 'project', ?, ?, NULL, NULL, 'system', ?, ?, 1)`,
        )
        .run(boardId, `主看板 · ${this.workspaceTitle(workspaceId)}`, path, workspaceId, now, now)
      this.globalDb
        .prepare(`INSERT INTO workspace_boards (workspace_id, board_id, role, assigned_at, assigned_by) VALUES (?,?,'primary',?,'system')`)
        .run(workspaceId, boardId, now)
      return this.readBoard(boardId)!
    })
  }

  private workspaceTitle(workspaceId: string): string {
    const w = this.host.listWorkspaces().find((x) => x.workspaceId === workspaceId)
    if (w?.title) return w.title
    const cached = this.globalDb.prepare(`SELECT title FROM workspaces WHERE workspace_id = ?`).get(workspaceId) as { title?: string } | undefined
    return cached?.title ?? workspaceId.slice(0, 12)
  }

  /** 当前工作区可用板：primary（未归档）+ 被指定且未归档的 shared。 */
  primaryOf(workspaceId: string): BoardRowRaw {
    return this.ensurePrimary(workspaceId)
  }

  listAvailableBoards(workspaceId: string): Board[] {
    this.ensurePrimary(workspaceId)
    const rows = this.globalDb
      .prepare(
        `SELECT b.* FROM workspace_boards wb JOIN boards b ON b.id = wb.board_id
         WHERE wb.workspace_id = ? AND b.archived_at IS NULL ORDER BY CASE wb.role WHEN 'primary' THEN 0 ELSE 1 END, b.created_at`,
      )
      .all(workspaceId) as unknown as BoardRowRaw[]
    return rows.map((r) => this.boardToView(r))
  }

  /** 当前工作区全部板（含归档 shared；管理/引用校验用）。 */
  allBoardsOf(workspaceId: string, includeArchived: boolean): Board[] {
    this.ensurePrimary(workspaceId)
    const rows = this.globalDb
      .prepare(
        `SELECT b.* FROM workspace_boards wb JOIN boards b ON b.id = wb.board_id
         WHERE wb.workspace_id = ? ${includeArchived ? '' : 'AND b.archived_at IS NULL'} ORDER BY CASE wb.role WHEN 'primary' THEN 0 ELSE 1 END, b.created_at`,
      )
      .all(workspaceId) as unknown as BoardRowRaw[]
    return rows.map((r) => this.boardToView(r))
  }

  /** 解析目标板（缺省为工作区 primary；也允许传板名）。不可见则抛 not-visible。 */
  resolveTargetBoard(workspaceId: string, boardRef?: string | null): BoardRowRaw {
    if (boardRef) {
      const ref = boardRef.trim()
      const byId = this.readBoard(ref)
      const visible = (b: BoardRowRaw): boolean => {
        if (b.archived_at !== null) return false
        if (b.kind === 'shared') {
          const row = this.globalDb
            .prepare(`SELECT 1 AS x FROM workspace_boards WHERE workspace_id = ? AND board_id = ? AND role = 'shared'`)
            .get(workspaceId, b.id)
          return row !== undefined
        }
        return this.boardMembers(b.id).includes(workspaceId)
      }
      if (byId) {
        if (!visible(byId)) {
          throw new WuguError('not-visible', `看板 ${ref} 不存在、已归档，或未指定给当前工作区`)
        }
        return byId
      }
      // 按板名找当前可用板
      this.ensurePrimary(workspaceId)
      const rows = this.globalDb
        .prepare(
          `SELECT b.* FROM workspace_boards wb JOIN boards b ON b.id = wb.board_id
           WHERE wb.workspace_id = ? AND b.archived_at IS NULL AND b.name = ? ORDER BY CASE wb.role WHEN 'primary' THEN 0 ELSE 1 END LIMIT 1`,
        )
        .all(workspaceId, ref) as unknown as BoardRowRaw[]
      if (rows[0]) return rows[0]
      throw new WuguError('not-visible', `看板 ${ref} 不存在、已归档，或未指定给当前工作区`)
    }
    return this.ensurePrimary(workspaceId)
  }

  // ════════════════════════════════ 条目读写 ════════════════════════════════

  private toItem(row: ItemRowRaw, board?: BoardRowRaw): ItemPayload {
    return {
      id: row.id,
      boardId: row.board_id,
      category: row.category,
      status: row.status,
      title: row.title,
      body: row.body,
      tags: parseJsonArray(row.tags),
      pinnedAt: row.pinned_at,
      createdWorkspace: row.created_workspace,
      createdSession: row.created_session,
      createdBy: row.created_by,
      refs: parseJsonObject(row.refs),
      archivedAt: row.archived_at,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      version: row.version,
      ...(board ? { boardName: board.name, boardKind: board.kind } : {}),
    }
  }

  /** 某条目是否可由该工作区看到（所在板属于其可用板集合）。 */
  private assertItemVisible(workspaceId: string, itemRow: ItemRowRaw, board: BoardRowRaw | undefined): void {
    if (!board) throw new WuguError('not-found', `条目 ${itemRow.id} 不存在`)
    const visible = this.listBoardsWithArchived(workspaceId).some((b) => b.id === board.id)
    if (!visible) throw new WuguError('not-visible', `条目 ${itemRow.id} 不可见（不属于当前工作区的可用板）`)
  }

  private listBoardsWithArchived(workspaceId: string): Board[] {
    return this.allBoardsOf(workspaceId, true)
  }

  /** 按 id 查条目（先查全局，再查当前工作区 primary 项目库；找不到抛 not-found，不可见抛 not-visible）。 */
  findItem(workspaceId: string, id: string, opts: { includeArchivedBoard?: boolean } = {}): { item: ItemPayload; board: BoardRowRaw; db: DatabaseSync } {
    if (!/^KB-[0-9a-z]{6}$/i.test(id)) throw new WuguError('not-found', `条目 ${id} 不存在`)
    const gRow = this.globalDb.prepare(`SELECT * FROM items WHERE id = ?`).get(id) as unknown as ItemRowRaw | undefined
    if (gRow) {
      const board = this.readBoard(gRow.board_id)
      this.assertItemVisible(workspaceId, gRow, board)
      return { item: this.toItem(gRow, board), board: board!, db: this.globalDb }
    }
    // 项目库：当前工作区所有项目库板（含合并前归档的旧板）对应的库
    const projectBoards = this.globalDb
      .prepare(`SELECT * FROM boards WHERE location = 'project' AND (workspace_id = ? OR id IN (SELECT board_id FROM workspace_boards WHERE workspace_id = ?))`)
      .all(workspaceId, workspaceId) as unknown as BoardRowRaw[]
    for (const b of projectBoards) {
      const pdb = this.itemDbFor(b)
      if (pdb === null) continue
      const pRow = pdb.prepare(`SELECT * FROM items WHERE id = ?`).get(id) as unknown as ItemRowRaw | undefined
      if (pRow) {
        const board = this.readBoard(pRow.board_id) ?? b
        if (!this.listBoardsWithArchived(workspaceId).some((x) => x.id === board.id)) {
          throw new WuguError('not-visible', `条目 ${id} 不可见（不属于当前工作区的可用板）`)
        }
        return { item: this.toItem(pRow, board), board, db: pdb }
      }
    }
    // 兜底：当前工作区 primary 的库（primary 板已归档的非常规状态）
    const primary = this.primaryOf(workspaceId)
    const db = this.itemDbFor(primary)
    if (db !== null) {
      const pRow = db.prepare(`SELECT * FROM items WHERE id = ?`).get(id) as unknown as ItemRowRaw | undefined
      if (pRow) return { item: this.toItem(pRow, primary), board: primary, db }
    }
    throw new WuguError('not-found', `条目 ${id} 不存在，或不属于当前工作区的可用板`)
  }

  private assertNotMigrating(boardId: string): void {
    const row = this.globalDb
      .prepare(`SELECT id FROM migrations WHERE state IN ('pending','items_copied') LIMIT 1`)
      .get()
    if (row !== undefined) {
      // 迁移期间拒绝所有看板写入（简单、安全；迁移是短操作）
      throw new WuguError('busy', '看板正在迁移/重平衡，请稍后重试')
    }
  }

  addItem(workspaceId: string, input: {
    boardRef?: string | null
    category: Category
    title: string
    body?: string
    status?: string
    tags?: string[]
    pinned?: boolean
    refs?: Record<string, unknown>
  }, actor: { createdBy: string; sessionId?: string | null }): ItemPayload {
    if (!CATEGORY_STATUSES[input.category]) throw new WuguError('bad-request', `未知类别：${String(input.category)}（应为 work/issue/decision）`)
    const title = normalizeTitle(input.title)
    const body = normalizeBody(input.body ?? '')
    const tags = normalizeTags(input.tags ?? [])
    const status = input.status ?? CATEGORY_STATUSES[input.category]![0]!
    if (!CATEGORY_STATUSES[input.category]!.includes(status)) {
      throw new WuguError('bad-request', `状态 ${status} 不适用于类别 ${input.category}（可选：${CATEGORY_STATUSES[input.category].join('/')}）`)
    }
    const board = this.resolveTargetBoard(workspaceId, input.boardRef)
    this.assertNotMigrating(board.id)
    const db = this.itemDbForWrite(board, true)
    if (db === null) throw new WuguError('not-found', '目标看板的数据存储不可用（项目库目录缺失）')

    // 跨库唯一 id
    const id = this.allocateItemId(db)
    const now = Date.now()
    const pinned = input.pinned === true
    const row: ItemRowRaw = {
      id,
      board_id: board.id,
      category: input.category,
      status,
      title,
      body,
      tags: JSON.stringify(tags),
      pinned_at: pinned ? now : null,
      created_workspace: workspaceId,
      created_session: actor.sessionId ?? null,
      created_by: actor.createdBy,
      refs: JSON.stringify(input.refs ?? {}),
      archived_at: null,
      created_at: now,
      updated_at: now,
      version: 1,
    }
    tx(db, () => {
      db.prepare(
        `INSERT INTO items (id, board_id, category, status, title, body, tags, pinned_at, created_workspace, created_session, created_by, refs, archived_at, created_at, updated_at, version)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      ).run(
        row.id, row.board_id, row.category, row.status, row.title, row.body, row.tags, row.pinned_at,
        row.created_workspace, row.created_session, row.created_by, row.refs, row.archived_at, row.created_at, row.updated_at, row.version,
      )
      insertOutbox(db, {
        eventKey: newEventKey(),
        kind: 'item_created',
        itemId: id,
        boardId: board.id,
        actor: actor.createdBy,
        workspace: workspaceId,
        session: actor.sessionId ?? null,
        data: { category: input.category, status, pinned, title },
        at: now,
      })
      if (pinned) {
        insertOutbox(db, {
          eventKey: newEventKey(),
          kind: 'item_pinned',
          itemId: id,
          boardId: board.id,
          actor: actor.createdBy,
          workspace: workspaceId,
          session: actor.sessionId ?? null,
          data: { title, category: input.category, status },
          at: now,
        })
      }
    })
    const seq = this.afterWrite(board.id, pinned ? 'item_pinned' : 'item_created')
    const item = this.toItem(row, board)
    return { ...item }
  }

  private allocateItemId(targetDb: DatabaseSync): string {
    for (let i = 0; i < 50; i++) {
      const candidate = newItemId()
      const g = this.globalDb.prepare(`SELECT 1 AS x FROM items WHERE id = ?`).get(candidate)
      if (g) continue
      let exists = false
      try {
        exists = targetDb !== this.globalDb && targetDb.prepare(`SELECT 1 AS x FROM items WHERE id = ?`).get(candidate) !== undefined
      } catch { /* ignore */ }
      if (!exists) {
        // 全局库没有；再检查已打开的项目库，保证跨库唯一
        const p = this.router.projectFiles().some((file) => {
          try { return this.router.projectDb(file, false)?.prepare(`SELECT 1 AS x FROM items WHERE id = ?`).get(candidate) !== undefined } catch { return false }
        })
        if (p) continue
        return candidate
      }
    }
    throw new WuguError('internal', '无法分配唯一条目 id')
  }

  /** 写后：relay 到全局 events，并通知 Host 订阅者。返回最新 events seq。 */
  private afterWrite(boardId: string | null, kind: string): number {
    try {
      relayAll(this.router)
    } catch { /* relay 失败留到下次轮询 */ }
    const seqRow = this.globalDb.prepare(`SELECT COALESCE(MAX(seq), 0) AS seq FROM events`).get() as { seq: number }
    try {
      this.host.onChanged?.({ boardId, seq: seqRow.seq, kind })
    } catch { /* ignore */ }
    return seqRow.seq
  }

  getItem(workspaceId: string, id: string, opts: { includeArchived?: boolean } = {}): ItemPayload {
    const { item, board } = this.findItem(workspaceId, id)
    if (item.archivedAt !== null && !opts.includeArchived) {
      throw new WuguError('archived', `条目 ${id} 已归档（可用 includeArchived 或先恢复）`)
    }
    return { ...item, boardName: board.name, boardKind: board.kind }
  }

  listItems(workspaceId: string, filter: {
    boardRef?: string | null
    pinned?: boolean
    category?: Category
    status?: string
    tag?: string
    query?: string
    includeArchived?: boolean
    includeTerminal?: boolean
    limit?: number
  } = {}): { items: ItemPayload[]; total: number; truncated: boolean } {
    const board = this.resolveTargetBoard(workspaceId, filter.boardRef)
    const db = this.itemDbFor(board)
    if (db === null) return { items: [], total: 0, truncated: false }
    const limit = Math.min(Math.max(1, filter.limit ?? 100), 500)
    const includeArchived = filter.includeArchived === true
    const includeTerminal = filter.includeTerminal !== undefined ? filter.includeTerminal : (filter.status !== undefined || filter.query !== undefined || filter.pinned === true)
    let rows = db.prepare(`SELECT * FROM items WHERE board_id = ? ORDER BY COALESCE(pinned_at, 0) DESC, updated_at DESC`).all(board.id) as unknown as ItemRowRaw[]
    const q = filter.query?.trim().toLowerCase() ?? ''
    rows = rows.filter((r) => {
      if (!includeArchived && r.archived_at !== null) return false
      if (!includeTerminal && isTerminal(r.category, r.status) && filter.status === undefined) return false
      if (filter.category !== undefined && r.category !== filter.category) return false
      if (filter.status !== undefined && r.status !== filter.status) return false
      if (filter.pinned === true && r.pinned_at === null) return false
      if (filter.pinned === false && r.pinned_at !== null) return false
      const tags = parseJsonArray(r.tags)
      if (filter.tag !== undefined && !tags.some((t) => t.toLowerCase() === filter.tag!.toLowerCase())) return false
      if (q !== '') {
        const hay = `${r.title}\n${r.body}\n${tags.join(' ')}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
    let total = rows.length
    let limited = rows.slice(0, limit)
    let truncated = total > limited.length
    if (limited.length < limit && filter.status === undefined) {
      // 终态与活跃合并排序：简化——活跃优先即可，不再补终态
    }
    // 全量返回用于 UI 展示：limit 传很大
    if (filter.limit === undefined) {
      limited = rows
      truncated = false
      total = rows.length
    }
    return { items: limited.map((r) => this.toItem(r, board)), total, truncated }
  }

  /** UI 用：某板全部条目的完整视图（含归档，带筛选结果） */
  listBoardItemsView(workspaceId: string, boardRef: string | null, opts: { includeArchived?: boolean } = {}): {
    items: ItemPayload[]
    board: Board
  } {
    const board = this.resolveTargetBoard(workspaceId, boardRef)
    const db = this.itemDbFor(board)
    const rows = db === null
      ? []
      : (db.prepare(`SELECT * FROM items WHERE board_id = ? ORDER BY COALESCE(pinned_at, 0) DESC, updated_at DESC`).all(board.id) as unknown as ItemRowRaw[])
    const includeArchived = opts.includeArchived === true
    return {
      board: this.boardToView(board),
      items: rows
        .filter((r) => includeArchived || r.archived_at === null)
        .map((r) => this.toItem(r, board)),
    }
  }

  updateItem(workspaceId: string, input: {
    id: string
    title?: string
    body?: string
    tags?: string[]
    status?: string
    category?: Category
    pinned?: boolean
    refs?: Record<string, unknown>
    version?: number
  }, actor: { actor: string; sessionId?: string | null }): ItemPayload {
    const { item, board, db } = this.findItem(workspaceId, input.id)
    if (item.archivedAt !== null) throw new WuguError('archived', `条目 ${input.id} 已归档，请先恢复`)
    this.assertNotMigrating(board.id)
    if (input.version !== undefined && input.version !== item.version) {
      throw new WuguError('conflict', `条目 ${input.id} 已被其他会话/界面更新（当前 version=${item.version}，你提交的是 ${input.version}），请刷新后重试`, { latest: item })
    }
    const category = input.category ?? item.category
    if (!CATEGORY_STATUSES[category]) throw new WuguError('bad-request', `未知类别：${String(category)}`)
    const status = input.status ?? (category !== item.category ? CATEGORY_STATUSES[category]![0]! : item.status)
    if (!CATEGORY_STATUSES[category]!.includes(status)) {
      throw new WuguError('bad-request', `状态 ${status} 不适用于类别 ${category}（可选：${CATEGORY_STATUSES[category].join('/')}）`)
    }
    const now = Date.now()
    const title = input.title !== undefined ? normalizeTitle(input.title) : item.title
    const body = input.body !== undefined ? normalizeBody(input.body) : item.body
    const tags = input.tags !== undefined ? normalizeTags(input.tags) : item.tags
    const refs = input.refs !== undefined ? input.refs : item.refs
    const wasPinned = item.pinnedAt !== null
    const pinnedNow = input.pinned !== undefined ? input.pinned : wasPinned
    const pinnedAt = pinnedNow ? (wasPinned ? item.pinnedAt : now) : null
    const changedFields: string[] = []
    if (title !== item.title) changedFields.push('title')
    if (body !== item.body) changedFields.push('body')
    if (JSON.stringify(tags) !== JSON.stringify(item.tags)) changedFields.push('tags')
    if (status !== item.status) changedFields.push('status')
    if (category !== item.category) changedFields.push('category')
    if (pinnedAt !== item.pinnedAt) changedFields.push('pinnedAt')
    if (JSON.stringify(refs) !== JSON.stringify(item.refs)) changedFields.push('refs')
    const kind = pinnedAt !== item.pinnedAt ? (pinnedNow ? 'item_pinned' : 'item_unpinned')
      : status !== item.status ? 'item_status'
      : 'item_updated'
    const nextVersion = item.version + 1
    tx(db, () => {
      db.prepare(
        `UPDATE items SET title=?, body=?, tags=?, status=?, category=?, pinned_at=?, refs=?, updated_at=?, version=? WHERE id=? AND version=?`,
      ).run(title, body, JSON.stringify(tags), status, category, pinnedAt, JSON.stringify(refs), now, nextVersion, item.id, item.version)
      const data: Record<string, unknown> = { fields: changedFields, title, pinned: pinnedNow, category, status }
      insertOutbox(db, {
        eventKey: newEventKey(),
        kind,
        itemId: item.id,
        boardId: board.id,
        actor: actor.actor,
        workspace: workspaceId,
        session: actor.sessionId ?? null,
        data,
        at: now,
      })
      // 置顶条目内容变更：额外的置顶变更提示信号（4.4）
      if (pinnedNow && kind === 'item_updated' && changedFields.length > 0) {
        insertOutbox(db, {
          eventKey: newEventKey(),
          kind: 'item_updated',
          itemId: item.id,
          boardId: board.id,
          actor: actor.actor,
          workspace: workspaceId,
          session: actor.sessionId ?? null,
          data: { title, pinned: true, fields: changedFields },
          at: now,
        })
      }
    })
    this.afterWrite(board.id, kind)
    return this.getItem(workspaceId, item.id, { includeArchived: true })
  }

  archiveItem(workspaceId: string, id: string, restore: boolean, actor: { actor: string; sessionId?: string | null }, version?: number): ItemPayload {
    const { item, board, db } = this.findItem(workspaceId, id)
    this.assertNotMigrating(board.id)
    if (version !== undefined && version !== item.version) {
      throw new WuguError('conflict', `条目 ${id} 已被其他会话/界面更新（当前 version=${item.version}）`, { latest: item })
    }
    const now = Date.now()
    const nextVersion = item.version + 1
    const archivedAt = restore ? null : (item.archivedAt ?? now)
    if (!restore && item.archivedAt !== null) return this.getItem(workspaceId, id, { includeArchived: true })
    if (restore && item.archivedAt === null) return this.getItem(workspaceId, id, { includeArchived: true })
    tx(db, () => {
      db.prepare(`UPDATE items SET archived_at=?, updated_at=?, version=? WHERE id=? AND version=?`).run(archivedAt, now, nextVersion, item.id, item.version)
      insertOutbox(db, {
        eventKey: newEventKey(),
        kind: restore ? 'item_restored' : 'item_archived',
        itemId: item.id,
        boardId: board.id,
        actor: actor.actor,
        workspace: workspaceId,
        session: actor.sessionId ?? null,
        data: { title: item.title },
        at: now,
      })
    })
    this.afterWrite(board.id, restore ? 'item_restored' : 'item_archived')
    return this.getItem(workspaceId, id, { includeArchived: true })
  }

  // ════════════════════════════════ 共享板管理（仅 UI） ════════════════════════════════

  createSharedBoard(name: string): Board {
    const clean = normalizeTitle(name, '共享板名称')
    const now = Date.now()
    const id = newBoardId()
    tx(this.globalDb, () => {
      this.globalDb
        .prepare(
          `INSERT INTO boards (id, kind, name, location, project_path, workspace_id, merged_into, archived_at, created_by, created_at, updated_at, version)
           VALUES (?, 'shared', ?, 'global', NULL, NULL, NULL, NULL, 'user', ?, ?, 1)`,
        )
        .run(id, clean, now, now)
      this.emitGlobalEvent('board_created_shared', null, id, null, null, { name: clean }, now)
    })
    this.afterWrite(id, 'board_created_shared')
    return this.boardToView(this.readBoard(id)!)
  }

  /** 共享板管理视图数据：全部共享板（含归档）+ 各自指定的工作区 */
  listSharedBoards(): SharedBoardView[] {
    const boards = this.readBoards().filter((b) => b.kind === 'shared')
    const assign = this.globalDb
      .prepare(`SELECT workspace_id, board_id FROM workspace_boards WHERE role = 'shared' ORDER BY assigned_at`)
      .all() as unknown as Array<{ workspace_id: string; board_id: string }>
    return boards.map((b) => ({
      board: this.boardToView(b),
      assignedWorkspaceIds: assign.filter((a) => a.board_id === b.id).map((a) => a.workspace_id),
    }))
  }

  renameBoard(boardId: string, name: string): Board {
    const board = this.requireBoard(boardId)
    if (board.kind !== 'shared') throw new WuguError('bad-request', '只允许重命名共享板；主看板名称随工作区')
    const clean = normalizeTitle(name, '看板名称')
    const now = Date.now()
    tx(this.globalDb, () => {
      this.globalDb.prepare(`UPDATE boards SET name=?, updated_at=?, version=version+1 WHERE id=?`).run(clean, now, boardId)
      this.emitGlobalEvent('board_renamed', null, boardId, null, null, { name: clean, previous: board.name }, now)
    })
    this.afterWrite(boardId, 'board_renamed')
    return this.boardToView(this.readBoard(boardId)!)
  }

  archiveBoard(boardId: string, restore: boolean): Board {
    const board = this.requireBoard(boardId)
    if (board.kind !== 'shared') throw new WuguError('bad-request', '主看板不支持整板归档')
    const now = Date.now()
    const archivedAt = restore ? null : (board.archived_at ?? now)
    tx(this.globalDb, () => {
      this.globalDb.prepare(`UPDATE boards SET archived_at=?, updated_at=?, version=version+1 WHERE id=?`).run(archivedAt, now, boardId)
      this.emitGlobalEvent(restore ? 'board_restored' : 'board_archived', null, boardId, null, null, { name: board.name }, now)
    })
    this.afterWrite(boardId, restore ? 'board_restored' : 'board_archived')
    return this.boardToView(this.readBoard(boardId)!)
  }

  attachShared(boardId: string, workspaceId: string): Board {
    const board = this.requireBoard(boardId)
    if (board.kind !== 'shared') throw new WuguError('bad-request', '只有共享板可以指定给工作区')
    if (board.archived_at !== null) throw new WuguError('archived', '共享板已归档，请先恢复')
    const now = Date.now()
    tx(this.globalDb, () => {
      this.globalDb
        .prepare(`INSERT OR IGNORE INTO workspace_boards (workspace_id, board_id, role, assigned_at, assigned_by) VALUES (?, ?, 'shared', ?, 'user')`)
        .run(workspaceId, boardId, now)
      this.emitGlobalEvent('board_assigned', null, boardId, workspaceId, null, { workspaceId }, now)
    })
    this.afterWrite(boardId, 'board_assigned')
    return this.boardToView(this.readBoard(boardId)!)
  }

  detachShared(boardId: string, workspaceId: string): Board {
    const board = this.requireBoard(boardId)
    if (board.kind !== 'shared') throw new WuguError('bad-request', '只有共享板可以取消指定')
    const now = Date.now()
    tx(this.globalDb, () => {
      this.globalDb
        .prepare(`DELETE FROM workspace_boards WHERE workspace_id = ? AND board_id = ? AND role = 'shared'`)
        .run(workspaceId, boardId)
      this.emitGlobalEvent('board_unassigned', null, boardId, workspaceId, null, { workspaceId }, now)
    })
    this.afterWrite(boardId, 'board_unassigned')
    return this.boardToView(this.readBoard(boardId)!)
  }

  private requireBoard(boardId: string): BoardRowRaw {
    const board = this.readBoard(boardId)
    if (!board) throw new WuguError('not-found', `看板 ${boardId} 不存在`)
    return board
  }

  // ════════════════════════════════ 工作区管理（仅 UI） ════════════════════════════════

  listWorkspacesInfo(): WorkspaceInfo[] {
    this.refreshWorkspaces()
    return this.listWorkspacesView()
  }

  private listWorkspacesView(): WorkspaceInfo[] {
    const list = this.host.listWorkspaces()
    const seen = new Set<string>()
    const out: WorkspaceInfo[] = []
    for (const w of list) {
      seen.add(w.workspaceId)
      const primary = this.ensurePrimary(w.workspaceId, w.path)
      const members = this.boardMembers(primary.id)
      const assigned = this.globalDb
        .prepare(`SELECT board_id FROM workspace_boards WHERE workspace_id = ? AND role = 'shared'`)
        .all(w.workspaceId) as unknown as Array<{ board_id: string }>
      out.push({
        workspaceId: w.workspaceId,
        path: w.path,
        title: w.title,
        primaryBoardId: primary.id,
        primaryBoardName: primary.name,
        connected: primary.location === 'global',
        memberWorkspaceIds: members,
        assignedSharedBoardIds: assigned.map((a) => a.board_id),
      })
    }
    // 已登记但不在宿主列表里的（缓存）
    const cached = this.globalDb.prepare(`SELECT workspace_id, path, title FROM workspaces`).all() as unknown as Array<{ workspace_id: string; path: string; title: string | null }>
    for (const c of cached) {
      if (seen.has(c.workspace_id)) continue
      const primary = this.globalDb
        .prepare(`SELECT b.* FROM workspace_boards wb JOIN boards b ON b.id = wb.board_id WHERE wb.workspace_id = ? AND wb.role = 'primary'`)
        .get(c.workspace_id) as unknown as BoardRowRaw | undefined
      if (!primary) continue
      out.push({
        workspaceId: c.workspace_id,
        path: c.path,
        title: c.title ?? c.workspace_id.slice(0, 12),
        primaryBoardId: primary.id,
        primaryBoardName: primary.name,
        connected: primary.location === 'global',
        memberWorkspaceIds: this.boardMembers(primary.id),
        assignedSharedBoardIds: [],
      })
    }
    return out
  }

  /**
   * 连接多个工作区的 primary 看板为同一块全局共板（方案 3.4-1）。
   * 默认目标：第一个工作区当前的 primary（若它已连接，则为那块共板）；否则新建全局共板。
   */
  connectWorkspaces(workspaceIds: string[], options: { targetName?: string } = {}): { board: Board; migratedItems: number } {
    const ids = dedupe(workspaceIds)
    if (ids.length < 2) throw new WuguError('bad-request', '连接至少需要两个工作区')
    for (const id of ids) if (!this.workspaceCwd(id)) {
      const known = this.globalDb.prepare(`SELECT 1 AS x FROM workspaces WHERE workspace_id = ?`).get(id)
      if (!known) throw new WuguError('not-found', `未知工作区：${id}`)
    }
    this.assertNoActiveMigration()
    const now = Date.now()
    const primaries = ids.map((id) => this.ensurePrimary(id, this.workspaceCwd(id)))
    const alreadyConnected = primaries.find((p) => p.location === 'global')
    let targetId: string
    let createdTarget = false
    if (alreadyConnected) {
      targetId = alreadyConnected.id
    } else {
      targetId = newBoardId()
      createdTarget = true
    }
    // 记录迁移日志（全局单库事务内）
    const migrationId = newMigrationId()
    const sources: MigrationPayload['sources'] = []
    const sourceBoards: Array<{ board: BoardRowRaw; db: DatabaseSync }> = []
    for (const p of primaries) {
      if (p.id === targetId) continue
      if (p.location === 'global') {
        // 已是另一块全局共板：不支持把两块连接共板再合并（避免歧义），提示先断开
        throw new WuguError('bad-request', `工作区 ${p.workspace_id} 已连接到另一块共板 ${p.name}，请先断开后再连接`)
      }
      const db = p.project_path ? this.router.projectDb(p.project_path, false) : null
      const itemIds = db === null
        ? []
        : (db.prepare(`SELECT id FROM items WHERE board_id = ?`).all(p.id) as unknown as Array<{ id: string }>).map((r) => r.id)
      sources.push({ boardId: p.id, projectPath: p.project_path, itemIds })
      sourceBoards.push({ board: p, db: db as DatabaseSync })
    }
    tx(this.globalDb, () => {
      if (createdTarget) {
        this.globalDb
          .prepare(
            `INSERT INTO boards (id, kind, name, location, project_path, workspace_id, merged_into, archived_at, created_by, created_at, updated_at, version)
             VALUES (?, 'primary', ?, 'global', NULL, NULL, NULL, NULL, 'user', ?, ?, 1)`,
          )
          .run(targetId, options.targetName ?? `${this.workspaceTitle(ids[0]!)} 共板`, now, now)
      }
      this.globalDb
        .prepare(`INSERT INTO migrations (id, kind, state, payload, error, created_at, updated_at) VALUES (?, 'connect', 'pending', ?, NULL, ?, ?)`)
        .run(migrationId, JSON.stringify({ kind: 'connect', targetBoardId: targetId, workspaceIds: ids, sources } satisfies MigrationPayload), now, now)
    })
    // 复制源项目库条目到全局共板（按日志幂等）
    for (const src of sourceBoards) {
      if (src.db === null) continue
      const rows = src.db.prepare(`SELECT * FROM items WHERE board_id = ?`).all(src.board.id) as unknown as ItemRowRaw[]
      tx(this.globalDb, () => {
        const ins = this.globalDb.prepare(
          `INSERT OR IGNORE INTO items (id, board_id, category, status, title, body, tags, pinned_at, created_workspace, created_session, created_by, refs, archived_at, created_at, updated_at, version)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        )
        for (const r of rows) {
          ins.run(r.id, targetId, r.category, r.status, r.title, r.body, r.tags, r.pinned_at, r.created_workspace, r.created_session, r.created_by, r.refs, r.archived_at, r.created_at, r.updated_at, r.version)
        }
      })
      this.globalDb.prepare(`UPDATE migrations SET state = 'items_copied', updated_at = ? WHERE id = ?`).run(Date.now(), migrationId)
    }
    // 校验齐全
    for (const src of sources) {
      for (const itemId of src.itemIds) {
        const ok = this.globalDb.prepare(`SELECT 1 AS x FROM items WHERE id = ? AND board_id = ?`).get(itemId, targetId)
        if (!ok) throw new WuguError('internal', `迁移校验失败：条目 ${itemId} 未复制到目标板`)
      }
    }
    // 切指针
    tx(this.globalDb, () => {
      const now2 = Date.now()
      for (const id of ids) {
        this.globalDb
          .prepare(`INSERT OR REPLACE INTO workspace_boards (workspace_id, board_id, role, assigned_at, assigned_by) VALUES (?, ?, 'primary', ?, 'user')`)
          .run(id, targetId, now2)
      }
      for (const src of sources) {
        this.globalDb.prepare(`UPDATE boards SET archived_at = ?, merged_into = ?, updated_at = ?, version = version + 1 WHERE id = ?`).run(now2, targetId, now2, src.boardId)
      }
      this.globalDb.prepare(`UPDATE migrations SET state = 'done', updated_at = ? WHERE id = ?`).run(now2, migrationId)
      this.emitGlobalEvent('workspaces_connected', null, targetId, null, null, { workspaceIds: ids }, now2)
    })
    // 清理源项目库中的已迁移条目（目标已持有内容）
    for (const src of sourceBoards) {
      if (src.db === null) continue
      tx(src.db, () => {
        src.db!.prepare(`DELETE FROM items WHERE board_id = ?`).run(src.board.id)
      })
    }
    this.afterWrite(targetId, 'workspaces_connected')
    let migrated = 0
    for (const s of sources) migrated += s.itemIds.length
    return { board: this.boardToView(this.readBoard(targetId)!), migratedItems: migrated }
  }

  /** 断开一个工作区：默认迁出 created_workspace = 该工作区的条目；其余留共板。 */
  disconnectWorkspace(workspaceId: string, options: { moveOut?: boolean } = {}): { board: Board; migratedItems: number } {
    const moveOut = options.moveOut !== false
    this.assertNoActiveMigration()
    const primary = this.ensurePrimary(workspaceId, this.workspaceCwd(workspaceId))
    if (primary.location !== 'global') throw new WuguError('not-connected', `工作区 ${workspaceId} 的看板未连接（不是共板）`)
    const members = this.boardMembers(primary.id)
    if (members.length <= 1) throw new WuguError('not-connected', '该工作区是共板的唯一成员，无需断开')
    const now = Date.now()
    const newBoardPk = newBoardId()
    const projectPath = this.latestProjectPath(workspaceId)
    const moveIds = moveOut
      ? (this.globalDb.prepare(`SELECT id FROM items WHERE board_id = ? AND created_workspace = ?`).all(primary.id, workspaceId) as unknown as Array<{ id: string }>).map((r) => r.id)
      : []
    const migrationId = newMigrationId()
    tx(this.globalDb, () => {
      this.globalDb
        .prepare(
          `INSERT INTO boards (id, kind, name, location, project_path, workspace_id, merged_into, archived_at, created_by, created_at, updated_at, version)
           VALUES (?, 'primary', ?, 'project', ?, ?, NULL, NULL, 'user', ?, ?, 1)`,
        )
        .run(newBoardPk, `主看板 · ${this.workspaceTitle(workspaceId)}`, projectPath, workspaceId, now, now)
      this.globalDb
        .prepare(`INSERT INTO migrations (id, kind, state, payload, error, created_at, updated_at) VALUES (?, 'disconnect', 'pending', ?, NULL, ?, ?)`)
        .run(
          migrationId,
          JSON.stringify({
            kind: 'disconnect',
            targetBoardId: primary.id,
            workspaceIds: [workspaceId],
            sources: [{ boardId: primary.id, projectPath: null, itemIds: moveIds }],
            moveOut,
          } satisfies MigrationPayload),
          now,
          now,
        )
    })
    let migrated = 0
    if (moveIds.length > 0) {
      const projDb = this.router.projectDb(projectPath, true)!
      const rows = moveIds.map((id) => this.globalDb.prepare(`SELECT * FROM items WHERE id = ? AND board_id = ?`).get(id, primary.id) as unknown as ItemRowRaw)
      tx(projDb, () => {
        const ins = projDb.prepare(
          `INSERT OR IGNORE INTO items (id, board_id, category, status, title, body, tags, pinned_at, created_workspace, created_session, created_by, refs, archived_at, created_at, updated_at, version)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        )
        for (const r of rows) {
          ins.run(r.id, newBoardPk, r.category, r.status, r.title, r.body, r.tags, r.pinned_at, r.created_workspace, r.created_session, r.created_by, r.refs, r.archived_at, r.created_at, r.updated_at, r.version)
        }
      })
      // 校验
      for (const id of moveIds) {
        const ok = projDb.prepare(`SELECT 1 AS x FROM items WHERE id = ? AND board_id = ?`).get(id, newBoardPk)
        if (!ok) throw new WuguError('internal', `迁移校验失败：条目 ${id} 未复制到项目库`)
      }
    }
    tx(this.globalDb, () => {
      const now2 = Date.now()
      this.globalDb
        .prepare(`INSERT OR REPLACE INTO workspace_boards (workspace_id, board_id, role, assigned_at, assigned_by) VALUES (?, ?, 'primary', ?, 'user')`)
        .run(workspaceId, newBoardPk, now2)
      if (moveIds.length > 0) {
        const del = this.globalDb.prepare(`DELETE FROM items WHERE id = ? AND board_id = ?`)
        for (const id of moveIds) del.run(id, primary.id)
        migrated = moveIds.length
      }
      this.globalDb.prepare(`UPDATE migrations SET state = 'done', updated_at = ? WHERE id = ?`).run(now2, migrationId)
      this.emitGlobalEvent('workspace_disconnected', null, primary.id, workspaceId, null, { workspaceId, newBoardId: newBoardPk, moved: movedCount(migrated) }, now2)
    })
    this.afterWrite(newBoardPk, 'workspace_disconnected')
    // 单成员回归
    const remaining = this.boardMembers(primary.id)
    if (remaining.length === 1) {
      this.rebalanceSingleMember(primary.id, remaining[0]!)
    }
    return { board: this.boardToView(this.readBoard(newBoardPk)!), migratedItems: migrated }
  }

  /** 单成员回归：把只剩一个成员的全局共板迁回该成员的项目库 primary（方案 3.4-3）。 */
  private rebalanceSingleMember(sharedBoardId: string, workspaceId: string): void {
    const board = this.readBoard(sharedBoardId)
    if (!board || board.location !== 'global' || board.kind !== 'primary') return
    const projectPath = this.latestProjectPath(workspaceId)
    const newBoardPk = newBoardId()
    const now = Date.now()
    const ids = (this.globalDb.prepare(`SELECT id FROM items WHERE board_id = ?`).all(board.id) as unknown as Array<{ id: string }>).map((r) => r.id)
    const migrationId = newMigrationId()
    tx(this.globalDb, () => {
      this.globalDb
        .prepare(
          `INSERT INTO boards (id, kind, name, location, project_path, workspace_id, merged_into, archived_at, created_by, created_at, updated_at, version)
           VALUES (?, 'primary', ?, 'project', ?, ?, NULL, NULL, 'user', ?, ?, 1)`,
        )
        .run(newBoardPk, board.name, projectPath, workspaceId, now, now)
      this.globalDb
        .prepare(`INSERT INTO migrations (id, kind, state, payload, error, created_at, updated_at) VALUES (?, 'rebalance', 'pending', ?, NULL, ?, ?)`)
        .run(
          migrationId,
          JSON.stringify({
            kind: 'rebalance',
            targetBoardId: sharedBoardId,
            workspaceIds: [workspaceId],
            sources: [{ boardId: sharedBoardId, projectPath: null, itemIds: ids }],
          } satisfies MigrationPayload),
          now,
          now,
        )
    })
    const projDb = this.router.projectDb(projectPath, true)!
    const rows = ids.map((id) => this.globalDb.prepare(`SELECT * FROM items WHERE id = ? AND board_id = ?`).get(id, board.id) as unknown as ItemRowRaw)
    tx(projDb, () => {
      const ins = projDb.prepare(
        `INSERT OR IGNORE INTO items (id, board_id, category, status, title, body, tags, pinned_at, created_workspace, created_session, created_by, refs, archived_at, created_at, updated_at, version)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      for (const r of rows) {
        ins.run(r.id, newBoardPk, r.category, r.status, r.title, r.body, r.tags, r.pinned_at, r.created_workspace, r.created_session, r.created_by, r.refs, r.archived_at, r.created_at, r.updated_at, r.version)
      }
    })
    for (const id of ids) {
      const ok = projDb.prepare(`SELECT 1 AS x FROM items WHERE id = ? AND board_id = ?`).get(id, newBoardPk)
      if (!ok) throw new WuguError('internal', `回归校验失败：条目 ${id} 未复制到项目库`)
    }
    tx(this.globalDb, () => {
      const now2 = Date.now()
      this.globalDb
        .prepare(`INSERT OR REPLACE INTO workspace_boards (workspace_id, board_id, role, assigned_at, assigned_by) VALUES (?, ?, 'primary', ?, 'user')`)
        .run(workspaceId, newBoardPk, now2)
      if (ids.length > 0) {
        const del = this.globalDb.prepare(`DELETE FROM items WHERE id = ? AND board_id = ?`)
        for (const id of ids) del.run(id, board.id)
      }
      this.globalDb.prepare(`UPDATE boards SET archived_at = ?, merged_into = ?, updated_at = ?, version = version + 1 WHERE id = ?`).run(now2, newBoardPk, now2, board.id)
      this.globalDb.prepare(`UPDATE migrations SET state = 'done', updated_at = ? WHERE id = ?`).run(now2, migrationId)
      this.emitGlobalEvent('board_rebalanced', null, newBoardPk, workspaceId, null, { from: board.id, to: newBoardPk }, now2)
    })
    this.afterWrite(newBoardPk, 'board_rebalanced')
  }

  /** 修复被中断的迁移（启动/下次调用时）：按日志幂等补做。当前实现为校验+清理。 */
  resumeMigrations(): number {
    const rows = this.globalDb.prepare(`SELECT id, kind, state, payload FROM migrations WHERE state IN ('pending','items_copied')`).all() as unknown as Array<{
      id: string
      kind: string
      state: string
      payload: string
    }>
    for (const row of rows) {
      try {
        const payload = JSON.parse(row.payload) as MigrationPayload
        if (row.state !== 'items_copied') {
          // 源条目仍在原库：不丢数据。重置为可重试状态：清理未完成迁移（安全：源库与指针未变）
          this.globalDb.prepare(`UPDATE migrations SET state = 'failed', error = 'interrupted before items_copied; retry', updated_at = ? WHERE id = ?`).run(Date.now(), row.id)
          continue
        }
        // 全部条目已复制但未切指针：继续切指针
        const now = Date.now()
        tx(this.globalDb, () => {
          const target = this.readBoard(payload.targetBoardId)
          if (!target) throw new Error('目标板不存在')
          if (payload.kind === 'connect') {
            for (const wid of payload.workspaceIds) {
              this.globalDb
                .prepare(`INSERT OR REPLACE INTO workspace_boards (workspace_id, board_id, role, assigned_at, assigned_by) VALUES (?, ?, 'primary', ?, 'user')`)
                .run(wid, payload.targetBoardId, now)
            }
            for (const src of payload.sources) {
              this.globalDb.prepare(`UPDATE boards SET archived_at = ?, merged_into = ?, updated_at = ?, version = version + 1 WHERE id = ?`).run(now, payload.targetBoardId, now, src.boardId)
            }
          } else if (payload.kind === 'disconnect') {
            const wid = payload.workspaceIds[0]!
            const nb = this.globalDb.prepare(`SELECT id FROM boards WHERE workspace_id = ? AND location = 'project' AND archived_at IS NULL ORDER BY created_at DESC LIMIT 1`).get(wid) as { id?: string } | undefined
            if (nb?.id) {
              this.globalDb.prepare(`INSERT OR REPLACE INTO workspace_boards (workspace_id, board_id, role, assigned_at, assigned_by) VALUES (?, ?, 'primary', ?, 'user')`).run(wid, nb.id, now)
            }
            const del = this.globalDb.prepare(`DELETE FROM items WHERE id = ? AND board_id = ?`)
            for (const id of payload.sources[0]?.itemIds ?? []) del.run(id, payload.targetBoardId)
          }
          this.globalDb.prepare(`UPDATE migrations SET state = 'done', updated_at = ? WHERE id = ?`).run(now, row.id)
          this.emitGlobalEvent('board_migrated', null, payload.targetBoardId, null, null, { kind: payload.kind, resumed: true }, now)
        })
      } catch (e) {
        this.globalDb.prepare(`UPDATE migrations SET state = 'failed', error = ?, updated_at = ? WHERE id = ?`).run(e instanceof Error ? e.message : String(e), Date.now(), row.id)
      }
    }
    // 清理源项目库残留（仅已完成的 connect）
    for (const row of rows) {
      try {
        const payload = JSON.parse(row.payload) as MigrationPayload
        if (payload.kind === 'connect') {
          for (const src of payload.sources) {
            if (!src.projectPath) continue
            const db = this.router.projectDb(src.projectPath, false)
            if (db === null) continue
            tx(db, () => { db.prepare(`DELETE FROM items WHERE board_id = ?`).run(src.boardId) })
          }
        }
      } catch { /* ignore */ }
    }
    return rows.length
  }

  listMigrations(): Array<{ id: string; kind: string; state: string; error: string | null; createdAt: number; updatedAt: number }> {
    const rows = this.globalDb.prepare(`SELECT id, kind, state, error, created_at, updated_at FROM migrations ORDER BY created_at DESC LIMIT 50`).all() as unknown as Array<{
      id: string; kind: string; state: string; error: string | null; created_at: number; updated_at: number
    }>
    return rows.map((r) => ({ id: r.id, kind: r.kind, state: r.state, error: r.error, createdAt: r.created_at, updatedAt: r.updated_at }))
  }

  private assertNoActiveMigration(): void {
    const row = this.globalDb.prepare(`SELECT id FROM migrations WHERE state IN ('pending','items_copied') LIMIT 1`).get()
    if (row !== undefined) throw new WuguError('busy', '有未完成的迁移，请稍后重试或重启插件恢复')
  }

  private emitGlobalEvent(kind: string, itemId: string | null, boardId: string | null, workspace: string | null, session: string | null, data: Record<string, unknown>, at: number): void {
    insertOutbox(this.globalDb, { eventKey: newEventKey(), kind, itemId, boardId, actor: 'user', workspace, session, data, at })
  }

  private latestProjectPath(workspaceId: string): string {
    const cwd = this.workspaceCwd(workspaceId)
    if (cwd !== null) return this.router.projectDbPath(cwd, this.cfg.projectDirName)
    return this.router.fallbackDbPath(workspaceId)
  }

  // ════════════════════════════════ 事件/刷新/提示 ════════════════════════════════

  maxEventSeq(): number {
    const r = this.globalDb.prepare(`SELECT COALESCE(MAX(seq), 0) AS seq FROM events`).get() as { seq: number }
    return r.seq
  }

  /** 增量事件（UI 轮询用）：只返回属于 workspace 可用板的条目/板相关事件。 */
  eventsSince(workspaceId: string, sinceSeq: number): { events: EventRow[]; lastSeq: number } {
    const rows = this.globalDb.prepare(`SELECT * FROM events WHERE seq > ? ORDER BY seq LIMIT 500`).all(sinceSeq) as unknown as Array<{
      seq: number; event_key: string; kind: string; item_id: string | null; board_id: string | null; actor: string; workspace: string | null; session: string | null; data: string; at: number
    }>
    const visible = new Set(this.listBoardsWithArchived(workspaceId).map((b) => b.id))
    // 结构类事件（board_assigned 等）与该 workspace 相关才放行
    const events: EventRow[] = rows
      .filter((r) => (r.board_id !== null && visible.has(r.board_id)) || r.workspace === workspaceId || r.kind.startsWith('workspace'))
      .map((r) => ({ seq: r.seq, eventKey: r.event_key, kind: r.kind, itemId: r.item_id, boardId: r.board_id, actor: r.actor, workspace: r.workspace, session: r.session, data: parseJsonObject(r.data), at: r.at }))
    return { events, lastSeq: rows.length > 0 ? rows[rows.length - 1]!.seq : sinceSeq }
  }

  // ════════════════════════════════ 懒注入 / 引用 / 置顶提示 ════════════════════════════════

  /** 懒注入候选：该工作区可用板里的活跃（或含终态）未归档条目；返回全部用于打分。 */
  activeItemsFor(workspaceId: string): ItemPayload[] {
    const boards = this.listAvailableBoards(workspaceId)
    const out: ItemPayload[] = []
    for (const b of boards) {
      const db = this.itemDbFor(this.readBoard(b.id)!)
      if (db === null) continue
      const rows = db.prepare(`SELECT * FROM items WHERE board_id = ?`).all(b.id) as unknown as ItemRowRaw[]
      for (const r of rows) {
        if (r.archived_at !== null) continue
        const item = this.toItem(r, this.readBoard(b.id))
        item.boardName = b.name
        item.boardKind = b.kind
        out.push(item)
      }
    }
    return out
  }

  deliveredOf(sessionId: string): Set<string> {
    const rows = this.globalDb.prepare(`SELECT item_id FROM delivered WHERE session_id = ?`).all(sessionId) as unknown as Array<{ item_id: string }>
    return new Set(rows.map((r) => r.item_id))
  }

  markDelivered(sessionId: string, ids: string[]): void {
    if (ids.length === 0) return
    const now = Date.now()
    tx(this.globalDb, () => {
      const stmt = this.globalDb.prepare(`INSERT OR IGNORE INTO delivered (session_id, item_id, at) VALUES (?, ?, ?)`)
      for (const id of ids) stmt.run(sessionId, id, now)
    })
  }

  /** 会话压缩后清空该会话的懒注入去重记录（4.3）。 */
  clearDelivered(sessionId: string): void {
    this.globalDb.prepare(`DELETE FROM delivered WHERE session_id = ?`).run(sessionId)
  }

  /** 置顶提示游标：首次见到的会话以当前 max(seq) 为基线（不补历史）。 */
  ensureNoticeCursor(sessionId: string): number {
    const now = Date.now()
    const row = this.globalDb.prepare(`SELECT last_seq FROM session_notice_cursors WHERE session_id = ?`).get(sessionId) as { last_seq?: number } | undefined
    if (row !== undefined) return row.last_seq!
    return tx(this.globalDb, () => {
      const base = this.maxEventSeq()
      this.globalDb.prepare(`INSERT OR IGNORE INTO session_notice_cursors (session_id, last_seq, updated_at) VALUES (?, ?, ?)`).run(sessionId, base, now)
      const r = this.globalDb.prepare(`SELECT last_seq FROM session_notice_cursors WHERE session_id = ?`).get(sessionId) as { last_seq: number }
      return r.last_seq
    })
  }

  setNoticeCursor(sessionId: string, seq: number): void {
    this.globalDb.prepare(`INSERT OR REPLACE INTO session_notice_cursors (session_id, last_seq, updated_at) VALUES (?, ?, ?)`).run(sessionId, seq, Date.now())
  }

  /**
   * 置顶变更提示（4.4）：返回自会话游标以来、当前工作区可用板内未归档条目的
   * item_pinned（新置顶）与 pinned 的 item_updated（置顶条目内容变更）。
   */
  pinnedChangesFor(workspaceId: string, sessionId: string): { pinned: EventRow[]; updated: EventRow[]; lastSeq: number } {
    const last = this.ensureNoticeCursor(sessionId)
    const max = this.maxEventSeq()
    if (max <= last) return { pinned: [], updated: [], lastSeq: last }
    const rows = this.globalDb
      .prepare(`SELECT * FROM events WHERE seq > ? AND seq <= ? AND kind IN ('item_pinned','item_updated') ORDER BY seq`)
      .all(last, max) as unknown as Array<{
        seq: number; event_key: string; kind: string; item_id: string | null; board_id: string | null; actor: string; workspace: string | null; session: string | null; data: string; at: number
      }>
    const visible = new Set(this.listBoardsWithArchived(workspaceId).map((b) => b.id))
    const pinned: EventRow[] = []
    const updated: EventRow[] = []
    for (const r of rows) {
      if (!r.board_id || !visible.has(r.board_id)) continue
      const data = parseJsonObject(r.data)
      if (r.kind === 'item_pinned') {
        // 只对“当前仍然置顶且未归档”的条目提示
        const item = this.findItemQuiet(r.item_id)
        if (!item || item.archivedAt !== null || item.pinnedAt === null) continue
        pinned.push({ seq: r.seq, eventKey: r.event_key, kind: r.kind, itemId: r.item_id, boardId: r.board_id, actor: r.actor, workspace: r.workspace, session: r.session, data, at: r.at })
      } else if (r.kind === 'item_updated' && data.pinned === true) {
        const item = this.findItemQuiet(r.item_id)
        if (!item || item.archivedAt !== null || item.pinnedAt === null) continue
        updated.push({ seq: r.seq, eventKey: r.event_key, kind: r.kind, itemId: r.item_id, boardId: r.board_id, actor: r.actor, workspace: r.workspace, session: r.session, data, at: r.at })
      }
    }
    return { pinned, updated, lastSeq: max }
  }

  findItemQuiet(id: string | null): ItemPayload | null {
    if (!id) return null
    const g = this.globalDb.prepare(`SELECT * FROM items WHERE id = ?`).get(id) as unknown as ItemRowRaw | undefined
    if (g) return this.toItem(g, this.readBoard(g.board_id))
    for (const file of this.router.projectFiles()) {
      try {
        const db = this.router.projectDb(file, false)
        const r = db?.prepare(`SELECT * FROM items WHERE id = ?`).get(id) as unknown as ItemRowRaw | undefined
        if (r) return this.toItem(r)
      } catch { /* ignore */ }
    }
    return null
  }

  /** 引用解析：返回条目详情（不可见/已归档/不存在分别返回 null + reason）。 */
  resolveQuoteItem(workspaceId: string, id: string): { item: ItemPayload | null; reason?: string } {
    try {
      const { item, board } = this.findItem(workspaceId, id)
      if (item.archivedAt !== null) return { item: null, reason: 'archived' }
      return { item: { ...item, boardName: board.name, boardKind: board.kind } }
    } catch (e) {
      if (e instanceof WuguError) return { item: null, reason: e.code === 'not-visible' ? 'not-visible' : 'not-found' }
      throw e
    }
  }

  /** 整板引用：该板置顶摘要（≤3 条）。板必须对当前工作区可见且未归档。 */
  resolveQuoteBoard(workspaceId: string, boardId: string, limit = 3): { board: Board | null; pinned: ItemPayload[]; reason?: string } {
    try {
      const board = this.resolveTargetBoard(workspaceId, boardId)
      const db = this.itemDbFor(board)
      const rows = db === null
        ? []
        : (db.prepare(`SELECT * FROM items WHERE board_id = ? AND archived_at IS NULL AND pinned_at IS NOT NULL ORDER BY pinned_at DESC LIMIT ?`).all(board.id, limit) as unknown as ItemRowRaw[])
      return { board: this.boardToView(board), pinned: rows.map((r) => this.toItem(r, board)) }
    } catch (e) {
      if (e instanceof WuguError) return { board: null, pinned: [], reason: e.code }
      throw e
    }
  }
}

// ── 工具函数 ──

function normalizeTitle(value: unknown, label = '标题'): string {
  if (typeof value !== 'string') throw new WuguError('bad-request', `${label}必须是字符串`)
  const t = value.trim()
  if (t.length === 0) throw new WuguError('bad-request', `${label}不能为空`)
  if (t.length > MAX_TITLE) throw new WuguError('bad-request', `${label}过长（上限 ${MAX_TITLE} 字）`)
  return t
}

function normalizeBody(value: unknown): string {
  if (typeof value !== 'string') throw new WuguError('bad-request', '正文必须是字符串')
  if (value.length > MAX_BODY) throw new WuguError('bad-request', `正文过长（上限 ${MAX_BODY} 字符）`)
  return value
}

function normalizeTags(value: unknown): string[] {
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

function parseJsonArray(text: string): string[] {
  try {
    const v = JSON.parse(text)
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []
  } catch {
    return []
  }
}

function parseJsonObject(text: string): Record<string, unknown> {
  try {
    const v = JSON.parse(text)
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

function normalizePath(p: string): string {
  let out = resolve(p)
  try { out = realpathSync(out) } catch { /* 目录不存在时保留 resolve 结果 */ }
  return process.platform === 'win32' ? out.toLowerCase().replace(/\\/g, '/') : out
}

function shortHash(s: string): string {
  return createHash('sha1').update(s).digest('hex').slice(0, 12)
}

function dedupe<T>(items: T[]): T[] {
  return [...new Set(items)]
}

function movedCount(n: number): number {
  return n
}
