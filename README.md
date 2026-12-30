# dsh-wugu-board（呜咕看板）

> DeepSeek Harness（DSH）的跨会话 / 跨工作区共享看板插件。中文名：**呜咕看板**。**v0.5.2 已实现（主题-多级子条目树：Host 双库 + Web 客户端 + 测试，含输入框 @ 看板补全）。**

会话彼此是孤岛：在一个会话里谈过的进展、定下的决议、发现的问题、读过的项目背景，另一个会话不知道，只能重新读取或再问一遍。dsh-wugu-board 把这些值得共享的信息放进持久化看板，让同一工作区、以及跨工作区（连接看板或共享板）的会话共享同一份信息：看板 UI 在会话右侧栏，AI 通过 `wugu_*` 工具读写，**看板信息默认不进入会话上下文**，只在被用户手工引用、或关键词命中当前消息（懒注入）时加入。

## 设计方案

- 当前版本设计：[docs/主题与子条目架构设计.md](docs/主题与子条目架构设计.md)（**v0.5，主题-多级子条目模型**，已按用户确认 C1–C22 定稿）。
- 历史基线：[docs/设计方案.md](docs/设计方案.md)（v0.4：双库、板模型、注入与 UI 基线；v0.1–v0.4 管的是平铺条目）。
- 存储已定为**双 SQLite**（项目工作区内 SQLite + 全局 SQLite，不使用 md）；历史 md 方案讨论留档于 [docs/存储位置与MD方案讨论.md](docs/存储位置与MD方案讨论.md)（已决议不采用）。

### 要点速览（v0.5）

- **定位**：会话间的共享信息板 + 任务进度追踪（主题-多级子条目），**不是任务认领或派发工具**——没有负责人、认领、软锁。
- **树模型**：
  - 每个条目是一个节点：`parentId=null` 是**主题（根）**，其余是**子条目**（可任意多级，不设层数上限）；同一看板内构成森林。
  - 任意一级子条目（含主题）可以是 **信息条目（`info`）** 或 **任务条目（`task`）**。任务状态 `todo → doing → done`，任意互切、**不级联**；信息条目没有状态。新子条目放在同级末尾。
  - 主题/父节点显示**子树进度**（自身+全部可见后代任务）；色彩标志：琥珀黄=子树还有未完成任务，绿=有任务且全部完成，无任务不显示。
  - **并发友好**：更新按字段分组（content/meta/status/pinned/place/visibility）做字段级版本校验，不同会话可并行改同一节点的不同字段；`append` 追加正文不丢内容；整行 `version` 仍做乐观锁；冲突返回 `latest` 与 `conflicts`。
  - **移动**：仅限同板；可换父、改同级顺序；根不能换父，子条目不能移到顶层，不能移入自身或后代（无环）；选中已置顶节点时它在兄弟中仍排最前。
  - **置顶相对父条目**：置顶的根排在主题列表之前；置顶的子条目排在其父的直接子条目最前；置顶条目统一显示在右侧栏顶部区。
  - **归档/恢复**：归档只写自身 `archived_at`，其后代被折叠（不可见、不可写）；恢复祖先时，曾被单独归档的后代保持归档；祖先归档期间恢复子节点报错。
  - **物理删除**：仅用户 UI 二次确认（`deletionPreview` 列出将删的全部节点）后执行，不可恢复；指向已删除节点的引用只显示「已删除」。
  - **变更历史 `history_log`**：记录添加/更新/状态/置顶/移动/归档/恢复/删除等所有操作，人工与 AI 都可翻页查询（`wugu_history` / UI 的 🕘 历史）。
- **存储（已定：双 SQLite，不使用 md）**：
  - **项目库**（每个工作区一份）：`<cwd>/.dsh-wugu-board/board.sqlite`，存本工作区未连接时 primary 主看板的节点；`.gitignore` 只写在该目录内（`*.sqlite*`），不改写项目根目录的 `.gitignore`。
  - **全局库**（一个）：`$DSH_HOME/storages/wugu-board/global.sqlite`，存板注册/路由、shared 共享板与连接共板的节点、关系（workspaces / workspace_boards）、运行态（events、delivered、置顶游标、migrations、history_log）。
  - 每个节点只在一个库（按 `boards.location` 路由）；连接/断开/单成员回归是跨库迁移，用全局 `migrations` 日志幂等恢复；项目库写节点同时写 `outbox`，relay 到全局 `events` / `history_log`。两库都 `node:sqlite` + WAL + `busy_timeout`。schema v2（`meta.schema_version=2`；v1 库不自动迁移）。
- **板模型**：
  - 每个 DSH 工作区懒创建一块**主看板（primary）**，是会话工具的默认读写目标；
  - 用户手动创建**共享板（shared）**，并手动指定哪些工作区使用它，未指定前对该工作区不可见；
  - 用户手动把多个工作区的**看板连接**在一起：合并节点、来源保留，作为一块看板共享数据；断开时默认把 `created_workspace = 该工作区` 的节点迁回新主看板，其余留原共板；
  - 板结构管理（建板、指定、连接/断开、归档）与物理删除只由用户在 UI 操作，模型只能读写当前工作区可用板里的节点。
- **注入（省 token）**：
  - 静态 `wugu-board:guide` 放 system prompt（恒定文本）；没有全量快照、不列板列表/统计。
  - **手工引用** `[看板 #KB-xxxxxx]`：注入该节点详情（类型/状态、路径、标签、版本、子树进度、正文）或主题详情（标题/路径/条目数/正文）；整板引用给可见置顶摘要。
  - **懒注入**：从第二条真实用户消息起按 `tags`/标题/正文关键词命中，每个主题至多一条；命中主题给类型、条目数、进度与正文（≤`maxChars`，默认 200），命中子条目给路径与正文；按会话去重、压缩后清空；禁用或 subagent 跳过。
  - **置顶变更提示**：置顶条目新增/内容变更/其置顶子树内后代变更时，在受影响会话下一轮注入极短提示（只有 id，无正文）；每会话游标去重、新会话不补历史、取消置顶/归档不提示。
- **工具（10 个）**：`wugu_boards`、`wugu_read`、`wugu_children`（分页列出直接子条目）、`wugu_add`、`wugu_update`、`wugu_status`、`wugu_pin`、`wugu_move`、`wugu_archive`、`wugu_history`。
- **UI**：仅右侧栏。会话头部右上角“更多操作”按钮左侧注册看板按钮；打开右侧栏“看板”标签。面板为树视图：主题根 → 逐级子条目（可折叠/展开、分页加载子条目），**每个条目行显示子条目数量徽标「N 子条目」**（直接子条目数、含归档修剪后的可见计数；悬停可看全部后代数）、类型徽章（信息/任务）、任务状态胶囊、子树任务进度点（琥珀黄=还有未完成任务，绿=全部完成）；内联 `＋子条目`、状态下拉切换、置顶、移动、归档/恢复、删除（二次确认）、🕘 历史分页、编辑（全文/追加）、引用；顶部保留板切换、置顶区、管理入口（共享板/工作区连接/迁移记录）。**暂时禁用**两个紧凑开关：「工作区」「对话」（禁用后红底白字显示「恢复工作区」「恢复对话」，提示“数据保留，暂不注入。”）。样式集中在 `src/client/BoardCss.ts`（启动时注入一次 `<style data-wugu-board-css>`，类名全部 `.wugu-*` 前缀，使用 DSH 主题变量适配深浅色）。
- **输入框 @ 自动补全（v0.5.2）**：DSH 的输入框补全只支持 `/` 与 `@` 两个触发符，看板补全注册为 `@` 下的独立触发源（name=`wugu-board`），与内置的「文件与文件夹 / 对话」共存不冲突。语法：`@kb`（全部可见条目）、`@kb 关键词` / `@kb#关键词`（匹配标题/正文/标签/路径/id）、`@kb:状态`（todo/doing/done 或 待办/进行中/已完成，仅任务）、`@kb@板名`（按板名/板 id 过滤）、`@kb:`（列出看板，选中插入整板引用）、`@#kb…` 等价 `@kb…`；修饰符可任意组合（`@kb@板名:done 关键词`）。候选排序：置顶优先 → 标题匹配度 → 更新时间，最多 30 条。选中插入纯文本 `[看板 #KB-xxxxxx] 标题`（整板为 `[看板 @B-xxxxxx] 板名`），由 Host 的 pre-step 引用解析在发送时注入快照；只读且工作区/会话被禁用时不提供候选。实现见 `src/client/boardTrigger.ts`。
- **命名**：项目名 `wugu-board`；项目文件夹名与插件名 `dsh-wugu-board`；工具 `wugu_*`；guide section `wugu-board:guide`。

## 状态

- [x] 设计方案 v0.2–v0.4（去认领、手动共享板指定、看板连接、置顶、右侧栏、手工引用+懒注入、双 SQLite）
- [x] v0.1 实现：Host（双库/服务/迁移/relay/5 工具/guide/引用+懒注入+置顶提示/HTTP API）+ Web 客户端（右侧栏面板、管理视图、头部按钮）；暂时禁用开关
- [x] headless profile 真实 boot 验证：插件加载，系统提示含 `wugu-board:guide`
- [x] v0.5 设计（主题-多级子条目）定稿：C1–C22 已确认
- [x] v0.5 实现：schema v2 树模型（`nodes.ts` WuguBoardCore）+ 10 工具 + 新注入 + 树视图 UI；本地测试 `run 9/9`、`inject 10/10`、`tools 5/5`、`tools-register`、`tree 17/17` 全过（`npm test`）
- [x] 浏览器（Firefox BiDi）实机验证 v0.5 右侧栏 UI：树展开/折叠、置顶区、新建表单（取消/保存靠右、类型默认信息）、历史面板、管理视图
- [x] v0.5.1 UI 改版：每条节点显示「N 子条目」徽标（直接子条目数，后端派生 `tree.direct`）+ 任务进度点（琥珀/绿）+ 状态胶囊；样式集中到 `src/client/BoardCss.ts`（启动时注入 `<style data-wugu-board-css>`，全部 `.wugu-*` 前缀、DSH 主题变量）；卡片式树节点、悬停才高亮的低调操作行、圆角置顶区/表单/历史面板；已在 Firefox 中截图验证样式生效
- [x] v0.5.2 输入框 @ 看板补全（`src/client/boardTrigger.ts`）：`@kb` / `@kb 关键词` / `@kb#关键词` / `@kb:状态` / `@kb@板名` / `@kb:` / `@#kb…`；Firefox BiDi 实机验证 `@kb` 出看板候选并插入 `[看板 #KB-xxx] 标题`、`@kb:` 列看板、`@kb#t` 关键词过滤；`tests/trigger.mjs` 11/11 通过

## 安装与配置

- 插件以本地 bundle 方式接入 profile：在 profile 的 `package.json` 的 `dsh.profile.bundles` 与 `dependencies` 中各加入 `dsh-wugu-board`（`link:` 指向本目录），并在 `node_modules` 建同名目录联接（Junction）。
- 接入后**需要重启 DSH**（profile 的 bundle 层在启动时合成，加入新插件后不会自动热生效）。
- 配置项见 `docs/主题与子条目架构设计.md` §4/§6：`projectDirName`、`globalDbPath`、`lazyInject.*`、`pinnedNotices.*`、`quote.*`、`refresh.*`、`boards.maxPinned`。
- 开发：`npm test`（依次构建并跑 `tests/run.mjs`、`tests/inject.mjs`、`tests/tools.mjs`、`tests/tools-register.mjs`、`tests/tree.mjs`、`tests/trigger.mjs`）。
