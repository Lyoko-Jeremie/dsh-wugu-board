// tests/trigger.mjs —— @ 看板补全（boardTrigger.ts）单元测试。
// 设计：纯数据层测试，不走浏览器。覆盖：query 语法识别、解析、候选过滤/排序、
// 禁用短路、整板候选、onPick 返回纯文本引用（由 Host pre-step 解析）。
import assert from 'node:assert/strict'
import { createBoardTriggerSource, isBoardTriggerQuery, parseTriggerQuery, listBoardCandidates } from '../src/client/boardTrigger.ts'

let passed = 0
const cases = []
function test(name, fn) { cases.push([name, fn]) }

const ITEMS = [
  { id: 'KB-1', boardId: 'B-1', boardName: '主看板', title: '测试', body: '测试正文', tags: ['t'], kind: 'info', status: null, pinnedAt: null, updatedAt: 5, path: [] },
  { id: 'KB-2', boardId: 'B-1', boardName: '主看板', title: '待办事项', body: '正文 todo', tags: ['plan'], kind: 'task', status: 'todo', pinnedAt: null, updatedAt: 3, path: [] },
  { id: 'KB-3', boardId: 'B-1', boardName: '主看板', title: '进行中的任务', body: '', tags: [], kind: 'task', status: 'doing', pinnedAt: 100, updatedAt: 1, path: [] },
  { id: 'KB-4', boardId: 'B-1', boardName: '主看板', title: '子条目', body: '正文', tags: [], kind: 'task', status: 'done', pinnedAt: null, updatedAt: 4, path: [{ id: 'KB-1', title: '测试', kind: 'info', status: null }] },
]
const BOARDS = [
  { id: 'B-1', name: '主看板 · DSH', kind: 'project', pinnedAt: null, updatedAt: 7, archivedAt: null },
  { id: 'B-2', name: '共享板', kind: 'shared', pinnedAt: null, updatedAt: 8, archivedAt: null },
  { id: 'B-3', name: '旧板', kind: 'project', pinnedAt: null, updatedAt: 9, archivedAt: 123 },
]

function makeDeps(over) {
  return {
    api: async (action, payload) => {
      if (action === 'disabledState') return { ok: true, value: { disabled: false } }
      if (action === 'boards') return { ok: true, value: { boards: BOARDS } }
      if (action === 'boardItems') return { ok: true, value: { items: ITEMS } }
      return { ok: false, error: { message: 'unexpected' } }
    },
    workspaceHintFor: () => 'path:H:/DSH',
    kindsLabel: { info: '信息', task: '任务' },
    statusLabel: (s) => ({ todo: '待办', doing: '进行中', done: '已完成' }[s] ?? s ?? ''),
    ...over,
  }
}

test('isBoardTriggerQuery 只认 kb / #kb 前缀', () => {
  assert.equal(isBoardTriggerQuery('kb'), true)
  assert.equal(isBoardTriggerQuery('kb 测试'), true)
  assert.equal(isBoardTriggerQuery('kb#测试'), true)
  assert.equal(isBoardTriggerQuery('kb:done'), true)
  assert.equal(isBoardTriggerQuery('#kb'), true)
  assert.equal(isBoardTriggerQuery('kb:t'), true)
  assert.equal(isBoardTriggerQuery('k'), false)
  assert.equal(isBoardTriggerQuery(''), false)
  assert.equal(isBoardTriggerQuery('abc'), false)
})

test('parseTriggerQuery 解析关键词 / 状态 / 板 / 列看板', () => {
  assert.deepEqual(parseTriggerQuery(''), { kind: 'items', keyword: '', board: '', status: '' })
  assert.deepEqual(parseTriggerQuery(' 测试'), { kind: 'items', keyword: '测试', board: '', status: '' })
  assert.deepEqual(parseTriggerQuery('#测试'), { kind: 'items', keyword: '测试', board: '', status: '' })
  assert.deepEqual(parseTriggerQuery('@板名'), { kind: 'items', keyword: '', board: '板名', status: '' })
  assert.deepEqual(parseTriggerQuery('@板名:done 关键词'), { kind: 'items', keyword: '关键词', board: '板名', status: 'done' })
  assert.deepEqual(parseTriggerQuery(':doing 测试'), { kind: 'items', keyword: '测试', board: '', status: 'doing' })
  assert.deepEqual(parseTriggerQuery(':待办'), { kind: 'items', keyword: '', board: '', status: 'todo' })
  assert.deepEqual(parseTriggerQuery(':'), { kind: 'boards', keyword: '', board: '', status: '' })
  assert.deepEqual(parseTriggerQuery('@a:'), { kind: 'boards', keyword: '', board: 'a', status: '' })
  assert.deepEqual(parseTriggerQuery(':xyz'), { kind: 'items', keyword: 'xyz', board: '', status: '' })
})

test('trigger source 结构与 onPick 返回纯文本引用', () => {
  const src = createBoardTriggerSource(makeDeps())
  assert.equal(src.trigger, '@')
  assert.equal(src.name, 'wugu-board')
  assert.equal(src.showGroupTitle, false)
  const out = src.onPick({ candidate: { name: 'KB-1', value: '[看板 #KB-1] 测试' } })
  assert.deepEqual(out, { text: '[看板 #KB-1] 测试' })
  assert.equal(src.onPick({ candidate: { name: 'x' } }), undefined)
})

test('@kb 返回全部可见条目，置顶优先', async () => {
  const deps = makeDeps()
  const rows = await listBoardCandidates(deps, 's1', 'kb')
  assert.equal(rows.length, 4)
  assert.equal(rows[0].name, 'KB-3', '置顶在最前')
  assert.equal(rows[0].label, '进行中的任务')
  assert.match(rows[0].description, /任务 · 进行中 · #KB-3/)
  assert.equal(rows[0].value, '[看板 #KB-3] 进行中的任务')
  // 其余按 updatedAt 降序
  assert.deepEqual(rows.slice(1).map((r) => r.name), ['KB-1', 'KB-4', 'KB-2'])
})

test('@kb 关键词过滤 title / body / tags / path', async () => {
  const deps = makeDeps()
  assert.deepEqual((await listBoardCandidates(deps, 's1', 'kb#测试')).map((r) => r.name), ['KB-1', 'KB-4'], 'path 命中子条目')
  assert.deepEqual((await listBoardCandidates(deps, 's1', 'kb#plan')).map((r) => r.name), ['KB-2'], 'tags 命中')
  assert.deepEqual((await listBoardCandidates(deps, 's1', 'kb#正文')).map((r) => r.name), ['KB-1', 'KB-4', 'KB-2'], 'body 命中，updatedAt 降序')
  assert.deepEqual((await listBoardCandidates(deps, 's1', 'kb#不存在')).map((r) => r.name), [])
})

test('@kb:状态 过滤任务状态（中英文别名）', async () => {
  const deps = makeDeps()
  assert.deepEqual((await listBoardCandidates(deps, 's1', 'kb:done')).map((r) => r.name), ['KB-4'])
  assert.deepEqual((await listBoardCandidates(deps, 's1', 'kb:doing')).map((r) => r.name), ['KB-3'])
  assert.deepEqual((await listBoardCandidates(deps, 's1', 'kb:待办')).map((r) => r.name), ['KB-2'])
})

test('@kb 状态 + 关键词 + 板过滤可组合', async () => {
  const deps = makeDeps()
  assert.deepEqual((await listBoardCandidates(deps, 's1', 'kb:task')).map((r) => r.name), [], '未知状态按关键词匹配，不误过滤')
  assert.deepEqual((await listBoardCandidates(deps, 's1', 'kb:todo 测试')).map((r) => r.name), [])
  assert.deepEqual((await listBoardCandidates(deps, 's1', 'kb:todo 正文')).map((r) => r.name), ['KB-2'])
  assert.deepEqual((await listBoardCandidates(deps, 's1', 'kb@主看板')).map((r) => r.name), ['KB-3', 'KB-1', 'KB-4', 'KB-2'])
  assert.deepEqual((await listBoardCandidates(deps, 's1', 'kb@不存在')).map((r) => r.name), [])
})

test('@kb: 列出看板（排除已归档），返回整板引用文本', async () => {
  const deps = makeDeps()
  const rows = await listBoardCandidates(deps, 's1', 'kb:')
  assert.equal(rows.length, 2)
  assert.deepEqual(rows.map((r) => r.name).sort(), ['B-1', 'B-2'])
  const main = rows.find((r) => r.name === 'B-1')
  assert.equal(main.value, '[看板 @B-1] 主看板 · DSH')
  assert.equal(main.label, '📋 主看板 · DSH')
  // 带板名过滤
  assert.deepEqual((await listBoardCandidates(deps, 's1', 'kb:@共享')).map((r) => r.name), ['B-2'])
})

test('非看板语法 / 禁用 / 无工作区 → 空候选（不打扰普通 @ 补全）', async () => {
  const deps = makeDeps()
  assert.deepEqual(await listBoardCandidates(deps, 's1', ''), [])
  assert.deepEqual(await listBoardCandidates(deps, 's1', 'docs'), [])
  assert.deepEqual(await listBoardCandidates({ ...deps, workspaceHintFor: () => null }, 's1', 'kb'), [])
  const dis = makeDeps({ api: async (action) => (action === 'disabledState' ? { ok: true, value: { disabled: true } } : { ok: true, value: {} }) })
  assert.deepEqual(await listBoardCandidates(dis, 's1', 'kb'), [])
  // 状态不可知时不给候选（避免误导），也不报错
  assert.deepEqual(await listBoardCandidates(makeDeps({ api: async () => ({ ok: false }) }), 's1', 'kb'), [])
})

test('排序：置顶优先 → 标题匹配度 → 更新时间', async () => {
  const deps = makeDeps({
    api: async (action) => {
      if (action === 'disabledState') return { ok: true, value: { disabled: false } }
      return {
        ok: true,
        value: { items: [
          { id: 'KB-a', title: '其他', body: '待办', tags: [], kind: 'info', status: null, pinnedAt: null, updatedAt: 50, path: [] },
          { id: 'KB-b', title: '处理待办', body: '', tags: [], kind: 'info', status: null, pinnedAt: null, updatedAt: 40, path: [] },
          { id: 'KB-c', title: '待办清单', body: '', tags: [], kind: 'info', status: null, pinnedAt: null, updatedAt: 10, path: [] },
          { id: 'KB-d', title: '置顶待办', body: '', tags: [], kind: 'info', status: null, pinnedAt: 9, updatedAt: 1, path: [] },
          { id: 'KB-e', title: '标签', body: '', tags: ['待办'], kind: 'info', status: null, pinnedAt: null, updatedAt: 30, path: [] },
        ] },
      }
    },
  })
  const rows = await listBoardCandidates(deps, 's1', 'kb#待办')
  assert.deepEqual(rows.map((r) => r.name), ['KB-d', 'KB-c', 'KB-b', 'KB-e', 'KB-a'])
})

test('候选最多 30 条', async () => {
  const many = Array.from({ length: 45 }, (_, i) => ({ id: `KB-${i}`, title: `t${i}`, body: '', tags: [], kind: 'info', status: null, pinnedAt: null, updatedAt: i, path: [] }))
  const deps = makeDeps({
    api: async (action) => {
      if (action === 'disabledState') return { ok: true, value: { disabled: false } }
      return { ok: true, value: { items: many } }
    },
  })
  assert.equal((await listBoardCandidates(deps, 's1', 'kb')).length, 30)
})

for (const [name, fn] of cases) {
  await fn()
  passed += 1
  console.log(`  ✓ ${name}`)
}
console.log(`trigger: ${passed}/${cases.length} passed`)
