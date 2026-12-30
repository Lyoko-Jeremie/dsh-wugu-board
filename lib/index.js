// src/index.ts
import z from "@deepseek-ai/schemastery";
import { homedir } from "node:os";
import { join as join4 } from "node:path";

// src/router.ts
import { existsSync as existsSync2 } from "node:fs";
import { join as join2, resolve } from "node:path";

// src/db.ts
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, writeFileSync, existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
var SCHEMA_VERSION = 1;
var ITEMS_DDL = `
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
`;
var OUTBOX_DDL = `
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
`;
var GLOBAL_DDL = `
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
`;
function openDatabase(file, kind) {
  if (file !== ":memory:") {
    mkdirSync(dirname(file), { recursive: true });
    if (kind === "project") ensureProjectGitignore(dirname(file));
  }
  const db = new DatabaseSync(file);
  try {
    db.exec("PRAGMA journal_mode = WAL");
    db.exec("PRAGMA busy_timeout = 5000");
    db.exec("PRAGMA foreign_keys = ON");
    db.exec("PRAGMA synchronous = NORMAL");
    if (kind === "global") {
      db.exec(ITEMS_DDL);
      db.exec(OUTBOX_DDL);
      db.exec(GLOBAL_DDL);
    } else {
      db.exec(ITEMS_DDL);
      db.exec(OUTBOX_DDL);
    }
    const row = db.prepare(`SELECT value FROM meta WHERE key = 'schema_version'`).get();
    if (row === void 0) {
      db.prepare(`INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', ?)`).run(String(SCHEMA_VERSION));
    }
  } catch (e) {
    try {
      db.close();
    } catch {
    }
    throw e;
  }
  return db;
}
var GITIGNORE_CONTENT = "# wugu-board \u672C\u5730\u770B\u677F\u6570\u636E\u5E93\uFF08\u4E0D\u5165 git\uFF09\n*.sqlite*\n";
function ensureProjectGitignore(dir) {
  const file = join(dir, ".gitignore");
  try {
    if (!existsSync(file)) {
      writeFileSync(file, GITIGNORE_CONTENT, "utf8");
      return;
    }
    const current = readFileSync(file, "utf8");
    if (!/(^|\n)\s*\*\.sqlite\*\s*(\n|$)/.test(current)) {
      writeFileSync(file, current.endsWith("\n") ? current + "*.sqlite*\n" : current + "\n*.sqlite*\n", "utf8");
    }
  } catch {
  }
}
function tx(db, fn) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (e) {
    try {
      db.exec("ROLLBACK");
    } catch {
    }
    throw e;
  }
}
function getMeta(db, key) {
  const row = db.prepare(`SELECT value FROM meta WHERE key = ?`).get(key);
  return row?.value ?? null;
}
function setMeta(db, key, value) {
  db.prepare(`INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)`).run(key, value);
}
function insertOutbox(db, row) {
  db.prepare(
    `INSERT OR IGNORE INTO outbox (event_key, kind, item_id, board_id, actor, workspace, session, data, at) VALUES (?,?,?,?,?,?,?,?,?)`
  ).run(
    row.eventKey,
    row.kind,
    row.itemId,
    row.boardId,
    row.actor,
    row.workspace,
    row.session,
    JSON.stringify(row.data),
    row.at
  );
}

// src/router.ts
var DatabaseRouter = class {
  constructor(globalDbPath, fallbackDir) {
    this.fallbackDir = fallbackDir;
    this.globalDbPath = resolve(globalDbPath);
    this.globalDb = openDatabase(this.globalDbPath, "global");
    this.connections.set(this.globalDbPath, this.globalDb);
  }
  connections = /* @__PURE__ */ new Map();
  globalDb;
  globalDbPath;
  /** 项目库文件路径：<projectDir>/board.sqlite */
  projectDbPath(cwd, projectDirName) {
    return join2(resolve(cwd), projectDirName, "board.sqlite");
  }
  /** 工作区无可用 cwd 时的兜底库路径 */
  fallbackDbPath(workspaceId) {
    return join2(resolve(this.fallbackDir), `${safeFileName(workspaceId)}.sqlite`);
  }
  /**
   * 打开（或复用）项目库。create=false 时文件不存在返回 null（不静默新建空库覆盖）。
   */
  projectDb(file, create) {
    const key = resolve(file);
    const existing = this.connections.get(key);
    if (existing !== void 0) {
      return existing;
    }
    if (!create && !existsSync2(key)) return null;
    const db = openDatabase(key, "project");
    this.connections.set(key, db);
    return db;
  }
  /** 关闭并淘汰指定项目库连接（迁移完成/库被替换后调用）。 */
  closeProjectDb(file) {
    const key = resolve(file);
    if (key === this.globalDbPath) return;
    const db = this.connections.get(key);
    if (db === void 0) return;
    this.connections.delete(key);
    try {
      db.close();
    } catch {
    }
  }
  /** 列出已打开的项目库路径（供 relay 轮询）。 */
  projectFiles() {
    const out = [];
    for (const key of this.connections.keys()) if (key !== this.globalDbPath) out.push(key);
    return out;
  }
  close() {
    for (const [key, db] of this.connections) {
      if (key === this.globalDbPath) continue;
      try {
        db.close();
      } catch {
      }
    }
    this.connections.clear();
    try {
      this.globalDb.close();
    } catch {
    }
  }
};
function safeFileName(id) {
  return id.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 80) || "workspace";
}

// src/service.ts
import { existsSync as existsSync3, realpathSync } from "node:fs";
import { resolve as resolve2 } from "node:path";
import { createHash } from "node:crypto";

// src/types.ts
var CATEGORY_STATUSES = {
  work: ["todo", "doing", "done"],
  issue: ["open", "resolved"],
  decision: ["decided", "superseded"]
};
var TERMINAL_STATUSES = ["done", "resolved", "superseded"];
function isTerminal(category, status) {
  return TERMINAL_STATUSES.includes(status);
}

// src/errors.ts
var WuguError = class extends Error {
  constructor(code, message, extra = {}) {
    super(message);
    this.extra = extra;
    this.code = code;
    this.name = "WuguError";
  }
  code;
};
function toErrorInfo(e) {
  if (e instanceof WuguError) return { code: e.code, message: e.message, ...e.extra };
  if (e instanceof Error) return { code: "internal", message: e.message };
  return { code: "internal", message: String(e) };
}

// src/ids.ts
import { randomBytes } from "node:crypto";
var ALPHABET = "23456789abcdefghjkmnpqrstuvwxyz";
function randomBase32(len) {
  const bytes = randomBytes(len);
  let out = "";
  for (let i = 0; i < len; i++) out += ALPHABET[bytes[i] % ALPHABET.length];
  return out;
}
function newItemId() {
  return `KB-${randomBase32(6)}`;
}
function newBoardId() {
  return `B-${randomBase32(6)}`;
}
function newMigrationId() {
  return `M-${randomBase32(10)}`;
}
function newEventKey() {
  return `E-${randomBase32(16)}`;
}

// src/relay.ts
function forwardOutboxRows(globalDb, rows) {
  if (rows.length === 0) return;
  tx(globalDb, () => {
    const insertEvent = globalDb.prepare(
      `INSERT OR IGNORE INTO events (event_key, kind, item_id, board_id, actor, workspace, session, data, at) VALUES (?,?,?,?,?,?,?,?,?)`
    );
    for (const r of rows) {
      insertEvent.run(r.event_key, r.kind, r.item_id, r.board_id, r.actor, r.workspace, r.session, r.data, r.at);
    }
  });
}
function readPending(db, limit = 500) {
  return db.prepare(
    `SELECT seq, event_key, kind, item_id, board_id, actor, workspace, session, data, at FROM outbox WHERE forwarded_at IS NULL ORDER BY seq LIMIT ?`
  ).all(limit);
}
function markForwarded(db, seqs, at) {
  if (seqs.length === 0) return;
  tx(db, () => {
    const stmt = db.prepare(`UPDATE outbox SET forwarded_at = ? WHERE seq = ?`);
    for (const seq of seqs) stmt.run(at, seq);
  });
}
function relayGlobal(globalDb) {
  const rows = readPending(globalDb);
  if (rows.length === 0) return 0;
  forwardOutboxRows(globalDb, rows);
  markForwarded(globalDb, rows.map((r) => r.seq), Date.now());
  return rows.length;
}
function relayProject(globalDb, projectDb) {
  const rows = readPending(projectDb);
  if (rows.length === 0) return 0;
  forwardOutboxRows(globalDb, rows);
  markForwarded(projectDb, rows.map((r) => r.seq), Date.now());
  return rows.length;
}
function relayAll(router) {
  let total = 0;
  try {
    total += relayGlobal(router.globalDb);
  } catch {
  }
  for (const file of router.projectFiles()) {
    try {
      const db = router.projectDb(file, false);
      if (db !== null) total += relayProject(router.globalDb, db);
    } catch {
    }
  }
  return total;
}

// src/service.ts
var MAX_TITLE = 200;
var MAX_BODY = 1e5;
var MAX_TAGS = 32;
var MAX_TAG_LEN = 40;
var WuguBoardService = class {
  constructor(router, cfgRef, host) {
    this.router = router;
    this.cfgRef = cfgRef;
    this.host = host;
    this.globalDb = router.globalDb;
    this.cfg = cfgRef;
  }
  globalDb;
  cfg;
  // ════════════════════════════════ 暂时禁用（工作区级 / 会话级） ════════════════════════════════
  //
  // 只影响「是否把看板加入会话上下文」：禁用后不自动注入（懒注入、置顶变更提示）
  // 与手工引用的解析；数据不删除，会话显式调用的 wugu_* 工具仍可正常读写。
  // 禁用记录保存在全局库 meta 表（跨进程、重启后仍然有效），键名：
  //   disabled:workspace:<workspaceId>  /  disabled:session:<sessionId>
  disabledKey(scope, id) {
    return `disabled:${scope}:${id}`;
  }
  isDisabledKey(key) {
    return getMeta(this.globalDb, key) === "1";
  }
  /** 暂时禁用 / 恢复某个工作区（workspaceId，或 path:<hash>/path:<cwd> 由调用方先解析成稳定 id）。 */
  setWorkspaceDisabled(workspaceId, disabled) {
    const key = this.disabledKey("workspace", workspaceId);
    if (disabled) setMeta(this.globalDb, key, "1");
    else this.globalDb.prepare(`DELETE FROM meta WHERE key = ?`).run(key);
    return disabled;
  }
  isWorkspaceDisabled(workspaceId) {
    return this.isDisabledKey(this.disabledKey("workspace", workspaceId));
  }
  /** 暂时禁用 / 恢复某条会话的看板注入。 */
  setSessionDisabled(sessionId, disabled) {
    const key = this.disabledKey("session", sessionId);
    if (disabled) setMeta(this.globalDb, key, "1");
    else this.globalDb.prepare(`DELETE FROM meta WHERE key = ?`).run(key);
    return disabled;
  }
  isSessionDisabled(sessionId) {
    return this.isDisabledKey(this.disabledKey("session", sessionId));
  }
  /** 某条会话的看板注入是否被禁用：工作区级禁用优先，其次会话级禁用。 */
  isDisabledFor(workspaceId, sessionId) {
    if (this.isWorkspaceDisabled(workspaceId)) return { disabled: true, scope: "workspace" };
    if (sessionId && this.isSessionDisabled(sessionId)) return { disabled: true, scope: "session" };
    return { disabled: false, scope: null };
  }
  /** 禁用状态快照（给 UI 面板显示当前状态）。 */
  disabledState(workspaceId, sessionId) {
    const workspaceDisabled = this.isWorkspaceDisabled(workspaceId);
    const sessionDisabled = sessionId ? this.isSessionDisabled(sessionId) : false;
    return {
      workspaceDisabled,
      sessionDisabled,
      disabled: workspaceDisabled || sessionDisabled,
      scope: workspaceDisabled ? "workspace" : sessionDisabled ? "session" : null
    };
  }
  /** 清除一个会话的全部运行态残留（delivered 去重与置顶游标），禁用时调用，恢复后从头开始。 */
  resetSessionRuntime(sessionId) {
    this.globalDb.prepare(`DELETE FROM delivered WHERE session_id = ?`).run(sessionId);
    this.globalDb.prepare(`DELETE FROM session_notice_cursors WHERE session_id = ?`).run(sessionId);
  }
  // ════════════════════════════════ 工作区标识 ════════════════════════════════
  /** 把所有宿主工作区同步进全局 workspaces 缓存表（展示缓存，权威是 workspaceRegistry）。 */
  syncWorkspaces() {
    this.refreshWorkspaces();
    return this.listWorkspacesView();
  }
  refreshWorkspaces() {
    const list = this.host.listWorkspaces();
    const now = Date.now();
    for (const w of list) {
      this.globalDb.prepare(
        `INSERT INTO workspaces (workspace_id, path, title, updated_at) VALUES (?,?,?,?)
           ON CONFLICT(workspace_id) DO UPDATE SET path = excluded.path, title = excluded.title, updated_at = excluded.updated_at`
      ).run(w.workspaceId, w.path, w.title, now);
    }
  }
  /** 根据会话的 cwd / id 解析稳定 workspaceId（找不到时退回 path:<hash>）。 */
  resolveWorkspaceId(input) {
    if (input.workspaceId) return input.workspaceId;
    const list = this.host.listWorkspaces();
    if (input.sessionId) {
      const bySession = list.find((w) => w.sessionIds?.includes(input.sessionId));
      if (bySession) return bySession.workspaceId;
    }
    const cwd = input.cwd ? normalizePath(input.cwd) : null;
    if (cwd !== null) {
      const byPath = list.find((w) => normalizePath(w.path) === cwd);
      if (byPath) return byPath.workspaceId;
      return `path:${shortHash(cwd)}`;
    }
    return input.sessionId ? `session:${input.sessionId}` : "unknown";
  }
  workspaceCwd(workspaceId) {
    const candidates = this.host.listWorkspaces().filter((w) => w.workspaceId === workspaceId);
    const cached = this.globalDb.prepare(`SELECT path FROM workspaces WHERE workspace_id = ?`).get(workspaceId);
    if (candidates[0]?.path) return candidates[0].path;
    if (cached?.path) return cached.path;
    return null;
  }
  projectDbPathFor(workspaceId) {
    const cwd = this.workspaceCwd(workspaceId);
    if (cwd === null) {
      const fallback = this.router.fallbackDbPath(workspaceId);
      if (existsSync3(fallback)) return fallback;
      return fallback;
    }
    return this.router.projectDbPath(cwd, this.cfg.projectDirName);
  }
  // ════════════════════════════════ 板与关系 ════════════════════════════════
  readBoards() {
    return this.globalDb.prepare(`SELECT * FROM boards ORDER BY created_at`).all();
  }
  readBoard(boardId) {
    return this.globalDb.prepare(`SELECT * FROM boards WHERE id = ?`).get(boardId);
  }
  boardMembers(boardId) {
    const rows = this.globalDb.prepare(`SELECT workspace_id FROM workspace_boards WHERE board_id = ? AND role = 'primary' ORDER BY assigned_at`).all(boardId);
    return rows.map((r) => r.workspace_id);
  }
  boardToView(row) {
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
      stats: this.boardStats(row)
    };
  }
  boardStats(row) {
    const db = this.itemDbFor(row);
    if (db === null) return { active: 0, pinned: 0, archived: 0, terminal: 0 };
    const rows = db.prepare(`SELECT status, pinned_at, archived_at, category FROM items WHERE board_id = ?`).all(row.id);
    let active = 0, pinned = 0, archived = 0, terminal = 0;
    for (const r of rows) {
      if (r.archived_at !== null) {
        archived++;
        continue;
      }
      if (isTerminal(r.category, r.status)) {
        terminal++;
        continue;
      }
      active++;
      if (r.pinned_at !== null) pinned++;
    }
    return { active, pinned, archived, terminal };
  }
  /** 读条目所在的库（project 板只读打开，不建空库）。 */
  itemDbFor(row) {
    if (row.location === "global") return this.globalDb;
    if (!row.project_path) return null;
    return this.router.projectDb(row.project_path, false);
  }
  /** 路由条目的库连接：先判断 id 在哪个库（项目库与全局库可能有相同 board_id 的历史残留）。 */
  itemDbByRow(row, preferred) {
    if (preferred.location === "global") return this.globalDb;
    const inPreferred = preferred.project_path ? this.router.projectDb(preferred.project_path, false) : null;
    if (inPreferred && inPreferred.prepare(`SELECT 1 AS x FROM items WHERE id = ? AND board_id = ?`).get(row.id, row.board_id)) return inPreferred;
    if (this.globalDb.prepare(`SELECT 1 AS x FROM items WHERE id = ?`).get(row.id)) return this.globalDb;
    return inPreferred ?? this.globalDb;
  }
  itemDbForWrite(row, createProject = true) {
    if (row.location === "global") return this.globalDb;
    if (!row.project_path) return null;
    return this.router.projectDb(row.project_path, createProject);
  }
  /** 为一个工作区懒创建 primary（若已存在则不创建，返回现有 primary 行）。 */
  ensurePrimary(workspaceId, cwd) {
    const now = Date.now();
    return tx(this.globalDb, () => {
      const existing = this.globalDb.prepare(`SELECT b.* FROM workspace_boards wb JOIN boards b ON b.id = wb.board_id WHERE wb.workspace_id = ? AND wb.role = 'primary'`).get(workspaceId);
      if (existing) return existing;
      const projectPath = cwd ? this.router.projectDbPath(cwd, this.cfg.projectDirName) : this.projectDbPathFor(workspaceId);
      const path = projectPath ?? this.router.fallbackDbPath(workspaceId);
      const boardId = newBoardId();
      this.globalDb.prepare(
        `INSERT INTO boards (id, kind, name, location, project_path, workspace_id, merged_into, archived_at, created_by, created_at, updated_at, version)
           VALUES (?, 'primary', ?, 'project', ?, ?, NULL, NULL, 'system', ?, ?, 1)`
      ).run(boardId, `\u4E3B\u770B\u677F \xB7 ${this.workspaceTitle(workspaceId)}`, path, workspaceId, now, now);
      this.globalDb.prepare(`INSERT INTO workspace_boards (workspace_id, board_id, role, assigned_at, assigned_by) VALUES (?,?,'primary',?,'system')`).run(workspaceId, boardId, now);
      return this.readBoard(boardId);
    });
  }
  workspaceTitle(workspaceId) {
    const w = this.host.listWorkspaces().find((x) => x.workspaceId === workspaceId);
    if (w?.title) return w.title;
    const cached = this.globalDb.prepare(`SELECT title FROM workspaces WHERE workspace_id = ?`).get(workspaceId);
    return cached?.title ?? workspaceId.slice(0, 12);
  }
  /** 当前工作区可用板：primary（未归档）+ 被指定且未归档的 shared。 */
  primaryOf(workspaceId) {
    return this.ensurePrimary(workspaceId);
  }
  listAvailableBoards(workspaceId) {
    this.ensurePrimary(workspaceId);
    const rows = this.globalDb.prepare(
      `SELECT b.* FROM workspace_boards wb JOIN boards b ON b.id = wb.board_id
         WHERE wb.workspace_id = ? AND b.archived_at IS NULL ORDER BY CASE wb.role WHEN 'primary' THEN 0 ELSE 1 END, b.created_at`
    ).all(workspaceId);
    return rows.map((r) => this.boardToView(r));
  }
  /** 当前工作区全部板（含归档 shared；管理/引用校验用）。 */
  allBoardsOf(workspaceId, includeArchived) {
    this.ensurePrimary(workspaceId);
    const rows = this.globalDb.prepare(
      `SELECT b.* FROM workspace_boards wb JOIN boards b ON b.id = wb.board_id
         WHERE wb.workspace_id = ? ${includeArchived ? "" : "AND b.archived_at IS NULL"} ORDER BY CASE wb.role WHEN 'primary' THEN 0 ELSE 1 END, b.created_at`
    ).all(workspaceId);
    return rows.map((r) => this.boardToView(r));
  }
  /** 解析目标板（缺省为工作区 primary；也允许传板名）。不可见则抛 not-visible。 */
  resolveTargetBoard(workspaceId, boardRef) {
    if (boardRef) {
      const ref = boardRef.trim();
      const byId = this.readBoard(ref);
      const visible = (b) => {
        if (b.archived_at !== null) return false;
        if (b.kind === "shared") {
          const row = this.globalDb.prepare(`SELECT 1 AS x FROM workspace_boards WHERE workspace_id = ? AND board_id = ? AND role = 'shared'`).get(workspaceId, b.id);
          return row !== void 0;
        }
        return this.boardMembers(b.id).includes(workspaceId);
      };
      if (byId) {
        if (!visible(byId)) {
          throw new WuguError("not-visible", `\u770B\u677F ${ref} \u4E0D\u5B58\u5728\u3001\u5DF2\u5F52\u6863\uFF0C\u6216\u672A\u6307\u5B9A\u7ED9\u5F53\u524D\u5DE5\u4F5C\u533A`);
        }
        return byId;
      }
      this.ensurePrimary(workspaceId);
      const rows = this.globalDb.prepare(
        `SELECT b.* FROM workspace_boards wb JOIN boards b ON b.id = wb.board_id
           WHERE wb.workspace_id = ? AND b.archived_at IS NULL AND b.name = ? ORDER BY CASE wb.role WHEN 'primary' THEN 0 ELSE 1 END LIMIT 1`
      ).all(workspaceId, ref);
      if (rows[0]) return rows[0];
      throw new WuguError("not-visible", `\u770B\u677F ${ref} \u4E0D\u5B58\u5728\u3001\u5DF2\u5F52\u6863\uFF0C\u6216\u672A\u6307\u5B9A\u7ED9\u5F53\u524D\u5DE5\u4F5C\u533A`);
    }
    return this.ensurePrimary(workspaceId);
  }
  // ════════════════════════════════ 条目读写 ════════════════════════════════
  toItem(row, board) {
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
      ...board ? { boardName: board.name, boardKind: board.kind } : {}
    };
  }
  /** 某条目是否可由该工作区看到（所在板属于其可用板集合）。 */
  assertItemVisible(workspaceId, itemRow, board) {
    if (!board) throw new WuguError("not-found", `\u6761\u76EE ${itemRow.id} \u4E0D\u5B58\u5728`);
    const visible = this.listBoardsWithArchived(workspaceId).some((b) => b.id === board.id);
    if (!visible) throw new WuguError("not-visible", `\u6761\u76EE ${itemRow.id} \u4E0D\u53EF\u89C1\uFF08\u4E0D\u5C5E\u4E8E\u5F53\u524D\u5DE5\u4F5C\u533A\u7684\u53EF\u7528\u677F\uFF09`);
  }
  listBoardsWithArchived(workspaceId) {
    return this.allBoardsOf(workspaceId, true);
  }
  /** 按 id 查条目（先查全局，再查当前工作区 primary 项目库；找不到抛 not-found，不可见抛 not-visible）。 */
  findItem(workspaceId, id, opts = {}) {
    if (!/^KB-[0-9a-z]{6}$/i.test(id)) throw new WuguError("not-found", `\u6761\u76EE ${id} \u4E0D\u5B58\u5728`);
    const gRow = this.globalDb.prepare(`SELECT * FROM items WHERE id = ?`).get(id);
    if (gRow) {
      const board = this.readBoard(gRow.board_id);
      this.assertItemVisible(workspaceId, gRow, board);
      return { item: this.toItem(gRow, board), board, db: this.globalDb };
    }
    const projectBoards = this.globalDb.prepare(`SELECT * FROM boards WHERE location = 'project' AND (workspace_id = ? OR id IN (SELECT board_id FROM workspace_boards WHERE workspace_id = ?))`).all(workspaceId, workspaceId);
    for (const b of projectBoards) {
      const pdb = this.itemDbFor(b);
      if (pdb === null) continue;
      const pRow = pdb.prepare(`SELECT * FROM items WHERE id = ?`).get(id);
      if (pRow) {
        const board = this.readBoard(pRow.board_id) ?? b;
        if (!this.listBoardsWithArchived(workspaceId).some((x) => x.id === board.id)) {
          throw new WuguError("not-visible", `\u6761\u76EE ${id} \u4E0D\u53EF\u89C1\uFF08\u4E0D\u5C5E\u4E8E\u5F53\u524D\u5DE5\u4F5C\u533A\u7684\u53EF\u7528\u677F\uFF09`);
        }
        return { item: this.toItem(pRow, board), board, db: pdb };
      }
    }
    const primary = this.primaryOf(workspaceId);
    const db = this.itemDbFor(primary);
    if (db !== null) {
      const pRow = db.prepare(`SELECT * FROM items WHERE id = ?`).get(id);
      if (pRow) return { item: this.toItem(pRow, primary), board: primary, db };
    }
    throw new WuguError("not-found", `\u6761\u76EE ${id} \u4E0D\u5B58\u5728\uFF0C\u6216\u4E0D\u5C5E\u4E8E\u5F53\u524D\u5DE5\u4F5C\u533A\u7684\u53EF\u7528\u677F`);
  }
  assertNotMigrating(boardId) {
    const row = this.globalDb.prepare(`SELECT id FROM migrations WHERE state IN ('pending','items_copied') LIMIT 1`).get();
    if (row !== void 0) {
      throw new WuguError("busy", "\u770B\u677F\u6B63\u5728\u8FC1\u79FB/\u91CD\u5E73\u8861\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5");
    }
  }
  addItem(workspaceId, input, actor) {
    if (!CATEGORY_STATUSES[input.category]) throw new WuguError("bad-request", `\u672A\u77E5\u7C7B\u522B\uFF1A${String(input.category)}\uFF08\u5E94\u4E3A work/issue/decision\uFF09`);
    const title = normalizeTitle(input.title);
    const body = normalizeBody(input.body ?? "");
    const tags = normalizeTags(input.tags ?? []);
    const status = input.status ?? CATEGORY_STATUSES[input.category][0];
    if (!CATEGORY_STATUSES[input.category].includes(status)) {
      throw new WuguError("bad-request", `\u72B6\u6001 ${status} \u4E0D\u9002\u7528\u4E8E\u7C7B\u522B ${input.category}\uFF08\u53EF\u9009\uFF1A${CATEGORY_STATUSES[input.category].join("/")}\uFF09`);
    }
    const board = this.resolveTargetBoard(workspaceId, input.boardRef);
    this.assertNotMigrating(board.id);
    const db = this.itemDbForWrite(board, true);
    if (db === null) throw new WuguError("not-found", "\u76EE\u6807\u770B\u677F\u7684\u6570\u636E\u5B58\u50A8\u4E0D\u53EF\u7528\uFF08\u9879\u76EE\u5E93\u76EE\u5F55\u7F3A\u5931\uFF09");
    const id = this.allocateItemId(db);
    const now = Date.now();
    const pinned = input.pinned === true;
    const row = {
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
      version: 1
    };
    tx(db, () => {
      db.prepare(
        `INSERT INTO items (id, board_id, category, status, title, body, tags, pinned_at, created_workspace, created_session, created_by, refs, archived_at, created_at, updated_at, version)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
      ).run(
        row.id,
        row.board_id,
        row.category,
        row.status,
        row.title,
        row.body,
        row.tags,
        row.pinned_at,
        row.created_workspace,
        row.created_session,
        row.created_by,
        row.refs,
        row.archived_at,
        row.created_at,
        row.updated_at,
        row.version
      );
      insertOutbox(db, {
        eventKey: newEventKey(),
        kind: "item_created",
        itemId: id,
        boardId: board.id,
        actor: actor.createdBy,
        workspace: workspaceId,
        session: actor.sessionId ?? null,
        data: { category: input.category, status, pinned, title },
        at: now
      });
      if (pinned) {
        insertOutbox(db, {
          eventKey: newEventKey(),
          kind: "item_pinned",
          itemId: id,
          boardId: board.id,
          actor: actor.createdBy,
          workspace: workspaceId,
          session: actor.sessionId ?? null,
          data: { title, category: input.category, status },
          at: now
        });
      }
    });
    const seq = this.afterWrite(board.id, pinned ? "item_pinned" : "item_created");
    const item = this.toItem(row, board);
    return { ...item };
  }
  allocateItemId(targetDb) {
    for (let i = 0; i < 50; i++) {
      const candidate = newItemId();
      const g = this.globalDb.prepare(`SELECT 1 AS x FROM items WHERE id = ?`).get(candidate);
      if (g) continue;
      let exists = false;
      try {
        exists = targetDb !== this.globalDb && targetDb.prepare(`SELECT 1 AS x FROM items WHERE id = ?`).get(candidate) !== void 0;
      } catch {
      }
      if (!exists) {
        const p = this.router.projectFiles().some((file) => {
          try {
            return this.router.projectDb(file, false)?.prepare(`SELECT 1 AS x FROM items WHERE id = ?`).get(candidate) !== void 0;
          } catch {
            return false;
          }
        });
        if (p) continue;
        return candidate;
      }
    }
    throw new WuguError("internal", "\u65E0\u6CD5\u5206\u914D\u552F\u4E00\u6761\u76EE id");
  }
  /** 写后：relay 到全局 events，并通知 Host 订阅者。返回最新 events seq。 */
  afterWrite(boardId, kind) {
    try {
      relayAll(this.router);
    } catch {
    }
    const seqRow = this.globalDb.prepare(`SELECT COALESCE(MAX(seq), 0) AS seq FROM events`).get();
    try {
      this.host.onChanged?.({ boardId, seq: seqRow.seq, kind });
    } catch {
    }
    return seqRow.seq;
  }
  getItem(workspaceId, id, opts = {}) {
    const { item, board } = this.findItem(workspaceId, id);
    if (item.archivedAt !== null && !opts.includeArchived) {
      throw new WuguError("archived", `\u6761\u76EE ${id} \u5DF2\u5F52\u6863\uFF08\u53EF\u7528 includeArchived \u6216\u5148\u6062\u590D\uFF09`);
    }
    return { ...item, boardName: board.name, boardKind: board.kind };
  }
  listItems(workspaceId, filter = {}) {
    const board = this.resolveTargetBoard(workspaceId, filter.boardRef);
    const db = this.itemDbFor(board);
    if (db === null) return { items: [], total: 0, truncated: false };
    const limit = Math.min(Math.max(1, filter.limit ?? 100), 500);
    const includeArchived = filter.includeArchived === true;
    const includeTerminal = filter.includeTerminal !== void 0 ? filter.includeTerminal : filter.status !== void 0 || filter.query !== void 0 || filter.pinned === true;
    let rows = db.prepare(`SELECT * FROM items WHERE board_id = ? ORDER BY COALESCE(pinned_at, 0) DESC, updated_at DESC`).all(board.id);
    const q = filter.query?.trim().toLowerCase() ?? "";
    rows = rows.filter((r) => {
      if (!includeArchived && r.archived_at !== null) return false;
      if (!includeTerminal && isTerminal(r.category, r.status) && filter.status === void 0) return false;
      if (filter.category !== void 0 && r.category !== filter.category) return false;
      if (filter.status !== void 0 && r.status !== filter.status) return false;
      if (filter.pinned === true && r.pinned_at === null) return false;
      if (filter.pinned === false && r.pinned_at !== null) return false;
      const tags = parseJsonArray(r.tags);
      if (filter.tag !== void 0 && !tags.some((t) => t.toLowerCase() === filter.tag.toLowerCase())) return false;
      if (q !== "") {
        const hay = `${r.title}
${r.body}
${tags.join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    let total = rows.length;
    let limited = rows.slice(0, limit);
    let truncated = total > limited.length;
    if (limited.length < limit && filter.status === void 0) {
    }
    if (filter.limit === void 0) {
      limited = rows;
      truncated = false;
      total = rows.length;
    }
    return { items: limited.map((r) => this.toItem(r, board)), total, truncated };
  }
  /** UI 用：某板全部条目的完整视图（含归档，带筛选结果） */
  listBoardItemsView(workspaceId, boardRef, opts = {}) {
    const board = this.resolveTargetBoard(workspaceId, boardRef);
    const db = this.itemDbFor(board);
    const rows = db === null ? [] : db.prepare(`SELECT * FROM items WHERE board_id = ? ORDER BY COALESCE(pinned_at, 0) DESC, updated_at DESC`).all(board.id);
    const includeArchived = opts.includeArchived === true;
    return {
      board: this.boardToView(board),
      items: rows.filter((r) => includeArchived || r.archived_at === null).map((r) => this.toItem(r, board))
    };
  }
  updateItem(workspaceId, input, actor) {
    const { item, board, db } = this.findItem(workspaceId, input.id);
    if (item.archivedAt !== null) throw new WuguError("archived", `\u6761\u76EE ${input.id} \u5DF2\u5F52\u6863\uFF0C\u8BF7\u5148\u6062\u590D`);
    this.assertNotMigrating(board.id);
    if (input.version !== void 0 && input.version !== item.version) {
      throw new WuguError("conflict", `\u6761\u76EE ${input.id} \u5DF2\u88AB\u5176\u4ED6\u4F1A\u8BDD/\u754C\u9762\u66F4\u65B0\uFF08\u5F53\u524D version=${item.version}\uFF0C\u4F60\u63D0\u4EA4\u7684\u662F ${input.version}\uFF09\uFF0C\u8BF7\u5237\u65B0\u540E\u91CD\u8BD5`, { latest: item });
    }
    const category = input.category ?? item.category;
    if (!CATEGORY_STATUSES[category]) throw new WuguError("bad-request", `\u672A\u77E5\u7C7B\u522B\uFF1A${String(category)}`);
    const status = input.status ?? (category !== item.category ? CATEGORY_STATUSES[category][0] : item.status);
    if (!CATEGORY_STATUSES[category].includes(status)) {
      throw new WuguError("bad-request", `\u72B6\u6001 ${status} \u4E0D\u9002\u7528\u4E8E\u7C7B\u522B ${category}\uFF08\u53EF\u9009\uFF1A${CATEGORY_STATUSES[category].join("/")}\uFF09`);
    }
    const now = Date.now();
    const title = input.title !== void 0 ? normalizeTitle(input.title) : item.title;
    const body = input.body !== void 0 ? normalizeBody(input.body) : item.body;
    const tags = input.tags !== void 0 ? normalizeTags(input.tags) : item.tags;
    const refs = input.refs !== void 0 ? input.refs : item.refs;
    const wasPinned = item.pinnedAt !== null;
    const pinnedNow = input.pinned !== void 0 ? input.pinned : wasPinned;
    const pinnedAt = pinnedNow ? wasPinned ? item.pinnedAt : now : null;
    const changedFields = [];
    if (title !== item.title) changedFields.push("title");
    if (body !== item.body) changedFields.push("body");
    if (JSON.stringify(tags) !== JSON.stringify(item.tags)) changedFields.push("tags");
    if (status !== item.status) changedFields.push("status");
    if (category !== item.category) changedFields.push("category");
    if (pinnedAt !== item.pinnedAt) changedFields.push("pinnedAt");
    if (JSON.stringify(refs) !== JSON.stringify(item.refs)) changedFields.push("refs");
    const kind = pinnedAt !== item.pinnedAt ? pinnedNow ? "item_pinned" : "item_unpinned" : status !== item.status ? "item_status" : "item_updated";
    const nextVersion = item.version + 1;
    tx(db, () => {
      db.prepare(
        `UPDATE items SET title=?, body=?, tags=?, status=?, category=?, pinned_at=?, refs=?, updated_at=?, version=? WHERE id=? AND version=?`
      ).run(title, body, JSON.stringify(tags), status, category, pinnedAt, JSON.stringify(refs), now, nextVersion, item.id, item.version);
      const data = { fields: changedFields, title, pinned: pinnedNow, category, status };
      insertOutbox(db, {
        eventKey: newEventKey(),
        kind,
        itemId: item.id,
        boardId: board.id,
        actor: actor.actor,
        workspace: workspaceId,
        session: actor.sessionId ?? null,
        data,
        at: now
      });
      if (pinnedNow && kind === "item_updated" && changedFields.length > 0) {
        insertOutbox(db, {
          eventKey: newEventKey(),
          kind: "item_updated",
          itemId: item.id,
          boardId: board.id,
          actor: actor.actor,
          workspace: workspaceId,
          session: actor.sessionId ?? null,
          data: { title, pinned: true, fields: changedFields },
          at: now
        });
      }
    });
    this.afterWrite(board.id, kind);
    return this.getItem(workspaceId, item.id, { includeArchived: true });
  }
  archiveItem(workspaceId, id, restore, actor, version) {
    const { item, board, db } = this.findItem(workspaceId, id);
    this.assertNotMigrating(board.id);
    if (version !== void 0 && version !== item.version) {
      throw new WuguError("conflict", `\u6761\u76EE ${id} \u5DF2\u88AB\u5176\u4ED6\u4F1A\u8BDD/\u754C\u9762\u66F4\u65B0\uFF08\u5F53\u524D version=${item.version}\uFF09`, { latest: item });
    }
    const now = Date.now();
    const nextVersion = item.version + 1;
    const archivedAt = restore ? null : item.archivedAt ?? now;
    if (!restore && item.archivedAt !== null) return this.getItem(workspaceId, id, { includeArchived: true });
    if (restore && item.archivedAt === null) return this.getItem(workspaceId, id, { includeArchived: true });
    tx(db, () => {
      db.prepare(`UPDATE items SET archived_at=?, updated_at=?, version=? WHERE id=? AND version=?`).run(archivedAt, now, nextVersion, item.id, item.version);
      insertOutbox(db, {
        eventKey: newEventKey(),
        kind: restore ? "item_restored" : "item_archived",
        itemId: item.id,
        boardId: board.id,
        actor: actor.actor,
        workspace: workspaceId,
        session: actor.sessionId ?? null,
        data: { title: item.title },
        at: now
      });
    });
    this.afterWrite(board.id, restore ? "item_restored" : "item_archived");
    return this.getItem(workspaceId, id, { includeArchived: true });
  }
  // ════════════════════════════════ 共享板管理（仅 UI） ════════════════════════════════
  createSharedBoard(name2) {
    const clean = normalizeTitle(name2, "\u5171\u4EAB\u677F\u540D\u79F0");
    const now = Date.now();
    const id = newBoardId();
    tx(this.globalDb, () => {
      this.globalDb.prepare(
        `INSERT INTO boards (id, kind, name, location, project_path, workspace_id, merged_into, archived_at, created_by, created_at, updated_at, version)
           VALUES (?, 'shared', ?, 'global', NULL, NULL, NULL, NULL, 'user', ?, ?, 1)`
      ).run(id, clean, now, now);
      this.emitGlobalEvent("board_created_shared", null, id, null, null, { name: clean }, now);
    });
    this.afterWrite(id, "board_created_shared");
    return this.boardToView(this.readBoard(id));
  }
  /** 共享板管理视图数据：全部共享板（含归档）+ 各自指定的工作区 */
  listSharedBoards() {
    const boards = this.readBoards().filter((b) => b.kind === "shared");
    const assign = this.globalDb.prepare(`SELECT workspace_id, board_id FROM workspace_boards WHERE role = 'shared' ORDER BY assigned_at`).all();
    return boards.map((b) => ({
      board: this.boardToView(b),
      assignedWorkspaceIds: assign.filter((a) => a.board_id === b.id).map((a) => a.workspace_id)
    }));
  }
  renameBoard(boardId, name2) {
    const board = this.requireBoard(boardId);
    if (board.kind !== "shared") throw new WuguError("bad-request", "\u53EA\u5141\u8BB8\u91CD\u547D\u540D\u5171\u4EAB\u677F\uFF1B\u4E3B\u770B\u677F\u540D\u79F0\u968F\u5DE5\u4F5C\u533A");
    const clean = normalizeTitle(name2, "\u770B\u677F\u540D\u79F0");
    const now = Date.now();
    tx(this.globalDb, () => {
      this.globalDb.prepare(`UPDATE boards SET name=?, updated_at=?, version=version+1 WHERE id=?`).run(clean, now, boardId);
      this.emitGlobalEvent("board_renamed", null, boardId, null, null, { name: clean, previous: board.name }, now);
    });
    this.afterWrite(boardId, "board_renamed");
    return this.boardToView(this.readBoard(boardId));
  }
  archiveBoard(boardId, restore) {
    const board = this.requireBoard(boardId);
    if (board.kind !== "shared") throw new WuguError("bad-request", "\u4E3B\u770B\u677F\u4E0D\u652F\u6301\u6574\u677F\u5F52\u6863");
    const now = Date.now();
    const archivedAt = restore ? null : board.archived_at ?? now;
    tx(this.globalDb, () => {
      this.globalDb.prepare(`UPDATE boards SET archived_at=?, updated_at=?, version=version+1 WHERE id=?`).run(archivedAt, now, boardId);
      this.emitGlobalEvent(restore ? "board_restored" : "board_archived", null, boardId, null, null, { name: board.name }, now);
    });
    this.afterWrite(boardId, restore ? "board_restored" : "board_archived");
    return this.boardToView(this.readBoard(boardId));
  }
  attachShared(boardId, workspaceId) {
    const board = this.requireBoard(boardId);
    if (board.kind !== "shared") throw new WuguError("bad-request", "\u53EA\u6709\u5171\u4EAB\u677F\u53EF\u4EE5\u6307\u5B9A\u7ED9\u5DE5\u4F5C\u533A");
    if (board.archived_at !== null) throw new WuguError("archived", "\u5171\u4EAB\u677F\u5DF2\u5F52\u6863\uFF0C\u8BF7\u5148\u6062\u590D");
    const now = Date.now();
    tx(this.globalDb, () => {
      this.globalDb.prepare(`INSERT OR IGNORE INTO workspace_boards (workspace_id, board_id, role, assigned_at, assigned_by) VALUES (?, ?, 'shared', ?, 'user')`).run(workspaceId, boardId, now);
      this.emitGlobalEvent("board_assigned", null, boardId, workspaceId, null, { workspaceId }, now);
    });
    this.afterWrite(boardId, "board_assigned");
    return this.boardToView(this.readBoard(boardId));
  }
  detachShared(boardId, workspaceId) {
    const board = this.requireBoard(boardId);
    if (board.kind !== "shared") throw new WuguError("bad-request", "\u53EA\u6709\u5171\u4EAB\u677F\u53EF\u4EE5\u53D6\u6D88\u6307\u5B9A");
    const now = Date.now();
    tx(this.globalDb, () => {
      this.globalDb.prepare(`DELETE FROM workspace_boards WHERE workspace_id = ? AND board_id = ? AND role = 'shared'`).run(workspaceId, boardId);
      this.emitGlobalEvent("board_unassigned", null, boardId, workspaceId, null, { workspaceId }, now);
    });
    this.afterWrite(boardId, "board_unassigned");
    return this.boardToView(this.readBoard(boardId));
  }
  requireBoard(boardId) {
    const board = this.readBoard(boardId);
    if (!board) throw new WuguError("not-found", `\u770B\u677F ${boardId} \u4E0D\u5B58\u5728`);
    return board;
  }
  // ════════════════════════════════ 工作区管理（仅 UI） ════════════════════════════════
  listWorkspacesInfo() {
    this.refreshWorkspaces();
    return this.listWorkspacesView();
  }
  listWorkspacesView() {
    const list = this.host.listWorkspaces();
    const seen = /* @__PURE__ */ new Set();
    const out = [];
    for (const w of list) {
      seen.add(w.workspaceId);
      const primary = this.ensurePrimary(w.workspaceId, w.path);
      const members = this.boardMembers(primary.id);
      const assigned = this.globalDb.prepare(`SELECT board_id FROM workspace_boards WHERE workspace_id = ? AND role = 'shared'`).all(w.workspaceId);
      out.push({
        workspaceId: w.workspaceId,
        path: w.path,
        title: w.title,
        primaryBoardId: primary.id,
        primaryBoardName: primary.name,
        connected: primary.location === "global",
        memberWorkspaceIds: members,
        assignedSharedBoardIds: assigned.map((a) => a.board_id)
      });
    }
    const cached = this.globalDb.prepare(`SELECT workspace_id, path, title FROM workspaces`).all();
    for (const c of cached) {
      if (seen.has(c.workspace_id)) continue;
      const primary = this.globalDb.prepare(`SELECT b.* FROM workspace_boards wb JOIN boards b ON b.id = wb.board_id WHERE wb.workspace_id = ? AND wb.role = 'primary'`).get(c.workspace_id);
      if (!primary) continue;
      out.push({
        workspaceId: c.workspace_id,
        path: c.path,
        title: c.title ?? c.workspace_id.slice(0, 12),
        primaryBoardId: primary.id,
        primaryBoardName: primary.name,
        connected: primary.location === "global",
        memberWorkspaceIds: this.boardMembers(primary.id),
        assignedSharedBoardIds: []
      });
    }
    return out;
  }
  /**
   * 连接多个工作区的 primary 看板为同一块全局共板（方案 3.4-1）。
   * 默认目标：第一个工作区当前的 primary（若它已连接，则为那块共板）；否则新建全局共板。
   */
  connectWorkspaces(workspaceIds, options = {}) {
    const ids = dedupe(workspaceIds);
    if (ids.length < 2) throw new WuguError("bad-request", "\u8FDE\u63A5\u81F3\u5C11\u9700\u8981\u4E24\u4E2A\u5DE5\u4F5C\u533A");
    for (const id of ids) if (!this.workspaceCwd(id)) {
      const known = this.globalDb.prepare(`SELECT 1 AS x FROM workspaces WHERE workspace_id = ?`).get(id);
      if (!known) throw new WuguError("not-found", `\u672A\u77E5\u5DE5\u4F5C\u533A\uFF1A${id}`);
    }
    this.assertNoActiveMigration();
    const now = Date.now();
    const primaries = ids.map((id) => this.ensurePrimary(id, this.workspaceCwd(id)));
    const alreadyConnected = primaries.find((p) => p.location === "global");
    let targetId;
    let createdTarget = false;
    if (alreadyConnected) {
      targetId = alreadyConnected.id;
    } else {
      targetId = newBoardId();
      createdTarget = true;
    }
    const migrationId = newMigrationId();
    const sources = [];
    const sourceBoards = [];
    for (const p of primaries) {
      if (p.id === targetId) continue;
      if (p.location === "global") {
        throw new WuguError("bad-request", `\u5DE5\u4F5C\u533A ${p.workspace_id} \u5DF2\u8FDE\u63A5\u5230\u53E6\u4E00\u5757\u5171\u677F ${p.name}\uFF0C\u8BF7\u5148\u65AD\u5F00\u540E\u518D\u8FDE\u63A5`);
      }
      const db = p.project_path ? this.router.projectDb(p.project_path, false) : null;
      const itemIds = db === null ? [] : db.prepare(`SELECT id FROM items WHERE board_id = ?`).all(p.id).map((r) => r.id);
      sources.push({ boardId: p.id, projectPath: p.project_path, itemIds });
      sourceBoards.push({ board: p, db });
    }
    tx(this.globalDb, () => {
      if (createdTarget) {
        this.globalDb.prepare(
          `INSERT INTO boards (id, kind, name, location, project_path, workspace_id, merged_into, archived_at, created_by, created_at, updated_at, version)
             VALUES (?, 'primary', ?, 'global', NULL, NULL, NULL, NULL, 'user', ?, ?, 1)`
        ).run(targetId, options.targetName ?? `${this.workspaceTitle(ids[0])} \u5171\u677F`, now, now);
      }
      this.globalDb.prepare(`INSERT INTO migrations (id, kind, state, payload, error, created_at, updated_at) VALUES (?, 'connect', 'pending', ?, NULL, ?, ?)`).run(migrationId, JSON.stringify({ kind: "connect", targetBoardId: targetId, workspaceIds: ids, sources }), now, now);
    });
    for (const src of sourceBoards) {
      if (src.db === null) continue;
      const rows = src.db.prepare(`SELECT * FROM items WHERE board_id = ?`).all(src.board.id);
      tx(this.globalDb, () => {
        const ins = this.globalDb.prepare(
          `INSERT OR IGNORE INTO items (id, board_id, category, status, title, body, tags, pinned_at, created_workspace, created_session, created_by, refs, archived_at, created_at, updated_at, version)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
        );
        for (const r of rows) {
          ins.run(r.id, targetId, r.category, r.status, r.title, r.body, r.tags, r.pinned_at, r.created_workspace, r.created_session, r.created_by, r.refs, r.archived_at, r.created_at, r.updated_at, r.version);
        }
      });
      this.globalDb.prepare(`UPDATE migrations SET state = 'items_copied', updated_at = ? WHERE id = ?`).run(Date.now(), migrationId);
    }
    for (const src of sources) {
      for (const itemId of src.itemIds) {
        const ok = this.globalDb.prepare(`SELECT 1 AS x FROM items WHERE id = ? AND board_id = ?`).get(itemId, targetId);
        if (!ok) throw new WuguError("internal", `\u8FC1\u79FB\u6821\u9A8C\u5931\u8D25\uFF1A\u6761\u76EE ${itemId} \u672A\u590D\u5236\u5230\u76EE\u6807\u677F`);
      }
    }
    tx(this.globalDb, () => {
      const now2 = Date.now();
      for (const id of ids) {
        this.globalDb.prepare(`INSERT OR REPLACE INTO workspace_boards (workspace_id, board_id, role, assigned_at, assigned_by) VALUES (?, ?, 'primary', ?, 'user')`).run(id, targetId, now2);
      }
      for (const src of sources) {
        this.globalDb.prepare(`UPDATE boards SET archived_at = ?, merged_into = ?, updated_at = ?, version = version + 1 WHERE id = ?`).run(now2, targetId, now2, src.boardId);
      }
      this.globalDb.prepare(`UPDATE migrations SET state = 'done', updated_at = ? WHERE id = ?`).run(now2, migrationId);
      this.emitGlobalEvent("workspaces_connected", null, targetId, null, null, { workspaceIds: ids }, now2);
    });
    for (const src of sourceBoards) {
      if (src.db === null) continue;
      tx(src.db, () => {
        src.db.prepare(`DELETE FROM items WHERE board_id = ?`).run(src.board.id);
      });
    }
    this.afterWrite(targetId, "workspaces_connected");
    let migrated = 0;
    for (const s of sources) migrated += s.itemIds.length;
    return { board: this.boardToView(this.readBoard(targetId)), migratedItems: migrated };
  }
  /** 断开一个工作区：默认迁出 created_workspace = 该工作区的条目；其余留共板。 */
  disconnectWorkspace(workspaceId, options = {}) {
    const moveOut = options.moveOut !== false;
    this.assertNoActiveMigration();
    const primary = this.ensurePrimary(workspaceId, this.workspaceCwd(workspaceId));
    if (primary.location !== "global") throw new WuguError("not-connected", `\u5DE5\u4F5C\u533A ${workspaceId} \u7684\u770B\u677F\u672A\u8FDE\u63A5\uFF08\u4E0D\u662F\u5171\u677F\uFF09`);
    const members = this.boardMembers(primary.id);
    if (members.length <= 1) throw new WuguError("not-connected", "\u8BE5\u5DE5\u4F5C\u533A\u662F\u5171\u677F\u7684\u552F\u4E00\u6210\u5458\uFF0C\u65E0\u9700\u65AD\u5F00");
    const now = Date.now();
    const newBoardPk = newBoardId();
    const projectPath = this.latestProjectPath(workspaceId);
    const moveIds = moveOut ? this.globalDb.prepare(`SELECT id FROM items WHERE board_id = ? AND created_workspace = ?`).all(primary.id, workspaceId).map((r) => r.id) : [];
    const migrationId = newMigrationId();
    tx(this.globalDb, () => {
      this.globalDb.prepare(
        `INSERT INTO boards (id, kind, name, location, project_path, workspace_id, merged_into, archived_at, created_by, created_at, updated_at, version)
           VALUES (?, 'primary', ?, 'project', ?, ?, NULL, NULL, 'user', ?, ?, 1)`
      ).run(newBoardPk, `\u4E3B\u770B\u677F \xB7 ${this.workspaceTitle(workspaceId)}`, projectPath, workspaceId, now, now);
      this.globalDb.prepare(`INSERT INTO migrations (id, kind, state, payload, error, created_at, updated_at) VALUES (?, 'disconnect', 'pending', ?, NULL, ?, ?)`).run(
        migrationId,
        JSON.stringify({
          kind: "disconnect",
          targetBoardId: primary.id,
          workspaceIds: [workspaceId],
          sources: [{ boardId: primary.id, projectPath: null, itemIds: moveIds }],
          moveOut
        }),
        now,
        now
      );
    });
    let migrated = 0;
    if (moveIds.length > 0) {
      const projDb = this.router.projectDb(projectPath, true);
      const rows = moveIds.map((id) => this.globalDb.prepare(`SELECT * FROM items WHERE id = ? AND board_id = ?`).get(id, primary.id));
      tx(projDb, () => {
        const ins = projDb.prepare(
          `INSERT OR IGNORE INTO items (id, board_id, category, status, title, body, tags, pinned_at, created_workspace, created_session, created_by, refs, archived_at, created_at, updated_at, version)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
        );
        for (const r of rows) {
          ins.run(r.id, newBoardPk, r.category, r.status, r.title, r.body, r.tags, r.pinned_at, r.created_workspace, r.created_session, r.created_by, r.refs, r.archived_at, r.created_at, r.updated_at, r.version);
        }
      });
      for (const id of moveIds) {
        const ok = projDb.prepare(`SELECT 1 AS x FROM items WHERE id = ? AND board_id = ?`).get(id, newBoardPk);
        if (!ok) throw new WuguError("internal", `\u8FC1\u79FB\u6821\u9A8C\u5931\u8D25\uFF1A\u6761\u76EE ${id} \u672A\u590D\u5236\u5230\u9879\u76EE\u5E93`);
      }
    }
    tx(this.globalDb, () => {
      const now2 = Date.now();
      this.globalDb.prepare(`INSERT OR REPLACE INTO workspace_boards (workspace_id, board_id, role, assigned_at, assigned_by) VALUES (?, ?, 'primary', ?, 'user')`).run(workspaceId, newBoardPk, now2);
      if (moveIds.length > 0) {
        const del = this.globalDb.prepare(`DELETE FROM items WHERE id = ? AND board_id = ?`);
        for (const id of moveIds) del.run(id, primary.id);
        migrated = moveIds.length;
      }
      this.globalDb.prepare(`UPDATE migrations SET state = 'done', updated_at = ? WHERE id = ?`).run(now2, migrationId);
      this.emitGlobalEvent("workspace_disconnected", null, primary.id, workspaceId, null, { workspaceId, newBoardId: newBoardPk, moved: movedCount(migrated) }, now2);
    });
    this.afterWrite(newBoardPk, "workspace_disconnected");
    const remaining = this.boardMembers(primary.id);
    if (remaining.length === 1) {
      this.rebalanceSingleMember(primary.id, remaining[0]);
    }
    return { board: this.boardToView(this.readBoard(newBoardPk)), migratedItems: migrated };
  }
  /** 单成员回归：把只剩一个成员的全局共板迁回该成员的项目库 primary（方案 3.4-3）。 */
  rebalanceSingleMember(sharedBoardId, workspaceId) {
    const board = this.readBoard(sharedBoardId);
    if (!board || board.location !== "global" || board.kind !== "primary") return;
    const projectPath = this.latestProjectPath(workspaceId);
    const newBoardPk = newBoardId();
    const now = Date.now();
    const ids = this.globalDb.prepare(`SELECT id FROM items WHERE board_id = ?`).all(board.id).map((r) => r.id);
    const migrationId = newMigrationId();
    tx(this.globalDb, () => {
      this.globalDb.prepare(
        `INSERT INTO boards (id, kind, name, location, project_path, workspace_id, merged_into, archived_at, created_by, created_at, updated_at, version)
           VALUES (?, 'primary', ?, 'project', ?, ?, NULL, NULL, 'user', ?, ?, 1)`
      ).run(newBoardPk, board.name, projectPath, workspaceId, now, now);
      this.globalDb.prepare(`INSERT INTO migrations (id, kind, state, payload, error, created_at, updated_at) VALUES (?, 'rebalance', 'pending', ?, NULL, ?, ?)`).run(
        migrationId,
        JSON.stringify({
          kind: "rebalance",
          targetBoardId: sharedBoardId,
          workspaceIds: [workspaceId],
          sources: [{ boardId: sharedBoardId, projectPath: null, itemIds: ids }]
        }),
        now,
        now
      );
    });
    const projDb = this.router.projectDb(projectPath, true);
    const rows = ids.map((id) => this.globalDb.prepare(`SELECT * FROM items WHERE id = ? AND board_id = ?`).get(id, board.id));
    tx(projDb, () => {
      const ins = projDb.prepare(
        `INSERT OR IGNORE INTO items (id, board_id, category, status, title, body, tags, pinned_at, created_workspace, created_session, created_by, refs, archived_at, created_at, updated_at, version)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
      );
      for (const r of rows) {
        ins.run(r.id, newBoardPk, r.category, r.status, r.title, r.body, r.tags, r.pinned_at, r.created_workspace, r.created_session, r.created_by, r.refs, r.archived_at, r.created_at, r.updated_at, r.version);
      }
    });
    for (const id of ids) {
      const ok = projDb.prepare(`SELECT 1 AS x FROM items WHERE id = ? AND board_id = ?`).get(id, newBoardPk);
      if (!ok) throw new WuguError("internal", `\u56DE\u5F52\u6821\u9A8C\u5931\u8D25\uFF1A\u6761\u76EE ${id} \u672A\u590D\u5236\u5230\u9879\u76EE\u5E93`);
    }
    tx(this.globalDb, () => {
      const now2 = Date.now();
      this.globalDb.prepare(`INSERT OR REPLACE INTO workspace_boards (workspace_id, board_id, role, assigned_at, assigned_by) VALUES (?, ?, 'primary', ?, 'user')`).run(workspaceId, newBoardPk, now2);
      if (ids.length > 0) {
        const del = this.globalDb.prepare(`DELETE FROM items WHERE id = ? AND board_id = ?`);
        for (const id of ids) del.run(id, board.id);
      }
      this.globalDb.prepare(`UPDATE boards SET archived_at = ?, merged_into = ?, updated_at = ?, version = version + 1 WHERE id = ?`).run(now2, newBoardPk, now2, board.id);
      this.globalDb.prepare(`UPDATE migrations SET state = 'done', updated_at = ? WHERE id = ?`).run(now2, migrationId);
      this.emitGlobalEvent("board_rebalanced", null, newBoardPk, workspaceId, null, { from: board.id, to: newBoardPk }, now2);
    });
    this.afterWrite(newBoardPk, "board_rebalanced");
  }
  /** 修复被中断的迁移（启动/下次调用时）：按日志幂等补做。当前实现为校验+清理。 */
  resumeMigrations() {
    const rows = this.globalDb.prepare(`SELECT id, kind, state, payload FROM migrations WHERE state IN ('pending','items_copied')`).all();
    for (const row of rows) {
      try {
        const payload = JSON.parse(row.payload);
        if (row.state !== "items_copied") {
          this.globalDb.prepare(`UPDATE migrations SET state = 'failed', error = 'interrupted before items_copied; retry', updated_at = ? WHERE id = ?`).run(Date.now(), row.id);
          continue;
        }
        const now = Date.now();
        tx(this.globalDb, () => {
          const target = this.readBoard(payload.targetBoardId);
          if (!target) throw new Error("\u76EE\u6807\u677F\u4E0D\u5B58\u5728");
          if (payload.kind === "connect") {
            for (const wid of payload.workspaceIds) {
              this.globalDb.prepare(`INSERT OR REPLACE INTO workspace_boards (workspace_id, board_id, role, assigned_at, assigned_by) VALUES (?, ?, 'primary', ?, 'user')`).run(wid, payload.targetBoardId, now);
            }
            for (const src of payload.sources) {
              this.globalDb.prepare(`UPDATE boards SET archived_at = ?, merged_into = ?, updated_at = ?, version = version + 1 WHERE id = ?`).run(now, payload.targetBoardId, now, src.boardId);
            }
          } else if (payload.kind === "disconnect") {
            const wid = payload.workspaceIds[0];
            const nb = this.globalDb.prepare(`SELECT id FROM boards WHERE workspace_id = ? AND location = 'project' AND archived_at IS NULL ORDER BY created_at DESC LIMIT 1`).get(wid);
            if (nb?.id) {
              this.globalDb.prepare(`INSERT OR REPLACE INTO workspace_boards (workspace_id, board_id, role, assigned_at, assigned_by) VALUES (?, ?, 'primary', ?, 'user')`).run(wid, nb.id, now);
            }
            const del = this.globalDb.prepare(`DELETE FROM items WHERE id = ? AND board_id = ?`);
            for (const id of payload.sources[0]?.itemIds ?? []) del.run(id, payload.targetBoardId);
          }
          this.globalDb.prepare(`UPDATE migrations SET state = 'done', updated_at = ? WHERE id = ?`).run(now, row.id);
          this.emitGlobalEvent("board_migrated", null, payload.targetBoardId, null, null, { kind: payload.kind, resumed: true }, now);
        });
      } catch (e) {
        this.globalDb.prepare(`UPDATE migrations SET state = 'failed', error = ?, updated_at = ? WHERE id = ?`).run(e instanceof Error ? e.message : String(e), Date.now(), row.id);
      }
    }
    for (const row of rows) {
      try {
        const payload = JSON.parse(row.payload);
        if (payload.kind === "connect") {
          for (const src of payload.sources) {
            if (!src.projectPath) continue;
            const db = this.router.projectDb(src.projectPath, false);
            if (db === null) continue;
            tx(db, () => {
              db.prepare(`DELETE FROM items WHERE board_id = ?`).run(src.boardId);
            });
          }
        }
      } catch {
      }
    }
    return rows.length;
  }
  listMigrations() {
    const rows = this.globalDb.prepare(`SELECT id, kind, state, error, created_at, updated_at FROM migrations ORDER BY created_at DESC LIMIT 50`).all();
    return rows.map((r) => ({ id: r.id, kind: r.kind, state: r.state, error: r.error, createdAt: r.created_at, updatedAt: r.updated_at }));
  }
  assertNoActiveMigration() {
    const row = this.globalDb.prepare(`SELECT id FROM migrations WHERE state IN ('pending','items_copied') LIMIT 1`).get();
    if (row !== void 0) throw new WuguError("busy", "\u6709\u672A\u5B8C\u6210\u7684\u8FC1\u79FB\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5\u6216\u91CD\u542F\u63D2\u4EF6\u6062\u590D");
  }
  emitGlobalEvent(kind, itemId, boardId, workspace, session, data, at) {
    insertOutbox(this.globalDb, { eventKey: newEventKey(), kind, itemId, boardId, actor: "user", workspace, session, data, at });
  }
  latestProjectPath(workspaceId) {
    const cwd = this.workspaceCwd(workspaceId);
    if (cwd !== null) return this.router.projectDbPath(cwd, this.cfg.projectDirName);
    return this.router.fallbackDbPath(workspaceId);
  }
  // ════════════════════════════════ 事件/刷新/提示 ════════════════════════════════
  maxEventSeq() {
    const r = this.globalDb.prepare(`SELECT COALESCE(MAX(seq), 0) AS seq FROM events`).get();
    return r.seq;
  }
  /** 增量事件（UI 轮询用）：只返回属于 workspace 可用板的条目/板相关事件。 */
  eventsSince(workspaceId, sinceSeq) {
    const rows = this.globalDb.prepare(`SELECT * FROM events WHERE seq > ? ORDER BY seq LIMIT 500`).all(sinceSeq);
    const visible = new Set(this.listBoardsWithArchived(workspaceId).map((b) => b.id));
    const events = rows.filter((r) => r.board_id !== null && visible.has(r.board_id) || r.workspace === workspaceId || r.kind.startsWith("workspace")).map((r) => ({ seq: r.seq, eventKey: r.event_key, kind: r.kind, itemId: r.item_id, boardId: r.board_id, actor: r.actor, workspace: r.workspace, session: r.session, data: parseJsonObject(r.data), at: r.at }));
    return { events, lastSeq: rows.length > 0 ? rows[rows.length - 1].seq : sinceSeq };
  }
  // ════════════════════════════════ 懒注入 / 引用 / 置顶提示 ════════════════════════════════
  /** 懒注入候选：该工作区可用板里的活跃（或含终态）未归档条目；返回全部用于打分。 */
  activeItemsFor(workspaceId) {
    const boards = this.listAvailableBoards(workspaceId);
    const out = [];
    for (const b of boards) {
      const db = this.itemDbFor(this.readBoard(b.id));
      if (db === null) continue;
      const rows = db.prepare(`SELECT * FROM items WHERE board_id = ?`).all(b.id);
      for (const r of rows) {
        if (r.archived_at !== null) continue;
        const item = this.toItem(r, this.readBoard(b.id));
        item.boardName = b.name;
        item.boardKind = b.kind;
        out.push(item);
      }
    }
    return out;
  }
  deliveredOf(sessionId) {
    const rows = this.globalDb.prepare(`SELECT item_id FROM delivered WHERE session_id = ?`).all(sessionId);
    return new Set(rows.map((r) => r.item_id));
  }
  markDelivered(sessionId, ids) {
    if (ids.length === 0) return;
    const now = Date.now();
    tx(this.globalDb, () => {
      const stmt = this.globalDb.prepare(`INSERT OR IGNORE INTO delivered (session_id, item_id, at) VALUES (?, ?, ?)`);
      for (const id of ids) stmt.run(sessionId, id, now);
    });
  }
  /** 会话压缩后清空该会话的懒注入去重记录（4.3）。 */
  clearDelivered(sessionId) {
    this.globalDb.prepare(`DELETE FROM delivered WHERE session_id = ?`).run(sessionId);
  }
  /** 置顶提示游标：首次见到的会话以当前 max(seq) 为基线（不补历史）。 */
  ensureNoticeCursor(sessionId) {
    const now = Date.now();
    const row = this.globalDb.prepare(`SELECT last_seq FROM session_notice_cursors WHERE session_id = ?`).get(sessionId);
    if (row !== void 0) return row.last_seq;
    return tx(this.globalDb, () => {
      const base = this.maxEventSeq();
      this.globalDb.prepare(`INSERT OR IGNORE INTO session_notice_cursors (session_id, last_seq, updated_at) VALUES (?, ?, ?)`).run(sessionId, base, now);
      const r = this.globalDb.prepare(`SELECT last_seq FROM session_notice_cursors WHERE session_id = ?`).get(sessionId);
      return r.last_seq;
    });
  }
  setNoticeCursor(sessionId, seq) {
    this.globalDb.prepare(`INSERT OR REPLACE INTO session_notice_cursors (session_id, last_seq, updated_at) VALUES (?, ?, ?)`).run(sessionId, seq, Date.now());
  }
  /**
   * 置顶变更提示（4.4）：返回自会话游标以来、当前工作区可用板内未归档条目的
   * item_pinned（新置顶）与 pinned 的 item_updated（置顶条目内容变更）。
   */
  pinnedChangesFor(workspaceId, sessionId) {
    const last = this.ensureNoticeCursor(sessionId);
    const max = this.maxEventSeq();
    if (max <= last) return { pinned: [], updated: [], lastSeq: last };
    const rows = this.globalDb.prepare(`SELECT * FROM events WHERE seq > ? AND seq <= ? AND kind IN ('item_pinned','item_updated') ORDER BY seq`).all(last, max);
    const visible = new Set(this.listBoardsWithArchived(workspaceId).map((b) => b.id));
    const pinned = [];
    const updated = [];
    for (const r of rows) {
      if (!r.board_id || !visible.has(r.board_id)) continue;
      const data = parseJsonObject(r.data);
      if (r.kind === "item_pinned") {
        const item = this.findItemQuiet(r.item_id);
        if (!item || item.archivedAt !== null || item.pinnedAt === null) continue;
        pinned.push({ seq: r.seq, eventKey: r.event_key, kind: r.kind, itemId: r.item_id, boardId: r.board_id, actor: r.actor, workspace: r.workspace, session: r.session, data, at: r.at });
      } else if (r.kind === "item_updated" && data.pinned === true) {
        const item = this.findItemQuiet(r.item_id);
        if (!item || item.archivedAt !== null || item.pinnedAt === null) continue;
        updated.push({ seq: r.seq, eventKey: r.event_key, kind: r.kind, itemId: r.item_id, boardId: r.board_id, actor: r.actor, workspace: r.workspace, session: r.session, data, at: r.at });
      }
    }
    return { pinned, updated, lastSeq: max };
  }
  findItemQuiet(id) {
    if (!id) return null;
    const g = this.globalDb.prepare(`SELECT * FROM items WHERE id = ?`).get(id);
    if (g) return this.toItem(g, this.readBoard(g.board_id));
    for (const file of this.router.projectFiles()) {
      try {
        const db = this.router.projectDb(file, false);
        const r = db?.prepare(`SELECT * FROM items WHERE id = ?`).get(id);
        if (r) return this.toItem(r);
      } catch {
      }
    }
    return null;
  }
  /** 引用解析：返回条目详情（不可见/已归档/不存在分别返回 null + reason）。 */
  resolveQuoteItem(workspaceId, id) {
    try {
      const { item, board } = this.findItem(workspaceId, id);
      if (item.archivedAt !== null) return { item: null, reason: "archived" };
      return { item: { ...item, boardName: board.name, boardKind: board.kind } };
    } catch (e) {
      if (e instanceof WuguError) return { item: null, reason: e.code === "not-visible" ? "not-visible" : "not-found" };
      throw e;
    }
  }
  /** 整板引用：该板置顶摘要（≤3 条）。板必须对当前工作区可见且未归档。 */
  resolveQuoteBoard(workspaceId, boardId, limit = 3) {
    try {
      const board = this.resolveTargetBoard(workspaceId, boardId);
      const db = this.itemDbFor(board);
      const rows = db === null ? [] : db.prepare(`SELECT * FROM items WHERE board_id = ? AND archived_at IS NULL AND pinned_at IS NOT NULL ORDER BY pinned_at DESC LIMIT ?`).all(board.id, limit);
      return { board: this.boardToView(board), pinned: rows.map((r) => this.toItem(r, board)) };
    } catch (e) {
      if (e instanceof WuguError) return { board: null, pinned: [], reason: e.code };
      throw e;
    }
  }
};
function normalizeTitle(value, label = "\u6807\u9898") {
  if (typeof value !== "string") throw new WuguError("bad-request", `${label}\u5FC5\u987B\u662F\u5B57\u7B26\u4E32`);
  const t = value.trim();
  if (t.length === 0) throw new WuguError("bad-request", `${label}\u4E0D\u80FD\u4E3A\u7A7A`);
  if (t.length > MAX_TITLE) throw new WuguError("bad-request", `${label}\u8FC7\u957F\uFF08\u4E0A\u9650 ${MAX_TITLE} \u5B57\uFF09`);
  return t;
}
function normalizeBody(value) {
  if (typeof value !== "string") throw new WuguError("bad-request", "\u6B63\u6587\u5FC5\u987B\u662F\u5B57\u7B26\u4E32");
  if (value.length > MAX_BODY) throw new WuguError("bad-request", `\u6B63\u6587\u8FC7\u957F\uFF08\u4E0A\u9650 ${MAX_BODY} \u5B57\u7B26\uFF09`);
  return value;
}
function normalizeTags(value) {
  if (!Array.isArray(value)) throw new WuguError("bad-request", "tags \u5FC5\u987B\u662F\u5B57\u7B26\u4E32\u6570\u7EC4");
  const out = [];
  for (const raw of value) {
    if (typeof raw !== "string") continue;
    const t = raw.trim();
    if (t.length === 0) continue;
    if (t.length > MAX_TAG_LEN) throw new WuguError("bad-request", `\u5355\u4E2A\u6807\u7B7E\u8FC7\u957F\uFF08\u4E0A\u9650 ${MAX_TAG_LEN} \u5B57\uFF09\uFF1A${t.slice(0, 20)}\u2026`);
    if (!out.includes(t)) out.push(t);
  }
  if (out.length > MAX_TAGS) throw new WuguError("bad-request", `\u6807\u7B7E\u8FC7\u591A\uFF08\u4E0A\u9650 ${MAX_TAGS} \u4E2A\uFF09`);
  return out;
}
function parseJsonArray(text) {
  try {
    const v = JSON.parse(text);
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}
function parseJsonObject(text) {
  try {
    const v = JSON.parse(text);
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}
function normalizePath(p) {
  let out = resolve2(p);
  try {
    out = realpathSync(out);
  } catch {
  }
  return process.platform === "win32" ? out.toLowerCase().replace(/\\/g, "/") : out;
}
function shortHash(s) {
  return createHash("sha1").update(s).digest("hex").slice(0, 12);
}
function dedupe(items) {
  return [...new Set(items)];
}
function movedCount(n) {
  return n;
}

// src/tools.ts
function ctxOf(exec) {
  const header = exec.agent?.session?.header;
  const cwd = header?.cwd ?? null;
  const sessionId = header?.id ?? "unknown-session";
  return { workspaceId: "", sessionId, cwd };
}
function itemLine(it, withBoard = false) {
  const pin = it.pinnedAt !== null ? " \u{1F4CC}" : "";
  const tags = it.tags.length > 0 ? ` [${it.tags.join(",")}]` : "";
  const board = withBoard && it.boardName ? ` @${it.boardName}` : "";
  return `${it.id}${pin} (${it.category}/${it.status}) ${it.title}${tags}${board} v${it.version}`;
}
function registerWuguTools(service, register, resolveSessionWorkspace) {
  const disposers = [];
  const wsOf = (exec) => {
    const { sessionId, cwd } = ctxOf(exec);
    if (!service) return "";
    return resolveSessionWorkspace(sessionId, cwd);
  };
  const actorOf = (exec) => {
    const { sessionId } = ctxOf(exec);
    return { actor: `session:${sessionId}`, sessionId };
  };
  const add = (def) => {
    const d = register(def);
    if (typeof d === "function") disposers.push(d);
  };
  const disabledHint = (exec) => {
    const { sessionId, cwd } = ctxOf(exec);
    if (!service) return null;
    const workspaceId = resolveSessionWorkspace(sessionId, cwd);
    const r = service.isDisabledFor(workspaceId, sessionId);
    if (!r.disabled) return null;
    const where = r.scope === "workspace" ? "\u5F53\u524D\u5DE5\u4F5C\u533A" : "\u5F53\u524D\u5BF9\u8BDD";
    const resume = r.scope === "workspace" ? "\u6062\u590D\u5DE5\u4F5C\u533A\u770B\u677F" : "\u6062\u590D\u5F53\u524D\u5BF9\u8BDD\u7684\u770B\u677F";
    return `\u770B\u677F\u5DF2\u5BF9${where}\u6682\u65F6\u7981\u7528\uFF1A\u672C\u8F6E\u4E0D\u6CE8\u5165\u770B\u677F\u4FE1\u606F\uFF08\u61D2\u6CE8\u5165\u3001\u7F6E\u9876\u53D8\u66F4\u63D0\u793A\u3001\u624B\u5DE5\u5F15\u7528\u5747\u6682\u505C\uFF09\u3002\u5982\u9700\u7EE7\u7EED\u4F7F\u7528\uFF0C\u8BF7\u5728\u53F3\u4FA7\u680F\u770B\u677F\u9762\u677F\u4E2D\u70B9\u51FB\u300C${resume}\u300D\u3002`;
  };
  add({
    name: "wugu_boards",
    description: "\u5217\u51FA\u5F53\u524D\u5DE5\u4F5C\u533A\u53EF\u7528\u7684\u770B\u677F\uFF08\u4E3B\u770B\u677F\u4E0E\u7528\u6237\u6307\u5B9A\u7ED9\u672C\u5DE5\u4F5C\u533A\u7684\u5171\u4EAB\u677F\uFF09\uFF0C\u542B\u6761\u76EE\u7EDF\u8BA1\u4E0E\u5F52\u6863\u72B6\u6001\u3002\u4E0D\u8FD4\u56DE\u6761\u76EE\u6B63\u6587\u3002",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        includeArchived: { type: "boolean", description: "\u662F\u5426\u5305\u542B\u5DF2\u5F52\u6863\u7684\u5171\u4EAB\u677F\uFF08\u9ED8\u8BA4 false\uFF09" }
      }
    },
    output: {
      schema: { type: "string" },
      render: (_a, value) => [{ type: "text", text: String(value ?? "") }]
    },
    async execute(args, exec) {
      const hint = disabledHint(exec);
      if (hint !== null) return hint;
      const workspaceId = wsOf(exec);
      const boards = service.allBoardsOf(workspaceId, args.includeArchived === true);
      if (boards.length === 0) return "\u5F53\u524D\u5DE5\u4F5C\u533A\u6CA1\u6709\u53EF\u7528\u770B\u677F\u3002";
      const lines = boards.map((b) => {
        const arch = b.archivedAt !== null ? "\uFF08\u5DF2\u5F52\u6863\uFF09" : "";
        const kind = b.kind === "shared" ? "\u5171\u4EAB\u677F" : "\u4E3B\u770B\u677F";
        const members = b.kind === "primary" && b.memberWorkspaceIds.length > 1 ? `\uFF0C${b.memberWorkspaceIds.length} \u4E2A\u5DE5\u4F5C\u533A\u5171\u7528` : "";
        return `- ${b.id} ${b.name}\uFF08${kind}${members}${arch}\uFF09\uFF1A\u6D3B\u8DC3 ${b.stats.active} \u6761\uFF0C\u7F6E\u9876 ${b.stats.pinned}\uFF0C\u7EC8\u6001 ${b.stats.terminal}\uFF0C\u5F52\u6863 ${b.stats.archived}`;
      });
      return `\u5F53\u524D\u5DE5\u4F5C\u533A\u53EF\u7528\u770B\u677F\uFF1A
${lines.join("\n")}
\u9ED8\u8BA4\u5199\u5165/\u8BFB\u53D6\u76EE\u6807\u662F\u4E0D\u5E26 board \u53C2\u6570\u7684\u201C\u4E3B\u770B\u677F\u201D\uFF1B\u5171\u4EAB\u677F\u9700\u5728 wugu_add/wugu_read \u4E2D\u4F20 board\u3002`;
    }
  });
  add({
    name: "wugu_read",
    description: "\u8BFB\u53D6\u5F53\u524D\u5DE5\u4F5C\u533A\u53EF\u89C1\u7684\u770B\u677F\u6761\u76EE\uFF1A\u4F20 id \u8BFB\u5355\u6761\u8BE6\u60C5\uFF08\u542B\u5B8C\u6574\u6B63\u6587\uFF09\uFF1B\u6216\u4F20 board\uFF08\u9ED8\u8BA4\u4E3B\u770B\u677F\uFF09\u5217\u51FA\u8BE5\u677F\u6761\u76EE\uFF08\u53EF\u6309 pinned/category/status/tag/query \u8FC7\u6EE4\uFF09\u3002",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        id: { type: "string", description: "\u6761\u76EE id\uFF0C\u4F8B\u5982 KB-a1b2c3" },
        board: { type: "string", description: "\u770B\u677F id \u6216\u540D\u79F0\uFF08\u7F3A\u7701=\u5F53\u524D\u5DE5\u4F5C\u533A\u4E3B\u770B\u677F\uFF09" },
        pinned: { type: "boolean", description: "\u53EA\u8FD4\u56DE\u7F6E\u9876\uFF08true\uFF09\u6216\u672A\u7F6E\u9876\uFF08false\uFF09\u7684\u6761\u76EE" },
        category: { type: "string", enum: ["work", "issue", "decision"] },
        status: { type: "string" },
        tag: { type: "string" },
        query: { type: "string", description: "\u6309\u6807\u9898/\u6B63\u6587/\u6807\u7B7E\u505A\u6587\u5B57\u5305\u542B\u641C\u7D22" },
        includeArchived: { type: "boolean", description: "\u662F\u5426\u5305\u542B\u5DF2\u5F52\u6863\u6761\u76EE\uFF08\u9ED8\u8BA4 false\uFF09" },
        includeTerminal: { type: "boolean", description: "\u5217\u8868\u662F\u5426\u5305\u542B\u7EC8\u6001\u6761\u76EE\uFF08done/resolved/superseded\uFF09" },
        limit: { type: "integer", description: "\u6700\u591A\u8FD4\u56DE\u6761\u6570\uFF08\u9ED8\u8BA4 20\uFF0C\u4E0A\u9650 100\uFF09" }
      }
    },
    output: {
      schema: { type: "string" },
      render: (_a, value) => [{ type: "text", text: String(value ?? "") }]
    },
    async execute(args, exec) {
      const hint = disabledHint(exec);
      if (hint !== null) return hint;
      const workspaceId = wsOf(exec);
      if (args.id) {
        const it = service.getItem(workspaceId, args.id, { includeArchived: args.includeArchived === true });
        return formatItemDetail(it);
      }
      const limit = Math.min(Math.max(1, Number(args.limit ?? 20) || 20), 100);
      const res = service.listItems(workspaceId, {
        boardRef: args.board,
        pinned: args.pinned,
        category: args.category,
        status: args.status,
        tag: args.tag,
        query: args.query,
        includeArchived: args.includeArchived,
        includeTerminal: args.includeTerminal,
        limit
      });
      if (res.items.length === 0) return `\u6CA1\u6709\u5339\u914D\u7684\u6761\u76EE\uFF08\u5F53\u524D\u677F\u7684\u6761\u76EE\u6570\u4E3A 0 \u6216\u5747\u88AB\u8FC7\u6EE4\uFF09\u3002`;
      const lines = res.items.map((it) => itemLine(it, true));
      const more = res.total > res.items.length ? `
\u2026\u5171 ${res.total} \u6761\uFF0C\u4EC5\u663E\u793A\u524D ${res.items.length} \u6761\uFF1B\u53EF\u7528 query/category/status/tag \u8FC7\u6EE4\u6216\u8C03\u5927 limit\uFF08\u4E0A\u9650 100\uFF09\u3002` : "";
      return `\u5171 ${res.total} \u6761\uFF1A
${lines.join("\n")}${more}`;
    }
  });
  add({
    name: "wugu_add",
    description: "\u5728\u5F53\u524D\u5DE5\u4F5C\u533A\u53EF\u89C1\u7684\u770B\u677F\u4E2D\u65B0\u589E\u4E00\u6761\u4FE1\u606F\uFF08\u9ED8\u8BA4\u4E3B\u770B\u677F\uFF09\u3002\u4E00\u6761\u4E00\u4E8B\uFF1A\u6807\u9898\u81EA\u660E\uFF0C\u6B63\u6587\u7ED9\u8DB3\u5173\u952E\u7EC6\u8282\uFF0Ctags \u5199\u51C6\u5173\u952E\u8BCD\uFF08\u51B3\u5B9A\u540E\u7EED\u61D2\u6CE8\u5165\u80FD\u5426\u547D\u4E2D\uFF09\u3002",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["category", "title"],
      properties: {
        category: { type: "string", enum: ["work", "issue", "decision"], description: "work=\u5DE5\u4F5C\u9879/\u8FDB\u884C\u4E2D\u4E0E\u5F85\u529E\uFF1Bissue=\u95EE\u9898\uFF1Bdecision=\u5DF2\u5B9A\u51B3\u8BAE" },
        title: { type: "string", description: "\u4E00\u53E5\u8BDD\u6807\u9898\uFF08\u2264200 \u5B57\uFF0C\u72EC\u7ACB\u53EF\u8BFB\uFF09" },
        body: { type: "string", description: "Markdown \u6B63\u6587\uFF1A\u8FDB\u5C55\u3001\u590D\u73B0\u6B65\u9AA4\u3001\u51B3\u8BAE\u7406\u7531\u4E0E\u88AB\u5426\u9009\u9879\u7B49" },
        status: { type: "string", description: "\u7F3A\u7701\uFF1Awork\u2192todo\uFF0Cissue\u2192open\uFF0Cdecision\u2192decided" },
        tags: { type: "array", items: { type: "string" }, description: "\u5173\u952E\u8BCD\u6570\u7EC4\uFF08\u4F9B\u61D2\u6CE8\u5165\u5339\u914D\u4E0E\u68C0\u7D22\uFF09" },
        pinned: { type: "boolean", description: "\u662F\u5426\u7F6E\u9876\uFF08\u9ED8\u8BA4 false\uFF09\uFF1B\u7F6E\u9876\u4F1A\u5411\u76F8\u5173\u4F1A\u8BDD\u53D1\u51FA\u6781\u77ED\u53D8\u66F4\u63D0\u793A" },
        board: { type: "string", description: "\u76EE\u6807\u770B\u677F id \u6216\u540D\u79F0\uFF1B\u7F3A\u7701=\u5F53\u524D\u5DE5\u4F5C\u533A\u4E3B\u770B\u677F" },
        refs: { type: "object", description: "\u53EF\u9009\u5F15\u7528\uFF1A\u76F8\u5173\u6587\u4EF6\u8DEF\u5F84/\u6D88\u606F/\u6761\u76EE id \u7B49\uFF08\u81EA\u7531\u7ED3\u6784 JSON\uFF09" }
      }
    },
    output: {
      schema: { type: "string" },
      render: (_a, value) => [{ type: "text", text: String(value ?? "") }]
    },
    async execute(args, exec) {
      const hint = disabledHint(exec);
      if (hint !== null) return hint;
      const workspaceId = wsOf(exec);
      const a = actorOf(exec);
      const it = service.addItem(workspaceId, {
        boardRef: args.board,
        category: args.category,
        title: args.title,
        body: args.body,
        status: args.status,
        tags: args.tags,
        pinned: args.pinned,
        refs: args.refs
      }, { createdBy: a.actor, sessionId: a.sessionId });
      return `\u5DF2\u65B0\u589E\u770B\u677F\u6761\u76EE\uFF1A
${formatItemDetail(it)}`;
    }
  });
  add({
    name: "wugu_update",
    description: "\u66F4\u65B0\u5F53\u524D\u5DE5\u4F5C\u533A\u53EF\u89C1\u7684\u770B\u677F\u6761\u76EE\uFF08\u6807\u9898/\u6B63\u6587/\u6807\u7B7E/\u72B6\u6001/\u7C7B\u522B/\u7F6E\u9876/refs\uFF09\u3002\u5E26 version \u505A\u4E50\u89C2\u6821\u9A8C\uFF08\u4F20\u5165\u8BFB\u53D6\u65F6\u7684 version\uFF09\uFF1B\u51B2\u7A81\u65F6\u8FD4\u56DE\u6700\u65B0\u5185\u5BB9\uFF0C\u8BF7\u5408\u5E76\u540E\u91CD\u8BD5\u3002",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["id"],
      properties: {
        id: { type: "string" },
        title: { type: "string" },
        body: { type: "string" },
        tags: { type: "array", items: { type: "string" } },
        status: { type: "string", description: "work: todo|doing|done\uFF1Bissue: open|resolved\uFF1Bdecision: decided|superseded" },
        category: { type: "string", enum: ["work", "issue", "decision"] },
        pinned: { type: "boolean", description: "true=\u7F6E\u9876\uFF0Cfalse=\u53D6\u6D88\u7F6E\u9876" },
        refs: { type: "object" },
        version: { type: "integer", description: "\u8BFB\u53D6\u65F6\u6761\u76EE\u7684 version\uFF08\u53EF\u9009\u4F46\u63A8\u8350\uFF1B\u4E0D\u5339\u914D\u8FD4\u56DE conflict \u4E0E\u6700\u65B0\u5185\u5BB9\uFF09" }
      }
    },
    output: {
      schema: { type: "string" },
      render: (_a, value) => [{ type: "text", text: String(value ?? "") }]
    },
    async execute(args, exec) {
      const hint = disabledHint(exec);
      if (hint !== null) return hint;
      const workspaceId = wsOf(exec);
      const a = actorOf(exec);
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
          version: typeof args.version === "number" ? args.version : void 0
        }, { actor: a.actor, sessionId: a.sessionId });
        return `\u5DF2\u66F4\u65B0\u770B\u677F\u6761\u76EE\uFF1A
${formatItemDetail(it)}`;
      } catch (e) {
        if (e instanceof WuguError && e.code === "conflict" && e.extra.latest) {
          const latest = e.extra.latest;
          return `\u66F4\u65B0\u51B2\u7A81\uFF08conflict\uFF09\uFF1A${e.message}
\u6700\u65B0\u5185\u5BB9\uFF1A
${formatItemDetail(latest)}
\u8BF7\u5408\u5E76\u6539\u52A8\u540E\u5E26\u6700\u65B0 version=${latest.version} \u91CD\u8BD5\u3002`;
        }
        throw e;
      }
    }
  });
  add({
    name: "wugu_archive",
    description: "\u5F52\u6863\uFF08\u5B58\u6863\uFF09\u6216\u6062\u590D\u5F53\u524D\u5DE5\u4F5C\u533A\u53EF\u89C1\u7684\u770B\u677F\u6761\u76EE\u3002\u5F52\u6863\u540E\u7684\u6761\u76EE\u4E0D\u53C2\u4E0E\u61D2\u6CE8\u5165\u3001\u9ED8\u8BA4\u4E0D\u51FA\u73B0\u5728\u5217\u8868\u4E0E\u5DE5\u5177\u67E5\u8BE2\u4E2D\uFF0C\u4F46\u6570\u636E\u4FDD\u7559\u3001\u53EF\u6062\u590D\u3002",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["id"],
      properties: {
        id: { type: "string" },
        restore: { type: "boolean", description: "true=\u6062\u590D\u5DF2\u5F52\u6863\u6761\u76EE\uFF08\u9ED8\u8BA4 false=\u5F52\u6863\uFF09" },
        version: { type: "integer", description: "\u53EF\u9009\uFF1A\u8BFB\u53D6\u65F6\u6761\u76EE\u7684 version\uFF08\u4E50\u89C2\u6821\u9A8C\uFF1B\u4E0D\u5339\u914D\u8FD4\u56DE conflict\uFF09" }
      }
    },
    output: {
      schema: { type: "string" },
      render: (_a, value) => [{ type: "text", text: String(value ?? "") }]
    },
    async execute(args, exec) {
      const hint = disabledHint(exec);
      if (hint !== null) return hint;
      const workspaceId = wsOf(exec);
      const a = actorOf(exec);
      const it = service.archiveItem(workspaceId, args.id, args.restore === true, { actor: a.actor, sessionId: a.sessionId }, typeof args.version === "number" ? args.version : void 0);
      return `${args.restore === true ? "\u5DF2\u6062\u590D" : "\u5DF2\u5F52\u6863"}\u770B\u677F\u6761\u76EE\uFF1A
${itemLine(it, true)}`;
    }
  });
  return disposers;
}
function formatItemDetail(it) {
  const pin = it.pinnedAt !== null ? "\uFF08\u7F6E\u9876\uFF09" : "";
  const lines = [
    `#${it.id}${pin} [${it.category}/${it.status}] ${it.title}`,
    `\u770B\u677F\uFF1A${it.boardName ?? it.boardId}${it.boardKind ? `\uFF08${it.boardKind === "shared" ? "\u5171\u4EAB\u677F" : "\u4E3B\u770B\u677F"}\uFF09` : ""}\uFF5Cversion: ${it.version}${it.archivedAt !== null ? "\uFF5C\u5DF2\u5F52\u6863" : ""}`,
    `\u6807\u7B7E\uFF1A${it.tags.length > 0 ? it.tags.join("\u3001") : "\u2014"}`,
    `\u6765\u6E90\uFF1A${it.createdWorkspace ?? "\u2014"}${it.createdSession ? ` \xB7 \u4F1A\u8BDD ${it.createdSession}` : ""}\uFF5C\u521B\u5EFA\u8005\uFF1A${it.createdBy}\uFF5C\u66F4\u65B0\u4E8E\uFF1A${new Date(it.updatedAt).toLocaleString("zh-CN", { hour12: false })}`
  ];
  if (Object.keys(it.refs ?? {}).length > 0) lines.push(`refs\uFF1A${JSON.stringify(it.refs)}`);
  if (it.body.trim().length > 0) lines.push("", it.body);
  return lines.join("\n");
}

// src/inject.ts
import { boundContextSummary, createUserMessage } from "@deepseek-ai/dsh-llm";

// src/keywords.ts
var STOP_WORDS = /* @__PURE__ */ new Set([
  "\u7684",
  "\u4E86",
  "\u662F",
  "\u5728",
  "\u6211",
  "\u4F60",
  "\u4ED6",
  "\u5979",
  "\u5B83",
  "\u6211\u4EEC",
  "\u4F60\u4EEC",
  "\u4ED6\u4EEC",
  "\u8FD9",
  "\u90A3",
  "\u8FD9\u4E2A",
  "\u90A3\u4E2A",
  "\u5C31",
  "\u90FD",
  "\u4E5F",
  "\u548C",
  "\u4E0E",
  "\u53CA",
  "\u6216",
  "\u4F46",
  "\u800C",
  "\u5E76",
  "\u4E14",
  "\u5982\u679C",
  "\u90A3\u4E48",
  "\u56E0\u4E3A",
  "\u6240\u4EE5",
  "\u4E00\u4E2A",
  "\u4E00\u4E9B",
  "\u4EC0\u4E48",
  "\u600E\u4E48",
  "\u600E\u6837",
  "\u5982\u4F55",
  "\u53EF\u4EE5",
  "\u80FD",
  "\u4F1A",
  "\u8981",
  "\u60F3\u628A",
  "\u60F3\u8981",
  "\u9700\u8981",
  "the",
  "a",
  "an",
  "is",
  "are",
  "was",
  "were",
  "to",
  "of",
  "and",
  "or",
  "in",
  "on",
  "at",
  "for",
  "with",
  "that",
  "this",
  "it",
  "be",
  "as",
  "by",
  "from",
  "we",
  "you",
  "i"
]);
function extractTokens(text) {
  const out = /* @__PURE__ */ new Set();
  if (!text) return out;
  const lower = text.toLowerCase();
  const runs = lower.match(/[a-z0-9_+#\-.]+|[\u4e00-\u9fff]+/g) ?? [];
  for (const run of runs) {
    if (/^[a-z0-9]/.test(run)) {
      if (run.length >= 2 && !STOP_WORDS.has(run)) out.add(run);
      continue;
    }
    if (run.length >= 2 && !STOP_WORDS.has(run)) out.add(run);
    for (let i = 0; i + 1 < run.length; i++) {
      const gram = run.slice(i, i + 2);
      if (!STOP_WORDS.has(gram)) out.add(gram);
    }
  }
  return out;
}
function rankLazyCandidates(userText, items, opts) {
  const msgTokens = extractTokens(userText);
  if (msgTokens.size === 0) return [];
  const now = opts.now ?? Date.now();
  const pool = items.filter((it) => it.archivedAt === null && (opts.includeTerminal || !isTerminal(it.category, it.status)));
  const scored = [];
  for (const item of pool) {
    if (opts.delivered.has(item.id)) continue;
    const tagText = item.tags.join(" ");
    const tagGrams = extractTokens(tagText);
    const titleGrams = extractTokens(item.title);
    let tagHits = 0;
    let titleHits = 0;
    for (const t of msgTokens) {
      if (tagGrams.has(t)) tagHits++;
      else if (titleGrams.has(t)) titleHits++;
    }
    let strong = 0;
    for (const tag of item.tags) {
      const tl = tag.toLowerCase();
      if (tl.length >= 2 && userText.toLowerCase().includes(tl)) strong++;
    }
    const hits = tagHits + titleHits + strong;
    if (hits === 0) continue;
    const tagCount = Math.max(1, item.tags.length);
    const coverage = Math.min(1, strong / tagCount + tagHits / Math.max(1, tagGrams.size));
    const ageDays = Math.max(0, (now - item.updatedAt) / 864e5);
    const freshness = 1 / (1 + ageDays / 30);
    const pinnedWeight = item.pinnedAt !== null ? opts.pinnedBoost : 1;
    const score = (hits + strong * 2) * (0.5 + coverage) * freshness * pinnedWeight;
    scored.push({ item, score });
  }
  scored.sort((a, b) => b.score - a.score || b.item.updatedAt - a.item.updatedAt);
  return scored.slice(0, Math.max(0, opts.topK));
}
function formatLazySummary(item, maxChars) {
  const firstLine = item.body.split(/\r?\n/).map((s) => s.trim()).find((s) => s.length > 0) ?? "";
  const clipped = firstLine.length > maxChars ? firstLine.slice(0, maxChars) + "\u2026" : firstLine;
  const pin = item.pinnedAt !== null ? " \u{1F4CC}" : "";
  const tags = item.tags.length > 0 ? `
  \u6807\u7B7E: ${item.tags.join("\u3001")}` : "";
  return `#${item.id}${pin} [${item.category}/${item.status}] ${item.title}${tags}${clipped ? `
  ${clipped}` : ""}`;
}

// src/inject.ts
var PLUGIN_KIND = "plugin:dsh-wugu-board";
var PLUGIN_SOURCE = { kind: PLUGIN_KIND };
function snapshotMessage(sectionName, text, sections) {
  const source = {
    ...PLUGIN_SOURCE,
    form: "snapshot",
    sections: [{ name: "__meta__", text: JSON.stringify({ kind: sectionName }) }, ...sections]
  };
  return createUserMessage({
    content: [{ type: "text", text }],
    source
  });
}
function extractText(message) {
  const content = message.content;
  if (!Array.isArray(content)) return "";
  let out = "";
  for (const part of content) {
    if (part && typeof part === "object" && part.type === "text" && typeof part.text === "string") {
      out += part.text;
    }
  }
  return out;
}
function categoryLabel(category) {
  return category === "work" ? "\u5DE5\u4F5C" : category === "issue" ? "\u95EE\u9898" : "\u51B3\u8BAE";
}
function formatQuoteDetail(item, maxChars) {
  const pin = item.pinnedAt !== null ? "\uFF08\u7F6E\u9876\uFF09" : "";
  const tags = item.tags.length > 0 ? item.tags.join("\u3001") : "\u2014";
  let body = item.body;
  let clipped = false;
  if (body.length > maxChars) {
    body = body.slice(0, maxChars);
    clipped = true;
  }
  const lines = [
    `#${item.id} [${categoryLabel(item.category)}/${item.status}] ${item.title}${pin}`,
    `\u6807\u7B7E\uFF1A${tags}\uFF5C\u770B\u677F\uFF1A${item.boardName ?? item.boardId}\uFF5C\u521B\u5EFA\u4E8E\uFF1A${item.createdWorkspace ?? "\u2014"}${item.createdSession ? ` \xB7 \u4F1A\u8BDD ${shortSession(item.createdSession)}` : ""}`,
    "",
    body || "\uFF08\u65E0\u6B63\u6587\uFF09"
  ];
  if (clipped) lines.push("", `\uFF08\u6B63\u6587\u5DF2\u622A\u65AD\uFF0C\u4EC5\u663E\u793A\u524D ${maxChars} \u5B57\uFF1B\u53EF\u7528 wugu_read(id="${item.id}") \u8BFB\u53D6\u5168\u6587\uFF09`);
  return lines.join("\n");
}
function shortSession(id) {
  return id.length > 12 ? `${id.slice(0, 8)}\u2026` : id;
}
function collectQuoteBlock(userText, args, workspaceId) {
  const itemIds = [];
  const boardIds = [];
  for (const m of userText.matchAll(/\[看板\s+#(KB-[0-9a-z]{6})\]/gi)) itemIds.push(m[1].toLowerCase().replace(/^kb-/, "KB-"));
  for (const m of userText.matchAll(/\[看板\s+@(B-[0-9a-z]{6})\]/gi)) boardIds.push(m[1]);
  if (itemIds.length === 0 && boardIds.length === 0) return null;
  const maxItemChars = args.config.quote.maxCharsPerItem;
  const maxBytes = args.config.quote.maxBytes;
  const parts = [];
  const sections = [];
  let usedBytes = 0;
  const pushPart = (name2, text) => {
    const bytes = Buffer.byteLength(text, "utf8");
    if (usedBytes + bytes > maxBytes && parts.length > 0) {
      parts.push(`\uFF08\u540E\u7EED\u5F15\u7528\u5185\u5BB9\u8D85\u51FA\u603B\u91CF\u4E0A\u9650 ${maxBytes} \u5B57\u8282\uFF0C\u5DF2\u7701\u7565\uFF1B\u53EF\u5206\u522B\u7528 wugu_read \u67E5\u770B\uFF09`);
      return false;
    }
    usedBytes += bytes;
    parts.push(text);
    sections.push({ name: name2, text });
    return true;
  };
  for (const id of dedupe2(itemIds)) {
    const res = args.service.resolveQuoteItem(workspaceId, id);
    if (res.item === null) {
      const why = res.reason === "archived" ? "\u5DF2\u5F52\u6863" : "\u4E0D\u5B58\u5728\u6216\u5F53\u524D\u5DE5\u4F5C\u533A\u4E0D\u53EF\u89C1";
      pushPart(`quote:${id}`, `[\u770B\u677F\u5F15\u7528] \u6761\u76EE ${id} ${why}\uFF0C\u672A\u6CE8\u5165\u5185\u5BB9\u3002`);
      continue;
    }
    if (!pushPart(`quote:${id}`, formatQuoteDetail(res.item, maxItemChars))) break;
  }
  for (const bid of dedupe2(boardIds)) {
    const res = args.service.resolveQuoteBoard(workspaceId, bid, 3);
    if (res.board === null) {
      pushPart(`quote-board:${bid}`, `[\u770B\u677F\u5F15\u7528] \u770B\u677F ${bid} \u4E0D\u5B58\u5728\u3001\u5DF2\u5F52\u6863\u6216\u5F53\u524D\u5DE5\u4F5C\u533A\u4E0D\u53EF\u7528\uFF0C\u672A\u6CE8\u5165\u5185\u5BB9\u3002`);
      continue;
    }
    const lines = [`\u770B\u677F\u300C${res.board.name}\u300D\uFF08${res.board.id}\uFF0C${res.board.kind === "shared" ? "\u5171\u4EAB" : "\u4E3B\u770B\u677F"}\uFF09\u7F6E\u9876\u6458\u8981\uFF08\u524D 3 \u6761\uFF09\uFF1A`];
    if (res.pinned.length === 0) lines.push("\uFF08\u8BE5\u677F\u5F53\u524D\u6CA1\u6709\u7F6E\u9876\u6761\u76EE\uFF09");
    for (const it of res.pinned) {
      lines.push(`- #${it.id} [${categoryLabel(it.category)}/${it.status}] ${it.title}`);
    }
    if (!pushPart(`quote-board:${bid}`, lines.join("\n"))) break;
  }
  if (parts.length === 0) return null;
  return { text: `\u3010\u770B\u677F\u5F15\u7528\u3011\u4EE5\u4E0B\u662F\u7528\u6237\u5728\u672C\u6D88\u606F\u4E2D\u663E\u5F0F\u5F15\u7528\u7684\u770B\u677F\u4FE1\u606F\uFF08\u6309\u9700\u66F4\u65B0\u65F6\u7528 wugu_update\uFF09\uFF1A
${parts.join("\n\n")}`, sections };
}
function buildLazyBlock(userText, args) {
  const cfg = args.config.lazyInject;
  if (!cfg.enabled) return null;
  const items = args.service.activeItemsFor(args.workspaceId);
  const pool = cfg.maxEntries > 0 ? items.slice(0, cfg.maxEntries) : items;
  const hits = rankLazyCandidates(userText, pool, {
    topK: cfg.topK,
    pinnedBoost: cfg.pinnedBoost,
    includeTerminal: cfg.includeTerminal,
    delivered: args.service.deliveredOf(args.sessionId)
  });
  if (hits.length === 0) return null;
  const lines = hits.map((h) => formatLazySummary(h.item, cfg.maxChars));
  const text = [
    `\u3010\u770B\u677F\u61D2\u6CE8\u5165\u3011\u4EE5\u4E0B\u770B\u677F\u6761\u76EE\u4E0E\u5F53\u524D\u6D88\u606F\u5173\u952E\u8BCD\u76F8\u5173\uFF08\u53EA\u7ED9\u6458\u8981\uFF1B\u9700\u8981\u5168\u6587\u8BF7\u7528 wugu_read(id)\uFF0C\u66F4\u65B0\u7528 wugu_update\uFF09\uFF1A`,
    ...lines
  ].join("\n");
  return {
    text,
    ids: hits.map((h) => h.item.id),
    sections: hits.map((h) => ({ name: `lazy:${h.item.id}`, text: formatLazySummary(h.item, cfg.maxChars) }))
  };
}
function buildPinnedNotice(args) {
  const cfg = args.config.pinnedNotices;
  if (!cfg.enabled) return null;
  const res = args.service.pinnedChangesFor(args.workspaceId, args.sessionId);
  const pinnedIds = dedupe2(res.pinned.map((e) => e.itemId).filter(Boolean));
  const updatedIds = dedupe2(res.updated.map((e) => e.itemId).filter(Boolean)).filter((id) => !pinnedIds.includes(id));
  if (pinnedIds.length === 0 && updatedIds.length === 0) return null;
  const listed = [];
  const describe = (ids) => {
    const shown = ids.slice(0, cfg.maxItemsListed).map((id) => {
      if (!cfg.includeTitle) return `#${id}`;
      const it = args.service.findItemQuiet(id);
      return it ? `\u300C${it.title.length > 18 ? it.title.slice(0, 18) + "\u2026" : it.title}\u300D#${id}` : `#${id}`;
    });
    listed.push(...shown);
    let s = shown.join("\u3001");
    if (ids.length > shown.length) s += ` \u7B49\u5171 ${ids.length} \u6761`;
    return s;
  };
  const parts = [];
  if (pinnedIds.length > 0) parts.push(`${pinnedIds.length} \u6761\u65B0\u7F6E\u9876\uFF08${describe(pinnedIds)}\uFF09`);
  if (updatedIds.length > 0) parts.push(`${updatedIds.length} \u6761\u5DF2\u66F4\u65B0\uFF08${describe(updatedIds)}\uFF09`);
  const text = `\u{1F4CC} \u770B\u677F\u7F6E\u9876\u6709\u66F4\u65B0\uFF1A${parts.join("\uFF1B")}\u3002\u9700\u8981\u65F6\u7528 wugu_read \u67E5\u770B\uFF0C\u6216\u5728\u53F3\u4FA7\u680F\u770B\u677F\u4E2D\u5F15\u7528\u3002`;
  return { text, lastSeq: res.lastSeq };
}
function injectIntoTurn(args, turnCounter) {
  const { agent, decision, signal } = args;
  if (decision === void 0 || decision.kind !== "enter" || signal.aborted) return null;
  if (!Array.isArray(decision.messages) || decision.messages.length === 0) return null;
  const header = agent?.session?.header;
  if (header?.origin === "subagent") return null;
  const userMsgs = decision.messages.filter((m) => m.source?.kind === "user");
  if (userMsgs.length === 0) return null;
  const sessionId = header?.id ?? "";
  const cwd = header?.cwd ?? null;
  const workspaceId = args.workspaceOfSession(sessionId, cwd);
  const seenTexts = /* @__PURE__ */ new Set();
  const texts = [];
  for (const m of userMsgs) {
    const t = extractText(m);
    if (t && !seenTexts.has(t)) {
      seenTexts.add(t);
      texts.push(t);
    }
  }
  const userText = texts.join("\n");
  const lastUser = userMsgs[userMsgs.length - 1];
  const firstTurn = !turnCounter.hasSeenFirstUser(sessionId);
  const inserted = [];
  const details = { quotes: 0, lazyIds: [], pinnedNotice: false, firstTurn };
  if (args.service.isDisabledFor(workspaceId, sessionId).disabled) return null;
  const quote = collectQuoteBlock(userText, args, workspaceId);
  if (quote !== null) {
    inserted.push(snapshotMessage("quote", quote.text, quote.sections));
    details.quotes = quote.sections.length;
  }
  if (firstTurn && inserted.length > 0) {
    return insertBefore(decision.messages, lastUser, inserted, details);
  }
  if (!firstTurn || args.config.pinnedNotices.enabled) {
    const notice = buildPinnedNotice({ service: args.service, config: args.config, workspaceId, sessionId });
    if (notice !== null) {
      inserted.push(snapshotMessage("pinned-notice", notice.text, [{ name: "\u7F6E\u9876\u53D8\u66F4", text: notice.text }]));
      args.service.setNoticeCursor(sessionId, notice.lastSeq);
      details.pinnedNotice = true;
    }
  }
  if (!firstTurn) {
    const lazy = buildLazyBlock(userText, { service: args.service, config: args.config, workspaceId, sessionId });
    if (lazy !== null) {
      inserted.push(snapshotMessage("lazy", lazy.text, lazy.sections));
      args.service.markDelivered(sessionId, lazy.ids);
      details.lazyIds = lazy.ids;
    }
  }
  if (inserted.length === 0) return null;
  return insertBefore(decision.messages, lastUser, inserted, details);
}
function insertBefore(messages, anchor, inserted, details) {
  const rewritten = [...messages];
  const idx = rewritten.indexOf(anchor);
  rewritten.splice(idx, 0, ...inserted);
  return { messages: rewritten, details };
}
function dedupe2(items) {
  return [...new Set(items)];
}
var SYSTEM_GUIDE = `## \u770B\u677F\uFF08wugu-board\uFF09
\u770B\u677F\u662F\u4F1A\u8BDD\u4E4B\u95F4\u7684\u5171\u4EAB\u4FE1\u606F\u677F\uFF0C\u7528\u6765\u7559\u4E0B\u522B\u7684\u4F1A\u8BDD\uFF08\u6216\u4E4B\u540E\u7684\u81EA\u5DF1\uFF09\u4F1A\u9700\u8981\u7684\u8FDB\u5C55\u3001\u5F85\u529E\u3001\u95EE\u9898\u548C\u5DF2\u5B9A\u51B3\u8BAE\uFF1B\u5B83\u4E0D\u662F\u4EFB\u52A1\u8BA4\u9886/\u6D3E\u53D1\u5DE5\u5177\uFF08\u6CA1\u6709\u8D1F\u8D23\u4EBA\u3001\u62A2\u5360\u6216\u8BA4\u9886\uFF09\u3002
- \u5DE5\u5177\uFF1Awugu_boards \u5217\u51FA\u5F53\u524D\u5DE5\u4F5C\u533A\u53EF\u7528\u7684\u677F\uFF08\u4E3B\u770B\u677F\u9ED8\u8BA4\u662F\u8BFB\u53D6\u4E0E\u5199\u5165\u76EE\u6807\uFF1B\u8FD8\u53EF\u80FD\u5305\u62EC\u7528\u6237\u6307\u5B9A\u7ED9\u672C\u5DE5\u4F5C\u533A\u7684\u5171\u4EAB\u677F\uFF09\uFF1Bwugu_read \u8BFB\u5355\u6761\u8BE6\u60C5\u6216\u67D0\u677F\u6761\u76EE\u5217\u8868\uFF08\u5206\u9875/\u7B5B\u9009\uFF09\uFF1Bwugu_add \u65B0\u589E\u6761\u76EE\uFF1Bwugu_update \u4FEE\u6539\u6807\u9898/\u6B63\u6587/\u6807\u7B7E/\u72B6\u6001/\u7F6E\u9876\uFF1Bwugu_archive \u5F52\u6863\u6216\u6062\u590D\u6761\u76EE\u3002
- \u4F55\u65F6\u5199\uFF1A\u5728\u4F1A\u8BDD\u4E2D\u4EA7\u51FA\u503C\u5F97\u7559\u7ED9\u5176\u4ED6\u4F1A\u8BDD\u7684\u4FE1\u606F\u65F6\u5199\u5165\u2014\u2014\u5DE5\u4F5C\u8FDB\u5C55/\u4E0B\u4E00\u6B65\uFF08work\uFF1Atodo/doing/done\uFF09\u3001\u53D1\u73B0\u4F46\u5F53\u524D\u4E0D\u5904\u7406\u7684\u95EE\u9898\uFF08issue\uFF1Aopen/resolved\uFF09\u3001\u5B9A\u4E0B\u7684\u5F71\u54CD\u51B3\u7B56\uFF08decision\uFF1Adecided/superseded\uFF09\u3002\u7528\u6237\u660E\u786E\u8981\u6C42\u8BB0\u5230\u770B\u677F\u65F6\u5FC5\u987B\u5199\u3002\u4E0D\u8981\u8BB0\u6D41\u6C34\u8D26\uFF0C\u4E00\u6761\u4E00\u4E8B\uFF0C\u6807\u9898\u81EA\u660E\uFF0C\u6B63\u6587\u7ED9\u8DB3\u5173\u952E\u7EC6\u8282\uFF0Ctags \u5199\u51C6\u5173\u952E\u8BCD\uFF08\u51B3\u5B9A\u4EE5\u540E\u80FD\u5426\u88AB\u61D2\u6CE8\u5165\u547D\u4E2D\uFF09\u3002
- \u5148\u67E5\u91CD\u518D\u5199\uFF1A\u7528 wugu_boards / wugu_read \u770B\u770B\u662F\u5426\u5DF2\u6709\u76F8\u5173\u6761\u76EE\uFF0C\u4F18\u5148\u66F4\u65B0\u5DF2\u6709\u6761\u76EE\u800C\u4E0D\u662F\u91CD\u590D\u65B0\u5EFA\u3002\u91CD\u8981\u51B3\u8BAE\u53EF\u7F6E\u9876\uFF08pinned: true\uFF09\uFF0C\u4FBF\u4E8E\u7528\u6237\u5728\u53F3\u4FA7\u680F\u9876\u90E8\u770B\u5230\u4E0E\u5FEB\u901F\u5F15\u7528\uFF1B\u95EE\u9898\u89E3\u51B3\u6216\u7ED3\u8BBA\u88AB\u53D6\u4EE3\u65F6\u66F4\u65B0\u72B6\u6001\u6216\u5F52\u6863\u3002
- \u7528\u6237\u6D88\u606F\u91CC\u51FA\u73B0 [\u770B\u677F #KB-xxxx] \u6216 [\u770B\u677F @B-xxxx] \u65F6\uFF0C\u8868\u793A\u7528\u6237\u624B\u5DE5\u5F15\u7528\u4E86\u770B\u677F\uFF1A\u63D2\u4EF6\u5DF2\u628A\u88AB\u5F15\u7528\u6761\u76EE\u7684\u8BE6\u60C5\u6CE8\u5165\u8BE5\u8F6E\uFF08\u82E5\u53EA\u6709 id \u6CA1\u6709\u8BE6\u60C5\uFF0C\u53EF\u8C03\u7528 wugu_read\uFF09\u3002\u9700\u8981\u66F4\u65B0\u65F6\u7528 wugu_update\uFF0C\u5E26\u4E0A\u8BFB\u5230\u7684 version\uFF1B\u51B2\u7A81\uFF08conflict\uFF09\u65F6\u91CD\u65B0\u8BFB\u53D6\u6700\u65B0\u5185\u5BB9\u518D\u5408\u5E76\u3002
- \u53EA\u8BFB\u5199\u5F53\u524D\u5DE5\u4F5C\u533A\u7684\u53EF\u7528\u677F\uFF1B\u4E0D\u80FD\u521B\u5EFA\u5171\u4EAB\u677F\u3001\u6307\u5B9A\u5DE5\u4F5C\u533A\u6216\u8FDE\u63A5/\u65AD\u5F00\u5DE5\u4F5C\u533A\u770B\u677F\uFF08\u8FD9\u4E9B\u662F\u7528\u6237\u7BA1\u7406\u754C\u9762\u7684\u64CD\u4F5C\uFF09\u3002\u5176\u5B83\u5DE5\u4F5C\u533A\u672A\u5171\u4EAB\u7ED9\u4F60\u7684\u677F\u4E0D\u53EF\u89C1\u3002
- \u770B\u677F\u6761\u76EE\u9ED8\u8BA4\u4E0D\u8FDB\u5165\u4E0A\u4E0B\u6587\uFF1B\u53EA\u6709\u7528\u6237\u5F15\u7528\u3001\u5173\u952E\u8BCD\u547D\u4E2D\uFF08\u61D2\u6CE8\u5165\u6458\u8981\uFF09\u6216\u7F6E\u9876\u53D8\u66F4\u63D0\u793A\uFF08\u6781\u77ED\u4FE1\u53F7\uFF0C\u4E0D\u542B\u6B63\u6587\uFF09\u65F6\u624D\u4F1A\u51FA\u73B0\u3002
- \u7528\u6237\u53EF\u5728\u53F3\u4FA7\u680F\u770B\u677F\u9762\u677F\u4E2D\u6682\u65F6\u7981\u7528\u300C\u5F53\u524D\u5DE5\u4F5C\u533A\u300D\u6216\u300C\u5F53\u524D\u5BF9\u8BDD\u300D\u7684\u770B\u677F\uFF1A\u7981\u7528\u671F\u95F4\u4E0D\u6CE8\u5165\u770B\u677F\u4FE1\u606F\u3001\u4E0D\u89E3\u6790\u770B\u677F\u5F15\u7528\uFF1B\u5982\u9700\u7EE7\u7EED\u4F7F\u7528\uFF0C\u8BF7\u7528\u6237\u5728\u90A3\u91CC\u6062\u590D\u3002`;

// src/remote.ts
var WUGU_API_PATH = "/api/wugu.board";
function disabledStateFor(service, p) {
  const ws = resolveHint(service, p);
  const sid = typeof p?.sessionId === "string" && p.sessionId.length > 0 ? p.sessionId : null;
  const st = service.disabledState(ws, sid ?? "");
  return { workspaceHint: ws, sessionId: sid, ...st };
}
function resolveHint(service, p) {
  const hint = p?.workspaceHint ?? p?.workspaceId;
  if (typeof hint !== "string" || hint.length === 0) {
    throw new Error("\u7F3A\u5C11 workspaceHint\uFF08\u8BF7\u4ECE\u4F1A\u8BDD\u9875\u9762\u6253\u5F00\u770B\u677F\uFF09");
  }
  if (hint.startsWith("path:")) return service.resolveWorkspaceId({ cwd: hint.slice(5) });
  if (hint.startsWith("session:")) return service.resolveWorkspaceId({ sessionId: hint.slice(8) });
  return hint;
}
function buildHandlers(service) {
  return {
    // ---------------- 只读 ----------------
    /** 工作区可用板列表 + 共享板（管理视图给 manage=true 时返回全部共享板） */
    boards: (p) => {
      const ws = resolveHint(service, p);
      return {
        boards: service.allBoardsOf(ws, p?.includeArchived === true),
        sharedBoards: p?.manage === true ? service.listSharedBoards() : void 0
      };
    },
    /** 某板全部条目 */
    boardItems: (p) => {
      const ws = resolveHint(service, p);
      return service.listBoardItemsView(ws, p?.boardId ?? null, { includeArchived: p?.includeArchived === true });
    },
    /** 单条详情 */
    item: (p) => {
      const ws = resolveHint(service, p);
      return service.getItem(ws, p.id, { includeArchived: p?.includeArchived === true });
    },
    /** 增量事件（轮询） */
    events: (p) => {
      const ws = resolveHint(service, p);
      return service.eventsSince(ws, Number(p?.sinceSeq) || 0);
    },
    /** 管理视图：工作区列表（主看板/连接组/指定共享板） */
    workspaces: () => service.listWorkspacesInfo(),
    /** 管理视图：迁移日志 */
    migrations: () => service.listMigrations(),
    /** 当前事件序号（轮询初始化） */
    cursor: () => ({ seq: service.maxEventSeq() }),
    // ---------------- 暂时禁用（工作区级 / 会话级） ----------------
    /** 禁用状态快照 */
    disabledState: (p) => disabledStateFor(service, p),
    /** 暂时禁用 / 恢复当前工作区 */
    setWorkspaceDisabled: (p) => {
      const ws = resolveHint(service, p);
      const disabled = p?.disabled !== false;
      service.setWorkspaceDisabled(ws, disabled);
      return disabledStateFor(service, { workspaceHint: ws, sessionId: p?.sessionId ?? null });
    },
    /** 暂时禁用 / 恢复当前对话（会话级） */
    setSessionDisabled: (p) => {
      const ws = resolveHint(service, p);
      const sid = typeof p?.sessionId === "string" && p.sessionId.length > 0 ? p.sessionId : "";
      if (!sid) throw new Error("\u7F3A\u5C11 sessionId\uFF08\u8BF7\u4ECE\u4F1A\u8BDD\u9875\u9762\u6253\u5F00\u770B\u677F\uFF09");
      const disabled = p?.disabled !== false;
      service.setSessionDisabled(sid, disabled);
      if (disabled) {
        try {
          service.resetSessionRuntime(sid);
        } catch {
        }
      }
      return disabledStateFor(service, { workspaceHint: ws, sessionId: sid });
    },
    // ---------------- 条目写入（用户 UI 动作，createdBy='user'） ----------------
    addItem: (p) => {
      const ws = resolveHint(service, p);
      return service.addItem(ws, {
        boardRef: p.boardId ?? null,
        category: p.category,
        title: p.title,
        body: p.body,
        status: p.status,
        tags: p.tags,
        pinned: p.pinned,
        refs: p.refs
      }, { createdBy: "user", sessionId: p.sessionId ?? null });
    },
    updateItem: (p) => {
      const ws = resolveHint(service, p);
      return service.updateItem(ws, {
        id: p.id,
        title: p.title,
        body: p.body,
        tags: p.tags,
        status: p.status,
        category: p.category,
        pinned: p.pinned,
        refs: p.refs,
        version: p.version
      }, { actor: "user", sessionId: p.sessionId ?? null });
    },
    archiveItem: (p) => {
      const ws = resolveHint(service, p);
      return service.archiveItem(ws, p.id, p.restore === true, { actor: "user", sessionId: p.sessionId ?? null }, p.version);
    },
    // ---------------- 板结构管理（仅 UI） ----------------
    createSharedBoard: (p) => service.createSharedBoard(p.name),
    renameBoard: (p) => service.renameBoard(p.boardId, p.name),
    archiveBoard: (p) => service.archiveBoard(p.boardId, p.restore === true),
    assignShared: (p) => service.attachShared(p.boardId, p.workspaceId),
    unassignShared: (p) => service.detachShared(p.boardId, p.workspaceId),
    connectWorkspaces: (p) => service.connectWorkspaces(p.workspaceIds.map(String), { targetName: p.targetName }),
    disconnectWorkspace: (p) => service.disconnectWorkspace(p.workspaceId, { moveOut: p.moveOut !== false })
  };
}
async function handleWuguApi(service, handlers, request) {
  try {
    if (request.method !== "POST") {
      return Response.json({ ok: false, error: { code: "bad-request", message: "method not allowed" } }, { status: 405 });
    }
    let body;
    try {
      body = await request.json();
    } catch {
      return Response.json({ ok: false, error: { code: "bad-request", message: "\u65E0\u6548\u7684 JSON \u8BF7\u6C42\u4F53" } }, { status: 400 });
    }
    if (!body || typeof body.action !== "string") {
      return Response.json({ ok: false, error: { code: "bad-request", message: "\u7F3A\u5C11 action" } }, { status: 400 });
    }
    const handler = handlers[body.action];
    if (handler === void 0) {
      return Response.json({ ok: false, error: { code: "bad-request", message: `\u672A\u77E5 action\uFF1A${body.action}` } }, { status: 404 });
    }
    const payload = body.payload ?? {};
    const value = await handler(payload);
    return Response.json({ ok: true, value }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    const error = toErrorInfo(e);
    const status = error.code === "conflict" || error.code === "busy" ? 200 : error.code === "internal" ? 500 : 400;
    return Response.json({ ok: false, error }, { status: error.code === "internal" ? 500 : 200, headers: { "cache-control": "no-store" } });
  }
}

// src/index.ts
var name = "dsh-wugu-board";
var inject = ["tools"];
function defaultGlobalDbPath() {
  const home = process.env.DSH_HOME || join4(homedir(), ".dsh");
  return join4(home, "storages", "wugu-board", "global.sqlite");
}
var Config = z.object({
  globalDbPath: z.string().description("\u5168\u5C40\u5E93\u8DEF\u5F84\uFF08\u9ED8\u8BA4 $DSH_HOME/storages/wugu-board/global.sqlite\uFF09"),
  projectDirName: z.string().default(".dsh-wugu-board").description("\u9879\u76EE\u5DE5\u4F5C\u533A\u5185\u7684\u770B\u677F\u76EE\u5F55\u540D"),
  lazyInject: z.object({
    enabled: z.boolean().default(true),
    topK: z.number().default(2),
    maxChars: z.number().default(200),
    pinnedBoost: z.number().default(1.5),
    includeTerminal: z.boolean().default(false),
    maxEntries: z.number().default(-1)
  }).default({}),
  pinnedNotices: z.object({
    enabled: z.boolean().default(true),
    includeTitle: z.boolean().default(false),
    maxItemsListed: z.number().default(5),
    replayAfterCompaction: z.boolean().default(false)
  }).default({}),
  quote: z.object({
    maxCharsPerItem: z.number().default(4e3),
    maxBytes: z.number().default(8192)
  }).default({}),
  refresh: z.object({
    pollSeconds: z.number().default(10)
  }).default({}),
  boards: z.object({
    maxPinned: z.number().default(0)
  }).default({})
});
function resolveConfig(raw = {}) {
  return {
    globalDbPath: raw.globalDbPath || defaultGlobalDbPath(),
    projectDirName: raw.projectDirName || ".dsh-wugu-board",
    lazyInject: {
      enabled: raw.lazyInject?.enabled !== false,
      topK: numOr(raw.lazyInject?.topK, 2),
      maxChars: numOr(raw.lazyInject?.maxChars, 200),
      pinnedBoost: numOr(raw.lazyInject?.pinnedBoost, 1.5),
      includeTerminal: raw.lazyInject?.includeTerminal === true,
      maxEntries: numOr(raw.lazyInject?.maxEntries, -1)
    },
    pinnedNotices: {
      enabled: raw.pinnedNotices?.enabled !== false,
      includeTitle: raw.pinnedNotices?.includeTitle === true,
      maxItemsListed: numOr(raw.pinnedNotices?.maxItemsListed, 5),
      replayAfterCompaction: raw.pinnedNotices?.replayAfterCompaction === true
    },
    quote: {
      maxCharsPerItem: numOr(raw.quote?.maxCharsPerItem, 4e3),
      maxBytes: numOr(raw.quote?.maxBytes, 8192)
    },
    refresh: { pollSeconds: numOr(raw.refresh?.pollSeconds, 10) },
    boards: { maxPinned: numOr(raw.boards?.maxPinned, 0) }
  };
}
function numOr(v, d) {
  return typeof v === "number" && Number.isFinite(v) ? v : d;
}
function apply(ctx, rawConfig = {}) {
  const config = resolveConfig(rawConfig);
  const router = new DatabaseRouter(config.globalDbPath, join4(config.globalDbPath, "..", "projects"));
  const bridge = {
    listWorkspaces: () => {
      const reg = ctx.get?.("workspaceRegistry");
      if (!reg || typeof reg.list !== "function") return [];
      try {
        return reg.list().map((w) => ({
          workspaceId: w.id ?? w.workspaceId ?? `path:${w.path}`,
          path: w.path,
          title: w.title ?? w.path,
          sessionIds: w.sessionIds ? [...w.sessionIds] : void 0
        }));
      } catch {
        return [];
      }
    },
    onChanged: () => {
    }
  };
  const service = new WuguBoardService(router, config, bridge);
  try {
    service.resumeMigrations();
  } catch (e) {
    ctx.logger?.warn?.("wugu-board: resumeMigrations failed: " + msg(e));
  }
  const disposeTools = registerWuguTools(service, (t) => ctx.tools.register(t), (sessionId, cwd) => service.resolveWorkspaceId({ sessionId, cwd }));
  ctx.effect(() => () => {
    for (const d of disposeTools) {
      try {
        d();
      } catch {
      }
    }
  }, "wugu-board: tools");
  let guideTimer = null;
  let guideDispose = null;
  const registerGuide = (attempt) => {
    const svc = ctx.get?.("systemPrompt") ?? ctx.systemPrompt;
    if (!svc || typeof svc.section !== "function") {
      if (attempt < 20) guideTimer = setTimeout(() => registerGuide(attempt + 1), 1e3);
      return;
    }
    try {
      const d = svc.section({ name: "wugu-board:guide", order: 131, text: SYSTEM_GUIDE });
      if (typeof d === "function") guideDispose = d;
    } catch (e) {
      ctx.logger?.warn?.("wugu-board: guide section \u6CE8\u518C\u5931\u8D25: " + msg(e));
    }
  };
  registerGuide(0);
  ctx.effect(() => () => {
    if (guideTimer) clearTimeout(guideTimer);
    if (guideDispose) {
      try {
        guideDispose();
      } catch {
      }
    }
  }, "wugu-board: guide");
  const firstUserHandled = /* @__PURE__ */ new Set();
  const sessionEventsOf = (session) => {
    if (typeof session?.ownEvents === "function") {
      const evs = session.ownEvents();
      return Array.isArray(evs) ? evs : [];
    }
    return Array.isArray(session?.events) ? session.events : [];
  };
  ctx.on("agent/pre-step", async (payload, next) => {
    const decision = await next();
    try {
      if (decision?.kind !== "enter" || !Array.isArray(decision.messages) || !decision.messages.some((m) => m.source?.kind === "user")) return decision;
      const sid = payload.agent?.session?.header?.id ?? payload.agent?.session?.id ?? "";
      let firstUserTurn = false;
      if (!firstUserHandled.has(sid)) {
        firstUserHandled.add(sid);
        let priorUser = 0;
        for (const e of sessionEventsOf(payload.agent?.session)) {
          const evt = e;
          if (evt?.type === "user/message" && evt.data?.source?.kind === "user") priorUser++;
        }
        firstUserTurn = priorUser === 0;
      }
      const cwdForDisable = payload.agent?.session?.header?.cwd ?? null;
      const disabledWorkspace = service.resolveWorkspaceId({ sessionId: sid, cwd: cwdForDisable });
      if (service.isDisabledFor(disabledWorkspace, sid).disabled) return decision;
      const outcome = injectIntoTurn(
        {
          agent: payload.agent,
          decision,
          signal: payload.signal ?? { aborted: false },
          service,
          config,
          workspaceOfSession: (sessionId, cwd) => service.resolveWorkspaceId({ sessionId, cwd }),
          isFirstUserTurn: () => firstUserTurn
        },
        { hasSeenFirstUser: () => !firstUserTurn }
      );
      if (outcome === null) return decision;
      return { ...decision, messages: outcome.messages };
    } catch (e) {
      ctx.logger?.warn?.("wugu-board: pre-step \u6CE8\u5165\u5931\u8D25\uFF08fail-open\uFF09: " + msg(e));
      return decision;
    }
  });
  ctx.on("session/event", (session, event) => {
    const t = event?.type;
    if (t !== "compaction/summary" && t !== "compaction/start") return;
    const sid = session?.id ?? session?.header?.id;
    if (typeof sid === "string" && sid.length > 0) {
      try {
        service.clearDelivered(sid);
      } catch {
      }
    }
  });
  const handlers = buildHandlers(service);
  const registerRoute = (scope) => {
    const conn = scope.get?.("connection") ?? scope.connection;
    const fetcher = conn?.fetch;
    if (!fetcher || typeof fetcher.register !== "function") return;
    scope.effect(() => fetcher.register({
      path: WUGU_API_PATH,
      methods: ["POST"],
      requestBody: "buffered",
      fetch: (request) => handleWuguApi(service, handlers, request)
    }), "wugu-board: api route");
  };
  if (typeof ctx.inject === "function") {
    ;
    ctx.inject(["connection"], (scope) => registerRoute(scope));
  } else {
    registerRoute(ctx);
  }
  const timer = setInterval(() => {
    try {
      relayAll(router);
    } catch {
    }
  }, Math.max(2, config.refresh.pollSeconds) * 1e3);
  ctx.effect(() => () => {
    clearInterval(timer);
    try {
      router.close();
    } catch {
    }
  }, "wugu-board: lifecycle");
}
function msg(e) {
  return e instanceof Error ? e.message : String(e);
}
var index_default = { name, inject, Config, apply };
export {
  Config,
  DatabaseRouter,
  PLUGIN_KIND,
  SYSTEM_GUIDE,
  WUGU_API_PATH,
  WuguBoardService,
  apply,
  buildHandlers,
  buildLazyBlock,
  buildPinnedNotice,
  collectQuoteBlock,
  index_default as default,
  defaultGlobalDbPath,
  extractText,
  handleWuguApi,
  inject,
  injectIntoTurn,
  name,
  registerWuguTools,
  resolveConfig
};
//# sourceMappingURL=index.js.map
