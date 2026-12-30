# dsh-wugu-board

> DeepSeek Harness（DSH）的跨会话 / 跨工作区共享看板插件。**v0.1 已实现（Host + Web 客户端 + 测试）；headless 真实启动已验证插件加载（guide + 5 个 wugu_* 工具出现在会话），Web UI 与在线工具调用待重启 DSH web 后验证。**

会话彼此是孤岛：在一个会话里谈过的进展、定下的决议、发现的问题、读过的项目背景，另一个会话不知道，只能重新读取或再问一遍。dsh-wugu-board 把这些值得共享的信息放进持久化看板，让同一工作区、以及跨工作区（连接看板或共享板）的会话共享同一份信息：看板 UI 在会话右侧栏，AI 通过 `wugu_*` 工具读写，**看板信息默认不进入会话上下文**，只在被用户手工引用、或关键词命中当前消息（懒注入）时加入。

## 设计方案

完整方案见 [docs/设计方案.md](docs/设计方案.md)（v0.4 草案）。存储已定为**双 SQLite**（项目工作区内 SQLite + 全局 SQLite，不使用 md）；历史 md 方案讨论留档于 [docs/存储位置与MD方案讨论.md](docs/存储位置与MD方案讨论.md)（已决议不采用）。

### 要点速览

- **定位**：会话间的共享信息板（进行中的工作 / 接下来要做的工作 / 发现但未解决的问题 / 已定决议），**不是任务认领或派发工具**——没有负责人、认领、软锁。
- **存储（已定：双 SQLite，不使用 md）**：
  - **项目库**（每个工作区一份）：`<cwd>/.dsh-wugu-board/board.sqlite`，存本工作区未连接时 primary 主看板的条目；`.gitignore` 只写在该目录内（`*.sqlite*`），不改写项目根目录的 `.gitignore`。
  - **全局库**（一个）：`$DSH_HOME/storages/wugu-board/global.sqlite`，存板注册/路由、shared 共享板与连接共板的条目、关系（workspaces / workspace_boards）、运行态（events、delivered、置顶游标、migrations）。
  - 每个条目只在一个库（按 `boards.location` 路由）；连接/断开/单成员回归是跨库迁移，用全局 `migrations` 日志幂等恢复；项目库写条目同时写 `outbox`，relay 到全局 `events`。两库都 `node:sqlite` + WAL + `busy_timeout`。
- **板模型**：
  - 每个 DSH 工作区懒创建一块**主看板（primary）**，是会话工具的默认读写目标；
  - 用户手动创建**共享板（shared）**，并手动指定哪些工作区使用它（一个工作区可指定多块，一块共享板可指定给多个工作区），未指定前对该工作区不可见；
  - 用户手动把多个工作区的**看板连接**在一起：合并条目、来源标签保留，作为一块看板共享数据；断开时默认把 `created_workspace = 该工作区` 的条目迁回新主看板，其余留原共板（已确认）。
  - 板结构管理（建板、指定、连接/断开、归档）只由用户在 UI 操作，模型只能读写当前工作区可用板里的条目。
- **条目**：`category` 为 `work`（`todo` 接下来要做 / `doing` 正在进行 / `done`）、`issue`（`open` → `resolved`）、`decision`（`decided` → `superseded`）；`id` 形如 `KB-a1b2`；支持 `tags` 关键词、**置顶**、归档/恢复、来源工作区/会话；无认领字段。
- **置顶**：置顶条目固定显示在右侧栏面板顶部，用于提示重要决议与一键快速引用；置顶条目**不自动注入**正文，仅在懒注入命中时加权。**置顶条目新增/变更时**（用户确认），向当前工作区可用板内（含共享板/连接组）的活跃会话下一轮注入一条极短的“置顶有更新”提示（只有数量和 id、无正文）；每会话游标去重、新会话不补历史、取消置顶/归档不提示、不唤醒空闲会话。
- **省 token（核心）**：
  - 静态 `wugu-board:guide` 放 system prompt（恒定文本，不破坏 KV 缓存）；不列板名/条目；
  - **没有**首轮/压缩后的看板全量快照，不把板列表/置顶条目列表/统计注入会话；唯一例外是 4.4 的置顶变更极短提示（不含正文）；
  - **手工引用**：右侧栏条目的“引用”按钮把 `[看板 #KB-a1b2] 标题` 插入当前会话输入框草稿；发送后该轮注入该条目详情（上限可配）；
  - **懒注入**：对齐 meow-memory——首轮不命中、从第二条真实用户消息起按 `tags`/标题做关键词命中，top-K（默认 2）注入精简摘要，按会话去重，压缩后清空去重；归档/终态/子代理不参与；未引用且未命中的看板信息不加入会话。
- **工具（5 个）**：`wugu_boards`（列当前工作区可用板）、`wugu_read`、`wugu_add`、`wugu_update`（含置顶切换）、`wugu_archive`（归档/恢复条目）。
- **UI**：仅右侧栏。会话头部右上角“更多操作”按钮左侧注册看板按钮（`conversation.session.header.utilities`）；点击用 `ctx.sidebarRight.openTab(...)` 打开右侧栏“看板”标签（`sidebar.right.pane.tab` + `.title`）；面板按当前会话所属工作区切换主看板/已指定共享板，含置顶区、分组列表、新建/编辑/详情/引用/归档，以及“管理”视图（共享板创建与工作区指定、工作区看板连接/断开）。无左侧栏入口、无 composer dock。
- **暂时禁用**：右侧栏看板面板顶部有两个开关——「⏸ 暂时禁用当前工作区」与「⏸ 暂时禁用当前对话」。禁用只影响**是否把看板加入会话上下文**（懒注入、置顶变更提示、手工引用解析全部停止；面板仍可浏览与管理，工具调用会返回禁用提示）；数据不删除，可随时恢复。禁用状态存全局库 `meta`（跨进程、重启后有效）；工作区级禁用覆盖该工作区全部会话（优先于会话级），会话级只影响当前对话；恢复后清空该会话去重与置顶游标，不补发禁用期间的提示。
- **与 meow-memory 的关系**：互补独立——meow-memory 存长期记忆（按工作区、项目内，实际也是 SQLite），dsh-wugu-board 存会话间共享的工作信息（项目库 + 全局库、跨工作区）；数据与工具前缀（`wugu_*` vs `memory_*`）独立。
- **命名**：项目名 `wugu-board`；项目文件夹名与插件名 `dsh-wugu-board`；工具 `wugu_*`；guide section `wugu-board:guide`。

## 状态

- [x] 设计方案 v0.2（已按反馈修订：去认领、手动共享板指定、看板连接、置顶、右侧栏、手工引用+懒注入）
- [x] v0.3：用户确认三项决定（断开默认按来源迁回；置顶不自动注入但变更时极短提示；板结构管理仅用户 UI）并写入方案
- [x] v0.4：用户确定存储为**项目工作区内 SQLite + 全局 SQLite（不使用 md）**，项目命名 `wugu-board`、文件夹/插件名 `dsh-wugu-board`；双库架构写入方案第 3 节
- [x] v0.1 实现：Host（双库/服务/迁移/relay/5 工具/guide/引用+懒注入+置顶提示/HTTP API）+ Web 客户端（右侧栏面板、管理视图、头部按钮）+ 本地 4 套测试全过
- [x] 用 headless profile 真实 boot 验证：插件成功加载，会话系统提示含 `wugu-board:guide`，工具清单出现全部 5 个 `wugu_*` 工具（无报错）
- [ ] 重启当前 DSH web 进程后在浏览器验证右侧栏 UI 与在线工具调用（当前运行进程启动早于插件安装，且无 HMR，不会自动加载新 bundle）

## 安装与配置

- 插件以本地 bundle 方式接入 profile：在 profile 的 `package.json` 的 `dsh.profile.bundles` 与 `dependencies` 中各加入 `dsh-wugu-board`（`link:` 指向本目录），并在 `node_modules` 建同名目录联接（Junction）。
- 接入后**需要重启 DSH**（profile 的 bundle 层在启动时合成，加入新插件后不会自动热生效）。
- 可选配置项见 `docs/设计方案.md` 6.5 节：`projectDirName`、`globalDbPath`、`lazyInject.*`、`pinnedNotices.*`、`quote.*`、`refresh.*`、`boards.maxPinned`。
- 开发：`npm test`（依次构建并跑 `tests/run.mjs`、`tests/inject.mjs`、`tests/tools.mjs`、`tests/tools-register.mjs`）。
