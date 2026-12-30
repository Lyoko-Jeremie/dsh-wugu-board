/**
 * wugu-board 公共类型：条目、看板、工作区、事件、配置。
 * Host 与 Client 共用同一份形状（客户端只以 type 形式引用）。
 */

export type Category = 'work' | 'issue' | 'decision'

/** 各分类的状态（第一项为默认状态，最后一项为终态）。 */
export const CATEGORY_STATUSES: Record<Category, readonly string[]> = {
  work: ['todo', 'doing', 'done'],
  issue: ['open', 'resolved'],
  decision: ['decided', 'superseded'],
}

export const TERMINAL_STATUSES: readonly string[] = ['done', 'resolved', 'superseded']

export function isTerminal(category: string, status: string): boolean {
  return TERMINAL_STATUSES.includes(status)
}

export interface Board {
  id: string
  kind: 'primary' | 'shared'
  name: string
  location: 'project' | 'global'
  workspaceId: string | null
  archivedAt: number | null
  mergedInto: string | null
  createdAt: number
  updatedAt: number
  version: number
  /** 成员工作区列表（按 workspace_boards role=primary 反查；shared 为空） */
  memberWorkspaceIds: string[]
  /** 条目统计（仅当前可见的未归档条目） */
  stats: { active: number; pinned: number; archived: number; terminal: number }
}

export interface Item {
  id: string
  boardId: string
  /** 所属板名（仅展示层填充，DB 不存列） */
  boardName?: string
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
}

export interface WorkspaceInfo {
  workspaceId: string
  path: string
  title: string
  primaryBoardId: string | null
  primaryBoardName: string | null
  connected: boolean
  memberWorkspaceIds: string[]
  assignedSharedBoardIds: string[]
}

export interface SharedBoardView {
  board: Board
  assignedWorkspaceIds: string[]
}

export interface EventRow {
  seq: number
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

export interface ServiceErrorInfo {
  code: string
  message: string
  latest?: Item
  [key: string]: unknown
}

export interface ApiResult<T> {
  ok: boolean
  value?: T
  error?: ServiceErrorInfo
}

export interface WuguConfig {
  globalDbPath: string
  projectDirName: string
  lazyInject: {
    enabled: boolean
    topK: number
    maxChars: number
    pinnedBoost: number
    includeTerminal: boolean
    maxEntries: number
  }
  pinnedNotices: {
    enabled: boolean
    includeTitle: boolean
    maxItemsListed: number
    replayAfterCompaction: boolean
  }
  quote: {
    maxCharsPerItem: number
    maxBytes: number
  }
  refresh: {
    pollSeconds: number
  }
  boards: {
    maxPinned: number
  }
}

/** 引用标记：条目引用 `[看板 #KB-a1b2]` 或整板引用 `[看板 @B-c3d4]`。 */
export const QUOTE_ITEM_RE = /\[看板\s+#(KB-[0-9a-z]{6})\]/i
export const QUOTE_BOARD_RE = /\[看板\s+@(B-[0-9a-z]{6})\]/i

export function formatItemQuote(item: Pick<Item, 'id' | 'title'>): string {
  return `[看板 #${item.id}] ${item.title}`
}

export function formatBoardQuote(board: Pick<Board, 'id' | 'name'>): string {
  return `[看板 @${board.id}] ${board.name}`
}
