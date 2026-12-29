# dsh-today-focus

[English](README.md) | 中文

![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)
![DSH: 0.3.0-rc.4 / 0.4.0-rc.1](https://img.shields.io/badge/DSH-0.3.0--rc.4%20%7C%200.4.0--rc.1-4176e6.svg)

`dsh-today-focus` 是一个给 DeepSeek Harness Web 侧边栏减负的浏览器端插件。当你注册的工作区有几十个时，默认侧边栏会把大部分高度花在今天根本不用打开的旧分组上。这个插件在官方 `ui-workspace` 浏览器组件外面加了一层视图投影（HOC），让所有分组默认折叠、默认只显示今天有活动的工作区，并把今天有活动的会话用 DSH 原生 Pin 排到前面。

所有行为都运行在浏览器里，不会改动 DSH 核心文件，不会改动工作区或会话的真实归档标记，也不会改写 Host 上的工作区顺序或本地持久化的展开记录。

![侧边栏效果预览](docs/preview.png)

## 主要特性

- **默认全折叠**：每次打开或刷新页面、以及本地时间跨过零点时，所有工作区分组（包括「未分组」和当前会话所在组）都会回到折叠状态。你可以随时点击分组标题正常展开或收起，这些手动选择只在当前这次页面会话内保留。
- **「全部展开 / 全部折叠」动态按钮**：工具条最右侧的图标按钮和工作区右键菜单里的对应项会根据当前画面自动换状态。当屏幕上可见的顶层分组全部折叠时，两处都显示为「全部展开工作区」；只要有可见分组被展开，就切回「全部折叠工作区」。在「单列表」（`flat`）模式下没有工作区分组，这个按钮不显示，也不会弹出带它的工作区菜单。
- **「今日 / 全部」一键切换范围**：工具条上的分段开关可以把列表切到「今天有活动的工作区 + 当前打开会话所在工作区」，并按最近活跃时间排在前面；切到「全部」则显示全部工作区，并恢复原生 Host 顺序。非今日工作区只是临时在视图里隐藏，不会被归档。
- **今日活跃会话自动原生 Pin**：插件调用官方 `ctx.workspaces.pinSession` 给今天活跃的会话加上原生 Pin。在工作区或工作区树模式下，置顶会话排在各自分组最上面；在单列表模式下排在整个列表最前面。插件会记录哪些 Pin 是它自己加的，绝不碰你手动 Pin 的会话，具体规则见下文「自动 Pin 规则」。
- **搜索和归档筛选优先**：在侧边栏搜索框输入文字时，插件会自动切到全量会话和全量工作区索引去搜索；把原生归档筛选切到「显示已归档」或「仅看已归档」时，今日过滤也会自动让位，保证原生归档浏览不受干扰。
- **「归档所有会话」确认保护**：DSH 自带的这个右键菜单项原本不弹确认、点了就全部归档并清掉置顶标记。插件拦截它并先弹确认框，默认推荐「仅归档非置顶会话」的分支，完整保留置顶和 Pin；不想用时在「插件」页本插件的设置卡里关掉开关即可。

## 兼容性

| 项目 | 支持或已验证的情况 |
| --- | --- |
| DeepSeek Harness | `engines.dsh: ^0.3.0-rc.4 \|\| ^0.4.0-rc.1`（已在 `0.3.0-rc.4` 真实页面运行验证；并对照 `0.4.0-rc.1` 升级指南、打包源码及 `dsh-app-boot` 原版兼容性判定函数完成核验） |
| Node.js（仅本地构建和跑测试时需要） | `engines.node: >=22`（开发环境为 Node `v26.13.1`）。从 GitHub 或 `.tgz` 安装时直接使用仓库里已经构建好的 `client.js`，不需要在本地执行构建 |
| 分组模式 | `workspace`（按工作区）、`workspace-tree`（按工作区树）、`flat`（单列表） |
| 共存插件 | 已在真实页面上与 `dsh-session-manager@0.8.2` 同时运行验证。后者通过包装 `workspaces.list` 快照来隐藏已归档工作区，本插件在组件边界做 HOC 投影，两者不会互相覆盖 `getSnapshot` 或 `subscribe` |
| 运行时依赖 | 无。客户端包只通过 DSH 模块加载器请求基线共享模块 `react` |

## 安装方式

### 方式一：从 GitHub 安装（推荐，便于跟进源码）

仓库根目录已经提交了预构建好的 `client.js`，因此 DSH 直接从 GitHub 拉取这个包就能加载，不需要在你的机器上跑构建脚本。

在 Web 界面打开 **插件（Plugins）** → **添加插件（Add plugin）**，选择从 GitHub 安装并填入：

```text
github:miuzel/dsh-today-focus
```

也可以使用 DSH CLI 为指定 profile 安装（下面以 `web` 为例，请替换成你自己的 profile 名称）：

```sh
dsh plugin --profile web add github:miuzel/dsh-today-focus
```

### 方式二：从 Release 的 `.tgz` 安装

到 [GitHub Releases](https://github.com/miuzel/dsh-today-focus/releases) 页面下载 `dsh-today-focus-0.1.3.tgz`（或最新的 Release 资产），然后在 **插件** → **添加插件** 里选择本地文件或填入 `.tgz` 路径。也可以在 profile 中按 `file:` 形式引用这个压缩包的本地路径，或者使用你所用 DSH 版本支持的 `dsh plugin` 文件安装参数。

### 方式三：本地目录开发调试

想在本地改代码调试时，通过 **插件** → **添加插件** 安装本地目录，或者在仓库目录先执行：

```sh
npm run build
npm run check
```

修改 `src/core.js` 或 `src/client-body.js` 之后，运行 `npm run build` 重新生成 `client.js`。如果在已打开的 Web 页面上想立刻加载改动后的 `client.js`，可以到 **插件** 页把这个插件的开关关掉再打开，通过 Client HMR 重新挂载客户端模块，不需要重启 DSH Host 进程。

> **Desktop 用户注意**：如果你使用的是打包好的 DSH Desktop 应用，请直接在应用内的 **插件** 页面安装和管理这个插件，不要手动改受应用托管的 Desktop profile。

## 界面与操作说明

插件会在原生工作区标题栏的正上方加一条 28px 高的细工具条，并在每个工作区右键菜单（或行尾 `⋯` 菜单）的分隔线下方加两项。所有颜色都取自 DSH 的 `--dsw-alias-*` 主题变量，会自动跟随明暗主题切换。

### 工具条各部分的作用

| 位置 | 行为说明 |
| --- | --- |
| 左侧状态文案 | 在今日过滤生效时显示「今日活跃 · N 组」（N 为当前渲染出的顶层分组标题数，包含存在时的「未分组」）；在全部视图显示「全部工作区」；原生归档筛选生效时显示「归档筛选中」；搜索框有内容时显示「搜索全部会话」。左侧的小圆点在今日过滤实际生效时为蓝色，让位给搜索或归档筛选时为灰色。 |
| `今日` / `全部` 分段按钮 | 选择本次页面会话使用今日范围还是全部范围。你的选择不会写入 `localStorage`：刷新页面或跨天后会回到默认的今日范围。当搜索或归档筛选暂时接管列表时，按钮的按下状态仍然反映你底层的今日/全部选择，屏幕阅读器会通过 `aria-describedby` 同时读出当前状态文案。 |
| 右侧展开/折叠图标按钮 | 当前可见顶层分组全折叠时显示「全部展开工作区」（向外箭头），有可见分组展开时显示「全部折叠工作区」（向内箭头）。只在按工作区或按工作区树模式下出现。 |

### 右键菜单项

在任意工作区分组标题上右键（或点该行的 `⋯` 按钮），菜单最底部有两项：

- 「仅显示今日活跃工作区」或「显示全部工作区」：标签跟随当前底层今日偏好，与工具条分段按钮一致；点击它也会退出原生归档筛选覆盖。
- 「全部展开工作区」或「全部折叠工作区」：标签跟随当前可见分组的折叠状态，和工具条最右侧图标按钮保持一致。

## 详细行为规则

### 怎样算「今天有活动」

一个会话被算作今天有活动，必须同时满足下面三个条件：

1. 它是普通列出的会话，`origin` 不是 `subagent` 也不是 `side`。
2. 它不是空白草稿会话（`blank !== true`，因此只新建了「新会话」标签但没发消息的工作区不算活跃），也没有被归档（不在 `archivedSessionIds` 里；`dsh-session-manager` 为其归档工作区并入该快照的隐藏会话也会被排除）。
3. 满足下面任意一条即可：`updatedAt >= 本地今天零点`（DSH 摘要里的 `updatedAt` 记录提示词和持久消息活动时间），或者 `running === true`（当前仍在运行）。

只要工作区的 `sessionIds` 里有一个会话满足以上条件，这个工作区就会出现在今日视图里。当前主视图正在显示的会话所属的工作区也会始终保留（如果当前打开的是子代理或旁支会话，会像 `ui-workspace` 一样沿 `parentId` 向上找到最近的普通会话所在组），避免你正在看的会话连分组标题一起消失。如果有不属于任何工作区的未分组会话今天活跃且原生 `stray` 非空，原生的「未分组」组也会照常出现。

**通宵运行的会话**：一个从昨天一直连续运行到今天（`running === true`）的会话会被算作今天活跃，并继续保留自动 Pin。等它停止运行后，如果当天也没有新的活动时间，它会在次日零点移出今日列表并取消自动 Pin。

### 分组与展开状态的生命周期

- 页面加载完成和本地零点跨过那一刻，插件会把 `groupExpansion` 投影成所有分组默认 `false`。因为给每个已知分组都写了显式的 `false`，`ui-workspace` 自带的「当前组自动展开」和「树父级默认展开」逻辑都会被压住。
- 点击分组标题、点全部展开或全部折叠，只会改动内存里的 `manualExpansion` 覆盖表，不会清空或改写 `localStorage` 里 `dsh.workspace.view.v5` 原有的展开记录和手动顺序。
- 从搜索结果打开会话或原生 `reveal` 跳转时，宿主会调用被包装的 `setGroupExpanded` 把目标组展开，因此目标分组及其树父级会展开并保持到本次页面会话结束（除非你手动再收起或刷新页面）。

### 搜索与原生归档筛选

- **搜索**：工作区标题栏里的搜索输入框出现非空白字符时，会话列表（`ids` 和 `byId`）和工作区列表都会原样放行，不做今日过滤。搜索范围是当前原生归档筛选允许的全部会话，结果副标题里的工作区名称也使用完整工作区列表解析。点击清除按钮，或者焦点在输入框内按 `Escape` 清空后，列表恢复今日过滤。插件判断搜索状态只读取这个输入框的 `.value`，并在 `[data-sidebar-workspace-header]` 内监听 `input`、`keydown`、`click` 事件来同步状态。
- **归档筛选**：原生归档可见性切到 `show`（显示已归档）或 `only`（仅看已归档）时，`isTodayScopeActive` 返回 `false`，列表完全按 `ui-workspace` 原生逻辑渲染，因此已归档会话不会被今日过滤提前删掉。在这个状态下：
  - 工具条左侧显示「归档筛选中」，状态圆点变灰。
  - `今日` / `全部` 按钮的 `aria-pressed` 仍然对应底层的今日/全部偏好，不会把「全部」伪装成当前选中项。
  - 点击「今日」或「全部」中的任意一个，都会调用 `actions.setArchivedFilter('default')` 复位归档筛选并应用所选范围，保证每次点击都有立即可见的结果，不会出现按了没反应的死按钮。

### 拖拽排序保护

`ui-workspace` 要求视图动作拿到的是完整账户顺序，而不是被过滤后的部分行。为了避免你的手动顺序在过滤期间被截断，插件做了两层保护：

- **会话拖拽和「手动排序」切换**：插件包装了 `actions.setOrderBy` 和 `actions.setSessionOrder`，根据未过滤的工作区成员和未过滤的会话摘要，按与 `ui-workspace` 相同的规则算出完整的 `initialOrders`。对于发生拖拽的那个账户，插件把拖动后的可见子序列按槽位合并回完整序列（替换可见成员原来占据的位置，隐藏成员留在原槽位）。这样非今日隐藏会话的相对位置、隐藏工作区已保存的顺序键都不会丢失。
- **工作区拖拽排序**：今日视图里的工作区按活跃时间排序，不是按 Host 注册顺序排列。如果在今日视图里拖动工作区并直接写 Host 顺序，松手后它会立刻按活跃时间弹回去，同时悄悄改掉全局顺序。插件在调用 `workspaces.insertBefore` 之前拦截了今日视图下的这个写入并返回已完成的 Promise，同时弹出原生轻提示，说明今日视图按活跃排序、工作区拖拽不落盘，切到「全部」可调整顺序。切到「全部」后，原生工作区拖拽和持久化完全正常。

## 自动 Pin 规则

自动 Pin 直接调用 Host 持久化的官方接口 `ctx.workspaces.pinSession` 和 `ctx.workspaces.unpinSession`，这两个接口在 Host 端本身幂等，并由工作区注册表串行执行。

插件在 `localStorage` 的 `dsh.today-focus.autopin.v1` 里保存两本账：

- `autoPinned`：格式为 `{ [sessionId]: "YYYY-MM-DD" }`，只记录由插件自己调用 `pinSession` 成功后的会话。
- `manualUnpin`：格式为 `{ [sessionId]: "YYYY-MM-DD" }`，记录被你手动取消过自动 Pin 的会话，只在写下的那一天有效。

| 场景 | 插件的具体动作 |
| --- | --- |
| 你自己手动 Pin 了一个会话（不在 `autoPinned` 里） | 不认领进 `autoPinned`，也不自动取消；不管它今天有没有活动都不会被撤掉。 |
| 今天活跃的会话本来就已经被你手动 Pin 了 | 保持原样（已经在 `pinnedSessionIds` 里），不会重复调用 Pin，也不会把它加进 `autoPinned`。 |
| 某个未 Pin 会话今天开始活跃 | 调用 `pinSession` 置顶，并在接口成功后把 `autoPinned[id] = todayKey` 写入账本。 |
| 你手动取消了一个插件自动 Pin 的会话 | 插件发现某个不在途中的 `autoPinned` id 从 `pinnedSessionIds` 消失了（包括关页期间取消、重新加载后的第一次扫描），就把它从 `autoPinned` 移除并写入 `manualUnpin[id] = todayKey`，今天剩余时间内不再把它 Pin 回去。 |
| 你把今天处于 `manualUnpin` 里的会话又手动 Pin 回去 | 清除当天的禁止标记，并且不加入 `autoPinned`，表示归属转回给你，之后永远不会被插件自动取消。 |
| 跨天（本地零点定时器、窗口重新获得焦点、切回可见标签页触发刷新） | 重新计算今日边界。`autoPinned` 里日期早于今天的项：今天仍活跃的续期成 `todayKey`，今天不再活跃且不在途中的调用 `unpinSession` 取消，成功后在账本删除；旧日期的 `manualUnpin` 在下一次整理时清掉。 |
| 数量上限 | 每天最多保留 **50** 个插件自动 Pin（由 `maxAutoPins` 控制），按最近活跃时间（`updatedAt` 降序、会话 id 字典序决胜）取前 50 个。你手动 Pin 的会话不占这 50 个配额。 |
| 已归档会话和已归档/被隐藏的工作区 | 从不自动 Pin。`archivedSessionIds` 里的 id 会先被排除（包含 `dsh-session-manager` 为归档工作区并入的快照归档项），在每次 Pin RPC 前还会再核对一次归档集合以防误 Pin。 |
| 接口失败处理 | Pin 或取消 Pin 的 RPC 失败会被捕获，进入 30 秒的单会话冷却期后再重试，不会弹出阻断式错误对话框。 |
| 同时开多个标签页 | 支持 Web Locks 时用 `navigator.locks` 的排他锁（锁名 `dsh-today-focus-autopin-v1`）串行执行整理，并在锁内重新读取 `localStorage`。标签页内的 `pendingOps` 防止给正在执行中的 RPC 重复派单；其他标签页改写账本触发 `storage` 事件时也会安排一次整理。 |

**触发时机**：工作区或会话列表快照变化后，整理会延迟 350ms 合并触发；定时器在每次本地零点过后 1.5 秒触发并自动重排下一次；窗口 `focus` 和页面重新变为 `visible` 时也会检查日期是否变化并安排整理（覆盖电脑休眠跨夜的情况）。

**关于原生 Pin 外观和使用习惯，有三件事需要提前知道：**

1. 自动 Pin 的会话和你手动 Pin 的会话显示的是**同一个原生 Pin 图标**，肉眼分不出来。第二天早上某个置顶标记消失，只代表它的原生 Pin 标记被插件撤掉了，**会话本身没有被删除、没有归档也没有丢**，在「全部」视图或搜索里照样能打开。
2. 如果你想让某条自动 Pin 的会话永久保留，最稳妥的办法是在它的行菜单里**先取消 Pin、再手动 Pin 一次**。插件会识别到这次手动重 Pin 并把它算作你的手动 Pin，以后不再动它。或者等它在某个不活跃的日子自动取消后，再由你手动 Pin。
3. 直接停用或卸载插件**不会批量撤销**已经写在 Host 上的原生 Pin，只会把插件代码干净停掉，已经 Pin 上的会话会作为普通原生 Pin 留着，直到你自己取消。如果你希望在停用前先让插件撤回它加上的 Pin，可以在 `dsh.today-focus.prefs.v1` 里把 `autoPinSessions` 改成 `false`（或把 `enabled` 改成 `false`）并刷新页面，规划器的关闭分支会把 `autoPinned` 里的会话撤掉而不碰手动 Pin。

## 「归档所有会话」确认保护

DSH 官方自带的「归档所有会话」菜单项（`ui-workspace` 里 `order: 250` 的注册项）存在几个体验上的坑：它**不弹确认框**、点了就立即执行；Host 在归档时会把这批会话从 `pinnedSessionIds` 里全部删掉（置顶和归档互斥，事后恢复归档也不会还原 Pin）；而且它弹出的提示只有数量、**没有撤销按钮**。它唯一的保护是整批拒绝：只要候选会话里有正在运行的工作，Host 就一个都不归档。

本插件在浏览器客户端的统一入口 `ctx.workspaces.archiveAllSessions` 外面包了一层拦截（原生菜单调用的 `uiWorkspace.archiveAllSessions` 内部也是调用它）。拦截只发生在当前页面的方法引用上，不改 DSH 文件，停用插件就会把原方法引用原样还回去。

### 弹窗里有什么

- 标题和正文会显示目标工作区名称、当前未归档的候选会话数 `total`，以及其中带原生置顶的会话数 `pinned`。候选口径与 Host 完全一致（只看 `!archivedSet.has(id)`）。
- **选项 ①：「仅归档非置顶会话（推荐）」**（淡蓝色强调卡片）：
  - 只对**非置顶**的未归档会话逐个调用 `ctx.workspaces.archiveSession`，按顺序串行执行。
  - **从不把置顶会话传给 `archiveSession`**，所以所有置顶会话和它们的 Pin 都保持原样。
  - 遇到正在运行工作的会话（`workspace/session-active` 或 `workspace/sessions-active`）时只**跳过这一项**，不会中断后面的会话；其他单会话错误会记录下来并计入摘要提示里的失败数。
  - 执行过程中显示进度文字（「正在归档…（done / total）」）。
  - 如果非置顶会话数为 0，这个按钮会禁用，并说明仍有多少个置顶会话保留显示。
- **选项 ②：「全部归档（含清除所有 Pin）」**（普通描边或淡红描边卡片；如果有置顶会被清掉，标题用错误色 token 标出）：
  - 调用**未经包装的原生** `archiveAllSessions`，完整保留 Host「有活动就整批拒绝」的原子语义。
  - 成功后弹出一条摘要提示写明归档数和清除的置顶数；被 Host 拒绝或执行出错时弹窗不会关，而是在框内显示 `role="alert"` 错误文本，你可以改选选项 ① 或点取消。
- **底部说明**：明确写着归档不会删会话记录和文件，但批量取消归档后不会自动恢复被清掉的 Pin。

### 摘要提示、取消行为与恢复入口

- 执行完成只弹**一条**摘要提示，外观直接复用 DSH 自己的 `workspace.toast.content` 组件（显示 6.5 秒；清除了 Pin 或有跳过/失败时用警示样式）。只要归档数大于 0，提示上就带一个「**查看已归档**」按钮，点一下会把原生归档筛选切到「显示已归档」，方便你马上查看或恢复会话。
- 为了不让 `ui-workspace` 的菜单回调再弹一条重复的「已归档 N 个会话」提示，插件在 `workspace.toast` 这个键值插槽上用**不同优先级的透明覆盖**注册了一个同 `key` 条目（`priority: -10`，原生为 `0`，并把原生 `store` 句柄、`locale` 命名空间和 `inject` 工厂原样传下去）。不属于本次处理的提示会原样交给原生 `ArchiveToastEntry` 渲染；属于本次处理的提示（由一次性标记触发，标记带 1.5 秒自动复位）以及 `count: 0` 的提示则不渲染，并调用 `dismissToast()` 把状态清掉。
- **点「取消」、按 `Escape`、点右上角关闭按钮或点遮罩层**都会把返回给调用方的 Promise 用 `[]` 解决。由于数量是 0、原生也不会为 0 个 id 发出 `workspace/sessions-archived` 事件，所以界面上不会出现「已归档 0 个会话」的提示，归档数据也完全不变。初始键盘焦点落在「**取消**」按钮上（`data-modal-autofocus`），弹窗容器本身忽略裸按 `Enter`，`Escape` 关闭、`Tab` 焦点循环和关闭后的焦点归还行为参照 `ui-primitives` 的弹窗层实现（`role="dialog"`、`aria-modal="true"`）。
- **弹窗开着时插件被停用或卸载**：等待中的调用方 Promise 会立刻以 `[]` 结束，不会一直挂着；阴影覆盖和浮层注册全部注销，`ctx.workspaces.archiveAllSessions` 也恢复成原来的属性描述符。

### 在插件设置卡里开关功能

- 打开「**插件**」管理页，选中本插件卡片 `dsh-today-focus`（按包名搜索即可找到），里面会出现本插件的设置卡（通过官方 **`plugins.bundle.config`** 插槽注册，`key` 为 `dsh-today-focus`，同时支持 `view: 'summary'` 一行摘要和 `view: 'page'` 设置表单）。在 DSH `0.4.0-rc.1` 中它显示在详情页的「设置」区域；在 `0.3.0-rc.4` 中它显示在简介和行配置之间。
- 设置卡里有**两个常驻开关**（默认都是**开启**），改动立即写入 `dsh.today-focus.prefs.v1` 并通过 `storage` 事件同步到其它标签页。确认弹窗里**故意不放勾选框**，避免手快关掉保护后找不到地方再打开：
  1. **`archiveGuard`**（「『归档所有会话』确认保护」）：开关说明里明确写着，关掉后会恢复 DSH 原生行为（立即批量归档并清除全部置顶 Pin）。重新打开开关，确认弹窗马上恢复。
  2. **`autoPinSessions`**（「自动置顶今日活跃会话」）：关掉它会立刻触发一次重算，**释放所有由本插件管理的自动 Pin**（你手动 Pin 的会话绝不动）；重新打开则恢复自动置顶。

## 存储位置与隐私边界

| 存储位置 | 键名 / 字段 | 存了什么 |
| --- | --- | --- |
| 浏览器 `localStorage` | `dsh.today-focus.prefs.v1` | 可选的基础默认值，页面加载时读取：`enabled`（默认 true）、`todayOnly`（默认 true，作为新页面加载时的初始默认）、`autoPinSessions`（默认 true）、`defaultCollapsed`（默认 true）、`archiveGuard`（默认 true，控制是否拦截 `archiveAllSessions` 并弹确认框）、`maxAutoPins`（整数，默认 50，加载时限制在 0–500）。日常点击「今日 / 全部」不会写这个键。 |
| 浏览器 `localStorage` | `dsh.today-focus.autopin.v1` | JSON 格式的 `{ version: 1, autoPinned, manualUnpin }` 归属与当日防重账本。 |
| DSH Host 工作区注册表 | `pinnedSessionIds`（及原生 Pin 顺序） | 只通过官方 `workspaces.pinSession` / `unpinSession` 修改，与你手动 Pin 共用，由 DSH 自己持久化。 |
| 仅页面内存（不落盘） | `manualExpansion`、`todayOnlyOverride`、失败冷却时间戳 | 当前这次页面加载的视图状态。刷新后全部重置；手动展开覆盖和 `todayOnlyOverride` 在跨零点时也会重置。 |

插件不读取会话正文或会话 JSONL 日志文件，不主动发起任何外部网络请求，不修改你 profile 里的 `cordis.patch.yml` 或 `package.json`，也不改动归档集合。它只读取侧边栏本来就在用的内存快照 `ctx.sessions.list` 与 `ctx.workspaces.list`，调用官方 Pin / 取消 Pin 接口和原生通知接口（如果上下文里提供 `contextMenus.notify`）。

## 卸载与回退

1. 打开 **插件** 页面，在已安装列表里找到 **dsh-today-focus**（卡片标题来自 `locale/zh.json` 的 `meta.title` 字段），关闭或移除它。
2. 在线停用时，插件会注销监听器、清理定时器和样式表，把 `sidebar.workspaces` 插槽条目上的组件引用原位换回官方 `WorkspaceBrowser`，并移除右键菜单项。侧边栏立刻恢复原生行为，不需要重启 DSH。
3. 已经放在 Host 上的原生 Pin 会按设计保留，不需要的话在会话行菜单里取消即可。如果还想把本地账本和偏好键一起删掉，可以在对应 DSH 域名的浏览器控制台执行（可选）：

```js
localStorage.removeItem('dsh.today-focus.prefs.v1');
localStorage.removeItem('dsh.today-focus.autopin.v1');
```

## 开发与代码结构

```text
dsh-today-focus/
├── package.json             # dsh.bundle.patch + dsh.client 声明、exports、开源元数据
├── cordis.patch.yml         # 插入 id 为 dsh-today-focus 的 loader 行
├── index.js                 # 空实现的 Host 半（所有逻辑都在浏览器端）
├── client.js                # 预构建的自包含 ModuleLoader 包（id 等于包名）
├── src/
│   ├── core.js              # 纯函数领域逻辑（日期边界、视图投影、顺序合并、Pin 与归档规划）
│   ├── archive-guard.js     # 归档确认弹窗、弹窗层行为、拦截控制器与提示遮蔽
│   └── client-body.js       # createClientModule(React, core)：HOC、工具条、右键菜单、自动 Pin 执行器
├── scripts/
│   └── build-client.mjs     # 零依赖打包脚本：把 core 和 client body 拼进 ModuleLoader 工厂函数
├── test/
│   ├── core.test.mjs        # 纯逻辑单元测试
│   └── client.test.mjs      # 迷你 Hook 运行时集成测试 + 生成包加载测试
├── locale/en.json           # 插件管理页英文标题与描述
├── locale/zh.json           # 插件管理页中文标题与描述
├── icon.svg                 # 原创 36x36 SVG 图标（透明背景）
├── docs/preview.png         # README 预览图
├── LICENSE                  # MIT 许可证
└── CHANGELOG.md             # 变更记录
```

常用命令（不需要先跑 `npm install`，所有脚本只用 Node 内置模块）：

```sh
npm run build   # 从 src/core.js 和 src/client-body.js 重新生成 client.js
npm test        # 运行 26 项 node:test 测试
npm run check   # 先跑 node --check 语法检查，再跑完整测试
```

`scripts/build-client.mjs` 读取 `src/core.js` 和 `src/client-body.js`，去掉顶层函数与常量声明开头的 `export` 关键字，把它们包进一个 `window.__ModuleLoader__.load({ id: 'dsh-today-focus', factory(require) { ... } })` 闭包里，闭包内只调用一次基线 `require('react')`。在仓库里，`src/core.js` 和 `src/client-body.js` 保持标准 ES 模块格式，所以测试可以直接 import 源文件进行断言。

下面几个实现选择保证了插件可以随时干净退出，也能和其他改侧边栏的插件共存：

- 插件从不注销或重新注册 `ui-workspace` 的 `sidebar.workspaces` 条目，因此该条目声明的子插槽（如 `session.row.leading`、`session.row.trailing` 等）和 store 句柄都不会被连带释放。插件只原地替换 `StoredEntry` 对象上可写的 `entry.component` 引用，并在停用时换回原引用。通过 `ctx.slots.subscribe('sidebar.workspaces', ...)` 可以捕获晚到的声明和 HMR 重新注册；切换一个空的 `ctx.slots.provideRoot({})` 句柄可以让订阅根上下文的 `RootEntry` 重新渲染并读到新组件引用，而不需要改动插槽版本号。
- HOC 只包装传给 `WorkspaceBrowser` 的 props（`useSessions`、`useWorkspaces`、`useStore`、`actions`、`insertWorkspaceBefore`），不包装全局 `ctx.workspaces.list.getSnapshot`，也不直接读写 `localStorage` 里的视图快照。因此全局消费者（Hero 页的工作区选择器、`startSession`、`recentViews`、Session Manager 以及其他插件）拿到的都是未被本插件过滤的数据。`WorkspaceBrowser` 内部的添加工作区弹层用的是恒等选择器 `state => state`，包装后的 `useWorkspaces` 会用一个探针对象识别恒等选择器，给它返回未过滤的完整基础快照。

## 已知取舍与限制

- 这条 28px 工具条位于工作区列表上方普通文档流里，不是吸顶元素。展开很多分组或者切到「全部」往下滚很远后，想点开关需要滚回顶部，或者直接右键任意工作区用底部菜单项操作。
- 状态文案里的数字 N 统计的是当前渲染的顶层分组标题行数（含存在时的「未分组」行）；在工作区树模式下，折叠父级里未显示的子组不会算进 N。
- 当前会话所在的工作区默认也是以**折叠的外壳行**保留，不会为了显示当前会话而破坏默认全折叠；点开该组、点全部展开或通过搜索打开都能展开看到它的会话行。
- `engines.dsh` 只声明了已核验的版本线 `^0.3.0-rc.4 || ^0.4.0-rc.1`（覆盖 `0.3.0-rc.4` 及以上和 `0.4.0-rc.1` 及以上的预发布版与正式版）。`0.4.0-alpha.*` 和 `0.5.0` 未做核验，刻意排除在范围外，安装器会按版本范围把关。

## 许可证

[MIT](LICENSE) — Copyright (c) 2026 miuzel
