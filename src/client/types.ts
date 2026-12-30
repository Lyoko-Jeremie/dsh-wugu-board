/** 客户端共享常量与类型（与 Host 侧 types.ts 的 wire 形状对应）。 */
export const TAB_KIND = 'wuguBoard'
export const TAB_ID = 'dsh-wugu-board/board'

export type Category = 'work' | 'issue' | 'decision'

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
  boardName?: string
  boardKind?: 'primary' | 'shared'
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

export interface SharedBoardView { board: Board; assignedWorkspaceIds: string[] }

export interface ApiError { code: string; message: string; latest?: Item }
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
