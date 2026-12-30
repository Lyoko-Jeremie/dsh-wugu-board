/**
 * wugu-board 公共类型（v0.5 树模型：主题 = 根条目，任意层级子条目）。
 * Host 与 Client 共用同一份形状（客户端只以 type 形式引用）。
 */

export type ItemKind = 'info' | 'task'
export type TaskStatus = 'todo' | 'doing' | 'done'

export const TASK_STATUSES: readonly TaskStatus[] = ['todo', 'doing', 'done']

export function isValidStatus(kind: string, status: unknown): status is TaskStatus {
  return kind === 'task' && typeof status === 'string' && (TASK_STATUSES as readonly string[]).includes(status)
}

/** 兼容旧引用（分类名已废弃，保留导出避免外部 import 断裂）。 */
export type Category = ItemKind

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
  memberWorkspaceIds: string[]
  stats: { active: number; pinned: number; archived: number; terminal: number }
}

/** 节点进度（由未归档可见子树实时派生，不落库）。 */
export interface ProgressInfo {
  /** 子树内未归档且祖先未归档的任务数（含自身若为 task） */
  total: number
  /** 其中已完成数 */
  done: number
  /** 未完成数（todo + doing） */
  pending: number
  doing: number
}

export interface FieldVersions {
  content: number
  meta: number
  status: number
  pinned: number
  place: number
  visibility: number
}

/** 树计数（由可见子树实时派生，不落库）。 */
export interface TreeCounts {
  /** 直接子条目数（自身未归档的可见子节点） */
  direct: number
  /** 全部后代数（不含自身，仅可见节点） */
  total: number
}

export interface PathNode {
  id: string
  title: string
  kind: ItemKind
  status: string | null
}

export interface Item {
  id: string
  boardId: string
  boardName?: string
  boardKind?: 'primary' | 'shared'
  /** 父节点 id；null = 主题（根） */
  parentId: string | null
  /** 所属主题根 id（根为自身） */
  rootId: string
  /** 层级路径（根 → 本节点，由服务层填充；不落库） */
  path: PathNode[]
  /** 深度（根=0，由服务层填充） */
  depth: number
  kind: ItemKind
  title: string
  body: string
  tags: string[]
  /** task: todo/doing/done；info: null */
  status: string | null
  pinnedAt: number | null
  /** 同级排序（越大越靠前；新建默认放在同级末尾） */
  sortOrder: number
  createdWorkspace: string | null
  createdSession: string | null
  createdBy: string
  updatedWorkspace: string | null
  updatedSession: string | null
  refs: Record<string, unknown>
  /** 自身是否被直接归档（折叠不写此列） */
  archivedAt: number | null
  archivedBy: string | null
  createdAt: number
  updatedAt: number
  version: number
  fieldVersions: FieldVersions
  /** 子树任务进度（实时派生） */
  progress: ProgressInfo
  /** 树结构计数（实时派生）：每条节点行都显示「N 子条目」 */
  tree: TreeCounts
}

/** 精简节点视图（懒注入/子条目列表用，计算量小的场景可补充） */
export type ItemLite = Item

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

/** 操作历史记录（history_log；两库字段一致） */
export interface HistoryRow {
  id: number
  boardId: string
  itemId: string
  rootId: string | null
  op: string
  field: string | null
  oldValue: unknown
  newValue: unknown
  by: string
  workspace: string | null
  session: string | null
  note: string | null
  at: number
}

export type HistoryOp = 'create' | 'update' | 'status' | 'pin' | 'move' | 'archive' | 'restore' | 'delete'

export interface ServiceErrorInfo {
  code: string
  message: string
  latest?: Item
  conflicts?: Array<{ field: string; baseVersion: number; currentVersion: number }>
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

/** 引用标记：节点引用 `[看板 #KB-a1b2]` 或整板引用 `[看板 @B-c3d4]`。 */
export const QUOTE_ITEM_RE = /\[看板\s+#(KB-[0-9a-z]{6})\]/i
export const QUOTE_BOARD_RE = /\[看板\s+@(B-[0-9a-z]{6})\]/i

export function formatItemQuote(item: Pick<Item, 'id' | 'title'>): string {
  return `[看板 #${item.id}] ${item.title}`
}

export function formatBoardQuote(board: Pick<Board, 'id' | 'name'>): string {
  return `[看板 @${board.id}] ${board.name}`
}
