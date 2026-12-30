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
var SCHEMA_VERSION = 2;
var ITEMS_DDL = `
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
`;
var HISTORY_DDL = `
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
var HISTORY_RELAY_DDL = `
CREATE TABLE IF NOT EXISTS history_relay_keys (key TEXT PRIMARY KEY, forwarded_at INTEGER NOT NULL);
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
      db.exec(HISTORY_DDL);
      db.exec(OUTBOX_DDL);
      db.exec(GLOBAL_DDL);
      db.exec(HISTORY_RELAY_DDL);
    } else {
      db.exec(ITEMS_DDL);
      db.exec(HISTORY_DDL);
      db.exec(OUTBOX_DDL);
    }
    const row = db.prepare(`SELECT value FROM meta WHERE key = 'schema_version'`).get();
    if (row === void 0) {
      db.prepare(`INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', ?)`).run(String(SCHEMA_VERSION));
    } else if (row.value !== String(SCHEMA_VERSION)) {
      throw new Error(`wugu-board: \u6570\u636E\u5E93 schema_version=${row.value} \u4E0E\u5F53\u524D\u9700\u8981\u7684 ${SCHEMA_VERSION} \u4E0D\u5339\u914D\uFF08v0.5 \u4E0D\u8FC1\u79FB\u65E7\u7248 v1 \u6570\u636E\uFF0C\u8BF7\u6362\u7528\u65B0\u5E93\u8DEF\u5F84\u6216\u6E05\u7406\u65E7\u5E93\uFF09`);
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
var TASK_STATUSES = ["todo", "doing", "done"];
function isValidStatus(kind, status) {
  return kind === "task" && typeof status === "string" && TASK_STATUSES.includes(status);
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
    const insHistory = globalDb.prepare(
      `INSERT INTO history_log (board_id, item_id, root_id, op, field, old_value, new_value, by, workspace, session, note, at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
    );
    const markRelay = globalDb.prepare(`INSERT OR IGNORE INTO history_relay_keys (key, forwarded_at) VALUES (?, ?)`);
    const seenRelay = globalDb.prepare(`SELECT 1 AS x FROM history_relay_keys WHERE key = ?`);
    for (const r of rows) {
      insertEvent.run(r.event_key, r.kind, r.item_id, r.board_id, r.actor, r.workspace, r.session, r.data, r.at);
      if (r.kind === "history") {
        try {
          const data = JSON.parse(r.data);
          const key = data.relayKey;
          const row = data.row;
          if (!key || !row || seenRelay.get(key) !== void 0) continue;
          insHistory.run(
            String(row.board_id),
            String(row.item_id),
            row.root_id == null ? null : String(row.root_id),
            String(row.op),
            row.field == null ? null : String(row.field),
            row.old_value == null ? null : String(row.old_value),
            row.new_value == null ? null : String(row.new_value),
            String(row.by),
            row.workspace == null ? null : String(row.workspace),
            row.session == null ? null : String(row.session),
            row.note == null ? null : String(row.note),
            Number(row.at)
          );
          markRelay.run(key, Date.now());
        } catch {
        }
      }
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

// src/nodes.ts
var MAX_TITLE = 200;
var MAX_BODY = 1e5;
var MAX_TAGS = 32;
var MAX_TAG_LEN = 40;
var HISTORY_VALUE_MAX = 4e3;
var WuguBoardCore = class {
  constructor(router, cfgRef, host) {
    this.router = router;
    this.cfgRef = cfgRef;
    this.host = host;
    this.globalDb = router.globalDb;
    this.cfg = cfgRef;
  }
  globalDb;
  cfg;
  /** 当前同步调用链里的操作者（工具/HTTP handler 在执行期间临时设置，finally 还原）。支持嵌套。 */
  actorStack = [];
  // ════════════════════════════════ 操作者（当前调用者） ════════════════════════════════
  /** 在给定操作者下执行同步函数（工具/HTTP handler 用）；finally 还原。 */
  withActor(actor, fn) {
    this.actorStack.push({ actor: actor.actor, sessionId: actor.sessionId ?? null });
    try {
      return fn();
    } finally {
      this.actorStack.pop();
    }
  }
  currentActor() {
    return this.actorStack[this.actorStack.length - 1] ?? { actor: "user", sessionId: null };
  }
  // ════════════════════════════════ 基础：DB 路由与行读取 ════════════════════════════════
  newSqlContext(workspaceId, boardId) {
    const board = this.globalDb.prepare(`SELECT * FROM boards WHERE id = ?`).get(boardId);
    if (!board) return null;
    if (board.location === "global") return { db: this.globalDb, kind: "global" };
    if (board.project_path) {
      const db = this.itemDbFor(board);
      if (db) return { db, kind: "project" };
    }
    const rows = this.globalDb.prepare(`SELECT * FROM boards WHERE location = 'project' AND (workspace_id = ? OR id IN (SELECT board_id FROM workspace_boards WHERE workspace_id = ?))`).all(workspaceId, workspaceId);
    for (const b of rows) {
      const db = this.itemDbFor(b);
      if (db && db.prepare(`SELECT 1 AS x FROM items WHERE board_id = ? LIMIT 1`).get(boardId)) return { db, kind: "project" };
    }
    return null;
  }
  /** 读某节点的原始行（按 id 在给定库/全局查）。 */
  readNodeRow(db, id) {
    return db.prepare(`SELECT * FROM items WHERE id = ?`).get(id);
  }
  /** 按 id 在当前工作区可见的库里找节点（返回行 + 库 + 板）；找不到/不可见抛错。 */
  locateNode(workspaceId, id, opts = {}) {
    if (typeof id !== "string" || !/^KB-[0-9a-z]{6}$/i.test(id)) throw new WuguError("not-found", `\u8282\u70B9 ${String(id)} \u4E0D\u5B58\u5728`);
    const gRow = this.readNodeRow(this.globalDb, id);
    if (gRow) {
      const board = this.globalDb.prepare(`SELECT * FROM boards WHERE id = ?`).get(gRow.board_id);
      this.assertItemVisible(workspaceId, gRow, board);
      return { row: gRow, db: this.globalDb, board };
    }
    const projectBoards = this.globalDb.prepare(`SELECT * FROM boards WHERE location = 'project' AND (workspace_id = ? OR id IN (SELECT board_id FROM workspace_boards WHERE workspace_id = ?))`).all(workspaceId, workspaceId);
    const visibleBoards = new Set(this.allBoardsOf(workspaceId, true).map((x) => x.id));
    for (const b of projectBoards) {
      const pdb = this.itemDbFor(b);
      if (pdb === null) continue;
      const pRow = this.readNodeRow(pdb, id);
      if (pRow) {
        const board = this.globalDb.prepare(`SELECT * FROM boards WHERE id = ?`).get(pRow.board_id) ?? b;
        if (!visibleBoards.has(board.id)) {
          throw new WuguError("not-visible", `\u8282\u70B9 ${id} \u4E0D\u53EF\u89C1\uFF08\u4E0D\u5C5E\u4E8E\u5F53\u524D\u5DE5\u4F5C\u533A\u7684\u53EF\u7528\u677F\uFF09`);
        }
        return { row: pRow, db: pdb, board };
      }
    }
    const primary = this.primaryOf(workspaceId);
    const db = this.itemDbFor(primary);
    if (db !== null) {
      const pRow = this.readNodeRow(db, id);
      if (pRow) return { row: pRow, db, board: this.globalDb.prepare(`SELECT * FROM boards WHERE id = ?`).get(pRow.board_id) ?? primary };
    }
    throw new WuguError("not-found", `\u8282\u70B9 ${id} \u4E0D\u5B58\u5728\uFF0C\u6216\u4E0D\u5C5E\u4E8E\u5F53\u524D\u5DE5\u4F5C\u533A\u7684\u53EF\u7528\u677F`);
  }
  /** 某板同库全部节点（board_id 匹配）。 */
  allNodesOfBoard(db, boardId) {
    return db.prepare(`SELECT * FROM items WHERE board_id = ? ORDER BY sort_order DESC, created_at ASC, id ASC`).all(boardId);
  }
  ancestorsOf(row, byId) {
    const out = [];
    let cur = row;
    let guard = 0;
    while (cur && guard++ < 1e4) {
      const p = cur.parent_id ? byId.get(cur.parent_id) : void 0;
      if (!p) break;
      out.unshift(p);
      cur = p;
    }
    return out;
  }
  /** 节点自身是否可见：自身及所有祖先均未归档。 */
  isRowVisible(row, byId) {
    if (row.archived_at !== null) return false;
    return this.ancestorsOf(row, byId).every((a) => a.archived_at === null);
  }
  /** 直接子节点（可见者；可见父的子节点只要自身未归档就可见）。 */
  childrenOf(parentId, byId) {
    const out = [];
    for (const r of byId.values()) if (r.parent_id === parentId) out.push(r);
    out.sort((x, y) => {
      const px = x.pinned_at, py = y.pinned_at;
      if (px !== null && py !== null) return px - py || y.sort_order - x.sort_order || x.created_at - y.created_at || x.id.localeCompare(y.id);
      if (px !== null) return -1;
      if (py !== null) return 1;
      return y.sort_order - x.sort_order || x.created_at - y.created_at || x.id.localeCompare(y.id);
    });
    return out;
  }
  /** 状态判定是否为任务终态（done 也算「完成」，但子树进度里都计入 done）。 */
  statusIsTerminal(status) {
    return status === "done" || status === "resolved" || status === "superseded";
  }
  /** 计算一个节点（未归档子树）的进度：自身（若 task 且未归档）+ 未归档后代。 */
  computeProgress(root, byId) {
    let total = 0, done = 0, doing = 0;
    const visit = (row) => {
      if (row.archived_at !== null) return;
      if (row.kind === "task") {
        total++;
        if (row.status === "done") done++;
        else {
          if (row.status === "doing") doing++;
        }
      }
      for (const c of this.childrenOf(row.id, byId)) visit(c);
    };
    visit(root);
    return { total, done, pending: total - done, doing };
  }
  /** 可见子树中直接/间接未归档后代的 id 列表（不含自身），深优先。 */
  descendantsOf(root, byId, visibleOnly = true) {
    const out = [];
    const visit = (row) => {
      for (const c of this.childrenOf(row.id, byId)) {
        if (visibleOnly && c.archived_at !== null) continue;
        out.push(c);
        visit(c);
      }
    };
    visit(root);
    return out;
  }
  /** 子树里的全部节点（含自身；不受归档影响），用于物理删除/快照。 */
  fullSubtree(root, byId) {
    const out = [root];
    const visit = (row) => {
      for (const c of this.childrenOf(row.id, byId)) {
        out.push(c);
        visit(c);
      }
    };
    visit(root);
    return out;
  }
  /** 路径（根 → 本节点），每项 {id,title,kind,status}。 */
  pathOf(row, byId) {
    const chain = [...this.ancestorsOf(row, byId), row];
    return chain.map((n) => ({ id: n.id, title: n.title, kind: n.kind, status: n.status }));
  }
  /** 可见子树计数：直接子条目数 + 全部后代数（不含自身；跳过已归档节点及其子树）。 */
  computeTreeCounts(root, byId) {
    let children = 0;
    let descendants = 0;
    const visit = (row) => {
      for (const c of this.childrenOf(row.id, byId)) {
        if (c.archived_at !== null) continue;
        descendants++;
        visit(c);
      }
    };
    for (const c of this.childrenOf(root.id, byId)) {
      if (c.archived_at !== null) continue;
      children++;
    }
    visit(root);
    return { direct: children, total: descendants };
  }
  /** 行 → 对外视图（path/progress 由调用方传入，或现场计算）。 */
  rowToItem(row, byId, board) {
    const map = byId ?? /* @__PURE__ */ new Map([[row.id, row]]);
    const progress = this.computeProgress(row, map);
    const tree = this.computeTreeCounts(row, map);
    return {
      id: row.id,
      boardId: row.board_id,
      ...board ? { boardName: board.name, boardKind: board.kind } : {},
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
        visibility: row.fv_visibility
      },
      progress,
      tree
    };
  }
  /** 在某个板的完整节点视图里按 id 找并转视图（含 boardName/boardKind）。 */
  itemViewOf(workspaceId, row, db, board) {
    const byId = /* @__PURE__ */ new Map();
    for (const r of this.allNodesOfBoard(db, row.board_id)) byId.set(r.id, r);
    byId.set(row.id, row);
    return this.rowToItem(row, byId, board);
  }
  // ════════════════════════════════ 写辅助：事件 / 历史 ════════════════════════════════
  /** 写一条事件到指定库的 outbox（项目库会经 relay 转发到全局 events）。 */
  emitEvent(db, kind, itemId, boardId, actor, workspace, data, now) {
    insertOutbox(db, {
      eventKey: newEventKey(),
      kind,
      itemId,
      boardId,
      actor: actor.actor,
      workspace,
      session: actor.sessionId ?? null,
      data,
      at: now
    });
  }
  cleanHistoryValue(v) {
    if (v === void 0 || v === null) return null;
    let text;
    if (typeof v === "string") text = v;
    else {
      try {
        text = JSON.stringify(v);
      } catch {
        text = String(v);
      }
    }
    if (text.length > HISTORY_VALUE_MAX) return text.slice(0, HISTORY_VALUE_MAX) + "\u2026\uFF08\u5DF2\u622A\u65AD\uFF09";
    return text;
  }
  /**
   * 写一条操作历史（与节点变更同事务）。
   *  - 全局库节点：直接 INSERT 全局 history_log；
   *  - 项目库节点：INSERT 项目 history_log，并经 outbox `history` 事件转发到全局（带 relayKey 幂等）。
   */
  writeHistory(db, entry) {
    const oldJson = this.cleanHistoryValue(entry.oldValue);
    const newJson = this.cleanHistoryValue(entry.newValue);
    db.prepare(
      `INSERT INTO history_log (board_id, item_id, root_id, op, field, old_value, new_value, by, workspace, session, note, at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
    ).run(
      entry.boardId,
      entry.itemId,
      entry.rootId,
      entry.op,
      entry.field ?? null,
      oldJson,
      newJson,
      entry.actor.actor,
      entry.workspace,
      entry.actor.sessionId ?? null,
      entry.note ?? null,
      entry.at
    );
    if (db === this.globalDb) return;
    const relayKey = newEventKey();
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
      at: entry.at
    };
    insertOutbox(db, {
      eventKey: newEventKey(),
      kind: "history",
      itemId: entry.itemId,
      boardId: entry.boardId,
      actor: entry.actor.actor,
      workspace: entry.workspace,
      session: entry.actor.sessionId ?? null,
      data: { relayKey, row },
      at: entry.at
    });
  }
  // ════════════════════════════════ 新建节点 ════════════════════════════════
  addNode(workspaceId, input, actor) {
    const act = actor ?? this.currentActor();
    const kind = input.kind === "info" ? "info" : "task";
    const title = normalizeTitle(input.title);
    const body = normalizeBody(input.body ?? "");
    const tags = normalizeTags(input.tags ?? []);
    let status = null;
    if (kind === "task") {
      status = input.status ?? "todo";
      if (!isValidStatus("task", status)) throw new WuguError("bad-request", `\u4EFB\u52A1\u72B6\u6001 ${String(input.status)} \u4E0D\u5408\u6CD5\uFF08\u53EF\u9009\uFF1Atodo/doing/done\uFF09`);
    } else if (input.status !== void 0 && input.status !== null) {
      throw new WuguError("bad-request", '\u4FE1\u606F\u6761\u76EE\uFF08info\uFF09\u6CA1\u6709\u4EFB\u52A1\u72B6\u6001\uFF1B\u8BF7\u6539\u4F20 kind="task" \u6216\u7701\u7565 status');
    }
    const board = this.resolveTargetBoard(workspaceId, input.boardRef);
    this.assertNotMigrating(board.id);
    const db = this.itemDbForWrite(board, true);
    if (db === null) throw new WuguError("not-found", "\u76EE\u6807\u770B\u677F\u7684\u6570\u636E\u5B58\u50A8\u4E0D\u53EF\u7528\uFF08\u9879\u76EE\u5E93\u76EE\u5F55\u7F3A\u5931\uFF09");
    const id = this.allocateItemId(db);
    const now = Date.now();
    const pinned = input.pinned === true;
    return this.withBusy(() => {
      let parentId = null;
      let rootId = id;
      let sortOrder = 0;
      let pinnedAt = pinned ? now : null;
      const row = {
        id,
        board_id: board.id,
        parent_id: null,
        root_id: id,
        kind,
        title,
        body,
        tags: JSON.stringify(tags),
        status,
        pinned_at: pinnedAt,
        sort_order: 0,
        created_workspace: workspaceId,
        created_session: act.sessionId ?? null,
        created_by: act.actor,
        updated_workspace: workspaceId,
        updated_session: act.sessionId ?? null,
        refs: JSON.stringify(input.refs ?? {}),
        archived_at: null,
        archived_by: null,
        created_at: now,
        updated_at: now,
        version: 1,
        fv_content: 1,
        fv_meta: 1,
        fv_status: 1,
        fv_pinned: 1,
        fv_place: 1,
        fv_visibility: 1
      };
      tx(db, () => {
        if (input.parentId !== void 0 && input.parentId !== null && String(input.parentId).length > 0) {
          const pid = String(input.parentId);
          const prow = this.readNodeRow(db, pid);
          if (!prow || prow.board_id !== board.id) {
            throw new WuguError("not-found", `\u7236\u8282\u70B9 ${pid} \u4E0D\u5B58\u5728\u6216\u4E0D\u5728\u672C\u677F\uFF08\u5B50\u6761\u76EE\u53EA\u80FD\u6302\u5230\u540C\u677F\u8282\u70B9\u4E0B\uFF09`);
          }
          const byId = /* @__PURE__ */ new Map();
          for (const r of this.allNodesOfBoard(db, board.id)) byId.set(r.id, r);
          if (!this.isRowVisible(prow, byId)) throw new WuguError("archived", `\u7236\u8282\u70B9 ${pid} \u5DF2\u5F52\u6863\uFF08\u6216\u5176\u7956\u5148\u5DF2\u5F52\u6863\uFF09\uFF0C\u8BF7\u5148\u6062\u590D\u7236\u8282\u70B9\u518D\u52A0\u5B50\u6761\u76EE`);
          parentId = pid;
          rootId = prow.root_id;
          const sib = this.childrenOf(pid, byId);
          sortOrder = sib.length === 0 ? 0 : Math.min(...sib.map((s) => s.sort_order)) - 1;
          const firstPinned = sib.find((s) => s.pinned_at !== null);
          if (pinnedAt !== null && firstPinned) {
            pinnedAt = firstPinned.pinned_at !== null ? Math.max(firstPinned.pinned_at - 1, 1) : pinnedAt;
            if (pinnedAt <= 0) pinnedAt = 1;
          }
          row.parent_id = parentId;
          row.root_id = rootId;
          row.sort_order = sortOrder;
          row.pinned_at = pinnedAt;
        }
        db.prepare(
          `INSERT INTO items (id, board_id, parent_id, root_id, kind, title, body, tags, status, pinned_at, sort_order,
             created_workspace, created_session, created_by, updated_workspace, updated_session, refs, archived_at, archived_by,
             created_at, updated_at, version, fv_content, fv_meta, fv_status, fv_pinned, fv_place, fv_visibility)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
        ).run(
          row.id,
          row.board_id,
          row.parent_id,
          row.root_id,
          row.kind,
          row.title,
          row.body,
          row.tags,
          row.status,
          row.pinned_at,
          row.sort_order,
          row.created_workspace,
          row.created_session,
          row.created_by,
          row.updated_workspace,
          row.updated_session,
          row.refs,
          row.archived_at,
          row.archived_by,
          row.created_at,
          row.updated_at,
          row.version,
          row.fv_content,
          row.fv_meta,
          row.fv_status,
          row.fv_pinned,
          row.fv_place,
          row.fv_visibility
        );
        this.emitEvent(db, "item_created", id, board.id, act, workspaceId, { kind, status, pinned: pinnedAt !== null, title, parentId, rootId }, now);
        this.writeHistory(db, { boardId: board.id, itemId: id, rootId, op: "create", field: null, oldValue: null, newValue: { kind, title, status, parentId }, actor: act, workspace: workspaceId, at: now });
        if (pinnedAt !== null) {
          this.emitEvent(db, "item_pinned", id, board.id, act, workspaceId, { title, kind, status, pinned: true }, now);
          this.writeHistory(db, { boardId: board.id, itemId: id, rootId, op: "pin", field: "pinned_at", oldValue: false, newValue: true, actor: act, workspace: workspaceId, at: now });
        }
      });
      this.afterWrite(board.id, pinned ? "item_pinned" : "item_created");
      const saved = this.readNodeRow(db, id);
      const hasPinnedAncestor = saved.parent_id !== null && this.ancestorsOf(saved, /* @__PURE__ */ new Map([[saved.id, saved]])).some((a) => a.pinned_at !== null);
      if (hasPinnedAncestor) {
        this.emitEvent(db, "pinned_descendant_changed", saved.id, board.id, act, workspaceId, { rootId: saved.root_id, parentId: saved.parent_id, change: "created" }, now);
        this.afterWrite(board.id, "pinned_descendant_changed");
      }
      return this.itemViewOf(workspaceId, saved, db, board);
    });
  }
  allocateItemId(targetDb) {
    for (let i = 0; i < 50; i++) {
      const candidate = newItemId();
      if (this.globalDb.prepare(`SELECT 1 AS x FROM items WHERE id = ?`).get(candidate)) continue;
      let exists = false;
      try {
        exists = targetDb !== this.globalDb && targetDb.prepare(`SELECT 1 AS x FROM items WHERE id = ?`).get(candidate) !== void 0;
      } catch {
      }
      if (exists) continue;
      const p = this.router.projectFiles().some((file) => {
        try {
          return this.router.projectDb(file, false)?.prepare(`SELECT 1 AS x FROM items WHERE id = ?`).get(candidate) !== void 0;
        } catch {
          return false;
        }
      });
      if (!p) return candidate;
    }
    throw new WuguError("internal", "\u65E0\u6CD5\u5206\u914D\u552F\u4E00\u8282\u70B9 id");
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
  /** 执行写事务并把 SQLite 忙错误转成 WuguError('busy')。 */
  withBusy(fn) {
    try {
      return fn();
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      if (/SQLITE_BUSY|database is locked|SQLITE_LOCKED/i.test(m)) {
        throw new WuguError("busy", "\u770B\u677F\u6570\u636E\u5E93\u6B63\u5FD9\uFF08\u5E76\u53D1\u5199\u5165\uFF09\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5");
      }
      throw e;
    }
  }
  // ════════════════════════════════ 读取 ════════════════════════════════
  /** 单节点详情（含路径/进度/字段版本）。已归档节点默认报 archived 错误（includeArchived 可读）。 */
  getNode(workspaceId, id, opts = {}) {
    const { row, db, board } = this.locateNode(workspaceId, id);
    const byId = /* @__PURE__ */ new Map();
    for (const r of this.allNodesOfBoard(db, row.board_id)) byId.set(r.id, r);
    byId.set(row.id, row);
    const visible = this.isRowVisible(row, byId);
    if (!visible && !opts.includeArchived) {
      const why = row.archived_at !== null ? "\u5DF2\u5F52\u6863" : "\u88AB\u5DF2\u5F52\u6863\u7684\u7956\u5148\u6298\u53E0";
      throw new WuguError("archived", `\u8282\u70B9 ${id} ${why}\uFF08\u9700\u5148\u6062\u590D\uFF1B\u6216\u4F20 includeArchived \u8BFB\u53D6\uFF09`);
    }
    return this.rowToItem(row, byId, board);
  }
  /**
   * 节点列表。语义（v0.5）：
   *  - 默认返回「可见节点」（自身及祖先均未归档），顶层为全部主题（含其子树行）；
   *  - includeArchived=true：同时返回自身被直接归档的节点（折叠节点在树视图里按可见性隐藏）；
   *  - parentId 指定：只返回该父的直接子节点（same board，且该父可见/或 includeArchived）；
   *  - rootId 指定：只返回该主题（must be visible）的整棵可见子树；
   *  - 旧参数 category/tag/query/pinned/status 仍支持。
   */
  listNodes(workspaceId, filter = {}) {
    const board = this.resolveTargetBoard(workspaceId, filter.boardRef ?? filter.board ?? null);
    const db = this.itemDbFor(board);
    if (db === null) return [];
    const rows = this.allNodesOfBoard(db, board.id);
    const byId = /* @__PURE__ */ new Map();
    for (const r of rows) byId.set(r.id, r);
    const q = filter.query?.trim().toLowerCase() ?? "";
    const includeArchived = filter.includeArchived === true;
    const includeTerminal = filter.includeTerminal !== void 0 ? filter.includeTerminal : filter.status !== void 0 || filter.query !== void 0 || filter.pinned === true;
    const pinnedOnly = filter.pinned === true;
    const pinnedNot = filter.pinned === false;
    let candidates;
    if (filter.parentId !== void 0) {
      const pid = filter.parentId;
      const prow = byId.get(pid);
      if (!prow) throw new WuguError("not-found", `\u8282\u70B9 ${pid} \u4E0D\u5B58\u5728\u6216\u4E0D\u5728\u672C\u677F`);
      if (!includeArchived && !this.isRowVisible(prow, byId)) {
        const hasVisible = this.childrenOf(pid, byId).some((c) => this.isRowVisible(c, byId));
        if (!hasVisible) throw new WuguError("archived", `\u8282\u70B9 ${pid} \u5DF2\u5F52\u6863\u6216\u88AB\u6298\u53E0`);
      }
      candidates = this.childrenOf(pid, byId);
    } else if (filter.rootId !== void 0) {
      const rid = filter.rootId;
      const root = byId.get(rid);
      if (!root) throw new WuguError("not-found", `\u4E3B\u9898 ${rid} \u4E0D\u5B58\u5728\u6216\u4E0D\u5728\u672C\u677F`);
      if (!includeArchived && !this.isRowVisible(root, byId)) throw new WuguError("archived", `\u4E3B\u9898 ${rid} \u5DF2\u5F52\u6863`);
      candidates = this.fullSubtree(root, byId);
    } else {
      candidates = rows;
    }
    const out = [];
    for (const r of candidates) {
      if (!includeArchived && r.archived_at !== null) continue;
      if (!includeArchived && !this.isRowVisible(r, byId)) continue;
      if (filter.kind !== void 0 && r.kind !== filter.kind) continue;
      if (filter.status !== void 0 && r.status !== filter.status) continue;
      if (!includeTerminal && filter.status === void 0 && r.kind === "task" && r.status === "done") continue;
      if (pinnedOnly && r.pinned_at === null) continue;
      if (pinnedNot && r.pinned_at !== null) continue;
      const tags = parseJsonArray(r.tags);
      if (filter.tag !== void 0 && !tags.some((t) => t.toLowerCase() === filter.tag.toLowerCase())) continue;
      if (q !== "") {
        const hay = `${r.title}
${r.body}
${tags.join(" ")}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }
      out.push(r);
    }
    return out.map((r) => this.rowToItem(r, byId, board));
  }
  /** 兼容旧 listItems：按板列出节点（旧参数 category 映射到 kind）。 */
  listItems(workspaceId, filter = {}) {
    const kind = filter.kind ?? (filter.category === "work" ? "task" : filter.category === "issue" || filter.category === "decision" ? "info" : void 0);
    const all = this.listNodes(workspaceId, { ...filter, kind });
    const limit = filter.limit;
    if (limit === void 0) return { items: all, total: all.length, truncated: false };
    const n = Math.min(Math.max(1, Number(limit) || 100), 500);
    return { items: all.slice(0, n), total: all.length, truncated: all.length > n };
  }
  /** 直接子节点（分页）：只给父的直接子条目；新子条目在末尾、置顶兄弟在前。 */
  listChildren(workspaceId, parentId, opts = {}) {
    const { row, db, board } = this.locateNode(workspaceId, parentId);
    const byId = /* @__PURE__ */ new Map();
    for (const r of this.allNodesOfBoard(db, row.board_id)) byId.set(r.id, r);
    byId.set(row.id, row);
    if (!opts.includeArchived && !this.isRowVisible(row, byId)) {
      const hasVisible = this.childrenOf(parentId, byId).some((c) => this.isRowVisible(c, byId));
      if (!hasVisible) throw new WuguError("archived", `\u8282\u70B9 ${parentId} \u5DF2\u5F52\u6863\u6216\u88AB\u6298\u53E0`);
    }
    let kids = this.childrenOf(parentId, byId);
    if (!opts.includeArchived) kids = kids.filter((k) => this.isRowVisible(k, byId));
    const limit = Math.min(Math.max(1, Number(opts.limit ?? 50) || 50), 100);
    const offset = Math.max(0, Number(opts.offset ?? 0) || 0);
    const page = kids.slice(offset, offset + limit);
    return {
      parentId,
      children: page.map((r) => this.rowToItem(r, byId, board)),
      total: kids.length,
      nextOffset: offset + page.length < kids.length ? offset + page.length : null
    };
  }
  // ════════════════════════════════ 定向更新 / append / 状态 / 置顶 ════════════════════════════════
  /** 字段组 → 本次要校验的 base 字段与实际修改的列。 */
  patchPlan(input, row) {
    const append = input.append;
    if (input.body !== void 0 && append !== void 0) {
      throw new WuguError("bad-request", "body\uFF08\u5168\u6587\u66FF\u6362\uFF09\u4E0E append\uFF08\u8FFD\u52A0\uFF09\u4E0D\u80FD\u540C\u65F6\u7ED9");
    }
    const nextKind = input.kind ?? row.kind;
    const kindChanged = nextKind !== row.kind;
    const tags = input.tags !== void 0 ? normalizeTags(input.tags) : parseJsonArray(row.tags);
    const title = input.title !== void 0 ? normalizeTitle(input.title) : row.title;
    const refs = input.refs !== void 0 ? input.refs : parseJsonObject(row.refs);
    let body = row.body;
    if (input.body !== void 0) body = normalizeBody(input.body);
    let appendChanged = false;
    if (append !== void 0) {
      if (typeof append !== "string" || append.trim().length === 0) throw new WuguError("bad-request", "append \u5FC5\u987B\u662F\u975E\u7A7A\u5B57\u7B26\u4E32");
      const act = this.currentActor();
      const stamp = `

\u2014 \u8FFD\u52A0 by ${act.actor}${act.sessionId ? ` (session:${act.sessionId})` : ""} \xB7 ${(/* @__PURE__ */ new Date()).toLocaleString("zh-CN", { hour12: false })} \u2014
`;
      const candidate = row.body.length === 0 ? append : `${row.body}${stamp}${append}`;
      body = normalizeBody(candidate);
      appendChanged = true;
    }
    let nextStatus = row.status;
    if (nextKind !== "task") {
      if (input.status !== void 0 && input.status !== null && input.status !== row.status) {
        throw new WuguError("bad-request", "\u4FE1\u606F\u6761\u76EE\uFF08info\uFF09\u6CA1\u6709\u4EFB\u52A1\u72B6\u6001");
      }
      nextStatus = null;
      if (kindChanged) nextStatus = null;
    } else {
      if (kindChanged) nextStatus = input.status ?? "todo";
      else if (input.status !== void 0) nextStatus = input.status;
      if (!isValidStatus("task", nextStatus)) throw new WuguError("bad-request", `\u4EFB\u52A1\u72B6\u6001 ${String(nextStatus)} \u4E0D\u5408\u6CD5\uFF08\u53EF\u9009\uFF1Atodo/doing/done\uFF09`);
    }
    const wasPinned = row.pinned_at !== null;
    const pinnedNow = input.pinned !== void 0 ? input.pinned : wasPinned;
    const pinnedAt = pinnedNow ? wasPinned ? row.pinned_at : Date.now() : null;
    const changed = [];
    if (title !== row.title) changed.push("title");
    if (body !== row.body) changed.push(input.body !== void 0 ? "body" : "append");
    if (JSON.stringify(tags) !== JSON.stringify(parseJsonArray(row.tags))) changed.push("tags");
    if (nextKind !== row.kind) changed.push("kind");
    if (nextStatus !== row.status) changed.push("status");
    if (pinnedAt !== row.pinned_at) changed.push("pinned");
    if (JSON.stringify(refs) !== JSON.stringify(parseJsonObject(row.refs))) changed.push("refs");
    return {
      fields: {
        content: title !== row.title || body !== row.body || JSON.stringify(refs) !== JSON.stringify(parseJsonObject(row.refs)),
        meta: JSON.stringify(tags) !== JSON.stringify(parseJsonArray(row.tags)) || nextKind !== row.kind,
        status: nextStatus !== row.status,
        pinned: pinnedAt !== row.pinned_at
      },
      next: { title, body, refs: JSON.stringify(refs), tags, kind: nextKind, status: nextStatus, pinnedAt },
      changed,
      appendChanged
    };
  }
  fvOf(row, field) {
    return field === "content" ? row.fv_content : field === "meta" ? row.fv_meta : field === "status" ? row.fv_status : row.fv_pinned;
  }
  /**
   * 定向更新节点（PATCH）。规则：
   *  - 只提交要改的字段；不给 body 不清空正文；append 在事务内读最新正文再追加；
   *  - base：本次修改涉及的字段组逐一校验，落后且值确实不同 → 字段冲突；默认整次原子拒绝；
   *    mode:'merge-ok' 时不冲突的字段组照常落库；缺失 base 字段组不做字段级校验；
   *  - version / expectedVersion：整行乐观锁（旧行为），与 base 同给时先校验；
   *  - 冲突时抛 WuguError('conflict', …, { conflicts, latest: Item })。
   */
  updateNode(workspaceId, input, actor) {
    const nearActor = actor ?? this.currentActor();
    return this.withBusy(() => this.withActor(nearActor, () => {
      const { row: pre, db, board } = this.locateNode(workspaceId, input.id);
      this.assertNotMigrating(board.id);
      this.ensureNodeWritable(pre, board, db, workspaceId);
      const expected = input.expectedVersion ?? input.version;
      let resultRow = null;
      const mode = input.mode === "merge-ok" ? "merge-ok" : "atomic";
      const now0 = Date.now();
      tx(db, () => {
        const row = this.readNodeRow(db, input.id);
        if (!row || row.board_id !== board.id) throw new WuguError("not-found", `\u8282\u70B9 ${input.id} \u4E0D\u5B58\u5728`);
        const byId = /* @__PURE__ */ new Map();
        for (const r of this.allNodesOfBoard(db, board.id)) byId.set(r.id, r);
        byId.set(row.id, row);
        const latestItem = () => this.rowToItem(row, byId, board);
        if (expected !== void 0 && expected !== row.version) {
          throw new WuguError("conflict", `\u8282\u70B9 ${input.id} \u5DF2\u88AB\u5176\u4ED6\u4F1A\u8BDD/\u754C\u9762\u66F4\u65B0\uFF08\u5F53\u524D version=${row.version}\uFF0C\u4F60\u63D0\u4EA4\u7684\u662F ${expected}\uFF09\uFF0C\u8BF7\u5237\u65B0\u540E\u91CD\u8BD5`, { latest: latestItem() });
        }
        if (row.kind === "task" && input.kind !== "info" && input.status === null) {
          throw new WuguError("bad-request", "\u4EFB\u52A1\u72B6\u6001\u4E0D\u80FD\u4E3A\u7A7A\uFF08\u53EF\u9009\uFF1Atodo/doing/done\uFF09\uFF1B\u8981\u6539\u4E3A\u65E0\u72B6\u6001\u8BF7\u628A kind \u8BBE\u4E3A info");
        }
        const plan = this.patchPlan(input, row);
        const base = input.base ?? {};
        const conflicts = [];
        const blocked = [];
        for (const field of ["content", "meta", "status", "pinned"]) {
          if (!plan.fields[field]) continue;
          const b = base[field];
          if (typeof b !== "number") continue;
          const cur = this.fvOf(row, field);
          if (b !== cur) {
            conflicts.push({ field, baseVersion: b, currentVersion: cur });
            blocked.push(field);
          }
        }
        if (conflicts.length > 0 && mode === "atomic") {
          throw new WuguError("conflict", `\u5B57\u6BB5\u7248\u672C\u51B2\u7A81\uFF1A${conflicts.map((c) => `${c.field}\uFF08base=${c.baseVersion}\uFF0C\u5F53\u524D=${c.currentVersion}\uFF09`).join("\uFF0C")}\uFF1B\u672A\u5199\u5165\u4EFB\u4F55\u5B57\u6BB5\uFF0C\u8BF7\u8BFB\u53D6\u6700\u65B0\u5185\u5BB9\u540E\u91CD\u8BD5`, { conflicts, latest: latestItem() });
        }
        let title = row.title, body = row.body, refs = row.refs;
        let tags = parseJsonArray(row.tags), kind = row.kind, status = row.status, pinnedAt = row.pinned_at;
        const changed = [];
        if (plan.fields.content && !blocked.includes("content")) {
          title = plan.next.title;
          body = plan.next.body;
          refs = plan.next.refs;
          changed.push(...plan.changed.filter((f) => ["title", "body", "append", "refs"].includes(f)));
        }
        if (plan.fields.meta && !blocked.includes("meta")) {
          tags = plan.next.tags;
          kind = plan.next.kind;
          changed.push(...plan.changed.filter((f) => f === "tags" || f === "kind"));
        }
        if (plan.fields.status && !blocked.includes("status")) {
          if (kind !== "task") {
            if (status !== null) {
              status = null;
              changed.push("status");
            }
          } else {
            status = plan.next.status;
            if (status !== row.status) changed.push("status");
          }
        }
        if (kind !== "task" && status !== null && (row.kind === "task" || plan.fields.status)) {
          status = null;
          if (!changed.includes("status")) changed.push("status");
        }
        if (plan.fields.pinned && !blocked.includes("pinned")) {
          pinnedAt = plan.next.pinnedAt;
          changed.push("pinned");
        }
        const statusChanged = status !== row.status;
        if (changed.length === 0) {
          if (conflicts.length > 0) {
            throw new WuguError("conflict", `\u5B57\u6BB5\u7248\u672C\u51B2\u7A81\uFF1A${conflicts.map((c) => `${c.field}\uFF08base=${c.baseVersion}\uFF0C\u5F53\u524D=${c.currentVersion}\uFF09`).join("\uFF0C")}\uFF0C\u4E14\u5728 merge-ok \u4E0B\u6CA1\u6709\u53EF\u5199\u5165\u7684\u6539\u52A8`, { conflicts, latest: latestItem() });
          }
          resultRow = row;
          return;
        }
        const bumpContent = plan.fields.content && !blocked.includes("content") ? 1 : 0;
        const bumpMeta = plan.fields.meta && !blocked.includes("meta") ? 1 : 0;
        const bumpStatus = statusChanged ? 1 : 0;
        const bumpPinned = pinnedAt !== row.pinned_at ? 1 : 0;
        db.prepare(
          `UPDATE items SET title=?, body=?, tags=?, kind=?, status=?, pinned_at=?, refs=?, updated_at=?, updated_workspace=?, updated_session=?,
             version=version+1, fv_content=fv_content+?, fv_meta=fv_meta+?, fv_status=fv_status+?, fv_pinned=fv_pinned+? WHERE id=? AND version=?`
        ).run(title, body, JSON.stringify(tags), kind, status, pinnedAt, refs, now0, workspaceId, nearActor.sessionId ?? null, bumpContent, bumpMeta, bumpStatus, bumpPinned, row.id, row.version);
        const newRow = this.readNodeRow(db, row.id);
        const pinChange = pinnedAt !== row.pinned_at;
        const onlyStatus = statusChanged && changed.length === 1;
        const eventKind = pinChange ? pinnedAt !== null ? "item_pinned" : "item_unpinned" : onlyStatus ? "status_changed" : "item_updated";
        this.emitEvent(db, eventKind, row.id, board.id, nearActor, workspaceId, {
          fields: changed,
          title,
          pinned: pinnedAt !== null,
          kind,
          status,
          from: row.status,
          to: status,
          rootId: newRow.root_id
        }, now0);
        if (!pinChange) {
          const pinnedSelf = this.pinnedAncestorOf(newRow, db);
          if (pinnedSelf) {
            this.emitEvent(db, "pinned_descendant_changed", pinnedSelf.id, board.id, nearActor, workspaceId, {
              changedId: row.id,
              pinnedId: pinnedSelf.id,
              change: "content_changed",
              fields: changed,
              title: pinnedSelf.title,
              pinned: true
            }, now0);
          }
        }
        for (const f of changed) {
          const oldV = f === "title" ? row.title : f === "body" || f === "append" ? row.body : f === "refs" ? row.refs : f === "tags" ? row.tags : f === "kind" ? row.kind : f === "status" ? row.status : f === "pinned" ? row.pinned_at !== null : void 0;
          const newV = f === "title" ? title : f === "body" || f === "append" ? body : f === "refs" ? refs : f === "tags" ? JSON.stringify(tags) : f === "kind" ? kind : f === "status" ? status : f === "pinned" ? pinnedAt !== null : void 0;
          const op = f === "status" ? "status" : f === "pinned" ? "pin" : "update";
          this.writeHistory(db, { boardId: board.id, itemId: row.id, rootId: newRow.root_id, op, field: f, oldValue: oldV, newValue: newV, actor: nearActor, workspace: workspaceId, note: f === "pinned" ? pinnedAt !== null ? "\u7F6E\u9876" : "\u53D6\u6D88\u7F6E\u9876" : f === "status" ? `${oldV ?? "\u2014"} \u2192 ${newV ?? "\u2014"}` : void 0, at: now0 });
        }
        resultRow = newRow;
      });
      this.afterWrite(board.id, "item_updated");
      const saved = resultRow ?? this.readNodeRow(db, input.id);
      return this.itemViewOf(workspaceId, saved, db, board);
    }));
  }
  /** 返回 row 的祖先链（含自身）上最上层「置顶」节点（用于置顶子树变更提示）；没有则 null。 */
  pinnedAncestorOf(row, db) {
    const byId = /* @__PURE__ */ new Map();
    for (const r of this.allNodesOfBoard(db, row.board_id)) byId.set(r.id, r);
    const self = byId.get(row.id) ?? row;
    const chain = [...this.ancestorsOf(self, byId), self];
    return chain.find((a) => a.pinned_at !== null) ?? null;
  }
  locateNodeQuiet(boardId) {
    const board = this.globalDb.prepare(`SELECT * FROM boards WHERE id = ?`).get(boardId);
    if (!board) return null;
    if (board.location === "global") return this.globalDb;
    return this.itemDbFor(board);
  }
  ensureNodeWritable(row, _board, db, _workspaceId) {
    if (row.archived_at !== null) throw new WuguError("archived", `\u8282\u70B9 ${row.id} \u5DF2\u5F52\u6863\uFF0C\u8BF7\u5148\u6062\u590D`);
    const byId = /* @__PURE__ */ new Map();
    for (const r of this.allNodesOfBoard(db, row.board_id)) byId.set(r.id, r);
    byId.set(row.id, row);
    const ancestors = this.ancestorsOf(row, byId);
    const archivedAnc = ancestors.find((a) => a.archived_at !== null);
    if (archivedAnc) throw new WuguError("archived", `\u8282\u70B9 ${row.id} \u88AB\u5DF2\u5F52\u6863\u7684\u7956\u5148 ${archivedAnc.id} \u6298\u53E0\uFF08\u4E0D\u53EF\u5199\uFF09\uFF0C\u8BF7\u5148\u6062\u590D\u7956\u5148 ${archivedAnc.id}`);
  }
  /** 切换任务状态（任意互切、不级联）。info 节点报错。 */
  setStatus(workspaceId, id, status, opts = {}, actor) {
    const a = actor ?? this.currentActor();
    return this.withBusy(() => this.withActor(a, () => {
      const { row: pre, db, board } = this.locateNode(workspaceId, id);
      this.assertNotMigrating(board.id);
      this.ensureNodeWritable(pre, board, db, workspaceId);
      let out = null;
      const now = Date.now();
      tx(db, () => {
        const row = this.readNodeRow(db, id);
        if (!row || row.board_id !== board.id) throw new WuguError("not-found", `\u8282\u70B9 ${id} \u4E0D\u5B58\u5728`);
        const byId = /* @__PURE__ */ new Map();
        for (const r of this.allNodesOfBoard(db, board.id)) byId.set(r.id, r);
        byId.set(row.id, row);
        if (row.kind !== "task") throw new WuguError("bad-request", `\u8282\u70B9 ${id} \u662F\u4FE1\u606F\u6761\u76EE\uFF08info\uFF09\uFF0C\u6CA1\u6709\u4EFB\u52A1\u72B6\u6001\uFF1B\u53EF\u7528 wugu_update \u4F20 kind='task' \u8F6C\u4E3A\u4EFB\u52A1`);
        if (!isValidStatus("task", status)) throw new WuguError("bad-request", `\u4EFB\u52A1\u72B6\u6001 ${String(status)} \u4E0D\u5408\u6CD5\uFF08\u53EF\u9009\uFF1Atodo/doing/done\uFF09`);
        if (opts.expectedVersion !== void 0 && opts.expectedVersion !== row.version) {
          throw new WuguError("conflict", `\u8282\u70B9 ${id} \u5DF2\u88AB\u66F4\u65B0\uFF08\u5F53\u524D version=${row.version}\uFF0C\u63D0\u4EA4\u7684\u662F ${opts.expectedVersion}\uFF09\uFF0C\u8BF7\u91CD\u65B0\u8BFB\u53D6\u540E\u91CD\u8BD5`, { latest: this.rowToItem(row, byId, board) });
        }
        if (opts.baseStatus !== void 0 && opts.baseStatus !== row.fv_status) {
          throw new WuguError("conflict", `\u5B57\u6BB5\u7248\u672C\u51B2\u7A81\uFF1Astatus\uFF08base=${opts.baseStatus}\uFF0C\u5F53\u524D=${row.fv_status}\uFF09`, { conflicts: [{ field: "status", baseVersion: opts.baseStatus, currentVersion: row.fv_status }], latest: this.rowToItem(row, byId, board) });
        }
        if (row.status === status) {
          out = row;
          return;
        }
        db.prepare(`UPDATE items SET status=?, updated_at=?, updated_workspace=?, updated_session=?, version=version+1, fv_status=fv_status+1 WHERE id=? AND version=?`).run(status, now, workspaceId, a.sessionId ?? null, id, row.version);
        const newRow = this.readNodeRow(db, id);
        this.emitEvent(db, "status_changed", id, board.id, a, workspaceId, { from: row.status, to: status, rootId: newRow.root_id, kind: "task" }, now);
        this.writeHistory(db, { boardId: board.id, itemId: id, rootId: newRow.root_id, op: "status", field: "status", oldValue: row.status, newValue: status, actor: a, workspace: workspaceId, note: `${row.status} \u2192 ${status}`, at: now });
        const pinnedSelf = this.pinnedAncestorOf(newRow, db);
        if (pinnedSelf) {
          this.emitEvent(db, "pinned_descendant_changed", pinnedSelf.id, board.id, a, workspaceId, {
            changedId: id,
            pinnedId: pinnedSelf.id,
            change: "status",
            title: pinnedSelf.title,
            pinned: true,
            status
          }, now);
        }
        out = newRow;
      });
      this.afterWrite(board.id, "status_changed");
      const saved = out ?? this.readNodeRow(db, id);
      return this.itemViewOf(workspaceId, saved, db, board);
    }));
  }
  /** 置顶/取消置顶（独立工具 wugu_pin 与 wugu_update(pinned) 共用）。位置：置顶后在该父的子条目最前。 */
  pinNode(workspaceId, id, pinned, opts = {}, actor) {
    return this.updateNode(workspaceId, { id, pinned, expectedVersion: opts.expectedVersion }, actor);
  }
  // ════════════════════════════════ 移动 / 排序 ════════════════════════════════
  moveNode(workspaceId, input, actor) {
    const a = actor ?? this.currentActor();
    return this.withBusy(() => this.withActor(a, () => {
      const { row: pre, db, board } = this.locateNode(workspaceId, input.id);
      this.assertNotMigrating(board.id);
      this.ensureNodeWritable(pre, board, db, workspaceId);
      let outRow = null;
      let moved = false;
      const now = Date.now();
      tx(db, () => {
        const byId = /* @__PURE__ */ new Map();
        for (const r of this.allNodesOfBoard(db, board.id)) byId.set(r.id, r);
        const row = byId.get(input.id);
        if (input.expectedVersion !== void 0 && input.expectedVersion !== row.version) {
          throw new WuguError("conflict", `\u8282\u70B9 ${input.id} \u5DF2\u88AB\u66F4\u65B0\uFF08\u5F53\u524D version=${row.version}\uFF0C\u63D0\u4EA4\u7684\u662F ${input.expectedVersion}\uFF09\uFF0C\u8BF7\u91CD\u65B0\u8BFB\u53D6\u540E\u91CD\u8BD5`, { latest: this.rowToItem(row, byId, board) });
        }
        if (input.basePlace !== void 0 && input.basePlace !== row.fv_place) {
          throw new WuguError("conflict", `\u5B57\u6BB5\u7248\u672C\u51B2\u7A81\uFF1Aplace\uFF08base=${input.basePlace}\uFF0C\u5F53\u524D=${row.fv_place}\uFF09`, { conflicts: [{ field: "place", baseVersion: input.basePlace, currentVersion: row.fv_place }], latest: this.rowToItem(row, byId, board) });
        }
        const oldParent = row.parent_id;
        let newParent = oldParent;
        if (input.parentId !== void 0) {
          if (row.parent_id === null) {
            if (input.parentId !== null) throw new WuguError("bad-request", "\u4E3B\u9898\uFF08\u6839\u8282\u70B9\uFF09\u4E0D\u80FD\u6302\u5230\u5176\u5B83\u8282\u70B9\u4E0B\uFF1B\u53EA\u80FD\u5BF9\u5B50\u6761\u76EE\u6362\u7236\u6216\u5728\u540C\u7EA7\u8C03\u6574\u987A\u5E8F");
            newParent = null;
          } else {
            if (input.parentId === null) throw new WuguError("bad-request", "\u53EA\u652F\u6301\u540C\u677F\u79FB\u52A8\uFF1A\u5B50\u6761\u76EE\u4E0D\u80FD\u79FB\u5230\u6811\u7684\u9876\u5C42\uFF08\u9700\u6307\u5B9A\u540C\u677F\u5185\u5B58\u5728\u7684\u7236\u8282\u70B9\uFF09");
            if (input.parentId === row.id) throw new WuguError("cycle", "\u4E0D\u80FD\u628A\u8282\u70B9\u79FB\u52A8\u5230\u5B83\u81EA\u5DF1\u4E0B\u9762");
            const prow = byId.get(input.parentId);
            if (!prow) throw new WuguError("not-found", `\u7236\u8282\u70B9 ${input.parentId} \u4E0D\u5B58\u5728\u6216\u4E0D\u5728\u672C\u677F\uFF08\u53EA\u652F\u6301\u540C\u677F\u79FB\u52A8\uFF09`);
            if (!this.isRowVisible(prow, byId)) throw new WuguError("archived", `\u76EE\u6807\u7236\u8282\u70B9 ${input.parentId} \u5DF2\u5F52\u6863\u6216\u88AB\u6298\u53E0\uFF0C\u4E0D\u80FD\u6302\u8F7D`);
            const descIds = new Set(this.descendantsOf(row, byId, false).map((d) => d.id));
            if (descIds.has(input.parentId)) throw new WuguError("cycle", `\u4E0D\u80FD\u628A\u8282\u70B9 ${row.id} \u79FB\u52A8\u5230\u5B83\u81EA\u5DF1\u7684\u540E\u4EE3 ${input.parentId} \u4E0B\u9762\uFF08\u4F1A\u6210\u73AF\uFF09`);
            newParent = input.parentId;
          }
        }
        const oldRoot = row.root_id;
        let newRoot;
        if (newParent === oldParent) newRoot = row.root_id;
        else if (newParent === null) newRoot = row.id;
        else newRoot = byId.get(newParent).root_id;
        const all = [...byId.values()];
        const compareSib = (x, y) => {
          const px = x.pinned_at !== null, py = y.pinned_at !== null;
          if (px !== py) return px ? -1 : 1;
          if (px && py) {
            if (x.pinned_at !== y.pinned_at) return y.pinned_at - x.pinned_at;
            return y.sort_order - x.sort_order || x.created_at - y.created_at || x.id.localeCompare(y.id);
          }
          return y.sort_order - x.sort_order || x.created_at - y.created_at || x.id.localeCompare(y.id);
        };
        const sibs = all.filter((r) => r.parent_id === newParent && r.id !== row.id).sort(compareSib);
        const parentChanged = newParent !== oldParent;
        const sortBefore = row.sort_order;
        const updates = [];
        let sort;
        if (input.sortOrder !== void 0) {
          sort = Math.floor(Number(input.sortOrder));
          if (!Number.isFinite(sort)) throw new WuguError("bad-request", "sortOrder \u5FC5\u987B\u662F\u6570\u5B57");
        } else if (input.index !== void 0) {
          const ordered = [...sibs];
          const idx = Math.max(0, Math.min(ordered.length, Math.floor(Number(input.index) || 0)));
          ordered.splice(idx, 0, row);
          const n = ordered.length;
          ordered.forEach((r, i) => updates.push({ id: r.id, sort: (n - i) * 1024 }));
          sort = (n - idx) * 1024;
          if (!Number.isFinite(sort)) sort = Math.floor(Number(input.index) || 0) * 1024;
        } else {
          if (row.pinned_at !== null) {
            const pinnedSibs = sibs.filter((r) => r.pinned_at !== null);
            sort = pinnedSibs.length === 0 ? 0 : Math.min(...pinnedSibs.map((s) => s.sort_order)) - 1;
          } else {
            sort = sibs.length === 0 ? 0 : Math.min(...sibs.map((s) => s.sort_order)) - 1;
          }
        }
        if (!parentChanged && updates.length === 0 && sort === sortBefore) {
          outRow = row;
          return;
        }
        db.prepare(`UPDATE items SET parent_id=?, root_id=?, sort_order=?, updated_at=?, updated_workspace=?, updated_session=?, version=version+1, fv_place=fv_place+1 WHERE id=? AND version=?`).run(newParent, newRoot, sort, now, workspaceId, a.sessionId ?? null, row.id, row.version);
        for (const u of updates) {
          if (u.id === row.id) continue;
          if (u.sort !== byId.get(u.id).sort_order) {
            db.prepare(`UPDATE items SET sort_order=? WHERE id=?`).run(u.sort, u.id);
          }
        }
        if (newRoot !== oldRoot) {
          const desc = this.descendantsOf(row, byId, false);
          const upd = db.prepare(`UPDATE items SET root_id=? WHERE id=?`);
          for (const d of desc) upd.run(newRoot, d.id);
        }
        moved = true;
        const newRow = this.readNodeRow(db, row.id);
        this.emitEvent(db, "node_moved", row.id, board.id, a, workspaceId, { fromParent: oldParent, toParent: newParent, fromRoot: oldRoot, toRoot: newRoot, fromSort: sortBefore, toSort: sort, rootId: newRoot }, now);
        this.writeHistory(db, { boardId: board.id, itemId: row.id, rootId: newRoot, op: "move", field: parentChanged ? "parentId" : "sortOrder", oldValue: { parentId: oldParent, rootId: oldRoot, sortOrder: sortBefore }, newValue: { parentId: newParent, rootId: newRoot, sortOrder: sort }, actor: a, workspace: workspaceId, note: parentChanged ? `\u79FB\u52A8\u5230 ${newParent ?? "\u6839"} \u4E0B` : "\u8C03\u6574\u6392\u5E8F", at: now });
        outRow = newRow;
      });
      this.afterWrite(board.id, "node_moved");
      const saved = outRow ?? this.readNodeRow(db, input.id);
      const view = this.itemViewOf(workspaceId, saved, db, board);
      return { ...view, moved };
    }));
  }
  // ════════════════════════════════ 归档（级联折叠）/ 恢复 ════════════════════════════════
  archiveNode(workspaceId, id, restore, opts = {}, actor) {
    const a = actor ?? this.currentActor();
    return this.withBusy(() => this.withActor(a, () => {
      const { row: pre, db, board } = this.locateNode(workspaceId, id);
      this.assertNotMigrating(board.id);
      const expected = opts.expectedVersion ?? opts.version;
      if (expected !== void 0 && expected !== pre.version) {
        throw new WuguError("conflict", `\u8282\u70B9 ${id} \u5DF2\u88AB\u66F4\u65B0\uFF08\u5F53\u524D version=${pre.version}\uFF09\uFF0C\u8BF7\u5237\u65B0\u540E\u91CD\u8BD5`, { latest: this.itemViewOf(workspaceId, pre, db, board) });
      }
      let outRow = null;
      let foldedIds = [];
      let revealedIds = [];
      let stillArchivedIds = [];
      const now = Date.now();
      tx(db, () => {
        const byId = /* @__PURE__ */ new Map();
        for (const r of this.allNodesOfBoard(db, board.id)) byId.set(r.id, r);
        const row = byId.get(id);
        if (expected !== void 0 && expected !== row.version) {
          throw new WuguError("conflict", `\u8282\u70B9 ${id} \u5DF2\u88AB\u66F4\u65B0\uFF08\u5F53\u524D version=${row.version}\uFF09\uFF0C\u8BF7\u5237\u65B0\u540E\u91CD\u8BD5`, { latest: this.rowToItem(row, byId, board) });
        }
        const ancestors = this.ancestorsOf(row, byId);
        const archivedAnc = ancestors.find((x) => x.archived_at !== null);
        if (!restore) {
          if (row.archived_at !== null) {
            outRow = row;
            return;
          }
          const visibleDesc = this.descendantsOf(row, byId, true);
          foldedIds = visibleDesc.map((d) => d.id);
          db.prepare(`UPDATE items SET archived_at=?, archived_by=?, updated_at=?, version=version+1, fv_visibility=fv_visibility+1 WHERE id=? AND version=?`).run(now, a.actor, now, row.id, row.version);
          const newRow2 = this.readNodeRow(db, id);
          this.emitEvent(db, "node_archived", id, board.id, a, workspaceId, { title: row.title, foldedIds, rootId: newRow2.root_id }, now);
          this.writeHistory(db, { boardId: board.id, itemId: id, rootId: newRow2.root_id, op: "archive", field: "archived_at", oldValue: null, newValue: now, actor: a, workspace: workspaceId, note: foldedIds.length > 0 ? `\u5F52\u6863\u5E76\u6298\u53E0 ${foldedIds.length} \u4E2A\u540E\u4EE3` : "\u5F52\u6863", at: now });
          outRow = newRow2;
          return;
        }
        if (row.archived_at === null) {
          if (archivedAnc) throw new WuguError("archived", `\u8282\u70B9 ${id} \u672A\u76F4\u63A5\u5F52\u6863\uFF0C\u4F46\u88AB\u5DF2\u5F52\u6863\u7684\u7956\u5148 ${archivedAnc.id} \u6298\u53E0\uFF1B\u8BF7\u5148\u6062\u590D\u7956\u5148 ${archivedAnc.id}`);
          outRow = row;
          return;
        }
        db.prepare(`UPDATE items SET archived_at=NULL, archived_by=NULL, updated_at=?, version=version+1, fv_visibility=fv_visibility+1 WHERE id=? AND version=?`).run(now, id, row.version);
        const revivedRow = { ...row, archived_at: null, archived_by: null };
        const revivedMap = new Map(byId);
        revivedMap.set(id, this.readNodeRow(db, id));
        if (!archivedAnc) {
          for (const d of this.descendantsOf(revivedRow, revivedMap, false)) {
            if (d.archived_at === null) revealedIds.push(d.id);
          }
        }
        const descAll = this.descendantsOf(revivedRow, revivedMap, false);
        stillArchivedIds = descAll.filter((d) => d.archived_at !== null).map((d) => d.id);
        const newRow = this.readNodeRow(db, id);
        this.emitEvent(db, "node_restored", id, board.id, a, workspaceId, { title: row.title, revealedIds, stillArchivedIds, rootId: newRow.root_id }, now);
        this.writeHistory(db, { boardId: board.id, itemId: id, rootId: newRow.root_id, op: "restore", field: "archived_at", oldValue: row.archived_at, newValue: null, actor: a, workspace: workspaceId, note: `\u6062\u590D\uFF08\u91CD\u65B0\u53EF\u89C1 ${revealedIds.length} \u4E2A\u540E\u4EE3\uFF0C\u4ECD\u5F52\u6863 ${stillArchivedIds.length} \u4E2A\uFF09`, at: now });
        outRow = newRow;
      });
      this.afterWrite(board.id, restore ? "node_restored" : "node_archived");
      const saved = outRow ?? this.readNodeRow(db, id);
      const view = this.itemViewOf(workspaceId, saved, db, board);
      return { ...view, foldedIds, revealedIds, stillArchivedIds };
    }));
  }
  // ════════════════════════════════ 物理删除（仅 UI） ════════════════════════════════
  /** 删除清单（UI 二次确认框用）：列出将删的全部节点（自身+全部后代，含已归档）。不产生侧效应。 */
  deletionPreview(workspaceId, id) {
    const { row, db } = this.locateNode(workspaceId, id);
    const byId = /* @__PURE__ */ new Map();
    for (const r of this.allNodesOfBoard(db, row.board_id)) byId.set(r.id, r);
    byId.set(row.id, row);
    const all = this.fullSubtree(row, byId);
    return {
      rootId: id,
      total: all.length,
      nodes: all.map((n) => ({ id: n.id, kind: n.kind, status: n.status, title: n.title, parentId: n.parent_id, archived: !this.isRowVisible(n, byId) }))
    };
  }
  /** 物理删除节点及其全部后代（单事务、不可恢复；UI 二次确认后才可调用；模型无此入口）。 */
  deleteNode(workspaceId, id, opts = {}, actor) {
    const a = actor ?? this.currentActor();
    return this.withBusy(() => this.withActor(a, () => {
      const { row: pre, db, board } = this.locateNode(workspaceId, id);
      this.assertNotMigrating(board.id);
      let deleted = [];
      const now = Date.now();
      tx(db, () => {
        const byId = /* @__PURE__ */ new Map();
        for (const r of this.allNodesOfBoard(db, board.id)) byId.set(r.id, r);
        const row = byId.get(id);
        if (opts.version !== void 0 && opts.version !== row.version) {
          throw new WuguError("conflict", `\u8282\u70B9 ${id} \u5DF2\u88AB\u66F4\u65B0\uFF08\u5F53\u524D version=${row.version}\uFF09\uFF0C\u8BF7\u5237\u65B0\u540E\u518D\u5220\u9664`, { latest: this.rowToItem(row, byId, board) });
        }
        const all = this.fullSubtree(row, byId);
        deleted = all;
        const del = db.prepare(`DELETE FROM items WHERE id = ? AND board_id = ?`);
        for (const n of [...all].reverse()) del.run(n.id, board.id);
        const snapshot = all.map((n) => ({ id: n.id, kind: n.kind, status: n.status, title: n.title, parentId: n.parent_id }));
        this.emitEvent(db, "node_deleted", id, board.id, a, workspaceId, { title: row.title, deletedIds: all.map((n) => n.id), rootId: row.root_id }, now);
        this.writeHistory(db, { boardId: board.id, itemId: id, rootId: row.root_id, op: "delete", field: null, oldValue: snapshot, newValue: null, actor: a, workspace: workspaceId, note: `\u7269\u7406\u5220\u9664\uFF08\u542B\u81EA\u8EAB\u53CA\u5168\u90E8\u540E\u4EE3\u5171 ${all.length} \u4E2A\u8282\u70B9\uFF09`, at: now });
      });
      this.afterWrite(board.id, "node_deleted");
      return { deletedIds: deleted.map((n) => n.id), total: deleted.length };
    }));
  }
  // ════════════════════════════════ 操作历史查询（分页） ════════════════════════════════
  /** 解析历史游标冲突：游标是一个全局历史行 id 的字符串数字（不透明即可）；返回比它更早的一页。 */
  queryHistory(workspaceId, q = {}) {
    const limit = Math.min(Math.max(1, Number(q.limit ?? 20) || 20), 100);
    const cursorId = q.cursor !== void 0 && q.cursor !== null && q.cursor !== "" ? Number(q.cursor) : null;
    if (cursorId !== null && (!Number.isFinite(cursorId) || cursorId < 0)) throw new WuguError("bad-request", "\u65E0\u6548\u7684 cursor");
    const visibleBoards = this.allBoardsOf(workspaceId, true).map((b) => b.id);
    let boardIds = visibleBoards;
    if (q.board !== void 0 && q.board !== null && String(q.board).length > 0) {
      const b = this.resolveTargetBoard(workspaceId, String(q.board));
      boardIds = [b.id];
    }
    if (q.id) {
      try {
        this.locateNode(workspaceId, q.id);
      } catch (e) {
        if (!(e instanceof WuguError) || e.code !== "not-found" && e.code !== "not-visible" && e.code !== "archived") throw e;
        if (e.code === "not-visible") throw e;
      }
    }
    if (q.rootId) {
      try {
        this.locateNode(workspaceId, q.rootId);
      } catch (e) {
        if (!(e instanceof WuguError) || e.code !== "not-found" && e.code !== "not-visible" && e.code !== "archived") throw e;
        if (e.code === "not-visible") throw e;
      }
    }
    const where = [];
    const params = [];
    if (boardIds.length === 0) return { records: [], nextCursor: null };
    where.push(`board_id IN (${boardIds.map(() => "?").join(",")})`);
    params.push(...boardIds);
    if (q.id) {
      where.push("item_id = ?");
      params.push(q.id);
    }
    if (q.rootId) {
      where.push("(root_id = ? OR item_id = ?)");
      params.push(q.rootId, q.rootId);
    }
    if (q.op) {
      where.push("op = ?");
      params.push(q.op);
    }
    if (q.field) {
      where.push("field = ?");
      params.push(q.field);
    }
    if (q.by) {
      where.push(`"by" = ?`);
      params.push(q.by);
    }
    if (q.since !== void 0 && Number.isFinite(Number(q.since))) {
      where.push("at >= ?");
      params.push(Number(q.since));
    }
    if (cursorId !== null) {
      where.push("id < ?");
      params.push(cursorId);
    }
    const sql = `SELECT id, board_id, item_id, root_id, op, field, old_value, new_value, "by", workspace, session, note, at FROM history_log WHERE ${where.join(" AND ")} ORDER BY id DESC LIMIT ?`;
    const rows = this.globalDb.prepare(sql).all(...params, limit + 1);
    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const records = page.map((r) => ({
      id: r.id,
      boardId: r.board_id,
      itemId: r.item_id,
      rootId: r.root_id,
      op: r.op,
      field: r.field,
      oldValue: parseMaybeJson(r.old_value),
      newValue: parseMaybeJson(r.new_value),
      by: r.by,
      workspace: r.workspace,
      session: r.session,
      note: r.note,
      at: r.at
    }));
    return { records, nextCursor: hasMore && records.length > 0 ? String(records[records.length - 1].id) : null };
  }
  /** UI：某节点（含已删除节点）的历史分页。 */
  historyOfNode(workspaceId, itemId, opts = {}) {
    if (typeof itemId !== "string" || !/^KB-[0-9a-z]{6}$/i.test(itemId)) throw new WuguError("bad-request", "\u65E0\u6548\u7684\u8282\u70B9 id");
    try {
      this.locateNode(workspaceId, itemId);
    } catch (e) {
      if (!(e instanceof WuguError) || e.code !== "not-found" && e.code !== "archived") throw e;
    }
    return this.queryHistory(workspaceId, { id: itemId, limit: opts.limit, cursor: opts.cursor });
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
function parseMaybeJson(text) {
  if (text === null || text === void 0) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

// src/service.ts
var WuguBoardService = class extends WuguBoardCore {
  constructor(router, cfgRef, host) {
    super(router, cfgRef, host);
  }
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
    const rows = db.prepare(`SELECT status, pinned_at, archived_at, kind FROM items WHERE board_id = ?`).all(row.id);
    let active = 0, pinned = 0, archived = 0, terminal = 0;
    for (const r of rows) {
      if (r.archived_at !== null) {
        archived++;
        continue;
      }
      if (r.kind === "task" && r.status === "done") {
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
  // ════════════════════════════════ 条目兼容入口（v0.4 → v0.5 薄适配） ════════════════════════════════
  listBoardsWithArchived(workspaceId) {
    return this.allBoardsOf(workspaceId, true);
  }
  /** 校验节点可见（板属于该工作区可用板；板归档与否由调用方判定）。 */
  assertItemVisible(workspaceId, _itemRow, board) {
    if (!board) throw new WuguError("not-found", "\u6761\u76EE\u4E0D\u5B58\u5728");
    const visible = this.listBoardsWithArchived(workspaceId).some((b) => b.id === board.id);
    if (!visible) throw new WuguError("not-visible", `\u8282\u70B9\u4E0D\u53EF\u89C1\uFF08\u4E0D\u5C5E\u4E8E\u5F53\u524D\u5DE5\u4F5C\u533A\u7684\u53EF\u7528\u677F\uFF09`);
  }
  /** 兼容 v0.4 的按 id 查条目（返回带 boardName/boardKind 的树节点视图）。 */
  findItem(workspaceId, id, opts = {}) {
    const { row, db, board } = this.locateNode(workspaceId, id);
    void opts;
    return { item: this.itemViewOf(workspaceId, row, db, board), board, db };
  }
  /** 兼容旧 addItem：category work→task、issue/decision→info；新增节点一律走 addNode（子条目用 parentId）。 */
  addItem(workspaceId, input, actor) {
    const kind = input.kind ?? (input.category === "work" || input.category === "task" ? "task" : "info");
    const category = input.category === "issue" || input.category === "decision" ? input.category : void 0;
    const ac = actor ? { actor: actor.actor ?? actor.createdBy ?? "user", sessionId: actor.sessionId ?? null } : void 0;
    return this.addNode(workspaceId, {
      boardRef: input.boardRef,
      parentId: input.parentId ?? null,
      kind,
      title: input.title,
      body: input.body,
      status: input.status ?? void 0,
      tags: input.tags,
      pinned: input.pinned,
      refs: input.refs
    }, ac);
  }
  /** 兼容旧 getItem。 */
  getItem(workspaceId, id, opts = {}) {
    return this.getNode(workspaceId, id, opts);
  }
  /** 兼容旧 updateItem（v0.4 入参）：status→setStatus 语义、category→kind、version 仍旧校验。 */
  updateItem(workspaceId, input, actor) {
    const kind = input.kind ?? (input.category === "work" || input.category === "task" ? "task" : input.category === "issue" || input.category === "decision" || input.category === "info" ? "info" : void 0);
    return this.updateNode(workspaceId, {
      id: input.id,
      title: input.title,
      body: input.body,
      tags: input.tags,
      kind,
      status: input.status,
      pinned: input.pinned,
      refs: input.refs,
      version: input.version,
      append: input.append,
      base: input.base
    }, actor ? { actor: actor.actor ?? "user", sessionId: actor.sessionId ?? null } : void 0);
  }
  /** 兼容旧 archiveItem。 */
  archiveItem(workspaceId, id, restore, actor, version) {
    return this.archiveNode(workspaceId, id, restore, { version }, actor ? { actor: actor.actor ?? "user", sessionId: actor.sessionId ?? null } : void 0);
  }
  /** UI 用：某板全部节点视图（含归档；树面板一次性拿全量）。 */
  listBoardItemsView(workspaceId, boardRef, opts = {}) {
    const board = this.resolveTargetBoard(workspaceId, boardRef);
    const db = this.itemDbFor(board);
    const rows = db === null ? [] : this.allNodesOfBoard(db, board.id);
    const byId = /* @__PURE__ */ new Map();
    for (const r of rows) byId.set(r.id, r);
    const includeArchived = opts.includeArchived === true;
    const includeTerminal = opts.includeTerminal === true;
    return {
      board: this.boardToView(board),
      items: rows.filter((r) => includeArchived ? true : r.archived_at === null && this.isRowVisible(r, byId)).filter((r) => includeTerminal || !(r.kind === "task" && r.status === "done")).map((r) => this.rowToItem(r, byId, board))
    };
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
          `INSERT OR IGNORE INTO items (id, board_id, parent_id, root_id, kind, title, body, tags, status, pinned_at, sort_order, created_workspace, created_session, created_by, updated_workspace, updated_session, refs, archived_at, archived_by, created_at, updated_at, version, fv_content, fv_meta, fv_status, fv_pinned, fv_place, fv_visibility)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
        );
        for (const r of rows) {
          const v = [r.id, r.board_id, r.parent_id, r.root_id, r.kind, r.title, r.body, r.tags, r.status, r.pinned_at, r.sort_order, r.created_workspace, r.created_session, r.created_by, r.updated_workspace, r.updated_session, r.refs, r.archived_at, r.archived_by, r.created_at, r.updated_at, r.version, r.fv_content, r.fv_meta, r.fv_status, r.fv_pinned, r.fv_place, r.fv_visibility];
          v[1] = targetId;
          ins.run(...v);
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
          `INSERT OR IGNORE INTO items (id, board_id, parent_id, root_id, kind, title, body, tags, status, pinned_at, sort_order, created_workspace, created_session, created_by, updated_workspace, updated_session, refs, archived_at, archived_by, created_at, updated_at, version, fv_content, fv_meta, fv_status, fv_pinned, fv_place, fv_visibility)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
        );
        for (const r of rows) {
          const v = [r.id, r.board_id, r.parent_id, r.root_id, r.kind, r.title, r.body, r.tags, r.status, r.pinned_at, r.sort_order, r.created_workspace, r.created_session, r.created_by, r.updated_workspace, r.updated_session, r.refs, r.archived_at, r.archived_by, r.created_at, r.updated_at, r.version, r.fv_content, r.fv_meta, r.fv_status, r.fv_pinned, r.fv_place, r.fv_visibility];
          v[1] = newBoardPk;
          ins.run(...v);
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
        `INSERT OR IGNORE INTO items (id, board_id, parent_id, root_id, kind, title, body, tags, status, pinned_at, sort_order, created_workspace, created_session, created_by, updated_workspace, updated_session, refs, archived_at, archived_by, created_at, updated_at, version, fv_content, fv_meta, fv_status, fv_pinned, fv_place, fv_visibility)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
      );
      for (const r of rows) {
        const v = [r.id, r.board_id, r.parent_id, r.root_id, r.kind, r.title, r.body, r.tags, r.status, r.pinned_at, r.sort_order, r.created_workspace, r.created_session, r.created_by, r.updated_workspace, r.updated_session, r.refs, r.archived_at, r.archived_by, r.created_at, r.updated_at, r.version, r.fv_content, r.fv_meta, r.fv_status, r.fv_pinned, r.fv_place, r.fv_visibility];
        v[1] = newBoardPk;
        ins.run(...v);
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
  assertNotMigrating(_boardId) {
    this.assertNoActiveMigration();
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
  // ════════════════════════════════ 懒注入 / 引用 / 置顶提示（树模型） ════════════════════════════════
  /**
   * 某工作区可用板内的「可见节点」（自身及祖先均未归档）——供懒注入/引用/搜索。
   * 注意：activeItemsFor 返回的只是候选池；根主题与子条目分两类由打分函数决定。
   */
  activeItemsFor(workspaceId) {
    const boards = this.listAvailableBoards(workspaceId);
    const out = [];
    for (const b of boards) {
      const row = this.readBoard(b.id);
      if (!row) continue;
      const db = this.itemDbFor(row);
      if (db === null) continue;
      const nodes = this.allNodesOfBoard(db, row.id);
      const byId = /* @__PURE__ */ new Map();
      for (const r of nodes) byId.set(r.id, r);
      for (const r of nodes) {
        if (!this.isRowVisible(r, byId)) continue;
        out.push(this.rowToItem(r, byId, row));
      }
    }
    return out;
  }
  /** 引用解析：节点引用 → 可见节点详情（含路径、fieldVersions、正文）。已删除/归档/不可见给原因。 */
  resolveQuoteItem(workspaceId, id) {
    try {
      const { row, db, board } = this.locateNode(workspaceId, id);
      const nodes = this.allNodesOfBoard(db, row.board_id);
      const byId = /* @__PURE__ */ new Map();
      for (const r of nodes) byId.set(r.id, r);
      byId.set(row.id, row);
      if (row.archived_at !== null) return { item: null, reason: "archived" };
      if (!this.isRowVisible(row, byId)) return { item: null, reason: "archived" };
      return { item: this.rowToItem(row, byId, board) };
    } catch (e) {
      if (e instanceof WuguError) return { item: null, reason: e.code === "not-visible" ? "not-visible" : e.code === "archived" ? "archived" : "deleted" };
      throw e;
    }
  }
  /** 整板引用：该板置顶摘要（按置顶先后；只列可见且未归档的置顶节点；≤limit 条）。 */
  resolveQuoteBoard(workspaceId, boardId, limit = 3) {
    try {
      const board = this.resolveTargetBoard(workspaceId, boardId);
      const db = this.itemDbFor(board);
      const all = db === null ? [] : this.allNodesOfBoard(db, board.id);
      const byId = /* @__PURE__ */ new Map();
      for (const r of all) byId.set(r.id, r);
      const pinnedRows = all.filter((r) => r.pinned_at !== null && this.isRowVisible(r, byId)).sort((a, b) => (b.pinned_at ?? 0) - (a.pinned_at ?? 0) || b.sort_order - a.sort_order || a.created_at - b.created_at).slice(0, limit);
      const pinned = pinnedRows.map((r) => this.rowToItem(r, byId, board));
      return { board: this.boardToView(board), pinned };
    } catch (e) {
      if (e instanceof WuguError) return { board: null, pinned: [], reason: e.code };
      throw e;
    }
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
   * 置顶提示（v0.5 树模型）：
   *  - 新置顶：item_pinned 且当前节点仍置顶、自身与祖先都未归档、属于该工作区可用板；
   *  - 置顶变化：item_updated 且 data.pinned === true 且当前仍置顶可见；
   *  - 置顶子树变化：pinned_descendant_changed（置顶节点或其可见后代的内容/状态变更；最上层置顶节点在可见祖先链上）；
   * 返回的条目只描述「最上层置顶节点」（子节点的置顶 → 父条目下最前、其变更归入该最上层置顶节点），不含正文。
   */
  pinnedChangesFor(workspaceId, sessionId) {
    const last = this.ensureNoticeCursor(sessionId);
    const max = this.maxEventSeq();
    if (max <= last) return { pinned: [], updated: [], lastSeq: last };
    const rows = this.globalDb.prepare(`SELECT * FROM events WHERE seq > ? AND seq <= ? AND kind IN ('item_pinned','item_updated','pinned_descendant_changed') ORDER BY seq`).all(last, max);
    const visible = new Set(this.listBoardsWithArchived(workspaceId).map((b) => b.id));
    const pinned = [];
    const updated = [];
    const makeRow = (r, data) => ({
      seq: r.seq,
      eventKey: r.event_key,
      kind: r.kind,
      itemId: r.item_id,
      boardId: r.board_id,
      actor: r.actor,
      workspace: r.workspace,
      session: r.session,
      data,
      at: r.at
    });
    for (const r of rows) {
      if (!r.board_id || !visible.has(r.board_id)) continue;
      const data = parseJsonObject(r.data);
      if (r.kind === "item_pinned") {
        const node = this.findItemQuiet(r.item_id);
        if (!node || node.pinnedAt === null) continue;
        if (node.archivedAt !== null || !this.isNodeVisibleQuiet(node)) continue;
        const top = this.topPinnedAncestorQuiet(node);
        pinned.push(makeRow({ ...r, item_id: top.id, data: JSON.stringify({ ...data, title: top.title, topPinnedId: top.id }) }, { ...data, title: top.title, topPinnedId: top.id }));
      } else if (r.kind === "item_updated" && data.pinned === true) {
        const node = this.findItemQuiet(r.item_id);
        if (!node || node.pinnedAt === null) continue;
        if (node.archivedAt !== null || !this.isNodeVisibleQuiet(node)) continue;
        updated.push(makeRow(r, data));
      } else if (r.kind === "pinned_descendant_changed") {
        const pinnedId = typeof data.pinnedId === "string" ? data.pinnedId : r.item_id;
        const node = this.findItemQuiet(pinnedId);
        if (!node || node.pinnedAt === null || node.archivedAt !== null || !this.isNodeVisibleQuiet(node)) continue;
        updated.push(makeRow({ ...r, item_id: pinnedId }, { ...data, title: node.title, pinned: true }));
      }
    }
    return { pinned, updated, lastSeq: max };
  }
  /** 某个节点自身是否可见（祖先未归档）。全库查找（无工作区限制）。 */
  isNodeVisibleQuiet(node) {
    return this.isNodeVisibleByIdQuiet(node.id);
  }
  isNodeVisibleByIdQuiet(id) {
    for (const db of this.allItemDbs()) {
      const row = db.prepare(`SELECT 1 AS x FROM items WHERE id = ?`).get(id);
      if (!row) continue;
      const r = db.prepare(`SELECT * FROM items WHERE id = ?`).get(id);
      if (!r) continue;
      const byId = /* @__PURE__ */ new Map();
      for (const n of this.allNodesOfBoard(db, r.board_id)) byId.set(n.id, n);
      byId.set(r.id, r);
      return this.isRowVisible(r, byId);
    }
    return false;
  }
  /** 返回值是「最上层置顶祖先」（若自身或其祖先中有置顶且可见者），否则返回自身。 */
  topPinnedAncestorQuiet(node) {
    for (const db of this.allItemDbs()) {
      const r = db.prepare(`SELECT * FROM items WHERE id = ?`).get(node.id);
      if (!r) continue;
      const byId = /* @__PURE__ */ new Map();
      for (const n of this.allNodesOfBoard(db, r.board_id)) byId.set(n.id, n);
      byId.set(r.id, r);
      const chain = [];
      let cur = r;
      let guard = 0;
      while (cur && guard++ < 1e4) {
        chain.unshift(cur);
        cur = cur.parent_id ? byId.get(cur.parent_id) : void 0;
      }
      const top = chain.find((x) => x.pinned_at !== null);
      if (top && top.id !== r.id) return this.rowToItem(top, byId);
      return node;
    }
    return node;
  }
  allItemDbs() {
    const dbs = [this.globalDb];
    for (const file of this.router.projectFiles()) {
      try {
        const db = this.router.projectDb(file, false);
        if (db) dbs.push(db);
      } catch {
      }
    }
    return dbs;
  }
  findItemQuiet(id) {
    if (!id) return null;
    for (const db of this.allItemDbs()) {
      const r = db.prepare(`SELECT * FROM items WHERE id = ?`).get(id);
      if (r) {
        const byId = /* @__PURE__ */ new Map();
        for (const n of this.allNodesOfBoard(db, r.board_id)) byId.set(n.id, n);
        byId.set(r.id, r);
        return this.rowToItem(r, byId);
      }
    }
    return null;
  }
};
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
function statusLabel(status) {
  if (status === null || status === void 0) return "\u2014";
  return status;
}
function nodeBadge(it) {
  const pin = it.pinnedAt !== null ? "\u{1F4CC}" : "";
  const kind = it.kind === "task" ? `\u4EFB\u52A1/${statusLabel(it.status)}` : "\u4FE1\u606F";
  const progress = it.progress.total > 0 ? ` \u8FDB\u5EA6${it.progress.done}/${it.progress.total}` : "";
  return `${pin}[${kind}]${progress}`;
}
function itemLine(it, withBoard = false) {
  const tags = it.tags.length > 0 ? ` [${it.tags.join(",")}]` : "";
  const board = withBoard && it.boardName ? ` @${it.boardName}` : "";
  const depth = it.depth > 0 ? `${"  ".repeat(Math.min(it.depth, 6))}\u2514 ` : "";
  return `${depth}${it.id} ${nodeBadge(it)} ${it.title}${tags}${board} v${it.version}`;
}
function formatItemDetail(it) {
  const pin = it.pinnedAt !== null ? "\uFF08\u7F6E\u9876\uFF09" : "";
  const kindText = it.kind === "task" ? "\u4EFB\u52A1\u6761\u76EE" : "\u4FE1\u606F\u6761\u76EE";
  const statusText = it.kind === "task" ? `/${statusLabel(it.status)}` : "";
  const lines = [
    `#${it.id}${pin} [${kindText}${statusText}] ${it.title}`,
    `\u8DEF\u5F84\uFF1A${it.path.map((p) => p.title).join(" \u203A ") || it.title}`,
    `\u770B\u677F\uFF1A${it.boardName ?? it.boardId}${it.boardKind ? `\uFF08${it.boardKind === "shared" ? "\u5171\u4EAB\u677F" : "\u4E3B\u770B\u677F"}\uFF09` : ""}\uFF5CparentId: ${it.parentId ?? "\uFF08\u6839/\u4E3B\u9898\uFF09"}\uFF5CrootId: ${it.rootId}\uFF5Cversion: ${it.version}${it.archivedAt !== null ? "\uFF5C\u5DF2\u5F52\u6863" : ""}`,
    `fieldVersions\uFF1A${JSON.stringify(it.fieldVersions)}\uFF08\u5B9A\u5411\u66F4\u65B0\u65F6\u4F20 base\uFF09`,
    `\u5B50\u6811\uFF1A\u4EFB\u52A1\u8FDB\u5EA6 ${it.progress.done}/${it.progress.total}${it.progress.doing > 0 ? `\uFF08\u8FDB\u884C\u4E2D ${it.progress.doing}\uFF09` : ""}\uFF5C\u672A\u5B8C\u6210\u4EFB\u52A1 ${it.progress.pending}`,
    `\u6807\u7B7E\uFF1A${it.tags.length > 0 ? it.tags.join("\u3001") : "\u2014"}`,
    `\u6765\u6E90\uFF1A${it.createdWorkspace ?? "\u2014"}${it.createdSession ? ` \xB7 \u4F1A\u8BDD ${it.createdSession}` : ""}\uFF5C\u521B\u5EFA\u8005\uFF1A${it.createdBy}\uFF5C\u66F4\u65B0\u4E8E\uFF1A${new Date(it.updatedAt).toLocaleString("zh-CN", { hour12: false })}`
  ];
  if (Object.keys(it.refs ?? {}).length > 0) lines.push(`refs\uFF1A${JSON.stringify(it.refs)}`);
  if (it.body.trim().length > 0) lines.push("", it.body);
  return lines.join("\n");
}
function formatHistory(r) {
  const val = (v) => {
    if (v === null || v === void 0) return "\u2014";
    const s = typeof v === "string" ? v : JSON.stringify(v);
    return s.length > 120 ? s.slice(0, 120) + "\u2026" : s;
  };
  return `- #${r.id} ${new Date(r.at).toLocaleString("zh-CN", { hour12: false })} ${r.op}${r.field ? `\uFF08${r.field}\uFF09` : ""} @${r.by}${r.session ? ` \xB7 ${r.session.slice(0, 8)}` : ""}\uFF1A${val(r.oldValue)} \u2192 ${val(r.newValue)}${r.note ? `\uFF5C${r.note}` : ""} [${r.itemId}]`;
}
function registerWuguTools(service, register, resolveSessionWorkspace) {
  const disposers = [];
  const wsOf = (exec) => {
    const { sessionId, cwd } = ctxOf(exec);
    if (!service) return "";
    return resolveSessionWorkspace(sessionId, cwd);
  };
  const actorOf2 = (exec) => {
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
  const withA = (exec, fn) => {
    const a = actorOf2(exec);
    return service.withActor(a, fn);
  };
  add({
    name: "wugu_boards",
    description: "\u5217\u51FA\u5F53\u524D\u5DE5\u4F5C\u533A\u53EF\u7528\u7684\u770B\u677F\uFF08\u4E3B\u770B\u677F\u4E0E\u7528\u6237\u6307\u5B9A\u7ED9\u672C\u5DE5\u4F5C\u533A\u7684\u5171\u4EAB\u677F\uFF09\uFF0C\u542B\u8282\u70B9\u7EDF\u8BA1\uFF08\u6D3B\u8DC3/\u7F6E\u9876/\u5F52\u6863/\u5B8C\u6210\u4EFB\u52A1\uFF09\u4E0E\u5F52\u6863\u72B6\u6001\u3002\u4E0D\u8FD4\u56DE\u6761\u76EE\u6B63\u6587\u3002",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        includeArchived: { type: "boolean", description: "\u662F\u5426\u5305\u542B\u5DF2\u5F52\u6863\u7684\u5171\u4EAB\u677F\uFF08\u9ED8\u8BA4 false\uFF09" }
      }
    },
    output: { schema: { type: "string" }, render: (_a, value) => [{ type: "text", text: String(value ?? "") }] },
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
        return `- ${b.id} ${b.name}\uFF08${kind}${members}${arch}\uFF09\uFF1A\u6D3B\u8DC3\u8282\u70B9 ${b.stats.active}\uFF0C\u7F6E\u9876 ${b.stats.pinned}\uFF0C\u5B8C\u6210\u4EFB\u52A1 ${b.stats.terminal}\uFF0C\u5F52\u6863 ${b.stats.archived}`;
      });
      return `\u5F53\u524D\u5DE5\u4F5C\u533A\u53EF\u7528\u770B\u677F\uFF1A
${lines.join("\n")}
\u9ED8\u8BA4\u5199\u5165/\u8BFB\u53D6\u76EE\u6807\u662F\u4E0D\u5E26 board \u53C2\u6570\u7684\u201C\u4E3B\u770B\u677F\u201D\uFF1B\u5171\u4EAB\u677F\u9700\u5728\u8C03\u7528\u4E2D\u4F20 board\u3002\u7528 wugu_read \u67E5\u770B\u8282\u70B9\uFF1B\u65B0\u5EFA\u4E3B\u9898\u7528 wugu_add\uFF08\u4E0D\u4F20 parentId\uFF09\uFF0C\u65B0\u5EFA\u5B50\u6761\u76EE\u4F20 parentId\u3002`;
    }
  });
  add({
    name: "wugu_read",
    description: "\u8BFB\u53D6\u5F53\u524D\u5DE5\u4F5C\u533A\u53EF\u89C1\u7684\u770B\u677F\u8282\u70B9\uFF1A\u4F20 id \u8BFB\u8282\u70B9\u8BE6\u60C5\uFF08\u542B\u5B8C\u6574\u6B63\u6587\u3001\u5C42\u7EA7\u8DEF\u5F84\u3001\u5B50\u6811\u4EFB\u52A1\u8FDB\u5EA6\u3001version \u4E0E fieldVersions\uFF09\uFF1B\u6216\u4F20 board\uFF08\u9ED8\u8BA4\u4E3B\u770B\u677F\uFF09\u5217\u51FA\u8BE5\u677F\u8282\u70B9\uFF08\u53EF\u4F20 rootId \u53D6\u6574\u68F5\u4E3B\u9898\uFF0C\u6216 parentId \u53D6\u8BE5\u7236\u8282\u70B9\u7684\u76F4\u63A5\u5B50\u6761\u76EE\uFF1B\u53EF\u6309 kind/status/tag/query/pinned \u8FC7\u6EE4\uFF09\u3002",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        id: { type: "string", description: "\u8282\u70B9 id\uFF0C\u4F8B\u5982 KB-a1b2c3" },
        board: { type: "string", description: "\u770B\u677F id \u6216\u540D\u79F0\uFF08\u7F3A\u7701=\u5F53\u524D\u5DE5\u4F5C\u533A\u4E3B\u770B\u677F\uFF09" },
        rootId: { type: "string", description: "\u53EA\u8FD4\u56DE\u8BE5\u4E3B\u9898\uFF08\u6839\u8282\u70B9\uFF09\u7684\u6574\u68F5\u53EF\u89C1\u5B50\u6811" },
        parentId: { type: "string", description: "\u53EA\u8FD4\u56DE\u8BE5\u8282\u70B9\u7684\u76F4\u63A5\u5B50\u8282\u70B9" },
        pinned: { type: "boolean", description: "\u53EA\u8FD4\u56DE\u7F6E\u9876\uFF08true\uFF09\u6216\u672A\u7F6E\u9876\uFF08false\uFF09\u7684\u8282\u70B9" },
        kind: { type: "string", enum: ["info", "task"], description: "\u6761\u76EE\u7C7B\u578B\uFF1Ainfo=\u4FE1\u606F\u6761\u76EE\uFF1Btask=\u4EFB\u52A1\u6761\u76EE" },
        status: { type: "string", enum: ["todo", "doing", "done"] },
        tag: { type: "string" },
        query: { type: "string", description: "\u6309\u6807\u9898/\u6B63\u6587/\u6807\u7B7E\u505A\u6587\u5B57\u5305\u542B\u641C\u7D22" },
        includeArchived: { type: "boolean", description: "\u662F\u5426\u5305\u542B\u5DF2\u5F52\u6863\u8282\u70B9\uFF08\u9ED8\u8BA4 false\uFF09" },
        includeTerminal: { type: "boolean", description: "\u5217\u8868\u662F\u5426\u5305\u542B\u5DF2\u5B8C\u6210\u4EFB\u52A1 done\uFF08\u9ED8\u8BA4 false\uFF09" },
        limit: { type: "integer", description: "\u6700\u591A\u8FD4\u56DE\u6761\u6570\uFF08\u9ED8\u8BA4 20\uFF0C\u4E0A\u9650 100\uFF09" }
      }
    },
    output: { schema: { type: "string" }, render: (_a, value) => [{ type: "text", text: String(value ?? "") }] },
    async execute(args, exec) {
      const hint = disabledHint(exec);
      if (hint !== null) return hint;
      const workspaceId = wsOf(exec);
      return withA(exec, () => {
        if (args.id) {
          const it = service.getNode(workspaceId, args.id, { includeArchived: args.includeArchived === true });
          return formatItemDetail(it);
        }
        const limit = Math.min(Math.max(1, Number(args.limit ?? 20) || 20), 100);
        const res = service.listItems(workspaceId, {
          boardRef: args.board,
          rootId: args.rootId,
          parentId: args.parentId,
          kind: args.kind,
          status: args.status,
          tag: args.tag,
          query: args.query,
          pinned: args.pinned,
          includeArchived: args.includeArchived,
          includeTerminal: args.includeTerminal,
          limit
        });
        if (res.items.length === 0) return `\u6CA1\u6709\u5339\u914D\u7684\u8282\u70B9\uFF08\u5F53\u524D\u677F\u8FC7\u6EE4\u540E\u4E3A 0\uFF09\u3002`;
        const lines = res.items.map((it) => itemLine(it, true));
        const more = res.total > res.items.length ? `
\u2026\u5171 ${res.total} \u4E2A\u8282\u70B9\uFF0C\u4EC5\u663E\u793A\u524D ${res.items.length} \u4E2A\uFF1B\u53EF\u7528 query/kind/status/tag \u8FC7\u6EE4\u6216\u8C03\u5927 limit\uFF08\u4E0A\u9650 100\uFF09\u3002` : "";
        return `\u5171 ${res.total} \u4E2A\u8282\u70B9\uFF1A
${lines.join("\n")}${more}`;
      });
    }
  });
  add({
    name: "wugu_children",
    description: "\u5217\u51FA\u67D0\u8282\u70B9\u7684\u76F4\u63A5\u5B50\u6761\u76EE\uFF08\u5206\u9875\uFF1B\u4E0D\u9012\u5F52\uFF09\u3002\u540C\u7EA7\u987A\u5E8F\u6309\u5F53\u524D\u5C55\u793A\u987A\u5E8F\uFF1A\u7F6E\u9876\u5B50\u6761\u76EE\u5728\u524D\uFF0C\u65B0\u5B50\u6761\u76EE\u653E\u672B\u5C3E\u3002",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["parentId"],
      properties: {
        parentId: { type: "string", description: "\u7236\u8282\u70B9 id\uFF08\u4E3B\u9898\u6216\u4EFB\u610F\u5B50\u6761\u76EE\uFF09" },
        includeArchived: { type: "boolean", description: "\u662F\u5426\u5305\u542B\u5DF2\u5F52\u6863\u5B50\u6761\u76EE\uFF08\u9ED8\u8BA4 false\uFF09" },
        limit: { type: "integer", description: "\u6BCF\u9875\u6761\u6570\uFF08\u9ED8\u8BA4 50\uFF0C\u4E0A\u9650 100\uFF09" },
        offset: { type: "integer", description: "\u5206\u9875\u504F\u79FB\uFF08\u4ECE 0 \u5F00\u59CB\uFF1B\u4E0A\u4E00\u9875\u8FD4\u56DE\u7684 nextOffset\uFF09" }
      }
    },
    output: { schema: { type: "string" }, render: (_a, value) => [{ type: "text", text: String(value ?? "") }] },
    async execute(args, exec) {
      const hint = disabledHint(exec);
      if (hint !== null) return hint;
      const workspaceId = wsOf(exec);
      return withA(exec, () => {
        const res = service.listChildren(workspaceId, args.parentId, { includeArchived: args.includeArchived === true, limit: args.limit, offset: args.offset });
        if (res.total === 0) return `\u8282\u70B9 ${args.parentId} \u6CA1\u6709\u5B50\u6761\u76EE\u3002`;
        const lines = res.children.map((it) => itemLine(it));
        const paging = res.nextOffset !== null ? `
\uFF08\u4E0B\u4E00\u9875\uFF1Aoffset=${res.nextOffset}\uFF0C\u5171 ${res.total} \u6761\uFF09` : `
\uFF08\u5171 ${res.total} \u6761\uFF0C\u5DF2\u5217\u5B8C\uFF09`;
        return `\u8282\u70B9 ${args.parentId} \u7684\u76F4\u63A5\u5B50\u6761\u76EE\uFF08\u6309\u5C55\u793A\u987A\u5E8F\uFF1B\u7F6E\u9876\u5728\u524D\u3001\u65B0\u6761\u76EE\u5728\u672B\u5C3E\uFF09\uFF1A
${lines.join("\n")}${paging}`;
      });
    }
  });
  add({
    name: "wugu_add",
    description: "\u65B0\u5EFA\u8282\u70B9\uFF08\u9ED8\u8BA4\u4E3B\u770B\u677F\uFF09\uFF1A\u4E0D\u4F20 parentId = \u65B0\u5EFA\u4E3B\u9898\uFF08\u6839\uFF09\uFF1B\u4F20 parentId = \u6302\u5230\u8BE5\u8282\u70B9\u4E0B\u4F5C\u4E3A\u5B50\u6761\u76EE\uFF08\u653E\u5728\u540C\u7EA7\u672B\u5C3E\uFF09\u3002kind=task \u4E3A\u4EFB\u52A1\u6761\u76EE\uFF08\u5E26\u72B6\u6001 todo/doing/done\uFF09\uFF0Ckind=info \u4E3A\u4FE1\u606F\u6761\u76EE\uFF08\u65E0\u72B6\u6001\uFF09\u3002\u4E00\u6761\u4E00\u4E8B\uFF1A\u6807\u9898\u81EA\u660E\uFF0C\u6B63\u6587\u7ED9\u8DB3\u7EC6\u8282\uFF0Ctags \u5199\u51C6\u5173\u952E\u8BCD\u3002",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["title"],
      properties: {
        parentId: { type: "string", description: "\u7236\u8282\u70B9 id\uFF1B\u7701\u7565/\u7A7A=\u65B0\u5EFA\u4E3B\u9898\uFF08\u6839\uFF09" },
        kind: { type: "string", enum: ["info", "task"], description: "\u6761\u76EE\u7C7B\u578B\uFF1Ainfo=\u4FE1\u606F\u6761\u76EE\uFF08\u65E0\u72B6\u6001\uFF0C\u9ED8\u8BA4\uFF09\uFF1Btask=\u4EFB\u52A1\u6761\u76EE" },
        title: { type: "string", description: "\u4E00\u53E5\u8BDD\u6807\u9898\uFF08\u2264200 \u5B57\uFF0C\u72EC\u7ACB\u53EF\u8BFB\uFF09" },
        body: { type: "string", description: "Markdown \u6B63\u6587\uFF1A\u7EC6\u8282\u3001\u8FDB\u5C55\u3001\u51B3\u7B56\u7406\u7531\u7B49" },
        status: { type: "string", enum: ["todo", "doing", "done"], description: "\u4EC5\u4EFB\u52A1\u6761\u76EE\uFF1A\u7F3A\u7701 todo" },
        tags: { type: "array", items: { type: "string" }, description: "\u5173\u952E\u8BCD\u6570\u7EC4\uFF08\u4F9B\u61D2\u6CE8\u5165\u5339\u914D\u4E0E\u68C0\u7D22\uFF09" },
        pinned: { type: "boolean", description: "\u662F\u5426\u7F6E\u9876\uFF08\u9ED8\u8BA4 false\uFF09\uFF1B\u7F6E\u9876\u4F1A\u5728\u7236\u6761\u76EE\u4E0B\u6392\u6700\u524D\u5E76\u5411\u76F8\u5173\u4F1A\u8BDD\u53D1\u51FA\u6781\u77ED\u53D8\u66F4\u63D0\u793A" },
        board: { type: "string", description: "\u76EE\u6807\u770B\u677F id \u6216\u540D\u79F0\uFF1B\u7F3A\u7701=\u5F53\u524D\u5DE5\u4F5C\u533A\u4E3B\u770B\u677F" },
        refs: { type: "object", description: "\u53EF\u9009\u5F15\u7528\uFF1A\u76F8\u5173\u6587\u4EF6\u8DEF\u5F84/\u6D88\u606F/\u6761\u76EE id \u7B49\uFF08\u81EA\u7531\u7ED3\u6784 JSON\uFF09" }
      }
    },
    output: { schema: { type: "string" }, render: (_a, value) => [{ type: "text", text: String(value ?? "") }] },
    async execute(args, exec) {
      const hint = disabledHint(exec);
      if (hint !== null) return hint;
      const workspaceId = wsOf(exec);
      return withA(exec, () => {
        const it = service.addNode(workspaceId, {
          boardRef: args.board,
          parentId: args.parentId ?? null,
          kind: args.kind,
          title: args.title,
          body: args.body,
          status: args.status,
          tags: args.tags,
          pinned: args.pinned,
          refs: args.refs
        });
        return `${args.parentId ? "\u5DF2\u65B0\u589E\u5B50\u6761\u76EE" : "\u5DF2\u65B0\u589E\u4E3B\u9898"}\uFF1A
${formatItemDetail(it)}`;
      });
    }
  });
  add({
    name: "wugu_update",
    description: "\u5B9A\u5411\u66F4\u65B0\u5F53\u524D\u5DE5\u4F5C\u533A\u53EF\u89C1\u7684\u8282\u70B9\uFF08\u53EA\u63D0\u4EA4\u8981\u6539\u7684\u5B57\u6BB5\uFF09\uFF1Atitle/body\uFF08\u5168\u6587\u66FF\u6362\uFF09/append\uFF08\u8FFD\u52A0\u6B63\u6587\uFF09/tags/kind/refs/status/pinned\u3002\u5E26 version \u505A\u6574\u884C\u4E50\u89C2\u6821\u9A8C\uFF1B\u6216\u5E26 base\uFF08\u8BFB\u53D6\u65F6 fieldVersions \u7684\u5B50\u96C6\uFF1Acontent/meta/status/pinned\uFF09\u505A\u5B57\u6BB5\u7EA7\u6821\u9A8C\u2014\u2014\u522B\u7684\u4F1A\u8BDD\u6539\u4E86\u5176\u5B83\u5B57\u6BB5\u4E0D\u4F1A\u51B2\u7A81\u3002\u51B2\u7A81\u65F6\u8FD4\u56DE\u6700\u65B0\u5185\u5BB9\uFF0C\u8BF7\u5408\u5E76\u540E\u91CD\u8BD5\u3002",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["id"],
      properties: {
        id: { type: "string" },
        title: { type: "string" },
        body: { type: "string", description: "\u5168\u6587\u66FF\u6362\u6B63\u6587\uFF08\u4E0E append \u4E8C\u9009\u4E00\uFF09" },
        append: { type: "string", description: "\u8FFD\u52A0\u5230\u6B63\u6587\u672B\u5C3E\uFF08\u4E8B\u52A1\u5185\u8BFB\u6700\u65B0\u6B63\u6587\uFF0C\u6C38\u4E0D\u8986\u76D6\u5148\u524D\u5199\u5165\uFF09" },
        tags: { type: "array", items: { type: "string" } },
        kind: { type: "string", enum: ["info", "task"], description: "\u4FEE\u6539\u8282\u70B9\u7C7B\u578B\uFF08info\u2194task\uFF09\uFF1Binfo\u2192task \u9ED8\u8BA4 todo\uFF0Ctask\u2192info \u6E05\u7A7A\u72B6\u6001" },
        status: { type: "string", enum: ["todo", "doing", "done"], description: "\u4EFB\u52A1\u72B6\u6001\uFF08\u4E5F\u53EF\u7528 wugu_status\uFF09" },
        pinned: { type: "boolean", description: "true=\u7F6E\u9876\uFF0Cfalse=\u53D6\u6D88\u7F6E\u9876\uFF08\u4E5F\u53EF\u7528 wugu_pin\uFF09" },
        refs: { type: "object" },
        version: { type: "integer", description: "\u6574\u884C\u4E50\u89C2\u9501\uFF1A\u8BFB\u53D6\u65F6\u7684 version\uFF08\u63A8\u8350\u5E26\uFF09" },
        base: { type: "object", description: "\u5B57\u6BB5\u7EA7\u4E50\u89C2\u9501\uFF1A\u8BFB\u53D6\u65F6\u7684 fieldVersions \u5B50\u96C6\uFF08\u5982 {content: 2, status: 1}\uFF09", additionalProperties: { type: "integer" } },
        mode: { type: "string", enum: ["atomic", "merge-ok"], description: "\u5B57\u6BB5\u51B2\u7A81\u65F6\uFF1Aatomic\uFF08\u9ED8\u8BA4\uFF09\u6574\u6B21\u4E0D\u5199\uFF1Bmerge-ok \u4E0D\u51B2\u7A81\u5B57\u6BB5\u7167\u5E38\u843D\u5E93" }
      }
    },
    output: { schema: { type: "string" }, render: (_a, value) => [{ type: "text", text: String(value ?? "") }] },
    async execute(args, exec) {
      const hint = disabledHint(exec);
      if (hint !== null) return hint;
      const workspaceId = wsOf(exec);
      try {
        return withA(exec, () => {
          const it = service.updateNode(workspaceId, {
            id: args.id,
            title: args.title,
            body: args.body,
            append: args.append,
            tags: args.tags,
            kind: args.kind,
            status: args.status,
            pinned: args.pinned,
            refs: args.refs,
            version: args.version,
            base: args.base,
            mode: args.mode
          });
          return `\u5DF2\u66F4\u65B0\u8282\u70B9\uFF1A
${formatItemDetail(it)}`;
        });
      } catch (e) {
        if (e instanceof WuguError && e.code === "conflict") {
          const latest = e.extra.latest;
          const parts = [`\u66F4\u65B0\u51B2\u7A81\uFF08conflict\uFF09\uFF1A${e.message}`];
          if (e.extra.conflicts) parts.push(`\u51B2\u7A81\u5B57\u6BB5\uFF1A${e.extra.conflicts.map((c) => `${c.field}\uFF08base=${c.baseVersion} \u2192 \u5F53\u524D=${c.currentVersion}\uFF09`).join("\uFF0C")}`);
          if (latest) parts.push(`\u6700\u65B0\u5185\u5BB9\uFF1A
${formatItemDetail(latest)}
\u8BF7\u5408\u5E76\u6539\u52A8\u540E\u91CD\u8BD5\uFF08\u7528\u6700\u65B0 version=${latest.version}\uFF0C\u6216 base \u7528\u6700\u65B0 fieldVersions\uFF09\u3002`);
          return parts.join("\n");
        }
        throw e;
      }
    }
  });
  add({
    name: "wugu_status",
    description: "\u5207\u6362\u4EFB\u52A1\u6761\u76EE\uFF08kind=task\uFF09\u7684\u72B6\u6001\uFF1Atodo / doing / done\uFF0C\u53EF\u4EFB\u610F\u4E92\u5207\u3001\u4E0D\u7EA7\u8054\uFF1B\u53EA\u6539\u8BE5\u8282\u70B9\u81EA\u8EAB\u3002\u4FE1\u606F\u6761\u76EE\u8BF7\u5148\u7528 wugu_update \u628A kind \u6539\u4E3A task\u3002\u652F\u6301 expectedVersion / baseStatus \u4E50\u89C2\u6821\u9A8C\u3002",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["id", "status"],
      properties: {
        id: { type: "string" },
        status: { type: "string", enum: ["todo", "doing", "done"] },
        expectedVersion: { type: "integer", description: "\u53EF\u9009\uFF1A\u8BFB\u53D6\u65F6\u7684 version" },
        baseStatus: { type: "integer", description: "\u53EF\u9009\uFF1A\u8BFB\u53D6\u65F6\u7684 fieldVersions.status" }
      }
    },
    output: { schema: { type: "string" }, render: (_a, value) => [{ type: "text", text: String(value ?? "") }] },
    async execute(args, exec) {
      const hint = disabledHint(exec);
      if (hint !== null) return hint;
      const workspaceId = wsOf(exec);
      if (!TASK_STATUSES.includes(args.status)) throw new WuguError("bad-request", `\u4EFB\u52A1\u72B6\u6001 ${args.status} \u4E0D\u5408\u6CD5\uFF08\u53EF\u9009\uFF1Atodo/doing/done\uFF09`);
      try {
        return withA(exec, () => {
          const it = service.setStatus(workspaceId, args.id, args.status, { expectedVersion: args.expectedVersion, baseStatus: args.baseStatus });
          return `\u5DF2\u5207\u6362\u72B6\u6001\uFF1A${itemLine(it, true)}
${formatItemDetail(it)}`;
        });
      } catch (e) {
        if (e instanceof WuguError && e.code === "conflict") {
          const latest = e.extra.latest;
          return `\u72B6\u6001\u51B2\u7A81\uFF08conflict\uFF09\uFF1A${e.message}${latest ? `
\u6700\u65B0\uFF1A${itemLine(latest)}\uFF08\u7528\u6700\u65B0 version=${latest.version} / fieldVersions.status=${latest.fieldVersions.status} \u91CD\u8BD5\uFF09` : ""}`;
        }
        throw e;
      }
    }
  });
  add({
    name: "wugu_pin",
    description: "\u7F6E\u9876\u6216\u53D6\u6D88\u7F6E\u9876\u8282\u70B9\uFF08\u7F6E\u9876\u76F8\u5BF9\u7236\u6761\u76EE\uFF1A\u7F6E\u9876\u8282\u70B9\u6392\u5728\u5176\u7236\u7684\u76F4\u63A5\u5B50\u6761\u76EE\u6700\u524D\uFF1B\u4E3B\u9898\u7F6E\u9876\u5219\u5728\u770B\u677F\u9876\u5C42\u7F6E\u9876\u533A\uFF09\u3002\u7F6E\u9876/\u53D6\u6D88\u7F6E\u9876\u4F1A\u5411\u76F8\u5173\u4F1A\u8BDD\u53D1\u51FA\u6781\u77ED\u53D8\u66F4\u63D0\u793A\uFF08\u53EA\u542B\u6570\u91CF+id\uFF09\u3002",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["id", "pinned"],
      properties: {
        id: { type: "string" },
        pinned: { type: "boolean", description: "true=\u7F6E\u9876\uFF0Cfalse=\u53D6\u6D88\u7F6E\u9876" },
        expectedVersion: { type: "integer", description: "\u53EF\u9009\uFF1A\u8BFB\u53D6\u65F6\u7684 version" }
      }
    },
    output: { schema: { type: "string" }, render: (_a, value) => [{ type: "text", text: String(value ?? "") }] },
    async execute(args, exec) {
      const hint = disabledHint(exec);
      if (hint !== null) return hint;
      const workspaceId = wsOf(exec);
      try {
        return withA(exec, () => {
          const it = service.pinNode(workspaceId, args.id, args.pinned === true, { expectedVersion: args.expectedVersion });
          return `${args.pinned ? "\u5DF2\u7F6E\u9876" : "\u5DF2\u53D6\u6D88\u7F6E\u9876"}\uFF1A${itemLine(it, true)}
${formatItemDetail(it)}`;
        });
      } catch (e) {
        if (e instanceof WuguError && e.code === "conflict") {
          const latest = e.extra.latest;
          return `\u7F6E\u9876\u64CD\u4F5C\u51B2\u7A81\uFF08conflict\uFF09\uFF1A${e.message}${latest ? `
\u6700\u65B0\uFF1A${itemLine(latest)}\uFF08version=${latest.version}\uFF09\uFF0C\u8BF7\u8BFB\u53D6\u540E\u91CD\u8BD5` : ""}`;
        }
        throw e;
      }
    }
  });
  add({
    name: "wugu_move",
    description: "\u79FB\u52A8\u8282\u70B9\u6216\u8C03\u6574\u540C\u7EA7\u6392\u5E8F\uFF08\u53EA\u652F\u6301\u540C\u677F\u79FB\u52A8\uFF1B\u4E0D\u8BBE\u5C42\u6570\u4E0A\u9650\uFF1B\u4E0D\u80FD\u6210\u73AF\uFF09\u3002\u4F20 parentId \u6362\u7236\uFF08\u5B50\u6761\u76EE\u6362\u5230\u540C\u677F\u53E6\u4E00\u8282\u70B9\u4E0B\uFF1B\u6839\u4E3B\u9898\u4E0D\u80FD\u6362\u7236\uFF09\uFF1B\u4F20 index\uFF080=\u540C\u7EA7\u6700\u524D\uFF0C\u7701\u7565=\u76EE\u6807\u7236\u540C\u7EA7\u672B\u5C3E\uFF09\u6216 sortOrder \u6307\u5B9A\u4F4D\u7F6E\uFF1B\u540C\u7EA7\u7F6E\u9876\u6761\u76EE\u59CB\u7EC8\u6392\u5728\u524D\u3002",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["id"],
      properties: {
        id: { type: "string" },
        parentId: { type: "string", description: "\u65B0\u7236\u8282\u70B9 id\uFF08\u540C\u677F\uFF1B\u5B50\u6761\u76EE\u4E0D\u80FD\u79FB\u5230\u9876\u5C42\uFF09" },
        index: { type: "integer", description: "\u76EE\u6807\u4F4D\u7F6E\u7D22\u5F15\uFF080=\u540C\u7EA7\u6700\u524D\uFF1B\u7701\u7565=\u672B\u5C3E\uFF09" },
        sortOrder: { type: "integer", description: "\u76F4\u63A5\u6307\u5B9A\u6392\u5E8F\u503C\uFF08\u8D8A\u5927\u8D8A\u524D\uFF1B\u4E0E index \u4E8C\u9009\u4E00\uFF09" },
        expectedVersion: { type: "integer", description: "\u53EF\u9009\uFF1A\u8BFB\u53D6\u65F6\u7684 version" },
        basePlace: { type: "integer", description: "\u53EF\u9009\uFF1A\u8BFB\u53D6\u65F6\u7684 fieldVersions.place" }
      }
    },
    output: { schema: { type: "string" }, render: (_a, value) => [{ type: "text", text: String(value ?? "") }] },
    async execute(args, exec) {
      const hint = disabledHint(exec);
      if (hint !== null) return hint;
      const workspaceId = wsOf(exec);
      try {
        return withA(exec, () => {
          const it = service.moveNode(workspaceId, {
            id: args.id,
            parentId: args.parentId,
            index: args.index,
            sortOrder: args.sortOrder,
            expectedVersion: args.expectedVersion,
            basePlace: args.basePlace
          });
          return `${it.moved ? "\u5DF2\u79FB\u52A8" : "\u4F4D\u7F6E\u672A\u53D8"}\uFF1A${itemLine(it, true)}
\u8DEF\u5F84\uFF1A${it.path.map((p) => p.title).join(" \u203A ")}\uFF08version=${it.version}\uFF0Cplace=${it.fieldVersions.place}\uFF09`;
        });
      } catch (e) {
        if (e instanceof WuguError && e.code === "conflict") {
          const latest = e.extra.latest;
          return `\u79FB\u52A8\u51B2\u7A81\uFF08conflict\uFF09\uFF1A${e.message}${latest ? `
\u6700\u65B0\uFF1A${itemLine(latest)}\uFF08version=${latest.version}\uFF09` : ""}`;
        }
        throw e;
      }
    }
  });
  add({
    name: "wugu_archive",
    description: "\u5F52\u6863\uFF08\u5B58\u6863\uFF09\u6216\u6062\u590D\u8282\u70B9\uFF08\u4EFB\u610F\u8282\u70B9\u542B\u4E3B\u9898\uFF09\u3002\u5F52\u6863\u53EA\u5199\u8BE5\u8282\u70B9\u81EA\u8EAB\u7684\u5F52\u6863\u4F4D\uFF1A\u5176\u540E\u4EE3\u5168\u90E8\u6298\u53E0\u4E0D\u53EF\u89C1\u3001\u4E0D\u53EF\u5199\uFF0C\u76F4\u5230\u6062\u590D\uFF1B\u6062\u590D\u53EA\u6E05\u8BE5\u8282\u70B9\u81EA\u8EAB\u7684\u5F52\u6863\u4F4D\uFF0C\u66FE\u88AB\u5355\u72EC\u5F52\u6863\u7684\u540E\u4EE3\u4FDD\u6301\u5F52\u6863\u3002\u5F52\u6863\u8282\u70B9\u4E0D\u53C2\u4E0E\u61D2\u6CE8\u5165\u4E0E\u9ED8\u8BA4\u5217\u8868\uFF0C\u4F46\u4FDD\u7559\u6570\u636E\u4E0E\u5386\u53F2\u3002",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["id"],
      properties: {
        id: { type: "string" },
        restore: { type: "boolean", description: "true=\u6062\u590D\u5DF2\u5F52\u6863\u8282\u70B9\uFF08\u9ED8\u8BA4 false=\u5F52\u6863\uFF09" },
        version: { type: "integer", description: "\u53EF\u9009\uFF1A\u8BFB\u53D6\u65F6\u7684 version\uFF08\u4E50\u89C2\u6821\u9A8C\uFF1B\u4E0D\u5339\u914D\u8FD4\u56DE conflict\uFF09" }
      }
    },
    output: { schema: { type: "string" }, render: (_a, value) => [{ type: "text", text: String(value ?? "") }] },
    async execute(args, exec) {
      const hint = disabledHint(exec);
      if (hint !== null) return hint;
      const workspaceId = wsOf(exec);
      try {
        return withA(exec, () => {
          const it = service.archiveNode(workspaceId, args.id, args.restore === true, { version: args.version });
          const extra = args.restore === true ? `${it.revealedIds && it.revealedIds.length > 0 ? `
\u91CD\u65B0\u53EF\u89C1\u7684\u540E\u4EE3\uFF1A${it.revealedIds.length} \u4E2A\uFF08${it.revealedIds.slice(0, 10).join("\u3001")}${it.revealedIds.length > 10 ? "\u2026" : ""}\uFF09` : ""}${it.stillArchivedIds && it.stillArchivedIds.length > 0 ? `
\u4ECD\u4FDD\u6301\u5F52\u6863\u7684\u540E\u4EE3\uFF1A${it.stillArchivedIds.length} \u4E2A` : ""}` : `${it.foldedIds && it.foldedIds.length > 0 ? `
\u88AB\u6298\u53E0\u7684\u540E\u4EE3\uFF1A${it.foldedIds.length} \u4E2A\uFF08\u6062\u590D\u8BE5\u8282\u70B9\u5373\u53EF\u91CD\u65B0\u663E\u793A\uFF09` : ""}`;
          return `${args.restore === true ? "\u5DF2\u6062\u590D" : "\u5DF2\u5F52\u6863"}\u8282\u70B9\uFF1A${itemLine(it, true)}${extra}`;
        });
      } catch (e) {
        if (e instanceof WuguError && e.code === "conflict") {
          const latest = e.extra.latest;
          return `\u5F52\u6863\u64CD\u4F5C\u51B2\u7A81\uFF08conflict\uFF09\uFF1A${e.message}${latest ? `
\u6700\u65B0\uFF1A${itemLine(latest)}\uFF08version=${latest.version}\uFF09` : ""}`;
        }
        throw e;
      }
    }
  });
  add({
    name: "wugu_history",
    description: "\u5206\u9875\u67E5\u770B\u5F53\u524D\u5DE5\u4F5C\u533A\u53EF\u7528\u677F\u5185\u7684\u64CD\u4F5C\u5386\u53F2\uFF08history_log\uFF1A\u521B\u5EFA\u3001\u4FEE\u6539\u3001\u72B6\u6001\u5207\u6362\u3001\u7F6E\u9876\u3001\u79FB\u52A8\u3001\u5F52\u6863/\u6062\u590D\u3001\u7269\u7406\u5220\u9664\u7B49\u6240\u6709\u64CD\u4F5C\uFF0C\u65B0\u2192\u65E7\u6392\u5E8F\uFF09\u3002\u53EF\u4F20 id \u770B\u67D0\u8282\u70B9\u3001rootId \u770B\u6574\u68F5\u4E3B\u9898\u3001op/field/by \u8FC7\u6EE4\uFF1B\u7FFB\u9875\u7528\u4E0A\u4E00\u9875\u8FD4\u56DE\u7684 nextCursor\u3002",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        id: { type: "string", description: "\u53EA\u770B\u67D0\u8282\u70B9\u7684\u5386\u53F2\uFF08\u8282\u70B9\u53EF\u5DF2\u88AB\u5220\u9664\uFF09" },
        rootId: { type: "string", description: "\u53EA\u770B\u67D0\u4E3B\u9898\u6574\u68F5\u6811\u7684\u5386\u53F2\uFF08\u542B\u4E3B\u9898\u521B\u5EFA\u8BB0\u5F55\uFF09" },
        board: { type: "string", description: "\u9650\u5B9A\u67D0\u770B\u677F id \u6216\u540D\u79F0" },
        op: { type: "string", description: "\u64CD\u4F5C\u7C7B\u578B\uFF1Acreate/update/status/pin/move/archive/restore/delete" },
        field: { type: "string", description: "\u5B57\u6BB5\u8FC7\u6EE4\uFF08\u5982 title/body/status/pinned/parentId\uFF09" },
        by: { type: "string", description: "\u64CD\u4F5C\u8005\u8FC7\u6EE4\uFF08user \u6216 session:<id>\uFF09" },
        limit: { type: "integer", description: "\u6BCF\u9875\u6761\u6570\uFF08\u9ED8\u8BA4 20\uFF0C\u4E0A\u9650 100\uFF09" },
        cursor: { type: "string", description: "\u4E0A\u4E00\u9875\u8FD4\u56DE\u7684 nextCursor" }
      }
    },
    output: { schema: { type: "string" }, render: (_a, value) => [{ type: "text", text: String(value ?? "") }] },
    async execute(args, exec) {
      const hint = disabledHint(exec);
      if (hint !== null) return hint;
      const workspaceId = wsOf(exec);
      return withA(exec, () => {
        const page = service.queryHistory(workspaceId, {
          id: args.id,
          rootId: args.rootId,
          board: args.board,
          op: args.op,
          field: args.field,
          by: args.by,
          limit: args.limit,
          cursor: args.cursor
        });
        if (page.records.length === 0) return args.cursor ? "\u6CA1\u6709\u66F4\u591A\u5386\u53F2\u8BB0\u5F55\u4E86\u3002" : "\u6CA1\u6709\u5339\u914D\u7684\u5386\u53F2\u8BB0\u5F55\u3002";
        const lines = page.records.map((r) => formatHistory(r));
        const more = page.nextCursor ? `
\uFF08\u4E0B\u4E00\u9875\u8BF7\u4F20 cursor="${page.nextCursor}"\uFF09` : "\n\uFF08\u5DF2\u5230\u6700\u65E9\u8BB0\u5F55\uFF09";
        return `\u64CD\u4F5C\u5386\u53F2\uFF08\u5171\u663E\u793A\u672C\u9875 ${page.records.length} \u6761\uFF0C\u65B0\u2192\u65E7\uFF09\uFF1A
${lines.join("\n")}${more}`;
      });
    }
  });
  return disposers;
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
  const input = opts.maxEntries !== void 0 && opts.maxEntries > 0 ? items.slice(0, opts.maxEntries) : items;
  const pool = input.filter((it) => it.archivedAt === null && (opts.includeTerminal || !(it.kind === "task" && it.status === "done")));
  const scored = [];
  const textLower = userText.toLowerCase();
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
      if (tl.length >= 2 && textLower.includes(tl)) strong++;
    }
    const hits = tagHits + titleHits + strong;
    if (hits === 0) continue;
    const tagCount = Math.max(1, item.tags.length);
    const coverage = Math.min(1, strong / tagCount + tagHits / Math.max(1, tagGrams.size));
    const ageDays = Math.max(0, (now - item.updatedAt) / 864e5);
    const freshness = 1 / (1 + ageDays / 30);
    const pinnedWeight = item.pinnedAt !== null || (opts.pinSubtreeIds?.has(item.id) ?? false) ? opts.pinnedBoost : 1;
    const score = (hits + strong * 2) * (0.5 + coverage) * freshness * pinnedWeight;
    scored.push({ item, score });
  }
  scored.sort((a, b) => b.score - a.score || b.item.updatedAt - a.item.updatedAt);
  const chosen = [];
  const rootChosen = /* @__PURE__ */ new Set();
  const rootHit = new Set(scored.filter((s) => s.item.parentId === null).map((s) => s.item.id));
  for (const s of scored) {
    const rid = s.item.rootId;
    if (s.item.parentId === null) {
      if (chosen.length >= Math.max(0, opts.topK)) break;
      if (chosen.some((c) => c.item.id === rid)) continue;
      rootChosen.add(rid);
      chosen.push(s);
    } else {
      if (rootHit.has(rid) || rootChosen.has(rid)) continue;
      if (chosen.length >= Math.max(0, opts.topK)) break;
      if (chosen.some((c) => c.item.rootId === rid)) continue;
      chosen.push(s);
    }
  }
  return chosen;
}
function clipBodyFirstLine(body, maxChars) {
  const firstLine = (body.split(/\r?\n/).map((s) => s.trim()).find((s) => s.length > 0) ?? "").trim();
  if (firstLine.length <= maxChars) return firstLine;
  return firstLine.slice(0, maxChars) + "\u2026";
}
function formatLazySummary(item, maxChars, opts = { maxChars }) {
  const pin = item.pinnedAt !== null ? " \u{1F4CC}" : "";
  const tags = item.tags.length > 0 ? `
  \u6807\u7B7E: ${item.tags.join("\u3001")}` : "";
  const body = item.body.trim();
  const preview = body.length > 0 ? `
  ${clipBodyFirstLine(body, maxChars)}` : "";
  const progress = opts.progress ?? item.progress;
  const progressText = progress && progress.total > 0 ? ` \xB7 \u8FDB\u5EA6 ${progress.done}/${progress.total}${progress.pending > 0 && progress.done > 0 ? "\uFF08\u6709\u672A\u5B8C\u6210\uFF09" : ""}` : "";
  if (item.parentId === null) {
    const kindLabel3 = item.kind === "task" ? "\u4EFB\u52A1" : "\u4FE1\u606F";
    const count = opts.totalNodes !== void 0 ? ` \xB7 \u6761\u76EE ${opts.totalNodes}` : "";
    const statusText = item.kind === "task" && item.status ? `/${item.status}` : "";
    return `#${item.id}${pin} [\u4E3B\u9898/${kindLabel3}${statusText}] ${item.title}${count}${progressText}${tags}${preview}`;
  }
  const pathTitles = item.path.map((p) => p.title);
  const pathText = pathTitles.length > 1 ? pathTitles.slice(0, -1).join(" \u203A ") : "";
  const kindLabel2 = item.kind === "task" ? `\u4EFB\u52A1/${item.status ?? "todo"}` : "\u4FE1\u606F";
  const selfPart = `${pathText ? `${pathText} \u203A ` : ""}${item.title}`;
  return `#${item.id}${pin} [\u5B50\u6761\u76EE/${kindLabel2}] ${selfPart}${tags}${preview}`;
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
function kindLabel(item) {
  if (item.kind === "info") return "\u4FE1\u606F";
  return `\u4EFB\u52A1/${item.status ?? "todo"}`;
}
function pathString(item) {
  const titles = (item.path ?? []).map((p) => p.title);
  if (titles.length === 0) return item.title;
  return titles.join(" \u203A ");
}
function clipBody(body, maxChars) {
  if (body.length <= maxChars) return { text: body, clipped: false };
  return { text: body.slice(0, maxChars), clipped: true };
}
function formatQuoteDetail(item, maxChars) {
  const pin = item.pinnedAt !== null ? "\uFF08\u7F6E\u9876\uFF09" : "";
  const tags = item.tags.length > 0 ? item.tags.join("\u3001") : "\u2014";
  const bodyClip = clipBody(item.body, maxChars);
  const lines = [
    `#${item.id}${pin} [${kindLabel(item)}\uFF5C${item.kind === "info" ? "\u4FE1\u606F\u6761\u76EE" : "\u4EFB\u52A1\u6761\u76EE"}] ${item.title}`,
    `\u8DEF\u5F84\uFF1A${pathString(item)}`,
    `\u6807\u7B7E\uFF1A${tags}\uFF5C\u770B\u677F\uFF1A${item.boardName ?? item.boardId}\uFF5C\u521B\u5EFA\u4E8E\uFF1A${item.createdWorkspace ?? "\u2014"}${item.createdSession ? ` \xB7 \u4F1A\u8BDD ${shortSession(item.createdSession)}` : ""}`,
    `\u7248\u672C\uFF1Aversion=${item.version}\uFF5CfieldVersions\uFF1A${JSON.stringify(item.fieldVersions)}`
  ];
  if (item.parentId === null) lines.push(`\u5B50\u6761\u76EE\uFF1A\u53EF\u89C1\u5B50\u6811\u5171 ${countNodes(item)} \u4E2A\u8282\u70B9${item.progress.total > 0 ? `\uFF5C\u8FDB\u5EA6 ${item.progress.done}/${item.progress.total}` : ""}`);
  lines.push("", bodyClip.text || "\uFF08\u65E0\u6B63\u6587\uFF09");
  if (bodyClip.clipped) lines.push("", `\uFF08\u6B63\u6587\u5DF2\u622A\u65AD\uFF0C\u4EC5\u663E\u793A\u524D ${maxChars} \u5B57\uFF1B\u53EF\u7528 wugu_read(id="${item.id}") \u8BFB\u53D6\u5168\u6587\uFF09`);
  return lines.join("\n");
}
function countNodes(item) {
  return typeof item.totalNodes === "number" ? item.totalNodes : 1 + (item.path.length > 0 ? 0 : 0);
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
      const why = res.reason === "archived" ? "\u5DF2\u5F52\u6863" : res.reason === "not-visible" ? "\u4E0D\u5C5E\u4E8E\u5F53\u524D\u5DE5\u4F5C\u533A\u7684\u53EF\u7528\u677F" : "\u5DF2\u5220\u9664";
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
      lines.push(`- #${it.id} [${kindLabel(it)}] ${pathString(it)}`);
    }
    if (!pushPart(`quote-board:${bid}`, lines.join("\n"))) break;
  }
  if (parts.length === 0) return null;
  return { text: `\u3010\u770B\u677F\u5F15\u7528\u3011\u4EE5\u4E0B\u662F\u7528\u6237\u5728\u672C\u6D88\u606F\u4E2D\u663E\u5F0F\u5F15\u7528\u7684\u770B\u677F\u4FE1\u606F\uFF08\u6309\u9700\u66F4\u65B0\u65F6\u7528 wugu_update\uFF0C\u72B6\u6001\u7528 wugu_status\uFF09\uFF1A
${parts.join("\n\n")}`, sections };
}
function buildLazyBlock(userText, args) {
  const cfg = args.config.lazyInject;
  if (!cfg.enabled) return null;
  const items = args.service.activeItemsFor(args.workspaceId);
  const pinSubtreeIds = /* @__PURE__ */ new Set();
  for (const it of items) {
    if (it.pinnedAt !== null) for (const p of it.path) pinSubtreeIds.add(p.id);
  }
  const pool = cfg.maxEntries > 0 ? items.slice(0, cfg.maxEntries) : items;
  const hits = rankLazyCandidates(userText, pool, {
    topK: cfg.topK,
    pinnedBoost: cfg.pinnedBoost,
    includeTerminal: cfg.includeTerminal,
    delivered: args.service.deliveredOf(args.sessionId),
    maxEntries: cfg.maxEntries > 0 ? cfg.maxEntries : void 0,
    pinSubtreeIds
  });
  if (hits.length === 0) return null;
  const countByRoot = /* @__PURE__ */ new Map();
  for (const it of items) countByRoot.set(it.rootId, (countByRoot.get(it.rootId) ?? 0) + 1);
  const summarize = (it) => formatLazySummary(it, cfg.maxChars, {
    maxChars: cfg.maxChars,
    totalNodes: it.parentId === null ? countByRoot.get(it.id) ?? 1 : void 0,
    progress: it.parentId === null ? it.progress : void 0
  });
  const lines = hits.map((h) => summarize(h.item));
  const text = [
    `\u3010\u770B\u677F\u61D2\u6CE8\u5165\u3011\u4EE5\u4E0B\u770B\u677F\u6761\u76EE\u4E0E\u5F53\u524D\u6D88\u606F\u5173\u952E\u8BCD\u76F8\u5173\uFF08\u547D\u4E2D\u4E3B\u9898\u7ED9\u6807\u9898/\u7C7B\u578B/\u6761\u76EE\u6570\u4E0E\u6B63\u6587\uFF1B\u547D\u4E2D\u5B50\u6761\u76EE\u7ED9\u8DEF\u5F84\u4E0E\u6B63\u6587\uFF1B\u9700\u8981\u5B8C\u6574\u8BE6\u60C5\u8BF7\u7528 wugu_read(id)\uFF0C\u66F4\u65B0\u7528 wugu_update\uFF0C\u72B6\u6001\u7528 wugu_status\uFF0C\u5B50\u6761\u76EE\u7528 wugu_children\uFF09\uFF1A`,
    ...lines
  ].join("\n");
  return {
    text,
    ids: hits.map((h) => h.item.id),
    sections: hits.map((h) => ({ name: `lazy:${h.item.id}`, text: summarize(h.item) }))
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
- \u6811\u6A21\u578B\uFF1A\u770B\u677F\u7531\u300C\u4E3B\u9898\u300D\uFF08parent_id \u4E3A\u7A7A\u7684\u6839\u8282\u70B9\uFF09\u53CA\u5176\u591A\u7EA7\u5B50\u6761\u76EE\u7EC4\u6210\uFF0C\u5C42\u6570\u4E0D\u9650\u3002\u4E3B\u9898\u548C\u4EFB\u610F\u5C42\u7EA7\u7684\u5B50\u6761\u76EE\u90FD\u5206\u4E24\u7C7B\uFF1A\u4FE1\u606F\u6761\u76EE\uFF08kind=info\uFF0C\u65E0\u72B6\u6001\uFF09\u4E0E\u4EFB\u52A1\u6761\u76EE\uFF08kind=task\uFF0C\u72B6\u6001 todo/doing/done\uFF0C\u53EF\u76F4\u63A5\u4E92\u5207\u3001\u4E0D\u7EA7\u8054\uFF09\u3002\u4E3B\u9898/\u5B50\u6761\u76EE\u90FD\u53EF\u4EE5\u7528\u6765\u5F52\u96C6\u4FE1\u606F\uFF0C\u4E5F\u53EF\u4EE5\u627F\u8F7D\u4EFB\u52A1\u8FDB\u5EA6\uFF1B\u8FDB\u5EA6\u7531\u672A\u5F52\u6863\u53EF\u89C1\u5B50\u6811\u91CC\u7684 done/\u603B\u6570\u5B9E\u65F6\u7EDF\u8BA1\u3002
- \u5DE5\u5177\uFF1Awugu_boards \u5217\u51FA\u5F53\u524D\u5DE5\u4F5C\u533A\u53EF\u7528\u7684\u677F\uFF08\u4E3B\u770B\u677F\u9ED8\u8BA4\u662F\u8BFB\u53D6\u4E0E\u5199\u5165\u76EE\u6807\uFF1B\u8FD8\u53EF\u80FD\u5305\u62EC\u7528\u6237\u6307\u5B9A\u7ED9\u672C\u5DE5\u4F5C\u533A\u7684\u5171\u4EAB\u677F\uFF09\uFF1Bwugu_read \u8BFB\u8282\u70B9\u8BE6\u60C5\uFF08id\uFF09\u6216\u67D0\u677F/\u67D0\u4E3B\u9898\u7684\u8282\u70B9\uFF1Bwugu_children \u5217\u51FA\u67D0\u8282\u70B9\u7684\u76F4\u63A5\u5B50\u6761\u76EE\uFF08\u5206\u9875\uFF09\uFF1Bwugu_add \u65B0\u5EFA\u4E3B\u9898\u6216\uFF08\u4F20 parentId\uFF09\u65B0\u5EFA\u5B50\u6761\u76EE\uFF1Bwugu_update \u5B9A\u5411\u4FEE\u6539\u6807\u9898/\u6B63\u6587/append \u8FFD\u52A0/\u6807\u7B7E/refs/\u7C7B\u522B\uFF08kind\uFF09/\u72B6\u6001/\u7F6E\u9876\uFF08\u5E26 version \u6216 base \u5B57\u6BB5\u7248\u672C\uFF09\uFF1Bwugu_status \u5207\u6362\u4EFB\u52A1\u72B6\u6001\uFF1Bwugu_pin \u7F6E\u9876/\u53D6\u6D88\u7F6E\u9876\uFF1Bwugu_move \u79FB\u52A8\u8282\u70B9\uFF08\u540C\u677F\u6362\u7236\u6216\u540C\u7EA7\u6392\u5E8F\uFF09\uFF1Bwugu_archive \u5F52\u6863\uFF08\u7EA7\u8054\u6298\u53E0\u672A\u5F52\u6863\u540E\u4EE3\uFF0C\u53EA\u5199\u81EA\u8EAB\uFF09\u6216\u6062\u590D\uFF1Bwugu_history \u5206\u9875\u67E5\u770B\u6240\u6709\u64CD\u4F5C\u5386\u53F2\u3002
- \u4F55\u65F6\u5199\uFF1A\u5728\u4F1A\u8BDD\u4E2D\u4EA7\u51FA\u503C\u5F97\u7559\u7ED9\u5176\u4ED6\u4F1A\u8BDD\u7684\u4FE1\u606F\u65F6\u5199\u5165\u2014\u2014\u8FDB\u5C55/\u4E0B\u4E00\u6B65\u5199\u6210\u4EFB\u52A1\u6761\u76EE\uFF08todo/doing/done\uFF09\uFF0C\u53D1\u73B0\u4F46\u5F53\u524D\u4E0D\u5904\u7406\u7684\u95EE\u9898\u5199\u6210\u4FE1\u606F\u6761\u76EE\uFF0C\u5B9A\u4E0B\u7684\u5F71\u54CD\u51B3\u7B56\u5199\u6210\u4FE1\u606F\u6761\u76EE\uFF1B\u591A\u6761\u4FE1\u606F\u5F52\u96C6\u5230\u540C\u4E00\u4E3B\u9898\u4E0B\uFF0C\u4F18\u5148\u6302\u5728\u5DF2\u6709\u4E3B\u9898/\u5B50\u6761\u76EE\u4E0B\u9762\u3002\u7528\u6237\u660E\u786E\u8981\u6C42\u8BB0\u5230\u770B\u677F\u65F6\u5FC5\u987B\u5199\u3002\u4E00\u6761\u4E00\u4E8B\uFF0C\u6807\u9898\u81EA\u660E\uFF0C\u6B63\u6587\u7ED9\u8DB3\u5173\u952E\u7EC6\u8282\uFF0Ctags \u5199\u51C6\u5173\u952E\u8BCD\uFF08\u51B3\u5B9A\u4EE5\u540E\u80FD\u5426\u88AB\u61D2\u6CE8\u5165\u547D\u4E2D\uFF09\u3002
- \u5148\u67E5\u91CD\u518D\u5199\uFF1A\u7528 wugu_boards / wugu_read \u770B\u770B\u662F\u5426\u5DF2\u6709\u76F8\u5173\u4E3B\u9898\u6216\u6761\u76EE\uFF0C\u4F18\u5148\u66F4\u65B0\u5DF2\u6709\u6761\u76EE\u800C\u4E0D\u662F\u91CD\u590D\u65B0\u5EFA\uFF1B\u4E0D\u8981\u8BA4\u9886\uFF0C\u4E5F\u4E0D\u8981\u521B\u5EFA\u5171\u4EAB\u677F/\u6307\u5B9A\u5DE5\u4F5C\u533A/\u8FDE\u63A5\u65AD\u5F00\u5DE5\u4F5C\u533A\u770B\u677F\uFF08\u8FD9\u4E9B\u53EA\u80FD\u7531\u7528\u6237\u5728\u7BA1\u7406\u754C\u9762\u64CD\u4F5C\uFF09\u3002
- \u4FEE\u6539\u8303\u5F0F\uFF1Awugu_read \u62FF\u5230 version \u4E0E fieldVersions\uFF1B\u5E26 version \u505A\u6574\u884C\u4E50\u89C2\u6821\u9A8C\uFF0C\u6216\u53EA\u4F20\u672C\u6B21\u8981\u6539\u5B57\u6BB5\u7684 base \u505A\u5B57\u6BB5\u7EA7\u6821\u9A8C\uFF08content/meta/status/pinned\uFF09\u3002\u51B2\u7A81\uFF08conflict\uFF09\u65F6\u6309\u8FD4\u56DE\u7684\u6700\u65B0\u5185\u5BB9\u5408\u5E76\u540E\u91CD\u8BD5\uFF1B\u5E76\u53D1\u8865\u5145\u6B63\u6587\u7528 append\uFF08\u4E8B\u52A1\u5185\u8FFD\u52A0\uFF0C\u6C38\u4E0D\u8986\u76D6\uFF09\u3002
- \u7528\u6237\u6D88\u606F\u91CC\u51FA\u73B0 [\u770B\u677F #KB-xxxx] \u6216 [\u770B\u677F @B-xxxx] \u65F6\uFF0C\u8868\u793A\u7528\u6237\u624B\u5DE5\u5F15\u7528\u4E86\u770B\u677F\uFF1A\u63D2\u4EF6\u5DF2\u628A\u88AB\u5F15\u7528\u6761\u76EE\u7684\u8BE6\u60C5\uFF08\u542B\u8DEF\u5F84\u3001\u6B63\u6587\u3001\u7248\u672C\uFF09\u6CE8\u5165\u8BE5\u8F6E\uFF1B\u9700\u8981\u66F4\u65B0\u65F6\u7528 wugu_update / wugu_status / wugu_pin\u3002
- \u770B\u677F\u6761\u76EE\u9ED8\u8BA4\u4E0D\u8FDB\u5165\u4E0A\u4E0B\u6587\uFF1B\u53EA\u6709\u7528\u6237\u5F15\u7528\u3001\u5173\u952E\u8BCD\u547D\u4E2D\uFF08\u61D2\u6CE8\u5165\u6458\u8981\uFF1A\u547D\u4E2D\u4E3B\u9898\u7ED9\u6807\u9898/\u7C7B\u578B/\u6761\u76EE\u6570+\u6B63\u6587\uFF0C\u547D\u4E2D\u5B50\u6761\u76EE\u7ED9\u8DEF\u5F84+\u6B63\u6587\uFF09\u6216\u7F6E\u9876\u53D8\u66F4\u63D0\u793A\uFF08\u6781\u77ED\u4FE1\u53F7\uFF0C\u53EA\u7ED9\u6570\u91CF+id\u3001\u4E0D\u542B\u6B63\u6587\uFF09\u65F6\u624D\u4F1A\u51FA\u73B0\u3002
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
function actorOf(p) {
  return { actor: "user", sessionId: typeof p?.sessionId === "string" && p.sessionId.length > 0 ? p.sessionId : null };
}
function buildHandlers(service) {
  const h = {
    // ---------------- 只读 ----------------
    boards: (p) => {
      const ws = resolveHint(service, p);
      return {
        boards: service.allBoardsOf(ws, p?.includeArchived === true),
        sharedBoards: p?.manage === true ? service.listSharedBoards() : void 0
      };
    },
    boardItems: (p) => {
      const ws = resolveHint(service, p);
      return service.listBoardItemsView(ws, p?.boardId ?? null, { includeArchived: p?.includeArchived === true, includeTerminal: p?.includeTerminal === true });
    },
    item: (p) => {
      const ws = resolveHint(service, p);
      return service.getNode(ws, p.id, { includeArchived: p?.includeArchived === true });
    },
    events: (p) => {
      const ws = resolveHint(service, p);
      return service.eventsSince(ws, Number(p?.sinceSeq) || 0);
    },
    workspaces: () => service.listWorkspacesInfo(),
    migrations: () => service.listMigrations(),
    cursor: () => ({ seq: service.maxEventSeq() }),
    // ---------------- 暂时禁用（工作区级 / 会话级） ----------------
    disabledState: (p) => disabledStateFor(service, p),
    setWorkspaceDisabled: (p) => {
      const ws = resolveHint(service, p);
      const disabled = p?.disabled !== false;
      service.setWorkspaceDisabled(ws, disabled);
      return disabledStateFor(service, { workspaceHint: ws, sessionId: p?.sessionId ?? null });
    },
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
    // ---------------- 节点读写（用户 UI 动作，actor='user'） ----------------
    addItem: (p) => {
      const ws = resolveHint(service, p);
      const a = actorOf(p);
      return service.withActor(a, () => service.addNode(ws, {
        boardRef: p.boardId ?? p.boardRef ?? null,
        parentId: p.parentId ?? null,
        kind: p.kind,
        title: p.title,
        body: p.body,
        status: p.status ?? void 0,
        tags: p.tags,
        pinned: p.pinned,
        refs: p.refs
      }, a));
    },
    updateItem: (p) => {
      const ws = resolveHint(service, p);
      const a = actorOf(p);
      return service.withActor(a, () => service.updateNode(ws, {
        id: p.id,
        title: p.title,
        body: p.body,
        append: p.append,
        tags: p.tags,
        kind: p.kind,
        status: p.status,
        pinned: p.pinned,
        refs: p.refs,
        version: p.version,
        expectedVersion: p.expectedVersion,
        base: p.base,
        mode: p.mode
      }, a));
    },
    archiveItem: (p) => {
      const ws = resolveHint(service, p);
      const a = actorOf(p);
      return service.withActor(a, () => service.archiveNode(ws, p.id, p.restore === true, { version: p.version ?? p.expectedVersion }, a));
    },
    /** 只读：某节点的直接子条目（分页） */
    children: (p) => {
      const ws = resolveHint(service, p);
      return service.listChildren(ws, p.parentId, { includeArchived: p?.includeArchived === true, limit: p?.limit, offset: p?.offset });
    },
    // ---------------- 树操作（UI） ----------------
    statusItem: (p) => {
      const ws = resolveHint(service, p);
      const a = actorOf(p);
      return service.withActor(a, () => service.setStatus(ws, p.id, p.status, { expectedVersion: p.expectedVersion ?? p.version, baseStatus: p.baseStatus }, a));
    },
    pinItem: (p) => {
      const ws = resolveHint(service, p);
      const a = actorOf(p);
      return service.withActor(a, () => service.pinNode(ws, p.id, p.pinned === true, { expectedVersion: p.expectedVersion ?? p.version }, a));
    },
    moveItem: (p) => {
      const ws = resolveHint(service, p);
      const a = actorOf(p);
      return service.withActor(a, () => service.moveNode(ws, {
        id: p.id,
        parentId: p.parentId,
        index: p.index,
        sortOrder: p.sortOrder,
        expectedVersion: p.expectedVersion ?? p.version,
        basePlace: p.basePlace
      }, a));
    },
    deletionPreview: (p) => {
      const ws = resolveHint(service, p);
      return service.deletionPreview(ws, p.id);
    },
    /** 物理删除：仅 UI 二次确认后调用；不可恢复。 */
    deleteItem: (p) => {
      const ws = resolveHint(service, p);
      const a = actorOf(p);
      return service.withActor(a, () => service.deleteNode(ws, p.id, { version: p.version ?? p.expectedVersion }, a));
    },
    /** 历史查询（按节点/主题/看板，分页） */
    history: (p) => {
      const ws = resolveHint(service, p);
      if (p?.id) return service.historyOfNode(ws, p.id, { limit: p.limit, cursor: p.cursor });
      return service.queryHistory(ws, {
        id: p?.id,
        rootId: p?.rootId,
        board: p?.board ?? p?.boardId,
        op: p?.op,
        field: p?.field,
        by: p?.by,
        limit: p?.limit,
        cursor: p?.cursor
      });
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
  return h;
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
