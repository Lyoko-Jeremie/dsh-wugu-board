/**
 * 数据库打开与 schema 初始化（方案 3.2）。
 * 两库共用同一 items/outbox 结构；项目库只有 items、outbox、meta；
 * 全局库额外有 boards、workspace_boards、workspaces、events、delivered、
 * session_notice_cursors、migrations。
 */
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, writeFileSync, existsSync, readFileSync, statSync, renameSync } from 'node:fs'
import { dirname, join } from 'node:path'

export const SCHEMA_VERSION = 1

export const ITEMS_DDL = `
CREATE TABLE IF NOT EXISTS items (
  id                 TEXT PRIMARY KEY,
  board_id           TEXT NOT NULL,
  category           TEXT NOT NULL CHECK (category IN ('work','issue','decision')),
  status             TEXT NOT NULL,
  title              TEXT NOT NULL,
  body               TEXT NOT NULL DEFAULT '',
  tags               TEXT NOT NULL DEFAULT '[]',
  pinned_at          INTEGER,
  created_workspace  TEXT,
  created_session    TEXT,
  created_by         TEXT NOT NULL,
  refs               TEXT NOT NULL DEFAULT '{}',
  archived_at        INTEGER,
  created_at         INTEGER NOT NULL,
  updated_at         INTEGER NOT NULL,
  version            INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS items_board ON items(board_id, archived_at, pinned_at, category, status);
CREATE INDEX IF NOT EXISTS items_source ON items(created_workspace, created_session);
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
      db.exec(OUTBOX_DDL)
      db.exec(GLOBAL_DDL)
    } else {
      db.exec(ITEMS_DDL)
      db.exec(OUTBOX_DDL)
    }
    // schema_version：单调递增；首版只有 1。
    const row = db.prepare(`SELECT value FROM meta WHERE key = 'schema_version'`).get() as { value?: string } | undefined
    if (row === undefined) {
      db.prepare(`INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', ?)`).run(String(SCHEMA_VERSION))
    }
  } catch (e) {
    try { db.close() } catch { /* ignore */ }
    throw e
  }
  return db
}

/**
 * `.gitignore` 只写在项目看板目录 `.dsh-wugu-board/` 内（用户决定，不改项目根目录的）。
 * 忽略 `*.sqlite*`（含 WAL/SHM），并把目录本身 `.gitignore` 加入忽略？
 * 不：根目录 .gitignore 保持不动，所以目录内文件仍会被 git 看到；这里只忽略数据库文件。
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

/** 生成随机事件幂等键（outbox 用）。 */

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
