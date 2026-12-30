/**
 * outbox → 全局 events 转发，以及 history_log 转发（方案 §5）：
 *  - 项目库：读 forwarded_at IS NULL 的 outbox 行，INSERT OR IGNORE 进全局 events，
 *    成功则把 outbox 行标 forwarded_at（至少一次、按 event_key 去重）。
 *  - 全局库：同样先把事件写入 outbox（同事务），再同库搬到 events。
 *  - 项目库 history_log 行：每条带一个幂等键（outbox 中 `history:<id>` 事件的 data.relayKey），
 *    转发时按全局 history_relay_keys 去重写入全局 history_log（history_log 自带 id，全局 id 与项目 id 不同）。
 */
import type { DatabaseSync } from 'node:sqlite'
import { tx, type OutboxRowInput } from './db.js'
import type { DatabaseRouter } from './router.js'

interface OutboxDbRow {
  seq: number
  event_key: string
  kind: string
  item_id: string | null
  board_id: string | null
  actor: string
  workspace: string | null
  session: string | null
  data: string
  at: number
}

/** 把一段 outbox 行推进全局 events（幂等）；顺带把 history 历史行转发到全局 history_log。 */
export function forwardOutboxRows(globalDb: DatabaseSync, rows: OutboxDbRow[]): void {
  if (rows.length === 0) return
  tx(globalDb, () => {
    const insertEvent = globalDb.prepare(
      `INSERT OR IGNORE INTO events (event_key, kind, item_id, board_id, actor, workspace, session, data, at) VALUES (?,?,?,?,?,?,?,?,?)`,
    )
    const insHistory = globalDb.prepare(
      `INSERT INTO history_log (board_id, item_id, root_id, op, field, old_value, new_value, by, workspace, session, note, at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    )
    const markRelay = globalDb.prepare(`INSERT OR IGNORE INTO history_relay_keys (key, forwarded_at) VALUES (?, ?)`)
    const seenRelay = globalDb.prepare(`SELECT 1 AS x FROM history_relay_keys WHERE key = ?`)
    for (const r of rows) {
      insertEvent.run(r.event_key, r.kind, r.item_id, r.board_id, r.actor, r.workspace, r.session, r.data, r.at)
      if (r.kind === 'history') {
        try {
          const data = JSON.parse(r.data) as { relayKey?: string; row?: Record<string, unknown> }
          const key = data.relayKey
          const row = data.row
          if (!key || !row || seenRelay.get(key) !== undefined) continue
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
            Number(row.at),
          )
          markRelay.run(key, Date.now())
        } catch {
          /* 单条历史转发失败不影响事件 */
        }
      }
    }
  })
}

function readPending(db: DatabaseSync, limit = 500): OutboxDbRow[] {
  return db
    .prepare(
      `SELECT seq, event_key, kind, item_id, board_id, actor, workspace, session, data, at FROM outbox WHERE forwarded_at IS NULL ORDER BY seq LIMIT ?`,
    )
    .all(limit) as unknown as OutboxDbRow[]
}

function markForwarded(db: DatabaseSync, seqs: number[], at: number): void {
  if (seqs.length === 0) return
  tx(db, () => {
    const stmt = db.prepare(`UPDATE outbox SET forwarded_at = ? WHERE seq = ?`)
    for (const seq of seqs) stmt.run(at, seq)
  })
}

/** 全局库自己的 outbox 搬到 events（同步、同库）。 */
export function relayGlobal(globalDb: DatabaseSync): number {
  const rows = readPending(globalDb)
  if (rows.length === 0) return 0
  forwardOutboxRows(globalDb, rows)
  markForwarded(globalDb, rows.map((r) => r.seq), Date.now())
  return rows.length
}

/** 一个项目库的 outbox 搬到全局 events。 */
export function relayProject(globalDb: DatabaseSync, projectDb: DatabaseSync): number {
  const rows = readPending(projectDb)
  if (rows.length === 0) return 0
  forwardOutboxRows(globalDb, rows)
  markForwarded(projectDb, rows.map((r) => r.seq), Date.now())
  return rows.length
}

/** 转发本路由器知道的全部连接（全局 + 所有已打开项目库）。 */
export function relayAll(router: DatabaseRouter): number {
  let total = 0
  try {
    total += relayGlobal(router.globalDb)
  } catch { /* 单个失败不影响其它库 */ }
  for (const file of router.projectFiles()) {
    try {
      const db = router.projectDb(file, false)
      if (db !== null) total += relayProject(router.globalDb, db)
    } catch { /* ignore */ }
  }
  return total
}

export type { OutboxRowInput }
