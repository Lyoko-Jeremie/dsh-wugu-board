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
  delete: "\u5F52\u6863",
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
  disabledWorkspaceBadge: "\u5F53\u524D\u5DE5\u4F5C\u533A\u770B\u677F\u5DF2\u6682\u65F6\u7981\u7528",
  disabledSessionBadge: "\u5F53\u524D\u5BF9\u8BDD\u770B\u677F\u5DF2\u6682\u65F6\u7981\u7528",
  disabledNote: "\u770B\u677F\u6570\u636E\u4E0D\u4F1A\u5220\u9664\uFF1B\u7981\u7528\u671F\u95F4\u4E0D\u6CE8\u5165\u4EFB\u4F55\u770B\u677F\u4FE1\u606F\uFF0C\u4E5F\u4E0D\u89E3\u6790\u770B\u677F\u5F15\u7528\uFF08\u624B\u52A8\u5F15\u7528\u65E0\u6548\uFF09\u3002",
  workspaceDisabledOn: "\u5DF2\u6682\u65F6\u7981\u7528\u5F53\u524D\u5DE5\u4F5C\u533A\u7684\u770B\u677F",
  workspaceEnabledOn: "\u5DF2\u6062\u590D\u5F53\u524D\u5DE5\u4F5C\u533A\u7684\u770B\u677F",
  sessionDisabledOn: "\u5DF2\u6682\u65F6\u7981\u7528\u5F53\u524D\u5BF9\u8BDD\u7684\u770B\u677F",
  sessionEnabledOn: "\u5DF2\u6062\u590D\u5F53\u524D\u5BF9\u8BDD\u7684\u770B\u677F",
  workspaceDisabledState: "\u5DF2\u7981\u7528\uFF08\u5DE5\u4F5C\u533A\uFF09",
  sessionDisabledState: "\u5DF2\u7981\u7528\uFF08\u5BF9\u8BDD\uFF09",
  notDisabledState: "\u672A\u7981\u7528"
};

// src/client/BoardPanel.tsx
var { useState, useEffect, useRef, useMemo, useCallback } = React;
var h = React.createElement;
var STATUS_LABEL = {
  todo: "\u5F85\u529E",
  doing: "\u8FDB\u884C\u4E2D",
  done: "\u5DF2\u5B8C\u6210",
  open: "\u672A\u89E3\u51B3",
  resolved: "\u5DF2\u89E3\u51B3",
  decided: "\u5DF2\u51B3\u5B9A",
  superseded: "\u5DF2\u4F5C\u5E9F"
};
var STATUS_ORDER = {
  work: ["doing", "todo", "done"],
  issue: ["open", "resolved"],
  decision: ["decided", "superseded"]
};
var TERMINAL = /* @__PURE__ */ new Set(["done", "resolved", "superseded"]);
var colors = {
  label: "var(--dsw-alias-label-primary)",
  secondary: "var(--dsw-alias-label-secondary)",
  tertiary: "var(--dsw-alias-label-tertiary)",
  border: "var(--dsw-alias-border-l3, var(--dsw-alias-border-l2, #0003))",
  bgSoft: "var(--dsw-alias-interactive-bg-hover, #8881)",
  accent: "var(--dsw-alias-state-business-primary, #3b82f6)",
  danger: "var(--dsw-alias-state-error-primary, #ef4444)",
  radius: "var(--dsw-radius-md, 8px)"
};
var styles = {
  root: { display: "flex", flexDirection: "column", height: "100%", minHeight: 0, color: colors.label, fontSize: 13, lineHeight: 1.5 },
  topbar: { display: "flex", alignItems: "center", gap: 6, padding: "10px 12px 6px", flexShrink: 0 },
  select: { flex: 1, minWidth: 0, height: 30, padding: "0 8px", borderRadius: 8, border: `1px solid ${colors.border}`, background: "transparent", color: colors.label, fontSize: 13 },
  btn: { display: "inline-flex", alignItems: "center", justifyContent: "center", height: 28, padding: "0 10px", borderRadius: 8, border: `1px solid ${colors.border}`, background: "transparent", color: colors.label, cursor: "pointer", fontSize: 12.5, whiteSpace: "nowrap" },
  btnPrimary: { background: colors.accent, borderColor: colors.accent, color: "#fff" },
  btnSmall: { height: 24, padding: "0 8px", fontSize: 12 },
  input: { width: "100%", boxSizing: "border-box", height: 30, padding: "0 8px", borderRadius: 8, border: `1px solid ${colors.border}`, background: "transparent", color: colors.label, fontSize: 13 },
  textarea: { width: "100%", boxSizing: "border-box", minHeight: 120, padding: "6px 8px", borderRadius: 8, border: `1px solid ${colors.border}`, background: "transparent", color: colors.label, fontSize: 13, fontFamily: "inherit", resize: "vertical" },
  scroll: { flex: 1, minHeight: 0, overflowY: "auto", padding: "0 12px 16px" },
  pinnedWrap: { flexShrink: 0, margin: "0 12px", padding: "8px 10px", borderRadius: 10, border: `1px solid ${colors.border}`, background: colors.bgSoft, maxHeight: "34vh", overflowY: "auto" },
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
  // 暂时禁用区：紧凑的一行开关与一行状态
  disableBar: { display: "flex", alignItems: "center", gap: 4, flexShrink: 0, padding: "0 12px 6px", flexWrap: "wrap" },
  disabledBadge: { display: "flex", alignItems: "center", gap: 6, flexShrink: 0, margin: "0 12px 6px", padding: "6px 10px", borderRadius: 10, border: `1px solid ${colors.danger}`, color: colors.danger, fontSize: 12 }
};
var CATEGORY_LABEL = { work: "\u5DE5\u4F5C", issue: "\u95EE\u9898", decision: "\u51B3\u8BAE" };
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
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [info, setInfo] = useState(null);
  const [query, setQuery] = useState("");
  const [catFilter, setCatFilter] = useState("");
  const [showTerminal, setShowTerminal] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [editing, setEditing] = useState(null);
  const [view, setView] = useState("board");
  const [disabledState, setDisabledState] = useState({ workspaceDisabled: false, sessionDisabled: false, disabled: false, scope: null });
  const seqRef = useRef(0);
  const boardIdRef = useRef("");
  boardIdRef.current = boardId;
  const flash = useCallback((msg) => {
    setInfo(msg);
    if (msg) setTimeout(() => setInfo((cur) => cur === msg ? null : cur), 2500);
  }, []);
  const loadBoards = useCallback(async (ws) => {
    const res = await api("boards", { workspaceHint: ws });
    if (!res.ok) {
      setError(res.error?.message ?? zh.error);
      return;
    }
    const list = res.value.boards ?? [];
    setBoards(list);
    setBoardId((cur) => {
      if (cur && list.some((b) => b.id === cur)) return cur;
      return list[0]?.id ?? "";
    });
  }, [api]);
  const loadItems = useCallback(async (ws, bid) => {
    if (!bid) {
      setItems([]);
      return;
    }
    setLoading(true);
    try {
      const res = await api("boardItems", { workspaceHint: ws, boardId: bid });
      if (res.ok) setItems(res.value.items ?? []);
      else setError(res.error?.message ?? zh.error);
    } finally {
      setLoading(false);
    }
  }, [api]);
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
  useEffect(() => {
    if (!workspaceHint || !boardId) return;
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
        if ((events ?? []).length > 0) {
          void loadBoards(workspaceHint);
          if (boardIdRef.current) void loadItems(workspaceHint, boardIdRef.current);
        }
      } catch {
      }
    }, 5e3);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [workspaceHint, api, loadBoards, loadItems]);
  const activeBoard = boards.find((b) => b.id === boardId);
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
  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = items.filter((it) => {
      if (it.archivedAt !== null && !showArchived) return false;
      if (it.archivedAt === null && TERMINAL.has(it.status) && !showTerminal) return false;
      if (catFilter && it.category !== catFilter) return false;
      if (q) {
        const hay = `${it.title}
${it.body}
${it.tags.join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    const pinned = list.filter((it) => it.pinnedAt !== null && it.archivedAt === null);
    const byStatus = { todo: [], doing: [], open: [], decided: [], done: [], resolved: [], superseded: [] };
    for (const it of list) {
      if (it.archivedAt !== null) continue;
      if (TERMINAL.has(it.status)) {
        if (showTerminal) byStatus[it.status].push(it);
        continue;
      }
      byStatus[it.status]?.push(it);
    }
    const archived = list.filter((it) => it.archivedAt !== null);
    return { pinned, byStatus, archived };
  }, [items, query, catFilter, showTerminal, showArchived]);
  if (view === "manage") {
    return h(
      "div",
      { style: styles.root, className: "wugu-panel wugu-panel-manage" },
      h(ManageView, { api, workspaceHint: workspaceHint ?? "", onBack: () => {
        setView("board");
        if (workspaceHint) {
          void loadBoards(workspaceHint);
          if (boardIdRef.current) void loadItems(workspaceHint, boardIdRef.current);
        }
      } })
    );
  }
  return h(
    "div",
    { style: styles.root, className: "wugu-panel" },
    h(
      "div",
      { style: styles.topbar },
      h("select", {
        style: styles.select,
        value: boardId,
        "aria-label": zh.board,
        onChange: (e) => setBoardId(e.target.value)
      }, boards.map((b) => h("option", { key: b.id, value: b.id }, `${b.kind === "shared" ? "\u5171\u4EAB \xB7 " : b.kind === "primary" && b.memberWorkspaceIds.length > 1 ? "\u5171\u677F \xB7 " : ""}${b.name}`))),
      h("button", { type: "button", style: styles.btn, onClick: () => setView("manage") }, zh.manage)
    ),
    error ? h("div", { style: { ...styles.error, padding: "0 12px" } }, error, " ", h("button", { type: "button", style: { ...styles.btn, ...styles.btnSmall }, onClick: () => setError(null) }, "\xD7")) : null,
    info ? h("div", { style: { ...styles.ok, padding: "0 12px" } }, info) : null,
    // 暂时禁用开关：一行两个紧凑开关（工作区 / 对话），短文字 + 颜色区分：
    // 未禁用 → 中性灰；已禁用 → 红色底（点一下恢复，变回中性）
    h(
      "div",
      { style: styles.disableBar, className: "wugu-disable-bar" },
      h("button", {
        type: "button",
        style: toggleChipStyle(disabledState.workspaceDisabled),
        title: disabledState.workspaceDisabled ? zh.enableWorkspace : zh.disableWorkspace,
        "aria-pressed": disabledState.workspaceDisabled,
        onClick: () => void toggleDisable("workspace", !disabledState.workspaceDisabled)
      }, disabledState.workspaceDisabled ? `\u{1F513} ${zh.toggleWorkspaceOff}` : `\u23F8 ${zh.toggleWorkspaceOn}`),
      h("button", {
        type: "button",
        style: toggleChipStyle(disabledState.sessionDisabled),
        title: disabledState.sessionDisabled ? zh.enableSession : zh.disableSession,
        "aria-pressed": disabledState.sessionDisabled,
        onClick: () => void toggleDisable("session", !disabledState.sessionDisabled)
      }, disabledState.sessionDisabled ? `\u{1F513} ${zh.toggleSessionOff}` : `\u23F8 ${zh.toggleSessionOn}`)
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
      h("div", { style: { ...styles.groupTitle, margin: "0 0 6px" } }, `\u{1F4CC} ${zh.pinned} (${groups.pinned.length})`),
      groups.pinned.length === 0 ? h("div", { style: { fontSize: 12, color: colors.tertiary } }, zh.noPinned) : groups.pinned.map((it) => h(PinnedCard, {
        key: `pin:${it.id}`,
        item: it,
        onQuote: quoteItem,
        onOpen: () => setEditing(it),
        onStatus: (status) => changeStatus(it, status)
      }))
    ),
    h(
      "div",
      { style: { display: "flex", gap: 6, padding: "8px 12px 6px", alignItems: "center" } },
      h("input", { style: { ...styles.input, flex: 1 }, placeholder: zh.search, value: query, onChange: (e) => setQuery(e.target.value) }),
      h(
        "select",
        { style: { ...styles.select, flex: "none", width: 88 }, value: catFilter, onChange: (e) => setCatFilter(e.target.value) },
        h("option", { value: "" }, zh.filterAll),
        h("option", { value: "work" }, zh.work),
        h("option", { value: "issue" }, zh.issue),
        h("option", { value: "decision" }, zh.decision)
      )
    ),
    h(
      "div",
      { style: { padding: "0 12px 6px" } },
      h("button", { type: "button", style: { ...styles.btn, ...styles.btnPrimary, width: "100%" }, onClick: () => setEditing("new") }, zh.newItem)
    ),
    editing !== null ? h(ItemForm, {
      key: editing === "new" ? "new" : `${editing.id}:${editing.version}`,
      item: editing === "new" ? null : editing,
      boards,
      defaultBoardId: boardId,
      onCancel: () => setEditing(null),
      onSubmit: async (payload) => {
        if (!workspaceHint) return false;
        if (editing === "new") {
          const res = await api("addItem", { workspaceHint, sessionId, ...payload });
          if (!res.ok) {
            setError(res.error?.message ?? zh.error);
            return false;
          }
        } else {
          const res = await api("updateItem", { workspaceHint, sessionId, id: editing.id, version: editing.version, ...payload });
          if (!res.ok) {
            if (res.error?.code === "conflict") {
              setError(zh.conflict);
              if (res.error.latest) {
                if (res.error.latest.boardId !== boardIdRef.current) setBoardId(res.error.latest.boardId);
              }
              return false;
            }
            setError(res.error?.message ?? zh.error);
            return false;
          }
        }
        setEditing(null);
        flash(zh.saved);
        await loadBoards(workspaceHint);
        if (boardIdRef.current) await loadItems(workspaceHint, boardIdRef.current);
        return true;
      }
    }) : null,
    h(
      "div",
      { style: styles.scroll },
      loading && items.length === 0 ? h("div", { style: styles.empty }, zh.loading) : groups.pinned.length === 0 && Object.values(groups.byStatus).every((a) => a.length === 0) && groups.archived.length === 0 ? h("div", { style: styles.empty }, h("div", null, zh.empty), h("div", { style: { marginTop: 6 } }, zh.emptyHint)) : h(
        React.Fragment,
        null,
        renderGroup("doing", "\u8FDB\u884C\u4E2D", groups.byStatus.doing ?? []),
        renderGroup("todo", "\u5F85\u529E", groups.byStatus.todo ?? []),
        renderGroup("open", "\u672A\u89E3\u51B3", groups.byStatus.open ?? []),
        renderGroup("decided", "\u5DF2\u51B3\u5B9A", groups.byStatus.decided ?? []),
        h(
          "div",
          { style: styles.groupTitle },
          h(
            "button",
            { type: "button", style: { ...styles.btn, ...styles.btnSmall, border: "none", padding: 0 }, onClick: () => setShowTerminal((v) => !v) },
            `${showTerminal ? "\u25BE" : "\u25B8"} ${zh.terminal} (${(groups.byStatus.done?.length ?? 0) + (groups.byStatus.resolved?.length ?? 0) + (groups.byStatus.superseded?.length ?? 0)})`
          )
        ),
        showTerminal ? h(
          React.Fragment,
          null,
          renderGroup("done", "\u5DF2\u5B8C\u6210", groups.byStatus.done ?? []),
          renderGroup("resolved", "\u5DF2\u89E3\u51B3", groups.byStatus.resolved ?? []),
          renderGroup("superseded", "\u5DF2\u4F5C\u5E9F", groups.byStatus.superseded ?? [])
        ) : null,
        h(
          "div",
          { style: styles.groupTitle },
          h(
            "button",
            { type: "button", style: { ...styles.btn, ...styles.btnSmall, border: "none", padding: 0 }, onClick: () => setShowArchived((v) => !v) },
            `${showArchived ? "\u25BE" : "\u25B8"} ${zh.archived} (${groups.archived.length})`
          )
        ),
        showArchived ? groups.archived.map((it) => renderCard(it)) : null
      )
    )
  );
  function renderGroup(status, label, list) {
    if (list.length === 0) return null;
    return h(
      "div",
      { key: status },
      h("div", { style: styles.groupTitle }, `${label} (${list.length})`),
      list.map((it) => renderCard(it))
    );
  }
  function renderCard(it) {
    return h(Card, {
      key: `${it.id}:${it.version}`,
      item: it,
      onQuote: (x) => void quoteItem(x),
      onEdit: (x) => setEditing(x),
      onArchive: (x) => void archive(x, x.archivedAt === null),
      onStatus: (x, status) => void changeStatus(x, status)
    });
  }
  async function changeStatus(it, status) {
    if (!workspaceHint) return;
    const res = await api("updateItem", { workspaceHint, sessionId, id: it.id, status, version: it.version });
    if (!res.ok) {
      if (res.error?.code === "conflict") {
        setError(zh.conflict);
      } else setError(res.error?.message ?? zh.error);
    }
    await loadBoards(workspaceHint);
    if (boardIdRef.current) await loadItems(workspaceHint, boardIdRef.current);
  }
  async function archive(it, restore) {
    if (!workspaceHint) return;
    const res = await api("archiveItem", { workspaceHint, sessionId, id: it.id, restore, version: it.version });
    if (!res.ok) setError(res.error?.message ?? zh.error);
    await loadBoards(workspaceHint);
    if (boardIdRef.current) await loadItems(workspaceHint, boardIdRef.current);
  }
}
function PinnedCard(props) {
  const { item } = props;
  return h(
    "div",
    { style: { display: "flex", alignItems: "center", gap: 6, padding: "3px 0" }, className: "wugu-pin-card" },
    h("span", { style: styles.badge }, CATEGORY_LABEL[item.category] ?? item.category),
    h("button", {
      type: "button",
      title: item.title,
      style: { flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", textAlign: "left", background: "transparent", border: "none", color: colors.label, cursor: "pointer", fontSize: 13, fontWeight: 600, padding: 0 },
      onClick: props.onOpen
    }, item.title),
    h("button", { type: "button", style: { ...styles.btn, ...styles.btnSmall }, onClick: () => props.onQuote(item), title: "\u5F15\u7528\u5230\u8F93\u5165\u6846" }, zh.quote)
  );
}
function Card(props) {
  const { item } = props;
  const [expanded, setExpanded] = useState(false);
  const summary = (item.body.split(/\r?\n/).find((l) => l.trim()) ?? "").slice(0, 120);
  const statuses = STATUS_ORDER[item.category] ?? [];
  return h(
    "div",
    { style: styles.card, className: "wugu-card" },
    h(
      "div",
      { style: { ...styles.row, alignItems: "flex-start" } },
      h("span", { style: styles.badge }, CATEGORY_LABEL[item.category] ?? item.category),
      h("span", { style: { ...styles.badge } }, STATUS_LABEL[item.status] ?? item.status),
      item.pinnedAt !== null ? h("span", { style: { ...styles.badge, borderColor: colors.accent, color: colors.accent } }, "\u{1F4CC}") : null,
      h("div", { style: { ...styles.cardTitle, flex: 1 }, onClick: () => setExpanded((v) => !v), role: "button" }, item.title)
    ),
    summary ? h("div", { style: { fontSize: 12, color: colors.secondary, marginTop: 4, wordBreak: "break-word" } }, summary) : null,
    expanded && item.body.trim() ? h("div", { style: { fontSize: 12.5, color: colors.label, whiteSpace: "pre-wrap", marginTop: 6, wordBreak: "break-word" } }, item.body) : null,
    item.tags.length > 0 ? h("div", { style: styles.tags }, item.tags.map((t) => h("span", { key: t, style: styles.tag }, t))) : null,
    h(
      "div",
      { style: styles.meta },
      `#${item.id} \xB7 \u6765\u6E90 ${(item.createdWorkspace ?? "\u2014").slice(0, 18)}${item.createdSession ? ` \xB7 \u4F1A\u8BDD ${item.createdSession.slice(0, 8)}` : ""} \xB7 ${timeAgo(item.updatedAt)} \xB7 v${item.version}`
    ),
    h(
      "div",
      { style: { ...styles.row, marginTop: 6, flexWrap: "wrap" } },
      h("button", { type: "button", style: { ...styles.btn, ...styles.btnSmall }, onClick: () => props.onQuote(item) }, zh.quote),
      h("button", { type: "button", style: { ...styles.btn, ...styles.btnSmall }, onClick: () => props.onEdit(item) }, zh.edit),
      item.archivedAt === null ? h("select", {
        "aria-label": zh.statusLabel,
        value: item.status,
        style: { ...styles.select, flex: "none", height: 24, fontSize: 12, width: "auto", padding: "0 4px" },
        onChange: (e) => props.onStatus(item, e.target.value)
      }, statuses.map((s) => h("option", { key: s, value: s }, STATUS_LABEL[s] ?? s))) : null,
      item.archivedAt !== null ? h("button", { type: "button", style: { ...styles.btn, ...styles.btnSmall }, onClick: () => props.onArchive(item) }, zh.restore) : h("button", { type: "button", style: { ...styles.btn, ...styles.btnSmall }, onClick: () => props.onArchive(item) }, zh.archive)
    )
  );
}
function ItemForm(props) {
  const { item } = props;
  const [category, setCategory] = useState(item?.category ?? "work");
  const [status, setStatus] = useState(item?.status ?? "todo");
  const [title, setTitle] = useState(item?.title ?? "");
  const [body, setBody] = useState(item?.body ?? "");
  const [tagsText, setTagsText] = useState((item?.tags ?? []).join(", "));
  const [pinned, setPinned] = useState(item?.pinnedAt !== null && item?.pinnedAt !== void 0);
  const [boardId, setBoardId] = useState(item?.boardId ?? props.defaultBoardId);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const statuses = STATUS_ORDER[category] ?? [];
  useEffect(() => {
    if (!statuses.includes(status)) setStatus(statuses[0] ?? "todo");
  }, [category]);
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
      const payload = { category, status, title, body, tags, pinned };
      if (item === null) payload.boardId = boardId;
      await props.onSubmit(payload);
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : String(ex));
    } finally {
      setBusy(false);
    }
  };
  return h(
    "form",
    { style: { ...styles.form, margin: "0 12px 8px", flexShrink: 0, maxHeight: "50vh", overflowY: "auto" }, onSubmit: submit, className: "wugu-form" },
    h("div", { style: { fontWeight: 600 } }, item === null ? zh.newItem.replace("\uFF0B ", "") : `${zh.edit} #${item.id}`),
    item === null ? h(
      "label",
      { style: styles.fieldLabel },
      zh.board,
      h(
        "select",
        { style: { ...styles.select, width: "100%", marginTop: 2 }, value: boardId, onChange: (e) => setBoardId(e.target.value) },
        props.boards.map((b) => h("option", { key: b.id, value: b.id }, b.name))
      )
    ) : null,
    h(
      "div",
      { style: { display: "flex", gap: 6 } },
      h(
        "label",
        { style: { ...styles.fieldLabel, flex: 1 } },
        zh.categoryLabel,
        h(
          "select",
          { style: { ...styles.select, width: "100%", marginTop: 2 }, value: category, onChange: (e) => setCategory(e.target.value) },
          h("option", { value: "work" }, zh.work),
          h("option", { value: "issue" }, zh.issue),
          h("option", { value: "decision" }, zh.decision)
        )
      ),
      h(
        "label",
        { style: { ...styles.fieldLabel, flex: 1 } },
        zh.statusLabel,
        h(
          "select",
          { style: { ...styles.select, width: "100%", marginTop: 2 }, value: status, onChange: (e) => setStatus(e.target.value) },
          statuses.map((s) => h("option", { key: s, value: s }, STATUS_LABEL[s] ?? s))
        )
      )
    ),
    h(
      "label",
      { style: styles.fieldLabel },
      zh.titleLabel,
      h("input", { style: { ...styles.input, marginTop: 2 }, value: title, maxLength: 200, onChange: (e) => setTitle(e.target.value), placeholder: "\u4E00\u53E5\u8BDD\u6807\u9898\uFF08\u2264200 \u5B57\uFF09" })
    ),
    h(
      "label",
      { style: styles.fieldLabel },
      zh.bodyLabel,
      h("textarea", { style: { ...styles.textarea, marginTop: 2 }, value: body, onChange: (e) => setBody(e.target.value), placeholder: "Markdown \u6B63\u6587\uFF1A\u8FDB\u5C55\u3001\u590D\u73B0\u6B65\u9AA4\u3001\u51B3\u8BAE\u7406\u7531\u2026" })
    ),
    h(
      "label",
      { style: styles.fieldLabel },
      zh.tagsLabel,
      h("input", { style: { ...styles.input, marginTop: 2 }, value: tagsText, onChange: (e) => setTagsText(e.target.value), placeholder: "\u9017\u53F7\u5206\u9694\uFF0C\u5982\uFF1A\u767B\u5F55, token, \u5237\u65B0" })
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
      { style: { ...styles.row, justifyContent: "flex-end" } },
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
      // ── 共享板 ──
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
              h("input", {
                type: "checkbox",
                disabled: s.board.archivedAt !== null,
                checked: s.assignedWorkspaceIds.includes(w.workspaceId),
                onChange: (e) => void run(e.target.checked ? "assignShared" : "unassignShared", { boardId: s.board.id, workspaceId: w.workspaceId }, zh.saved)
              }),
              h("span", { title: w.path }, `${w.title}\uFF08${w.path}\uFF09`)
            ))
          )
        ))
      ),
      // ── 工作区连接 ──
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
          h("button", {
            type: "button",
            style: { ...styles.btn, ...styles.btnPrimary },
            disabled: selectedWs.length < 2,
            onClick: async () => {
              await run("connectWorkspaces", { workspaceIds: selectedWs }, zh.connectDone);
              setSelectedWs([]);
            }
          }, `${zh.connect}${selectedWs.length > 0 ? ` (${selectedWs.length} ${zh.selected})` : ""}`)
        )
      ),
      // ── 迁移记录 ──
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
