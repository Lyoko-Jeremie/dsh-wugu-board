import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseRouter, WuguBoardService } from '../lib/index.js'
import { registerWuguTools } from '../lib/index.js'
const root = mkdtempSync(join(tmpdir(), 'wugu-board-toolreg-'))
const wsA = { workspaceId: 'ws-a', path: join(root, 'proj-a'), title: '项目A' }
const config = { globalDbPath: join(root, 'global.sqlite'), projectDirName: '.dsh-wugu-board',
  lazyInject: { enabled: true, topK: 2, maxChars: 200, pinnedBoost: 1.5, includeTerminal: false, maxEntries: -1 },
  pinnedNotices: { enabled: true, includeTitle: false, maxItemsListed: 5, replayAfterCompaction: false },
  quote: { maxCharsPerItem: 4000, maxBytes: 8192 }, refresh: { pollSeconds: 10 }, boards: { maxPinned: 0 } }
const router = new DatabaseRouter(config.globalDbPath, join(root, 'projects'))
const svc = new WuguBoardService(router, config, { listWorkspaces: () => [wsA] })
const tools = new Map()
registerWuguTools(svc, (t) => { tools.set(t.name, t); return () => {} }, (sid, cwd) => svc.resolveWorkspaceId({ sessionId: sid, cwd }))
const exec = { agent: { session: { header: { id: 's-tool', cwd: wsA.path, origin: 'user' } } } }
const run = async (name, a) => { const t = tools.get(name); assert.ok(t, name); return t.execute(a, exec) }
let failed = 0
const check = async (name, fn) => { try { await fn(); console.log('✓', name) } catch (e) { failed++; console.log('✗', name, e.message) } }
await check('注册 10 个工具', () => { assert.deepEqual([...tools.keys()].sort(), ['wugu_add','wugu_archive','wugu_boards','wugu_children','wugu_history','wugu_move','wugu_pin','wugu_read','wugu_status','wugu_update']) })
let id
await check('wugu_boards 列出主看板', async () => { const out = await run('wugu_boards', {}); assert.ok(out.includes('主看板')) })
await check('wugu_add 新增', async () => { const out = await run('wugu_add', { category: 'work', title: '工具新增', body: '正文工具', tags: ['tool'] }); assert.ok(out.includes('已新增')); id = /#(KB-[0-9a-z]{6})/.exec(out)[1] })
await check('wugu_read 单条', async () => { const out = await run('wugu_read', { id }); assert.ok(out.includes('工具新增') && out.includes('正文工具')) })
await check('wugu_read 列表', async () => { const out = await run('wugu_read', {}); assert.ok(out.includes(id)) })
await check('wugu_update 更新（带 version）', async () => { const out = await run('wugu_update', { id, title: '工具更新', version: 1 }); assert.ok(out.includes('工具更新')); assert.ok(out.includes('version: 2')) })
await check('wugu_update conflict 返回最新内容', async () => { const out = await run('wugu_update', { id, title: '旧版本', version: 1 }); assert.ok(out.includes('conflict') && out.includes('最新内容') && out.includes('version=2')) })
await check('wugu_archive 归档/恢复', async () => { const a = await run('wugu_archive', { id }); assert.ok(a.includes('已归档')); const r = await run('wugu_archive', { id, restore: true }); assert.ok(r.includes('已恢复')) })
await check('工具不能创建共享板（无管理工具）', () => { assert.equal(tools.get('wugu_connectWorkspaces'), undefined); assert.equal(tools.get('wugu_createSharedBoard'), undefined) })
try { router.close() } catch {}
try { rmSync(root, { recursive: true, force: true }) } catch {}
console.log(failed ? `\n${failed} failed` : '\nall passed'); process.exit(failed ? 1 : 0)
