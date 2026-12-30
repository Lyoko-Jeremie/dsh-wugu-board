/**
 * 右侧栏看板面板（session-scoped）：
 *  - 板切换 + 管理入口
 *  - 置顶区（固定、紧凑、一键引用）
 *  - 筛选 + 分组列表（工作/问题/决议；终态与归档折叠）
 *  - 新建/编辑表单（带 version 乐观锁）
 *  - 引用按钮：插入当前会话输入框草稿（不可用时复制到剪贴板）
 */
import * as React from 'react'
import { zh as T } from '../i18n.js'
import type { Board, Item, PanelDeps } from './types.js'

const { useState, useEffect, useRef, useMemo, useCallback } = React
const h = React.createElement

const STATUS_LABEL: Record<string, string> = {
  todo: '待办', doing: '进行中', done: '已完成', open: '未解决', resolved: '已解决', decided: '已决定', superseded: '已作废',
}
const STATUS_ORDER: Record<string, string[]> = {
  work: ['doing', 'todo', 'done'], issue: ['open', 'resolved'], decision: ['decided', 'superseded'],
}
const TERMINAL = new Set(['done', 'resolved', 'superseded'])

const colors = {
  label: 'var(--dsw-alias-label-primary)',
  secondary: 'var(--dsw-alias-label-secondary)',
  tertiary: 'var(--dsw-alias-label-tertiary)',
  border: 'var(--dsw-alias-border-l3, var(--dsw-alias-border-l2, #0003))',
  bgSoft: 'var(--dsw-alias-interactive-bg-hover, #8881)',
  accent: 'var(--dsw-alias-state-business-primary, #3b82f6)',
  danger: 'var(--dsw-alias-state-error-primary, #ef4444)',
  radius: 'var(--dsw-radius-md, 8px)',
}

const styles: Record<string, React.CSSProperties> = {
  root: { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, color: colors.label, fontSize: 13, lineHeight: 1.5 },
  topbar: { display: 'flex', alignItems: 'center', gap: 6, padding: '10px 12px 6px', flexShrink: 0 },
  select: { flex: 1, minWidth: 0, height: 30, padding: '0 8px', borderRadius: 8, border: `1px solid ${colors.border}`, background: 'transparent', color: colors.label, fontSize: 13 },
  btn: { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', height: 28, padding: '0 10px', borderRadius: 8, border: `1px solid ${colors.border}`, background: 'transparent', color: colors.label, cursor: 'pointer', fontSize: 12.5, whiteSpace: 'nowrap' },
  btnPrimary: { background: colors.accent, borderColor: colors.accent, color: '#fff' },
  btnSmall: { height: 24, padding: '0 8px', fontSize: 12 },
  input: { width: '100%', boxSizing: 'border-box', height: 30, padding: '0 8px', borderRadius: 8, border: `1px solid ${colors.border}`, background: 'transparent', color: colors.label, fontSize: 13 },
  textarea: { width: '100%', boxSizing: 'border-box', minHeight: 120, padding: '6px 8px', borderRadius: 8, border: `1px solid ${colors.border}`, background: 'transparent', color: colors.label, fontSize: 13, fontFamily: 'inherit', resize: 'vertical' },
  scroll: { flex: 1, minHeight: 0, overflowY: 'auto', padding: '0 12px 16px' },
  pinnedWrap: { flexShrink: 0, margin: '0 12px', padding: '8px 10px', borderRadius: 10, border: `1px solid ${colors.border}`, background: colors.bgSoft, maxHeight: '34vh', overflowY: 'auto' },
  groupTitle: { display: 'flex', alignItems: 'center', gap: 6, margin: '14px 0 6px', fontSize: 12, fontWeight: 600, color: colors.secondary },
  card: { border: `1px solid ${colors.border}`, borderRadius: 10, padding: '8px 10px', marginBottom: 8, background: 'transparent' },
  cardTitle: { fontWeight: 600, fontSize: 13.5, color: colors.label, wordBreak: 'break-word' },
  meta: { fontSize: 11.5, color: colors.tertiary, marginTop: 2, wordBreak: 'break-all' },
  tags: { display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 4 },
  tag: { fontSize: 11, padding: '1px 6px', borderRadius: 999, border: `1px solid ${colors.border}`, color: colors.secondary },
  row: { display: 'flex', alignItems: 'center', gap: 6 },
  badge: { fontSize: 11, padding: '1px 6px', borderRadius: 6, border: `1px solid ${colors.border}`, color: colors.secondary, whiteSpace: 'nowrap' },
  error: { color: colors.danger, fontSize: 12, margin: '4px 0' },
  ok: { color: colors.accent, fontSize: 12, margin: '4px 0' },
  form: { border: `1px solid ${colors.border}`, borderRadius: 10, padding: 10, margin: '8px 0', display: 'flex', flexDirection: 'column', gap: 6 },
  fieldLabel: { fontSize: 12, color: colors.secondary },
  empty: { color: colors.tertiary, textAlign: 'center', padding: '24px 8px', fontSize: 12.5 },
  section: { marginBottom: 14 },
  // 暂时禁用区：紧凑的一行开关与一行状态
  disableBar: { display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0, padding: '0 12px 6px', flexWrap: 'wrap' },
  disabledBadge: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6, flexShrink: 0, margin: '0 12px 6px', padding: '4px 10px', borderRadius: 10, border: `1px solid ${colors.danger}`, color: colors.danger, fontSize: 12, lineHeight: 1.4 },
}

const CATEGORY_LABEL: Record<string, string> = { work: '工作', issue: '问题', decision: '决议' }

type PanelProps = Partial<PanelDeps> & { [k: string]: unknown }

export function BoardPanel(props: PanelProps): React.ReactElement {
  const sessionId = props.sessionId ?? ''
  const api: NonNullable<PanelDeps['api']> = props.api ?? (async () => ({ ok: false, error: { code: 'no_api', message: 'wugu-board API 不可用' } }))
  const inputActions = props.inputActions
  const copyToClipboard: NonNullable<PanelDeps['copyToClipboard']> = props.copyToClipboard ?? (async () => false)
  const cwd = typeof props.cwd === 'string' ? props.cwd : null
  // 会话标准 props：useSession/useProjection 从宿主投影里取工作目录（workingDirectory）。
  const useProjection = props.useProjection as ((key: string) => unknown) | undefined
  const useSession = props.useSession as ((sel: (s: any) => unknown) => unknown) | undefined
  const projectedCwd = typeof useProjection === 'function' ? (useProjection('workingDirectory') as string | undefined) : undefined
  const sessionCwd = typeof useSession === 'function'
    ? (useSession((s: any) => (typeof s?.cwd === 'string' ? s.cwd : typeof s?.directory === 'string' ? s.directory : typeof s?.workingDirectory === 'string' ? s.workingDirectory : undefined)) as string | undefined)
    : undefined
  const effectiveCwd = cwd ?? projectedCwd ?? sessionCwd ?? null
  // workspaceHint：一次 API 往返即可解析工作区（path:/会话 id/WorkspaceId 都由 Host 解析）
  const workspaceHint = useMemo(() => {
    if (props.workspaceId) return String(props.workspaceId)
    if (effectiveCwd) return `path:${effectiveCwd}`
    return sessionId ? `session:${sessionId}` : null
  }, [props.workspaceId, effectiveCwd, sessionId])
  const [boards, setBoards] = useState<Board[]>([])
  const [boardId, setBoardId] = useState<string>('')
  const [items, setItems] = useState<Item[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [info, setInfo] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [catFilter, setCatFilter] = useState('')
  const [showTerminal, setShowTerminal] = useState(false)
  const [showArchived, setShowArchived] = useState(false)
  const [editing, setEditing] = useState<Item | 'new' | null>(null)
  const [view, setView] = useState<'board' | 'manage'>('board')
  const [disabledState, setDisabledState] = useState<{ workspaceDisabled: boolean; sessionDisabled: boolean; disabled: boolean; scope: 'workspace' | 'session' | null }>({ workspaceDisabled: false, sessionDisabled: false, disabled: false, scope: null })
  const seqRef = useRef(0)
  const boardIdRef = useRef('')
  boardIdRef.current = boardId

  const flash = useCallback((msg: string | null) => {
    setInfo(msg)
    if (msg) setTimeout(() => setInfo((cur) => (cur === msg ? null : cur)), 2500)
  }, [])

  const loadBoards = useCallback(async (ws: string) => {
    const res = await api('boards', { workspaceHint: ws })
    if (!res.ok) { setError(res.error?.message ?? T.error); return }
    const list: Board[] = res.value.boards ?? []
    setBoards(list)
    setBoardId((cur) => {
      if (cur && list.some((b) => b.id === cur)) return cur
      return list[0]?.id ?? ''
    })
  }, [api])

  const loadItems = useCallback(async (ws: string, bid: string) => {
    if (!bid) { setItems([]); return }
    setLoading(true)
    try {
      const res = await api('boardItems', { workspaceHint: ws, boardId: bid })
      if (res.ok) setItems(res.value.items ?? [])
      else setError(res.error?.message ?? T.error)
    } finally { setLoading(false) }
  }, [api])

  useEffect(() => {
    if (!workspaceHint) return
    void loadBoards(workspaceHint)
    void api('cursor').then((r) => { if (r.ok) seqRef.current = r.value.seq })
    void api('disabledState', { workspaceHint, sessionId }).then((r) => {
      if (r.ok && r.value) setDisabledState({ workspaceDisabled: r.value.workspaceDisabled === true, sessionDisabled: r.value.sessionDisabled === true, disabled: r.value.disabled === true, scope: r.value.scope ?? null })
    })
  }, [workspaceHint, sessionId, loadBoards, api])

  const toggleDisable = useCallback(async (kind: 'workspace' | 'session', disable: boolean) => {
    if (!workspaceHint) return
    const res = await api(kind === 'workspace' ? 'setWorkspaceDisabled' : 'setSessionDisabled', { workspaceHint, sessionId, disabled: disable })
    if (!res.ok) { setError(res.error?.message ?? T.error); return }
    if (res.value) setDisabledState({ workspaceDisabled: res.value.workspaceDisabled === true, sessionDisabled: res.value.sessionDisabled === true, disabled: res.value.disabled === true, scope: res.value.scope ?? null })
    flash(kind === 'workspace' ? (disable ? T.workspaceDisabledOn : T.workspaceEnabledOn) : (disable ? T.sessionDisabledOn : T.sessionEnabledOn))
  }, [workspaceHint, sessionId, api, flash])

  useEffect(() => {
    if (!workspaceHint || !boardId) return
    void loadItems(workspaceHint, boardId)
  }, [workspaceHint, boardId, loadItems])

  // 轮询增量事件（跨进程/本进程写入都会刷新）
  useEffect(() => {
    if (!workspaceHint) return
    let alive = true
    const timer = setInterval(async () => {
      if (!alive) return
      try {
        const res = await api('events', { workspaceHint, sinceSeq: seqRef.current })
        if (!alive || !res.ok) return
        const { events, lastSeq } = res.value
        seqRef.current = lastSeq
        if ((events ?? []).length > 0) {
          void loadBoards(workspaceHint)
          if (boardIdRef.current) void loadItems(workspaceHint, boardIdRef.current)
        }
      } catch { /* ignore */ }
    }, 5000)
    return () => { alive = false; clearInterval(timer) }
  }, [workspaceHint, api, loadBoards, loadItems])

  const activeBoard = boards.find((b) => b.id === boardId)

  const quoteItem = useCallback(async (it: Item) => {
    const text = `[看板 #${it.id}] ${it.title}`
    const inserted = await insertQuoteText(inputActions as any, text, copyToClipboard)
    if (inserted) { flash(T.quoted); return }
    const copied = await copyToClipboard(text)
    flash(copied ? T.quoteCopied : text)
  }, [inputActions, copyToClipboard, flash])

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = items.filter((it) => {
      if (it.archivedAt !== null && !showArchived) return false
      if (it.archivedAt === null && TERMINAL.has(it.status) && !showTerminal) return false
      if (catFilter && it.category !== catFilter) return false
      if (q) {
        const hay = `${it.title}\n${it.body}\n${it.tags.join(' ')}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
    const pinned = list.filter((it) => it.pinnedAt !== null && it.archivedAt === null)
    const byStatus: Record<string, Item[]> = { todo: [], doing: [], open: [], decided: [], done: [], resolved: [], superseded: [] }
    for (const it of list) {
      if (it.archivedAt !== null) continue
      if (TERMINAL.has(it.status)) { if (showTerminal) byStatus[it.status]!.push(it); continue }
      byStatus[it.status]?.push(it)
    }
    const archived = list.filter((it) => it.archivedAt !== null)
    return { pinned, byStatus, archived }
  }, [items, query, catFilter, showTerminal, showArchived])

  if (view === 'manage') {
    return h('div', { style: styles.root, className: 'wugu-panel wugu-panel-manage' },
      h(ManageView, { api, workspaceHint: workspaceHint ?? '', onBack: () => { setView('board'); if (workspaceHint) { void loadBoards(workspaceHint); if (boardIdRef.current) void loadItems(workspaceHint, boardIdRef.current) } } }),
    )
  }

  return h('div', { style: styles.root, className: 'wugu-panel' },
    h('div', { style: styles.topbar },
      h('select', {
        style: styles.select,
        value: boardId,
        'aria-label': T.board,
        onChange: (e: any) => setBoardId(e.target.value),
      }, boards.map((b) => h('option', { key: b.id, value: b.id }, `${b.kind === 'shared' ? '共享 · ' : b.kind === 'primary' && b.memberWorkspaceIds.length > 1 ? '共板 · ' : ''}${b.name}`))),
      h('button', { type: 'button', style: styles.btn, onClick: () => setView('manage') }, T.manage),
    ),
    error ? h('div', { style: { ...styles.error, padding: '0 12px' } }, error, ' ', h('button', { type: 'button', style: { ...styles.btn, ...styles.btnSmall }, onClick: () => setError(null) }, '×')) : null,
    info ? h('div', { style: { ...styles.ok, padding: '0 12px' } }, info) : null,

    // 暂时禁用开关：一行两个紧凑开关（工作区 / 对话），短文字 + 颜色区分：
    // 未禁用 → 中性灰；已禁用 → 红色底（点一下恢复，变回中性）
    h('div', { style: styles.disableBar, className: 'wugu-disable-bar' },
      h('button', {
        type: 'button', style: toggleChipStyle(disabledState.workspaceDisabled), title: disabledState.workspaceDisabled ? T.enableWorkspace : T.disableWorkspace,
        'aria-pressed': disabledState.workspaceDisabled,
        onClick: () => void toggleDisable('workspace', !disabledState.workspaceDisabled),
      }, disabledState.workspaceDisabled ? `🔓 ${T.toggleWorkspaceOff}` : `⏸ ${T.toggleWorkspaceOn}`),
      h('button', {
        type: 'button', style: toggleChipStyle(disabledState.sessionDisabled), title: disabledState.sessionDisabled ? T.enableSession : T.disableSession,
        'aria-pressed': disabledState.sessionDisabled,
        onClick: () => void toggleDisable('session', !disabledState.sessionDisabled),
      }, disabledState.sessionDisabled ? `🔓 ${T.toggleSessionOff}` : `⏸ ${T.toggleSessionOn}`),
    ),
    disabledState.disabled
      ? h('div', { style: styles.disabledBadge, className: 'wugu-disabled-badge' },
          h('span', { style: { fontWeight: 600 } }, `⚠ ${disabledState.scope === 'workspace' ? T.disabledWorkspaceBadge : T.disabledSessionBadge}`),
          h('span', { style: { color: colors.tertiary } }, T.disabledNote),
        )
      : null,

    h('div', { style: styles.pinnedWrap, className: 'wugu-pinned' },
      h('div', { style: { ...styles.groupTitle, margin: '0 0 6px' } }, `📌 ${T.pinned} (${groups.pinned.length})`),
      groups.pinned.length === 0
        ? h('div', { style: { fontSize: 12, color: colors.tertiary } }, T.noPinned)
        : groups.pinned.map((it) => h(PinnedCard, {
            key: `pin:${it.id}`, item: it, onQuote: quoteItem,
            onOpen: () => setEditing(it), onStatus: (status: string) => changeStatus(it, status),
          })),
    ),

    h('div', { style: { display: 'flex', gap: 6, padding: '8px 12px 6px', alignItems: 'center' } },
      h('input', { style: { ...styles.input, flex: 1 }, placeholder: T.search, value: query, onChange: (e: any) => setQuery(e.target.value) }),
      h('select', { style: { ...styles.select, flex: 'none', width: 88 }, value: catFilter, onChange: (e: any) => setCatFilter(e.target.value) },
        h('option', { value: '' }, T.filterAll),
        h('option', { value: 'work' }, T.work),
        h('option', { value: 'issue' }, T.issue),
        h('option', { value: 'decision' }, T.decision),
      ),
    ),
    h('div', { style: { padding: '0 12px 6px' } },
      h('button', { type: 'button', style: { ...styles.btn, ...styles.btnPrimary, width: '100%' }, onClick: () => setEditing('new') }, T.newItem),
    ),

    editing !== null
      ? h(ItemForm, {
          key: editing === 'new' ? 'new' : `${editing.id}:${editing.version}`, item: editing === 'new' ? null : editing,
          boards, defaultBoardId: boardId,
          onCancel: () => setEditing(null),
          onSubmit: async (payload: any) => {
            if (!workspaceHint) return false
            if (editing === 'new') {
              const res = await api('addItem', { workspaceHint, sessionId, ...payload })
              if (!res.ok) { setError(res.error?.message ?? T.error); return false }
            } else {
              const res = await api('updateItem', { workspaceHint, sessionId, id: editing.id, version: editing.version, ...payload })
              if (!res.ok) {
                if (res.error?.code === 'conflict') {
                  setError(T.conflict)
                  if (res.error.latest) {
                    if (res.error.latest.boardId !== boardIdRef.current) setBoardId(res.error.latest.boardId)
                  }
                  return false
                }
                setError(res.error?.message ?? T.error); return false
              }
            }
            setEditing(null); flash(T.saved)
            await loadBoards(workspaceHint)
            if (boardIdRef.current) await loadItems(workspaceHint, boardIdRef.current)
            return true
          },
        })
      : null,

    h('div', { style: styles.scroll },
      loading && items.length === 0
        ? h('div', { style: styles.empty }, T.loading)
        : (groups.pinned.length === 0 && Object.values(groups.byStatus).every((a) => a.length === 0) && groups.archived.length === 0)
          ? h('div', { style: styles.empty }, h('div', null, T.empty), h('div', { style: { marginTop: 6 } }, T.emptyHint))
          : h(React.Fragment, null,
              renderGroup('doing', '进行中', groups.byStatus.doing ?? []),
              renderGroup('todo', '待办', groups.byStatus.todo ?? []),
              renderGroup('open', '未解决', groups.byStatus.open ?? []),
              renderGroup('decided', '已决定', groups.byStatus.decided ?? []),
              h('div', { style: styles.groupTitle },
                h('button', { type: 'button', style: { ...styles.btn, ...styles.btnSmall, border: 'none', padding: 0 }, onClick: () => setShowTerminal((v) => !v) },
                  `${showTerminal ? '▾' : '▸'} ${T.terminal} (${(groups.byStatus.done?.length ?? 0) + (groups.byStatus.resolved?.length ?? 0) + (groups.byStatus.superseded?.length ?? 0)})`),
              ),
              showTerminal
                ? h(React.Fragment, null,
                    renderGroup('done', '已完成', groups.byStatus.done ?? []),
                    renderGroup('resolved', '已解决', groups.byStatus.resolved ?? []),
                    renderGroup('superseded', '已作废', groups.byStatus.superseded ?? []),
                  )
                : null,
              h('div', { style: styles.groupTitle },
                h('button', { type: 'button', style: { ...styles.btn, ...styles.btnSmall, border: 'none', padding: 0 }, onClick: () => setShowArchived((v) => !v) },
                  `${showArchived ? '▾' : '▸'} ${T.archived} (${groups.archived.length})`),
              ),
              showArchived ? groups.archived.map((it) => renderCard(it)) : null,
            ),
    ),
  )

  function renderGroup(status: string, label: string, list: Item[]): React.ReactElement | null {
    if (list.length === 0) return null
    return h('div', { key: status },
      h('div', { style: styles.groupTitle }, `${label} (${list.length})`),
      list.map((it) => renderCard(it)),
    )
  }

  function renderCard(it: Item): React.ReactElement {
    return h(Card, {
      key: `${it.id}:${it.version}`, item: it,
      onQuote: (x: Item) => void quoteItem(x),
      onEdit: (x: Item) => setEditing(x),
      onArchive: (x: Item) => void archive(x, x.archivedAt === null),
      onStatus: (x: Item, status: string) => void changeStatus(x, status),
    })
  }

  async function changeStatus(it: Item, status: string): Promise<void> {
    if (!workspaceHint) return
    const res = await api('updateItem', { workspaceHint, sessionId, id: it.id, status, version: it.version })
    if (!res.ok) {
      if (res.error?.code === 'conflict') { setError(T.conflict) } else setError(res.error?.message ?? T.error)
    }
    await loadBoards(workspaceHint)
    if (boardIdRef.current) await loadItems(workspaceHint, boardIdRef.current)
  }

  async function archive(it: Item, restore: boolean): Promise<void> {
    if (!workspaceHint) return
    const res = await api('archiveItem', { workspaceHint, sessionId, id: it.id, restore, version: it.version })
    if (!res.ok) setError(res.error?.message ?? T.error)
    await loadBoards(workspaceHint)
    if (boardIdRef.current) await loadItems(workspaceHint, boardIdRef.current)
  }
}

// ── 子组件 ──

function PinnedCard(props: { item: Item; onQuote: (it: Item) => void; onOpen: () => void; onStatus: (status: string) => void }): React.ReactElement {
  const { item } = props
  return h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, padding: '3px 0' }, className: 'wugu-pin-card' },
    h('span', { style: styles.badge }, CATEGORY_LABEL[item.category] ?? item.category),
    h('button', {
      type: 'button', title: item.title,
      style: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'left', background: 'transparent', border: 'none', color: colors.label, cursor: 'pointer', fontSize: 13, fontWeight: 600, padding: 0 },
      onClick: props.onOpen,
    }, item.title),
    h('button', { type: 'button', style: { ...styles.btn, ...styles.btnSmall }, onClick: () => props.onQuote(item), title: '引用到输入框' }, T.quote),
  )
}

function Card(props: { item: Item; onQuote: (it: Item) => void; onEdit: (it: Item) => void; onArchive: (it: Item) => void; onStatus: (it: Item, status: string) => void }): React.ReactElement {
  const { item } = props
  const [expanded, setExpanded] = useState(false)
  const summary = (item.body.split(/\r?\n/).find((l) => l.trim()) ?? '').slice(0, 120)
  const statuses = STATUS_ORDER[item.category] ?? []
  return h('div', { style: styles.card, className: 'wugu-card' },
    h('div', { style: { ...styles.row, alignItems: 'flex-start' } },
      h('span', { style: styles.badge }, CATEGORY_LABEL[item.category] ?? item.category),
      h('span', { style: { ...styles.badge }, }, STATUS_LABEL[item.status] ?? item.status),
      item.pinnedAt !== null ? h('span', { style: { ...styles.badge, borderColor: colors.accent, color: colors.accent } }, '📌') : null,
      h('div', { style: { ...styles.cardTitle, flex: 1 }, onClick: () => setExpanded((v) => !v), role: 'button' }, item.title),
    ),
    summary ? h('div', { style: { fontSize: 12, color: colors.secondary, marginTop: 4, wordBreak: 'break-word' } }, summary) : null,
    expanded && item.body.trim()
      ? h('div', { style: { fontSize: 12.5, color: colors.label, whiteSpace: 'pre-wrap', marginTop: 6, wordBreak: 'break-word' } }, item.body)
      : null,
    item.tags.length > 0 ? h('div', { style: styles.tags }, item.tags.map((t) => h('span', { key: t, style: styles.tag }, t))) : null,
    h('div', { style: styles.meta },
      `#${item.id} · 来源 ${(item.createdWorkspace ?? '—').slice(0, 18)}${item.createdSession ? ` · 会话 ${item.createdSession.slice(0, 8)}` : ''} · ${timeAgo(item.updatedAt)} · v${item.version}`),
    h('div', { style: { ...styles.row, marginTop: 6, flexWrap: 'wrap' } },
      h('button', { type: 'button', style: { ...styles.btn, ...styles.btnSmall }, onClick: () => props.onQuote(item) }, T.quote),
      h('button', { type: 'button', style: { ...styles.btn, ...styles.btnSmall }, onClick: () => props.onEdit(item) }, T.edit),
      item.archivedAt === null
        ? h('select', {
            'aria-label': T.statusLabel, value: item.status,
            style: { ...styles.select, flex: 'none', height: 24, fontSize: 12, width: 'auto', padding: '0 4px' },
            onChange: (e: any) => props.onStatus(item, e.target.value),
          }, statuses.map((s) => h('option', { key: s, value: s }, STATUS_LABEL[s] ?? s)))
        : null,
      item.archivedAt !== null
        ? h('button', { type: 'button', style: { ...styles.btn, ...styles.btnSmall }, onClick: () => props.onArchive(item) }, T.restore)
        : h('button', { type: 'button', style: { ...styles.btn, ...styles.btnSmall }, onClick: () => props.onArchive(item) }, T.archive),
    ),
  )
}

function ItemForm(props: {
  item: Item | null
  boards: Board[]
  defaultBoardId: string
  onCancel: () => void
  onSubmit: (payload: any) => Promise<boolean>
}): React.ReactElement {
  const { item } = props
  const [category, setCategory] = useState<Item['category']>(item?.category ?? 'work')
  const [status, setStatus] = useState(item?.status ?? 'todo')
  const [title, setTitle] = useState(item?.title ?? '')
  const [body, setBody] = useState(item?.body ?? '')
  const [tagsText, setTagsText] = useState((item?.tags ?? []).join(', '))
  const [pinned, setPinned] = useState(item?.pinnedAt !== null && item?.pinnedAt !== undefined)
  const [boardId, setBoardId] = useState(item?.boardId ?? props.defaultBoardId)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const statuses = STATUS_ORDER[category] ?? []

  useEffect(() => {
    if (!statuses.includes(status)) setStatus(statuses[0] ?? 'todo')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [category])

  const submit = async (e: any): Promise<void> => {
    e?.preventDefault?.()
    if (!title.trim()) { setErr(T.required); return }
    const tags = tagsText.split(/[,，、\n]/).map((s) => s.trim()).filter(Boolean)
    setBusy(true); setErr(null)
    try {
      const payload: any = { category, status, title, body, tags, pinned }
      if (item === null) payload.boardId = boardId
      await props.onSubmit(payload)
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : String(ex))
    } finally { setBusy(false) }
  }

  return h('form', { style: { ...styles.form, margin: '0 12px 8px', flexShrink: 0, maxHeight: '50vh', overflowY: 'auto' }, onSubmit: submit, className: 'wugu-form' },
    h('div', { style: { fontWeight: 600 } }, item === null ? T.newItem.replace('＋ ', '') : `${T.edit} #${item.id}`),
    item === null
      ? h('label', { style: styles.fieldLabel }, T.board,
          h('select', { style: { ...styles.select, width: '100%', marginTop: 2 }, value: boardId, onChange: (e: any) => setBoardId(e.target.value) },
            props.boards.map((b) => h('option', { key: b.id, value: b.id }, b.name))))
      : null,
    h('div', { style: { display: 'flex', gap: 6 } },
      h('label', { style: { ...styles.fieldLabel, flex: 1 } }, T.categoryLabel,
        h('select', { style: { ...styles.select, width: '100%', marginTop: 2 }, value: category, onChange: (e: any) => setCategory(e.target.value) },
          h('option', { value: 'work' }, T.work), h('option', { value: 'issue' }, T.issue), h('option', { value: 'decision' }, T.decision))),
      h('label', { style: { ...styles.fieldLabel, flex: 1 } }, T.statusLabel,
        h('select', { style: { ...styles.select, width: '100%', marginTop: 2 }, value: status, onChange: (e: any) => setStatus(e.target.value) },
          statuses.map((s) => h('option', { key: s, value: s }, STATUS_LABEL[s] ?? s)))),
    ),
    h('label', { style: styles.fieldLabel }, T.titleLabel,
      h('input', { style: { ...styles.input, marginTop: 2 }, value: title, maxLength: 200, onChange: (e: any) => setTitle(e.target.value), placeholder: '一句话标题（≤200 字）' })),
    h('label', { style: styles.fieldLabel }, T.bodyLabel,
      h('textarea', { style: { ...styles.textarea, marginTop: 2 }, value: body, onChange: (e: any) => setBody(e.target.value), placeholder: 'Markdown 正文：进展、复现步骤、决议理由…' })),
    h('label', { style: styles.fieldLabel }, T.tagsLabel,
      h('input', { style: { ...styles.input, marginTop: 2 }, value: tagsText, onChange: (e: any) => setTagsText(e.target.value), placeholder: '逗号分隔，如：登录, token, 刷新' })),
    h('label', { style: { ...styles.row, fontSize: 12.5, cursor: 'pointer' } },
      h('input', { type: 'checkbox', checked: pinned, onChange: (e: any) => setPinned(e.target.checked) }), T.pinnedLabel),
    err ? h('div', { style: styles.error }, err) : null,
    h('div', { style: { ...styles.row, justifyContent: 'flex-end' } },
      h('button', { type: 'button', style: styles.btn, onClick: props.onCancel }, T.cancel),
      h('button', { type: 'submit', style: { ...styles.btn, ...styles.btnPrimary }, disabled: busy }, busy ? '…' : T.save)),
  )
}

// ── 管理视图（共享板 / 工作区连接/断开） ──

function ManageView(props: { api: NonNullable<PanelDeps['api']>; workspaceHint: string; onBack: () => void }): React.ReactElement {
  const { api } = props
  const [shared, setShared] = useState<Array<{ board: Board; assignedWorkspaceIds: string[] }>>([])
  const [workspaces, setWorkspaces] = useState<any[]>([])
  const [migrations, setMigrations] = useState<any[]>([])
  const [newName, setNewName] = useState('')
  const [selectedWs, setSelectedWs] = useState<string[]>([])
  const [msg, setMsg] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [wsDisabled, setWsDisabled] = useState<string[]>([])

  const reload = useCallback(async () => {
    const [b, w, m] = await Promise.all([
      api('boards', { workspaceHint: props.workspaceHint || 'manage', manage: true, includeArchived: true }),
      api('workspaces'),
      api('migrations'),
    ])
    if (b.ok) setShared(b.value.sharedBoards ?? [])
    if (w.ok) setWorkspaces(w.value ?? [])
    if (m.ok) setMigrations(m.value ?? [])
  }, [api, props.workspaceHint])

  const toggleWsDisable = useCallback(async (workspaceId: string, disabled: boolean) => {
    const res = await api('setWorkspaceDisabled', { workspaceHint: workspaceId, disabled })
    if (!res.ok) { setErr(res.error?.message ?? T.error); return }
    setWsDisabled((cur) => disabled ? [...cur, workspaceId] : cur.filter((x) => x !== workspaceId))
    const okMsg = disabled ? T.workspaceDisabledOn : T.workspaceEnabledOn
    setMsg(okMsg); setTimeout(() => setMsg((cur) => (cur === okMsg ? null : cur)), 2500)
  }, [api])

  useEffect(() => { void reload() }, [reload])

  const run = async (action: string, payload: Record<string, unknown>, okMsg: string): Promise<void> => {
    setErr(null); setMsg(null)
    const res = await api(action, { workspaceHint: props.workspaceHint || 'manage', ...payload })
    if (!res.ok) { setErr(res.error?.message ?? T.error); return }
    setMsg(okMsg); await reload()
    setTimeout(() => setMsg((cur) => (cur === okMsg ? null : cur)), 2500)
  }

  return h('div', { style: { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 } },
    h('div', { style: styles.topbar },
      h('button', { type: 'button', style: styles.btn, onClick: props.onBack }, `← ${T.back}`),
      h('div', { style: { fontWeight: 600, fontSize: 14 } }, T.manageTitle)),
    err ? h('div', { style: { ...styles.error, padding: '0 12px' } }, err) : null,
    msg ? h('div', { style: { ...styles.ok, padding: '0 12px' } }, msg) : null,
    h('div', { style: styles.scroll },
      // ── 共享板 ──
      h('div', { style: styles.section },
        h('div', { style: { fontWeight: 600, margin: '6px 0' } }, T.sharedBoards),
        h('div', { style: { ...styles.row, marginBottom: 8 } },
          h('input', { style: styles.input, placeholder: T.newSharedPlaceholder, value: newName, onChange: (e: any) => setNewName(e.target.value) }),
          h('button', { type: 'button', style: { ...styles.btn, ...styles.btnPrimary }, disabled: !newName.trim(), onClick: async () => { await run('createSharedBoard', { name: newName }, T.saved); setNewName('') } }, T.createShared),
        ),
        shared.length === 0 ? h('div', { style: { ...styles.empty, padding: '8px 0' } }, T.noShared) : null,
        shared.map((s) => h('div', { key: s.board.id, style: styles.card },
          h('div', { style: styles.row },
            h('div', { style: { fontWeight: 600, flex: 1, wordBreak: 'break-word' } }, `${s.board.name}${s.board.archivedAt !== null ? '（已归档）' : ''}`),
            h('span', { style: styles.meta }, s.board.stats.active + ' 活跃'),
            h('button', { type: 'button', style: { ...styles.btn, ...styles.btnSmall }, onClick: () => {
              const promptFn = (globalThis as { prompt?: (msg?: string, def?: string) => string | null }).prompt
              const name = promptFn ? promptFn(T.boardName, s.board.name) : null
              if (name && name.trim()) void run('renameBoard', { boardId: s.board.id, name: name.trim() }, T.saved)
            } }, T.rename),
            h('button', { type: 'button', style: { ...styles.btn, ...styles.btnSmall }, onClick: () => void run('archiveBoard', { boardId: s.board.id, restore: s.board.archivedAt !== null }, T.saved) }, s.board.archivedAt !== null ? T.restore : T.archive),
          ),
          h('div', { style: styles.meta }, `#${s.board.id} · ${s.assignedWorkspaceIds.length === 0 ? T.unassigned : `${s.assignedWorkspaceIds.length} ${T.members}`}`),
          h('div', { style: { marginTop: 6 } },
            h('div', { style: styles.fieldLabel }, T.assignWorkspaces),
            workspaces.length === 0
              ? h('div', { style: styles.meta }, '—')
              : workspaces.map((w) => h('label', { key: w.workspaceId, style: { display: 'flex', gap: 6, alignItems: 'center', fontSize: 12.5, marginTop: 3, cursor: s.board.archivedAt !== null ? 'not-allowed' : 'pointer' } },
                  h('input', {
                    type: 'checkbox', disabled: s.board.archivedAt !== null,
                    checked: s.assignedWorkspaceIds.includes(w.workspaceId),
                    onChange: (e: any) => void run(e.target.checked ? 'assignShared' : 'unassignShared', { boardId: s.board.id, workspaceId: w.workspaceId }, T.saved),
                  }),
                  h('span', { title: w.path }, `${w.title}（${w.path}）`))),
          ),
        )),
      ),
      // ── 工作区连接 ──
      h('div', { style: styles.section },
        h('div', { style: { fontWeight: 600, margin: '6px 0' } }, T.workspaces),
        h('div', { style: { ...styles.fieldLabel, marginBottom: 6 } }, T.connectHint),
        workspaces.map((w) => {
          const isWsDisabled = w.disabled === true || wsDisabled.includes(w.workspaceId)
          return h('div', { key: w.workspaceId, style: { ...styles.card } },
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 6 } },
              h('input', { type: 'checkbox', checked: selectedWs.includes(w.workspaceId), onChange: (e: any) => setSelectedWs((cur) => e.target.checked ? [...cur, w.workspaceId] : cur.filter((x) => x !== w.workspaceId)) }),
              h('div', { style: { flex: 1, minWidth: 0 } },
                h('div', { style: { fontWeight: 600, fontSize: 13 } }, w.title, isWsDisabled ? h('span', { style: { marginLeft: 6, fontSize: 11.5, color: colors.danger, fontWeight: 400 } }, T.workspaceDisabledState) : null),
                h('div', { style: styles.meta, title: w.path }, `${w.path}`),
                h('div', { style: styles.meta }, `${w.connected ? T.connected : T.notConnected} · ${T.primaryBoard}: ${w.primaryBoardName ?? '—'}${w.connected ? ` · ${w.memberWorkspaceIds.length} ${T.members}` : ''}`),
              ),
              w.connected && w.memberWorkspaceIds.length > 1
                ? h('button', { type: 'button', style: { ...styles.btn, ...styles.btnSmall }, onClick: () => {
                    const confirmFn = (globalThis as { confirm?: (msg?: string) => boolean }).confirm
                    if (!confirmFn || confirmFn(T.disconnectConfirm)) void run('disconnectWorkspace', { workspaceId: w.workspaceId, moveOut: true }, T.disconnectDone)
                  } }, T.disconnect)
                : null,
            ),
            h('button', { type: 'button', style: { ...styles.btn, ...styles.btnSmall, marginTop: 6 }, title: isWsDisabled ? T.workspaceDisabledState : undefined, onClick: () => void toggleWsDisable(w.workspaceId, !isWsDisabled) }, isWsDisabled ? `🔓 ${T.enableWorkspace}` : `⏸ ${T.disableWorkspace}`),
          )
        }),
        h('div', { style: { ...styles.row, marginTop: 6 } },
          h('button', {
            type: 'button', style: { ...styles.btn, ...styles.btnPrimary }, disabled: selectedWs.length < 2,
            onClick: async () => { await run('connectWorkspaces', { workspaceIds: selectedWs }, T.connectDone); setSelectedWs([]) },
          }, `${T.connect}${selectedWs.length > 0 ? ` (${selectedWs.length} ${T.selected})` : ''}`),
        ),
      ),
      // ── 迁移记录 ──
      h('div', { style: styles.section },
        h('div', { style: { fontWeight: 600, margin: '6px 0' } }, T.migrations),
        migrations.length === 0 ? h('div', { style: styles.meta }, T.noMigrations) : migrations.map((m) => h('div', { key: m.id, style: styles.meta }, `${m.kind} · ${m.state}${m.error ? ` · ${T.failed}: ${m.error}` : ''} · #${m.id}`)),
      ),
    ),
  )
}

// ── 工具函数 ──

/**
 * 暂时禁用开关的胶囊样式：
 *  - off（未禁用）：中性灰、透明底，悬停时才出现描边（由调用方以外的 CSS 不参与，此处仅静态）；
 *  - on（已禁用）：红色实底 + 白字，一眼看出“这个范围当前没有看板注入”。
 */
function toggleChipStyle(disabled: boolean): React.CSSProperties {
  return {
    display: 'inline-flex', alignItems: 'center', gap: 3, height: 24, padding: '0 9px', borderRadius: 999,
    fontSize: 11.5, cursor: 'pointer', whiteSpace: 'nowrap', fontWeight: disabled ? 600 : 400,
    border: `1px solid ${disabled ? 'transparent' : colors.border}`,
    color: disabled ? '#fff' : colors.secondary,
    background: disabled ? colors.danger : 'transparent',
    transition: 'background-color 120ms ease, color 120ms ease, border-color 120ms ease',
  }
}

async function insertQuoteText(
  inputActions: PanelDeps['inputActions'] | undefined,
  text: string,
  _copyToClipboard?: NonNullable<PanelDeps['copyToClipboard']>,
): Promise<boolean> {
  if (!inputActions) return false
  try {
    // 首选：作为引用插入（不改写用户已输入的草稿；发送时带 Markdown 引用块）
    // 若当前输入框动作不可用（例如右侧栏处于别的会话视图），降级为复制到剪贴板。
    if (typeof inputActions.insertQuote === 'function') {
      const ok = inputActions.insertQuote(text)
      if (ok) return true
    }
    // 次选：按当前光标/修订号插入纯文本
    if (typeof inputActions.captureInsertion === 'function' && typeof inputActions.insertText === 'function') {
      const span = inputActions.captureInsertion()
      const ok = await inputActions.insertText(`\n${text}`, span)
      if (ok) return true
    }
  } catch { /* fallthrough */ }
  return false
}

function timeAgo(ts: number): string {
  const diff = Date.now() - ts
  if (diff < 60_000) return '刚刚'
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`
  if (diff < 30 * 86_400_000) return `${Math.floor(diff / 86_400_000)} 天前`
  return new Date(ts).toLocaleDateString('zh-CN')
}

function findWorkspaceByCwd(list: Array<{ workspaceId?: string; id?: string; path?: string }>, cwd: string | null): string | null {
  if (!cwd) return null
  const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
  const target = norm(cwd)
  const hit = list.find((w) => w.path && norm(w.path) === target)
  return hit ? String(hit.workspaceId ?? hit.id) : null
}
