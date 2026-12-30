/**
 * 看板面板样式表（v0.5 视觉改版）：由 client.ts 在启动时注入 <style data-wugu-board-css>。
 *
 * 设计目标（取代 v0.5 初版满屏内联样式的拥挤排版）：
 *  - 克制的层次：卡片式行、悬停才出现的次要操作、圆角柔和底色（全部用 DSH 主题变量，深浅主题自动适配）；
 *  - 层级靠左侧缩进与细引导线表达；每个条目显示「N 子条目」小徽标 + 任务进度点（琥珀/绿）；
 *  - 未定义任何全局标签选择器；全部规则以 .wugu-* 前缀限定，不会影响宿主 UI。
 */
export const BOARD_CSS = `
.wugu-panel {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  line-height: 1.5;
  --wugu-border: var(--dsw-alias-border-l3, var(--dsw-alias-border-l2, #0003));
  --wugu-soft: var(--dsw-alias-interactive-bg-hover, #8881);
  --wugu-active: var(--dsw-alias-interactive-bg-active, var(--dsw-alias-interactive-bg-hover, #8881));
  --wugu-accent: var(--dsw-alias-state-business-primary, #3b82f6);
  --wugu-danger: var(--dsw-alias-state-error-primary, #ef4444);
  --wugu-panel-bg: var(--dsw-alias-bg-module-platform, transparent);
}
.wugu-panel * { box-sizing: border-box; }
.wugu-panel button { font-family: inherit; }
.wugu-panel select { font-family: inherit; }

/* ── 顶栏 ── */
.wugu-topbar { display: flex; align-items: center; gap: 6px; padding: 12px 12px 4px; flex-shrink: 0; }
.wugu-select {
  flex: 1; min-width: 0; height: 32px; padding: 0 10px; border-radius: 8px;
  border: 1px solid var(--wugu-border); background: var(--wugu-panel-bg); color: inherit; font-size: 13px;
  outline: none; cursor: pointer;
}
.wugu-select:focus-visible { border-color: var(--wugu-accent); }

/* ── 按钮体系 ── */
.wugu-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 4px;
  height: 30px; padding: 0 12px; border-radius: 8px; border: 1px solid var(--wugu-border);
  background: transparent; color: inherit; cursor: pointer; font-size: 12.5px; white-space: nowrap;
  transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease, opacity 120ms ease;
}
.wugu-btn:hover:not(:disabled) { background: var(--wugu-soft); }
.wugu-btn:active:not(:disabled) { background: var(--wugu-active); }
.wugu-btn:disabled { opacity: .45; cursor: not-allowed; }
.wugu-btn-primary { background: var(--wugu-accent); border-color: var(--wugu-accent); color: #fff; font-weight: 500; }
.wugu-btn-primary:hover:not(:disabled) { background: var(--wugu-accent); opacity: .88; }
.wugu-btn-danger { color: var(--wugu-danger); border-color: color-mix(in srgb, var(--wugu-danger) 45%, transparent); }
.wugu-btn-danger:hover:not(:disabled) { background: color-mix(in srgb, var(--wugu-danger) 10%, transparent); }
.wugu-btn-sm { height: 26px; padding: 0 10px; font-size: 12px; border-radius: 7px; }

/* ── 禁用开关（短文字；禁用态红底白字） ── */
.wugu-disable-bar { display: flex; align-items: center; gap: 5px; flex-shrink: 0; padding: 0 12px 6px; flex-wrap: wrap; }
.wugu-chip {
  display: inline-flex; align-items: center; gap: 3px; height: 24px; padding: 0 9px; border-radius: 999px;
  font-size: 11.5px; cursor: pointer; white-space: nowrap; font-weight: 400;
  border: 1px solid var(--wugu-border); color: var(--dsw-alias-label-secondary); background: transparent;
  transition: background-color 120ms ease, color 120ms ease, border-color 120ms ease;
}
.wugu-chip:hover { background: var(--wugu-soft); }
.wugu-chip[aria-pressed="true"] { font-weight: 600; border-color: transparent; color: #fff; background: var(--wugu-danger); }
.wugu-disabled-badge {
  display: flex; align-items: center; flex-wrap: wrap; gap: 6px; flex-shrink: 0; margin: 0 12px 6px; padding: 5px 10px;
  border-radius: 10px; border: 1px solid color-mix(in srgb, var(--wugu-danger) 45%, transparent);
  color: var(--wugu-danger); font-size: 12px; line-height: 1.4;
  background: color-mix(in srgb, var(--wugu-danger) 8%, transparent);
}

/* ── 置顶区 ── */
.wugu-pinned {
  flex-shrink: 0; margin: 0 12px 2px; padding: 9px 10px; border-radius: 12px;
  border: 1px solid var(--wugu-border); background: var(--wugu-soft); max-height: 30vh; overflow-y: auto;
}
.wugu-section-title {
  display: flex; align-items: center; gap: 6px; margin: 14px 0 8px;
  font-size: 12px; font-weight: 600; color: var(--dsw-alias-label-secondary); letter-spacing: .02em;
}
.wugu-section-title:first-child { margin-top: 2px; }
.wugu-pin-count {
  font-size: 11px; font-weight: 600; min-width: 18px; height: 18px; padding: 0 6px; border-radius: 999px;
  display: inline-flex; align-items: center; justify-content: center;
  background: var(--wugu-active); color: var(--dsw-alias-label-secondary);
}
.wugu-pin-card {
  display: flex; align-items: center; gap: 6px; padding: 4px 2px; border-radius: 8px;
}
.wugu-pin-card + .wugu-pin-card { margin-top: 1px; }
.wugu-pin-card:hover { background: var(--wugu-soft); }
.wugu-pin-title {
  flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  text-align: left; background: transparent; border: none; color: inherit; cursor: pointer; font-size: 13px; font-weight: 500;
}
.wugu-pin-card .wugu-btn { opacity: .7; }
.wugu-pin-card:hover .wugu-btn { opacity: 1; }

/* ── 工具行（搜索 / 筛选 / 新建） ── */
.wugu-toolbar { display: flex; flex-direction: column; gap: 8px; padding: 10px 12px 6px; flex-shrink: 0; }
.wugu-toolbar-row { display: flex; gap: 6px; align-items: center; }
.wugu-search-group { display: flex; flex-direction: column; gap: 6px; }
.wugu-toolbar-row .wugu-select { flex: none; width: 104px; }
.wugu-toggle {
  display: inline-flex; align-items: center; gap: 5px; font-size: 12px; color: var(--dsw-alias-label-secondary);
  cursor: pointer; white-space: nowrap; user-select: none;
}
.wugu-toggle input { accent-color: var(--wugu-accent); margin: 0; }

/* ── 内联表单区 ── */
.wugu-forms { flex-shrink: 0; max-height: 56vh; overflow-y: auto; padding: 0 12px; }
.wugu-panel-card {
  border: 1px solid var(--wugu-border); border-radius: 12px; padding: 12px; margin: 8px 0;
  display: flex; flex-direction: column; gap: 8px; background: var(--wugu-panel-bg);
}

/* ── 滚动列表 ── */
.wugu-scroll { flex: 1; min-height: 0; overflow-y: auto; padding: 2px 12px 24px; }
.wugu-empty { color: var(--dsw-alias-label-tertiary); text-align: center; padding: 28px 8px; font-size: 12.5px; }
.wugu-error { color: var(--wugu-danger); font-size: 12px; margin: 4px 0; }
.wugu-ok { color: var(--wugu-accent); font-size: 12px; margin: 4px 0; }

/* ── 树节点卡片 ── */
.wugu-children { margin-left: 18px; padding-left: 10px; border-left: 1px solid var(--wugu-border); }
.wugu-node { margin-bottom: 6px; }
.wugu-node-card {
  border: 1px solid var(--wugu-border); border-radius: 12px; padding: 8px 10px 6px;
  background: var(--wugu-panel-bg); transition: border-color 120ms ease, background-color 120ms ease;
}
.wugu-node-card:hover { border-color: color-mix(in srgb, var(--wugu-accent) 38%, var(--wugu-border)); background: color-mix(in srgb, var(--wugu-accent) 6%, var(--wugu-panel-bg)); }
.wugu-node-row { display: flex; align-items: flex-start; gap: 7px; }
.wugu-indent {
  flex-shrink: 0; width: 20px; height: 20px; margin-top: 1px; border-radius: 6px; border: none;
  display: inline-flex; align-items: center; justify-content: center; padding: 0;
  background: transparent; color: var(--dsw-alias-label-tertiary); cursor: pointer;
  font-size: 11px; user-select: none;
}
.wugu-indent:hover:not(:disabled) { background: var(--wugu-active); color: var(--dsw-alias-label-primary); }
.wugu-indent:disabled { cursor: default; opacity: .4; }
.wugu-progress-dot {
  flex-shrink: 0; width: 8px; height: 8px; border-radius: 999px; margin-top: 6px;
  box-shadow: 0 0 0 3px color-mix(in srgb, currentColor 16%, transparent);
}
.wugu-node-body { flex: 1; min-width: 0; }
.wugu-node-line { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.wugu-node-title {
  flex: 1; min-width: 80px; font-size: 13.5px; font-weight: 600; color: inherit; word-break: break-word; line-height: 1.45;
}
.wugu-node-title-archived { opacity: .6; }
.wugu-kind-badge {
  flex-shrink: 0; font-size: 10.5px; line-height: 1; padding: 3px 6px; border-radius: 5px; font-weight: 600; white-space: nowrap;
  border: 1px solid transparent;
}
.wugu-kind-info { color: #0f766e; background: #0f766e1a; border-color: #0f766e33; }
.wugu-kind-task { color: #1d4ed8; background: #1d4ed81a; border-color: #1d4ed833; }
.wugu-pin-mark { font-size: 11px; flex-shrink: 0; }
.wugu-child-count {
  flex-shrink: 0; font-size: 11px; line-height: 1; padding: 4px 7px; border-radius: 999px; white-space: nowrap; font-weight: 500;
  background: var(--wugu-active); color: var(--dsw-alias-label-secondary); border: 1px solid transparent;
}
.wugu-child-count[data-empty="true"] { opacity: .45; font-weight: 400; background: transparent; }
.wugu-child-count[data-has-children="true"] { color: var(--dsw-alias-label-primary); background: color-mix(in srgb, var(--wugu-accent) 12%, transparent); border-color: color-mix(in srgb, var(--wugu-accent) 30%, transparent); }
.wugu-status-select {
  height: 22px; padding: 0 4px 0 6px; border-radius: 999px; border: 1px solid transparent;
  font-size: 11px; font-weight: 600; cursor: pointer; outline: none;
  appearance: auto;
}
.wugu-status-todo { color: #6b7280; background: #6b72801a; }
.wugu-status-doing { color: #1d4ed8; background: #1d4ed81a; }
.wugu-status-done { color: #15803d; background: #15803d1a; }
.wugu-summary {
  font-size: 12px; color: var(--dsw-alias-label-secondary); margin-top: 3px; word-break: break-word; line-height: 1.5;
}
.wugu-tags { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 5px; }
.wugu-tag {
  font-size: 10.5px; line-height: 1; padding: 3px 6px; border-radius: 999px;
  color: var(--dsw-alias-label-secondary); background: var(--wugu-soft); white-space: nowrap;
}
.wugu-meta { font-size: 11px; color: var(--dsw-alias-label-tertiary); margin-top: 4px; word-break: break-all; }

/* 节点操作行：平时克制（弱化文字按钮）；悬停/聚焦整卡时高亮，不抢标题视觉 */
.wugu-actions { display: flex; flex-wrap: wrap; gap: 2px; margin: 5px 0 0 -5px; align-items: center; }
.wugu-action {
  height: 22px; padding: 0 7px; border-radius: 6px; border: none; background: transparent;
  color: var(--dsw-alias-label-tertiary); font-size: 11.5px; cursor: pointer; white-space: nowrap;
  display: inline-flex; align-items: center; gap: 3px; opacity: .82;
  transition: opacity 120ms ease, background-color 120ms ease, color 120ms ease;
}
.wugu-action:hover:not(:disabled) { background: var(--wugu-active); color: var(--dsw-alias-label-primary); opacity: 1; }
.wugu-node-card:hover .wugu-action, .wugu-node-card:focus-within .wugu-action { opacity: .95; }
.wugu-action-danger { color: var(--dsw-alias-label-tertiary); }
.wugu-action-danger:hover:not(:disabled) { background: color-mix(in srgb, var(--wugu-danger) 12%, transparent); color: var(--wugu-danger); }
.wugu-load-more { margin-top: 2px; }

/* ── 状态小胶囊（历史/表格） ── */
.wugu-chip-badge {
  display: inline-flex; align-items: center; font-size: 10.5px; line-height: 1; padding: 3px 6px;
  border-radius: 5px; white-space: nowrap; background: var(--wugu-soft); color: var(--dsw-alias-label-secondary);
}

/* ── 历史面板 ── */
.wugu-history-row { padding: 6px 0; font-size: 12px; border-bottom: 1px dashed var(--wugu-border); }
.wugu-history-row:last-child { border-bottom: none; }
.wugu-history-values { font-size: 11.5px; color: var(--dsw-alias-label-tertiary); margin-top: 2px; word-break: break-word; }

/* ── 表单 ── */
.wugu-field-label { font-size: 12px; color: var(--dsw-alias-label-secondary); }
.wugu-input, .wugu-textarea {
  width: 100%; min-height: 32px; padding: 0 9px; border-radius: 8px;
  border: 1px solid var(--wugu-border); background: transparent; color: inherit; font-size: 13px;
  outline: none; transition: border-color 120ms ease;
}
.wugu-input:focus-visible, .wugu-textarea:focus-visible { border-color: var(--wugu-accent); }
.wugu-textarea { padding: 7px 9px; min-height: 120px; font-family: inherit; resize: vertical; line-height: 1.5; }
.wugu-form-title { font-weight: 600; font-size: 13.5px; }
.wugu-form-foot { display: flex; justify-content: flex-start; gap: 6px; }

/* ── 管理视图 ── */
.wugu-migration-line { font-size: 12px; color: var(--dsw-alias-label-tertiary); padding: 2px 0; }
.wugu-manage-section { margin-bottom: 16px; }
.wugu-row { display: flex; align-items: center; gap: 6px; }

/* 滚动条（仅本面板内部） */
.wugu-scroll::-webkit-scrollbar, .wugu-pinned::-webkit-scrollbar, .wugu-forms::-webkit-scrollbar { width: 8px; }
.wugu-scroll::-webkit-scrollbar-thumb, .wugu-pinned::-webkit-scrollbar-thumb, .wugu-forms::-webkit-scrollbar-thumb {
  background: color-mix(in srgb, var(--dsw-alias-label-tertiary) 28%, transparent); border-radius: 999px;
}
`
