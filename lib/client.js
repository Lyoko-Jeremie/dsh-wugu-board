window.__ModuleLoader__.load({
  id: "dsh-wugu-board",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name2 in all)
    __defProp(target, name2, { get: all[name2], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/client.ts
var client_exports = {};
__export(client_exports, {
  apply: () => apply,
  default: () => client_default,
  inject: () => inject,
  name: () => name
});
module.exports = __toCommonJS(client_exports);
var React3 = __toESM(require("react"), 1);

// src/client/BoardPanel.tsx
var React = __toESM(require("react"), 1);

// src/i18n.ts
var zh = {
  title: "\u770B\u677F",
  subtitle: "\u4F1A\u8BDD\u95F4\u5171\u4EAB\u4FE1\u606F",
  manage: "\u7BA1\u7406",
  back: "\u8FD4\u56DE\u770B\u677F",
  board: "\u770B\u677F",
  primary: "\u4E3B\u770B\u677F",
  shared: "\u5171\u4EAB\u677F",
  pinned: "\u7F6E\u9876",
  noPinned: "\u6682\u65E0\u7F6E\u9876\u6761\u76EE",
  newItem: "\uFF0B \u65B0\u5EFA\u6761\u76EE",
  search: "\u641C\u7D22\u6807\u9898/\u6B63\u6587/\u6807\u7B7E\u2026",
  filterAll: "\u5168\u90E8\u7C7B\u522B",
  work: "\u5DE5\u4F5C",
  issue: "\u95EE\u9898",
  decision: "\u51B3\u8BAE",
  empty: "\u6682\u65E0\u6761\u76EE",
  emptyHint: "\u70B9\u51FB\u201C\u65B0\u5EFA\u6761\u76EE\u201D\u8BB0\u5F55\u4E00\u6761\u5171\u4EAB\u4FE1\u606F\uFF0C\u6216\u5207\u6362\u5230\u5176\u5B83\u770B\u677F\u3002",
  quote: "\u5F15\u7528",
  quoted: "\u5DF2\u63D2\u5165\u8F93\u5165\u6846\u8349\u7A3F",
  quoteCopied: "\u5DF2\u590D\u5236\u5F15\u7528\u6587\u672C\uFF0C\u8BF7\u7C98\u8D34\u5230\u8F93\u5165\u6846",
  edit: "\u7F16\u8F91",
  archive: "\u5F52\u6863",
  restore: "\u6062\u590D",
  archived: "\u5DF2\u5F52\u6863",
  terminal: "\u5DF2\u5B8C\u6210/\u5DF2\u89E3\u51B3/\u5DF2\u4F5C\u5E9F",
  todo: "\u5F85\u529E",
  doing: "\u8FDB\u884C\u4E2D",
  done: "\u5DF2\u5B8C\u6210",
  open: "\u672A\u89E3\u51B3",
  resolved: "\u5DF2\u89E3\u51B3",
  decided: "\u5DF2\u51B3\u5B9A",
  superseded: "\u5DF2\u4F5C\u5E9F",
  save: "\u4FDD\u5B58",
  cancel: "\u53D6\u6D88",
  delete: "\u5220\u9664",
  close: "\u5173\u95ED",
  titleLabel: "\u6807\u9898",
  bodyLabel: "\u6B63\u6587\uFF08Markdown\uFF09",
  tagsLabel: "\u6807\u7B7E\uFF08\u9017\u53F7\u5206\u9694\uFF09",
  pinnedLabel: "\u7F6E\u9876\uFF08\u5728\u53F3\u4FA7\u680F\u9876\u90E8\u63D0\u793A\u5E76\u4FBF\u4E8E\u5F15\u7528\uFF09",
  categoryLabel: "\u7C7B\u522B",
  statusLabel: "\u72B6\u6001",
  required: "\u6807\u9898\u4E0D\u80FD\u4E3A\u7A7A",
  loading: "\u52A0\u8F7D\u4E2D\u2026",
  error: "\u64CD\u4F5C\u5931\u8D25",
  saved: "\u5DF2\u4FDD\u5B58",
  conflict: "\u8BE5\u6761\u76EE\u5DF2\u88AB\u5176\u4ED6\u4F1A\u8BDD/\u754C\u9762\u66F4\u65B0\uFF0C\u5DF2\u4E3A\u4F60\u5237\u65B0\u4E3A\u6700\u65B0\u5185\u5BB9\uFF0C\u8BF7\u786E\u8BA4\u540E\u518D\u4FDD\u5B58\u3002",
  // 管理页
  manageTitle: "\u770B\u677F\u7BA1\u7406",
  sharedBoards: "\u5171\u4EAB\u677F",
  newSharedPlaceholder: "\u65B0\u5171\u4EAB\u677F\u540D\u79F0",
  createShared: "\u65B0\u5EFA\u5171\u4EAB\u677F",
  rename: "\u91CD\u547D\u540D",
  noShared: "\u8FD8\u6CA1\u6709\u5171\u4EAB\u677F\u3002\u65B0\u5EFA\u540E\u4E0D\u4F1A\u81EA\u52A8\u6307\u5B9A\u7ED9\u4EFB\u4F55\u5DE5\u4F5C\u533A\u3002",
  assignWorkspaces: "\u53EF\u4F7F\u7528\u6B64\u5171\u4EAB\u677F\u7684\u5DE5\u4F5C\u533A",
  unassigned: "\u672A\u6307\u5B9A\u7ED9\u4EFB\u4F55\u5DE5\u4F5C\u533A\uFF08\u4E0D\u53EF\u89C1\uFF09",
  workspaces: "\u5DE5\u4F5C\u533A\u770B\u677F",
  primaryBoard: "\u4E3B\u770B\u677F",
  connected: "\u5DF2\u8FDE\u63A5\u5171\u677F",
  notConnected: "\u72EC\u7ACB",
  members: "\u6210\u5458",
  connect: "\u8FDE\u63A5\u6240\u9009\u5DE5\u4F5C\u533A",
  connectHint: "\u9009\u62E9\u4E24\u4E2A\u53CA\u4EE5\u4E0A\u5DE5\u4F5C\u533A\uFF0C\u628A\u5B83\u4EEC\u7684\u4E3B\u770B\u677F\u5408\u5E76\u4E3A\u540C\u4E00\u5757\u5171\u4EAB\u770B\u677F\uFF08\u6570\u636E\u5171\u4EAB\uFF0C\u5F53\u505A\u4E00\u4E2A\u770B\u677F\u4F7F\u7528\uFF09\u3002",
  disconnect: "\u65AD\u5F00\u8FDE\u63A5",
  disconnectConfirm: "\u65AD\u5F00\u540E\uFF0C\u5C06\u628A\u6765\u6E90\u4E3A\u672C\u5DE5\u4F5C\u533A\u7684\u6761\u76EE\u8FC1\u56DE\u65B0\u4E3B\u770B\u677F\uFF0C\u5176\u4F59\u6761\u76EE\u7559\u5728\u539F\u5171\u677F\u3002\u7EE7\u7EED\uFF1F",
  connectDone: "\u5DF2\u8FDE\u63A5",
  disconnectDone: "\u5DF2\u65AD\u5F00",
  selected: "\u5DF2\u9009",
  migrations: "\u8FC1\u79FB\u8BB0\u5F55",
  noMigrations: "\u65E0\u8FC1\u79FB\u8BB0\u5F55",
  failed: "\u5931\u8D25",
  sourceWorkspace: "\u6765\u6E90",
  updated: "\u66F4\u65B0",
  version: "\u7248\u672C",
  boardName: "\u770B\u677F\u540D\u79F0",
  // 暂时禁用（面板开关短文字 + 悬停 tooltip 完整文案）
  toggleWorkspaceOn: "\u5DE5\u4F5C\u533A",
  toggleWorkspaceOff: "\u6062\u590D\u5DE5\u4F5C\u533A",
  toggleSessionOn: "\u5BF9\u8BDD",
  toggleSessionOff: "\u6062\u590D\u5BF9\u8BDD",
  disableWorkspace: "\u6682\u65F6\u7981\u7528\u5F53\u524D\u5DE5\u4F5C\u533A\u7684\u770B\u677F",
  enableWorkspace: "\u6062\u590D\u5F53\u524D\u5DE5\u4F5C\u533A\u7684\u770B\u677F",
  disableSession: "\u6682\u65F6\u7981\u7528\u5F53\u524D\u5BF9\u8BDD\u7684\u770B\u677F",
  enableSession: "\u6062\u590D\u5F53\u524D\u5BF9\u8BDD\u7684\u770B\u677F",
  disabledWorkspaceBadge: "\u5DE5\u4F5C\u533A\u770B\u677F\u5DF2\u7981\u7528",
  disabledSessionBadge: "\u5BF9\u8BDD\u770B\u677F\u5DF2\u7981\u7528",
  disabledNote: "\u6570\u636E\u4FDD\u7559\uFF0C\u6682\u4E0D\u6CE8\u5165\u3002",
  workspaceDisabledOn: "\u5DF2\u6682\u65F6\u7981\u7528\u5F53\u524D\u5DE5\u4F5C\u533A\u7684\u770B\u677F",
  workspaceEnabledOn: "\u5DF2\u6062\u590D\u5F53\u524D\u5DE5\u4F5C\u533A\u7684\u770B\u677F",
  sessionDisabledOn: "\u5DF2\u6682\u65F6\u7981\u7528\u5F53\u524D\u5BF9\u8BDD\u7684\u770B\u677F",
  sessionEnabledOn: "\u5DF2\u6062\u590D\u5F53\u524D\u5BF9\u8BDD\u7684\u770B\u677F",
  workspaceDisabledState: "\u5DF2\u7981\u7528\uFF08\u5DE5\u4F5C\u533A\uFF09",
  sessionDisabledState: "\u5DF2\u7981\u7528\uFF08\u5BF9\u8BDD\uFF09",
  notDisabledState: "\u672A\u7981\u7528",
  // v0.5 主题-多级子条目
  theme: "\u4E3B\u9898",
  subtask: "\u5B50\u6761\u76EE",
  kindLabel: "\u7C7B\u578B",
  kindInfo: "\u4FE1\u606F",
  kindTask: "\u4EFB\u52A1",
  newTheme: "\uFF0B \u65B0\u5EFA\u4E3B\u9898",
  newChild: "\uFF0B \u5B50\u6761\u76EE",
  newChildOf: "\u65B0\u5EFA\u5B50\u6761\u76EE\uFF08\u6302\u5728\uFF09",
  addChild: "\u5B50\u6761\u76EE",
  move: "\u79FB\u52A8",
  moveTo: "\u79FB\u5230\u2026",
  moveTop: "\u79FB\u5230\u8BE5\u4E3B\u9898\u6839",
  moveHere: "\u79FB\u5230\u8FD9\u91CC",
  movePick: "\u9009\u62E9\u76EE\u6807\u7236\u8282\u70B9\uFF08\u540C\u677F\uFF09",
  root: "\u6839",
  topLevel: "\uFF08\u9876\u5C42\uFF09",
  parentLabel: "\u7236\u6761\u76EE",
  noParent: "\uFF08\u65E0\uFF0C\u4F5C\u4E3A\u4E3B\u9898\uFF09",
  path: "\u8DEF\u5F84",
  progress: "\u8FDB\u5EA6",
  children: "\u5B50\u6761\u76EE",
  noChildren: "\u6682\u65E0\u5B50\u6761\u76EE",
  moreChildren: "\u52A0\u8F7D\u66F4\u591A\u5B50\u6761\u76EE",
  history: "\u5386\u53F2",
  historyTitle: "\u53D8\u66F4\u5386\u53F2",
  historyEmpty: "\u6682\u65E0\u5386\u53F2\u8BB0\u5F55",
  historyMore: "\u52A0\u8F7D\u66F4\u591A",
  opCreate: "\u521B\u5EFA",
  opUpdate: "\u66F4\u65B0",
  opStatus: "\u72B6\u6001",
  opPin: "\u7F6E\u9876",
  opMove: "\u79FB\u52A8",
  opArchive: "\u5F52\u6863",
  opRestore: "\u6062\u590D",
  opDelete: "\u5220\u9664",
  byLabel: "\u64CD\u4F5C\u8005",
  showDone: "\u663E\u793A\u5DF2\u5B8C\u6210",
  filterKind: "\u6309\u7C7B\u578B",
  info: "\u4FE1\u606F\u6761\u76EE",
  task: "\u4EFB\u52A1",
  deleteConfirm: "\u5C06\u6C38\u4E45\u5220\u9664\uFF0C\u4E0D\u53EF\u6062\u590D\u3002\u786E\u8BA4\u5220\u9664\uFF1F",
  deleting: "\u5220\u9664\u4E2D\u2026",
  collapse: "\u6536\u8D77",
  expand: "\u5C55\u5F00",
  pinItem: "\u7F6E\u9876",
  unpinItem: "\u53D6\u6D88\u7F6E\u9876",
  childrenProgress: "\u5B50\u4EFB\u52A1\u8FDB\u5EA6",
  allDone: "\u5168\u90E8\u5B8C\u6210",
  fieldVersion: "\u5B57\u6BB5\u7248\u672C",
  appendBody: "\u8FFD\u52A0\u5185\u5BB9\uFF08\u4E0D\u8986\u76D6\u4ED6\u4EBA\u4FEE\u6539\uFF09",
  bodyPlaceholder: "Markdown \u6B63\u6587\uFF1A\u8FDB\u5C55\u3001\u590D\u73B0\u6B65\u9AA4\u3001\u51B3\u8BAE\u7406\u7531\u2026",
  appendPlaceholder: "\u8981\u8FFD\u52A0\u5230\u6B63\u6587\u672B\u5C3E\u7684\u5185\u5BB9\u2026",
  parentIdLabel: "\u7236\u6761\u76EE ID\uFF08\u7559\u7A7A\u4E3A\u6839\uFF09",
  titlePlaceholder: "\u4E00\u53E5\u8BDD\u6807\u9898\uFF08\u2264200 \u5B57\uFF09",
  tagsPlaceholder: "\u9017\u53F7\u5206\u9694\uFF0C\u5982\uFF1A\u90E8\u7F72, \u6545\u969C",
  kindInfoHint: "\u4FE1\u606F\u6761\u76EE\u6CA1\u6709\u4EFB\u52A1\u72B6\u6001",
  historyFilterAll: "\u5168\u90E8",
  historyFilterField: "\u5B57\u6BB5",
  deleteShow: "\u786E\u8BA4\u5220\u9664",
  nodes: "\u4E2A\u8282\u70B9"
};

// src/client/BoardPanel.tsx
var { useState, useEffect, useRef, useMemo, useCallback } = React;
var h = React.createElement;
var STATUS_LABEL = { todo: "\u5F85\u529E", doing: "\u8FDB\u884C\u4E2D", done: "\u5DF2\u5B8C\u6210" };
var STATUS_COLOR = { todo: "#9ca3af", doing: "#3b82f6", done: "#16a34a" };
var colors = {
  label: "var(--dsw-alias-label-primary)",
  secondary: "var(--dsw-alias-label-secondary)",
  tertiary: "var(--dsw-alias-label-tertiary)",
  border: "var(--dsw-alias-border-l3, var(--dsw-alias-border-l2, #0003))",
  bgSoft: "var(--dsw-alias-interactive-bg-hover, #8881)",
  accent: "var(--dsw-alias-state-business-primary, #3b82f6)",
  danger: "var(--dsw-alias-state-error-primary, #ef4444)",
  radius: "var(--dsw-radius-md, 8px)",
  amber: "#d97706",
  green: "#16a34a"
};
var styles = {
  root: { display: "flex", flexDirection: "column", height: "100%", minHeight: 0, color: colors.label, fontSize: 13, lineHeight: 1.5 },
  topbar: { display: "flex", alignItems: "center", gap: 6, padding: "10px 12px 6px", flexShrink: 0 },
  select: { flex: 1, minWidth: 0, height: 30, padding: "0 8px", borderRadius: 8, border: `1px solid ${colors.border}`, background: "transparent", color: colors.label, fontSize: 13 },
  btn: { display: "inline-flex", alignItems: "center", justifyContent: "center", height: 28, padding: "0 10px", borderRadius: 8, border: `1px solid ${colors.border}`, background: "transparent", color: colors.label, cursor: "pointer", fontSize: 12.5, whiteSpace: "nowrap" },
  btnPrimary: { background: colors.accent, borderColor: colors.accent, color: "#fff" },
  btnDanger: { color: colors.danger, borderColor: colors.danger },
  btnSmall: { height: 24, padding: "0 8px", fontSize: 12 },
  input: { width: "100%", boxSizing: "border-box", height: 30, padding: "0 8px", borderRadius: 8, border: `1px solid ${colors.border}`, background: "transparent", color: colors.label, fontSize: 13 },
  textarea: { width: "100%", boxSizing: "border-box", minHeight: 120, padding: "6px 8px", borderRadius: 8, border: `1px solid ${colors.border}`, background: "transparent", color: colors.label, fontSize: 13, fontFamily: "inherit", resize: "vertical" },
  scroll: { flex: 1, minHeight: 0, overflowY: "auto", padding: "0 12px 16px" },
  pinnedWrap: { flexShrink: 0, margin: "0 12px", padding: "8px 10px", borderRadius: 10, border: `1px solid ${colors.border}`, background: colors.bgSoft, maxHeight: "30vh", overflowY: "auto" },
  groupTitle: { display: "flex", alignItems: "center", gap: 6, margin: "14px 0 6px", fontSize: 12, fontWeight: 600, color: colors.secondary },
  card: { border: `1px solid ${colors.border}`, borderRadius: 10, padding: "8px 10px", marginBottom: 8, background: "transparent" },
  cardTitle: { fontWeight: 600, fontSize: 13.5, color: colors.label, wordBreak: "break-word" },
  meta: { fontSize: 11.5, color: colors.tertiary, marginTop: 2, wordBreak: "break-all" },
  tags: { display: "flex", flexWrap: "wrap", gap: 4, marginTop: 4 },
  tag: { fontSize: 11, padding: "1px 6px", borderRadius: 999, border: `1px solid ${colors.border}`, color: colors.secondary },
  row: { display: "flex", alignItems: "center", gap: 6 },
  badge: { fontSize: 11, padding: "1px 6px", borderRadius: 6, border: `1px solid ${colors.border}`, color: colors.secondary, whiteSpace: "nowrap" },
  error: { color: colors.danger, fontSize: 12, margin: "4px 0" },
  ok: { color: colors.accent, fontSize: 12, margin: "4px 0" },
  form: { border: `1px solid ${colors.border}`, borderRadius: 10, padding: 10, margin: "8px 0", display: "flex", flexDirection: "column", gap: 6 },
  fieldLabel: { fontSize: 12, color: colors.secondary },
  empty: { color: colors.tertiary, textAlign: "center", padding: "24px 8px", fontSize: 12.5 },
  section: { marginBottom: 14 },
  disableBar: { display: "flex", alignItems: "center", gap: 4, flexShrink: 0, padding: "0 12px 6px", flexWrap: "wrap" },
  disabledBadge: { display: "flex", alignItems: "center", flexWrap: "wrap", gap: 6, flexShrink: 0, margin: "0 12px 6px", padding: "4px 10px", borderRadius: 10, border: `1px solid ${colors.danger}`, color: colors.danger, fontSize: 12, lineHeight: 1.4 },
  treeWrap: { padding: "0 12px 4px" },
  nodeRow: { display: "flex", alignItems: "flex-start", gap: 6, marginBottom: 6 },
  indent: { flexShrink: 0, width: 18, display: "flex", justifyContent: "center", paddingTop: 4, color: colors.tertiary, fontSize: 11, cursor: "pointer", userSelect: "none" },
  progressDot: { flexShrink: 0, width: 9, height: 9, borderRadius: 999, marginTop: 5 },
  nodeBody: { flex: 1, minWidth: 0 },
  nodeLine: { display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" },
  body: { fontSize: 12.5, color: colors.label, whiteSpace: "pre-wrap", marginTop: 4, wordBreak: "break-word" },
  summary: { fontSize: 12, color: colors.secondary, marginTop: 4, wordBreak: "break-word" },
  actions: { display: "flex", flexWrap: "wrap", gap: 4, marginTop: 5 },
  actionBtn: { fontSize: 11.5, padding: "1px 7px", height: 22, borderRadius: 6, border: `1px solid ${colors.border}`, background: "transparent", color: colors.secondary, cursor: "pointer", whiteSpace: "nowrap" },
  statusSelect: { height: 22, padding: "0 4px", borderRadius: 6, border: `1px solid ${colors.border}`, background: "transparent", color: colors.label, fontSize: 11.5 },
  kindBadge: { fontSize: 11, padding: "1px 6px", borderRadius: 6, whiteSpace: "nowrap", fontWeight: 600 },
  formsArea: { flexShrink: 0, maxHeight: "56vh", overflowY: "auto", padding: "0 12px" },
  panelCard: { border: `1px solid ${colors.border}`, borderRadius: 10, padding: 10, marginBottom: 8, display: "flex", flexDirection: "column", gap: 6 },
  historyItem: { borderBottom: `1px dashed ${colors.border}`, padding: "4px 0", fontSize: 12 }
};
function kindOf(it) {
  return it.kind === "task" ? "task" : "info";
}
function progressDot(it) {
  const p = it.progress;
  if (!p || p.total === 0) return "none";
  return p.done >= p.total ? "green" : "amber";
}
function firstLine(body, n) {
  const line = (body.split(/\r?\n/).find((l) => l.trim()) ?? "").trim();
  return line.length > n ? `${line.slice(0, n)}\u2026` : line;
}
function BoardPanel(props) {
  const sessionId = props.sessionId ?? "";
  const api = props.api ?? (async () => ({ ok: false, error: { code: "no_api", message: "wugu-board API \u4E0D\u53EF\u7528" } }));
  const inputActions = props.inputActions;
  const copyToClipboard = props.copyToClipboard ?? (async () => false);
  const cwd = typeof props.cwd === "string" ? props.cwd : null;
  const useProjection = props.useProjection;
  const useSession = props.useSession;
  const projectedCwd = typeof useProjection === "function" ? useProjection("workingDirectory") : void 0;
  const sessionCwd = typeof useSession === "function" ? useSession((s) => typeof s?.cwd === "string" ? s.cwd : typeof s?.directory === "string" ? s.directory : typeof s?.workingDirectory === "string" ? s.workingDirectory : void 0) : void 0;
  const effectiveCwd = cwd ?? projectedCwd ?? sessionCwd ?? null;
  const workspaceHint = useMemo(() => {
    if (props.workspaceId) return String(props.workspaceId);
    if (effectiveCwd) return `path:${effectiveCwd}`;
    return sessionId ? `session:${sessionId}` : null;
  }, [props.workspaceId, effectiveCwd, sessionId]);
  const [boards, setBoards] = useState([]);
  const [boardId, setBoardId] = useState("");
  const [items, setItems] = useState([]);
  const [nodesById, setNodesById] = useState(/* @__PURE__ */ new Map());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [info, setInfo] = useState(null);
  const [query, setQuery] = useState("");
  const [kindFilter, setKindFilter] = useState("");
  const [showArchive, setShowArchive] = useState(false);
  const [showDone, setShowDone] = useState(true);
  const [editing, setEditing] = useState(null);
  const [expandedIds, setExpandedIds] = useState(/* @__PURE__ */ new Set());
  const [collapsedIds, setCollapsedIds] = useState(/* @__PURE__ */ new Set());
  const [childrenByParent, setChildrenByParent] = useState({});
  const [moving, setMoving] = useState(null);
  const [historyOf, setHistoryOf] = useState(null);
  const [history, setHistory] = useState(null);
  const [historyBusy, setHistoryBusy] = useState(false);
  const [view, setView] = useState("board");
  const [disabledState, setDisabledState] = useState({ workspaceDisabled: false, sessionDisabled: false, disabled: false, scope: null });
  const seqRef = useRef(0);
  const boardIdRef = useRef("");
  boardIdRef.current = boardId;
  const flash = useCallback((msg) => {
    setInfo(msg);
    if (msg) setTimeout(() => setInfo((cur) => cur === msg ? null : cur), 2500);
  }, []);
  const applyNodes = useCallback((list) => {
    setItems(list);
    setNodesById(() => {
      const m = /* @__PURE__ */ new Map();
      for (const it of list) m.set(it.id, it);
      return m;
    });
  }, []);
  const loadBoards = useCallback(async (ws) => {
    const res = await api("boards", { workspaceHint: ws });
    if (!res.ok) {
      setError(res.error?.message ?? zh.error);
      return;
    }
    const list = res.value.boards ?? [];
    setBoards(list);
    setBoardId((cur) => cur && list.some((b) => b.id === cur) ? cur : list[0]?.id ?? "");
  }, [api]);
  const loadItems = useCallback(async (ws, bid) => {
    if (!bid) {
      applyNodes([]);
      return;
    }
    setLoading(true);
    try {
      const res = await api("boardItems", { workspaceHint: ws, boardId: bid, includeArchived: true, includeTerminal: true });
      if (res.ok) applyNodes(res.value.items ?? []);
      else setError(res.error?.message ?? zh.error);
    } finally {
      setLoading(false);
    }
  }, [api, applyNodes]);
  const refresh = useCallback(async (ws) => {
    await loadBoards(ws);
    if (boardIdRef.current) await loadItems(ws, boardIdRef.current);
  }, [loadBoards, loadItems]);
  useEffect(() => {
    if (!workspaceHint) return;
    void loadBoards(workspaceHint);
    void api("cursor").then((r) => {
      if (r.ok) seqRef.current = r.value.seq;
    });
    void api("disabledState", { workspaceHint, sessionId }).then((r) => {
      if (r.ok && r.value) setDisabledState({ workspaceDisabled: r.value.workspaceDisabled === true, sessionDisabled: r.value.sessionDisabled === true, disabled: r.value.disabled === true, scope: r.value.scope ?? null });
    });
  }, [workspaceHint, sessionId, loadBoards, api]);
  useEffect(() => {
    if (!workspaceHint || !boardId) return;
    setExpandedIds(/* @__PURE__ */ new Set());
    setCollapsedIds(/* @__PURE__ */ new Set());
    setChildrenByParent({});
    setEditing(null);
    setMoving(null);
    setHistoryOf(null);
    void loadItems(workspaceHint, boardId);
  }, [workspaceHint, boardId, loadItems]);
  useEffect(() => {
    if (!workspaceHint) return;
    let alive = true;
    const timer = setInterval(async () => {
      if (!alive) return;
      try {
        const res = await api("events", { workspaceHint, sinceSeq: seqRef.current });
        if (!alive || !res.ok) return;
        const { events, lastSeq } = res.value;
        seqRef.current = lastSeq;
        if ((events ?? []).length > 0) void refresh(workspaceHint);
      } catch {
      }
    }, 5e3);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [workspaceHint, api, refresh]);
  const toggleDisable = useCallback(async (kind, disable) => {
    if (!workspaceHint) return;
    const res = await api(kind === "workspace" ? "setWorkspaceDisabled" : "setSessionDisabled", { workspaceHint, sessionId, disabled: disable });
    if (!res.ok) {
      setError(res.error?.message ?? zh.error);
      return;
    }
    if (res.value) setDisabledState({ workspaceDisabled: res.value.workspaceDisabled === true, sessionDisabled: res.value.sessionDisabled === true, disabled: res.value.disabled === true, scope: res.value.scope ?? null });
    flash(kind === "workspace" ? disable ? zh.workspaceDisabledOn : zh.workspaceEnabledOn : disable ? zh.sessionDisabledOn : zh.sessionEnabledOn);
  }, [workspaceHint, sessionId, api, flash]);
  const quoteItem = useCallback(async (it) => {
    const text = `[\u770B\u677F #${it.id}] ${it.title}`;
    const inserted = await insertQuoteText(inputActions, text, copyToClipboard);
    if (inserted) {
      flash(zh.quoted);
      return;
    }
    const copied = await copyToClipboard(text);
    flash(copied ? zh.quoteCopied : text);
  }, [inputActions, copyToClipboard, flash]);
  const reportErr = useCallback((res) => {
    if (res.ok) return false;
    setError(res.error?.code === "conflict" ? zh.conflict : res.error?.message ?? zh.error);
    return true;
  }, []);
  const loadChildren = useCallback(async (parent, offset = 0) => {
    if (!workspaceHint) return;
    const res = await api("children", { workspaceHint, parentId: parent.id, offset, limit: 50 });
    if (!res.ok) {
      if (res.error?.code !== "archived") reportErr(res);
      return;
    }
    const list = res.value.children ?? [];
    setNodesById((cur) => {
      const m = new Map(cur);
      for (const k of list) m.set(k.id, k);
      return m;
    });
    setChildrenByParent((cur) => {
      const prev = offset === 0 ? [] : cur[parent.id]?.ids ?? [];
      const ids = [...prev, ...list.map((k) => k.id)];
      return { ...cur, [parent.id]: { ids: Array.from(new Set(ids)), total: res.value.total ?? ids.length, nextOffset: res.value.nextOffset ?? null } };
    });
  }, [workspaceHint, api, reportErr]);
  const expand = useCallback((it) => {
    setExpandedIds((cur) => new Set(cur).add(it.id));
    setCollapsedIds((cur) => {
      const n = new Set(cur);
      n.delete(it.id);
      return n;
    });
    if (!childrenByParent[it.id]) void loadChildren(it, 0);
  }, [childrenByParent, loadChildren]);
  const collapse = useCallback((it) => {
    setCollapsedIds((cur) => new Set(cur).add(it.id));
    setExpandedIds((cur) => {
      const n = new Set(cur);
      n.delete(it.id);
      return n;
    });
  }, []);
  const live = useMemo(() => {
    const visibleAt = (it, seen = /* @__PURE__ */ new Set()) => {
      if (it.archivedAt !== null) return false;
      if (seen.has(it.id)) return false;
      seen.add(it.id);
      if (it.parentId === null) return true;
      const p = nodesById.get(it.parentId);
      return p ? visibleAt(p, seen) : false;
    };
    const visIds = /* @__PURE__ */ new Set();
    for (const it of nodesById.values()) if (visibleAt(it)) visIds.add(it.id);
    const childIds = /* @__PURE__ */ new Map();
    for (const it of nodesById.values()) {
      if (it.parentId === null) continue;
      const arr = childIds.get(it.parentId) ?? [];
      arr.push(it.id);
      childIds.set(it.parentId, arr);
    }
    const sortIds = (ids) => ids.slice().sort((a, b) => {
      const x = nodesById.get(a), y = nodesById.get(b);
      const px = x.pinnedAt, py = y.pinnedAt;
      if (px !== null && py !== null) return px - py || y.sortOrder - x.sortOrder || x.createdAt - y.createdAt || x.id.localeCompare(y.id);
      if (px !== null) return -1;
      if (py !== null) return 1;
      return y.sortOrder - x.sortOrder || x.createdAt - y.createdAt || x.id.localeCompare(y.id);
    });
    return { visible: (it) => visIds.has(it.id), sortIds, liveChildren: (parentId) => sortIds((childIds.get(parentId) ?? []).filter((id) => visIds.has(id))) };
  }, [nodesById]);
  const q = query.trim().toLowerCase();
  const matchesQuery = useCallback((it) => {
    if (kindFilter && kindOf(it) !== kindFilter) return false;
    if (!q) return true;
    const hay = `${it.title}
${it.body}
${it.tags.join(" ")}`.toLowerCase();
    if (hay.includes(q)) return true;
    if (it.path && it.path.some((n) => n.title.toLowerCase().includes(q))) return true;
    return false;
  }, [q, kindFilter]);
  const pinnedItems = useMemo(() => {
    const ps = items.filter((it) => live.visible(it) && it.pinnedAt !== null);
    return ps.sort((a, b) => (b.pinnedAt ?? 0) - (a.pinnedAt ?? 0));
  }, [items, live]);
  const roots = useMemo(() => {
    const rs = items.filter((it) => it.parentId === null && live.visible(it));
    rs.sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));
    return rs.filter((r) => matchesQuery(r) || descendantMatches(r.id, /* @__PURE__ */ new Set()));
  }, [items, live, matchesQuery]);
  function descendantMatches(id, seen) {
    if (seen.has(id)) return false;
    seen.add(id);
    for (const cid of live.liveChildren(id)) {
      const c = nodesById.get(cid);
      if (!c) continue;
      if (matchesQuery(c) || descendantMatches(cid, seen)) return true;
    }
    return false;
  }
  const reloadAfterWrite = useCallback(async () => {
    if (!workspaceHint) return;
    await refresh(workspaceHint);
    setChildrenByParent({});
    const exp = expandedIds;
    setExpandedIds(/* @__PURE__ */ new Set());
    setCollapsedIds((cur) => {
      const n = new Set(cur);
      for (const id of exp) n.delete(id);
      return n;
    });
  }, [workspaceHint, refresh, expandedIds]);
  const changeStatus = useCallback(async (it, status) => {
    if (!workspaceHint) return;
    const res = await api("statusItem", { workspaceHint, sessionId, id: it.id, status, expectedVersion: it.version });
    if (reportErr(res)) {
      await refresh(workspaceHint);
      return;
    }
    await refresh(workspaceHint);
  }, [workspaceHint, sessionId, api, reportErr, refresh]);
  const togglePin = useCallback(async (it) => {
    if (!workspaceHint) return;
    const res = await api("pinItem", { workspaceHint, sessionId, id: it.id, pinned: it.pinnedAt === null, expectedVersion: it.version });
    if (reportErr(res)) return;
    await refresh(workspaceHint);
  }, [workspaceHint, sessionId, api, reportErr, refresh]);
  const archive = useCallback(async (it, restore) => {
    if (!workspaceHint) return;
    const res = await api("archiveItem", { workspaceHint, sessionId, id: it.id, restore, version: it.version });
    if (reportErr(res)) return;
    await reloadAfterWrite();
  }, [workspaceHint, sessionId, api, reportErr, reloadAfterWrite]);
  const deleteNode = useCallback(async (it) => {
    if (!workspaceHint) return;
    const prev = await api("deletionPreview", { workspaceHint, id: it.id });
    if (reportErr(prev) || !prev.ok) return;
    const nodes = prev.value?.nodes ?? [];
    const confirmFn = globalThis.confirm;
    const msg = `${zh.deleteConfirm}

${nodes.map((n) => `\u2022 ${n.title} (#${n.id})`).join("\n")}`;
    if (confirmFn && !confirmFn(msg)) return;
    const res = await api("deleteItem", { workspaceHint, sessionId, id: it.id, version: it.version });
    if (reportErr(res)) return;
    flash(zh.saved);
    await reloadAfterWrite();
  }, [workspaceHint, sessionId, api, reportErr, reloadAfterWrite, flash]);
  const openHistory = useCallback(async (it) => {
    if (!workspaceHint) return;
    setHistoryOf(it);
    setHistory(null);
    setHistoryBusy(true);
    try {
      const res = await api("history", { workspaceHint, id: it.id, limit: 20 });
      if (reportErr(res)) return;
      setHistory(res.value ?? { records: [], nextCursor: null });
    } finally {
      setHistoryBusy(false);
    }
  }, [workspaceHint, api, reportErr]);
  const moreHistory = useCallback(async () => {
    if (!workspaceHint || !historyOf || !history?.nextCursor) return;
    setHistoryBusy(true);
    try {
      const res = await api("history", { workspaceHint, id: historyOf.id, limit: 20, cursor: history.nextCursor });
      if (reportErr(res)) return;
      setHistory((cur) => ({ records: [...cur?.records ?? [], ...res.value?.records ?? []], nextCursor: res.value?.nextCursor ?? null }));
    } finally {
      setHistoryBusy(false);
    }
  }, [workspaceHint, historyOf, history, api, reportErr]);
  const submitMove = useCallback(async (it, target) => {
    if (!workspaceHint) return;
    const res = await api("moveItem", { workspaceHint, sessionId, id: it.id, parentId: target.parentId, index: target.index, expectedVersion: it.version });
    if (reportErr(res)) return;
    setMoving(null);
    flash(zh.saved);
    await reloadAfterWrite();
  }, [workspaceHint, sessionId, api, reportErr, reloadAfterWrite, flash]);
  function renderNode(it, depth, keyPrefix) {
    const kind = kindOf(it);
    const hasLoaded = childrenByParent[it.id] !== void 0;
    const loadedIds = hasLoaded ? childrenByParent[it.id].ids : [];
    const liveKids = live.liveChildren(it.id);
    const loadedSet = new Set(loadedIds);
    const kids = liveKids.length > 0 ? liveKids : loadedIds.filter((id) => live.visible(nodesById.get(id)));
    const kidTotal = childrenByParent[it.id]?.total ?? kids.length;
    const isCollapsed = collapsedIds.has(it.id);
    const expanded = (expandedIds.has(it.id) || hasLoaded) && !isCollapsed;
    const showKids = q !== "" || kindFilter !== "";
    const shouldShow = showKids ? true : expanded;
    const dot = progressDot(it);
    const archivedSelf = it.archivedAt !== null;
    const matched = matchesQuery(it);
    const pinned = it.pinnedAt !== null;
    return h(
      "div",
      { key: `${keyPrefix}:${it.id}`, className: "wugu-node", "data-id": it.id, style: { marginBottom: 2 } },
      h(
        "div",
        { style: styles.nodeRow },
        h(
          "div",
          { style: styles.indent, role: "button", title: shouldShow || kids.length > 0 ? toToggleCollapsed(it) ? "\u5C55\u5F00" : "\u6536\u8D77" : "\u65E0\u5B50\u6761\u76EE", onClick: () => {
            if (toToggleCollapsed(it)) void expand(it);
            else collapse(it);
          } },
          kids.length > 0 || it.progress.total > 0 || true ? toToggleCollapsed(it) ? "\u25B8" : "\u25BE" : "\xB7"
        ),
        dot !== "none" ? h("span", { style: { ...styles.progressDot, background: dot === "green" ? colors.green : colors.amber }, title: dot === "green" ? zh.allDone : `${zh.childrenProgress} ${it.progress.done}/${it.progress.total}` }) : h("span", { style: { ...styles.progressDot, background: "transparent" } }),
        h(
          "div",
          { style: styles.nodeBody },
          h(
            "div",
            { style: styles.nodeLine },
            h("span", { style: { ...styles.kindBadge, color: kind === "task" ? "#1d4ed8" : "#0f766e", border: `1px solid ${kind === "task" ? "#1d4ed833" : "#0f766e33"}` } }, kind === "task" ? zh.kindTask : zh.kindInfo),
            kind === "task" && !archivedSelf ? h("select", {
              "aria-label": zh.statusLabel,
              value: it.status ?? "todo",
              style: { ...styles.statusSelect, color: STATUS_COLOR[it.status ?? "todo"] ?? colors.label, borderColor: STATUS_COLOR[it.status ?? "todo"] ?? colors.border },
              onClick: (e) => e.stopPropagation(),
              onChange: (e) => void changeStatus(it, e.target.value)
            }, ["todo", "doing", "done"].map((s) => h("option", { key: s, value: s }, STATUS_LABEL[s] ?? s))) : null,
            kind === "task" && archivedSelf ? h("span", { style: { ...styles.badge, color: STATUS_COLOR[it.status ?? "todo"] } }, STATUS_LABEL[it.status ?? "todo"] ?? it.status) : null,
            pinned ? h("span", { style: { ...styles.badge, borderColor: colors.accent, color: colors.accent } }, "\u{1F4CC}") : null,
            h("span", { style: { ...styles.cardTitle, flex: 1, minWidth: 0, opacity: archivedSelf ? 0.6 : 1 } }, it.title),
            h("span", { style: { ...styles.meta, marginTop: 0, fontSize: 11 } }, it.kind === "task" ? `${it.progress.done}/${it.progress.total}` : it.progress.total > 0 ? `${zh.progress} ${it.progress.done}/${it.progress.total}` : "")
          ),
          it.body.trim() && (showKids || shouldShow || pinned || matched) ? h("div", { style: styles.summary }, firstLine(it.body, 100)) : null,
          it.tags.length > 0 ? h("div", { style: styles.tags }, it.tags.map((t) => h("span", { key: t, style: styles.tag }, t))) : null,
          h(
            "div",
            { style: styles.actions },
            h("button", { type: "button", style: styles.actionBtn, onClick: () => void quoteItem(it), title: "\u5F15\u7528\u5230\u8F93\u5165\u6846" }, zh.quote),
            !archivedSelf ? h("button", { type: "button", style: styles.actionBtn, onClick: () => setEditing({ mode: "new-child", parent: it }) }, "\uFF0B " + zh.addChild) : null,
            !archivedSelf ? h("button", { type: "button", style: styles.actionBtn, onClick: () => setEditing({ mode: "edit", item: it }) }, zh.edit) : null,
            !archivedSelf ? h("button", { type: "button", style: styles.actionBtn, onClick: () => void togglePin(it) }, pinned ? zh.unpinItem : zh.pinItem) : null,
            !archivedSelf ? h("button", { type: "button", style: styles.actionBtn, onClick: () => setMoving(it) }, zh.move) : null,
            h("button", { type: "button", style: styles.actionBtn, onClick: () => void openHistory(it) }, `\u{1F558} ${zh.history}`),
            archivedSelf ? h("button", { type: "button", style: styles.actionBtn, onClick: () => void archive(it, true) }, zh.restore) : h("button", { type: "button", style: styles.actionBtn, onClick: () => void archive(it, false) }, zh.archive),
            h("button", { type: "button", style: { ...styles.actionBtn, color: colors.danger, borderColor: colors.danger }, onClick: () => void deleteNode(it) }, zh.delete)
          ),
          h("div", { style: styles.meta }, `#${it.id} \xB7 ${timeAgo(it.updatedAt)} \xB7 v${it.version}${it.parentId === null ? "" : ` \xB7 ${zh.depth ?? "\u5C42\u7EA7"} ${it.depth}`}`)
        )
      ),
      shouldShow && kids.length > 0 ? h(
        "div",
        { style: { marginLeft: Math.min(depth + 1, 20) * 14, borderLeft: `1px solid ${colors.border}`, paddingLeft: 8 } },
        kids.map((kid) => {
          const k = nodesById.get(kid);
          return k ? renderNode(k, depth + 1, `${keyPrefix}/${it.id}`) : null;
        }),
        childrenByParent[it.id]?.nextOffset !== null && childrenByParent[it.id]?.nextOffset !== void 0 ? h("button", { type: "button", style: { ...styles.actionBtn, marginBottom: 6 }, onClick: () => void loadChildren(it, childrenByParent[it.id].nextOffset ?? 0) }, `${zh.moreChildren} (${kids.length}/${kidTotal})`) : null
      ) : null
    );
  }
  function toToggleCollapsed(it) {
    const hasKids = live.liveChildren(it.id).length > 0 || (childrenByParent[it.id]?.total ?? 0) > 0 || it.progress.total > 0;
    if (!hasKids) return false;
    const isCollapsed = collapsedIds.has(it.id);
    const expanded = (expandedIds.has(it.id) || childrenByParent[it.id] !== void 0) && !isCollapsed;
    return !expanded;
  }
  const archivedRoots = useMemo(() => {
    if (!showArchive) return [];
    const result = [];
    for (const it of nodesById.values()) {
      if (!live.visible(it)) continue;
      const allKids = [...nodesById.values()].filter((n) => n.parentId === it.id);
      const hiddenKids = allKids.filter((k) => !live.visible(k));
      if (it.archivedAt !== null || hiddenKids.length > 0) result.push(it);
    }
    return result.sort((a, b) => b.updatedAt - a.updatedAt);
  }, [nodesById, showArchive, live]);
  if (view === "manage") {
    return h(
      "div",
      { style: styles.root, className: "wugu-panel wugu-panel-manage" },
      h(ManageView, { api, workspaceHint: workspaceHint ?? "", onBack: () => {
        setView("board");
        if (workspaceHint) void refresh(workspaceHint);
      } })
    );
  }
  return h(
    "div",
    { style: styles.root, className: "wugu-panel" },
    h(
      "div",
      { style: styles.topbar },
      h(
        "select",
        { style: styles.select, value: boardId, "aria-label": zh.board, onChange: (e) => setBoardId(e.target.value) },
        boards.map((b) => h("option", { key: b.id, value: b.id }, `${b.kind === "shared" ? "\u5171\u4EAB \xB7 " : b.kind === "primary" && b.memberWorkspaceIds.length > 1 ? "\u5171\u677F \xB7 " : ""}${b.name}`))
      ),
      h("button", { type: "button", style: styles.btn, onClick: () => setView("manage") }, zh.manage)
    ),
    error ? h("div", { style: { ...styles.error, padding: "0 12px" } }, error, " ", h("button", { type: "button", style: { ...styles.btn, ...styles.btnSmall }, onClick: () => setError(null) }, "\xD7")) : null,
    info ? h("div", { style: { ...styles.ok, padding: "0 12px" } }, info) : null,
    // 暂时禁用开关：未禁用 → 中性灰；已禁用 → 红色底白字（点一下恢复）
    h(
      "div",
      { style: styles.disableBar, className: "wugu-disable-bar" },
      h("button", { type: "button", style: toggleChipStyle(disabledState.workspaceDisabled), title: disabledState.workspaceDisabled ? zh.enableWorkspace : zh.disableWorkspace, "aria-pressed": disabledState.workspaceDisabled, onClick: () => void toggleDisable("workspace", !disabledState.workspaceDisabled) }, disabledState.workspaceDisabled ? `\u{1F513} ${zh.toggleWorkspaceOff}` : `\u23F8 ${zh.toggleWorkspaceOn}`),
      h("button", { type: "button", style: toggleChipStyle(disabledState.sessionDisabled), title: disabledState.sessionDisabled ? zh.enableSession : zh.disableSession, "aria-pressed": disabledState.sessionDisabled, onClick: () => void toggleDisable("session", !disabledState.sessionDisabled) }, disabledState.sessionDisabled ? `\u{1F513} ${zh.toggleSessionOff}` : `\u23F8 ${zh.toggleSessionOn}`)
    ),
    disabledState.disabled ? h(
      "div",
      { style: styles.disabledBadge, className: "wugu-disabled-badge" },
      h("span", { style: { fontWeight: 600 } }, `\u26A0 ${disabledState.scope === "workspace" ? zh.disabledWorkspaceBadge : zh.disabledSessionBadge}`),
      h("span", { style: { color: colors.tertiary } }, zh.disabledNote)
    ) : null,
    h(
      "div",
      { style: styles.pinnedWrap, className: "wugu-pinned" },
      h("div", { style: { ...styles.groupTitle, margin: "0 0 6px" } }, `\u{1F4CC} ${zh.pinned} (${pinnedItems.length})`),
      pinnedItems.length === 0 ? h("div", { style: { fontSize: 12, color: colors.tertiary } }, zh.noPinned) : pinnedItems.map((it) => h(PinnedCard, { key: `pin:${it.id}`, item: it, onQuote: quoteItem, onOpen: () => setEditing({ mode: "edit", item: it }) }))
    ),
    h(
      "div",
      { style: { display: "flex", gap: 6, padding: "8px 12px 6px", alignItems: "center" } },
      h("input", { style: { ...styles.input, flex: 1 }, placeholder: zh.search, value: query, onChange: (e) => setQuery(e.target.value) }),
      h(
        "select",
        { style: { ...styles.select, flex: "none", width: 96 }, value: kindFilter, onChange: (e) => setKindFilter(e.target.value), "aria-label": zh.filterKind },
        h("option", { value: "" }, zh.filterKind),
        h("option", { value: "info" }, zh.info),
        h("option", { value: "task" }, zh.task)
      )
    ),
    h(
      "div",
      { style: { display: "flex", gap: 8, alignItems: "center", padding: "0 12px 6px" } },
      h("button", { type: "button", style: { ...styles.btn, ...styles.btnPrimary, flex: 1 }, onClick: () => setEditing({ mode: "new-theme" }) }, zh.newTheme),
      h(
        "label",
        { style: { ...styles.row, fontSize: 12, color: colors.secondary, cursor: "pointer", whiteSpace: "nowrap" } },
        h("input", { type: "checkbox", checked: showArchive, onChange: (e) => setShowArchive(e.target.checked) }),
        zh.archived
      ),
      h(
        "label",
        { style: { ...styles.row, fontSize: 12, color: colors.secondary, cursor: "pointer", whiteSpace: "nowrap" } },
        h("input", { type: "checkbox", checked: showDone, onChange: (e) => setShowDone(e.target.checked) }),
        zh.showDone
      )
    ),
    // 内联表单区（新建 / 编辑 / 移动 / 历史）
    h(
      "div",
      { style: styles.formsArea },
      editing !== null ? h(ItemForm, {
        key: editing.mode === "edit" ? `${editing.item.id}:${editing.item.version}` : editing.mode,
        editing,
        boards,
        defaultBoardId: boardId,
        onCancel: () => setEditing(null),
        onSubmit: async (payload) => {
          if (!workspaceHint) return false;
          if (editing.mode === "new-theme") {
            const res2 = await api("addItem", { workspaceHint, sessionId, kind: payload.kind, title: payload.title, body: payload.body, tags: payload.tags, pinned: payload.pinned, status: payload.kind === "task" ? payload.status : void 0 });
            if (reportErr(res2)) return false;
            setEditing(null);
            flash(zh.saved);
            await refresh(workspaceHint);
            return true;
          }
          if (editing.mode === "new-child") {
            const res2 = await api("addItem", { workspaceHint, sessionId, parentId: editing.parent.id, kind: payload.kind, title: payload.title, body: payload.body, tags: payload.tags, pinned: payload.pinned, status: payload.kind === "task" ? payload.status : void 0 });
            if (reportErr(res2)) return false;
            const pid = editing.parent.id;
            setEditing(null);
            flash(zh.saved);
            await refresh(workspaceHint);
            const parent = nodesById.get(pid);
            if (parent) {
              setExpandedIds((cur) => new Set(cur).add(pid));
              setCollapsedIds((cur) => {
                const n = new Set(cur);
                n.delete(pid);
                return n;
              });
              setChildrenByParent({});
              await loadChildren(parent, 0);
            }
            return true;
          }
          const payloadUpdate = { workspaceHint, sessionId, id: editing.item.id, version: editing.item.version, title: payload.title, tags: payload.tags, pinned: payload.pinned };
          if (payload.kind !== void 0) payloadUpdate.kind = payload.kind;
          if (payload.status !== void 0) payloadUpdate.status = payload.status;
          if (payload.append !== void 0 && payload.append !== "") payloadUpdate.append = payload.append;
          else if (payload.body !== void 0 && payload.body !== editing.item.body) payloadUpdate.body = payload.body;
          const res = await api("updateItem", payloadUpdate);
          if (reportErr(res)) {
            if (res.error?.code === "conflict") await refresh(workspaceHint);
            return false;
          }
          setEditing(null);
          flash(zh.saved);
          await refresh(workspaceHint);
          return true;
        }
      }) : null,
      moving !== null ? h(MovePanel, { item: moving, nodes: items.filter((it) => it.boardId === moving.boardId && it.parentId === null || it.boardId === moving.boardId), live, nodesById, onCancel: () => setMoving(null), onMove: (parentId, index) => void submitMove(moving, { parentId, index }) }) : null,
      historyOf !== null ? h(HistoryPanel, { item: historyOf, history, busy: historyBusy, onMore: () => void moreHistory(), onClose: () => {
        setHistoryOf(null);
        setHistory(null);
      } }) : null
    ),
    h(
      "div",
      { style: styles.scroll },
      loading && items.length === 0 ? h("div", { style: styles.empty }, zh.loading) : roots.length === 0 && archivedRoots.length === 0 ? h("div", { style: styles.empty }, h("div", null, zh.empty), h("div", { style: { marginTop: 6 } }, zh.emptyHint)) : h(
        React.Fragment,
        null,
        roots.map((r) => renderNode(r, 0, "root")),
        archivedRoots.length > 0 ? h("div", { style: styles.groupTitle }, `\u{1F5C4} ${zh.archived} (${archivedRoots.length})`) : null,
        archivedRoots.map((r) => {
          const hiddenKids = [...nodesById.values()].filter((n) => n.parentId === r.id && !live.visible(n));
          return h(
            "div",
            { key: `arch:${r.id}`, style: { ...styles.card, marginBottom: 6 } },
            h(
              "div",
              { style: styles.row },
              h("span", { style: styles.cardTitle, flex: 1 }, r.title),
              r.archivedAt !== null ? h("button", { type: "button", style: styles.actionBtn, onClick: () => void archive(r, true) }, zh.restore) : null,
              h("button", { type: "button", style: styles.actionBtn, onClick: () => void openHistory(r) }, `\u{1F558} ${zh.history}`)
            ),
            h("div", { style: styles.meta }, `#${r.id}${r.archivedAt !== null ? " \xB7 " + zh.archived : ""}${hiddenKids.length > 0 ? ` \xB7 ${hiddenKids.length} ${zh.nodes} ${zh.archived}` : ""}`),
            hiddenKids.length > 0 ? h("div", { style: { marginTop: 4 } }, hiddenKids.map((c) => h("div", { key: c.id, style: styles.meta }, `\u2022 ${c.title} (#${c.id})`))) : null
          );
        })
      )
    )
  );
}
function PinnedCard(props) {
  const { item } = props;
  const kind = kindOf(item);
  return h(
    "div",
    { style: { display: "flex", alignItems: "center", gap: 6, padding: "3px 0" }, className: "wugu-pin-card" },
    h("span", { style: { ...styles.badge, color: kind === "task" ? "#1d4ed8" : "#0f766e" } }, kind === "task" ? zh.kindTask : zh.kindInfo),
    item.kind === "task" && item.status ? h("span", { style: { ...styles.badge, color: STATUS_COLOR[item.status] } }, STATUS_LABEL[item.status] ?? item.status) : null,
    h("button", { type: "button", title: item.title, style: { flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", textAlign: "left", background: "transparent", border: "none", color: colors.label, cursor: "pointer", fontSize: 13, fontWeight: 600, padding: 0 }, onClick: props.onOpen }, item.title),
    h("button", { type: "button", style: { ...styles.btn, ...styles.btnSmall }, onClick: () => props.onQuote(item), title: "\u5F15\u7528\u5230\u8F93\u5165\u6846" }, zh.quote)
  );
}
function MovePanel(props) {
  const { item } = props;
  const [target, setTarget] = useState("");
  const [indexText, setIndexText] = useState("");
  const all = props.nodes;
  const isDescendant = (cand) => {
    let cur = cand;
    let guard = 0;
    while (cur && guard++ < 1e3) {
      if (cur.id === item.id) return true;
      cur = cur.parentId ? props.nodesById.get(cur.parentId) : void 0;
    }
    return false;
  };
  const candidates = all.filter((n) => n.boardId === item.boardId && n.parentId === null && n.id !== item.id && !isDescendant(n));
  const subtree = all.filter((n) => n.id !== item.id && isDescendant(n));
  const options = all.filter((n) => n.id !== item.id && !subtree.some((s) => s.id === n.id) && n.parentId !== null && n.archivedAt === null);
  const rows = [];
  const walk = (parentId, depth, seen) => {
    if (seen.has(parentId ?? "")) return;
    seen.add(parentId ?? "");
    for (const cid of props.live.liveChildren(parentId ?? "")) {
      if (cid === item.id) continue;
      const c = props.nodesById.get(cid);
      if (!c || c.archivedAt !== null) continue;
      rows.push({ id: c.id, label: (c.parentId === null ? "\u{1F4CC} " : "") + c.title, depth });
      walk(c.id, depth + 1, seen);
    }
  };
  for (const r of candidates.filter((r2) => r2.id !== item.id)) {
    walk(r.id, 1, /* @__PURE__ */ new Set());
  }
  const canPickRoot = false;
  return h(
    "div",
    { style: styles.panelCard, className: "wugu-move-panel" },
    h("div", { style: { fontWeight: 600 } }, `${zh.move} \xB7 #${item.id} ${item.title}`),
    h("div", { style: styles.fieldLabel }, zh.movePick),
    rows.length === 0 ? h("div", { style: styles.meta }, zh.noChildren) : h(
      "select",
      { style: { ...styles.select, width: "100%" }, value: target, onChange: (e) => setTarget(e.target.value) },
      h("option", { value: "" }, "\u2014"),
      rows.map((r) => h("option", { key: r.id, value: r.id }, `${"\u3000".repeat(Math.min(r.depth, 6))}${r.label} (#${r.id})`))
    ),
    h(
      "div",
      { style: styles.row },
      h(
        "label",
        { style: { ...styles.fieldLabel, flex: 1 } },
        `${zh.indexLabel ?? "\u540C\u7EA7\u4F4D\u7F6E"} (0 = \u6700\u524D)`,
        h("input", { style: { ...styles.input, marginTop: 2 }, value: indexText, placeholder: "\u7559\u7A7A = \u9ED8\u8BA4\u672B\u5C3E", onChange: (e) => setIndexText(e.target.value) })
      )
    ),
    h(
      "div",
      { style: { ...styles.row, justifyContent: "flex-start" } },
      h("button", { type: "button", style: styles.btn, onClick: props.onCancel }, zh.cancel),
      h("button", { type: "button", style: { ...styles.btn, ...styles.btnPrimary }, disabled: !target, onClick: () => {
        const idx = indexText.trim() === "" ? void 0 : Number(indexText);
        props.onMove(target, idx === void 0 || Number.isNaN(idx) ? void 0 : idx);
      } }, zh.move)
    )
  );
}
function HistoryPanel(props) {
  const { item, history } = props;
  const opLabel = (op) => ({ create: "\u521B\u5EFA", update: "\u66F4\u65B0", status: "\u72B6\u6001", pin: "\u7F6E\u9876", move: "\u79FB\u52A8", archive: "\u5F52\u6863", restore: "\u6062\u590D", delete: "\u5220\u9664" })[op] ?? op;
  return h(
    "div",
    { style: styles.panelCard, className: "wugu-history-panel" },
    h(
      "div",
      { style: styles.row },
      h("div", { style: { fontWeight: 600, flex: 1 } }, `\u{1F558} ${zh.historyTitle} \xB7 #${item.id} ${item.title}`),
      h("button", { type: "button", style: styles.actionBtn, onClick: props.onClose }, zh.close)
    ),
    !history ? h("div", { style: styles.meta }, zh.loading) : history.records.length === 0 ? h("div", { style: styles.meta }, zh.historyEmpty) : history.records.map((r) => h(
      "div",
      { key: r.id, style: styles.historyItem },
      h(
        "div",
        { style: styles.row },
        h("span", { style: { ...styles.badge, color: r.op === "delete" ? colors.danger : void 0 } }, opLabel(r.op)),
        r.field ? h("span", { style: styles.tag }, r.field) : null,
        h("span", { style: { ...styles.meta, marginTop: 0, flex: 1 } }, `${new Date(r.at).toLocaleString("zh-CN", { hour12: false })}`),
        h("span", { style: { ...styles.meta, marginTop: 0 } }, r.by === "user" ? "\u{1F464} user" : r.by || "")
      ),
      r.oldValue !== null && r.oldValue !== void 0 ? h("div", { style: styles.meta }, `\u65E7: ${previewValue(r.oldValue)}`) : null,
      r.newValue !== null && r.newValue !== void 0 ? h("div", { style: styles.meta }, `\u65B0: ${previewValue(r.newValue)}`) : null,
      r.note ? h("div", { style: styles.meta }, r.note) : null
    )),
    history?.nextCursor ? h("button", { type: "button", style: { ...styles.btn, ...styles.btnSmall, alignSelf: "flex-start" }, disabled: props.busy, onClick: props.onMore }, props.busy ? zh.loading : zh.historyMore) : null
  );
}
function previewValue(v) {
  const s = typeof v === "string" ? v : JSON.stringify(v);
  return s.length > 120 ? `${s.slice(0, 120)}\u2026` : s;
}
function ItemForm(props) {
  const editing = props.editing;
  const item = editing.mode === "edit" ? editing.item : null;
  const parent = editing.mode === "new-child" ? editing.parent : null;
  const isNew = item === null;
  const [kind, setKind] = useState(item ? kindOf(item) : "info");
  const [status, setStatus] = useState(item?.status ?? "todo");
  const [title, setTitle] = useState(item?.title ?? "");
  const [body, setBody] = useState(item?.body ?? "");
  const [append, setAppend] = useState("");
  const [tagsText, setTagsText] = useState((item?.tags ?? []).join(", "));
  const [pinned, setPinned] = useState(!!item?.pinnedAt);
  const [boardId, setBoardId] = useState(item?.boardId ?? props.defaultBoardId);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [showAppend, setShowAppend] = useState(false);
  const submit = async (e) => {
    e?.preventDefault?.();
    if (!title.trim()) {
      setErr(zh.required);
      return;
    }
    const tags = tagsText.split(/[,，、\n]/).map((s) => s.trim()).filter(Boolean);
    setBusy(true);
    setErr(null);
    try {
      const payload = { kind, title, body, tags, pinned, status: kind === "task" ? status : void 0 };
      if (isNew) payload.boardId = boardId;
      if (item) {
        payload.append = append.trim() ? append : void 0;
        if (item.kind !== kind) payload.kind = kind;
      }
      await props.onSubmit(payload);
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : String(ex));
    } finally {
      setBusy(false);
    }
  };
  const heading = editing.mode === "new-theme" ? zh.newTheme.replace("\uFF0B ", "") : editing.mode === "new-child" ? `${zh.newChild} \xB7 ${zh.parentLabel}: ${parent?.title ?? ""}` : `${zh.edit} #${item?.id}`;
  return h(
    "form",
    { style: styles.form, onSubmit: submit, className: "wugu-form" },
    h("div", { style: { fontWeight: 600 } }, heading),
    isNew && editing.mode === "new-theme" ? h(
      "label",
      { style: styles.fieldLabel },
      zh.board,
      h(
        "select",
        { style: { ...styles.select, width: "100%", marginTop: 2 }, value: boardId, onChange: (e) => setBoardId(e.target.value) },
        props.boards.map((b) => h("option", { key: b.id, value: b.id }, b.name))
      )
    ) : null,
    item ? h("div", { style: styles.meta }, `${zh.path}: ${item.path.map((p) => p.title).join(" \u203A ")} \xB7 v${item.version}`) : null,
    h(
      "div",
      { style: { display: "flex", gap: 6 } },
      h(
        "label",
        { style: { ...styles.fieldLabel, flex: 1 } },
        zh.kindLabel,
        h(
          "select",
          { style: { ...styles.select, width: "100%", marginTop: 2 }, value: kind, onChange: (e) => {
            setKind(e.target.value);
            if (e.target.value === "task" && status !== "todo" && status !== "doing" && status !== "done") setStatus("todo");
          } },
          h("option", { value: "info" }, zh.kindInfo),
          h("option", { value: "task" }, zh.kindTask)
        )
      ),
      kind === "task" ? h(
        "label",
        { style: { ...styles.fieldLabel, flex: 1 } },
        zh.statusLabel,
        h(
          "select",
          { style: { ...styles.select, width: "100%", marginTop: 2 }, value: status, onChange: (e) => setStatus(e.target.value) },
          ["todo", "doing", "done"].map((s) => h("option", { key: s, value: s }, STATUS_LABEL[s] ?? s))
        )
      ) : h("div", { style: { ...styles.fieldLabel, flex: 1, alignSelf: "flex-end", paddingBottom: 6 } }, zh.kindInfoHint)
    ),
    h(
      "label",
      { style: styles.fieldLabel },
      zh.titleLabel,
      h("input", { style: { ...styles.input, marginTop: 2 }, value: title, maxLength: 200, onChange: (e) => setTitle(e.target.value), placeholder: zh.titlePlaceholder })
    ),
    h(
      "label",
      { style: styles.fieldLabel },
      zh.bodyLabel,
      h("textarea", { style: { ...styles.textarea, marginTop: 2 }, value: body, onChange: (e) => setBody(e.target.value), placeholder: zh.bodyPlaceholder })
    ),
    item ? h(
      "div",
      null,
      h("button", { type: "button", style: { ...styles.btn, ...styles.btnSmall }, onClick: () => setShowAppend((v) => !v) }, `\uFF0B ${zh.appendBody}`),
      showAppend ? h(
        "label",
        { style: { ...styles.fieldLabel, display: "block", marginTop: 4 } },
        zh.appendBody,
        h("textarea", { style: { ...styles.textarea, marginTop: 2, minHeight: 70 }, value: append, onChange: (e) => setAppend(e.target.value), placeholder: zh.appendPlaceholder })
      ) : null
    ) : null,
    h(
      "label",
      { style: styles.fieldLabel },
      zh.tagsLabel,
      h("input", { style: { ...styles.input, marginTop: 2 }, value: tagsText, onChange: (e) => setTagsText(e.target.value), placeholder: zh.tagsPlaceholder })
    ),
    h(
      "label",
      { style: { ...styles.row, fontSize: 12.5, cursor: "pointer" } },
      h("input", { type: "checkbox", checked: pinned, onChange: (e) => setPinned(e.target.checked) }),
      zh.pinnedLabel
    ),
    err ? h("div", { style: styles.error }, err) : null,
    h(
      "div",
      { style: { ...styles.row, justifyContent: "flex-start" } },
      h("button", { type: "button", style: styles.btn, onClick: props.onCancel }, zh.cancel),
      h("button", { type: "submit", style: { ...styles.btn, ...styles.btnPrimary }, disabled: busy }, busy ? "\u2026" : zh.save)
    )
  );
}
function ManageView(props) {
  const { api } = props;
  const [shared, setShared] = useState([]);
  const [workspaces, setWorkspaces] = useState([]);
  const [migrations, setMigrations] = useState([]);
  const [newName, setNewName] = useState("");
  const [selectedWs, setSelectedWs] = useState([]);
  const [msg, setMsg] = useState(null);
  const [err, setErr] = useState(null);
  const [wsDisabled, setWsDisabled] = useState([]);
  const reload = useCallback(async () => {
    const [b, w, m] = await Promise.all([
      api("boards", { workspaceHint: props.workspaceHint || "manage", manage: true, includeArchived: true }),
      api("workspaces"),
      api("migrations")
    ]);
    if (b.ok) setShared(b.value.sharedBoards ?? []);
    if (w.ok) setWorkspaces(w.value ?? []);
    if (m.ok) setMigrations(m.value ?? []);
  }, [api, props.workspaceHint]);
  const toggleWsDisable = useCallback(async (workspaceId, disabled) => {
    const res = await api("setWorkspaceDisabled", { workspaceHint: workspaceId, disabled });
    if (!res.ok) {
      setErr(res.error?.message ?? zh.error);
      return;
    }
    setWsDisabled((cur) => disabled ? [...cur, workspaceId] : cur.filter((x) => x !== workspaceId));
    const okMsg = disabled ? zh.workspaceDisabledOn : zh.workspaceEnabledOn;
    setMsg(okMsg);
    setTimeout(() => setMsg((cur) => cur === okMsg ? null : cur), 2500);
  }, [api]);
  useEffect(() => {
    void reload();
  }, [reload]);
  const run = async (action, payload, okMsg) => {
    setErr(null);
    setMsg(null);
    const res = await api(action, { workspaceHint: props.workspaceHint || "manage", ...payload });
    if (!res.ok) {
      setErr(res.error?.message ?? zh.error);
      return;
    }
    setMsg(okMsg);
    await reload();
    setTimeout(() => setMsg((cur) => cur === okMsg ? null : cur), 2500);
  };
  return h(
    "div",
    { style: { display: "flex", flexDirection: "column", height: "100%", minHeight: 0 } },
    h(
      "div",
      { style: styles.topbar },
      h("button", { type: "button", style: styles.btn, onClick: props.onBack }, `\u2190 ${zh.back}`),
      h("div", { style: { fontWeight: 600, fontSize: 14 } }, zh.manageTitle)
    ),
    err ? h("div", { style: { ...styles.error, padding: "0 12px" } }, err) : null,
    msg ? h("div", { style: { ...styles.ok, padding: "0 12px" } }, msg) : null,
    h(
      "div",
      { style: styles.scroll },
      h(
        "div",
        { style: styles.section },
        h("div", { style: { fontWeight: 600, margin: "6px 0" } }, zh.sharedBoards),
        h(
          "div",
          { style: { ...styles.row, marginBottom: 8 } },
          h("input", { style: styles.input, placeholder: zh.newSharedPlaceholder, value: newName, onChange: (e) => setNewName(e.target.value) }),
          h("button", { type: "button", style: { ...styles.btn, ...styles.btnPrimary }, disabled: !newName.trim(), onClick: async () => {
            await run("createSharedBoard", { name: newName }, zh.saved);
            setNewName("");
          } }, zh.createShared)
        ),
        shared.length === 0 ? h("div", { style: { ...styles.empty, padding: "8px 0" } }, zh.noShared) : null,
        shared.map((s) => h(
          "div",
          { key: s.board.id, style: styles.card },
          h(
            "div",
            { style: styles.row },
            h("div", { style: { fontWeight: 600, flex: 1, wordBreak: "break-word" } }, `${s.board.name}${s.board.archivedAt !== null ? "\uFF08\u5DF2\u5F52\u6863\uFF09" : ""}`),
            h("span", { style: styles.meta }, s.board.stats.active + " \u6D3B\u8DC3"),
            h("button", { type: "button", style: { ...styles.btn, ...styles.btnSmall }, onClick: () => {
              const promptFn = globalThis.prompt;
              const name2 = promptFn ? promptFn(zh.boardName, s.board.name) : null;
              if (name2 && name2.trim()) void run("renameBoard", { boardId: s.board.id, name: name2.trim() }, zh.saved);
            } }, zh.rename),
            h("button", { type: "button", style: { ...styles.btn, ...styles.btnSmall }, onClick: () => void run("archiveBoard", { boardId: s.board.id, restore: s.board.archivedAt !== null }, zh.saved) }, s.board.archivedAt !== null ? zh.restore : zh.archive)
          ),
          h("div", { style: styles.meta }, `#${s.board.id} \xB7 ${s.assignedWorkspaceIds.length === 0 ? zh.unassigned : `${s.assignedWorkspaceIds.length} ${zh.members}`}`),
          h(
            "div",
            { style: { marginTop: 6 } },
            h("div", { style: styles.fieldLabel }, zh.assignWorkspaces),
            workspaces.length === 0 ? h("div", { style: styles.meta }, "\u2014") : workspaces.map((w) => h(
              "label",
              { key: w.workspaceId, style: { display: "flex", gap: 6, alignItems: "center", fontSize: 12.5, marginTop: 3, cursor: s.board.archivedAt !== null ? "not-allowed" : "pointer" } },
              h("input", { type: "checkbox", disabled: s.board.archivedAt !== null, checked: s.assignedWorkspaceIds.includes(w.workspaceId), onChange: (e) => void run(e.target.checked ? "assignShared" : "unassignShared", { boardId: s.board.id, workspaceId: w.workspaceId }, zh.saved) }),
              h("span", { title: w.path }, `${w.title}\uFF08${w.path}\uFF09`)
            ))
          )
        ))
      ),
      h(
        "div",
        { style: styles.section },
        h("div", { style: { fontWeight: 600, margin: "6px 0" } }, zh.workspaces),
        h("div", { style: { ...styles.fieldLabel, marginBottom: 6 } }, zh.connectHint),
        workspaces.map((w) => {
          const isWsDisabled = w.disabled === true || wsDisabled.includes(w.workspaceId);
          return h(
            "div",
            { key: w.workspaceId, style: { ...styles.card } },
            h(
              "div",
              { style: { display: "flex", alignItems: "center", gap: 6 } },
              h("input", { type: "checkbox", checked: selectedWs.includes(w.workspaceId), onChange: (e) => setSelectedWs((cur) => e.target.checked ? [...cur, w.workspaceId] : cur.filter((x) => x !== w.workspaceId)) }),
              h(
                "div",
                { style: { flex: 1, minWidth: 0 } },
                h("div", { style: { fontWeight: 600, fontSize: 13 } }, w.title, isWsDisabled ? h("span", { style: { marginLeft: 6, fontSize: 11.5, color: colors.danger, fontWeight: 400 } }, zh.workspaceDisabledState) : null),
                h("div", { style: styles.meta, title: w.path }, `${w.path}`),
                h("div", { style: styles.meta }, `${w.connected ? zh.connected : zh.notConnected} \xB7 ${zh.primaryBoard}: ${w.primaryBoardName ?? "\u2014"}${w.connected ? ` \xB7 ${w.memberWorkspaceIds.length} ${zh.members}` : ""}`)
              ),
              w.connected && w.memberWorkspaceIds.length > 1 ? h("button", { type: "button", style: { ...styles.btn, ...styles.btnSmall }, onClick: () => {
                const confirmFn = globalThis.confirm;
                if (!confirmFn || confirmFn(zh.disconnectConfirm)) void run("disconnectWorkspace", { workspaceId: w.workspaceId, moveOut: true }, zh.disconnectDone);
              } }, zh.disconnect) : null
            ),
            h("button", { type: "button", style: { ...styles.btn, ...styles.btnSmall, marginTop: 6 }, title: isWsDisabled ? zh.workspaceDisabledState : void 0, onClick: () => void toggleWsDisable(w.workspaceId, !isWsDisabled) }, isWsDisabled ? `\u{1F513} ${zh.enableWorkspace}` : `\u23F8 ${zh.disableWorkspace}`)
          );
        }),
        h(
          "div",
          { style: { ...styles.row, marginTop: 6 } },
          h("button", { type: "button", style: { ...styles.btn, ...styles.btnPrimary }, disabled: selectedWs.length < 2, onClick: async () => {
            await run("connectWorkspaces", { workspaceIds: selectedWs }, zh.connectDone);
            setSelectedWs([]);
          } }, `${zh.connect}${selectedWs.length > 0 ? ` (${selectedWs.length} ${zh.selected})` : ""}`)
        )
      ),
      h(
        "div",
        { style: styles.section },
        h("div", { style: { fontWeight: 600, margin: "6px 0" } }, zh.migrations),
        migrations.length === 0 ? h("div", { style: styles.meta }, zh.noMigrations) : migrations.map((m) => h("div", { key: m.id, style: styles.meta }, `${m.kind} \xB7 ${m.state}${m.error ? ` \xB7 ${zh.failed}: ${m.error}` : ""} \xB7 #${m.id}`))
      )
    )
  );
}
function toggleChipStyle(disabled) {
  return {
    display: "inline-flex",
    alignItems: "center",
    gap: 3,
    height: 24,
    padding: "0 9px",
    borderRadius: 999,
    fontSize: 11.5,
    cursor: "pointer",
    whiteSpace: "nowrap",
    fontWeight: disabled ? 600 : 400,
    border: `1px solid ${disabled ? "transparent" : colors.border}`,
    color: disabled ? "#fff" : colors.secondary,
    background: disabled ? colors.danger : "transparent",
    transition: "background-color 120ms ease, color 120ms ease, border-color 120ms ease"
  };
}
async function insertQuoteText(inputActions, text, _copyToClipboard) {
  if (!inputActions) return false;
  try {
    if (typeof inputActions.insertQuote === "function") {
      const ok = inputActions.insertQuote(text);
      if (ok) return true;
    }
    if (typeof inputActions.captureInsertion === "function" && typeof inputActions.insertText === "function") {
      const span = inputActions.captureInsertion();
      const ok = await inputActions.insertText(`
${text}`, span);
      if (ok) return true;
    }
  } catch {
  }
  return false;
}
function timeAgo(ts) {
  const diff = Date.now() - ts;
  if (diff < 6e4) return "\u521A\u521A";
  if (diff < 36e5) return `${Math.floor(diff / 6e4)} \u5206\u949F\u524D`;
  if (diff < 864e5) return `${Math.floor(diff / 36e5)} \u5C0F\u65F6\u524D`;
  if (diff < 30 * 864e5) return `${Math.floor(diff / 864e5)} \u5929\u524D`;
  return new Date(ts).toLocaleDateString("zh-CN");
}

// src/client/HeaderAction.tsx
var React2 = __toESM(require("react"), 1);
function BoardIcon() {
  return React2.createElement(
    "svg",
    { width: 16, height: 16, viewBox: "0 0 16 16", fill: "none", "aria-hidden": true },
    React2.createElement("rect", { x: 1.5, y: 2, width: 3.6, height: 12, rx: 1, stroke: "currentColor", strokeWidth: 1.3 }),
    React2.createElement("rect", { x: 6.2, y: 2, width: 3.6, height: 7, rx: 1, stroke: "currentColor", strokeWidth: 1.3 }),
    React2.createElement("rect", { x: 10.9, y: 2, width: 3.6, height: 9.5, rx: 1, stroke: "currentColor", strokeWidth: 1.3 })
  );
}
function HeaderAction(props) {
  return React2.createElement(
    "button",
    {
      type: "button",
      className: "wugu-header-action wugu-btn-icon",
      title: "\u770B\u677F",
      "aria-label": "\u6253\u5F00\u770B\u677F",
      onClick: props.onClick,
      style: {
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        gap: 4,
        height: 28,
        padding: "0 8px",
        borderRadius: 8,
        border: "1px solid transparent",
        background: "transparent",
        color: "var(--dsw-alias-label-secondary)",
        cursor: "pointer",
        fontSize: 13
      }
    },
    React2.createElement(BoardIcon)
  );
}

// src/client/types.ts
var TAB_KIND = "wuguBoard";
var TAB_ID = "dsh-wugu-board/board";

// src/client.ts
var name = "dsh-wugu-board";
var inject = ["slots", "sidebarRight", "sidebarRightTabs", "sessions", "workspaces"];
function apply(ctx) {
  ctx.effect(() => ctx.sidebarRightTabs.register({
    id: TAB_ID,
    kind: TAB_KIND,
    priority: "builtin",
    title: () => "\u770B\u677F"
  }), "wugu-board: tab kind");
  ctx.slots.inject("sidebar.right.pane.tab", () => ctx.slots.register({
    name: "sidebar.right.pane.tab",
    key: TAB_ID,
    inject: () => ({
      api: (action, payload) => callApi(ctx, action, payload),
      copyToClipboard: (text) => copyText(text)
    })
  }, BoardPanel));
  ctx.slots.inject("sidebar.right.pane.tab.title", () => ctx.slots.register({
    name: "sidebar.right.pane.tab.title",
    key: TAB_ID,
    inject: () => ({})
  }, BoardTitle));
  ctx.slots.inject("conversation.session.header.utilities", () => ctx.slots.register({
    name: "conversation.session.header.utilities",
    id: "wugu-board",
    order: -5,
    inject: (sessionId) => ({
      onClick: () => ctx.sidebarRight.openTab(TAB_KIND, { params: { sessionId } })
    })
  }, HeaderAction));
}
function BoardTitle(props) {
  const _ = props;
  return React3.createElement("span", { className: "wugu-tab-title" }, "\u770B\u677F");
}
async function callApi(_ctx, action, payload) {
  const res = await fetch("api/wugu.board", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action, payload: payload ?? {} })
  });
  let data;
  try {
    data = await res.json();
  } catch {
    return { ok: false, error: { code: "internal", message: `HTTP ${res.status}` } };
  }
  return data;
}
async function copyText(text) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}
var client_default = { name, inject, apply };
    return module.exports;
  }
});
//# sourceMappingURL=client.js.map
