/**
 * dsh-wugu-board Web Client 入口（ModuleLoader 动态模块格式）。
 *
 * 注册：
 *  - 右侧栏标签类型（sidebarRightTabs.register）与两个 slot：sidebar.right.pane.tab / title
 *  - 会话头部按钮（conversation.session.header.utilities，order 负值 → 在“更多操作”左侧）
 * 面板是 session-scoped：按当前会话的目录（cwd）解析工作区（宿主 workspace 列表 + 路径匹配）。
 */
import * as React from 'react'
import { BoardPanel } from './client/BoardPanel.js'
import { HeaderAction } from './client/HeaderAction.js'
import { BOARD_CSS } from './client/BoardCss.js'
import { TAB_ID, TAB_KIND } from './client/types.js'
import { createBoardTriggerSource } from './client/boardTrigger.js'

export const name = 'dsh-wugu-board'
export const inject = ['slots', 'sidebarRight', 'sidebarRightTabs', 'sessions', 'workspaces']

export function apply(ctx: any): void {
  // 0) 看板样式表：一次性注入 <style data-wugu-board-css>（先清旧代，热重载不堆叠；自报 data-plugin 防被宿主误清）
  try {
    for (const stale of Array.from(document.querySelectorAll('style[data-wugu-board-css]'))) stale.remove()
    const style = document.createElement('style')
    style.dataset.wuguBoardCss = 'true'
    style.dataset.plugin = 'dsh-wugu-board'
    style.textContent = BOARD_CSS
    document.head.appendChild(style)
  } catch { /* 非浏览器环境（测试/SSR）忽略 */ }

  // 1) 侧栏标签类型
  ctx.effect(() => ctx.sidebarRightTabs.register({
    id: TAB_ID,
    kind: TAB_KIND,
    priority: 'builtin',
    title: () => '看板',
  }), 'wugu-board: tab kind')

  // 2) 标签内容 + 标题（key 必须是 tab 定义的 id；session 标准 props 里含 sessionId/inputActions）
  ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab',
    key: TAB_ID,
    inject: () => ({
      api: (action: string, payload?: Record<string, unknown>) => callApi(ctx, action, payload),
      copyToClipboard: (text: string) => copyText(text),
    }),
  }, BoardPanel))
  ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab.title',
    key: TAB_ID,
    inject: () => ({}),
  }, BoardTitle))

  // 3) 会话头部按钮（“更多操作”左侧）
  ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
    name: 'conversation.session.header.utilities',
    id: 'wugu-board',
    order: -5,
    inject: (sessionId: string) => ({
      onClick: () => ctx.sidebarRight.openTab(TAB_KIND, { params: { sessionId } }),
    }),
  }, HeaderAction))

  // 4) 输入框 @ 自动补全（trigger: '@', name: 'wugu-board'）：@kb … 搜看板条目 / @kb: 列看板。
  //    inputTriggers 是根服务；若当前 profile 没装 ui-input-trigger 则静默不注册（不阻断面板）。
  const inputTriggers = (ctx as any).get ? (ctx as any).get('inputTriggers') : undefined
  if (inputTriggers && typeof inputTriggers.registerSource === 'function') {
    try {
      ctx.effect(() => inputTriggers.registerSource(createBoardTriggerSource({
        api: (action: string, payload?: Record<string, unknown>) => callApi(ctx, action, payload),
        workspaceHintFor: (sessionId: string) => resolveWorkspaceHint(ctx, sessionId),
        kindsLabel: { info: '信息', task: '任务' },
        statusLabel: (status: string | null) => (status === 'doing' ? '进行中' : status === 'done' ? '已完成' : status === 'todo' ? '待办' : ''),
      })), 'wugu-board: @ trigger source')
    } catch { /* 注册失败不影响面板与其余功能 */ }
  }
}

/** 解析会话工作区提示（与 BoardPanel 的 useSession 口径一致）：workingDirectory 投影 → cwd → session:<id>。 */
function resolveWorkspaceHint(ctx: any, sessionId: string): string | null {
  if (!sessionId) return null
  try {
    const sessions = ctx.get ? ctx.get('sessions') : undefined
    const binding = sessions?.binding?.(sessionId)
    if (binding) {
      const live = binding.session?.projections?.faceOf?.('workingDirectory')?.getSnapshot?.()
      if (typeof live === 'string' && live.length > 0) return `path:${live}`
    }
    const snap = sessions?.list?.getSnapshot?.()
    const dir = snap?.projectionsBySession?.[sessionId]?.values?.workingDirectory
      ?? snap?.byId?.[sessionId]?.cwd
    if (typeof dir === 'string' && dir.length > 0) return `path:${dir}`
  } catch { /* 退化到 session hint */ }
  return `session:${sessionId}`
}

function BoardTitle(props: any): React.ReactElement {
  const _ = props
  return React.createElement('span', { className: 'wugu-tab-title' }, '看板')
}

/** UI ↔ Host API 调用（POST /api/wugu.board） */
async function callApi(_ctx: any, action: string, payload?: Record<string, unknown>): Promise<any> {
  const res = await fetch('api/wugu.board', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action, payload: payload ?? {} }),
  })
  let data: any
  try { data = await res.json() } catch { return { ok: false, error: { code: 'internal', message: `HTTP ${res.status}` } } }
  return data
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch { /* fallthrough */ }
  try {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand('copy')
    document.body.removeChild(ta)
    return ok
  } catch {
    return false
  }
}

export default { name, inject, apply }
