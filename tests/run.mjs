/**
 * dsh-wugu-board 核心测试（node tests/run.mjs）。
 * 直接跑编译后的 lib/index.js（esbuild 产物）里的 WuguBoardService；
 * 使用临时目录里的 SQLite，不触碰真实 DSH_HOME。
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseRouter } from '../lib/index.js'
import { WuguBoardService } from '../lib/index.js'

const root = mkdtempSync(join(tmpdir(), 'wugu-board-test-'))
const globalDbPath = join(root, 'global.sqlite')
const projectRoot = join(root, 'projects')
const wsA = { workspaceId: 'ws-a', path: join(root, 'proj-a'), title: '项目A' }
const wsB = { workspaceId: 'ws-b', path: join(root, 'proj-b'), title: '项目B' }
const wsC = { workspaceId: 'ws-c', path: join(root, 'proj-c'), title: '项目C' }
let hosts = [wsA, wsB, wsC]

const config = {
  globalDbPath,
  projectDirName: '.dsh-wugu-board',
  lazyInject: { enabled: true, topK: 2, maxChars: 200, pinnedBoost: 1.5, includeTerminal: false, maxEntries: -1 },
  pinnedNotices: { enabled: true, includeTitle: false, maxItemsListed: 5, replayAfterCompaction: false },
  quote: { maxCharsPerItem: 4000, maxBytes: 8192 },
  refresh: { pollSeconds: 10 },
  boards: { maxPinned: 0 },
}

const results = []
function test(name, fn) {
  try { fn(); results.push([name, true]) }
  catch (e) { results.push([name, false, e]); console.error(`✗ ${name}\n  ${e?.stack ?? e}`) }
}

const router = new DatabaseRouter(globalDbPath, projectRoot)
const host = { listWorkspaces: () => hosts.map((w) => ({ ...w })) }
const svc = new WuguBoardService(router, config, host)
const actor = { createdBy: 'user', sessionId: 's1' }
const user = { actor: 'user', sessionId: null }

try {
  test('workspace 解析：cwd / 会话 id / 显式 id', () => {
    assert.equal(svc.resolveWorkspaceId({ workspaceId: 'ws-a' }), 'ws-a')
    assert.equal(svc.resolveWorkspaceId({ cwd: wsA.path }), 'ws-a')
    assert.equal(svc.resolveWorkspaceId({ sessionId: 's-1' }), 'session:s-1')
  })

  test('lazy primary 板创建在项目库，且 .gitignore 只在项目看板目录内', () => {
    svc.allBoardsOf('ws-a', true) // 初始化 ws-a
    const pdb = svc.addItem('ws-a', { category: 'work', title: '初始条目' }, actor)
    const boards = svc.allBoardsOf('ws-a', true)
    assert.equal(boards.length, 1)
    const b = boards[0]
    assert.equal(b.kind, 'primary')
    assert.equal(b.location, 'project')
    const dir = join(wsA.path, '.dsh-wugu-board')
    assert.ok(existsSync(join(dir, 'board.sqlite')), 'board.sqlite 应创建于项目看板目录')
    assert.ok(readFileSync(join(dir, '.gitignore'), 'utf8').includes('*.sqlite*'))
    assert.ok(!existsSync(join(wsA.path, '.gitignore')), '不得写项目根目录 .gitignore')
    assert.equal(svc.getItem('ws-a', pdb.id).title, '初始条目')
  })

  test('条目 CRUD + version 冲突 + 可见性', () => {
    const created = svc.addItem('ws-a', { category: 'work', title: '实现登录', body: '先做 OAuth 回调', tags: ['登录', 'oauth'], pinned: true }, actor)
    assert.match(created.id, /^KB-[0-9a-z]{6}$/)
    assert.notEqual(created.pinnedAt, null)
    assert.equal(created.createdWorkspace, 'ws-a')
    const got = svc.getItem('ws-a', created.id)
    assert.equal(got.title, '实现登录')
    assert.deepEqual(got.tags, ['登录', 'oauth'])
    const updated = svc.updateItem('ws-a', { id: created.id, title: '实现登录v2', version: created.version }, user)
    assert.equal(updated.version, created.version + 1)
    assert.throws(() => svc.updateItem('ws-a', { id: created.id, title: '旧版本写入', version: created.version }, user), (e) => e.code === 'conflict')
    // 归档/恢复
    const arch = svc.archiveItem('ws-a', created.id, false, user)
    assert.notEqual(arch.archivedAt, null)
    assert.throws(() => svc.updateItem('ws-a', { id: created.id, title: '归档后改动' }, user), (e) => e.code === 'archived')
    const restored = svc.archiveItem('ws-a', created.id, true, user)
    assert.equal(restored.archivedAt, null)
    // 不可见工作区访问条目应报错
    assert.throws(() => svc.getItem('ws-b', created.id), (e) => e.code === 'not-visible' || e.code === 'not-found')
  })

  test('共享板：手动创建后默认未指定任何工作区；指定/取消后可见性变化', () => {
    const shared = svc.createSharedBoard('发布计划')
    assert.equal(shared.kind, 'shared')
    assert.equal(shared.location, 'global')
    assert.deepEqual(svc.listSharedBoards().find((s) => s.board.id === shared.id).assignedWorkspaceIds, [])
    // 未指定前 ws-a 不可见
    assert.ok(!svc.allBoardsOf('ws-a', false).some((b) => b.id === shared.id))
    assert.throws(() => svc.addItem('ws-a', { category: 'decision', title: '周五发版', boardRef: shared.id }, actor), (e) => e.code === 'not-visible')
    svc.attachShared(shared.id, 'ws-a')
    assert.ok(svc.allBoardsOf('ws-a', false).some((b) => b.id === shared.id))
    const item = svc.addItem('ws-a', { category: 'decision', title: '周五发版', body: '不要周五发版', boardRef: shared.id }, actor)
    assert.throws(() => svc.getItem('ws-b', item.id), (e) => e.code === 'not-visible')
    svc.attachShared(shared.id, 'ws-b')
    assert.ok(svc.allBoardsOf('ws-b', false).some((b) => b.id === shared.id))
    assert.equal(svc.getItem('ws-b', item.id).title, '周五发版')
    svc.detachShared(shared.id, 'ws-b')
    assert.ok(!svc.allBoardsOf('ws-b', false).some((b) => b.id === shared.id))
    // 重命名/归档/恢复
    svc.renameBoard(shared.id, '发布计划-改')
    assert.equal(svc.allBoardsOf('ws-a', false).find((b) => b.id === shared.id).name, '发布计划-改')
    svc.archiveBoard(shared.id, false)
    assert.ok(!svc.allBoardsOf('ws-a', false).some((b) => b.id === shared.id))
    assert.throws(() => svc.listBoardItemsView('ws-a', shared.id), (e) => e.code === 'not-visible')
    svc.archiveBoard(shared.id, true)
    assert.ok(svc.allBoardsOf('ws-a', false).some((b) => b.id === shared.id))
  })

  test('工作区连接：项目库条目并入全局共板，来源保留，原板归档', () => {
    const aItem = svc.addItem('ws-a', { category: 'work', title: 'A 的工作', body: '来自 A', tags: ['a'] }, actor)
    const bItem = svc.addItem('ws-b', { category: 'issue', title: 'B 的问题', body: '来自 B', tags: ['b'] }, actor)
    const before = svc.allBoardsOf('ws-a', false).find((b) => b.kind === 'primary')
    const { board: merged } = svc.connectWorkspaces(['ws-a', 'ws-b'])
    assert.equal(merged.location, 'global')
    assert.deepEqual(merged.memberWorkspaceIds.slice().sort(), ['ws-a', 'ws-b'])
    // 两个工作区看到同一组条目
    const aView = svc.listBoardItemsView('ws-a', merged.id)
    const bView = svc.listBoardItemsView('ws-b', merged.id)
    const aIds = aView.items.map((i) => i.id).sort()
    assert.deepEqual(aIds, bView.items.map((i) => i.id).sort())
    assert.ok(aIds.includes(aItem.id) && aIds.includes(bItem.id))
    const moved = svc.getItem('ws-a', aItem.id)
    assert.equal(moved.createdWorkspace, 'ws-a')
    assert.equal(moved.createdSession, 's1')
    assert.equal(moved.boardId, merged.id)
    // 原板已从 wb 指向中脱离（归档且脱离可用板列表）
    assert.ok(!svc.allBoardsOf('ws-a', false).some((b) => b.id === before.id), '原主看板不再可用')
    assert.equal(svc.globalDb.prepare('SELECT archived_at, merged_into FROM boards WHERE id = ?').get(before.id).merged_into, merged.id)
  })

  test('工作区断开：moveOut=true 迁回本工作区创建的条目，其余留共板', () => {
    const merged = svc.allBoardsOf('ws-a', false).find((b) => b.kind === 'primary' && b.location === 'global')
    const aItem = svc.listBoardItemsView('ws-a', merged.id).items.find((i) => i.createdWorkspace === 'ws-a' && i.title === 'A 的工作')
    const bItem = svc.listBoardItemsView('ws-a', merged.id).items.find((i) => i.createdWorkspace === 'ws-b' && i.title === 'B 的问题')
    assert.ok(aItem && bItem)
    svc.disconnectWorkspace('ws-a', { moveOut: true })
    const aBoards = svc.allBoardsOf('ws-a', false)
    const primary = aBoards.find((b) => b.kind === 'primary')
    assert.equal(primary.location, 'project')
    assert.deepEqual(primary.memberWorkspaceIds, ['ws-a'])
    const back = svc.getItem('ws-a', aItem.id)
    assert.equal(back.boardId, primary.id)
    assert.equal(back.createdWorkspace, 'ws-a')
    // 共板只剩 ws-b 一个成员：单成员回归，共板条目回到 ws-b 项目库主看板
    const bPrimary = svc.allBoardsOf('ws-b', false).find((b) => b.kind === 'primary')
    assert.ok(bPrimary && bPrimary.location === 'project', '单成员回归到项目库')
    assert.ok(svc.listBoardItemsView('ws-b', bPrimary.id).items.some((i) => i.id === bItem.id), 'b 创建的条目留在 ws-b 的主看板')
    // ws-a 已断开，看不到共板/ws-b 的条目
    assert.throws(() => svc.getItem('ws-a', bItem.id), (e) => e.code === 'not-visible' || e.code === 'not-found')
  })

  test('未知 boardRef 报错', () => {
    assert.throws(() => svc.addItem('ws-a', { category: 'work', title: 'x', boardRef: 'B-zzzzzz' }, actor))
  })

  test('置顶变更事件 + 会话游标', () => {
    const it = svc.addItem('ws-a', { category: 'work', title: '置顶提示测试', pinned: true }, actor)
    const seq0 = svc.maxEventSeq()
    svc.updateItem('ws-a', { id: it.id, title: '置顶条目内容变更', version: it.version }, user)
    const since = svc.eventsSince('ws-a', seq0)
    assert.ok(since.events.some((e) => e.kind === 'item_updated'), '置顶条目内容变更应产生 item_updated 事件：' + JSON.stringify(since.events.map((e) => e.kind)))
    assert.ok(since.events.every((e) => typeof e.seq === 'number' && e.seq > seq0))
    // 游标之后没有新事件
    const after = svc.eventsSince('ws-a', svc.maxEventSeq())
    assert.equal(after.events.length, 0)
  })

  test('三工作区连接/断开后迁移日志全部完成且幂等', () => {
    svc.connectWorkspaces(['ws-b', 'ws-c'])
    const cItem = svc.addItem('ws-c', { category: 'work', title: 'C 的工作' }, actor)
    const bItem = svc.addItem('ws-b', { category: 'work', title: 'B2 的工作' }, actor)
    const primaryB = svc.allBoardsOf('ws-b', false).find((b) => b.kind === 'primary')
    assert.deepEqual(primaryB.memberWorkspaceIds.slice().sort(), ['ws-b', 'ws-c'])
    assert.equal(svc.getItem('ws-b', cItem.id).title, 'C 的工作')
    svc.disconnectWorkspace('ws-c', { moveOut: true })
    const newC = svc.allBoardsOf('ws-c', false).find((b) => b.kind === 'primary')
    assert.equal(svc.getItem('ws-c', cItem.id).boardId, newC.id)
    // ws-b 剩下的 primary 可能因单成员回归而变；bItem 仍应在其主看板可见
    const bp2 = svc.allBoardsOf('ws-b', false).find((b) => b.kind === 'primary')
    assert.ok(svc.listBoardItemsView('ws-b', bp2.id).items.some((i) => i.id === bItem.id), 'bItem 在 ws-b 主看板可见')
    const rows = svc.listMigrations()
    assert.ok(rows.length > 0)
    assert.ok(rows.every((m) => m.state === 'done'), '所有迁移应为 done: ' + JSON.stringify(rows.filter((m) => m.state !== 'done')))
    assert.doesNotThrow(() => svc.resumeMigrations())
  })
} finally {
  try { router.close() } catch { /* ignore */ }
  try { rmSync(root, { recursive: true, force: true }) } catch { /* Windows 上偶发文件占用 */ }
}

let failed = 0
for (const [name, ok] of results) {
  console.log(`${ok ? '✓' : '✗'} ${name}`)
  if (!ok) failed++
}
console.log(`\n${results.length - failed}/${results.length} passed`)
process.exit(failed ? 1 : 0)
