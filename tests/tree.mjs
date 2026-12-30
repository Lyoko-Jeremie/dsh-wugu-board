/** v0.5 树模型测试（node tests/tree.mjs） */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  DatabaseRouter, WuguBoardService, collectQuoteBlock, buildLazyBlock, buildPinnedNotice, registerWuguTools,
} from '../lib/index.js'

const root = mkdtempSync(join(tmpdir(), 'wugu-board-tree-'))
const globalDbPath = join(root, 'global.sqlite')
const wsA = { workspaceId: 'ws-a', path: join(root, 'proj-a'), title: '项目A' }
const wsB = { workspaceId: 'ws-b', path: join(root, 'proj-b'), title: '项目B' }
const config = {
  globalDbPath, projectDirName: '.dsh-wugu-board',
  lazyInject: { enabled: true, topK: 2, maxChars: 200, pinnedBoost: 1.5, includeTerminal: false, maxEntries: -1 },
  pinnedNotices: { enabled: true, includeTitle: false, maxItemsListed: 5, replayAfterCompaction: false },
  quote: { maxCharsPerItem: 4000, maxBytes: 8192 }, refresh: { pollSeconds: 10 }, boards: { maxPinned: 0 },
}
const router = new DatabaseRouter(globalDbPath, join(root, 'projects'))
const hosts = [wsA, wsB]
const svc = new WuguBoardService(router, config, { listWorkspaces: () => hosts.map((w) => ({ ...w })) })
const results = []
function test(name, fn) {
  try { fn(); results.push([name, true]) }
  catch (e) { results.push([name, false, e]); console.error(`✗ ${name}\n  ${e?.stack ?? e}`) }
}
const A = { actor: 'session:s1', sessionId: 's1' }
const B = { actor: 'session:s2', sessionId: 's2' }
let themeId, taskAId, taskBId, infoId, deepId

try {
  test('新建主题（根 info）与子条目（task/info，多级）；新子条目放同级末尾', () => {
    const theme = svc.addNode('ws-a', { kind: 'info', title: '发布 v2', body: '主题正文：目标是 zero-downtime 发布', tags: ['发布', 'v2'] }, A)
    themeId = theme.id
    assert.equal(theme.parentId, null); assert.equal(theme.rootId, theme.id); assert.equal(theme.status, null); assert.equal(theme.depth, 0)
    const t1 = svc.addNode('ws-a', { parentId: theme.id, kind: 'task', title: '实现功能', tags: ['功能'] }, A)
    taskAId = t1.id
    assert.equal(t1.status, 'todo'); assert.equal(t1.rootId, theme.id); assert.equal(t1.depth, 1)
    assert.deepEqual(t1.path.map((p) => p.id), [theme.id, t1.id])
    const t2 = svc.addNode('ws-a', { parentId: theme.id, kind: 'task', title: '写文档', status: 'doing', tags: ['文档'] }, A)
    taskBId = t2.id
    const info = svc.addNode('ws-a', { parentId: theme.id, kind: 'info', title: '接口约定', tags: ['接口'] }, A)
    infoId = info.id
    assert.equal(info.status, null)
    const kids = svc.listChildren('ws-a', theme.id).children
    assert.deepEqual(kids.map((k) => k.id), [taskAId, taskBId, infoId])
    const deep = svc.addNode('ws-a', { parentId: taskAId, kind: 'task', title: '单元测试', tags: ['测试'] }, A)
    deepId = deep.id
    assert.equal(deep.depth, 2); assert.equal(deep.rootId, theme.id)
    assert.deepEqual(svc.getNode('ws-a', theme.id).progress, { total: 3, done: 0, pending: 3, doing: 1 })
    // 树结构计数：主题 3 个直接子条目 + 4 个全部后代；任务 1 个直接子条目 + 1 个后代；无子条目为 0
    assert.deepEqual(svc.getNode('ws-a', theme.id).tree, { direct: 3, total: 4 })
    assert.deepEqual(svc.getNode('ws-a', taskAId).tree, { direct: 1, total: 1 })
    assert.deepEqual(svc.getNode('ws-a', infoId).tree, { direct: 0, total: 0 })
    assert.deepEqual(svc.listChildren('ws-a', theme.id).children.find((c) => c.id === taskAId).tree, { direct: 1, total: 1 })
    assert.throws(() => svc.addNode('ws-a', { parentId: theme.id, kind: 'info', title: 'x', status: 'todo' }, A), /没有任务状态/)
    const shared = svc.createSharedBoard('共享')
    svc.attachShared(shared.id, 'ws-a')
    assert.throws(() => svc.addNode('ws-a', { boardRef: shared.id, parentId: theme.id, kind: 'info', title: '跨板' }, A), /父节点/)
  })

  test('状态互切不级联；信息条目无状态', () => {
    const r1 = svc.setStatus('ws-a', taskAId, 'doing', {}, A)
    assert.equal(r1.status, 'doing'); assert.equal(r1.fieldVersions.status, 2)
    const same = svc.setStatus('ws-a', taskAId, 'doing', {}, A)
    assert.equal(same.version, r1.version)
    const r2 = svc.setStatus('ws-a', taskAId, 'done', {}, B)
    assert.equal(r2.status, 'done')
    assert.equal(svc.getNode('ws-a', deepId).status, 'todo')
    assert.equal(svc.getNode('ws-a', themeId).progress.done, 1)
    assert.equal(r2.progress.total, 2)
    assert.equal(svc.setStatus('ws-a', taskAId, 'todo', {}, A).status, 'todo')
    assert.throws(() => svc.setStatus('ws-a', infoId, 'todo', {}, A), /信息条目/)
  })

  test('字段级并发：不同字段各自成功；同一字段 base 落后 → conflict + latest + conflicts', () => {
    const n0 = svc.getNode('ws-a', themeId)
    const base0 = n0.fieldVersions
    const a = svc.updateNode('ws-a', { id: themeId, title: '发布 v2（改）', base: { content: base0.content } }, A)
    assert.equal(a.fieldVersions.content, base0.content + 1)
    assert.equal(a.fieldVersions.meta, base0.meta)
    const b = svc.updateNode('ws-a', { id: themeId, tags: ['发布', 'v2', '上线'], base: { meta: base0.meta } }, B)
    assert.equal(b.title, '发布 v2（改）')
    assert.equal(b.fieldVersions.meta, base0.meta + 1)
    assert.equal(b.fieldVersions.content, base0.content + 1)
    assert.throws(() => svc.updateNode('ws-a', { id: themeId, body: '新正文', base: { content: base0.content } }, B), (e) => {
      assert.equal(e.code, 'conflict')
      assert.ok(Array.isArray(e.extra.conflicts) && e.extra.conflicts.some((c) => c.field === 'content'))
      assert.equal(e.extra.latest.title, '发布 v2（改）')
      return true
    })
    assert.equal(svc.getNode('ws-a', themeId).body, '主题正文：目标是 zero-downtime 发布')
    const cur = svc.getNode('ws-a', themeId)
    assert.throws(() => svc.updateNode('ws-a', { id: themeId, title: 'x', version: cur.version - 1 }, B), (e) => e.code === 'conflict' && e.extra.latest.version === cur.version)
  })

  test('merge-ok：冲突字段保持原值，不冲突字段照常落库', () => {
    const cur = svc.getNode('ws-a', themeId)
    const stale = cur.fieldVersions.content - 1
    const r = svc.updateNode('ws-a', { id: themeId, body: '会被拒绝的正文', tags: ['发布', 'v2', '上线', '合并'], base: { content: stale, meta: cur.fieldVersions.meta }, mode: 'merge-ok' }, B)
    assert.equal(r.body, cur.body)
    assert.ok(r.tags.includes('合并'))
    assert.equal(r.fieldVersions.content, cur.fieldVersions.content)
    assert.equal(r.fieldVersions.meta, cur.fieldVersions.meta + 1)
  })

  test('append 并发追加不丢内容；不要求 base', () => {
    const before = svc.getNode('ws-a', infoId).body
    svc.updateNode('ws-a', { id: infoId, append: '会话1追加：字段 A' }, A)
    svc.updateNode('ws-a', { id: infoId, append: '会话2追加：字段 B' }, B)
    const body = svc.getNode('ws-a', infoId).body
    assert.ok(body.startsWith(before))
    assert.ok(body.indexOf('会话1追加：字段 A') < body.indexOf('会话2追加：字段 B'))
    assert.throws(() => svc.updateNode('ws-a', { id: infoId, body: 'x', append: 'y' }, A), /不能同时/)
  })

  test('置顶相对父条目：子节点置顶排在兄弟最前；新子条目仍在末尾', () => {
    svc.addNode('ws-a', { parentId: themeId, kind: 'info', title: '普通子条目1' }, A)
    const p = svc.pinNode('ws-a', infoId, true, {}, A)
    assert.equal(p.pinnedAt !== null, true)
    const kids = svc.listChildren('ws-a', themeId).children
    assert.equal(kids[0].id, infoId)
    const info2 = svc.addNode('ws-a', { parentId: themeId, kind: 'info', title: '新信息' }, A)
    const kids2 = svc.listChildren('ws-a', themeId).children
    assert.equal(kids2[0].id, infoId)
    assert.equal(kids2[kids2.length - 1].id, info2.id)
    svc.pinNode('ws-a', infoId, false, {}, A)
  })

  test('移动：同板换父、无环、根不可换父；换父后 rootId 与路径更新；index 排序', () => {
    const mv = svc.moveNode('ws-a', { id: infoId, parentId: taskAId }, A)
    assert.equal(mv.parentId, taskAId); assert.equal(mv.rootId, themeId)
    const kids = svc.listChildren('ws-a', themeId).children
    assert.ok(!kids.some((k) => k.id === infoId))
    assert.throws(() => svc.moveNode('ws-a', { id: taskAId, parentId: infoId }, A), (e) => e.code === 'cycle')
    assert.throws(() => svc.moveNode('ws-a', { id: taskAId, parentId: taskAId }, A), (e) => e.code === 'cycle')
    assert.throws(() => svc.moveNode('ws-a', { id: themeId, parentId: taskAId }, A), /主题/)
    assert.throws(() => svc.moveNode('ws-a', { id: taskBId, parentId: null }, A), /顶层/)
    const back = svc.moveNode('ws-a', { id: infoId, parentId: themeId }, A)
    assert.equal(back.parentId, themeId)
    const x = svc.moveNode('ws-a', { id: back.id, parentId: themeId, index: 0 }, A)
    assert.equal(x.parentId, themeId)
    const kids2 = svc.listChildren('ws-a', themeId).children
    assert.equal(kids2[0].id, back.id)
    svc.moveNode('ws-a', { id: taskBId, parentId: themeId, index: 0 }, A)
    const kids3 = svc.listChildren('ws-a', themeId).children
    assert.equal(kids3.findIndex((k) => k.id === taskBId), 0)
    const d2 = svc.moveNode('ws-a', { id: deepId, parentId: infoId }, A)
    assert.equal(d2.parentId, infoId); assert.equal(d2.rootId, themeId)
    assert.equal(d2.depth, 2)
  })

  test('归档折叠：只写自身 archived_at；后代变不可见不可写；恢复后重新可见', () => {
    const fold = svc.archiveNode('ws-a', infoId, false, {}, A)
    assert.ok(fold.archivedAt !== null)
    assert.throws(() => svc.getNode('ws-a', deepId), (e) => e.code === 'archived')
    assert.throws(() => svc.addNode('ws-a', { parentId: infoId, kind: 'info', title: 'x' }, A), /已归档/)
    assert.throws(() => svc.updateNode('ws-a', { id: deepId, title: 'x' }, A), (e) => e.code === 'archived')
    assert.ok(!svc.listChildren('ws-a', themeId).children.some((k) => k.id === infoId))
    const restore = svc.archiveNode('ws-a', infoId, true, {}, A)
    assert.equal(restore.archivedAt, null)
    assert.ok(svc.getNode('ws-a', deepId))
  })

  test('单独归档的后代在祖先恢复后保持归档；祖先归档期间不能对子节点写入', () => {
    svc.archiveNode('ws-a', deepId, false, {}, A)
    svc.archiveNode('ws-a', infoId, false, {}, A)
    const r = svc.archiveNode('ws-a', infoId, true, {}, A)
    assert.ok(r.stillArchivedIds.includes(deepId))
    assert.throws(() => svc.getNode('ws-a', deepId), (e) => e.code === 'archived')
    assert.equal(svc.getNode('ws-a', deepId, { includeArchived: true }).archivedAt !== null, true)
    svc.archiveNode('ws-a', deepId, true, {}, A)
    assert.ok(svc.getNode('ws-a', deepId))
    svc.archiveNode('ws-a', infoId, false, {}, A)
    // 祖先归档后 deepId 被折叠（自身未归档）：对折叠后代写入报错；恢复它要先恢复祖先
    assert.throws(() => svc.updateNode('ws-a', { id: deepId, title: 'x' }, A), (e) => e.code === 'archived')
    assert.throws(() => svc.archiveNode('ws-a', deepId, true, {}, A), (e) => e.code === 'archived')
    svc.archiveNode('ws-a', infoId, true, {}, A)
    assert.ok(svc.getNode('ws-a', deepId))
  })

  test('物理删除（仅 UI 服务）：删除清单+不可恢复；删后引用只显示已删除', () => {
    const tmp = svc.addNode('ws-a', { parentId: themeId, kind: 'info', title: '待删除节点' }, A)
    const tmpKid = svc.addNode('ws-a', { parentId: tmp.id, kind: 'info', title: '待删除子节点' }, A)
    const preview = svc.deletionPreview('ws-a', tmp.id)
    assert.equal(preview.total, 2)
    assert.deepEqual(preview.nodes.map((n) => n.id).sort(), [tmp.id, tmpKid.id].sort())
    const res = svc.deleteNode('ws-a', tmp.id, {}, { actor: 'user', sessionId: 'ui' })
    assert.equal(res.total, 2)
    assert.throws(() => svc.getNode('ws-a', tmp.id), (e) => e.code === 'not-found')
    assert.throws(() => svc.getNode('ws-a', tmpKid.id), (e) => e.code === 'not-found')
    const { item, reason } = svc.resolveQuoteItem('ws-a', tmp.id)
    assert.equal(item, null); assert.equal(reason, 'deleted')
    const hist = svc.queryHistory('ws-a', { id: tmp.id })
    assert.ok(hist.records.some((r) => r.op === 'create'))
    assert.ok(hist.records.some((r) => r.op === 'delete'))
  })

  test('history_log：记录创建/更新/状态/置顶/移动；分页 cursor/nextCursor', () => {
    const tmp = svc.addNode('ws-a', { kind: 'info', title: '历史顺序测试' }, A)
    svc.updateNode('ws-a', { id: tmp.id, title: '历史顺序测试 2' }, A)
    svc.updateNode('ws-a', { id: tmp.id, kind: 'task' }, A)
    svc.setStatus('ws-a', tmp.id, 'doing', {}, B)
    svc.pinNode('ws-a', tmp.id, true, {}, A)
    const all = []
    let cursor
    for (let i = 0; i < 10; i++) {
      const page = svc.queryHistory('ws-a', { id: tmp.id, limit: 3, cursor })
      all.push(...page.records)
      cursor = page.nextCursor ?? undefined
      if (!cursor) break
    }
    const ops = all.map((r) => r.op)
    assert.equal(ops[0], 'pin')
    assert.ok(ops.includes('create') && ops.includes('update') && ops.includes('status'))
    for (let i = 1; i < all.length; i++) assert.ok(all[i - 1].id > all[i].id)
    assert.equal(new Set(all.map((r) => r.id)).size, all.length)
    const treeHist = svc.queryHistory('ws-a', { rootId: tmp.id, limit: 100 })
    assert.ok(treeHist.records.every((r) => r.itemId === tmp.id || r.rootId === tmp.id))
  })

  test('懒注入（v0.5）：命中主题给标题/类型/条目数+正文；命中子条目给路径+正文；同主题只注入一条', () => {
    const t = svc.addNode('ws-a', { kind: 'info', title: '部署失败排查', body: '首先检查 docker 网络与端口占用。', tags: ['部署', '故障'] }, A)
    const sub = svc.addNode('ws-a', { parentId: t.id, kind: 'task', title: '检查端口 8080', body: '删除旧进程后重试。', tags: ['部署', '端口'] }, A)
    const blk = buildLazyBlock('今天部署失败了', { service: svc, config, workspaceId: 'ws-a', sessionId: 's-lazy-a' })
    assert.ok(blk !== null)
    const txt = blk.text
    assert.ok(txt.includes(t.id) && txt.includes('主题'))
    assert.ok(txt.includes('节点') || txt.includes('条目'))
    assert.ok(txt.includes('首先检查 docker 网络与端口占用'))
    assert.ok(!blk.ids.includes(sub.id))
    const sub2 = svc.addNode('ws-a', { parentId: t.id, kind: 'info', title: 'kube-proxy 说明', body: 'kube-proxy 用 iptables 转发。', tags: ['iptables'] }, A)
    const blk2 = buildLazyBlock('kube-proxy 的 iptables 怎么配', { service: svc, config, workspaceId: 'ws-a', sessionId: 's-lazy-b' })
    assert.ok(blk2 !== null && blk2.ids.includes(sub2.id), JSON.stringify(blk2))
    assert.ok(blk2.text.includes('部署失败排查 › kube-proxy 说明'))
    assert.ok(blk2.text.includes('iptables 转发'))
    const long = svc.addNode('ws-a', { kind: 'info', title: '长正文', body: 'x'.repeat(300), tags: ['超长'] }, A)
    const blk3 = buildLazyBlock('超长', { service: svc, config, workspaceId: 'ws-a', sessionId: 's-lazy-c' })
    const line = blk3.sections.find((s) => s.name.includes(long.id))
    assert.ok(line && line.text.length < 300)
  })

  test('手动引用（v0.5）：节点详情含路径/版本/正文；主题引用给标题/路径/条目数+正文；已删除只显示已删除', () => {
    const t = svc.addNode('ws-a', { kind: 'info', title: '引用主题 X', body: '主题的正文内容 Y', tags: ['引用'] }, A)
    const sub = svc.addNode('ws-a', { parentId: t.id, kind: 'task', title: '子条目 Z', body: '子条目正文 W', tags: ['引用'] }, A)
    const r1 = collectQuoteBlock(`请看看 [看板 #${sub.id}]`, { service: svc, config, workspaceOfSession: () => 'ws-a' }, 'ws-a')
    assert.ok(r1 && r1.text.includes('引用主题 X › 子条目 Z'))
    assert.ok(r1.text.includes('任务') && r1.text.includes('子条目正文 W') && r1.text.includes('fieldVersions'))
    const r2 = collectQuoteBlock(`看这个 [看板 #${t.id}]`, { service: svc, config, workspaceOfSession: () => 'ws-a' }, 'ws-a')
    assert.ok(r2 && r2.text.includes('引用主题 X') && r2.text.includes('主题的正文内容 Y'))
    assert.ok(/可见子树共 \d+ 个节点/.test(r2.text))
    svc.deleteNode('ws-a', sub.id, {}, { actor: 'user' })
    const r3 = collectQuoteBlock(`[看板 #${sub.id}]`, { service: svc, config, workspaceOfSession: () => 'ws-a' }, 'ws-a')
    assert.ok(r3 && r3.text.includes('已删除'))
  })

  test('置顶子树提示：后代状态/内容变化只提示最上层置顶节点 id（不含正文）；取消置顶/归档不提示', () => {
    const t = svc.addNode('ws-a', { kind: 'task', title: '置顶的主题 T', status: 'doing', pinned: true, body: '秘密正文内容 S', tags: ['置顶树'] }, A)
    const kid = svc.addNode('ws-a', { parentId: t.id, kind: 'task', title: '子任务 K', body: '秘密正文 K', tags: ['置顶树'] }, A)
    const sid = 's-pin-subtree'
    svc.ensureNoticeCursor(sid)
    svc.setStatus('ws-a', kid.id, 'done', {}, B)
    const n1 = buildPinnedNotice({ service: svc, config, workspaceId: 'ws-a', sessionId: sid })
    assert.ok(n1 !== null)
    assert.ok(n1.text.includes(`#${t.id}`))
    assert.ok(!n1.text.includes('秘密正文'))
    assert.ok(n1.text.includes('已更新'))
    svc.setNoticeCursor(sid, n1.lastSeq)
    svc.updateNode('ws-a', { id: kid.id, body: '新的秘密' }, B)
    const n2 = buildPinnedNotice({ service: svc, config, workspaceId: 'ws-a', sessionId: sid })
    assert.ok(n2 !== null && n2.text.includes(`#${t.id}`) && !n2.text.includes('新的秘密'))
    svc.setNoticeCursor(sid, n2.lastSeq)
    svc.archiveNode('ws-a', kid.id, false, {}, B)
    assert.equal(buildPinnedNotice({ service: svc, config, workspaceId: 'ws-a', sessionId: sid }), null)
    svc.pinNode('ws-a', t.id, false, {}, B)
    assert.equal(buildPinnedNotice({ service: svc, config, workspaceId: 'ws-a', sessionId: sid }), null)
  })

  test('UI HTTP action：addItem(parentId/kind/status)/children/statusItem/pinItem/moveItem/history/deletionPreview/deleteItem', async () => {})
  await (async () => {
    const { handleWuguApi, buildHandlers } = await import('../lib/index.js')
    const handlers = buildHandlers(svc)
    const call = async (action, payload = {}) => { const r = await handleWuguApi(svc, handlers, new Request('http://local/api/wugu.board', { method: 'POST', body: JSON.stringify({ action, payload: { workspaceHint: `path:${wsA.path}`, sessionId: 'ui-sess', ...payload } }) })); return r.json() }
    try {
      const a = await call('addItem', { kind: 'task', title: 'UI 主题', tags: ['ui'] })
      assert.equal(a.ok, true, JSON.stringify(a))
      const tid = a.value.id
      const b = await call('addItem', { parentId: tid, kind: 'task', title: 'UI 子任务' })
      assert.equal(b.ok, true); const kid = b.value.id
      const ch = await call('children', { parentId: tid })
      assert.equal(ch.ok, true); assert.ok(ch.value.children.some((c) => c.id === kid))
      const st = await call('statusItem', { id: kid, status: 'done', expectedVersion: b.value.version })
      assert.equal(st.ok, true, JSON.stringify(st)); assert.equal(st.value.status, 'done')
      const pn = await call('pinItem', { id: kid, pinned: true, expectedVersion: st.value.version })
      assert.equal(pn.ok, true, JSON.stringify(pn)); assert.notEqual(pn.value.pinnedAt, null)
      const mv = await call('moveItem', { id: kid, parentId: tid, index: 0, expectedVersion: pn.value.version })
      assert.equal(mv.ok, true, JSON.stringify(mv))
      const h = await call('history', { id: kid, limit: 2 })
      assert.equal(h.ok, true, JSON.stringify(h)); assert.equal(h.value.records.length, 2); assert.ok(h.value.nextCursor)
      const hp = await call('history', { id: kid, limit: 2, cursor: h.value.nextCursor })
      assert.equal(hp.ok, true); assert.ok(hp.value.records.length > 0)
      const dp = await call('deletionPreview', { id: tid })
      assert.equal(dp.ok, true); assert.equal(dp.value.total, 2)
      const del = await call('deleteItem', { id: tid })
      assert.equal(del.ok, true, JSON.stringify(del))
      // 缺 workspaceHint → 明确报错
      const bad = await handleWuguApi(svc, handlers, new Request('http://local/api/wugu.board', { method: 'POST', body: JSON.stringify({ action: 'boards', payload: {} }) })).then((r) => r.json())
      assert.equal(bad.ok, false)
      results.push(['UI HTTP action 全链路', true])
    } catch (e) { results.push(['UI HTTP action 全链路', false, e]); console.error(`✗ UI HTTP action\n  ${e?.stack ?? e}`) }
  })()
  const toolPromise = (async () => {
    const tools = new Map()
    registerWuguTools(svc, (t) => { tools.set(t.name, t); return () => {} }, (sid, cwd) => svc.resolveWorkspaceId({ sessionId: sid, cwd }))
    assert.deepEqual([...tools.keys()].sort(), ['wugu_add', 'wugu_archive', 'wugu_boards', 'wugu_children', 'wugu_history', 'wugu_move', 'wugu_pin', 'wugu_read', 'wugu_status', 'wugu_update'])
    const exec = { agent: { session: { header: { id: 's-tools', cwd: wsA.path, origin: 'user' } } } }
    const run = (name, a) => tools.get(name).execute(a, exec)
    const out = await run('wugu_add', { kind: 'task', title: '工具建主题', tags: ['工具'] })
    const tid = /#(KB-[0-9a-z]{6})/.exec(out)[1]
    const kidOut = await run('wugu_add', { parentId: tid, kind: 'task', title: '工具子任务标题' })
    const kid = /#(KB-[0-9a-z]{6})/.exec(kidOut)[1]
    const kids = await run('wugu_children', { parentId: tid })
    assert.ok(kids.includes(kid))
    const st = await run('wugu_status', { id: kid, status: 'done' })
    assert.ok(st.includes('done'))
    const pin = await run('wugu_pin', { id: kid, pinned: true })
    assert.ok(pin.includes('置顶'))
    const ro = await run('wugu_read', { id: tid })
    assert.ok(ro.includes('进度 1/2'), ro)
    const hv = await run('wugu_history', { id: kid, limit: 2 })
    assert.ok(hv.includes('下一页') || hv.includes('cursor'), hv)
  })()
  { const r = await Promise.resolve().then(async () => { await toolPromise }).then(() => [true]).catch((e) => [false, e])
    results.push(['工具注册与调用', r[0], r[1]])
    if (!r[0]) console.error(`✗ 工具注册与调用\n  ${r[1]?.stack ?? r[1]}`) }
} catch (e) { console.error('FATAL', e) }
// 上面在 try 块中 await 了 toolPromise，所以此处无需再等待。
try { router.close() } catch {}
try { rmSync(root, { recursive: true, force: true }) } catch {}
const failed = results.filter((r) => !r[1])
console.log(`\n${results.length - failed.length}/${results.length} passed`)
if (failed.length) process.exitCode = 1
