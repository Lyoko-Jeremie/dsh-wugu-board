/**
 * 数据库打开与 schema 初始化（v0.5 / schema_version = 2）。
 * 两库共用 items/history_log/outbox/meta；项目库只有这些表；
 * 全局库额外有 boards、workspace_boards、workspaces、events、delivered、
 * session_notice_cursors、migrations。
 */
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, writeFileSync, existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'

export const SCHEMA_VERSION = 2

/** 节点表：树模型（主题 = parent_id IS NULL 的根节点）。 */
export const ITEMS_DDL = `
CREATE TABLE IF NOT EXISTS items (
  id                TEXT PRIMARY KEY,
  board_id          TEXT NOT NULL,
  parent_id         TEXT,
  root_id           TEXT NOT NULL,
  kind              TEXT NOT NULL CHECK (kind IN ('info','task')),
  title             TEXT NOT NULL,
  body              TEXT NOT NULL DEFAULT '',
  tags              TEXT NOT NULL DEFAULT '[]',
  status            TEXT,
  pinned_at         INTEGER,
  sort_order        INTEGER NOT NULL DEFAULT 0,
  created_workspace TEXT,
  created_session   TEXT,
  created_by        TEXT NOT NULL,
  updated_workspace TEXT,
  updated_session   TEXT,
  refs              TEXT NOT NULL DEFAULT '{}',
  archived_at       INTEGER,
  archived_by       TEXT,
  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL,
  version           INTEGER NOT NULL DEFAULT 1,
  fv_content        INTEGER NOT NULL DEFAULT 1,
  fv_meta           INTEGER NOT NULL DEFAULT 1,
  fv_status         INTEGER NOT NULL DEFAULT 1,
  fv_pinned         INTEGER NOT NULL DEFAULT 1,
  fv_place          INTEGER NOT NULL DEFAULT 1,
  fv_visibility     INTEGER NOT NULL DEFAULT 1,
  CHECK ( (parent_id IS NULL AND root_id = id) OR (parent_id IS NOT NULL AND root_id <> id) ),
  CHECK ( (kind = 'task' AND status IN ('todo','doing','done')) OR (kind = 'info' AND status IS NULL) ),
  CHECK ( parent_id IS NULL OR parent_id <> id )
);
CREATE INDEX IF NOT EXISTS items_board ON items(board_id, parent_id, archived_at, pinned_at, sort_order);
CREATE INDEX IF NOT EXISTS items_root  ON items(root_id, archived_at, kind, status);
CREATE INDEX IF NOT EXISTS items_source ON items(created_workspace, created_session);
CREATE INDEX IF NOT EXISTS items_parent ON items(parent_id, archived_at, sort_order);
`

/** 操作历史（全局与项目库同构；记录所有操作，供人/AI 分页查看）。 */
export const HISTORY_DDL = `
CREATE TABLE IF NOT EXISTS history_log (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  board_id  TEXT NOT NULL,
  item_id   TEXT NOT NULL,
  root_id   TEXT,
  op        TEXT NOT NULL,
  field     TEXT,
  old_value TEXT,
  new_value TEXT,
  by        TEXT NOT NULL,
  workspace TEXT,
  session   TEXT,
  note      TEXT,
  at        INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS history_log_item ON history_log(item_id, id);
CREATE INDEX IF NOT EXISTS history_log_board ON history_log(board_id, id);
CREATE INDEX IF NOT EXISTS history_log_op ON history_log(op, id);
`

export const OUTBOX_DDL = `
CREATE TABLE IF NOT EXISTS outbox (
  seq          INTEGER PRIMARY KEY AUTOINCREMENT,
  event_key    TEXT NOT NULL UNIQUE,
  kind         TEXT NOT NULL,
  item_id      TEXT,
  board_id     TEXT,
  actor        TEXT NOT NULL,
  workspace    TEXT,
  session      TEXT,
  data         TEXT NOT NULL DEFAULT '{}',
  at           INTEGER NOT NULL,
  forwarded_at INTEGER
);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`

/** 历史记录 outbox 转发到全局 history_log 的幂等去重表（全局库）。 */
export const HISTORY_RELAY_DDL = `
CREATE TABLE IF NOT EXISTS history_relay_keys (key TEXT PRIMARY KEY, forwarded_at INTEGER NOT NULL);
`

export const GLOBAL_DDL = `
CREATE TABLE IF NOT EXISTS boards (
  id           TEXT PRIMARY KEY,
  kind         TEXT NOT NULL CHECK (kind IN ('primary','shared')),
  name         TEXT NOT NULL,
  location     TEXT NOT NULL CHECK (location IN ('project','global')),
  project_path TEXT,
  workspace_id TEXT,
  merged_into  TEXT REFERENCES boards(id),
  archived_at  INTEGER,
  created_by   TEXT NOT NULL,
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL,
  version      INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS boards_location ON boards(location, archived_at);

CREATE TABLE IF NOT EXISTS workspace_boards (
  workspace_id TEXT NOT NULL,
  board_id     TEXT NOT NULL REFERENCES boards(id),
  role         TEXT NOT NULL CHECK (role IN ('primary','shared')),
  assigned_at  INTEGER NOT NULL,
  assigned_by  TEXT NOT NULL,
  PRIMARY KEY (workspace_id, board_id, role)
);
CREATE UNIQUE INDEX IF NOT EXISTS wb_one_primary ON workspace_boards(workspace_id) WHERE role = 'primary';

CREATE TABLE IF NOT EXISTS workspaces (
  workspace_id TEXT PRIMARY KEY,
  path         TEXT NOT NULL,
  title        TEXT,
  updated_at   INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS events (
  seq        INTEGER PRIMARY KEY AUTOINCREMENT,
  event_key  TEXT NOT NULL UNIQUE,
  kind       TEXT NOT NULL,
  item_id    TEXT,
  board_id   TEXT,
  actor      TEXT NOT NULL,
  workspace  TEXT,
  session    TEXT,
  data       TEXT NOT NULL DEFAULT '{}',
  at         INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS events_kind ON events(kind, seq);

CREATE TABLE IF NOT EXISTS delivered (
  session_id TEXT NOT NULL,
  item_id    TEXT NOT NULL,
  at         INTEGER NOT NULL,
  PRIMARY KEY (session_id, item_id)
);

CREATE TABLE IF NOT EXISTS session_notice_cursors (
  session_id TEXT PRIMARY KEY,
  last_seq   INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS migrations (
  id         TEXT PRIMARY KEY,
  kind       TEXT NOT NULL CHECK (kind IN ('connect','disconnect','rebalance')),
  state      TEXT NOT NULL,
  payload    TEXT NOT NULL,
  error      TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
`

/** 打开/创建一个库连接并初始化其中该库类型的 schema。 */
export function openDatabase(file: string, kind: 'global' | 'project'): DatabaseSync {
  if (file !== ':memory:') {
    mkdirSync(dirname(file), { recursive: true })
    if (kind === 'project') ensureProjectGitignore(dirname(file))
  }
  const db = new DatabaseSync(file)
  try {
    db.exec('PRAGMA journal_mode = WAL')
    db.exec('PRAGMA busy_timeout = 5000')
    db.exec('PRAGMA foreign_keys = ON')
    db.exec('PRAGMA synchronous = NORMAL')
    if (kind === 'global') {
      db.exec(ITEMS_DDL)
      db.exec(HISTORY_DDL)
      db.exec(OUTBOX_DDL)
      db.exec(GLOBAL_DDL)
      db.exec(HISTORY_RELAY_DDL)
    } else {
      db.exec(ITEMS_DDL)
      db.exec(HISTORY_DDL)
      db.exec(OUTBOX_DDL)
    }
    // schema_version：v0.5 直接以 v2 新建（用户确认当前无数据，不做 v1→v2 迁移）
    const row = db.prepare(`SELECT value FROM meta WHERE key = 'schema_version'`).get() as { value?: string } | undefined
    if (row === undefined) {
      db.prepare(`INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', ?)`).run(String(SCHEMA_VERSION))
    } else if (row.value !== String(SCHEMA_VERSION)) {
      throw new Error(`wugu-board: 数据库 schema_version=${row.value} 与当前需要的 ${SCHEMA_VERSION} 不匹配（v0.5 不迁移旧版 v1 数据，请换用新库路径或清理旧库）`)
    }
  } catch (e) {
    try { db.close() } catch { /* ignore */ }
    throw e
  }
  return db
}

/**
 * `.gitignore` 只写在项目看板目录 `.dsh-wugu-board/` 内（用户决定，不改项目根目录的）。
 * 忽略 `*.sqlite*`（含 WAL/SHM）。
 */
const GITIGNORE_CONTENT = '# wugu-board 本地看板数据库（不入 git）\n*.sqlite*\n'
function ensureProjectGitignore(dir: string): void {
  const file = join(dir, '.gitignore')
  try {
    if (!existsSync(file)) {
      writeFileSync(file, GITIGNORE_CONTENT, 'utf8')
      return
    }
    const current = readFileSync(file, 'utf8')
    if (!/(^|\n)\s*\*\.sqlite\*\s*(\n|$)/.test(current)) {
      writeFileSync(file, current.endsWith('\n') ? current + '*.sqlite*\n' : current + '\n*.sqlite*\n', 'utf8')
    }
  } catch {
    /* .gitignore 写失败不影响主流程 */
  }
}

/** 幂等、短事务包装：函数抛错则回滚。 */
export function tx<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = fn()
    db.exec('COMMIT')
    return result
  } catch (e) {
    try { db.exec('ROLLBACK') } catch { /* ignore */ }
    throw e
  }
}

export function getMeta(db: DatabaseSync, key: string): string | null {
  const row = db.prepare(`SELECT value FROM meta WHERE key = ?`).get(key) as { value?: string } | undefined
  return row?.value ?? null
}

export function setMeta(db: DatabaseSync, key: string, value: string): void {
  db.prepare(`INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)`).run(key, value)
}

/** 与事务内写入 outbox 共用的类型定义。 */
export interface OutboxRowInput {
  eventKey: string
  kind: string
  itemId: string | null
  boardId: string | null
  actor: string
  workspace: string | null
  session: string | null
  data: Record<string, unknown>
  at: number
}

export function insertOutbox(db: DatabaseSync, row: OutboxRowInput): void {
  db.prepare(
    `INSERT OR IGNORE INTO outbox (event_key, kind, item_id, board_id, actor, workspace, session, data, at) VALUES (?,?,?,?,?,?,?,?,?)`,
  ).run(
    row.eventKey,
    row.kind,
    row.itemId,
    row.boardId,
    row.actor,
    row.workspace,
    row.session,
    JSON.stringify(row.data),
    row.at,
  )
}

export function fileExistsNonEmpty(file: string): boolean {
  try {
    return statSync(file).size > 0
  } catch {
    return false
  }
}
