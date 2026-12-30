/**
 * 工具 + HTTP 路由测试：注册 5 个工具、工具执行（workspace 由会话 cwd 解析）、
 * HTTP 路由 handleWuguApi（boards/boardItems/addItem/updateItem/事件增量/管理动作）。
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseRouter, WuguBoardService, buildHandlers, handleWuguApi } from '../lib/index.js'

const root = mkdtempSync(join(tmpdir(), 'wugu-board-tools-'))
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
const svc = new WuguBoardService(router, config, { listWorkspaces: () => [wsA, wsB] })
const handlers = buildHandlers(svc)

async function api(action, payload) {
  const req = new Request('http://localhost/api/wugu.board', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action, payload }),
  })
  const res = await handleWuguApi(svc, handlers, req)
  return { status: res.status, body: await res.json() }
}

const results = []
async function test(name, fn) {
  try { await fn(); results.push([name, true]) }
  catch (e) { results.push([name, false, e]); console.error(`✗ ${name}\n  ${e?.stack ?? e}`) }
}

try {
  await test('HTTP boards/boardItems/addItem/updateItem 全链路（path: 提示解析工作区）', async () => {
    const hint = `path:${wsA.path}`
    const b = await api('boards', { workspaceHint: hint })
    assert.equal(b.status, 200); assert.equal(b.body.ok, true)
    assert.equal(b.body.value.boards.length, 1)
    const boardId = b.body.value.boards[0].id
    const add = await api('addItem', { workspaceHint: hint, sessionId: 'sui-1', boardId, category: 'work', title: '界面新增', body: '正文', tags: ['ui'] })
    assert.equal(add.body.ok, true)
    assert.equal(add.body.value.title, '界面新增')
    const items = await api('boardItems', { workspaceHint: hint, boardId })
    assert.equal(items.body.value.items.length, 1)
    const upd = await api('updateItem', { workspaceHint: hint, sessionId: 'sui-1', id: add.body.value.id, title: '界面更新', version: add.body.value.version })
    assert.equal(upd.body.ok, true); assert.equal(upd.body.value.title, '界面更新')
    // 旧 version → conflict
    const bad = await api('updateItem', { workspaceHint: hint, id: add.body.value.id, title: 'x', version: add.body.value.version })
    assert.equal(bad.body.ok, false); assert.equal(bad.body.error.code, 'conflict'); assert.equal(bad.body.error.latest.title, '界面更新')
    // 事件增量
    const ev = await api('events', { workspaceHint: hint, sinceSeq: 0 })
    assert.equal(ev.body.ok, true)
    assert.ok(ev.body.value.events.some((e) => e.kind === 'item_created'))
    // 未知 action → 404
    const unknown = await api('nope', {})
    assert.equal(unknown.body.ok, false)
    // 缺 workspaceHint → 错误
    const nohint = await api('boards', {})
    assert.equal(nohint.body.ok, false)
  })

  await test('管理动作（仅 UI）：共享板 + 连接/断开 + 工作区列表', async () => {
    const shared = await api('createSharedBoard', { name: 'UI 共享板' })
    assert.equal(shared.body.ok, true)
    assert.equal(shared.body.value.kind, 'shared')
    const sid = shared.body.value.id
    const assign = await api('assignShared', { boardId: sid, workspaceId: 'ws-b' })
    assert.equal(assign.body.ok, true)
    const boardsB = await api('boards', { workspaceHint: 'ws-b' })
    assert.ok(boardsB.body.value.boards.some((b) => b.id === sid), '被指定后 ws-b 可见共享板')
    const manage = await api('boards', { workspaceHint: `path:${wsB.path}`, manage: true, includeArchived: true })
    assert.ok(manage.body.value.sharedBoards.some((s) => s.board.id === sid))
    // 工作区列表 + 连接 + 断开
    let info = await api('workspaces', {})
    assert.equal(info.body.ok, true)
    assert.equal(info.body.value.length, 2)
    const connect = await api('connectWorkspaces', { workspaceIds: ['ws-a', 'ws-b'] })
    assert.equal(connect.body.ok, true)
    assert.deepEqual(connect.body.value.board.memberWorkspaceIds.slice().sort(), ['ws-a', 'ws-b'])
    const dis = await api('disconnectWorkspace', { workspaceId: 'ws-b', moveOut: true })
    assert.equal(dis.body.ok, true)
    const mgr = await api('migrations', {})
    assert.ok(mgr.body.value.every((m) => m.state === 'done'))
    // 只读：未知 action 名称不存在
    assert.equal(handlers.wugu_connectWorkspaces, undefined)
  })

  await test('共享板归档后不可写；恢复后可写', async () => {
    const shared = await api('createSharedBoard', { name: '临时板' })
    const sid = shared.body.value.id
    await api('assignShared', { boardId: sid, workspaceId: 'ws-a' })
    const hint = `path:${wsA.path}`
    const add1 = await api('addItem', { workspaceHint: hint, boardId: sid, category: 'work', title: '写前' })
    assert.equal(add1.body.ok, true)
    await api('archiveBoard', { boardId: sid, restore: false })
    const add2 = await api('addItem', { workspaceHint: hint, boardId: sid, category: 'work', title: '写后' })
    assert.equal(add2.body.ok, false)
    await api('archiveBoard', { boardId: sid, restore: true })
    const add3 = await api('addItem', { workspaceHint: hint, boardId: sid, category: 'work', title: '恢复后' })
    assert.equal(add3.body.ok, true)
  })

  await test('HPI 暂时禁用：disabledState / setWorkspaceDisabled / setSessionDisabled', async () => {
    const hint = `path:${wsA.path}`
    const sid = 'session-disable-1'
    const d0 = await api('disabledState', { workspaceHint: hint, sessionId: sid })
    assert.equal(d0.body.ok, true)
    assert.equal(d0.body.value.disabled, false)
    assert.equal(d0.body.value.workspaceDisabled, false)
    assert.equal(d0.body.value.sessionDisabled, false)
    // 会话级禁用
    const d1 = await api('setSessionDisabled', { workspaceHint: hint, sessionId: sid, disabled: true })
    assert.equal(d1.body.ok, true)
    assert.equal(d1.body.value.disabled, true)
    assert.equal(d1.body.value.scope, 'session')
    assert.equal(d1.body.value.sessionDisabled, true)
    assert.equal(d1.body.value.workspaceDisabled, false)
    // 缺少 sessionId → 明确报错
    const bad = await api('setSessionDisabled', { workspaceHint: hint, disabled: true })
    assert.equal(bad.body.ok, false)
    // 工作区级禁用
    const d2 = await api('setWorkspaceDisabled', { workspaceHint: hint, sessionId: sid, disabled: true })
    assert.equal(d2.body.ok, true)
    assert.equal(d2.body.value.workspaceDisabled, true)
    assert.equal(d2.body.value.scope, 'workspace')
    // 其它会话也受影响（工作区级）
    const other = await api('disabledState', { workspaceHint: hint, sessionId: 'session-other' })
    assert.equal(other.body.value.disabled, true)
    assert.equal(other.body.value.scope, 'workspace')
    // 分别恢复
    const d3 = await api('setWorkspaceDisabled', { workspaceHint: hint, sessionId: sid, disabled: false })
    assert.equal(d3.body.value.workspaceDisabled, false)
    assert.equal(d3.body.value.sessionDisabled, true)
    assert.equal(d3.body.value.disabled, true)
    const d4 = await api('setSessionDisabled', { workspaceHint: hint, sessionId: sid, disabled: false })
    assert.equal(d4.body.value.disabled, false)
    assert.equal(d4.body.value.scope, null)
  })

  await test('暂时禁用期间工具返回提示且不改数据；恢复后照常', async () => {
    // 重新拿一个未禁用的会话，创建一个条目
    const hint = `path:${wsA.path}`
    const add0 = await api('addItem', { workspaceHint: hint, sessionId: 'sess-tool-disable', category: 'work', title: '禁用测试条目' })
    assert.equal(add0.body.ok, true)
    const itemId = add0.body.value.id
    // 用工具注册验证：ws-a 工作区级禁用
    const { registerWuguTools } = await import('../lib/index.js')
    const tools = new Map()
    registerWuguTools(svc, (t) => { tools.set(t.name, t); return () => {} }, (sid2, cwd) => svc.resolveWorkspaceId({ sessionId: sid2, cwd }))
    const exec = { agent: { session: { header: { id: 'sess-tool-disable', cwd: wsA.path, origin: 'user' } } } }
    // 先正常：工具应能看到条目
    const before = await tools.get('wugu_read').execute({ id: itemId }, exec)
    assert.ok(before.includes('禁用测试条目'))
    // 工作区禁用后，工具返回禁用提示、不泄露内容
    svc.setWorkspaceDisabled('ws-a', true)
    const blocked = await tools.get('wugu_read').execute({ id: itemId }, exec)
    assert.ok(blocked.includes('暂时禁用'), '禁用期间工具返回提示: ' + blocked)
    assert.ok(!blocked.includes('禁用测试条目'), '禁用期间不返回条目内容')
    const blockedBoards = await tools.get('wugu_boards').execute({}, exec)
    assert.ok(blockedBoards.includes('暂时禁用'))
    // 禁用期间数据还在
    assert.equal(svc.getItem('ws-a', itemId).title, '禁用测试条目')
    // 只解除工作区禁用，但会话级禁用仍存在 → 仍被禁用
    svc.setWorkspaceDisabled('ws-a', false)
    svc.setSessionDisabled('sess-tool-disable', true)
    const blocked2 = await tools.get('wugu_boards').execute({}, exec)
    assert.ok(blocked2.includes('当前对话暂时禁用'))
    // 解除会话级禁用 → 恢复
    svc.setSessionDisabled('sess-tool-disable', false)
    const after = await tools.get('wugu_read').execute({ id: itemId }, exec)
    assert.ok(after.includes('禁用测试条目'), '恢复后工具正常返回')
  })
} finally {
  try { router.close() } catch { /* ignore */ }
  try { rmSync(root, { recursive: true, force: true }) } catch { /* ignore */ }
}

let failed = 0
for (const [name, ok] of results) { console.log(`${ok ? '✓' : '✗'} ${name}`); if (!ok) failed++ }
console.log(`\n${results.length - failed}/${results.length} passed`)
process.exit(failed ? 1 : 0)
