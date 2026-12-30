/** 会话头部“更多操作”左侧的看板按钮（slot: conversation.session.header.utilities, order -5）。 */
import * as React from 'react'

export interface HeaderActionProps {
  onClick?: () => void
}

/** 简洁的看板图标（四列小卡片）。 */
export function BoardIcon(): React.ReactElement {
  return React.createElement(
    'svg',
    { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
    React.createElement('rect', { x: 1.5, y: 2, width: 3.6, height: 12, rx: 1, stroke: 'currentColor', strokeWidth: 1.3 }),
    React.createElement('rect', { x: 6.2, y: 2, width: 3.6, height: 7, rx: 1, stroke: 'currentColor', strokeWidth: 1.3 }),
    React.createElement('rect', { x: 10.9, y: 2, width: 3.6, height: 9.5, rx: 1, stroke: 'currentColor', strokeWidth: 1.3 }),
  )
}

export function HeaderAction(props: HeaderActionProps): React.ReactElement {
  return React.createElement(
    'button',
    {
      type: 'button',
      className: 'wugu-header-action wugu-btn-icon',
      title: '看板',
      'aria-label': '打开看板',
      onClick: props.onClick,
      style: {
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 4,
        height: 28, padding: '0 8px', borderRadius: 8, border: '1px solid transparent',
        background: 'transparent', color: 'var(--dsw-alias-label-secondary)', cursor: 'pointer', fontSize: 13,
      },
    },
    React.createElement(BoardIcon),
  )
}
