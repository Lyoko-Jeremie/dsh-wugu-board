/** 客户端共享常量与类型（与 Host 侧 types.ts 的 wire 形状对应，v0.5 树模型）。 */
export const TAB_KIND = 'wuguBoard'
export const TAB_ID = 'dsh-wugu-board/board'

export type ItemKind = 'info' | 'task'
export type TaskStatus = 'todo' | 'doing' | 'done'

export interface ProgressInfo { total: number; done: number; pending: number; doing: number }

/** 树结构计数（实时派生）：children = 直接子条目数；descendants = 全部可见后代数。 */
export interface TreeCounts { direct: number; total: number }

export interface PathNode { id: string; title: string; kind: ItemKind; status: string | null }

export interface FieldVersions { content: number; meta: number; status: number; pinned: number; place: number; visibility: number }

export interface BoardStats { active: number; pinned: number; archived: number; terminal: number }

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
  stats: BoardStats
}

export interface Item {
  id: string
  boardId: string
  parentId: string | null
  rootId: string
  path: PathNode[]
  depth: number
  kind: ItemKind
  title: string
  body: string
  tags: string[]
  status: TaskStatus | null
  pinnedAt: number | null
  sortOrder: number
  createdWorkspace: string | null
  createdSession: string | null
  createdBy: string
  updatedWorkspace: string | null
  updatedSession: string | null
  refs: Record<string, unknown>
  archivedAt: number | null
  archivedBy: string | null
  createdAt: number
  updatedAt: number
  version: number
  fieldVersions: FieldVersions
  progress: ProgressInfo
  tree: TreeCounts
  boardName?: string
  boardKind?: 'primary' | 'shared'
}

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

export interface HistoryPage {
  records: HistoryRow[]
  nextCursor: string | null
}

export interface DeletionPreview {
  rootId: string
  total: number
  nodes: Array<{ id: string; kind: ItemKind; status: string | null; title: string; parentId: string | null; archived: boolean }>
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
  disabled?: boolean
}

export interface SharedBoardView { board: Board; assignedWorkspaceIds: string[] }

export interface ApiError { code: string; message: string; latest?: Item; conflicts?: Array<{ field: string; expected: number; actual: number }>; [k: string]: unknown }
export interface ApiResult<T> { ok: boolean; value?: T; error?: ApiError }

export interface PanelDeps {
  sessionId: string
  cwd?: string | null
  api: (action: string, payload?: Record<string, unknown>) => Promise<ApiResult<any>>
  /** 会话输入框操作（由会话标准 props 注入：insertQuote / captureInsertion+insertText / setDraft）。 */
  inputActions?: {
    captureInsertion?: () => unknown
    insertText?: (text: string, span: unknown) => Promise<boolean> | boolean
    insertQuote?: (text: string, summary?: unknown) => boolean
    setDraft?: (text: string) => void
  }
  copyToClipboard: (text: string) => Promise<boolean>
}

/** 任务进度徽标的色彩状态：amber 未完成 / green 有任务且全部完成 / none 子树无任务。 */
export type ProgressDot = 'amber' | 'green' | 'none'
