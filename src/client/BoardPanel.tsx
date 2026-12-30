/**
 * 右侧栏看板面板（session-scoped，v0.5.1 视觉改版 + 子条目数量徽标）：
 *  - 板切换 + 管理入口；暂时禁用开关（工作区 / 对话，短文字；禁用态红底白字）
 *  - 置顶区（固定、紧凑、一键引用）
 *  - 树视图：主题根 → 逐级子条目（信息 / 任务；任务状态 todo/doing/done，手动点击切换，不级联）
 *  - 每个条目行显示：类型徽章、标题、子条目数量徽标（「N 子条目」）、任务状态胶囊、子树进度点（琥珀黄/绿）
 *  - 子树进度色彩标志：琥珀黄=子树还有未完成任务；绿=有任务且全部完成；无任务=不显示
 *  - 树内联「＋ 子条目」新增（挂在当前节点下，新条目放同级末尾）、移动（同板改父）、归档/恢复、物理删除二次确认
 *  - 手动编辑（标题/正文/标签/类型/状态；全文表单带 version；追加正文 append 不覆盖他人修改）
 *  - 变更历史抽屉：按节点分页加载（history_log，含人工与 AI 操作）
 *  - 引用按钮：插入当前会话输入框草稿（不可用时复制到剪贴板）
 *
 * 视觉：所有样式集中在 BoardCss.ts（启动时由 client.ts 注入 <style data-wugu-board-css>），
 *       仅少量动态值（缩进、颜色、透明度）走内联。类名全部 .wugu-* 前缀。
 */
import * as React from 'react'
import { zh as T } from '../i18n.js'
import type { Board, HistoryPage, HistoryRow, Item, ItemKind, PanelDeps, ProgressDot } from './types.js'

const { useState, useEffect, useRef, useMemo, useCallback } = React
const h = React.createElement

const STATUS_LABEL: Record<string, string> = { todo: '待办', doing: '进行中', done: '已完成' }
const STATUS_CLASS: Record<string, string> = { todo: 'wugu-status-todo', doing: 'wugu-status-doing', done: 'wugu-status-done' }

type PanelProps = Partial<PanelDeps> & { [k: string]: unknown }
type EditingState = { mode: 'new-theme' } | { mode: 'new-child'; parent: Item } | { mode: 'edit'; item: Item } | null

function kindOf(it: Item): ItemKind { return it.kind === 'task' ? 'task' : 'info' }
function progressDot(it: Item): ProgressDot {
  const p = it.progress
  if (!p || p.total === 0) return 'none'
  return p.done >= p.total ? 'green' : 'amber'
}
function firstLine(body: string, n: number): string {
  const line = (body.split(/\r?\n/).find((l) => l.trim()) ?? '').trim()
  return line.length > n ? `${line.slice(0, n)}…` : line
}
function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ')
}

/** 进度点（琥珀=未完成 / 绿=全部完成）；无色时不占视觉（保留占位对齐） */
function ProgressDotView(props: { item: Item }): React.ReactElement {
  const dot = progressDot(props.item)
  if (dot === 'none') return h('span', { className: 'wugu-progress-dot', style: { background: 'transparent', boxShadow: 'none' }, 'aria-hidden': true })
  return h('span', {
    className: 'wugu-progress-dot',
    style: { background: dot === 'green' ? '#16a34a' : '#d97706', color: dot === 'green' ? '#16a34a' : '#d97706' },
    title: dot === 'green' ? `${T.allDone}（${props.item.progress.done}/${props.item.progress.total}）` : `${T.childrenProgress} ${props.item.progress.done}/${props.item.progress.total}`,
  })
}

export function BoardPanel(props: PanelProps): React.ReactElement {
  const sessionId = props.sessionId ?? ''
  const api: NonNullable<PanelDeps['api']> = props.api ?? (async () => ({ ok: false, error: { code: 'no_api', message: 'wugu-board API 不可用' } }))
  const inputActions = props.inputActions
  const copyToClipboard: NonNullable<PanelDeps['copyToClipboard']> = props.copyToClipboard ?? (async () => false)
  const cwd = typeof props.cwd === 'string' ? props.cwd : null
  const useProjection = props.useProjection as ((key: string) => unknown) | undefined
  const useSession = props.useSession as ((sel: (s: any) => unknown) => unknown) | undefined
  const projectedCwd = typeof useProjection === 'function' ? (useProjection('workingDirectory') as string | undefined) : undefined
  const sessionCwd = typeof useSession === 'function'
    ? (useSession((s: any) => (typeof s?.cwd === 'string' ? s.cwd : typeof s?.directory === 'string' ? s.directory : typeof s?.workingDirectory === 'string' ? s.workingDirectory : undefined)) as string | undefined)
    : undefined
  const effectiveCwd = cwd ?? projectedCwd ?? sessionCwd ?? null
  const workspaceHint = useMemo(() => {
    if (props.workspaceId) return String(props.workspaceId)
    if (effectiveCwd) return `path:${effectiveCwd}`
    return sessionId ? `session:${sessionId}` : null
  }, [props.workspaceId, effectiveCwd, sessionId])

  const [boards, setBoards] = useState<Board[]>([])
  const [boardId, setBoardId] = useState<string>('')
  const [items, setItems] = useState<Item[]>([])
  const [nodesById, setNodesById] = useState<Map<string, Item>>(new Map())
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [info, setInfo] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [kindFilter, setKindFilter] = useState<'' | ItemKind>('')
  const [showArchive, setShowArchive] = useState(false)
  const [showDone, setShowDone] = useState(true)
  const [editing, setEditing] = useState<EditingState>(null)
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set())
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(new Set())
  const [childrenByParent, setChildrenByParent] = useState<Record<string, { ids: string[]; total: number; nextOffset: number | null }>>({})
  const [moving, setMoving] = useState<Item | null>(null)
  const [historyOf, setHistoryOf] = useState<Item | null>(null)
  const [history, setHistory] = useState<HistoryPage | null>(null)
  const [historyBusy, setHistoryBusy] = useState(false)
  const [view, setView] = useState<'board' | 'manage'>('board')
  const [disabledState, setDisabledState] = useState<{ workspaceDisabled: boolean; sessionDisabled: boolean; disabled: boolean; scope: 'workspace' | 'session' | null }>({ workspaceDisabled: false, sessionDisabled: false, disabled: false, scope: null })
  const seqRef = useRef(0)
  const boardIdRef = useRef('')
  boardIdRef.current = boardId

  const flash = useCallback((msg: string | null) => {
    setInfo(msg)
    if (msg) setTimeout(() => setInfo((cur) => (cur === msg ? null : cur)), 2500)
  }, [])

  const applyNodes = useCallback((list: Item[]) => {
    setItems(list)
    setNodesById(() => { const m = new Map<string, Item>(); for (const it of list) m.set(it.id, it); return m })
  }, [])

  const loadBoards = useCallback(async (ws: string) => {
    const res = await api('boards', { workspaceHint: ws })
    if (!res.ok) { setError(res.error?.message ?? T.error); return }
    const list: Board[] = res.value.boards ?? []
    setBoards(list)
    setBoardId((cur) => (cur && list.some((b) => b.id === cur) ? cur : list[0]?.id ?? ''))
  }, [api])

  const loadItems = useCallback(async (ws: string, bid: string) => {
    if (!bid) { applyNodes([]); return }
    setLoading(true)
    try {
      const res = await api('boardItems', { workspaceHint: ws, boardId: bid, includeArchived: true, includeTerminal: true })
      if (res.ok) applyNodes(res.value.items ?? [])
      else setError(res.error?.message ?? T.error)
    } finally { setLoading(false) }
  }, [api, applyNodes])

  const refresh = useCallback(async (ws: string) => {
    await loadBoards(ws)
    if (boardIdRef.current) await loadItems(ws, boardIdRef.current)
  }, [loadBoards, loadItems])

  useEffect(() => {
    if (!workspaceHint) return
    void loadBoards(workspaceHint)
    void api('cursor').then((r) => { if (r.ok) seqRef.current = r.value.seq })
    void api('disabledState', { workspaceHint, sessionId }).then((r) => {
      if (r.ok && r.value) setDisabledState({ workspaceDisabled: r.value.workspaceDisabled === true, sessionDisabled: r.value.sessionDisabled === true, disabled: r.value.disabled === true, scope: r.value.scope ?? null })
    })
  }, [workspaceHint, sessionId, loadBoards, api])

  useEffect(() => {
    if (!workspaceHint || !boardId) return
    setExpandedIds(new Set()); setCollapsedIds(new Set()); setChildrenByParent({}); setEditing(null); setMoving(null); setHistoryOf(null)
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
        if ((events ?? []).length > 0) void refresh(workspaceHint)
      } catch { /* ignore */ }
    }, 5000)
    return () => { alive = false; clearInterval(timer) }
  }, [workspaceHint, api, refresh])

  const toggleDisable = useCallback(async (kind: 'workspace' | 'session', disable: boolean) => {
    if (!workspaceHint) return
    const res = await api(kind === 'workspace' ? 'setWorkspaceDisabled' : 'setSessionDisabled', { workspaceHint, sessionId, disabled: disable })
    if (!res.ok) { setError(res.error?.message ?? T.error); return }
    if (res.value) setDisabledState({ workspaceDisabled: res.value.workspaceDisabled === true, sessionDisabled: res.value.sessionDisabled === true, disabled: res.value.disabled === true, scope: res.value.scope ?? null })
    flash(kind === 'workspace' ? (disable ? T.workspaceDisabledOn : T.workspaceEnabledOn) : (disable ? T.sessionDisabledOn : T.sessionEnabledOn))
  }, [workspaceHint, sessionId, api, flash])

  const quoteItem = useCallback(async (it: Item) => {
    const text = `[看板 #${it.id}] ${it.title}`
    const inserted = await insertQuoteText(inputActions as any, text, copyToClipboard)
    if (inserted) { flash(T.quoted); return }
    const copied = await copyToClipboard(text)
    flash(copied ? T.quoteCopied : text)
  }, [inputActions, copyToClipboard, flash])

  const reportErr = useCallback((res: { ok: boolean; error?: { code?: string; message?: string } }): boolean => {
    if (res.ok) return false
    setError(res.error?.code === 'conflict' ? T.conflict : res.error?.message ?? T.error)
    return true
  }, [])

  // ── 子条目懒加载（分页） ──
  const loadChildren = useCallback(async (parent: Item, offset = 0) => {
    if (!workspaceHint) return
    const res = await api('children', { workspaceHint, parentId: parent.id, offset, limit: 50 })
    if (!res.ok) { if (res.error?.code !== 'archived') reportErr(res); return }
    const list: Item[] = res.value.children ?? []
    setNodesById((cur) => { const m = new Map(cur); for (const k of list) m.set(k.id, k); return m })
    setChildrenByParent((cur) => {
      const prev = offset === 0 ? [] : cur[parent.id]?.ids ?? []
      const ids = [...prev, ...list.map((k) => k.id)]
      return { ...cur, [parent.id]: { ids: Array.from(new Set(ids)), total: res.value.total ?? ids.length, nextOffset: res.value.nextOffset ?? null } }
    })
  }, [workspaceHint, api, reportErr])

  const expand = useCallback((it: Item) => {
    setExpandedIds((cur) => new Set(cur).add(it.id))
    setCollapsedIds((cur) => { const n = new Set(cur); n.delete(it.id); return n })
    if (!childrenByParent[it.id]) void loadChildren(it, 0)
  }, [childrenByParent, loadChildren])

  const collapse = useCallback((it: Item) => {
    setCollapsedIds((cur) => new Set(cur).add(it.id))
    setExpandedIds((cur) => { const n = new Set(cur); n.delete(it.id); return n })
  }, [])

  // ── 树结构：可见节点集合 + 每个节点的子 id（置顶统一放最上面，不在树内重复显示） ──
  const live = useMemo(() => {
    const visibleAt = (it: Item, seen = new Set<string>()): boolean => {
      if (it.archivedAt !== null) return false
      if (seen.has(it.id)) return false
      seen.add(it.id)
      if (it.parentId === null) return true
      const p = nodesById.get(it.parentId)
      return p ? visibleAt(p, seen) : false
    }
    const visIds = new Set<string>()
    for (const it of nodesById.values()) if (visibleAt(it)) visIds.add(it.id)
    const childIds = new Map<string, string[]>()
    for (const it of nodesById.values()) {
      if (it.parentId === null) continue
      const arr = childIds.get(it.parentId) ?? []
      arr.push(it.id)
      childIds.set(it.parentId, arr)
    }
    const sortIds = (ids: string[]): string[] => ids.slice().sort((a, b) => {
      const x = nodesById.get(a)!, y = nodesById.get(b)!
      const px = x.pinnedAt, py = y.pinnedAt
      if (px !== null && py !== null) return (px - py) || (y.sortOrder - x.sortOrder) || (x.createdAt - y.createdAt) || x.id.localeCompare(y.id)
      if (px !== null) return -1
      if (py !== null) return 1
      return (y.sortOrder - x.sortOrder) || (x.createdAt - y.createdAt) || x.id.localeCompare(y.id)
    })
    return { visible: (it: Item) => visIds.has(it.id), sortIds, liveChildren: (parentId: string) => sortIds((childIds.get(parentId) ?? []).filter((id) => visIds.has(id))) }
  }, [nodesById])

  const q = query.trim().toLowerCase()
  const matchesQuery = useCallback((it: Item): boolean => {
    if (kindFilter && kindOf(it) !== kindFilter) return false
    if (!q) return true
    const hay = `${it.title}\n${it.body}\n${it.tags.join(' ')}`.toLowerCase()
    if (hay.includes(q)) return true
    // 父标题命中时带上子节点
    if (it.path && it.path.some((n) => n.title.toLowerCase().includes(q))) return true
    return false
  }, [q, kindFilter])

  const pinnedItems = useMemo(() => {
    const ps = items.filter((it) => live.visible(it) && it.pinnedAt !== null)
    return ps.sort((a, b) => (b.pinnedAt ?? 0) - (a.pinnedAt ?? 0))
  }, [items, live])

  // 主题根（所有 parentId===null 且未被归档/折叠）
  const roots = useMemo(() => {
    const rs = items.filter((it) => it.parentId === null && live.visible(it))
    rs.sort((a, b) => (b.updatedAt - a.updatedAt) || a.id.localeCompare(b.id))
    return rs.filter((r) => matchesQuery(r) || descendantMatches(r.id, new Set()))
  }, [items, live, matchesQuery])

  function descendantMatches(id: string, seen: Set<string>): boolean {
    if (seen.has(id)) return false
    seen.add(id)
    for (const cid of live.liveChildren(id)) {
      const c = nodesById.get(cid)
      if (!c) continue
      if (matchesQuery(c) || descendantMatches(cid, seen)) return true
    }
    return false
  }

  // ── 操作 ──
  const reloadAfterWrite = useCallback(async () => {
    if (!workspaceHint) return
    await refresh(workspaceHint)
    // 若有展开过的子列表，重新按需加载
    setChildrenByParent({})
    const exp = expandedIds
    setExpandedIds(new Set())
    setCollapsedIds((cur) => { const n = new Set(cur); for (const id of exp) n.delete(id); return n })
  }, [workspaceHint, refresh, expandedIds])

  const changeStatus = useCallback(async (it: Item, status: string) => {
    if (!workspaceHint) return
    const res = await api('statusItem', { workspaceHint, sessionId, id: it.id, status, expectedVersion: it.version })
    if (reportErr(res)) { await refresh(workspaceHint); return }
    await refresh(workspaceHint)
  }, [workspaceHint, sessionId, api, reportErr, refresh])

  const togglePin = useCallback(async (it: Item) => {
    if (!workspaceHint) return
    const res = await api('pinItem', { workspaceHint, sessionId, id: it.id, pinned: it.pinnedAt === null, expectedVersion: it.version })
    if (reportErr(res)) return
    await refresh(workspaceHint)
  }, [workspaceHint, sessionId, api, reportErr, refresh])

  const archive = useCallback(async (it: Item, restore: boolean) => {
    if (!workspaceHint) return
    const res = await api('archiveItem', { workspaceHint, sessionId, id: it.id, restore, version: it.version })
    if (reportErr(res)) return
    await reloadAfterWrite()
  }, [workspaceHint, sessionId, api, reportErr, reloadAfterWrite])

  const deleteNode = useCallback(async (it: Item) => {
    if (!workspaceHint) return
    const prev = await api('deletionPreview', { workspaceHint, id: it.id })
    if (reportErr(prev) || !prev.ok) return
    const nodes: Array<{ id: string; title: string }> = prev.value?.nodes ?? []
    const confirmFn = (globalThis as { confirm?: (msg?: string) => boolean }).confirm
    const msg = `${T.deleteConfirm}\n\n${nodes.map((n) => `• ${n.title} (#${n.id})`).join('\n')}`
    if (confirmFn && !confirmFn(msg)) return
    const res = await api('deleteItem', { workspaceHint, sessionId, id: it.id, version: it.version })
    if (reportErr(res)) return
    flash(T.saved)
    await reloadAfterWrite()
  }, [workspaceHint, sessionId, api, reportErr, reloadAfterWrite, flash])

  const openHistory = useCallback(async (it: Item) => {
    if (!workspaceHint) return
    setHistoryOf(it); setHistory(null); setHistoryBusy(true)
    try {
      const res = await api('history', { workspaceHint, id: it.id, limit: 20 })
      if (reportErr(res)) return
      setHistory(res.value ?? { records: [], nextCursor: null })
    } finally { setHistoryBusy(false) }
  }, [workspaceHint, api, reportErr])

  const moreHistory = useCallback(async () => {
    if (!workspaceHint || !historyOf || !history?.nextCursor) return
    setHistoryBusy(true)
    try {
      const res = await api('history', { workspaceHint, id: historyOf.id, limit: 20, cursor: history.nextCursor })
      if (reportErr(res)) return
      setHistory((cur) => ({ records: [...(cur?.records ?? []), ...(res.value?.records ?? [])], nextCursor: res.value?.nextCursor ?? null }))
    } finally { setHistoryBusy(false) }
  }, [workspaceHint, historyOf, history, api, reportErr])

  const submitMove = useCallback(async (it: Item, target: { parentId: string | null; index?: number }) => {
    if (!workspaceHint) return
    const res = await api('moveItem', { workspaceHint, sessionId, id: it.id, parentId: target.parentId, index: target.index, expectedVersion: it.version })
    if (reportErr(res)) return
    setMoving(null); flash(T.saved)
    await reloadAfterWrite()
  }, [workspaceHint, sessionId, api, reportErr, reloadAfterWrite, flash])

  // ── 渲染：节点卡片（递归树） ──
  function renderNode(it: Item, depth: number, keyPrefix: string): React.ReactElement {
    const kind = kindOf(it)
    const hasLoaded = childrenByParent[it.id] !== undefined
    const loadedIds = hasLoaded ? childrenByParent[it.id]!.ids : []
    const liveKids = live.liveChildren(it.id)
    const kids = liveKids.length > 0 ? liveKids : loadedIds.filter((id) => { const k = nodesById.get(id); return !!k && live.visible(k) })
    // 按「显示已完成」过滤任务终态
    const visibleKids = showDone ? kids : kids.filter((id) => { const k = nodesById.get(id); return !(k && k.kind === 'task' && k.status === 'done') })
    const kidTotal = childrenByParent[it.id]?.total ?? kids.length
    const isCollapsed = collapsedIds.has(it.id)
    const expanded = (expandedIds.has(it.id) || hasLoaded) && !isCollapsed
    const showKids = q !== '' || kindFilter !== ''
    const shouldShow = showKids ? true : expanded
    const archivedSelf = it.archivedAt !== null
    const matched = matchesQuery(it)
    const pinned = it.pinnedAt !== null
    const togglable = toToggleCollapsed(it)
    const treeCounts = it.tree ?? { direct: kids.length, total: it.progress.total }
    const directCount = treeCounts.direct
    const hasChildren = directCount > 0
    return h('div', { key: `${keyPrefix}:${it.id}`, className: 'wugu-node', 'data-id': it.id },
      h('div', { className: 'wugu-node-card' },
        h('div', { className: 'wugu-node-row' },
          h('button', {
            type: 'button', className: 'wugu-indent', disabled: !hasChildren,
            title: !hasChildren ? '无子条目' : (togglable ? T.expand : T.collapse),
            'aria-expanded': togglable,
            onClick: () => { if (togglable) void expand(it); else if (hasChildren) collapse(it) },
          }, hasChildren ? (togglable ? '▸' : '▾') : '·'),
          h(ProgressDotView, { item: it }),
          h('div', { className: 'wugu-node-body' },
            h('div', { className: 'wugu-node-line' },
              h('span', { className: cx('wugu-kind-badge', kind === 'task' ? 'wugu-kind-task' : 'wugu-kind-info') }, kind === 'task' ? T.kindTask : T.kindInfo),
              pinned ? h('span', { className: 'wugu-pin-mark', title: T.pinnedLabel }, '📌') : null,
              kind === 'task' && !archivedSelf
                ? h('select', {
                    'aria-label': T.statusLabel, value: it.status ?? 'todo',
                    className: cx('wugu-status-select', STATUS_CLASS[it.status ?? 'todo']),
                    onClick: (e: any) => e.stopPropagation(),
                    onChange: (e: any) => void changeStatus(it, e.target.value),
                  }, (['todo', 'doing', 'done'] as const).map((s) => h('option', { key: s, value: s }, STATUS_LABEL[s] ?? s)))
                : kind === 'task' && archivedSelf
                  ? h('span', { className: cx('wugu-chip-badge', STATUS_CLASS[it.status ?? 'todo']) }, STATUS_LABEL[it.status ?? 'todo'] ?? it.status)
                  : null,
              h('span', { className: cx('wugu-node-title', archivedSelf && 'wugu-node-title-archived') }, it.title),
              h('span', {
                className: 'wugu-child-count',
                'data-empty': !hasChildren,
                'data-has-children': hasChildren,
                title: hasChildren ? `${T.childCount}：${directCount}${treeCounts.total > directCount ? ` · ${T.descendantCount}：${treeCounts.total}` : ''}` : `无${T.childCount}`,
              }, `${directCount} ${T.childCount}`),
            ),
            it.body.trim() && (showKids || shouldShow || pinned || matched)
              ? h('div', { className: 'wugu-summary' }, firstLine(it.body, 110))
              : null,
            it.tags.length > 0 ? h('div', { className: 'wugu-tags' }, it.tags.map((t) => h('span', { key: t, className: 'wugu-tag' }, t))) : null,
            h('div', { className: 'wugu-actions' },
              h('button', { type: 'button', className: 'wugu-action', onClick: () => void quoteItem(it), title: '引用到输入框' }, T.quote),
              !archivedSelf ? h('button', { type: 'button', className: 'wugu-action', onClick: () => setEditing({ mode: 'new-child', parent: it }) }, '＋ ' + T.addChild) : null,
              !archivedSelf ? h('button', { type: 'button', className: 'wugu-action', onClick: () => setEditing({ mode: 'edit', item: it }) }, T.edit) : null,
              !archivedSelf ? h('button', { type: 'button', className: 'wugu-action', onClick: () => void togglePin(it) }, pinned ? T.unpinItem : T.pinItem) : null,
              !archivedSelf ? h('button', { type: 'button', className: 'wugu-action', onClick: () => setMoving(it) }, T.move) : null,
              h('button', { type: 'button', className: 'wugu-action', onClick: () => void openHistory(it) }, `🕘 ${T.history}`),
              archivedSelf
                ? h('button', { type: 'button', className: 'wugu-action', onClick: () => void archive(it, true) }, T.restore)
                : h('button', { type: 'button', className: 'wugu-action', onClick: () => void archive(it, false) }, T.archive),
              h('button', { type: 'button', className: 'wugu-action wugu-action-danger', onClick: () => void deleteNode(it) }, T.delete),
            ),
            h('div', { className: 'wugu-meta' }, `#${it.id} · ${timeAgo(it.updatedAt)} · v${it.version}${it.parentId === null ? '' : ` · ${T.depth ?? '层级'} ${it.depth}`}`),
          ),
        ),
      ),
      shouldShow && visibleKids.length > 0
        ? h('div', { className: 'wugu-children' },
            visibleKids.map((kid) => { const k = nodesById.get(kid); return k ? renderNode(k, depth + 1, `${keyPrefix}/${it.id}`) : null }),
            childrenByParent[it.id]?.nextOffset !== null && childrenByParent[it.id]?.nextOffset !== undefined
              ? h('button', { type: 'button', className: 'wugu-btn wugu-btn-sm wugu-load-more', onClick: () => void loadChildren(it, childrenByParent[it.id]!.nextOffset ?? 0) }, `${T.moreChildren} (${visibleKids.length}/${kidTotal})`)
              : null,
          )
        : null,
    )
  }

  function toToggleCollapsed(it: Item): boolean {
    const hasKids = live.liveChildren(it.id).length > 0 || (childrenByParent[it.id]?.total ?? 0) > 0 || (it.tree?.direct ?? it.progress.total) > 0
    if (!hasKids) return false
    const isCollapsed = collapsedIds.has(it.id)
    const expanded = (expandedIds.has(it.id) || childrenByParent[it.id] !== undefined) && !isCollapsed
    return !expanded
  }

  const archivedRoots = useMemo(() => {
    if (!showArchive) return []
    const result: Item[] = []
    for (const it of nodesById.values()) {
      if (!live.visible(it)) continue
      const allKids = [...nodesById.values()].filter((n) => n.parentId === it.id)
      const hiddenKids = allKids.filter((k) => !live.visible(k))
      if (it.archivedAt !== null || hiddenKids.length > 0) result.push(it)
    }
    // 只列「自身已归档」或「直属子条目含被折叠者」的节点（按更新时间倒序）
    return result.sort((a, b) => b.updatedAt - a.updatedAt)
  }, [nodesById, showArchive, live])

  if (view === 'manage') {
    return h('div', { className: 'wugu-panel wugu-panel-manage' },
      h(ManageView, { api, workspaceHint: workspaceHint ?? '', onBack: () => { setView('board'); if (workspaceHint) void refresh(workspaceHint) } }),
    )
  }

  return h('div', { className: 'wugu-panel' },
    // 顶栏：板切换 + 管理入口
    h('div', { className: 'wugu-topbar' },
      h('select', { className: 'wugu-select', value: boardId, 'aria-label': T.board, onChange: (e: any) => setBoardId(e.target.value) },
        boards.map((b) => h('option', { key: b.id, value: b.id }, `${b.kind === 'shared' ? '共享 · ' : b.kind === 'primary' && b.memberWorkspaceIds.length > 1 ? '共板 · ' : ''}${b.name}`))),
      h('button', { type: 'button', className: 'wugu-btn wugu-btn-sm', onClick: () => setView('manage') }, T.manage),
    ),
    error ? h('div', { className: 'wugu-error', style: { padding: '0 12px' } }, error, ' ', h('button', { type: 'button', className: 'wugu-btn wugu-btn-sm', onClick: () => setError(null) }, '×')) : null,
    info ? h('div', { className: 'wugu-ok', style: { padding: '0 12px' } }, info) : null,

    // 暂时禁用开关：未禁用 → 中性灰；已禁用 → 红色底白字（点一下恢复）
    h('div', { className: 'wugu-disable-bar' },
      h('button', { type: 'button', className: 'wugu-chip', title: disabledState.workspaceDisabled ? T.enableWorkspace : T.disableWorkspace, 'aria-pressed': disabledState.workspaceDisabled, onClick: () => void toggleDisable('workspace', !disabledState.workspaceDisabled) }, disabledState.workspaceDisabled ? `🔓 ${T.toggleWorkspaceOff}` : `⏸ ${T.toggleWorkspaceOn}`),
      h('button', { type: 'button', className: 'wugu-chip', title: disabledState.sessionDisabled ? T.enableSession : T.disableSession, 'aria-pressed': disabledState.sessionDisabled, onClick: () => void toggleDisable('session', !disabledState.sessionDisabled) }, disabledState.sessionDisabled ? `🔓 ${T.toggleSessionOff}` : `⏸ ${T.toggleSessionOn}`),
    ),
    disabledState.disabled
      ? h('div', { className: 'wugu-disabled-badge' },
          h('span', { style: { fontWeight: 600 } }, `⚠ ${disabledState.scope === 'workspace' ? T.disabledWorkspaceBadge : T.disabledSessionBadge}`),
          h('span', { style: { color: 'var(--dsw-alias-label-tertiary)' } }, T.disabledNote))
      : null,

    // 置顶区
    h('div', { className: 'wugu-pinned' },
      h('div', { className: 'wugu-section-title', style: { marginTop: 0, marginBottom: 6 } }, `📌 ${T.pinned}`, h('span', { className: 'wugu-pin-count' }, pinnedItems.length)),
      pinnedItems.length === 0
        ? h('div', { style: { fontSize: 12, color: 'var(--dsw-alias-label-tertiary)' } }, T.noPinned)
        : pinnedItems.map((it) => h(PinnedCard, { key: `pin:${it.id}`, item: it, onQuote: quoteItem, onOpen: () => setEditing({ mode: 'edit', item: it }) })),
    ),

    // 工具行：搜索 + 筛选 + 新建主题 + 过滤开关
    h('div', { className: 'wugu-toolbar' },
      h('div', { className: 'wugu-search-group' },
        h('div', { className: 'wugu-toolbar-row' },
          h('input', { className: 'wugu-input', style: { flex: 1 }, placeholder: T.search, value: query, onChange: (e: any) => setQuery(e.target.value) }),
          h('select', { className: 'wugu-select', value: kindFilter, onChange: (e: any) => setKindFilter(e.target.value), 'aria-label': T.filterKind },
            h('option', { value: '' }, T.filterKind),
            h('option', { value: 'info' }, T.info),
            h('option', { value: 'task' }, T.task),
          ),
        ),
        h('div', { className: 'wugu-toolbar-row' },
          h('button', { type: 'button', className: 'wugu-btn wugu-btn-primary', style: { flex: 1 }, onClick: () => setEditing({ mode: 'new-theme' }) }, T.newTheme),
          h('label', { className: 'wugu-toggle' }, h('input', { type: 'checkbox', checked: showArchive, onChange: (e: any) => setShowArchive(e.target.checked) }), T.archived),
          h('label', { className: 'wugu-toggle' }, h('input', { type: 'checkbox', checked: showDone, onChange: (e: any) => setShowDone(e.target.checked) }), T.showDone),
        ),
      ),
    ),

    // 内联表单区（新建 / 编辑 / 移动 / 历史）
    h('div', { className: 'wugu-forms' },
      editing !== null
        ? h(ItemForm, {
            key: editing.mode === 'edit' ? `${editing.item.id}:${editing.item.version}` : editing.mode,
            editing,
            boards, defaultBoardId: boardId,
            onCancel: () => setEditing(null),
            onSubmit: async (payload: any) => {
              if (!workspaceHint) return false
              if (editing.mode === 'new-theme') {
                const res = await api('addItem', { workspaceHint, sessionId, kind: payload.kind, title: payload.title, body: payload.body, tags: payload.tags, pinned: payload.pinned, status: payload.kind === 'task' ? payload.status : undefined })
                if (reportErr(res)) return false
                setEditing(null); flash(T.saved); await refresh(workspaceHint); return true
              }
              if (editing.mode === 'new-child') {
                const res = await api('addItem', { workspaceHint, sessionId, parentId: editing.parent.id, kind: payload.kind, title: payload.title, body: payload.body, tags: payload.tags, pinned: payload.pinned, status: payload.kind === 'task' ? payload.status : undefined })
                if (reportErr(res)) return false
                const pid = editing.parent.id
                setEditing(null); flash(T.saved); await refresh(workspaceHint)
                const parent = nodesById.get(pid)
                if (parent) { setExpandedIds((cur) => new Set(cur).add(pid)); setCollapsedIds((cur) => { const n = new Set(cur); n.delete(pid); return n }); setChildrenByParent({}); await loadChildren(parent, 0) }
                return true
              }
              const payloadUpdate: any = { workspaceHint, sessionId, id: editing.item.id, version: editing.item.version, title: payload.title, tags: payload.tags, pinned: payload.pinned }
              if (payload.kind !== undefined) payloadUpdate.kind = payload.kind
              if (payload.status !== undefined) payloadUpdate.status = payload.status
              if (payload.append !== undefined && payload.append !== '') payloadUpdate.append = payload.append
              else if (payload.body !== undefined && payload.body !== editing.item.body) payloadUpdate.body = payload.body
              const res = await api('updateItem', payloadUpdate)
              if (reportErr(res)) { if (res.error?.code === 'conflict') await refresh(workspaceHint); return false }
              setEditing(null); flash(T.saved); await refresh(workspaceHint); return true
            },
          })
        : null,
      moving !== null
        ? h(MovePanel, { item: moving, nodes: items.filter((it) => it.boardId === moving.boardId), live, nodesById, onCancel: () => setMoving(null), onMove: (parentId, index) => void submitMove(moving, { parentId, index }) })
        : null,
      historyOf !== null
        ? h(HistoryPanel, { item: historyOf, history, busy: historyBusy, onMore: () => void moreHistory(), onClose: () => { setHistoryOf(null); setHistory(null) } })
        : null,
    ),

    // 树列表
    h('div', { className: 'wugu-scroll' },
      loading && items.length === 0
        ? h('div', { className: 'wugu-empty' }, T.loading)
        : roots.length === 0 && archivedRoots.length === 0
          ? h('div', { className: 'wugu-empty' }, h('div', null, T.empty), h('div', { style: { marginTop: 6 } }, T.emptyHint))
          : h(React.Fragment, null,
              roots.map((r) => renderNode(r, 0, 'root')),
              archivedRoots.length > 0
                ? h('div', { className: 'wugu-section-title' }, `🗄 ${T.archived} (${archivedRoots.length})`)
                : null,
              archivedRoots.map((r) => {
                const hiddenKids = [...nodesById.values()].filter((n) => n.parentId === r.id && !live.visible(n))
                return h('div', { key: `arch:${r.id}`, className: 'wugu-node-card', style: { marginBottom: 6 } },
                  h('div', { className: 'wugu-row' },
                    h('span', { className: 'wugu-node-title', style: { flex: 1 } }, r.title),
                    r.archivedAt !== null ? h('button', { type: 'button', className: 'wugu-action', onClick: () => void archive(r, true) }, T.restore) : null,
                    h('button', { type: 'button', className: 'wugu-action', onClick: () => void openHistory(r) }, `🕘 ${T.history}`),
                  ),
                  h('div', { className: 'wugu-meta' }, `#${r.id}${r.archivedAt !== null ? ' · ' + T.archived : ''}${hiddenKids.length > 0 ? ` · ${hiddenKids.length} ${T.nodes} ${T.archived}` : ''}`),
                  hiddenKids.length > 0
                    ? h('div', { style: { marginTop: 4 } }, hiddenKids.map((c) => h('div', { key: c.id, className: 'wugu-meta' }, `• ${c.title} (#${c.id})`)))
                    : null,
                )
              }),
            ),
    ),
  )
}

// ── 置顶卡片 ──
function PinnedCard(props: { item: Item; onQuote: (it: Item) => void; onOpen: () => void }): React.ReactElement {
  const { item } = props
  const kind = kindOf(item)
  return h('div', { className: 'wugu-pin-card' },
    h('span', { className: cx('wugu-kind-badge', kind === 'task' ? 'wugu-kind-task' : 'wugu-kind-info') }, kind === 'task' ? T.kindTask : T.kindInfo),
    item.kind === 'task' && item.status ? h('span', { className: cx('wugu-chip-badge', STATUS_CLASS[item.status]) }, STATUS_LABEL[item.status] ?? item.status) : null,
    h('button', { type: 'button', title: item.title, className: 'wugu-pin-title', onClick: props.onOpen }, item.title),
    h('button', { type: 'button', className: 'wugu-btn wugu-btn-sm', onClick: () => props.onQuote(item), title: '引用到输入框' }, T.quote),
  )
}

// ── 移动面板（同板改父：选择目标父节点） ──
function MovePanel(props: {
  item: Item
  nodes: Item[]
  live: { visible: (it: Item) => boolean; liveChildren: (parentId: string) => string[] }
  nodesById: Map<string, Item>
  onCancel: () => void
  onMove: (parentId: string, index?: number) => void
}): React.ReactElement {
  const { item } = props
  const [target, setTarget] = useState<string>('')
  const [indexText, setIndexText] = useState<string>('')
  const all = props.nodes
  const isDescendant = (cand: Item): boolean => {
    let cur: Item | undefined = cand
    let guard = 0
    while (cur && guard++ < 1000) {
      if (cur.id === item.id) return true
      cur = cur.parentId ? props.nodesById.get(cur.parentId) : undefined
    }
    return false
  }
  const candidates = all.filter((n) => n.boardId === item.boardId && n.parentId === null && n.id !== item.id && !isDescendant(n))
  const subtree = all.filter((n) => n.id !== item.id && isDescendant(n))
  // 广度优先，带上缩进路径
  const rows: Array<{ id: string; label: string; depth: number }> = []
  const walk = (parentId: string | null, depth: number, seen: Set<string>): void => {
    if (seen.has(parentId ?? '')) return
    seen.add(parentId ?? '')
    for (const cid of props.live.liveChildren(parentId ?? '')) {
      if (cid === item.id) continue
      const c = props.nodesById.get(cid)
      if (!c || c.archivedAt !== null) continue
      rows.push({ id: c.id, label: (c.parentId === null ? '📌 ' : '') + c.title, depth })
      walk(c.id, depth + 1, seen)
    }
  }
  for (const r of candidates.filter((r) => r.id !== item.id)) walk(r.id, 1, new Set())
  return h('div', { className: 'wugu-panel-card wugu-move-panel' },
    h('div', { className: 'wugu-form-title' }, `${T.move} · #${item.id} ${item.title}`),
    h('div', { className: 'wugu-field-label' }, T.movePick),
    rows.length === 0
      ? h('div', { className: 'wugu-meta', style: { marginTop: 0 } }, T.noChildren)
      : h('select', { className: 'wugu-select', value: target, onChange: (e: any) => setTarget(e.target.value) },
          h('option', { value: '' }, '—'),
          rows.map((r) => h('option', { key: r.id, value: r.id }, `${'　'.repeat(Math.min(r.depth, 6))}${r.label} (#${r.id})`)),
        ),
    h('label', { className: 'wugu-field-label' }, `${T.indexLabel ?? '同级位置'} (0 = 最前)`,
      h('input', { className: 'wugu-input', style: { marginTop: 4 }, value: indexText, placeholder: '留空 = 默认末尾', onChange: (e: any) => setIndexText(e.target.value) })),
    h('div', { className: 'wugu-form-foot' },
      h('button', { type: 'button', className: 'wugu-btn', onClick: props.onCancel }, T.cancel),
      h('button', { type: 'button', className: 'wugu-btn wugu-btn-primary', disabled: !target, onClick: () => {
        const idx = indexText.trim() === '' ? undefined : Number(indexText)
        props.onMove(target, idx === undefined || Number.isNaN(idx) ? undefined : idx)
      } }, T.move),
    ),
  )
}

// ── 历史面板 ──
function HistoryPanel(props: { item: Item; history: HistoryPage | null; busy: boolean; onMore: () => void; onClose: () => void }): React.ReactElement {
  const { item, history } = props
  const opLabel = (op: string): string => ({ create: '创建', update: '更新', status: '状态', pin: '置顶', move: '移动', archive: '归档', restore: '恢复', delete: '删除' }[op] ?? op)
  return h('div', { className: 'wugu-panel-card wugu-history-panel' },
    h('div', { className: 'wugu-row' },
      h('div', { className: 'wugu-form-title', style: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, `🕘 ${T.historyTitle} · #${item.id} ${item.title}`),
      h('button', { type: 'button', className: 'wugu-action', onClick: props.onClose }, T.close),
    ),
    !history ? h('div', { className: 'wugu-meta', style: { marginTop: 0 } }, T.loading) : history.records.length === 0 ? h('div', { className: 'wugu-meta', style: { marginTop: 0 } }, T.historyEmpty) : history.records.map((r: HistoryRow) => h('div', { key: r.id, className: 'wugu-history-row' },
      h('div', { className: 'wugu-row' },
        h('span', { className: cx('wugu-chip-badge', r.op === 'delete' && 'wugu-action-danger') }, opLabel(r.op)),
        r.field ? h('span', { className: 'wugu-tag' }, r.field) : null,
        h('span', { className: 'wugu-meta', style: { marginTop: 0, flex: 1 } }, `${new Date(r.at).toLocaleString('zh-CN', { hour12: false })}`),
        h('span', { className: 'wugu-meta', style: { marginTop: 0 } }, r.by === 'user' ? '👤 user' : (r.by || '')),
      ),
      r.oldValue !== null && r.oldValue !== undefined ? h('div', { className: 'wugu-history-values' }, `旧: ${previewValue(r.oldValue)}`) : null,
      r.newValue !== null && r.newValue !== undefined ? h('div', { className: 'wugu-history-values' }, `新: ${previewValue(r.newValue)}`) : null,
      r.note ? h('div', { className: 'wugu-history-values' }, r.note) : null,
    )),
    history?.nextCursor ? h('button', { type: 'button', className: 'wugu-btn wugu-btn-sm', style: { alignSelf: 'flex-start' }, disabled: props.busy, onClick: props.onMore }, props.busy ? T.loading : T.historyMore) : null,
  )
}
function previewValue(v: unknown): string {
  const s = typeof v === 'string' ? v : JSON.stringify(v)
  return s.length > 120 ? `${s.slice(0, 120)}…` : s
}

// ── 新建/编辑表单 ──
function ItemForm(props: {
  editing: NonNullable<EditingState>
  boards: Board[]
  defaultBoardId: string
  onCancel: () => void
  onSubmit: (payload: any) => Promise<boolean>
}): React.ReactElement {
  const editing = props.editing
  const item = editing.mode === 'edit' ? editing.item : null
  const parent = editing.mode === 'new-child' ? editing.parent : null
  const isNew = item === null
  const [kind, setKind] = useState<ItemKind>(item ? kindOf(item) : 'info')
  const [status, setStatus] = useState<string>(item?.status ?? 'todo')
  const [title, setTitle] = useState(item?.title ?? '')
  const [body, setBody] = useState(item?.body ?? '')
  const [append, setAppend] = useState('')
  const [tagsText, setTagsText] = useState((item?.tags ?? []).join(', '))
  const [pinned, setPinned] = useState(!!(item?.pinnedAt))
  const [boardId, setBoardId] = useState(item?.boardId ?? props.defaultBoardId)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [showAppend, setShowAppend] = useState(false)

  const submit = async (e: any): Promise<void> => {
    e?.preventDefault?.()
    if (!title.trim()) { setErr(T.required); return }
    const tags = tagsText.split(/[,，、\n]/).map((s) => s.trim()).filter(Boolean)
    setBusy(true); setErr(null)
    try {
      const payload: any = { kind, title, body, tags, pinned, status: kind === 'task' ? status : undefined }
      if (isNew) payload.boardId = boardId
      if (item) {
        payload.append = append.trim() ? append : undefined
        if (item.kind !== kind) payload.kind = kind
      }
      await props.onSubmit(payload)
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : String(ex))
    } finally { setBusy(false) }
  }

  const heading = editing.mode === 'new-theme' ? T.newTheme.replace('＋ ', '') : editing.mode === 'new-child' ? `${T.newChild} · ${T.parentLabel}: ${parent?.title ?? ''}` : `${T.edit} #${item?.id}`
  return h('form', { className: 'wugu-panel-card wugu-form', onSubmit: submit },
    h('div', { className: 'wugu-form-title' }, heading),
    isNew && editing.mode === 'new-theme'
      ? h('label', { className: 'wugu-field-label' }, T.board,
          h('select', { className: 'wugu-select', style: { marginTop: 4 }, value: boardId, onChange: (e: any) => setBoardId(e.target.value) },
            props.boards.map((b) => h('option', { key: b.id, value: b.id }, b.name))))
      : null,
    item ? h('div', { className: 'wugu-meta', style: { marginTop: 0 } }, `${T.path}: ${item.path.map((p) => p.title).join(' › ')} · v${item.version}`) : null,
    h('div', { style: { display: 'flex', gap: 8 } },
      h('label', { className: 'wugu-field-label', style: { flex: 1 } }, T.kindLabel,
        h('select', { className: 'wugu-select', style: { marginTop: 4 }, value: kind, onChange: (e: any) => { setKind(e.target.value); if (e.target.value === 'task' && status !== 'todo' && status !== 'doing' && status !== 'done') setStatus('todo') } },
          h('option', { value: 'info' }, T.kindInfo), h('option', { value: 'task' }, T.kindTask))),
      kind === 'task'
        ? h('label', { className: 'wugu-field-label', style: { flex: 1 } }, T.statusLabel,
            h('select', { className: 'wugu-select', style: { marginTop: 4 }, value: status, onChange: (e: any) => setStatus(e.target.value) },
              (['todo', 'doing', 'done'] as const).map((s) => h('option', { key: s, value: s }, STATUS_LABEL[s] ?? s))))
        : h('div', { className: 'wugu-meta', style: { flex: 1, alignSelf: 'flex-end', paddingBottom: 7, marginTop: 0 } }, T.kindInfoHint),
    ),
    h('label', { className: 'wugu-field-label' }, T.titleLabel,
      h('input', { className: 'wugu-input', style: { marginTop: 4 }, value: title, maxLength: 200, onChange: (e: any) => setTitle(e.target.value), placeholder: T.titlePlaceholder })),
    h('label', { className: 'wugu-field-label' }, T.bodyLabel,
      h('textarea', { className: 'wugu-textarea', style: { marginTop: 4 }, value: body, onChange: (e: any) => setBody(e.target.value), placeholder: T.bodyPlaceholder })),
    item
      ? h('div', null,
          h('button', { type: 'button', className: 'wugu-btn wugu-btn-sm', onClick: () => setShowAppend((v) => !v) }, `＋ ${T.appendBody}`),
          showAppend
            ? h('label', { className: 'wugu-field-label', style: { display: 'block', marginTop: 6 } }, T.appendBody,
                h('textarea', { className: 'wugu-textarea', style: { marginTop: 4, minHeight: 70 }, value: append, onChange: (e: any) => setAppend(e.target.value), placeholder: T.appendPlaceholder }))
            : null,
        )
      : null,
    h('label', { className: 'wugu-field-label' }, T.tagsLabel,
      h('input', { className: 'wugu-input', style: { marginTop: 4 }, value: tagsText, onChange: (e: any) => setTagsText(e.target.value), placeholder: T.tagsPlaceholder })),
    h('label', { className: 'wugu-toggle', style: { fontSize: 12.5 } },
      h('input', { type: 'checkbox', checked: pinned, onChange: (e: any) => setPinned(e.target.checked) }), T.pinnedLabel),
    err ? h('div', { className: 'wugu-error' }, err) : null,
    h('div', { className: 'wugu-form-foot' },
      h('button', { type: 'button', className: 'wugu-btn', onClick: props.onCancel }, T.cancel),
      h('button', { type: 'submit', className: 'wugu-btn wugu-btn-primary', disabled: busy }, busy ? '…' : T.save)),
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
    h('div', { className: 'wugu-topbar' },
      h('button', { type: 'button', className: 'wugu-btn wugu-btn-sm', onClick: props.onBack }, `← ${T.back}`),
      h('div', { className: 'wugu-form-title' }, T.manageTitle)),
    err ? h('div', { className: 'wugu-error', style: { padding: '0 12px' } }, err) : null,
    msg ? h('div', { className: 'wugu-ok', style: { padding: '0 12px' } }, msg) : null,
    h('div', { className: 'wugu-scroll' },
      h('div', { className: 'wugu-manage-section' },
        h('div', { className: 'wugu-section-title', style: { marginTop: 4 } }, T.sharedBoards),
        h('div', { className: 'wugu-row', style: { marginBottom: 8 } },
          h('input', { className: 'wugu-input', style: { flex: 1 }, placeholder: T.newSharedPlaceholder, value: newName, onChange: (e: any) => setNewName(e.target.value) }),
          h('button', { type: 'button', className: 'wugu-btn wugu-btn-primary wugu-btn-sm', disabled: !newName.trim(), onClick: async () => { await run('createSharedBoard', { name: newName }, T.saved); setNewName('') } }, T.createShared)),
        shared.length === 0 ? h('div', { className: 'wugu-empty', style: { padding: '8px 0' } }, T.noShared) : null,
        shared.map((s) => h('div', { key: s.board.id, className: 'wugu-panel-card' },
          h('div', { className: 'wugu-row' },
            h('div', { className: 'wugu-form-title', style: { flex: 1, wordBreak: 'break-word' } }, `${s.board.name}${s.board.archivedAt !== null ? '（已归档）' : ''}`),
            h('span', { className: 'wugu-meta', style: { marginTop: 0 } }, s.board.stats.active + ' 活跃'),
            h('button', { type: 'button', className: 'wugu-btn wugu-btn-sm', onClick: () => {
              const promptFn = (globalThis as { prompt?: (msg?: string, def?: string) => string | null }).prompt
              const name = promptFn ? promptFn(T.boardName, s.board.name) : null
              if (name && name.trim()) void run('renameBoard', { boardId: s.board.id, name: name.trim() }, T.saved)
            } }, T.rename),
            h('button', { type: 'button', className: 'wugu-btn wugu-btn-sm', onClick: () => void run('archiveBoard', { boardId: s.board.id, restore: s.board.archivedAt !== null }, T.saved) }, s.board.archivedAt !== null ? T.restore : T.archive),
          ),
          h('div', { className: 'wugu-meta', style: { marginTop: 0 } }, `#${s.board.id} · ${s.assignedWorkspaceIds.length === 0 ? T.unassigned : `${s.assignedWorkspaceIds.length} ${T.members}`}`),
          h('div', null,
            h('div', { className: 'wugu-field-label' }, T.assignWorkspaces),
            workspaces.length === 0
              ? h('div', { className: 'wugu-meta', style: { marginTop: 2 } }, '—')
              : workspaces.map((w) => h('label', { key: w.workspaceId, style: { display: 'flex', gap: 6, alignItems: 'center', fontSize: 12.5, marginTop: 4, cursor: s.board.archivedAt !== null ? 'not-allowed' : 'pointer' } },
                  h('input', { type: 'checkbox', disabled: s.board.archivedAt !== null, checked: s.assignedWorkspaceIds.includes(w.workspaceId), onChange: (e: any) => void run(e.target.checked ? 'assignShared' : 'unassignShared', { boardId: s.board.id, workspaceId: w.workspaceId }, T.saved) }),
                  h('span', { title: w.path }, `${w.title}（${w.path}）`))),
          ),
        )),
      ),
      h('div', { className: 'wugu-manage-section' },
        h('div', { className: 'wugu-section-title' }, T.workspaces),
        h('div', { className: 'wugu-field-label', style: { marginBottom: 8 } }, T.connectHint),
        workspaces.map((w) => {
          const isWsDisabled = w.disabled === true || wsDisabled.includes(w.workspaceId)
          return h('div', { key: w.workspaceId, className: 'wugu-panel-card' },
            h('div', { className: 'wugu-row', style: { alignItems: 'flex-start' } },
              h('input', { type: 'checkbox', style: { marginTop: 3 }, checked: selectedWs.includes(w.workspaceId), onChange: (e: any) => setSelectedWs((cur) => e.target.checked ? [...cur, w.workspaceId] : cur.filter((x) => x !== w.workspaceId)) }),
              h('div', { style: { flex: 1, minWidth: 0 } },
                h('div', { className: 'wugu-form-title' }, w.title, isWsDisabled ? h('span', { style: { marginLeft: 6, fontSize: 11.5, color: 'var(--dsw-alias-state-error-primary)', fontWeight: 400 } }, T.workspaceDisabledState) : null),
                h('div', { className: 'wugu-meta', style: { marginTop: 1 }, title: w.path }, `${w.path}`),
                h('div', { className: 'wugu-meta', style: { marginTop: 1 } }, `${w.connected ? T.connected : T.notConnected} · ${T.primaryBoard}: ${w.primaryBoardName ?? '—'}${w.connected ? ` · ${w.memberWorkspaceIds.length} ${T.members}` : ''}`),
              ),
              w.connected && w.memberWorkspaceIds.length > 1
                ? h('button', { type: 'button', className: 'wugu-btn wugu-btn-sm', onClick: () => {
                    const confirmFn = (globalThis as { confirm?: (msg?: string) => boolean }).confirm
                    if (!confirmFn || confirmFn(T.disconnectConfirm)) void run('disconnectWorkspace', { workspaceId: w.workspaceId, moveOut: true }, T.disconnectDone)
                  } }, T.disconnect)
                : null,
            ),
            h('button', { type: 'button', className: cx('wugu-btn wugu-btn-sm', isWsDisabled && 'wugu-btn-danger'), style: { marginTop: 2, alignSelf: 'flex-start' }, title: isWsDisabled ? T.workspaceDisabledState : undefined, onClick: () => void toggleWsDisable(w.workspaceId, !isWsDisabled) }, isWsDisabled ? `🔓 ${T.enableWorkspace}` : `⏸ ${T.disableWorkspace}`),
          )
        }),
        h('div', { className: 'wugu-row', style: { marginTop: 8 } },
          h('button', { type: 'button', className: 'wugu-btn wugu-btn-primary', disabled: selectedWs.length < 2, onClick: async () => { await run('connectWorkspaces', { workspaceIds: selectedWs }, T.connectDone); setSelectedWs([]) } }, `${T.connect}${selectedWs.length > 0 ? ` (${selectedWs.length} ${T.selected})` : ''}`),
        ),
      ),
      h('div', { className: 'wugu-manage-section' },
        h('div', { className: 'wugu-section-title' }, T.migrations),
        migrations.length === 0 ? h('div', { className: 'wugu-meta', style: { marginTop: 0 } }, T.noMigrations) : migrations.map((m) => h('div', { key: m.id, className: 'wugu-migration-line' }, `${m.kind} · ${m.state}${m.error ? ` · ${T.failed}: ${m.error}` : ''} · #${m.id}`)),
      ),
    ),
  )
}

// ── 工具函数 ──

async function insertQuoteText(
  inputActions: PanelDeps['inputActions'] | undefined,
  text: string,
  _copyToClipboard?: NonNullable<PanelDeps['copyToClipboard']>,
): Promise<boolean> {
  if (!inputActions) return false
  try {
    if (typeof inputActions.insertQuote === 'function') {
      const ok = inputActions.insertQuote(text)
      if (ok) return true
    }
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
