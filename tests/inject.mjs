/**
 * 注入相关测试：手工引用、懒注入、置顶变更提示、子代理跳过、首轮规则、compaction 清 delivered。
 * 使用 lib/index.js 中编译后的 injectIntoTurn / collectQuoteBlock / buildLazyBlock / buildPinnedNotice。
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  DatabaseRouter, WuguBoardService,
  injectIntoTurn, collectQuoteBlock, buildLazyBlock, buildPinnedNotice, extractText, PLUGIN_KIND,
} from '../lib/index.js'

const root = mkdtempSync(join(tmpdir(), 'wugu-board-inject-'))
const globalDbPath = join(root, 'global.sqlite')
const wsA = { workspaceId: 'ws-a', path: join(root, 'proj-a'), title: '项目A' }
const wsB = { workspaceId: 'ws-b', path: join(root, 'proj-b'), title: '项目B' }

const config = {
  globalDbPath,
  projectDirName: '.dsh-wugu-board',
  lazyInject: { enabled: true, topK: 2, maxChars: 200, pinnedBoost: 1.5, includeTerminal: false, maxEntries: -1 },
  pinnedNotices: { enabled: true, includeTitle: false, maxItemsListed: 5, replayAfterCompaction: false },
  quote: { maxCharsPerItem: 4000, maxBytes: 8192 },
  refresh: { pollSeconds: 10 },
  boards: { maxPinned: 0 },
}
const router = new DatabaseRouter(globalDbPath, join(root, 'projects'))
const svc = new WuguBoardService(router, config, { listWorkspaces: () => [wsA, wsB] })
const actor = { createdBy: 'user', sessionId: 'orig-session' }

function userMsg(text) {
  return { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text }] }
}
function makeAgent(sessionId, origin = 'user', cwd = wsA.path, workspaceId = 'ws-a') {
  return { session: { header: { id: sessionId, origin, cwd, workspaceId } } }
}
const args = (agent, messages, extra = {}) => ({
  agent,
  decision: { kind: 'enter', messages },
  signal: { aborted: false },
  service: svc,
  config,
  isFirstUserTurn: () => false,
  workspaceOfSession: (sid, cwd) => svc.resolveWorkspaceId({ sessionId: sid, cwd, workspaceId: agent.session.header.workspaceId }),
  ...extra,
})

const results = []
function test(name, fn) {
  try { fn(); results.push([name, true]) }
  catch (e) { results.push([name, false, e]); console.error(`✗ ${name}\n  ${e?.stack ?? e}`) }
}

try {
  // 准备条目
  const itemA = svc.addItem('ws-a', { category: 'work', title: '登录回调超时', body: 'OAuth 回调在网关超时，临时把读超时改成 5 秒。\n第二行：接口重试两遍。', tags: ['登录', 'oauth', '超时'] }, actor)
  const pinnedItem = svc.addItem('ws-a', { category: 'decision', title: '数据库选择', body: '使用 SQLite 双库，不用 Markdown。', tags: ['数据库', 'sqlite'], pinned: true }, actor)
  const shared = svc.createSharedBoard('发布计划')
  svc.attachShared(shared.id, 'ws-a')
  const sharedItem = svc.addItem('ws-a', { category: 'decision', title: '周五发版', body: '不要在周五发版。', boardRef: shared.id, tags: ['发版'], pinned: true }, actor)

  test('collectQuoteBlock：单条引用注入详情；不可见条目只给提示', () => {
    const q = collectQuoteBlock(`请看 [看板 #${itemA.id}] 这条`, { service: svc, config }, 'ws-a')
    assert.ok(q && q.text.includes(itemA.title) && q.text.includes('第二行'))
    assert.ok(q.sections.some((s) => s.name === `quote:${itemA.id}`))
    // ws-b 不可见
    const q2 = collectQuoteBlock(`请看 [看板 #${itemA.id}]`, { service: svc, config }, 'ws-b')
    assert.ok(q2 && q2.text.includes('未注入内容'))
    assert.ok(!q2.text.includes('OAuth'))
    // 整板引用：置顶摘要
    const qb = collectQuoteBlock(`[看板 @${shared.id}]`, { service: svc, config }, 'ws-a')
    assert.ok(qb && qb.text.includes('发布计划') && qb.text.includes('周五发版'))
    assert.ok(!qb.text.includes('不要在周五发版'), '整板引用只给置顶摘要，不含正文')
  })

  test('injectIntoTurn：手工引用在真实用户消息之前插入独立 plugin snapshot 消息', () => {
    const agent = makeAgent('sess-1')
    const msgs = [userMsg(`看 [看板 #${itemA.id}]`)]
    const out = injectIntoTurn(args(agent, msgs), { hasSeenFirstUser: () => true })
    assert.ok(out && out.messages.length === 2)
    const inserted = out.messages[0]
    assert.equal(inserted.source.kind, PLUGIN_KIND)
    assert.equal(inserted.source.form, 'snapshot')
    assert.ok(extractText(inserted).includes(itemA.id))
    assert.equal(extractText(out.messages[1]), `看 [看板 #${itemA.id}]`, '原用户消息不被改写')
    assert.equal(out.details.quotes, 1)
  })

  test('懒注入：首轮不命中；第二条起关键词命中给摘要并按 delivered 去重', () => {
    const agent = makeAgent('sess-2')
    const first = injectIntoTurn(args(agent, [userMsg('OAuth 登录回调超时怎么办')]), { hasSeenFirstUser: () => false })
    assert.equal(first, null, '首轮不懒注入（且此前没有置顶变更，因为新会话游标基线不补历史）')

    const second = injectIntoTurn(args(agent, [userMsg('帮我看看 oauth 登录超时的问题')]), { hasSeenFirstUser: () => true })
    assert.ok(second, '第二条消息应命中条目')
    const lazyMsg = second.messages[0]
    assert.equal(lazyMsg.source.kind, PLUGIN_KIND)
    const text = extractText(lazyMsg)
    assert.ok(text.includes(itemA.id), '命中摘要含条目 id')
    assert.ok(text.includes('OAuth') || text.includes('网关'), '摘要含首行')
    assert.ok(!text.includes('第二行'), '懒注入只给摘要（首行），不含完整正文')
    assert.deepEqual(second.details.lazyIds, [itemA.id])

    // 同一会话再次提问：已 delivered，不再注入
    const third = injectIntoTurn(args(agent, [userMsg('oauth 登录超时')]), { hasSeenFirstUser: () => true })
    assert.ok(third === null || !third.details.lazyIds.includes(itemA.id), 'delivered 去重生效')

    // 另一个会话能再次命中
    const other = makeAgent('sess-3')
    const fourth = injectIntoTurn(args(other, [userMsg('oauth 登录超时')]), { hasSeenFirstUser: () => true })
    assert.ok(fourth && fourth.details.lazyIds.includes(itemA.id), '跨会话独立命中')
  })

  test('置顶提示：新会话基线不补历史；变更后下一条真实用户消息出现极短提示，不含正文', () => {
    const agent = makeAgent('sess-4')
    // 首次进入：游标基线 = 当前 max seq，不提示历史
    const first = injectIntoTurn(args(agent, [userMsg('你好')]), { hasSeenFirstUser: () => false })
    assert.equal(first, null, '新会话不提示历史置顶变更')
    // 置顶条目内容变更
    const cur = svc.getItem('ws-a', pinnedItem.id)
    svc.updateItem('ws-a', { id: pinnedItem.id, body: 'SQLite 双库方案：项目库+全局库，不再使用 Markdown。', version: cur.version }, { actor: 'user' })
    const next = injectIntoTurn(args(agent, [userMsg('继续')]), { hasSeenFirstUser: () => true })
    assert.ok(next, '置顶条目变更后应注入提示')
    const noticeMsg = next.messages[0]
    assert.equal(noticeMsg.source.kind, PLUGIN_KIND)
    const text = extractText(noticeMsg)
    assert.ok(text.includes('📌'), '提示含 📌 标记')
    assert.ok(text.includes(pinnedItem.id), '提示含条目 id')
    assert.ok(!text.includes('SQLite 双库方案：项目库+全局库'), '提示不含正文')
    // 游标推进后再次消息不再重复提示
    const again = injectIntoTurn(args(agent, [userMsg('继续2')]), { hasSeenFirstUser: () => true })
    assert.ok(again === null || !again.details.pinnedNotice, '游标推进后不重复提示')
  })

  test('新置顶条目触发提示；取消置顶/归档不触发', () => {
    const agent = makeAgent('sess-5')
    injectIntoTurn(args(agent, [userMsg('首次')]), { hasSeenFirstUser: () => false }) // 建立游标基线
    const x = svc.addItem('ws-a', { category: 'decision', title: '新决议', body: '详细正文', pinned: true }, actor)
    const n1 = injectIntoTurn(args(agent, [userMsg('再说')]), { hasSeenFirstUser: () => true })
    assert.ok(n1 && n1.details.pinnedNotice, '新置顶触发提示')
    assert.ok(extractText(n1.messages[0]).includes(x.id))
    // 取消置顶：不应提示
    const cur = svc.getItem('ws-a', x.id)
    svc.updateItem('ws-a', { id: x.id, pinned: false, version: cur.version }, { actor: 'user' })
    const n2 = injectIntoTurn(args(agent, [userMsg('还有')]), { hasSeenFirstUser: () => true })
    assert.ok(n2 === null || !n2.details.pinnedNotice, '取消置顶不触发提示')
    // 归档置顶条目：不应提示
    const cur2 = svc.getItem('ws-a', pinnedItem.id)
    svc.updateItem('ws-a', { id: pinnedItem.id, pinned: true, version: cur2.version }, { actor: 'user' })
    injectIntoTurn(args(agent, [userMsg('a')]), { hasSeenFirstUser: () => true }) // 吞掉这次提示
    svc.archiveItem('ws-a', pinnedItem.id, false, { actor: 'user' })
    const n3 = injectIntoTurn(args(agent, [userMsg('b')]), { hasSeenFirstUser: () => true })
    assert.ok(n3 === null || !n3.details.pinnedNotice, '归档置顶条目不触发提示')
    svc.archiveItem('ws-a', pinnedItem.id, true, { actor: 'user' })
  })

  test('子代理不注入；非真实用户消息不处理', () => {
    const sub = makeAgent('sub-1', 'subagent')
    const r = injectIntoTurn(args(sub, [userMsg(`[看板 #${itemA.id}] oauth 登录超时`)]), { hasSeenFirstUser: () => true })
    assert.equal(r, null)
    const agent = makeAgent('sess-6')
    // 只有工具结果消息（无真实用户消息）
    const msgs = [{ role: 'tool', source: { kind: 'tool' }, content: [{ type: 'text', text: 'tool result' }] }]
    assert.equal(injectIntoTurn(args(agent, msgs), { hasSeenFirstUser: () => true }), null)
  })

  test('compaction 清 delivered：同一会话再次命中', () => {
    const agent = makeAgent('sess-7')
    const a = injectIntoTurn(args(agent, [userMsg('oauth 登录超时')]), { hasSeenFirstUser: () => true })
    assert.ok(a && a.details.lazyIds.includes(itemA.id))
    svc.clearDelivered('sess-7')
    const b = injectIntoTurn(args(agent, [userMsg('oauth 登录超时')]), { hasSeenFirstUser: () => true })
    assert.ok(b && b.details.lazyIds.includes(itemA.id), '清空 delivered 后允许再次命中')
  })

  test('会话级禁用：暂停引用/懒注入/置顶提示；恢复后重新开始，其它会话不受影响，数据保留', () => {
    const agent = makeAgent('sess-8')
    const first = args(agent, [userMsg('首次')])
    injectIntoTurn(first, { hasSeenFirstUser: () => false }) // 建立置顶游标基线
    svc.setSessionDisabled('sess-8', true)
    const st = svc.disabledState('ws-a', 'sess-8')
    assert.equal(st.disabled, true); assert.equal(st.scope, 'session'); assert.equal(st.sessionDisabled, true); assert.equal(st.workspaceDisabled, false)
    // 引用、懒注入、置顶提示全部跳过
    const quoted = injectIntoTurn(args(agent, [userMsg(`[看板 #${itemA.id}] oauth 登录超时`)]), { hasSeenFirstUser: () => true })
    assert.equal(quoted, null, '禁用期间引用/懒注入均不注入')
    // 其它会话不受影响
    const other = injectIntoTurn(args(makeAgent('sess-other'), [userMsg(`[看板 #${itemA.id}]`)]), { hasSeenFirstUser: () => true })
    assert.ok(other && other.details.quotes === 1, '其它会话照常注入')
    // 禁用期间产生置顶变更，恢复后重置游标（不补发历史提示）
    svc.addItem('ws-a', { category: 'decision', title: '禁用期间置顶', body: 'x', pinned: true }, actor)
    svc.resetSessionRuntime('sess-8')
    svc.setSessionDisabled('sess-8', false)
    assert.equal(svc.disabledState('ws-a', 'sess-8').disabled, false)
    const afterEnable = injectIntoTurn(args(agent, [userMsg('再说')]), { hasSeenFirstUser: () => true })
    assert.ok(afterEnable === null || !afterEnable.details.pinnedNotice, '恢复后不补发禁用期间的置顶提示')
    // 数据保留：条目仍在
    assert.ok(svc.getItem('ws-a', itemA.id).title === '登录回调超时', '禁用不删除数据')
    // 恢复后懒注入重新可用（delivered 已清空）
    svc.resetSessionRuntime('sess-8')
    const lazy = injectIntoTurn(args(agent, [userMsg('oauth 登录超时')]), { hasSeenFirstUser: () => true })
    assert.ok(lazy && lazy.details.lazyIds.includes(itemA.id), '恢复后懒注入可用')
  })

  test('工作区级禁用：该工作区所有会话不注入；不影响其它工作区；恢复后可用', () => {
    svc.setWorkspaceDisabled('ws-a', true)
    assert.equal(svc.isWorkspaceDisabled('ws-a'), true)
    // 该工作区任意会话（即使会话自身未禁用）都不注入
    const a = injectIntoTurn(args(makeAgent('sess-ws-1'), [userMsg(`[看板 #${itemA.id}] oauth 登录超时`)]), { hasSeenFirstUser: () => true })
    assert.equal(a, null)
    const st = svc.disabledState('ws-a', 'sess-ws-1')
    assert.equal(st.workspaceDisabled, true); assert.equal(st.scope, 'workspace')
    // 其它工作区（ws-b 有自己的主看板）不受影响：手工引用 ws-a 条目仍给出「不可见」提示
    const agentB = makeAgent('sess-ws-2', 'user', wsB.path, null)
    const b = injectIntoTurn({ ...args(agentB, [userMsg(`[看板 #${itemA.id}]`)]), workspaceOfSession: () => 'ws-b' }, { hasSeenFirstUser: () => true })
    assert.ok(b !== null && b.details.quotes === 1, '其它工作区仍处理引用（不可见条目给提示）')
    // 状态快照包含「工作区禁用 + 该会话自身禁用」两个独立事实
    svc.setSessionDisabled('sess-ws-1', true)
    const st2 = svc.disabledState('ws-a', 'sess-ws-1')
    assert.equal(st2.workspaceDisabled, true); assert.equal(st2.sessionDisabled, true); assert.equal(st2.scope, 'workspace')
    svc.setSessionDisabled('sess-ws-1', false)
    svc.setWorkspaceDisabled('ws-a', false)
    assert.equal(svc.isWorkspaceDisabled('ws-a'), false)
    const after = injectIntoTurn(args(makeAgent('sess-ws-3'), [userMsg(`[看板 #${itemA.id}]`)]), { hasSeenFirstUser: () => true })
    assert.ok(after && after.details.quotes === 1, '恢复后引用再次注入')
  })

  test('禁用状态跨进程持久（重开数据库后仍然有效）', () => {
    svc.setWorkspaceDisabled('ws-b', true)
    svc.setSessionDisabled('sess-persist', true)
    const router2 = new DatabaseRouter(globalDbPath, join(root, 'projects'))
    const svc2 = new WuguBoardService(router2, config, { listWorkspaces: () => [wsA, wsB] })
    assert.equal(svc2.isWorkspaceDisabled('ws-b'), true, '工作区禁用持久化')
    assert.equal(svc2.isSessionDisabled('sess-persist'), true, '会话禁用持久化')
    svc2.setWorkspaceDisabled('ws-b', false)
    svc2.setSessionDisabled('sess-persist', false)
    router2.close()
  })
} finally {
  try { router.close() } catch { /* ignore */ }
  try { rmSync(root, { recursive: true, force: true }) } catch { /* ignore */ }
}

let failed = 0
for (const [name, ok] of results) { console.log(`${ok ? '✓' : '✗'} ${name}`); if (!ok) failed++ }
console.log(`\n${results.length - failed}/${results.length} passed`)
process.exit(failed ? 1 : 0)
