/**
 * WuguBoardService：wugu-board 业务实现入口（v0.5 树模型）。
 * 节点/树/历史/并发逻辑在基类 WuguBoardCore（./nodes.ts）；本类负责板与关系、
 * 工作区连接/断开迁移、事件/游标/懒注入/引用/置顶提示查询与暂时禁用。
 */
import type { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdirSync, realpathSync } from 'node:fs'
import { join, resolve, isAbsolute } from 'node:path'
import { createHash } from 'node:crypto'
import {
  type Board,
  type EventRow,
  type HistoryRow,
  type Item,
  type PathNode,
  type SharedBoardView,
  type WuguConfig,
  type WorkspaceInfo,
} from './types.js'
import { WuguBoardCore, parseJsonArray, parseJsonObject, normalizeTitle, type HostWorkspace, type HostBridge, type BoardRowRaw, type ItemRowRaw } from './nodes.js'
import { WuguError } from './errors.js'
import { newBoardId, newEventKey, newMigrationId } from './ids.js'
import { getMeta, insertOutbox, setMeta, tx } from './db.js'
import { relayAll } from './relay.js'
import type { DatabaseRouter } from './router.js'

interface MigrationPayload {
  kind: 'connect' | 'disconnect' | 'rebalance'
  targetBoardId: string
  workspaceIds: string[]
  sources: Array<{ boardId: string; projectPath: string | null; itemIds: string[] }>
  moveOut?: boolean
}

export class WuguBoardService extends WuguBoardCore {
  constructor(
    router: DatabaseRouter,
    cfgRef: WuguConfig,
    host: HostBridge,
  ) {
    super(router, cfgRef, host)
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
    const rows = db.prepare(`SELECT status, pinned_at, archived_at, kind FROM items WHERE board_id = ?`).all(row.id) as unknown as Array<{
      status: string | null
      pinned_at: number | null
      archived_at: number | null
      kind: string
    }>
    let active = 0, pinned = 0, archived = 0, terminal = 0
    for (const r of rows) {
      if (r.archived_at !== null) { archived++; continue }
      if (r.kind === 'task' && r.status === 'done') { terminal++; continue }
      active++
      if (r.pinned_at !== null) pinned++
    }
    return { active, pinned, archived, terminal }
  }

  /** 读条目所在的库（project 板只读打开，不建空库）。 */
  itemDbFor(row: BoardRowRaw): DatabaseSync | null {
    if (row.location === 'global') return this.globalDb
    if (!row.project_path) return null
    return this.router.projectDb(row.project_path, false)
  }

  itemDbForWrite(row: BoardRowRaw, createProject = true): DatabaseSync | null {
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

  // ════════════════════════════════ 条目兼容入口（v0.4 → v0.5 薄适配） ════════════════════════════════

  protected listBoardsWithArchived(workspaceId: string): Board[] {
    return this.allBoardsOf(workspaceId, true)
  }

  /** 校验节点可见（板属于该工作区可用板；板归档与否由调用方判定）。 */
  assertItemVisible(workspaceId: string, _itemRow: ItemRowRaw, board: BoardRowRaw | undefined): void {
    if (!board) throw new WuguError('not-found', '条目不存在')
    const visible = this.listBoardsWithArchived(workspaceId).some((b) => b.id === board.id)
    if (!visible) throw new WuguError('not-visible', `节点不可见（不属于当前工作区的可用板）`)
  }

  /** 兼容 v0.4 的按 id 查条目（返回带 boardName/boardKind 的树节点视图）。 */
  findItem(workspaceId: string, id: string, opts: { includeArchivedBoard?: boolean } = {}): { item: Item; board: BoardRowRaw; db: DatabaseSync } {
    const { row, db, board } = this.locateNode(workspaceId, id)
    void opts
    return { item: this.itemViewOf(workspaceId, row, db, board), board, db }
  }

  /** 兼容旧 addItem：category work→task、issue/decision→info；新增节点一律走 addNode（子条目用 parentId）。 */
  addItem(workspaceId: string, input: {
    boardRef?: string | null
    category?: 'work' | 'issue' | 'decision' | 'info' | 'task'
    kind?: 'info' | 'task'
    parentId?: string | null
    title: string
    body?: string
    status?: string | null
    tags?: string[]
    pinned?: boolean
    refs?: Record<string, unknown>
  }, actor?: { createdBy?: string; actor?: string; sessionId?: string | null }): Item {
    const kind = input.kind ?? (input.category === 'work' || input.category === 'task' ? 'task' : 'info')
    const category = input.category === 'issue' || input.category === 'decision' ? input.category : undefined
    const ac = actor ? { actor: actor.actor ?? actor.createdBy ?? 'user', sessionId: actor.sessionId ?? null } : undefined
    return this.addNode(workspaceId, {
      boardRef: input.boardRef, parentId: input.parentId ?? null, kind, title: input.title, body: input.body,
      status: input.status ?? undefined, tags: input.tags, pinned: input.pinned, refs: input.refs,
    }, ac)
  }

  /** 兼容旧 getItem。 */
  getItem(workspaceId: string, id: string, opts: { includeArchived?: boolean } = {}): Item {
    return this.getNode(workspaceId, id, opts)
  }

  /** 兼容旧 updateItem（v0.4 入参）：status→setStatus 语义、category→kind、version 仍旧校验。 */
  updateItem(workspaceId: string, input: {
    id: string
    title?: string
    body?: string
    tags?: string[]
    status?: string
    category?: 'work' | 'issue' | 'decision' | 'info' | 'task'
    kind?: 'info' | 'task'
    pinned?: boolean
    refs?: Record<string, unknown>
    version?: number
    append?: string
    base?: Record<string, number>
  }, actor?: { actor?: string; sessionId?: string | null }): Item {
    const kind = input.kind ?? (input.category === 'work' || input.category === 'task' ? 'task' : input.category === 'issue' || input.category === 'decision' || input.category === 'info' ? 'info' : undefined)
    return this.updateNode(workspaceId, {
      id: input.id, title: input.title, body: input.body, tags: input.tags, kind,
      status: input.status, pinned: input.pinned, refs: input.refs, version: input.version, append: input.append,
      base: input.base as never,
    }, actor ? { actor: actor.actor ?? 'user', sessionId: actor.sessionId ?? null } : undefined)
  }

  /** 兼容旧 archiveItem。 */
  archiveItem(workspaceId: string, id: string, restore: boolean, actor?: { actor?: string; sessionId?: string | null }, version?: number): Item {
    return this.archiveNode(workspaceId, id, restore, { version }, actor ? { actor: actor.actor ?? 'user', sessionId: actor.sessionId ?? null } : undefined)
  }

  /** UI 用：某板全部节点视图（含归档；树面板一次性拿全量）。 */
  listBoardItemsView(workspaceId: string, boardRef: string | null, opts: { includeArchived?: boolean; includeTerminal?: boolean } = {}): {
    items: Item[]
    board: Board
  } {
    const board = this.resolveTargetBoard(workspaceId, boardRef)
    const db = this.itemDbFor(board)
    const rows = db === null ? [] : this.allNodesOfBoard(db, board.id)
    const byId = new Map<string, ItemRowRaw>()
    for (const r of rows) byId.set(r.id, r)
    const includeArchived = opts.includeArchived === true
    const includeTerminal = opts.includeTerminal === true
    return {
      board: this.boardToView(board),
      items: rows
        .filter((r) => includeArchived ? true : (r.archived_at === null && this.isRowVisible(r, byId)))
        .filter((r) => includeTerminal || !(r.kind === 'task' && r.status === 'done'))
        .map((r) => this.rowToItem(r, byId, board)),
    }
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
          `INSERT OR IGNORE INTO items (id, board_id, parent_id, root_id, kind, title, body, tags, status, pinned_at, sort_order, created_workspace, created_session, created_by, updated_workspace, updated_session, refs, archived_at, archived_by, created_at, updated_at, version, fv_content, fv_meta, fv_status, fv_pinned, fv_place, fv_visibility)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        )
        for (const r of rows) {
          const v = [r.id, r.board_id, r.parent_id, r.root_id, r.kind, r.title, r.body, r.tags, r.status, r.pinned_at, r.sort_order, r.created_workspace, r.created_session, r.created_by, r.updated_workspace, r.updated_session, r.refs, r.archived_at, r.archived_by, r.created_at, r.updated_at, r.version, r.fv_content, r.fv_meta, r.fv_status, r.fv_pinned, r.fv_place, r.fv_visibility]; v[1] = targetId
          ins.run(...v)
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
          `INSERT OR IGNORE INTO items (id, board_id, parent_id, root_id, kind, title, body, tags, status, pinned_at, sort_order, created_workspace, created_session, created_by, updated_workspace, updated_session, refs, archived_at, archived_by, created_at, updated_at, version, fv_content, fv_meta, fv_status, fv_pinned, fv_place, fv_visibility)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        )
        for (const r of rows) {
          const v = [r.id, r.board_id, r.parent_id, r.root_id, r.kind, r.title, r.body, r.tags, r.status, r.pinned_at, r.sort_order, r.created_workspace, r.created_session, r.created_by, r.updated_workspace, r.updated_session, r.refs, r.archived_at, r.archived_by, r.created_at, r.updated_at, r.version, r.fv_content, r.fv_meta, r.fv_status, r.fv_pinned, r.fv_place, r.fv_visibility]; v[1] = newBoardPk
          ins.run(...v)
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
        `INSERT OR IGNORE INTO items (id, board_id, parent_id, root_id, kind, title, body, tags, status, pinned_at, sort_order, created_workspace, created_session, created_by, updated_workspace, updated_session, refs, archived_at, archived_by, created_at, updated_at, version, fv_content, fv_meta, fv_status, fv_pinned, fv_place, fv_visibility)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      for (const r of rows) {
        const v = [r.id, r.board_id, r.parent_id, r.root_id, r.kind, r.title, r.body, r.tags, r.status, r.pinned_at, r.sort_order, r.created_workspace, r.created_session, r.created_by, r.updated_workspace, r.updated_session, r.refs, r.archived_at, r.archived_by, r.created_at, r.updated_at, r.version, r.fv_content, r.fv_meta, r.fv_status, r.fv_pinned, r.fv_place, r.fv_visibility]; v[1] = newBoardPk
        ins.run(...v)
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

  protected assertNotMigrating(_boardId?: string): void {
    this.assertNoActiveMigration()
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

  // ════════════════════════════════ 懒注入 / 引用 / 置顶提示（树模型） ════════════════════════════════

  /**
   * 某工作区可用板内的「可见节点」（自身及祖先均未归档）——供懒注入/引用/搜索。
   * 注意：activeItemsFor 返回的只是候选池；根主题与子条目分两类由打分函数决定。
   */
  activeItemsFor(workspaceId: string): Item[] {
    const boards = this.listAvailableBoards(workspaceId)
    const out: Item[] = []
    for (const b of boards) {
      const row = this.readBoard(b.id)
      if (!row) continue
      const db = this.itemDbFor(row)
      if (db === null) continue
      const nodes = this.allNodesOfBoard(db, row.id)
      const byId = new Map<string, ItemRowRaw>()
      for (const r of nodes) byId.set(r.id, r)
      for (const r of nodes) {
        if (!this.isRowVisible(r, byId)) continue
        out.push(this.rowToItem(r, byId, row))
      }
    }
    return out
  }

  /** 引用解析：节点引用 → 可见节点详情（含路径、fieldVersions、正文）。已删除/归档/不可见给原因。 */
  resolveQuoteItem(workspaceId: string, id: string): { item: Item | null; reason?: string } {
    try {
      const { row, db, board } = this.locateNode(workspaceId, id)
      const nodes = this.allNodesOfBoard(db, row.board_id)
      const byId = new Map<string, ItemRowRaw>()
      for (const r of nodes) byId.set(r.id, r)
      byId.set(row.id, row)
      if (row.archived_at !== null) return { item: null, reason: 'archived' }
      if (!this.isRowVisible(row, byId)) return { item: null, reason: 'archived' }
      return { item: this.rowToItem(row, byId, board) }
    } catch (e) {
      if (e instanceof WuguError) return { item: null, reason: e.code === 'not-visible' ? 'not-visible' : e.code === 'archived' ? 'archived' : 'deleted' }
      throw e
    }
  }

  /** 整板引用：该板置顶摘要（按置顶先后；只列可见且未归档的置顶节点；≤limit 条）。 */
  resolveQuoteBoard(workspaceId: string, boardId: string, limit = 3): { board: Board | null; pinned: Item[]; reason?: string } {
    try {
      const board = this.resolveTargetBoard(workspaceId, boardId)
      const db = this.itemDbFor(board)
      const all = db === null ? [] : this.allNodesOfBoard(db, board.id)
      const byId = new Map<string, ItemRowRaw>()
      for (const r of all) byId.set(r.id, r)
      const pinnedRows = all
        .filter((r) => r.pinned_at !== null && this.isRowVisible(r, byId))
        .sort((a, b) => (b.pinned_at ?? 0) - (a.pinned_at ?? 0) || (b.sort_order - a.sort_order) || (a.created_at - b.created_at))
        .slice(0, limit)
      const pinned = pinnedRows.map((r) => this.rowToItem(r, byId, board))
      return { board: this.boardToView(board), pinned }
    } catch (e) {
      if (e instanceof WuguError) return { board: null, pinned: [], reason: e.code }
      throw e
    }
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
   * 置顶提示（v0.5 树模型）：
   *  - 新置顶：item_pinned 且当前节点仍置顶、自身与祖先都未归档、属于该工作区可用板；
   *  - 置顶变化：item_updated 且 data.pinned === true 且当前仍置顶可见；
   *  - 置顶子树变化：pinned_descendant_changed（置顶节点或其可见后代的内容/状态变更；最上层置顶节点在可见祖先链上）；
   * 返回的条目只描述「最上层置顶节点」（子节点的置顶 → 父条目下最前、其变更归入该最上层置顶节点），不含正文。
   */
  pinnedChangesFor(workspaceId: string, sessionId: string): { pinned: EventRow[]; updated: EventRow[]; lastSeq: number } {
    const last = this.ensureNoticeCursor(sessionId)
    const max = this.maxEventSeq()
    if (max <= last) return { pinned: [], updated: [], lastSeq: last }
    const rows = this.globalDb
      .prepare(`SELECT * FROM events WHERE seq > ? AND seq <= ? AND kind IN ('item_pinned','item_updated','pinned_descendant_changed') ORDER BY seq`)
      .all(last, max) as unknown as Array<{
        seq: number; event_key: string; kind: string; item_id: string | null; board_id: string | null; actor: string; workspace: string | null; session: string | null; data: string; at: number
      }>
    const visible = new Set(this.listBoardsWithArchived(workspaceId).map((b) => b.id))
    const pinned: EventRow[] = []
    const updated: EventRow[] = []
    const makeRow = (r: (typeof rows)[number], data: Record<string, unknown>): EventRow => ({
      seq: r.seq, eventKey: r.event_key, kind: r.kind, itemId: r.item_id, boardId: r.board_id, actor: r.actor, workspace: r.workspace, session: r.session, data, at: r.at,
    })
    for (const r of rows) {
      if (!r.board_id || !visible.has(r.board_id)) continue
      const data = parseJsonObject(r.data)
      if (r.kind === 'item_pinned') {
        const node = this.findItemQuiet(r.item_id)
        if (!node || node.pinnedAt === null) continue
        if (node.archivedAt !== null || !this.isNodeVisibleQuiet(node)) continue
        // 最上层置顶节点（若其父或祖先是置顶节点，则归入祖先）
        const top = this.topPinnedAncestorQuiet(node)
        pinned.push(makeRow({ ...r, item_id: top.id, data: JSON.stringify({ ...data, title: top.title, topPinnedId: top.id }) }, { ...data, title: top.title, topPinnedId: top.id }))
      } else if (r.kind === 'item_updated' && data.pinned === true) {
        const node = this.findItemQuiet(r.item_id)
        if (!node || node.pinnedAt === null) continue
        if (node.archivedAt !== null || !this.isNodeVisibleQuiet(node)) continue
        updated.push(makeRow(r, data))
      } else if (r.kind === 'pinned_descendant_changed') {
        const pinnedId = typeof data.pinnedId === 'string' ? data.pinnedId : r.item_id
        const node = this.findItemQuiet(pinnedId)
        // 置顶节点当前仍然置顶且可见（自身及祖先未归档）才提示；被取消置顶/归档/删除则丢弃
        if (!node || node.pinnedAt === null || node.archivedAt !== null || !this.isNodeVisibleQuiet(node)) continue
        updated.push(makeRow({ ...r, item_id: pinnedId }, { ...data, title: node.title, pinned: true }))
      }
    }
    return { pinned, updated, lastSeq: max }
  }

  /** 某个节点自身是否可见（祖先未归档）。全库查找（无工作区限制）。 */
  isNodeVisibleQuiet(node: Item): boolean {
    return this.isNodeVisibleByIdQuiet(node.id)
  }

  private isNodeVisibleByIdQuiet(id: string): boolean {
    for (const db of this.allItemDbs()) {
      const row = db.prepare(`SELECT 1 AS x FROM items WHERE id = ?`).get(id)
      if (!row) continue
      const r = db.prepare(`SELECT * FROM items WHERE id = ?`).get(id) as unknown as ItemRowRaw | undefined
      if (!r) continue
      const byId = new Map<string, ItemRowRaw>()
      for (const n of this.allNodesOfBoard(db, r.board_id)) byId.set(n.id, n)
      byId.set(r.id, r)
      return this.isRowVisible(r, byId)
    }
    return false
  }

  /** 返回值是「最上层置顶祖先」（若自身或其祖先中有置顶且可见者），否则返回自身。 */
  private topPinnedAncestorQuiet(node: Item): Item {
    // 查找节点所在库与同板节点
    for (const db of this.allItemDbs()) {
      const r = db.prepare(`SELECT * FROM items WHERE id = ?`).get(node.id) as unknown as ItemRowRaw | undefined
      if (!r) continue
      const byId = new Map<string, ItemRowRaw>()
      for (const n of this.allNodesOfBoard(db, r.board_id)) byId.set(n.id, n)
      byId.set(r.id, r)
      const chain: ItemRowRaw[] = []
      let cur: ItemRowRaw | undefined = r
      let guard = 0
      while (cur && guard++ < 10_000) { chain.unshift(cur); cur = cur.parent_id ? byId.get(cur.parent_id) : undefined }
      const top = chain.find((x) => x.pinned_at !== null)
      if (top && top.id !== r.id) return this.rowToItem(top, byId)
      return node
    }
    return node
  }

  private allItemDbs(): DatabaseSync[] {
    const dbs: DatabaseSync[] = [this.globalDb]
    for (const file of this.router.projectFiles()) {
      try { const db = this.router.projectDb(file, false); if (db) dbs.push(db) } catch { /* ignore */ }
    }
    return dbs
  }

  findItemQuiet(id: string | null): Item | null {
    if (!id) return null
    for (const db of this.allItemDbs()) {
      const r = db.prepare(`SELECT * FROM items WHERE id = ?`).get(id) as unknown as ItemRowRaw | undefined
      if (r) {
        const byId = new Map<string, ItemRowRaw>()
        for (const n of this.allNodesOfBoard(db, r.board_id)) byId.set(n.id, n)
        byId.set(r.id, r)
        return this.rowToItem(r, byId)
      }
    }
    return null
  }
}


// ── 工具函数 ──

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
