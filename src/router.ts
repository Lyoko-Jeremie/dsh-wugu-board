/**
 * DatabaseRouter：按 board.location 路由到全局库或项目库。
 *
 *  - 全局库：$DSH_HOME/storages/wugu-board/global.sqlite（或配置 globalDbPath）
 *  - 项目库：<workspace cwd>/.dsh-wugu-board/board.sqlite（或兜底 projects/<workspaceId>.sqlite）
 *
 * 连接按文件路径缓存，插件卸载时统一 close()。这里只做“库”的路由与打开，
 * 业务规则全部在 WuguBoardService。
 */
import type { DatabaseSync } from 'node:sqlite'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { openDatabase } from './db.js'

export class DatabaseRouter {
  private readonly connections = new Map<string, DatabaseSync>()
  globalDb: DatabaseSync
  readonly globalDbPath: string

  constructor(globalDbPath: string, private readonly fallbackDir: string) {
    this.globalDbPath = resolve(globalDbPath)
    this.globalDb = openDatabase(this.globalDbPath, 'global')
    this.connections.set(this.globalDbPath, this.globalDb)
  }

  /** 项目库文件路径：<projectDir>/board.sqlite */
  projectDbPath(cwd: string, projectDirName: string): string {
    return join(resolve(cwd), projectDirName, 'board.sqlite')
  }

  /** 工作区无可用 cwd 时的兜底库路径 */
  fallbackDbPath(workspaceId: string): string {
    return join(resolve(this.fallbackDir), `${safeFileName(workspaceId)}.sqlite`)
  }

  /**
   * 打开（或复用）项目库。create=false 时文件不存在返回 null（不静默新建空库覆盖）。
   */
  projectDb(file: string, create: boolean): DatabaseSync | null {
    const key = resolve(file)
    const existing = this.connections.get(key)
    if (existing !== undefined) {
      // 已打开过：即便之后文件被移除也保持句柄（SQLite 语义）
      return existing
    }
    if (!create && !existsSync(key)) return null
    const db = openDatabase(key, 'project')
    this.connections.set(key, db)
    return db
  }

  /** 关闭并淘汰指定项目库连接（迁移完成/库被替换后调用）。 */
  closeProjectDb(file: string): void {
    const key = resolve(file)
    if (key === this.globalDbPath) return
    const db = this.connections.get(key)
    if (db === undefined) return
    this.connections.delete(key)
    try { db.close() } catch { /* ignore */ }
  }

  /** 列出已打开的项目库路径（供 relay 轮询）。 */
  projectFiles(): string[] {
    const out: string[] = []
    for (const key of this.connections.keys()) if (key !== this.globalDbPath) out.push(key)
    return out
  }

  close(): void {
    for (const [key, db] of this.connections) {
      if (key === this.globalDbPath) continue
      try { db.close() } catch { /* ignore */ }
    }
    this.connections.clear()
    try { this.globalDb.close() } catch { /* ignore */ }
  }
}

function safeFileName(id: string): string {
  return id.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80) || 'workspace'
}
