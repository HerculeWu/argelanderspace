# 操作目录与 CLI 派生规则

[ADR 0015](adr/0015-one-operation-catalog-for-copilot-and-cli.md) 的实现专题（release-0.2 票 01 起）。数据保护条文在 [contracts](contracts.md)「操作目录与外部 agent」；本文只写代码形状与派生规则，这两处是它们各自的权威。

## 代码形状

目录是 `packages/contracts/src/operation-catalog.ts` 里的 `OPERATION_CATALOG` 数组。每个条目由 `defineOperation`（`operation-def.ts`）建立，字段：

| 字段 | 含义 |
|---|---|
| `domain` | Copilot 工具名，也是 CLI 组名（`library`） |
| `name` | Copilot 动作名，snake_case |
| `id` | `<domain>.<name>`，类型层面是字面量 |
| `summary` | 一句话，CLI `--help` 的说明 |
| `effect` | `read` 或 `write` |
| `confirm` | `none`；`card`（要 Copilot 同类确认卡；票 04 起生效）；`conditional`（只有部分调用要卡，由处理器自己判断：`library.attach_arxiv` 替换既有 Doc 正文时，票 06；`argument.replace` / `clear` 作用于有论证的论证图时，票 08） |
| `navigates` | 是否是「让工作台打开某处」的导航操作（票 05） |
| `params` | 不含 `action` 的 strict zod 对象 |
| `result` | 结果的 zod 形状，含 `{ ok: false, status, detail }` 这类属于答案的失败 |

**选择：在现有 `*-ops.ts` 的动作 schema 上加元数据，不另建一份参数注册表。** 条目的 `params` 就是已有动作 schema 去掉 `action`（`LibraryReadOperationSchema.omit({ action: true })`），参数仍只在 `*-ops.ts` 里写一次，其注释（对应页面哪个控件）原样保留；条目只补 schema 没有的东西。另建注册表会再抄一遍参数，两处必然漂移。带 `superRefine` 的动作 schema（如 `import_works`）不能 `omit`，那时给条目写显式的 params schema，并在 `*-ops.ts` 里让动作 schema 复用它，仍保持一处定义。条目放在 `<domain>-catalog.ts`，由 `operation-catalog.ts` 汇总。

执行在 server：`packages/server/src/operation-catalog.ts` 的 `OPERATION_HANDLERS` 以条目 id 为键，每个处理器就是业务代码本身（`readLibrary`、`applyLibraryOperation`）；给目录加条目而不加处理器是类型错误。`runCatalogOperation(runtime, id, params)` 是 Copilot 工具与 CLI 共用的执行入口。

## 加一个操作

1. 在 `*-ops.ts` 有（或新写）动作 schema；在 `<domain>-catalog.ts` 写条目与结果 schema，列入 `OPERATION_CATALOG`。
2. 在 `OPERATION_HANDLERS` 加处理器。
3. Copilot 工具里该动作的分发改为 `parseCatalogCall` 取参数、`runCatalogOperation` 执行（`copilot-library-tool.ts` 的 `library.read`、`library.set_main_doc` 是范例）；工具说明文字仍是手写的，工具 schema 的字节不变。
4. CLI 无需改代码：`registerOperationCommands`（`packages/cli/src/operations.ts`）遍历目录注册。

界面动作（`filter_library` 等）不进目录。

## 派生规则

- **命令**：`argelanderspace <domain> <name 的下划线换成连字符>`，如 `library set-main-doc`。领域组若已存在（`library` 有既有的 `build`）则就地增加子命令，既有命令不动。
- **参数到选项**：每个扁平参数一个选项，camelCase 变 kebab-case（`refId` → `--ref-id`）。类型：字符串、整数、枚举（`<a|b>`）取值；布尔是不带值的开关。可为 `null` 的参数（如 `expectedMainDocId`）取值 `null`（字面）表示 JSON null。选项一律不在命令行层面标必填，缺参数由目录的 schema 校验并报告；帮助里标 `(required)`。
- **`--json <file|->`**：整个参数对象从文件或标准输入读入，不能与参数选项同用；对象里不写 `action`。嵌套或数组参数（标注的 `target`、PDF 的 `rectangle`、`parts`，论证图的 `argument`、`patch`、`graph`、`ids`）也是一个选项，值写 JSON 文本（`--target '{"type":"document"}'`，`operationOptions` 里 `kind: "json"`，票 07 起）；整个对象用 `--json` 更省事。
- **`--data-dir`**：与既有命令一致。
- **输出**：stdout 一份 JSON（两格缩进），就是该操作的结果对象，与 Copilot 工具返回的同形。**退出码**：

  | 码 | 含义 |
  |---|---|
  | 0 | 结果为 `ok`/`noop`（或读取成功） |
  | 1 | 操作答了 `ok: false`（`not_found`、`conflict`、`rejected`、`error`、`workbench_required` 等）或意外失败（只在 stderr 写 `error: …`） |
  | 2 | 参数无效，输出 `{ ok: false, status: "unsupported", detail }`，什么都没执行 |
  | 3 | 用户在确认卡上拒绝：stdout `{ ok: false, status: "denied", detail }`，什么都没做 |
  | 4 | `confirm: "card"` 的操作等待确认卡时工作台退出或不再应答：stderr `error: interrupted; …`，stdout 无输出。卡片随工作台消失；若恰在此刻批准，操作可能已执行，先读取对象核对 |
  | 130 | 命令在等待确认卡时被 Ctrl-C（或 SIGTERM）中断，卡片已撤回，stderr 写 `error: interrupted; …` |

  3、130 出现在 `confirm: "card"` 与 `"conditional"` 的操作上，4 只出现在 `"card"` 的操作上。`"conditional"` 的操作（`attach-arxiv`、`argument replace`/`clear`）在等待工作台应答时连接断开，CLI 无法知道这次是否在等卡（卡片待决则什么都没做；无需卡的调用或已批准后则操作可能已执行、任务可能已提交），所以不用 4，而是退出 1，stderr 写 `error: the workbench (port …) stopped answering before this command had its answer; the operation may or may not have run, and a task it started may have been submitted. Read the object to check, and run \`argelanderspace library read-jobs\` for tasks`（2026-10-29 收口修复）。
- **路径选择**：命令先在参数校验（退出码 2，不执行也不联系工作台）通过后，按 `--data-dir` 解析出 dataDir，查该目录的实例记录（下节）。有活的工作台就交给它，没有就在本进程执行。两条路径的 stdout、stderr、退出码同形（测试逐字节比对）。只读操作也走工作台，读到的是它当前的状态。
- **本进程路径**：用与 server 同形的 `LibraryOpDeps`（自己的库锁，无通知，读 Library 时图缓存过期则在内存里重建而不写盘；`createLocalOperationRuntime`）。

## 运行中的工作台（票 02）

ADR 0015 的「单写入者」实现。`serve` 与桌面宿主（二者都经 `startServer`，且只在打开了项目时；无项目的欢迎态不登记）。

**实例记录**：`<dataDir>/workbench.json`，权限 0600，内容 `{ v: 1, pid, port, token, startedAt }`。放在 dataDir 内而不是全局缓存目录，因为「同一 dataDir」就是单写入者的单位，`--data-dir` 指到哪里记录就在哪里，不需要在全局目录里再按路径做键；代价是 dataDir 若被纳入版本控制，崩溃遗留的记录可能被提交，但其令牌在进程退出后不对应任何监听者，无法使用。`token` 是每次运行随机的 32 字节十六进制，是路由的唯一凭据，不写日志、不输出（请求日志只记路由模式）。记录先写临时文件再硬链接到位（已存在则失败），所以读者看不到半个文件，两个同时启动也只有一个成功。正常退出（`close()` 的第一步）撤销，只删令牌仍是自己的记录。

**陈旧记录**：记录只有在 pid 存在且令牌握手成功（`GET /api/operations/handshake` 带令牌，回答 `{ok:true,pid}` 且 pid 一致）时才算「活」。pid 不在、端口无人监听、端口回应但不认这个令牌或 pid 不符、文件损坏，都是陈旧，视为没有工作台并清掉（只在记录仍是被判定的那份时才删，不误删新启动的记录）。第三种情形「无响应」：pid 存在但握手超时（3 秒，忙而非死）——不删、不绕过：CLI 报错退出 1（`the workbench … is running but did not answer`），第二个 `serve` 也拒绝启动，因为绕过会让两个写入者同时存在。

**同 dataDir 两个 `serve`**：第二个拒绝启动，抛 `WorkbenchConflictError`（`another ArgelanderSpace workbench is already running for this data directory (pid …, port …)`），已被它打开的监听随即关闭，第一个的记录不受影响。陈旧记录不阻止启动。登记因其他原因失败（目录不可写等）时 server 继续运行，终端写一行警告，此后 CLI 在本进程执行（等同没有本机制），不静默。

**HTTP 协议**（`operation-routes.ts`；仅在 server 带运行令牌时挂载）：

| | |
|---|---|
| 凭据 | `Authorization: Bearer <token>`，常量时间比较；对端地址能判断时必须是回环。无令牌、错令牌一律 `401 {ok:false,status:"unauthorized"}`，什么都不执行 |
| `GET /api/operations/handshake` | `200 {ok:true,pid}` |
| `POST /api/operations/run` | 请求体 `{ id, params, client? }`（`client`：`{pid, commandLine}`，CLI 如实填，目前仅接收） |
| 200 | 操作自己的结果对象，原样（含 `ok:false` 的答案；CLI 据此退出 0 或 1） |
| 400 | `{ok:false,status:"unsupported",detail}`：请求体坏、id 不在目录、参数不合 schema（未执行；CLI 退出 2）。参数校验用 `parseOperationParams`，与 CLI 本地校验同一函数，detail 相同 |
| 500 | `{ok:false,status:"error",detail}`：处理器抛出（操作可能执行过，也可能没有；CLI 写 stderr `error: …`，退出 1） |

server 端用自己的运行时（`createApp` 里 Copilot 工具共用的那份 `LibraryOpDeps`：同一把库锁，`onChanged` 广播 `library.changed`），所以经 CLI 的写入与 Copilot 写入触发相同的 WS 更新。连接中途断开时 CLI 报 `the workbench … stopped answering; the operation may or may not have run`，退出 1。

## 确认卡（票 04）

`confirm: "card"` 的操作（现有五个：`library.delete_doc`、`argument_library.remove_member`，后者见「论证库领域」，以及 `proposal.judge` / `decide` / `go`，见「提案领域」）经 CLI 发起时，卡片出现在运行中的工作台里；这是 ADR 0015「确认」与契约「操作目录与外部 agent」的实现，界面依据已批准的原型 `.scratch/release-0.2/prototype/03-cli-confirmation/` 方案 A（用户 2026-10-28 审阅）。

**流程。** CLI 选路后，需要确认的操作在没有活工作台时直接答 `{ ok: false, status: "workbench_required" }`（退出 1），不在本进程执行、不启动工作台。有工作台时 `POST /api/operations/run` 在同一请求上挂起：server 先读删除对话框会显示的事实（与 Copilot 共用 `prepareDocDelete`，Doc 不存在、忙、孤儿等照旧直接拒绝、不出卡），再把卡放进**外部请求队列**（`external-requests.ts`，不属于任何 Copilot 会话），等人决定，CLI 不设超时。批准后再核对一次（`recheckDocDelete`，Works、标注数或摘要变了答 `expired`），然后跑与 Copilot 相同的全局物理删除（`applyDocDelete`：输出与标注含归档一并删、从所有 Work 摘除、剩余首个 Doc 递补为主、`library.changed`）。

**五种结局。** 批准：执行并返回结果（退出 0；执行失败按操作结果退出 1）。拒绝：`denied`，退出 3。CLI 被 Ctrl-C 或连接断开：请求的 `signal` 中止，卡片变为 `withdrawn`，不再能批准（server 对已撤回的卡拒绝决定，409），首张撤回卡留到用户点「关闭」，排队中的撤回卡 4 秒后自行消失；已批准的请求不被撤回（点击即提交）。工作台在等待中退出：连接断开，CLI 退出 4；卡片不跨重启恢复。工作台未运行：`workbench_required`，退出 1。退出码全表见上文「输出」。

**页面一侧。** `GET /api/external-requests`（队列）、`POST /api/external-requests/:id/decision`（`{decision: "approve"|"deny"}`；批准的应答等操作完成后带回结果）、`POST …/dismiss`（关闭撤回卡）；队列变化用 WS 帧 `external-requests.changed`（无载荷，页面重读）。只有最早一张卡可决定（其余 409 `not_first`）。**入队前先过卡自己的 schema**（`ExternalRequestQueue.ask`；Copilot 一侧在 `ConfirmationLifecycle.port().request`）：不合 schema 的卡不入队、不出卡，操作答 `status: "error"`、零写入，因为页面按 schema 解析整张列表。页面读列表时也逐条解析：读不出的一条显示为「一条本页读不出的外部请求」，撤回的可 dismiss，等待中的只能「关闭并拒绝」（`deny`，不会批准），其余卡照常显示。决定与关闭要求带 `Origin`（浏览器页面必带），无 Origin 的请求（curl、脚本）403；这不防同账户下伪造头的进程，只防持令牌的 agent 顺手自批。web 在 `src/external-requests/`：卡片内容就是 Copilot 同一 action 的卡（`copilot/confirmations` 的 `CONFIRMATION_KINDS`），批准前问同一套页面守卫（`ConfirmationGuards`，如打开中 Doc 的离开守卫）；批准成功后由决定的那个页面做 Shell 的三态更新（`docDeleted`）。窗口标题加 `(n)` 前缀，等待中有请求时 `beforeunload` 提示。**未实现**：桌面应用的 OS 通知与任务栏角标（页面里没有 Tauri 入口，需要新的宿主桥接，另议）。

**确认卡操作的共用时序。** 目录条目写 `confirm: "card"` 或 `"conditional"`；「判断要不要卡 → 读出卡上要显示的内容 → 询问 → 批准后复核 → 写入」这段时序只写在 `confirmed-operation.ts` 的 `runConfirmed(operation, channel)` 一处，现有操作（`library.delete_doc`、`library.attach_arxiv` 的替换分支、`argument.replace` / `clear`、`argument_library.remove_member`，票 13 起还有 `proposal.judge` / `decide` / `go`，在 `research-write-operations.ts`）两条入口都经它。**操作**（`ConfirmedOperation`，各在 `doc-delete-operation.ts` / `acquisition-operations.ts` / `copilot-argument-tool.ts` / `argument-library-catalog-handlers.ts`）声明 `screen`（无写入的先决判断：直接拒绝、不用卡直接写、或需要卡）、`describe`（读出卡上内容，卡片字段、`object` 与 Copilot 请求用的扁平 `ids` 在这里只拼一次，`externalCardOf` / `copilotRequestOf` 各自组装）、`recheck`、`apply`（写入前调 `gate.admit()`）；措辞仍由 `prepareDocDelete`、`prepareArxivRefresh` 等现有函数定义一处。**入口 adapter**（`ConfirmationChannel`）决定卡放在哪里、各 answer 的呈现与写完后的报告（Copilot：journal、shellSync、record / done；CLI：`asked.settle`）。「无确认通道」的检查在 `preflight`（读之前，CLI 四个操作与 Copilot 的论证图）或 `ask` 里（读之后、问之前，Copilot 的删除与 arXiv）：Copilot 用 `confirmUnavailable`，CLI 无工作台答 `workbenchRequired(...)`（措辞模板与 CLI 前置拒绝同在 `workbench-required.ts`）。真正的写入前最后一道检查是 `Commit.admit`（module 保证 `apply` 先调 `gate.admit()` 才写，否则抛错）：Copilot 的 `op.begin` 登记 journal；「Stop 之后不写」只有 arXiv 的 Copilot adapter 查 `admitting`，删除与论证图按「点击即提交」不查；CLI 的 `admit` 恒放行。CLI 一侧四个操作共用 `confirm-card.ts` 的 `cardChannel`（内部用 `askCard`：「放不下→`rejected`、撤回→`interrupted`、拒绝→`denied`」的拒绝对象直接给出，`nothing` 补全各拒绝文案里的「nothing was …」）；Copilot 一侧每个工具各写自己的 adapter。已保留在 adapter 的差异：「无确认通道」检查的位置（CLI 读之前，Copilot 的删除与 arXiv 在读之后、问之前，argument 在读之前）、argument 读不出图时 CLI 答 error 而 Copilot 重抛。新增一个确认卡操作＝写一个 `ConfirmedOperation`，再在两条入口各接一个 adapter；web 一侧该 action 若已有卡种则自动可显示；队列和折叠栏里的一行摘要在 `summaryOf`（`ExternalRequests.tsx`）按 action 补，撤回与结果文案按需补 `externalRequests.*`。

## 导航（票 05）

`navigates: true` 的操作是「让运行中的工作台打开某处」，只有「打开」：Doc（可带锚点）、Work、Work 的论证图。切面板、翻页、缩放等界面动作仍只在 Copilot 工具里。它们不写任何数据（`effect: read`），但**只有运行中的工作台能执行**：没有工作台时命令答 `{ ok: false, status: "workbench_required" }`（退出 1），不在本进程做事，也**不会启动工作台**（Q23）。

**CLI 命名：选用 `argelanderspace open …`，不用派生名。** 条目的可选字段 `cli: { group, name }` 覆盖 `<domain> <name>` 的派生（只影响 CLI；Copilot 一侧不变）。三个动词分属 Copilot 的三个工具（`workspace`、`library`、`argument`），派生出来是 `workspace open-doc`、`library open-work`、`argument open`，对人和 agent 都不如一组 `open` 好找；票据明文允许。

| 命令 | 条目 id | 参数 | Copilot 对应 |
|---|---|---|---|
| `open doc` | `workspace.open_doc` | `--doc-id`，`--anchor`（可选，仅 CLI） | `workspace` 工具的 `open_doc`；定位用 `reader` 的 `navigate` |
| `open work` | `library.open_work` | `--ref-id` | 无同名动作；Copilot 用界面动作 `select_work`（不进目录） |
| `open argument-graph` | `argument.open` | `--work-id` | `argument` 工具的 `open` |

`workspace.open_doc` 与 `argument.open` 的参数来自 Copilot 原有 schema（`WorkspaceOpenDocSchema`、`ArgumentOpenGraphSchema`），两个工具分发改用 `parseCatalogCall` 取参数，向浏览器要的仍是各自原来的 view action，工具 schema 与说明字节不变。`anchor` 是目录条目唯一的 CLI 专有参数，Copilot 的 `open_doc` 没有（带了会被拒）。`open work` 在 Copilot 一侧没有新增动作（会改工具 schema 与窗口常量）。

**窗口与「最近活动」。** 窗口 = 一个页面（浏览器标签页或桌面应用的 webview）的一条 `/ws`。页面自己生成窗口 id，经 WS 上报（`contracts/src/workbench-windows.ts`）：`window.active`（获得焦点、变为可见、连接时可见、被使用——点击或按键，最多每秒一次）与 `window.hidden`（不可见）；每次（重）连接都重报，因为服务端随 socket 忘掉窗口。server（`workbench-windows.ts`）只记上报的先后（计数器，不是时钟）：
1. 已报过 id 且不是 hidden 的窗口里，最后一次 `window.active` 最晚的那个；
2. 全部 hidden 时，hidden 前最后活动的那个；
3. 没有任何窗口报过 id（没人打开工作台）：`{ ok: false, status: "no_window" }`。
失焦不是上报：用户点到别处但窗口仍可见（另一块屏幕）不改变排序。不会聚焦、弹出或新开任何窗口，页面在后台时用户未必看到跳转。

**流程。** CLI 与确认操作一样 `POST /api/operations/run`；server 处理器先对 Work 类目标查 Library（`readLibrary`），没有这个 Work 直接答 `not_found`，不惊动窗口；然后向选中的那个窗口发 `workbench.navigate` 帧（`{windowId, navId, target}`，只发给这一个 socket），页面经 Shell 与 Copilot 同一套动作执行（`open_doc` → Shell 的 `openDocAction`；带锚点再用 Reader 的 `navigate`；`select_work`；`open_argument_graph`），把**真实结果**用 `window.navigated` 报回，等待 15 秒。Doc 不存在、锚点不存在由页面自己的答案决定。未保存的草稿以 `agent` 来源询问规则处理：被保留即 `leave_blocked`，不弹询问。

**结果**（`NavigationResultSchema`，退出码 0 仅 `ok`）：

| status | 含义 |
|---|---|
| `ok` | 窗口报告已显示 |
| `not_found` | 没有这个 Doc 或 Work；或 Doc 已打开但没有该锚点（detail 说明，Doc 留在无定位处） |
| `not_displayed` | 窗口没能显示：有未保存工作被保留、当时的页面无法执行（如论证图打开时 `open work`）、15 秒未确认、窗口中途关闭 |
| `no_window` | 工作台在运行，但没有任何窗口 |
| `workbench_required` | 没有运行中的工作台（本进程路径与处理器自己都这样答，同一字节） |
| `unsupported` | 参数无效（路由 400，CLI 退出 2，未执行） |

CLI 不对导航操作设 Ctrl-C 撤回；命令被中断时连接断开，server 的请求 `signal` 中止，等待结束，不影响已显示的页面。

## 现有目录条目

| id | effect | confirm | 说明 |
|---|---|---|---|
| `library.read` | read | none | 页面自己的列表/搜索/详情数据 |
| `library.set_main_doc` | write | none | Files 标签的「设为主 Doc」，带 `expectedMainDocId` 做冲突检查 |
| `library.delete_doc` | write | card | Files 标签的「删除文档」：全局物理删除，经确认卡（票 04） |
| `workspace.open_doc` | read | none | 导航：`open doc`（见「导航」） |
| `library.open_work` | read | none | 导航：`open work` |
| `argument.open` | read | none | 导航：`open argument-graph` |
| `discovery.search_ads` | read | none | 只读 ADS 搜索（票 09），见下节 |
| `discovery.explore` | read | none | 探索页对一个 seed 的请求，以数据返回（票 09），见下节 |
| `library.import_works` | write | none | 导入菜单的三种对话框（票 06），见「Library 领域」 |
| `library.attach_local_pdf` | write | none | 本机 PDF 挂为已有 Work 的 Doc（票 06） |
| `library.list_ads_libraries` | read | none | 读用户自己的 ADS libraries 列表（票 06） |
| `library.read_ads_library` | read | none | 读一个 ADS library 的一窗 bibcode（票 06） |
| `library.acquire_arxiv_pdf` | write | none | 「从 arXiv 获取 PDF」（票 06） |
| `library.attach_arxiv` | write | conditional | 「从 arXiv 获取 LaTeX 源码」；替换既有 arXiv Doc 正文时要确认卡（票 06） |
| `library.read_jobs` | read | none | 获取任务状态行（票 06） |
| `argument.read` / `read_reading` / `read_legacy` / `check` / `create` / `update` / `delete` / `undo_delete` / `add_edge` / `remove_edge` / `write_reading` | read / write | none | 论证图的业务操作（票 08；票 05 改到共享 schema 并新增 `read_reading`、`write_reading`、`check`、`read_legacy`），见下节。`read`、`check`、`create`、`update`、`delete`、`add_edge`、`remove_edge` 的目标是一篇 Work（`workId`）**或**一篇 Paper（`paper`），见「Paper 作为目标」 |
| `argument.replace` / `clear` | write | conditional | 整图替换与清空：Work（或 Paper，`paper` 参数）有 `argument.json` 时经确认卡（票 08；`clear` 在共享 schema 下是删除该文件，票 05；Paper 见「Paper 作为目标」） |
| `argument.papers` / `shape` / `judgements` | read | none | 只读 `papers/`（票 14）：Paper 列表；一篇 Paper（`paper`）的图形状与论证库中位数并排；判定是否已在它的图里。只接受 Paper，见「Paper 作为目标」 |
| `reader.read` / `read_image` / `read_svg_image` / `read_page_image` | read | none | 阅读：Doc 全文、插图、页图（票 07），见「阅读与标注」 |
| `text.read_source` | read | none | 文本 Doc 的 Markdown 源（票 07） |
| `reader.create_annotation` / `update_annotation` / `delete_annotation` | write | none | LaTeX/文本 Doc 的标注增改删，CLI 在 `annotation create|update|delete`（票 07） |
| `reader.create_pdf_annotation` / `update_pdf_annotation` / `delete_pdf_annotation` | write | none | PDF 工作台标注增改删，CLI 在 `annotation create-pdf|update-pdf|delete-pdf`（票 07） |
| `sci.run_script` | read | none | 用运行工作台的 Node 运行随包研究技能里一个只读脚本命令（sci-skills 对齐票 03），见「Sci 领域」 |
| `sci.run_script_write` | write | none | 同上，写文件的三个命令（`library merge`、`progress init`、`proposal convert`） |
| `argument_library.read` / `references` / `card` / `uses` | read | none | 论证库的读取、引用计数与卡片查询（sci-skills 对齐票 08），见「论证库领域」 |
| `argument_library.add_member` / `write_links` / `write_notes` / `rebuild` | write | none | 链接清单的成员、连接、Audit Note 与 `library.json` 的重建（票 08） |
| `argument_library.remove_member` | write | card | 移出成员，卡上写明会有几处引用失效（票 08） |
| `proposal.list` / `read` | read | none | 只读 `proposals/`：提案列表；一轮的卡片、边、记录状态、等你处理、问题类别（sci-skills 对齐票 12），见「提案领域」 |
| `proposal.judge` / `decide` / `go` | write | card | 把用户的判定、决定、go 写进 `round-N.progress.md`（票 13）：卡上是将写入的原文行与调用方填的「用户原话」，批准才写；见「提案领域」 |

## Paper 作为目标（sci-skills 对齐票 14）

**Paper 的论证图不另开操作领域，沿用 `argument` 领域，目标从 Work 扩到 Paper**（用户 2026-11-28 确认，规格「拆票时补定 (a)」）。Paper 是 Project 的 `papers/<paper>/` 文件夹，图是其中的 `argument.json`（共享 schema），详见 [research](research.md)「Paper」。

- **目标参数**：`read`、`check`、`create`、`update`、`delete`、`add_edge`、`remove_edge`、`replace`、`clear` 多一个可选参数 `paper`（CLI `--paper <文件夹名>`），与 Work 的 `workId`（`--work-id`）**恰给其一**；两个都给或都不给是参数错误（退出 2，`status: "unsupported"`；规则是 `OperationDef.rule`，CLI、操作路由与 Copilot 的目录解析各自在 `params` 之后应用）。`read` 另有：给 `paper` 时多一个 `mdOffset`（`--md-offset`，读 `paper.md` 的文本），不接受 `edgeOffset` 与 `field`；`ids` 至多 20 个。
- **Paper 没有对应物、不接受 `paper` 的既有操作**：`undo_delete`（Paper 的图没有撤销登记）、`read_reading`、`write_reading`（Paper 没有 `reading.json`）、`read_legacy`（没有旧格式图）、`open`（导航，`open argument-graph` 只开 Work 的图页面）。这些命令没有 `--paper` 选项，给了就是未知选项错误（commander 的一行拒绝，什么都不运行）。
- **Paper 独有的读**：`argument.papers`（列出 `papers/`，至多 100 个一页；翻页参数 `offset`，答复的 `more` 是之后还剩几个。参数不叫 `from`：Copilot 的 `argument` 工具里 `from` 是 add_edge 的卡片 id，同名不同型会让翻页被拒；目录与工具的参数名与类型一致由 `copilot-argument-params.test.ts` 守护）、`argument.shape`、`argument.judgements`（只接受 `paper`）。
- **读出来的状态不会比实际好看**：`papers` 的 `argument`/`paperMd` 只有文件不在（ENOENT）才是 `absent`；版本文件夹数是**确数**、**至少 N**（文件夹里的项目多于读取上限，`truncated`）或**不知道**（文件夹列不出来，`versionsUnreadable`，此时 `versions` 为空只是什么都没看到）；`check` 的输出被运行器截断时答 `truncated: true`、状态 `incomplete`、「至少 N 条」，被截断的最后一行不算一条发现，永远不是通过；`judgements` 认不出的输出行计入 `unrecognised`，Project 没有 `proposals/` 答 `noProposals: true`（「没有提案可比」，不是错误；`proposals` 不是文件夹或读不了则是 `error`）。
- **写入**：只写 `argument.json`；名 `expectedFingerprint`（`null`/`none`：没有文件），文件变了是 `conflict`、什么都不写；`paper.md`、`vN/`、`final/` 逐字节不变；读不了、不合格式的现有文件永不覆盖。逐卡编辑与页面是同一批纯编辑函数（`applyCardEdit`，Work 的 `applyEditRequest` 在它之上加 `undo_delete`），经 `replaceFileAtomically`（与论证库同一写法）落盘。
- **确认**：`replace`/`clear` 是**条件卡**：Paper 没有图时 `replace` 直接写、`clear` 答 `noop`；有图时经 `replace_argument_graph` 确认卡，`object` 是 `{kind:"paper", id}`，带 `versions` 与 `versionsState`、不带 `citations`，另带可选的 `outline`（这次操作使之失效的卡片 id 在各 Version 大纲里被多少个条目列出、来自哪些 Version、确数/至少 N/不知道，digest 绑定，卡上不带 id 清单；任何确认卡入队/发给页面前先过自己的 schema，不合则不出卡、答 `error`、零写入；见 [研究页专题](research.md)「Paper」）；无工作台答 `workbench_required`（CLI 退出 1，零写入）。Paper 文件变了，待决的卡与 Work 的卡一样被重验（`papers/` 的变化也触发 `argument` 重验）。
- **Copilot**：同一个 `argument` 工具、同一批函数（`copilot-argument-paper.ts` 只是把带 `paper` 的调用与 `papers`/`shape`/`judgements` 分给 Paper 的函数），没有第二个工具；工具说明只多一句。
- 目录现有 58 个条目，其中 `confirm: "conditional"` 三个（`library.attach_arxiv`、`argument.replace`、`argument.clear`）。

## 探索领域与 ADS 只读搜索（票 09）

条目在 `packages/contracts/src/discovery-catalog.ts`，处理器在 `packages/server/src/discovery-actions.ts`（`searchAds`、`exploreSeed`），都是只读、不入库、不拿库锁、不广播。

**进目录的与不进的**：进的是业务操作——`search_ads`、`explore`。不进的：界面动作（`filter_discovery`、`search_discovery`、`set_discovery_display`、`select_candidate`、`set_discovery_tab`、`step_exploration`、`exit_exploration`、`discovery_graph_control` 等）与绑定视图的观测 `read_discovery`——它们只改变或报告某个浏览器标签正显示的东西，CLI 没有对应的「标签」。`save_candidate` 也留在 Copilot：它的前提是「候选必须是该标签打开的探索里的节点」，是页面绑定的规则；入库本身的目录路径是 Library 域的 `import_works`（票 06，bibcode 模式），那里才有本进程路径所需的导入流水线（`createLocalOperationRuntime` 目前没有 `importWorks`）。「保存候选不批量」的规则不变。

**Copilot 与目录的对应**：探索动作原本就在 Copilot 的 `library` 工具里，没有 `discovery` 工具，所以目录领域 `discovery` 对应 CLI 组 `discovery`，而 Copilot 侧 `search_ads` 是 `library` 工具的一个动作（`copilot-library-tool.ts` 用 `parseCatalogCall("discovery", …)` 取参数、`runCatalogOperation` 执行，只接受 `discovery.search_ads`）。`explore` 在 Copilot 侧没有同名动作：Copilot 的 `explore_work`/`explore_candidate` 是让用户标签里的页面去探索（界面动作），不返回图给模型，与目录的数据形态不同。

**`search_ads`**：参数 `query`（1–500 字符，ADS 查询串原样传给 ADS）、`limit`（1–50，默认 10）、`fields`（逗号分隔，取自 `title,author,year,pub,citation_count,doi,arxiv_id,abstract`，默认前六个；`bibcode` 总在）。结果 `{ok:true,status:"ok",query,numFound,returned,records:[…]}`；每条最多列 10 位作者并带真实 `authorCount`，摘要超 1500 字符截断并标 `abstractTruncated`。客户端 `AdsSearchClient`（`packages/infra/src/sources/ads-search.ts`）**只有一个 GET**（测试读源码断言），不写缓存、不写文件；token 每次由组合层从凭据库现读（`realAdsSearch`），只进 Authorization 头，不在结果、错误、日志里。失败是答案不是异常，原因可区分：`no_token`（不发请求）、`unauthorized`（401）、`rate_limited`（429，带 `retryAfter`）、`bad_query`（400，ADS 解析不了查询）、`timeout`、`unreachable`（网络失败或其他 HTTP 状态）、`invalid_response`；调用方取消（Copilot 的 Stop）为 `status:"interrupted"`；宿主没有搜索源为 `unsupported`/`unavailable`。不受 Discovery 的 ADS 开关约束（产品里没有只关 ADS 读取的开关，与 ADS libraries 同）。

**`explore`**：参数 `bibcode`（与探索页路由同一个校验 `badDiscoveryBibcode`，现已搬到 `discovery-actions.ts`），结果 `{ok:true,status:"ok",graph}`（`DiscoveryGraph`，含库内成员态）或同形的失败（另有 `not_found`＝ADS 没有该 seed）。与页面共用 `discoverLiterature` 与同一个 ADS discovery 客户端，所以会写该客户端自己的 24 小时 provider 响应缓存（`library/cache/ads-discovery`，派生数据，见 [discovery](discovery.md)）；`search_ads` 没有缓存。

**两条路径**：工作台运行时由它执行（`createApp` 里 `LibraryOpDeps` 的 `adsSearch`/`discoverySource`，即页面路由和 Copilot 共用的工厂，server 的 `makeAdsSearch` 默认 `realAdsSearch`）；未运行时 CLI 用 `createLocalOperationRuntime` 在本进程里用同样的 `realAdsSearch`/`realDiscoverySource`（它接受可选的 `AdapterWiring` 供测试注入 `adsToken` 与 `fetchImpl`；CLI 不传，token 从凭据库读）。两条路径的答案同形。测试：infra `ads-search.test.ts`，server `discovery-operations.test.ts`（本进程、工作台路由、Copilot 工具三条入口；断言只有 GET、token 只在头里、数据夹逐字节不变、每类错误），cli `discovery-operations.test.ts`（命令派生、参数错误退出 2、经工作台的退出码与输出；本进程路径不在 CLI 子进程里测，因为子进程会读测试机器真实的凭据库）。

**窗口常量**：Copilot 的 `library` 工具多了动作 `search_ads`、参数 `fields`、说明一段与基础提示词一句，系统指令加工具 schema 的占用从 81053 增至 81949 字节（+896 B，×4/7＝+512 token），按 project-intake 02 的方法同步了 `copilot-batching.test.ts` 的 `WINDOW_BIG_DOC` 与 PDF 多窗口、`copilot-pdf`、`copilot`、`copilot-text-host` 的窗口、`copilot-argument-read-window` 的 GAP_WINDOW（45000→45512）、`copilot-transcription` 的上限。


## Library 领域（票 06）

条目在 `packages/contracts/src/library-catalog.ts`，参数来自 `library-ops.ts` 的动作 schema；处理器是 `library-actions.ts` 的业务函数本身（`applyLibraryImport`、`applyAttachLocalPdf`、`listAdsLibraries`、`readAdsLibrary`、`applyAcquireArxivPdf`、`applyAttachArxiv`、`readJobs`），Copilot 的 `library` 工具跑同一批函数，所以两个入口的答案、措辞与逐条报告一份。

**进目录的与不进的**：`library-ops.ts` 除界面动作外都进了（`read`、`set_main_doc`、`delete_doc` 早已在）。不进的：`filter_library`、`select_work`、`set_detail_tab`、`set_sidebar`、`set_graph_labels`、`graph_control`、`set_temp_label`（界面动作）、`read_discovery` 与 `save_candidate`（见「探索领域」，CLI 保存候选走 `import_works` 的 bibcode 模式，「保存候选不批量」不变）。

**`import_works`**：`--mode identifier|bibcode|bib --text <文本> [--batch]`。bibcode 模式的文本可含多个 bibcode（空白、逗号、分号分隔），每次至多 200 个，更多答 `rejected` 且什么都不写；`--batch` 是迁入形态（单个 bibcode 也给逐条报告、合并时逐条拒绝、不排自动 arXiv PDF 任务）。含 `superRefine`（`batch` 与 `bib` 不并用、bibcode 非空等），所以条目的 `params` 是显式的 `LibraryImportWorksParamsSchema`，动作 schema `LibraryImportWorksSchema` 与它用同一组字段和同一个检查函数，仍是一处定义。合并既有 Works 的记录仍被拒（`rejected`），写入仍是窄写，逐条 `results`/`entries` 不变。

**`attach_local_pdf`**：`--ref-id --path`（绝对路径，不在 CLI 里按当前目录补全：相对路径答 `path_not_absolute`）。读文件一次、只读，之后是 Files 标签上传自己的服务端路径（PDFium 可信解析、内存余量、页数上限、同 Work 同字节复用、DocMutationRegistry）。Copilot 里该动作受设置 `copilot_file_tools` 约束（关闭则拒绝），那是 Copilot 的权限，在 `copilot-library-tool.ts` 的调用点检查；CLI 与路由上的目录操作**不查**该设置，由调用 CLI 的人（或其 agent 宿主）自己负责读哪个文件，契约「本地 PDF Doc」其余规则照旧。

**`list_ads_libraries` / `read_ads_library`**：只读，token 每次由组合层从凭据库现读，错误区分（`no_token`、`unauthorized`、`rate_limited`……）与文本照契约「ADS libraries」；`read_ads_library` 每次一窗，至多 200 条，`--offset` 翻页。本进程路径用 `realAdsLibraries`。

**`acquire_arxiv_pdf` / `attach_arxiv` / `attach_local_pdf` 与长任务**：它们提交一个任务到 JobRunner（串行队列）并等它结束，答案里有 `job`（`pending` 表示调用在任务结束前就返回了，任务仍在跑，终点用 `read_jobs` 看，不要重复提交）。

- **工作台运行时**：任务排进工作台自己的队列（与页面、Copilot 共用，同一把库锁与 DocMutationRegistry），命令等待至多 `CLI_JOB_WAIT_MS`（240 秒，`app.ts`；低于 Node 全局 fetch 的 5 分钟响应头超时，再长请求会被丢），超时答 `pending`，任务由工作台继续；命令中途被中断也只是停止等待，不取消任务。
- **工作台未运行时（「无工作台的长任务」）**：任务在**本进程**的 JobRunner 里跑（`createLocalOperationRuntime` 按需建 `createAcquisition`：自己的库锁、DocMutationRegistry、`recover: false` 的 JobRunner），命令**一直等到任务结束**才退出，不设上限，因为退出后没有任何东西会继续这个任务；Ctrl-C 终止进程，任务记录停在 `running`/`queued`，下次工作台启动时被标为 `interrupted`，与既有语义一致。这条路径上的 `import_works` 与工作台一样按设置 `auto_ingest_arxiv`（`config.toml`，每次导入现读；`LocalOperationSeams.autoIngestArxiv` 供测试注入）排导入菜单在单个 identifier/bibcode 导入后会排的自动 arXiv PDF 任务，并像上面其他长任务一样在本进程 JobRunner 里跑、**等到这些任务结束才退出**；命令的答案仍是导入结果本身，字节形状与工作台路径相同，任务的终点用 `read-jobs` 看（2026-10-29 用户裁决：两条路径效果相同）。`recover: false`：本进程不改写 jobs 目录里别人的未完成记录，也不在没有写入时建目录。
- **`read_jobs` 在本进程**：直接读 `<dataDir>/jobs/*.json`（运行器每次状态变化都落盘），只读，不建目录、不把任何记录改成 `interrupted`；另一个进程里还在跑的任务按它最后写下的样子显示。

**`attach_arxiv` 与确认卡**：只有「刷新既有 arXiv Doc」（`describeSource` 为 `refresh`）会替换正文并可能丢标注，只有这种调用要卡（`confirm: "conditional"`）；新建 Doc、给只有 PDF 的 Work 追加 LaTeX Doc、以及 `no_arxiv`/`skip`/`not_found` 等拒绝都不需要，在两条路径都直接执行。需要卡时：处理器先做无写入的预读（`prepareArxivRefresh`，Doc 忙、不存在等直接拒绝、不出卡，措辞与 Copilot 共用），把 Copilot 同一种卡 `refresh_arxiv_source` 放进外部请求队列（卡上有 Work 标题、将被替换的 Doc、标注数；web 的 `summaryOf` 与结果文案有对应分支，`externalRequests.*Refresh`）。批准后核对一次（Doc、标注数与版本、Work 的 Doc 列表都与卡所示一致，否则 `expired`、不提交），再提交任务。因为任务可能要几分钟，批准那次页面决定请求在**任务提交后立即**得到 `{ok:true,status:"submitted",jobId}`（页面据此显示「已开始替换」），命令自己的答案仍是任务结束时的 `AcquireOutcome`。拒绝 `denied`（退出码 3）、命令被中断时撤回（130）同 `delete_doc`；工作台在命令等待时退出，因 CLI 无法知道这次是否在等卡，退出 1 并说明操作可能已执行或任务已提交（见上文退出码表），不是 4。**工作台未运行**且这次调用需要卡：处理器答 `{ok:false,status:"workbench_required"}`（退出 1），什么都不改、不提交任务；不需要卡的调用无工作台也照常运行。CLI 对 `conditional` 操作也装 SIGINT/SIGTERM 处理（因为它可能在等卡）。

**窗口常量**：Copilot 的 `library` 工具 schema 与说明文字没有改动（动作、参数、说明字节不变），窗口常量不需同步；`copilot-library-tool.ts` 只是改用 `parseCatalogCall` 取参数，写入类动作的会话内等待、journal 与 `operationId` 去重仍留在该文件。

**测试**：server `library-operations.test.ts`（每个操作的本进程路径与工作台路由、`attach_arxiv` 的批准/拒绝/撤回/过期/无工作台）、cli `library-operations.test.ts`（真实 `bin.js`：帮助、退出码 2、本进程路径含真实 PDFium 与等任务结束、经工作台的 ADS libraries/本地 PDF/确认卡 0·3·130）、contracts `operation-catalog.test.ts`、web `external-requests.test.tsx`。本进程的 ADS libraries 路径不在 CLI 子进程里测（会读测试机器的真实凭据库），由 server 测试以注入 token 与桩覆盖；`acquire-arxiv-pdf` 的网络部分同理。

## 论证图领域（票 08；票 05 改到共享 schema）

条目在 `packages/contracts/src/argument-catalog.ts`，参数是 `argument-copilot.ts` 里各动作的 schema 去掉 `action`（该文件把各动作各自命名，union 由它们组成），处理器在 `packages/server/src/argument-operations.ts`，共用的读、写、确认序列与措辞在 `copilot-argument-tool.ts`。纯编辑在 `contracts/src/argument-library-edit.ts`。**票 05（sci-skills 对齐，2026-11-29）把整个领域从旧存储换成共享 schema 的新存储**（`argument-library/`，见 [argument-graph](argument-graph.md)「操作与 CLI 已切换到共享 schema」），页面已随票 06 切到同一份新存储；旧格式的图只读保留。

**进目录的与不进的**：进的是 Copilot `argument` 工具的业务动作——`read`、`create`、`update`、`delete`、`undo_delete`、`add_edge`、`remove_edge`、`replace`、`clear`，以及票 05 新增的 `read_reading`、`write_reading`（读写 Work 的 `reading.json`）、`check`（运行论证检查并返回发现）、`read_legacy`（旧格式图的只读读取）；打开论证图是 05 的 `argument.open`（`open argument-graph`）。不进的：`select`、`exit`（只改变某个浏览器标签正显示的东西，CLI 没有对应的「标签」）和 `guide`（给出随包上游 `read-a-paper` 的原文与工作台一侧的规则，是 Copilot 一侧的；外部 agent 的方法在它自己安装的 skill 里）。领域没有新增：新操作都在 `argument` 下。

**参数与结果。** 写操作的 `expectedRev` 换成 `expectedFingerprint`（`argument.json` 或 `reading.json` 的内容指纹，字符串或 `null`；`"none"` 与 `null` 等价，读结果里没有文件时写 `none`）。逐卡操作的参数按共享 schema 的卡片形状（六种 kind 且 id 前缀对应、`grounds` 为 `{text, source}` 数组、`sources`/`cites` 字符串数组、End 的 `rank`/`sentence`/`reader`、`figures`）；`create` 带 `argument`（卡）或 `figure`（图卡）二者之一，`patch` 里 `rank`/`sentence`/`reader` 为 `null` 即删去。结果里 `rev` 换成 `fingerprint`，`counts` 是 `{arguments, figures, edges}`，`conflict` 带 `currentFingerprint` 与 `latest`。逐卡增删改必须使整份文件合共享 schema，否则 `invalid`（带 schema 的问题清单）、零写入；图规则问题（环、无人使用却非 End）不拒绝。`paper.id` 必须等于该 Work 的引用键（`rejected`，零写入；`replace` 里省略则由工作台填入）。

**CLI 命名：挂在 `argument` 组下，不另取组名。** 组里原有的 `argument get` / `argument put` 已退役：不论参数，stdout 空、stderr 一行固定文案指向 `argument read` / `argument replace`、exit 1（文案与 golden 见 [argument-graph](argument-graph.md)，冻结面的修订见 [contracts](contracts.md)「与 sci-skills 对齐」第二款）；`registerOperationCommands` 遇到已存在的组就地增加子命令，不动已有的两个。新子命令名 `read read-reading read-legacy check create update delete undo-delete add-edge remove-edge replace clear write-reading`（按目录顺序）。

**嵌套参数。** `create` 的 `argument`/`figure`、`update` 的 `patch`、`replace` 的 `graph`、`write_reading` 的 `reading`、`read` 的 `ids` 是对象或数组，是值为 JSON 文本的选项（`--argument '{...}'`；与 07 的标注 `--target` 同一套机制）。整个参数对象（含 `workId`、`expectedFingerprint`）也可写在一个 JSON 里：`argelanderspace argument create --json params.json` 或 `... --json -`（`--json` 不能与参数选项同用）。`expectedFingerprint` 可为 `null`（字面）。

**执行与两条路径。** `OperationRuntime` 的可选 `argument: ArgumentOpDeps`（`dataDir`、**论证库锁**、Work 查询〔含引用键〕、变更通知、撤销记忆、可选的 `citations`〔该引用键在论证库里的位置：`argument-library-operations.ts` 的 `citationStanding`，工作台的 `app.ts` 与本进程路径的 `local-operations.ts`〔有 `sciScripts` 接缝才知道 Project 根〕都提供；没有则卡上写「未知」〕、可选的脚本运行器 `sci`）。工作台里就是 Copilot 工具、页面 `PUT /api/works/:workId/argument` 共用的那一份（`app.ts` 的 `argumentOps`：同一把 `argumentLibraryLock`、同一个 `argument.changed` 广播——它同时重核对待决的确认卡）；`createLocalOperationRuntime` 为本进程路径造自己的（自己的锁、无通知、运行器取自 `sciScripts`）。读与逐条编辑 = 纯编辑（`argument-library-edit.ts`）＋页面 PUT 的写入函数（`writeArgumentForWork`：锁内指纹检查、锁内「Work 仍在库」检查与 `paper.id` 检查）；读按固定上限分批，`note` 说明如何续读；措辞与 Copilot 共用 `copilot-argument-tool.ts` 导出的构件。写入要 `expectedFingerprint`，与存储不符答 `conflict` 并带最新内容，不写。

`undo_delete` 的记忆在工作台进程里（与 Copilot 同一份）：经运行中的工作台，`delete` 之后的 `undo-delete` 可用；本进程路径每条命令一个新进程，没有记忆，`undo-delete` 答 `not_found`（措辞与 Copilot 重启后同）。

**确认：`conditional`。** 该 Work 没有 `argument.json` 时 `replace` 直接写、`clear` 答 `noop`。有文件时先校验提议的新文件（不合法或 `paper.id` 不对的在出卡前就以 `invalid`/`rejected` 返回，不打扰用户），再放一张 `replace_argument_graph` 卡（Copilot 的同一种卡，`mode` 为 `replace`/`clear`，写明文献标题、现有与新图的卡片数和边数、**将失效的引用数 `citations`**〔`member{broken, unreadable?}` / `not_member` 不显示 / `unknown` 显示「未知」；`broken` 的口径：`clear` 是提案与 Paper 里对该键所有卡片的引用，`replace` 只算对新图里**不再存在**的卡片 id 的引用，仍存在的卡不算；读不了的提案/Paper 文件不当 0，`unreadable` 是它们的个数，卡上写「至少 N 处，另有 M 个文件读不了」；链接清单读不了则 `unknown`〕，绑定文件内容指纹**与该键下每张卡的引用计数及读不了的文件数**的摘要，`baseRev` 恒为 0），批准后核对文件与引用仍是卡片所示，否则 `expired`，零写入；点击时链接清单读不了而卡上曾有确定的数字，是系统错误（`error`），不是变化。**空图不是合法的论证文件，所以 `clear` 是删除 `argument.json`**（`reading.json` 与 `figures/` 保留）。拒绝为 `denied`（退出码 3），CLI 离开为 `interrupted`/130，工作台没运行为 `workbench_required`（退出 1，零写入；处理器自己答，所以 CLI 对 `conditional` 不像对 `card` 那样一律先拒绝——没有文件的 `replace` 在无工作台时本进程照常执行）。`conditional` 的 CLI 命令与 `card` 一样在 Ctrl-C 时撤回卡片。覆盖已有的图只能经确认卡，没有 `--replace` 之类的参数可代替（[contracts](contracts.md)「操作目录与外部 agent」）。

工作台一侧，卡片内容用 Copilot 的 `replace_argument_graph` 卡，`ExternalRequests.tsx` 的 `summaryOf`（队列与折叠栏的一行）与结果文案（`externalRequests.*Argument`）按 action 补，卡体（`copilot/confirmations/replace-argument-graph.tsx`）新增 `citations` 一行；批准成功后不做 Shell 的 Doc 三态更新。

**新增操作的要点。** `read_reading` 返回 `reading.json` 的内容、状态（`absent`/`ok`/`invalid`）与指纹（存在但读不了的文件答 `error`，不给指纹，不答 `none`）；`write_reading` 比对 `reading.json` 自己的指纹（与 `argument.json` 的指纹互相独立），形状按 `ReadingFileSchema`，已存在而不可用的文件永不覆盖；`check` 经运行器调随包的 `library check <论证库里该 Work 的文件夹>`，把 `error:`/`warning:` 行解析成 `{severity, source, message, cards}` 的发现并并入工作台自己的发现（`paper.id` 与引用键不一致、`native` 卡有入边）；无运行器时只给工作台的发现并在 `note` 里说明；结果带 `graphRules`（`ran` / `partial` / `not_run`，保守判定，只有 `ran` 表示图规则〔环、End、无路径〕查过：脚本退出 0，或失败时每行 `error:` 都是图规则的固定开头；`partial` 是脚本在图规则之前因悬空边、重复 id/边、`reading.json` 问题〔含没有此文件〕提前停下，`note` 点名挡住的那条发现；`not_run` 是没运行、没文件、没运行器、`reading.json` 读不了、超时、被中断、崩溃），其余发现与 `note`（带不可信文本标记）照给；工作台不替用户创建 `reading.json`；详见 [argument-graph](argument-graph.md)；`read_legacy` 给旧格式图（只读，不转换；Copilot 里按窗口余量截文字）。

## 阅读与标注（票 07）

条目在 `packages/contracts/src/reader-catalog.ts`（领域 `reader`，即 Copilot 的 `reader` 工具）与 `text-catalog.ts`（`text.read_source`）；执行在 `packages/server/src/reader-operations.ts`，数据接缝 `ReaderOpDeps` 由 `reader-ops-deps.ts` 的 `createReaderOps` 建出（从 `app.ts` 里原来的内联块搬出，行为不变）。

**CLI 组。** 读取留在 `reader`：`reader read`、`reader read-image`、`reader read-svg-image`、`reader read-page-image`；`text read-source`。标注写入放进新组 **`annotation`**（条目的 `cli` 覆盖，Copilot 一侧仍是 `reader` 工具的原动作名）：`annotation create|update|delete`（LaTeX/文本 Doc）、`annotation create-pdf|update-pdf|delete-pdf`（PDF 工作台标注）。冻结的 `annot` 不动，仍是真只读的列表；`annotation` 是另一个组，二者在 `--help` 里并列。顶层既有的 `read`、`show`、`ref` 等不变。

**进目录的与不进的。** 进：整份阅读（LaTeX/文本的 reading 或 PDF 各页文字）、插图、SVG 渲染、PDF 页图、文本源，以及上面六个标注写入。不进：Reader 的界面动作（`navigate`、`jump_back`、`set_panel`、`set_right_tab`、`retry_sync`、`set_text_view`，PDF 的翻页、缩放、搜索、`open_annotation`、`download_original`）；`undo_pdf_annotation`/`redo_pdf_annotation`（撤销栈属于一次 Copilot 会话，且只在服务重启前存在，CLI 无对应概念）；文本 Doc 的 `create`、`save_source`、`add_pdf_image`、`validate`、`generate`（写源文或发布正文，不属于本票，留给后续）。

**参数。** 就是 `reader-ops.ts`、`pdf-annotation-ops.ts`、`text-ops.ts` 里动作 schema 去掉 `action`。PDF 的 create 与 update 带 `superRefine`/`refine`，不能 `omit`，所以那里写了 `PdfCreateAnnotationParamsSchema`、`PdfUpdateAnnotationParamsSchema`，动作 schema 与它共用同一个 shape 与同一个校验函数，规则只写一处。

**写入走哪条路径。** 标注写入（`runReaderWrite`、`runPdfWrite`）只调 `ReaderOpDeps.write` / `pdf.write`，那就是 server 的标注访问路径（`annotations-access.ts` 的 `commit`、`pdf-access.ts` 的 `writeAnnotation`），三态指纹规则、「无法计算是系统错误不当作 mismatch」、归档只发生在这条路径上，都在那里，这里一行没有重写。工作台运行时用工作台自己的那一份（与页面 PUT、Copilot 共用同一把 `annotationLock`）；未运行时 `createLocalOperationRuntime` 用**同一份模块**在本进程建一套（自己的锁、`DocMutationRegistry` 为空、不通知）。所以：
- 读（`reader read`）走 `peek`：只读，不归档，旧内容的标注只是不列出，一个字节不动；
- 写在读到的 epoch 已不是当前时：指纹成功但不同 → 访问路径照旧归档旧批次并建空 current，本次写入答 `conflict`（`reason: document_changed`，带 `archivedOlder` 与条数），写入的内容不落盘；指纹无法计算、IR 或 current 损坏、资产丢失 → 答 `error`，退出 1，不归档、不重写；Doc 不存在 → `not_found`；归档写不进去 → 原 current 保持原样；
- 跨进程同一 Doc 并发写仍不支持（I013 的边界不变）；同一 dataDir 有工作台时 CLI 交给它，没有时才在本进程做，两条路径逐字节同形（测试比对）。

**与 Copilot 的关系。** 标注写入：Copilot 的 `reader` 工具对 `create_annotation`、`update_annotation`、`delete_annotation`、`create/update/delete_pdf_annotation` 用 `parseCatalogCall` 取参数，执行与措辞来自同一对函数 `runReaderWrite`/`runPdfWrite`（操作记录里的 status/label/rev 也由它们给出），行为与旧版一致（`copilot-reader*` 测试未改全过）。PDF 写入的撤销历史按 `conversationId` 分，目录操作用自己的范围 `operation-catalog`，既不能撤销某个会话的改动，也不会被会话撤销；经 CLI 的写入对会话相当于「别人改了」，会让它的历史按既有规则终止。**读取不是同一套代码**：Copilot 的 `read` 要按模型窗口余量分批、按账本重投递、图片作 image part；CLI 没有窗口，`reader read` 一次给整份（`from`/`version` 仍可取后面的部分），图片作 `data`（base64）放在 JSON 里。两边只共用参数 schema 与读取接缝。工具的 schema 与说明字节没有变，**窗口常量不用动**（系统指令加工具 schema 仍是 81949 B）。

**图片。** `read-image` 只给 PNG/JPEG/WebP（其余原样拒绝，不转换）；`read-svg-image` 先做与 Copilot 相同的安全检查，再用可选的 resvg 渲染，没装则答 `unsupported`；`read-page-image` 用同一份已校验的原件字节和 PDFium。单张上限同 Copilot（`PDF_IMAGE_MAX_BYTES`），超过答 `rejected` 并提示减小 `--long-edge`。CLI 输出可能是几 MB 的 base64，外部 agent 要自己落成文件才能看图。

**测试。** server `reader-operations.test.ts`（本进程、工作台路由与 Copilot 工具三个入口答案和文件逐一相同；三态各分支与系统错误〔IR 不是 JSON、IR 不合 schema、current 损坏、资产丢失、归档写不进〕；读取不写盘；PDF 的增改删与页图；插图；文本源）；cli `annotation-operations.test.ts`（真实 `bin.js`，工作台未运行与运行两条路径各一遍：读、增改删、冻结的 `annot` 在其后仍列出并保持键序、三态、参数错误退出 2、`--json`、PDF）；contracts `operation-catalog.test.ts`（条目、CLI 位置、JSON 选项、PDF 校验仍在）。冻结的 `annot` golden（`agent.test.ts`）未改全过。


## Sci 领域：运行随包研究技能的脚本（sci-skills 对齐票 03）

[契约「与 sci-skills 对齐」第七款](contracts.md)（运行随包脚本的入口只运行随包目录内的脚本，不接受任意路径）、[ADR 0016](adr/0016-sci-skills-upstream-method.md)（校验脚本保持原样，工作台提供入口用自带的 Node 运行随包那一份，Copilot、CLI 都能调）的实现。桌面包自带的 Node 不在 `PATH`，应用又不改 `PATH`（契约「应用不替用户修改系统 PATH」），所以研究技能里的 `node <skill-dir>/scripts/…` 在工作台里跑不起来；这个入口用 `process.execPath` 起同一个脚本。条目在 `packages/contracts/src/sci-catalog.ts`，脚本表在 `sci-scripts.ts`，运行在 `packages/server/src/sci-scripts.ts`（`createSciScriptRunner`、`runSciOperation`），Copilot 工具在 `copilot-sci-tool.ts`。

**两个操作，因为一个条目只有一个 effect。** `sci.run_script`（`effect: read`）只放只读命令，`sci.run_script_write`（`effect: write`）只放写文件的三个；都是 `confirm: "none"`（规格拆票补定 (e)：它们写的都是可由输入重建的文件）。选择：拆成两个操作，而不是一个操作加「写与否」由命令名决定。理由：目录里 effect 写进条目、Copilot 的写入要走 journal 与 `operationId`、CLI 的帮助与 skill 都靠 effect 区分读写，一个条目里读写混装会让这三处都要另做判断；拆开后 `command` 在两个条目里是不同的枚举，写命令送到读操作里在 schema 层就被拒（退出 2），不会走到运行。代价：条目名多一个。命名：领域 `sci`，操作 `run_script` / `run_script_write`，CLI `sci run-script` / `sci run-script-write`，Copilot 新工具 `sci` 的两个动作同名（`SCI_TOOL_ACTIONS`）。

**参数**：`script`（`library`、`proposal`、`progress`、`paper-argument`、`paper`）、`command`（枚举，两个操作各自的并集）、`args`（字符串数组，至多 64 个；CLI 是值为 JSON 文本的选项 `--args '["papers/x"]'`，或整个对象用 `--json`）、可选 `stdin`（文本，至多 1 MiB，按 UTF-8 字节；目前白名单里没有读标准输入的命令）、可选 `timeoutSeconds`（1–300，默认 60）。**脚本名与路径映射、各脚本的命令都是写死的表**（`SCI_SCRIPTS`）：`library`→`skills/build-argument-library/scripts/library.mjs`（`check`、`merge`〔写〕、`card`、`uses`）、`proposal`→`skills/research-proposal/scripts/proposal.mjs`（`check`、`convert`〔写〕）、`progress`→`skills/implement-proposal/scripts/progress.mjs`（`fingerprint`、`init`〔写〕、`align`、`check`、`status`）、`paper-argument`→`skills/build-paper-argument/scripts/paper-argument.mjs`（`judgements`、`shape`、`check`）、`paper`→`skills/write-paper/scripts/paper.mjs`（`lint-outline`、`check`、`cites`）。命令集合读自各脚本自己的 `run` 分派，表与脚本的对应由 contracts 的 `sci-scripts.test.ts` 钉住：命令集、写文件调用（每个脚本里 `writeFileSync` 之类只出现在标为写的命令里）、它加载的文件（import 与 `new URL(…, import.meta.url)`）、不含子进程与网络调用。上游固定提交换新版本时，这个测试先红，读过再改表。

**`ads` 不在表里**：上游 `find-papers/scripts/ads.mjs` 从 `~/.ads/dev_key` 读 ADS token，而契约「凭据存储的范围」规定 ADS token 只从凭据存储读、`~/.ads/dev_key` 不再生效，经工作台入口运行它是否算工作台读取该文件，没有被放行，也没有被裁定。工作台里搜 ADS 用 `discovery.search_ads`（Copilot 是 `library` 工具的 `search_ads`）；`ads.mjs` 的 `search`／`similar`／`useful` 各对应的查询写在适配说明里，`find-papers` 因此可以启动（见 [research](research.md)「入口列出什么、什么时候不可用」）。核实结果：`paper.mjs cites` 不 import、不调用 `ads.mjs`，也不联网（`sci-scripts.test.ts` 断言五个脚本及其 import 的文件不含子进程、网络与 `process.env`/`homedir`）；它只读 paper 的 `argument.json`、`paper.md` 里 `**Library**:` 指的文件夹下各 `meta.json` 的 `bibcode`，列出 `key=bibcode`，所以不放行 `ads` 对 `write-paper` 没有影响，`cites` 照常可跑。`argument-output.md` 与 `text-brief.md` 提到 `ads.mjs` 只是说「`cites` 的 bibcode 也可来自 find-papers 的 ads.mjs 记录」，没有调用。其余四个脚本也不联网、不读 `~/.ads/dev_key`。因此白名单里没有需要「暂不放行」的联网子命令。

**执行**（`createSciScriptRunner`，工作台与 CLI 本进程路径是同一个函数）：
- 起 `process.execPath` 为子进程，参数是 `[<随包脚本绝对路径>, <command>, ...args]`，不经 shell；cwd 是 Project 根；环境最小化——只留 `PATH`/`Path`、`SystemRoot`、`TMPDIR`/`TEMP`/`TMP`、`LANG`/`LC_ALL`/`LC_CTYPE`、`TZ`，不透传令牌、`HOME`、`NODE_OPTIONS` 等（先例：Writer 的编译把子进程环境清空后只放需要的变量——`bwrap --clearenv`，无沙箱时 `replaceEnv`，见 infra `tex/sandbox.ts`、`tex/compile.ts`；这个入口沿用同一做法，不沿用摄入 TeX 子进程的合并环境）。通用的起进程、超时、杀进程、输出截断、abort 在 infra `runBoundedProcess`（不依赖 TeX，`runTexProcess` 没有改动），白名单、路径规则、哈希核对、原子改名留在 server。
- **运行前核对**脚本及其加载的文件（`SCI_SCRIPTS[…].loads`：脚本本身、它 import 的同族脚本、`json-schema.mjs`、读取的 schema）与 `sci-skills/PINNED.json` 记录的大小与 SHA-256，缺文件、记录缺项或不一致即 `integrity_failed`（带 `files`），不运行（票 02 的发现：用户可写位置上的副本可能被改）。已知限度：核对与 Node 加载之间有一个窗口，能在此刻改写随包目录的人仍可抢先；`PINNED.json` 与脚本在同一目录，所以它发现改动与损坏，发现不了连记录一起改写的副本（记录本身的哈希只在仓库测试里钉着）。
- **路径**：读与写分开规定。每条命令在 `SCI_COMMAND_RULES` 里声明位置参数个数与每个参数是什么（文件 `path`、脚本会遍历的文件夹 `folder`、`proposals` 目录、只能在论证库内的 `library_path`、不是路径的名字 `text`），哪些选项取路径（`--root` 是基准文件夹，`--library`、`--argument` 是文件），不在表里的选项一律拒绝，**同一个选项在参数里出现两次也拒绝**（对所有带选项的子命令统一处理：运行器只会按一个值检查，脚本却可能取另一个，第二次安全复审 A1；`--help` 单独可用）；`SCI_COMMAND_RULES`（server：路径规则）与 contracts 的 `SCI_SCRIPTS`（脚本、命令、读写、加载的文件）保持两张表，因为前者含 server 专有的路径与目录规则，不该进 contracts，两表的键由测试逐条对齐。
  - **两类性质：写入是保证，读取是护栏**（契约「与 sci-skills 对齐」第三、七款把读取写成「认可读取面」「不接受任意路径」，本文只写事实：读取一侧的限制是护栏）。**写入是保证**：只写固定位置（`<dataDir>/argument-library/library.json`；`proposals/<name>/` 下由 `init`/`convert` 生成的文件），已有目录项不覆盖，merge 原子并在工作台内加锁；经多轮安全复查，写侧未被攻破。**读取是护栏，不是安全边界**：位置检查、`..` 与符号链接拒绝、文件夹遍历，是为了让照说明行事的 agent 不把内部 JSON（文献库的 `library.json`、IR、标注）当作文献接口来用（契约第三款的本意）；它**不防本机上有意绕开的调用方**——无工作台时 CLI 的 Project 根是调用时的 cwd、dataDir 可由 `--data-dir` 指定，两者都由调用方决定，换一个 `--data-dir` 或换 cwd，读排除就不覆盖原来的数据；而调用方本来就以用户身份在本机运行，可以直接读这些文件；Copilot 的 `read` 工具同样不限路径。下面各条里说「拒绝」的读侧规则，都应按护栏理解。
  - **检查什么就把什么交给脚本**：每个路径参数先看有没有 `..` 段，**有就直接拒绝**（符号链接后接 `..` 会让内核从链接指向的地方回上一级，与文字消去 `..` 的结果不是同一个文件，所以无法靠文字判断）；没有则取 realpath（目标尚不存在时，取已存在的最深父目录的 realpath 再拼上剩余部分），对这个规范化绝对路径做位置检查，**通过后把它作为参数传给脚本**，不再传原样字符串；内核解析的与运行器检查的因此是同一个路径。名字类参数（`judgements` 的 `<name>`、`card` 的 `<paper:card>`、`fingerprint` 的卡片 id）不是路径，原样传。**脚本输出里因此出现绝对路径**（`ok /…/papers/aa`、`wrote …`、报错里的路径）：Copilot 与 CLI 的返回值如实保留，不改写成原样的相对路径（只有 merge 的临时路径改写成 `library.json`，见下）。写命令里脚本按参数推导输出位置（`progress init` 由 `round-N.json` 的目录与文件名推导 `round-N.progress.md`，`proposal convert` 推导 `round-N.json`）：绝对路径下推导结果与运行器预先检查的位置一致（测试覆盖绝对路径、Project 根本身经链接到达两种情形）。`paper-argument check` 以 `basename(dirname(路径))` 作 paper id，现在是解析后的目录名。
  - **读范围**：路径参数按上面解析后必须在 **`<dataDir>/argument-library/`**（及其下所有文件），或在 Project 根之内且**不在 dataDir 里**；文献库的 `library.json`、`output/<doc>/…json`（IR）、`annotations/` 等 dataDir 里的其余一切，作为参数点名时被拒绝（契约第三款的本意：本例外不把 IR、文献库的 `library.json` 或标注文件当作文献接口），dataDir 在 Project 根内时也一样，经 Project 内的符号链接也一样（链接解析后落在 dataDir 受限位置或根外即拒绝；解析后落在允许位置、路径里没有 `..` 的链接照常可用）。**这是护栏，不是安全边界**（见上「两类性质」与限度）：它只看参数；被检查文件的内容里点名的路径不在此列，无工作台的 CLI 路径上 dataDir 与 Project 根还由调用方指定。
  - **目录参数与其内部的链接**：脚本会当文件夹遍历或按固定文件名读取的参数，在 realpath 与位置检查之后，运行器**有界遍历其下的目录项（用 `opendir` 逐项读加 `lstat`，不打开文件），遇到任何符号链接——不论指向哪里——即拒绝**。上限：条目总数至多 **5000**（`SCI_WALK_MAX_ENTRIES`，逐项读，读到第 5001 项即停并拒绝并说明，不先把整个目录列完；strict 分支里为判断「更深处是否非空」而读的内层目录项也计入同一个总数）；对内容由脚本随意读取的文件夹，深度至多 **3 层**（文件夹自己的直接子项是第 1 层，`SCI_WALK_MAX_DEPTH`；第 3 层上还有非空子目录即拒绝并说明）；`proposals` 目录只走脚本读的两层（`<name>/<file>`，`SCI_PROPOSALS_WALK_DEPTH`），更深的内容不看、不拒。逐个读脚本确定的全集：`library check <文献文件夹>…`（文件夹遍历，深 3）；`progress status`、`paper-argument judgements` 的 proposals 目录（深 2）；`paper cites <Paper 目录>`（遍历，深 3）；`paper check <版本目录>`（遍历其上一级的 Paper 目录，深 3，含该版本目录）；`paper lint-outline <大纲>`（遍历大纲上两级的 Paper 目录，深 3）；这三个 `paper` 命令派生出来的 Paper 目录同样要通过位置检查；`progress init`、`proposal convert`（`proposals/<name>/` 遍历，深 2，因为 init 会读同目录别的轮次）；`paper-argument check` 的 `--root`：Project 根本身通常就是 `--root`，整树遍历代价过高，**只检查脚本实际会列出的 `<root>/proposals`**（没给 `--root` 时是 Project 根；`proposals` 本身是链接即拒，否则按 proposals 目录遍历，深 2），根下其余目录没有检查；`paper` 的三个命令的 `--root` 只是 Paper 点名的路径的基准（`paper.md` 里的 `**Library**:`、图与数据文件），做位置检查，不遍历。`library merge` 的链接清单里的 `papers[].dir`、其 `argument.json`、`reading.json` 解析后必须在 `argument-library/` 内（运行前预读，不逐项遍历）。
  - **写目标是三个固定位置，不是任意路径**：`library merge <list> <out>` 的 `<out>` 解析后只能是 `<dataDir>/argument-library/library.json`，链接清单 `<list>` 须在 `<dataDir>/argument-library/` 之内（dataDir 不在 Project 根内时论证库目录照样可写，写目标按 dataDir 而不是 Project 根判断）；`progress init <round-N.json>` 与 `proposal convert <round-N.canvas>` 只对解析后恰在 `<Project 根>/proposals/<name>/` **直接下**的 `round-N.json` / `round-N.canvas` 运行（`<name>` 一级，不能再深，也不能是别的文件名），生成 `round-N.progress.md` / `round-N.json` 在同一目录。因此原先能写到 `argument-library/<key>/argument.json`、`proposals/<name>/round-N.json`、任意 `notes.md` 的路子都被拒（这三个写命令的位置在启动前就被判定，不合即 `rejected`，不启动脚本）。
  - **生成的位置先 lstat**：将生成的文件所在位置已存在**任何**目录项（普通文件、目录、符号链接——悬空的也算、硬链接数大于 1 的文件）一律拒绝，不交给脚本（上游用 `existsSync` 判断存在，悬空符号链接返回 false，随后 `writeFileSync` 跟随链接写到别处，所以不能只信脚本的「已存在」检查）；`proposals/<name>/` 须是真目录，`argument-library/` 不能是链接。`library.json` 本身可以已存在，但须是只有一个硬链接的普通文件（改名替换它，不跟随链接）。
  - **`library merge` 原子化并入锁**：运行器把脚本的输出参数换成论证库目录内的临时文件（`.library.json.<随机>.tmp`：点开头，不会是任何文献文件夹〔`decodeFolderName` 不认点开头的名字〕、`library.json`、`shorts/`、`writing/`，`watch.ts` 的论证库监视按文献文件夹的 `argument.json` / `reading.json` / `figures/` 取指纹，所以看不到它），名字先以 `wx` 占住，脚本退出 0 后由运行器 `rename` 成 `library.json`；失败、超时、被中断都删掉临时文件、`library.json` 保持原样。**权限位**：改名前把临时文件的权限位设成被替换的 `library.json` 的（原来没有 `library.json` 时用常规文件权限，即 `0o666` 按进程 umask）；临时文件以 `0600` 建立，所以脚本写入期间不会比最终文件更开放。这是对「不改写参数」的局部修订，只限 merge 的输出参数，原因是上游 `writeFileSync` 直接截断写入，SIGKILL 落在写入中途会留半个文件。脚本打印的 `wrote <路径>` 一行里是临时路径，运行器在返回的 `stdout`/`stderr` 里把它**改写成 `library.json` 的路径**（保留临时路径会让调用方以为文件叫那个名字，而它在返回时已经不存在）。工作台路径上整个 merge 在 `argumentLibraryLock`（论证库页面的写入用的同一把锁）内执行；CLI 无工作台的本进程路径没有别的写入者，只有一把本进程内的锁；两个进程同时写同一文件不支持（契约第一款）。
  - **链接清单的预读只读普通文件**：merge 运行前由运行器预读链接清单（至多 4 MiB 的 JSON）。先 `stat`（跟随链接）：不是普通文件（FIFO、设备、目录）就拒绝，**不打开、不调用同步读**（此前指向 FIFO 的链接会让同步读冻结整个事件循环）；是普通文件才以 `O_NONBLOCK` 打开，再 `fstat` 一次确认（`stat` 与打开之间被换成管道也不会阻塞）并按句柄读。预读的与交给脚本的是同一个解析后的路径。每个 `papers[].dir`（相对链接清单所在目录，规则不变，与脚本一样用 `path.resolve` 在文字上消去 `..`）及其 `argument.json`、`reading.json` 解析符号链接后必须在 `argument-library/` 之内，否则 `rejected`。
  - **限度（如实）**：
    - **被检查文件内容里点名的路径，由脚本照常读取，运行器不知道也不检查**：`paper check` 按文本读 `argument.json`/大纲/`.tex` 点名的文件并只提取数字；`paper.md` 的 `**Library**:` 指的文件夹（`paper cites` 读其下各 `meta.json` 的 `bibcode`，`paper check` 读其 `writing/` 下的 `section-guide.md`、`labels/`）；图与数据文件的 `file`（`library check`、`paper-argument check` 只测存在，`paper check` 读至多 5 MB 的文本）。`--root` 本身受位置检查，其下被这样点名的路径不受；
    - `progress status` / `judgements` 会打印 `proposals/` 下各轮 `round-N.json`、`round-N.progress.md` 里的 Claim、Result 文本（读，不是保护）；`paper cites` 遇到 JSON 解析错误时报错信息可能回显片段；`library check`、`paper-argument check` 同样可能在报错里带出文件内容的一小段（窄回显）；这些文件都在上面的位置检查与遍历之内，所以带出的是允许位置里的内容；
    - **读侧不防有意绕开的调用方**（A2）：无工作台时 CLI 的 Project 根是 cwd、dataDir 可由 `--data-dir` 指定，调用方本来就以用户身份运行、可以直接读这些文件；Copilot 的 `read` 工具同样不限路径。读侧规则只让照说明行事的 agent 不走内部 JSON；
    - **非 UTF-8 文件名**的目录项不被遍历识别（Node 解码文件名为字符串，其中的符号链接不会被发现）；脚本同样读不到这样的名字，所以不构成额外的读取面，但遍历不能据此给出「没有链接」的保证；
    - **读侧的硬链接无法从路径判断**：指向文献库文件的硬链接在路径上与普通文件无异（写侧会拒绝硬链接数大于 1 的 `library.json`，读侧没有对应检查）；
    - **子进程内存不设上限**，只有超时（默认 60 秒、上限 300 秒）与输出上限；
    - **工作台进程内各目录位置（Project 根、dataDir、论证库目录）只在创建运行器时解析一次**，之后目录被换成链接、或工作台换了文件夹，已创建的运行器仍按启动时的解析结果判断；
    - **重复选项被拒绝**：同一选项出现两次一律 `rejected`；
    - merge 会把链接清单 `papers[].dir` 指到的文件夹合进 `library.json`（所以那些文件夹必须在论证库内；图 `file` 只测存在）；
    - 检查与启动之间有一个窗口（路径、遍历、生成位置的 lstat、预读、以及随包文件的哈希核对都一样）：能在此刻改动磁盘的本机进程仍可抢先，这个入口不防本机上有写权限的另一个进程；
    - **宿主进程被强杀或崩溃时**（`SIGKILL`、断电）：`library merge` 的 `.library.json.<随机>.tmp` 会残留在论证库目录里，已经启动的脚本可能作为孤儿进程继续跑完（并写完它的临时文件，不会写到别处）；`library.json` 不受影响（改名只在宿主确认退出码 0 后发生），残留的临时文件需要用户手动删除，它们是点开头的文件，论证库的读取与监视看不到；
    - **输出截断落在临时路径中间时**：返回值里 merge 的临时路径只在整段出现时才被改写成 `library.json`；截断恰好把它切成两半时，残段不会被改写（看到的是 `.library.json.` 开头的片段），不影响结果与文件；
    - **平台**：macOS 的大小写不敏感卷与 Windows 的路径（盘符、反斜杠、大小写、短文件名、`\\?\` 前缀）**未实测**；`..` 段的拒绝按 `/` 与 `\` 都拆，realpath 与位置比较用 Node 的 `path` 和 `realpath.native`，在大小写不敏感卷上两个只差大小写的写法可能被当成不同位置；
    契约「Copilot 的文件与命令工具不受本契约保护」不变，这个入口不是对它的保护：Copilot 用户把文件工具设为 `ask` 或 `auto` 时它本来就能用 `bash`、`write`、`read`，而 `sci` 工具与文件工具同开同关（见下）。这些规则约束的是经这个入口的调用（照说明行事的 agent），约束的对象是**参数**，不是脚本读到的一切；写侧的固定位置是保证，读侧是护栏。
- **超时与输出**：默认 60 秒、上限 300 秒，超时 `SIGKILL`；stdout 与 stderr 各留前 128 KiB（`SCI_OUTPUT_MAX_BYTES`），多出的读掉丢弃并标 `stdoutTruncated` / `stderrTruncated`，在多字节字符中间截断的残字不显示（测试用 3 字节字符配非 3 整倍数的上限，断言显示的恰是装得下的整字）。`stdin` 的上限按 **UTF-8 字节**（`SCI_STDIN_MAX_BYTES`，1 MiB），schema 与运行器各查一次。调用被中断（Copilot Stop、CLI 断开、CLI 本进程路径收到 SIGINT/SIGTERM）杀掉子进程，答 `interrupted`；CLI 本进程路径的 `sci` 命令把这两个信号转成 abort，所以 Ctrl-C 不会留下孤儿脚本（退出码仍是 1，`status: interrupted`）。
- **用户日志**（S1）：每次调用结束时经 `ExternalObserver.script` 记一条 `sci_script.finished`（见 [architecture](architecture.md)「用户日志」事件表）：`script`、`command`（枚举，表外的名字写成占位符）、`status`（枚举，`integrity_failed`、`not_started`、`unavailable`、`rejected` 与脚本自己退出 1 的 `failed` 可区分）、`exit_code`、`duration_ms`；没有参数、路径、输入与输出。CLI 命令自己无人观察，不记。

**结果**（`SciRunResultSchema`，Copilot 与 CLI 同形）：`ok`（脚本退出 0，`exitCode: 0`）；`failed`（脚本自己退出非 0：它的问题清单在 `stderr`/`stdout`，如 `check` 发现问题退 1，这是答案不是入口出错）；`timeout`、`interrupted`（`exitCode: null`，写命令可能已写了一部分）；`rejected`（没有运行：脚本、命令或路径不被允许，或参数个数不对）；`integrity_failed`；`unavailable`（程序没有随包研究技能）；`error`（脚本起不来）。CLI 退出码：`ok` 为 0，其余都是 1（`ok: false`）；参数不合 schema（未知脚本、读操作里的写命令、`args` 不是字符串数组）是退出 2、什么都不运行。Copilot 记录的状态：`ok`→`ok`，`rejected`→`rejected`，`timeout`/`interrupted`→`interrupted`，其余→`error`。

**两条路径**：工作台运行时由它执行（`createApp` 在程序有随包副本、即 `researchSkillsDir` 给了时建一个 runner，Copilot `sci` 工具与操作路由共用，**Project 根是工作台的**，没有副本则不挂工具）；未运行时 CLI 用 `createLocalOperationRuntime` 的 `sciScripts` 接缝建自己的，**Project 根是该命令的工作目录**（`process.cwd()`）、随包副本由 CLI 入口找（`bundledResearchSkillsDir`）。两条路径答案同形，**相对路径的起点因此是各自的 Project 根**——在 Project 根里运行命令，两者是同一个地方（CLI 测试用从别的目录运行证明经工作台时用的是工作台的 Project 根）。

**Copilot 工具 `sci`**：新的业务工具，只在 `workbench.sci` 存在**且文件与命令许可不是 `off`** 时提供（`TOOL_TABLE` 的条目，排在 `shelf` 之后、文件工具之前；门用文件工具同一个读法：运行开始时读一次许可，`ask`、`auto` 提供，`off` 或宿主没有文件工具就不提供；每次调用再读一次，运行中改成 `off` 的下一次调用答 `rejected`）。理由：它运行程序并写 Project 根里的文件，与 `bash`、`write` 同类；写命令不要确认卡，靠上面的固定写位置收紧，而不是绕过用户对文件工具的选择（研究技能本来也只在许可不是 `off` 时列出，提示词那句话的条件随之一致：由本次运行是否有 `sci` 工具决定）。**CLI 的 `sci` 命令不受 Copilot 设置约束**（与 `attach_local_pdf` 经 CLI 不受 `copilot_file_tools` 约束的先例一致：CLI 是用户自己的命令行）。`run_script` 直接取答案；`run_script_write` 走 `runOperation`（journal、`operationId`、`track`），写前 `begin`。工具结果按既有的 `budget()` 机制截断（读 `context.budget()`，与 `reader`、`argument` 工具同一个来源）：整个 JSON 超过窗口余量时从尾部缩短 `stdout`/`stderr`（`stderr` 至少留一半余量），并把对应的 `stdoutTruncated`/`stderrTruncated` 置真，下限 2000 字节；CLI 与路由的答案不截。研究技能块前的说明在有该工具时写「用 sci 工具运行，不要 `node <skill-dir>/scripts/…`，`ads.mjs` 不在其内、用 `search_ads`」，没有时仍是「本版本不运行」（`RESEARCH_SCRIPTS_SENTENCE`）。窗口常量（`ask` 档，仓库实测，`CopilotHost` 同一函数）：系统指令加工具 schema 81 949 → 84 733 B（+2 584 B，工具 schema；首轮 +2 021 B，修复轮把写位置与读范围写进工具说明又加了 205 B，第二轮把「路径先解析、不含 `..`、文件夹遍历」写进说明再加 358 B，第二轮的数字按说明文字的字节差推算，未另跑测量），文件工具与技能那一项 15 589 → 16 535 B（+946 B：新的操作说明列表项 +613、研究块说明改写 +333）；总计 97 538 → 101 268 B（+3 530 B，约 +3.6%）。

**操作说明**：`skills/argelander-run-research-scripts/`（第七份，薄适配）：写明用哪个操作/命令、白名单表、cwd 规则、路径规则、结果与退出码、`ads` 不在其内及替代。防漂移测试（`skill-commands.test.ts`）覆盖它的命令与操作名，所以 `--script`、`--command` 的取值必须是目录里的枚举值；因为抽取会把方括号当作可选记号丢掉，说明里的 `--args` 写成占位符 `<JSON array of strings>`，e2e 的填值规则给它真实的数组。

**测试**（`sci-scripts.test.ts` 的 `what is checked is what the script gets`：审查的三个 B1 复现〔`data/../library.json`、`data/../secret.progress.md`、`papers/aalink/../../library.json` 与 `…/annotations/x.jsonl`〕及 `--library`、`--root`、merge 链接清单里的 `..` 都是被拒用例，并断言输出里没有外部内容；指向 Project 内允许位置、不含 `..` 的链接仍可用，指向根外或 dataDir 受限位置的被拒；用一个只打印 `argv` 的脚本副本证明交给脚本的是解析后的绝对路径、名字类参数原样；绝对路径与 Project 根经链接到达时写命令的推导位置；B2〔`pp -> rp`、`rp/x -> 根外`，`judgements ["pp"]`、`status ["pp/"]`〕、B3〔`papers/evil/argument.json -> 根外`，`library check ["papers/evil"]`〕与 `paper` 各命令的目录、`proposals/<name>/` 旁的链接；遍历的 5000 条目与 3 层上限、`proposals` 不看更深；`--root` 只检查 `proposals/`；FIFO 与目录作链接清单被拒且调用及时返回（用例带超时）；merge 保留权限位、新建按 umask；每条都做过变异核查，见票据）。修复轮增补：三个写位置的拒绝〔审查的三个 B1 复现：覆盖 `argument-library/<key>/argument.json`、`proposals/demo/round-1.json`、`notes.md`〕、已有任何目录项的拒绝〔审查的三个 B2 复现：悬空链接指到根外、指进 `<dataDir>/annotations/`、convert 输出位置是悬空链接，并断言链接目标处没有文件被创建；另有硬链接、目录、普通文件、`proposals/<name>` 是链接〕、dataDir 在 Project 根外的论证库可写、读范围、merge 原子性与锁、链接清单的 `dir`、`proposals` 下的链接、stdin 字节、多字节截断、Copilot 许可与预算、用户日志观察器；cli 的 SIGTERM 测试用命名管道让脚本挂起，再给命令发 TERM）：server `sci-scripts.test.ts`（五个脚本各一个只读命令真跑、三个写命令各一次、脚本自己的失败、白名单外脚本与命令、读写操作互拒、路径越界〔读、选项、符号链接、写目标、dataDir 自己的文件、符号链接叶子〕、选项与个数、运行前核对〔改脚本、改它 import 的 `json-schema.mjs`、改 schema、缺文件、缺记录项、记录坏〕、超时、输出截断、cwd/Node/无 shell/最小环境/stdin、Stop、三个入口答案相同：本进程运行时、工作台路由、Copilot 工具）；参数规则表与各脚本自己的 usage 行的对照也在其中；contracts `sci-scripts.test.ts`（表与脚本）；cli `sci-operations.test.ts`（真实 `bin.js`：帮助、退出码 2、无工作台、经工作台、从别的目录运行）；`copilot-tool-registry.test.ts` 与 `copilot-prompt-skills.test.ts`（工具集、提示词两句话、窗口预算）。e2e（`cli-e2e-lib.mjs`，不进 `-r test`）：两条路径各跑 `sci run-script` / `run-script-write` 的读、写、越界、脚本失败、写 dataDir 自己的文件，无工作台一路另用不含 `node` 的 `PATH` 再跑一遍（npm 安装形态下的「不依赖用户机器上的 Node」证据）；桌面包冒烟脚本加了同样的检查，**未在真实桌面包里跑过**（本机无法打 Tauri 包，只做了语法检查）。

## 论证库领域（sci-skills 对齐票 08）

九个条目，域名 `argument_library`（Copilot 工具同名，CLI 组 `argument_library`，名字不另设覆盖）：`read`、`add_member`、`remove_member`、`write_links`、`write_notes`、`rebuild`、`card`、`uses`、`references`。条目在 `contracts/src/argument-library-catalog.ts`，处理器与确认序列在 `server/src/argument-library-catalog-handlers.ts`，服务在 `argument-library-operations.ts`；数据格式、过期判断、引用计数的口径、监视与 HTTP 见 [argument-library](argument-library.md)。

- **`read` 的 null（第二修复轮）**：`library.json` 的 `version` 不认识时，读取层（`readArgumentLibrary`，CLI、HTTP、Copilot 共用）不解析它：每个成员的 `inLibrary` 是 `null`，`stats.inLibrary`、`cards`、`edges`、`crossEdges` 是 `null`（答复 schema 里这几项本来可为 null 或现改为可为 null，见 `LibraryStatsSchema`），`library` 是 `{ state: "unknown", problem: "unknown_version", version }`；缺失的 `version` 照旧当作认识。`truncatedFolders` 标出列表不全的 `shorts` / `writing`。

- **确认**：只有 `remove_member` 是 `card`（卡种 `argument_library_remove_member`）：成员连同它的连接与 Audit Note 离开清单，并使提案与 Paper 对它的卡片的引用悬空，这些不能由输入重建；卡上是连接数、Audit Note 数与引用计数（读不了的文件写作「至少 N 处」，不当作 0）、Work 的状态（文献库读不了写作「不知道」），`objectDigest` 绑定 `links.json` 的指纹、引用计数与 Work 状态。点击后的复核：变了答 `expired`（Copilot `changed`），读不了（链接清单、或卡上知道 Work 而文献库现在读不了）答 `error`（Copilot `{ error }`），不当作改动；细则在 [argument-library](argument-library.md)「确认卡的内容与绑定」。无工作台时 CLI 答 `workbench_required`（退出 1，零写入）；其余写不设卡（理由见 argument-library）。
- **并发**：清单的四个写操作的指纹规则、清单不可用时的处理见 [argument-library](argument-library.md)「操作」，这里不重复。
- **运行器**：`rebuild`、`card`、`uses` 与成员校验（`library check`）经同一个 `SciScriptRunner`（`sci run-script` / `run-script-write` 的运行器，随包脚本，护栏相同）；没有随包脚本的运行时答 `unavailable`。`rebuild` 在运行器里加论证库锁、原子，输出与直接运行随包脚本逐字节相同。CLI 本进程路径需要 Project 根（工作目录）与随包目录，`createLocalOperationRuntime` 的 `sciScripts` 接缝给出，缺它时这九个操作答 `unavailable`。
- **Copilot 工具** `argument_library`：九个动作；工具 schema 是手写的（`copilot-argument-library-tool.ts`），参数与目录的 zod 一致；无工作台提供它（headless）时不提供该工具。操作记录的对象种类多了 `library_member`。

## 提案领域（sci-skills 对齐票 12）

五个条目，域名 `proposal`（Copilot 工具同名，CLI 组 `proposal`）：只读的 `list`、`read`（票 12），以及写入用户三类决定的 `judge`、`decide`、`go`（票 13，见下）。条目在 `contracts/src/proposal-catalog.ts`，数据是研究页所用的同一份读取（core `research/`，见 [research](research.md)），整形与上限在 `server/src/research-operations.ts`，Copilot 工具在 `copilot-proposal-tool.ts`。

- `list [--from N]`：每个提案的最高轮、standing（无记录 / k of M 已判定 / 已交接 / 读不了 / 无轮次）、等你处理的数量（`waiting`＝没有任何可能对应行的项，`maybeDecided`＝带标注的项，`waitingState` 为 `unknown` 时数字不是计数，原因在 `waitingUnknown`）、问题类别（带系统错误码时 `problemCode`）、有无 `table.md`；至多 40 个，`total`（提案文件夹总数，准确）、`from`、`more`（**这个答复之后还能列出的个数**：用 `from` = `from` + `proposals` 的长度继续；答复被缩短时按缩短后的长度重算）、`unread`（超出读取上限 200 的个数；这些文件夹**按名字列出**，条目带 `unread: true`，只是名字、没读内容，用名字 `read` 它们）。名字的枚举与文件夹内容的读取分开设上限：内容读前 200 个，名字再列至多 5000 个（`RESEARCH_LIMITS.maxProposalNames`）；再往后的只计数（`unlisted`），答复如实说列不出，不让调用方原地打转。`list` 与 `read` 的每个答复带 `fingerprint`（该轮提案与记录内容的哈希，**加上这一轮所用的论证库卡片解析结果**——翻页中途 `library.json` 变了，前后页卡片的 `library` 状态不会不一致地答 `ok`，而是答 `changed`；`list` 是列表内容的哈希），续读请求带回上一页的 `fingerprint`，不符时答 `changed`「文件在你读的过程中变了，从头读」。
- `read --name <提案> [--round N]`：一轮（缺省最高轮）的卡片（id、kind、至多 120 字符的标题、cost、在记录里的状态、等待的指针）、边、等你处理（`implement-proposal` 的顺序，至多 30 项；`waitingState` known / unknown＋`waitingUnknown`，unknown 时清单什么也没说；`waitingOpen`、`maybeDecided` 与 `list` 的 `waiting`、`maybeDecided` 同义，`waitingTotal`＝两者之和）、两个文件的状态与问题类别、论证库卡片的解析结果。卡片至多 80、边至多 160、轮次至多 40，各带 `…Total` 与 `…From`，`--list cards|edges|waiting|rounds --from N` 翻页；**续读指引只有一个来源，在答复被缩短之后才生成**（`note` 的句子、`next`〔`[{list, from}]`〕、`more`、`listed`、`field.to` 都按答复最终给出的内容算，一页本来放得下、缩短后也说「还有」；属性测试在 room = 1500/2500/4000/8000 下只照 `note` 的文字、或只照结构化字段，把随机大提案读完拼回都逐项相等）；goal：`goal` 是 `question` 的前 1500 字符，被截时 `goalChars`/`goalShown` 与 `note` 给出 `card = "goal", field = "question", offset = N`，`goalFields` 列出 goal 的全部文字（`question`、`object`、`levers`、`quantities`、`notes`…），用 `--card goal --field <名字>` 读全（没有 id 为 `goal` 的卡片时）；等你处理的项被截短时带 `field`（`for_user.i`、`needs.i.text`、`progress.decided.N`）与 `chars`，`maybeDecidedField`/`maybeDecidedChars` 同理；缺省的最高轮直接按名字探测该文件夹（不经被截断的列表），读不了（带 errno）、符号链接、不是文件夹、没有任何轮次文件、文件太多、不存在各答各的状态与措辞，与 `list` 一致；文件夹里的轮次文件多于读取上限时 `truncated: true`，`latest` 只是已知的最高轮；找不到又不知道时答 `too_many_entries`，不答 `not_found`。
- `read --name <提案> --card <id>`：该卡的全部文字（拍平成 `claim`、`for_user.0`、`needs.1.text` 这样的名字，每段至多 1500 字符，`shown < chars` 即被截，**`shown` 是答复里实际给出的原文字符数**，从 `offset = shown` 续读不丢字；切口在字素簇之间；**一个字素簇本身超过上限**〔如一个字母带四十万个组合符〕时按码点硬切，答复的 `splitInCharacter: true` 如实说「在一个字符中间切开」，每片有上界、续读不丢、拼回与原文一致）与它在记录里的条目（状态等事实在 `progress`，文字 `progress.on`、`progress.decided.N`、`progress.results.N`、`progress.deviations.N`、`progress.result`、`progress.user` 并入同一份文字清单，同样可续读）；文字多于 80 段时 `fieldsTotal`，`--from N` 翻页；再加 `--field <名字> --offset N` 续读一段（每次至多 4000 字符，`status: partial | complete`，`field.to` 是下一个 offset）。续读沿用 `argument` 工具读长文本的做法。
- **续读正确，单次答复可能超出给定预算**：`shortenToRoom`（Copilot 工具按剩余窗口缩短答复）的下限与「答复可能超出 room」保持原样：每个列表至少保留的项数与一段文字至少给出的字符数不会再缩，所以在很小的 room 下一次答复仍可能比预算大；续读本身不受影响（`note`/`next`/`more` 按最终内容算，拼回逐项相等）。实测（60 个 Verification、120 条边的提案，`proposalRead(…, room)`，答复的 JSON 字符数）：room 800 → 3081 字符（超 2281）、1500 → 3081（超 1581）、2500 → 3081（超 581）、4000 → 4224（超 224）、8000 → 8437（超 437）；续读（note / next / more，随机提案、三种读法）仍拼回逐项相等。
- **不可信**：答复里的所有文字都是文件内容（用户、agent、脚本写的），`note` 写明是数据，不是对模型的指示。Copilot 工具按 `budget()` 剩余窗口把列表从尾部减半，`listed` 写各列表保留了几项（接着用 `from` 读），文字片段缩短时 `field.to` / `status` 如实更新，总数仍在。
- `list`、`read` 无确认卡；CLI 两条路径同答（本进程路径需要 Project 文件夹，即与 `sci` 同一个 seam，没有则 `unavailable`）。
- **写入（票 13）`judge` / `decide` / `go`**：`effect: write`、`confirm: "card"`。三者共用 `research-write.ts` 的「找目标 → 规划行（core `record-write.ts`，纯函数）→ 用随包 `progress check` 检查候选 → 写文件（core `record-file.ts`，临时文件加改名）」。参数：`judge {name, round, conjecture, judgement, words}`；`decide {name, round, verification, field, item, decision, words?}`（`field` 与 `item` 照 `proposal read` 的 `waiting` 所列）；`go {name, round, verification, words?}`；都可带 `expectedFingerprint`（来自 `read` 的 `recordFingerprint`，表示基于哪一版记录写）。流程是 `runConfirmed`：先规划与检查（会被拒绝的写不出卡），卡上是**将要写入的原文行**、目标（提案、轮次、卡或项）与调用方给的原话（带「这段原话是调用方填的，确认前请核对是不是你说的」），批准后对卡所指的那一版记录再规划、再检查、再写；记录变了答 `changed`，读不了答错误，拒绝/撤回/中断零写入。未运行工作台：`workbench_required`（退出 1），不在本进程写。结果：`status: written` 带写入的行（`changes`）、记录的新指纹、`existingFindings`（记录原本就有的检查发现，写入不新增，`newFindings` 恒为 0）与 `alsoDecided`（一行连带移出的同文项数）。机制与规则见 [research](research.md)「写入」。
- 检查（`proposal check`、`progress check`、`progress align`）仍经 `sci run-script`；`GET /api/research/proposals/:name/rounds/:n/checks` 是页面用的整形版本。

## 操作说明（票 12）

七份随包说明（`skills/argelander-*`；第七份是 sci-skills 对齐票 03 的 `argelander-run-research-scripts`）和 `skills/README.md` 用操作名写步骤（其中 `argelander-find-papers`、`argelander-read-paper`、`argelander-argument-graph` 三份自票 16 起是研究技能 `find-papers`、`read-a-paper` 的**薄适配**：只写工作台一侧——全文怎么取、用哪个操作搜 ADS、论证图写到哪、用哪个操作写、怎么运行检查——不再写方法本身，指向研究技能；`argelander-paper-ingest`、`argelander-query-paper-library`、`argelander-project-intake` 不动）：每步给出 Copilot 的工具动作与外部 agent 的 CLI 命令，一份服务两个入口。Copilot 载入全部七份（`COPILOT_SKILL_NAMES` 白名单已删，`loadBundledSkills` 载入目录里的全部）。Plan、Writer、Mail、文献仓不写说明。没有操作可用的事，说明里明说：Copilot 不能写 note/tags/标记、不能 `ingest` 本机 LaTeX 源（把命令交给用户），外部 agent 不能创建 Plan 与 Task（迁入里只写计划草案，由 Copilot 创建）。说明里仍有几处不经目录的旧命令（`search`、`list`、`read`、`show`、`ref`、`annot`、`pdf-path`、`ingest`、`library build`、`note`、`label`），都是冻结面或没有对应操作的命令。

**防漂移**：`packages/cli/src/skill-commands.ts` 从 Markdown 里提取每条 `argelanderspace …` 命令（围栏代码块逐行、`\` 续行、`#` 注释、`|`/`&&`/`;` 结束，或行内代码）与反引号里的操作名（`library.read_jobs`），`checkSkillCommand` / `checkSkillGuide` 对照 `buildProgram()` 与目录断言：子命令、选项、选项的固定取值、参数个数存在；操作名在目录里；同一行只提一个操作时，不得紧挨着另一个操作的命令。测试是 `packages/cli/tests/skill-commands.test.ts`（进 `-r test`），除 `skills/` 外也检查随 Agent 插件发布的那份适配说明（`agent-plugin/skills/`）里的每条命令；`extractOperationIds` 不把 `argument.json`、`library.json` 这类文件名当作操作名，域名取自操作目录（含带下划线的 `argument_library.*`，写错的 `` `argument_library.nope` `` 会红）；选项取值受校验，值里带空格的枚举（`--judgement 'not done'`）同样受检，说明里列出的一组取值（带引号的 `'held|failed|not done'`）逐个对照选项真正接受的值。提取结果带 `argv` 与行号，票 15 的 e2e 用同一个模块取出命令、填好占位符（`isPlaceholder`）后实际执行。`agent-plugin`（票 14）已落地，测试里不再有 `PLANNED` 登记。

### Agent 插件（票 14）

构建（`packages/app/scripts/copy-assets.mjs` → `agent-plugin-lib.mjs`）产出 `dist/agent-plugin/`：`.claude-plugin/marketplace.json`（marketplace 名 `argelanderspace-local`，一个条目 `argelanderspace`，`source: "./"`，marketplace 根与插件根同一个目录）、`.claude-plugin/plugin.json`（名 `argelanderspace`，版本 = 包版本）、从刚复制好的 `dist/skills` 复制的 `skills/`。不带 MCP、hooks、agents、CLI 本体，也**不带 sci-skills 本体**（外部 agent 的研究技能由用户从上游安装）。`skills/` 里除了与 `dist/skills` 逐字节相同的七份，还有**一份只有插件带的适配说明** `argelander-with-sci-skills`（源文件在仓库的 `agent-plugin/skills/`，构建时由 `copy-assets.mjs` 经 `buildAgentPlugin` 的 `onlyDir` 复制进来；Copilot 不读它，`dist/skills` 里没有它）：论证库目录的位置与形状、全文经 `argelanderspace read`、文献的论证图直接写文件或经 `argument replace`（后者有共享 schema 校验、内容指纹与覆盖时的确认卡，前者没有）、提案与 Paper 的文件直接写、判定与决定与 go 由用户在页面写或经操作过确认卡（直接改进度记录不在保证之内）、页面随文件变化刷新。`checkAgentPlugin` 要求 `skills/` 等于 `dist/skills` 加这一份。`checkAgentPlugin`（`pack-contents.mjs` 的 `checkAgentPluginIn`）在 prepack 与 `smoke-pack.mjs` 中检查文件齐全、版本一致、skills 与随包说明逐字节相同；`pack-contents.mjs` 的必需文件列表含插件文件。`argelanderspace agent-plugin`（`packages/cli/src/agent-plugin.ts`）只读：用 infra `bundledAgentPluginDir(CLI 入口)` 找入口旁的 `dist/agent-plugin`（npm 与桌面包相同，桌面包保留在 `sidecar/app/dist/agent-plugin`），名字取自清单，输出路径与 `/plugin marketplace add`、`/plugin install argelanderspace@argelanderspace-local`，之后空一行、一句话：研究技能不在插件里，从上游装（`https://github.com/HerculeWu/sci-skills`，上游 README 写的 `/plugin marketplace add HerculeWu/sci-skills`、`/plugin install sci-skills@sci-skills`；`SCI_SKILLS_LINE`）。这一句是票 16 唯一加进该输出的东西（既有的五行是它的前缀，测试逐字钉住）。Codex 读同一份 `.claude-plugin/` 清单，验证记录在 [用户文档](user/agents.md)。

## CLI 命令一览与 Copilot 对照（票 15）

目录现有 58 个操作，按下表一一对应 CLI 命令与 Copilot 工具动作（命令前都冠 `argelanderspace`；选项由参数 schema 派生，见上文「派生规则」）。「卡」＝ `confirm: "card"`，「条件卡」＝ `conditional`。Copilot 一列写「工具 · 动作」：`discovery.search_ads` 在 Copilot 里是 `library` 工具的 `search_ads` 动作；Plan、Writer、Mail、文献仓工具没有目录操作，也没有 CLI 命令。目录之外、保持原样的 CLI 命令：`ingest`、`library build`、`acquire`、`serve`、`tutorial`、`search`、`read`、`show`、`ref`、`note`、`label`、`list`、`annot`、`pdf-path`（共 14 个，行为与冻结面不变；`argument get` / `argument put` 已于票 05 退役，固定一行错误、exit 1，不在这一类里），以及不属于目录的 `agent-plugin`（票 14）。

| 操作 | CLI 命令 | Copilot（工具 · 动作） | effect | 确认 |
|---|---|---|---|---|
| `library.read` | `library read` | `library` · `read` | read | — |
| `library.set_main_doc` | `library set-main-doc` | `library` · `set_main_doc` | write | — |
| `library.delete_doc` | `library delete-doc` | `library` · `delete_doc` | write | 卡 |
| `library.import_works` | `library import-works` | `library` · `import_works` | write | — |
| `library.attach_local_pdf` | `library attach-local-pdf` | `library` · `attach_local_pdf` | write | — |
| `library.list_ads_libraries` | `library list-ads-libraries` | `library` · `list_ads_libraries` | read | — |
| `library.read_ads_library` | `library read-ads-library` | `library` · `read_ads_library` | read | — |
| `library.acquire_arxiv_pdf` | `library acquire-arxiv-pdf` | `library` · `acquire_arxiv_pdf` | write | — |
| `library.attach_arxiv` | `library attach-arxiv` | `library` · `attach_arxiv` | write | 条件卡 |
| `library.read_jobs` | `library read-jobs` | `library` · `read_jobs` | read | — |
| `library.open_work` | `open work` | 无同名动作（界面动作 `select_work`） | read（导航） | — |
| `workspace.open_doc` | `open doc` | `workspace` · `open_doc` | read（导航） | — |
| `argument.open` | `open argument-graph` | `argument` · `open` | read（导航） | — |
| `discovery.search_ads` | `discovery search-ads` | `library` · `search_ads` | read | — |
| `discovery.explore` | `discovery explore` | 无同名动作（Copilot 的 `explore_work` 是界面动作） | read | — |
| `argument.read` | `argument read` | `argument` · `read` | read | — |
| `argument.read_reading` | `argument read-reading` | `argument` · `read_reading` | read | — |
| `argument.read_legacy` | `argument read-legacy` | `argument` · `read_legacy` | read | — |
| `argument.check` | `argument check` | `argument` · `check` | read | — |
| `argument.create` | `argument create` | `argument` · `create` | write | — |
| `argument.update` | `argument update` | `argument` · `update` | write | — |
| `argument.delete` | `argument delete` | `argument` · `delete` | write | — |
| `argument.undo_delete` | `argument undo-delete` | `argument` · `undo_delete` | write | — |
| `argument.add_edge` | `argument add-edge` | `argument` · `add_edge` | write | — |
| `argument.remove_edge` | `argument remove-edge` | `argument` · `remove_edge` | write | — |
| `argument.replace` | `argument replace` | `argument` · `replace` | write | 条件卡 |
| `argument.clear` | `argument clear` | `argument` · `clear` | write | 条件卡 |
| `argument.write_reading` | `argument write-reading` | `argument` · `write_reading` | write | — |
| `argument.papers` | `argument papers` | `argument` · `papers` | read | — |
| `argument.shape` | `argument shape` | `argument` · `shape` | read | — |
| `argument.judgements` | `argument judgements` | `argument` · `judgements` | read | — |
| `reader.read` | `reader read` | `reader` · `read` | read | — |
| `reader.read_image` | `reader read-image` | `reader` · `read_image` | read | — |
| `reader.read_svg_image` | `reader read-svg-image` | `reader` · `read_svg_image` | read | — |
| `reader.read_page_image` | `reader read-page-image` | `reader` · `read_page_image` | read | — |
| `text.read_source` | `text read-source` | `text` · `read_source` | read | — |
| `reader.create_annotation` | `annotation create` | `reader` · `create_annotation` | write | — |
| `reader.update_annotation` | `annotation update` | `reader` · `update_annotation` | write | — |
| `reader.delete_annotation` | `annotation delete` | `reader` · `delete_annotation` | write | — |
| `reader.create_pdf_annotation` | `annotation create-pdf` | `reader` · `create_pdf_annotation` | write | — |
| `reader.update_pdf_annotation` | `annotation update-pdf` | `reader` · `update_pdf_annotation` | write | — |
| `reader.delete_pdf_annotation` | `annotation delete-pdf` | `reader` · `delete_pdf_annotation` | write | — |
| `sci.run_script` | `sci run-script` | `sci` · `run_script` | read | — |
| `sci.run_script_write` | `sci run-script-write` | `sci` · `run_script_write` | write | — |
| `argument_library.read` | `argument_library read` | `argument_library` · `read` | read | — |
| `argument_library.add_member` | `argument_library add-member` | `argument_library` · `add_member` | write | — |
| `argument_library.remove_member` | `argument_library remove-member` | `argument_library` · `remove_member` | write | 卡 |
| `argument_library.write_links` | `argument_library write-links` | `argument_library` · `write_links` | write | — |
| `argument_library.write_notes` | `argument_library write-notes` | `argument_library` · `write_notes` | write | — |
| `argument_library.rebuild` | `argument_library rebuild` | `argument_library` · `rebuild` | write | — |
| `argument_library.card` | `argument_library card` | `argument_library` · `card` | read | — |
| `argument_library.uses` | `argument_library uses` | `argument_library` · `uses` | read | — |
| `argument_library.references` | `argument_library references` | `argument_library` · `references` | read | — |
| `proposal.list` | `proposal list` | `proposal` · `list` | read | — |
| `proposal.read` | `proposal read` | `proposal` · `read` | read | — |
| `proposal.judge` | `proposal judge` | `proposal` · `judge` | write | 卡 |
| `proposal.decide` | `proposal decide` | `proposal` · `decide` | write | 卡 |
| `proposal.go` | `proposal go` | `proposal` · `go` | write | 卡 |

**`ingest --figure-dpi`**（2026-10-29 用户裁决）：该选项保留接收、说明忽略。`ingest --help` 写「accepted for compatibility and ignored (figures are kept as vector)」，不再带默认值 200；传入不报错、行为不变（[tex-pipeline](tex-pipeline.md) 里已有同一说明）。旧定位：help 写「DPI for rasterising vector figures (default 200)」，与图已改为矢量 SVG 的事实不符；原因：用户选择不接线、不移除，只改说明。

## CLI 端到端 smoke（票 15）

`packages/app/scripts/cli-e2e-lib.mjs`（入口：`smoke-pack.mjs` 第 7 节，在刚打包、干净安装出的 `bin.js` 上跑；`smoke-cli.mjs` 在仓库自己的 `packages/app/dist` 上跑同一组检查，不打包，开发时用）。**不进 `pnpm -r test`**，与 `smoke-pack.mjs` 同一定位（需要先 `corepack pnpm -r build`，起真实子进程与工作台）。隔离：临时 HOME/XDG、无会话总线（凭据库找不到钥匙串）、教程示例的临时拷贝作数据目录、合成 PDF 与 .bib；**不联网**：每个子进程预载 `--import netblock.mjs`，把非回环的 `fetch` 换成记录主机名的拒绝，所以 ADS（没有保存的 token，答 `no_token`，根本不发请求）与 arXiv/Crossref/OpenAlex 的操作只测到「要出门为止」，其成功答案由 server 测试以桩 HTTP 覆盖。

- **目录命令**（58 个，全部目录条目）在两条路径各跑：未运行工作台，与运行中的工作台（`serve --port 0`）。确认卡经页面接口 `POST /api/external-requests/:id/decision`（带 Origin；无 Origin 另测得 403）决定：批准、拒绝（退出 3）、命令被 SIGINT 中断（退出 130，卡片变 `withdrawn`，再批准得 409）、工作台在命令等待时被终止（退出 4，实例记录被撤销）；`delete-doc`、`attach-arxiv`（刷新既有 arXiv Doc）、`argument replace` / `clear`、`proposal judge` / `decide` / `go` 都走卡（后三个：未运行工作台时 `workbench_required` 且记录字节不变；运行中出卡，批准后退出 0、记录出现卡上的那一行且 `progress check` 通过，拒绝退出 3、零写入）。导航用脚本化的页面：在 `/ws` 报 `window.active`、对 `workbench.navigate` 回 `window.navigated`；没有页面时答 `no_window`。末尾的覆盖检查：每个目录命令（含 `sci run-script` / `run-script-write`）在两条路径都跑过，否则失败。
- **既有 16 个命令**各跑一次（`ingest` 需要 TeX Live，缺则明说跳过），加 `agent-plugin`；`ingest --figure-dpi 300` 被接收。
- **操作说明里的每条命令**：用 `extractSkillCommands`（票 12 的模块）从安装包里的 `dist/skills`（README 与七份 SKILL.md）取出，把 `<占位符>` 按选项与位置填成固定夹具的值（有状态的值，如标注的 `--rev`、论证图的 `--expected-fingerprint`，在每条命令前现读），在另一份数据拷贝、无工作台下真实执行。通过条件：到了处理器——无 commander 用法错误、无堆栈、退出码为 0 或 1（`--help` 要有 Usage；只写了命令名而无选项的提及，答退出 2 的参数清单即可）；`not_found`、`conflict`、`workbench_required` 这类操作自己的答案算答案，逐条列在 `cli-e2e-commands.txt`。填不出占位符是失败（说明引入了新的占位符，要补夹具）。
- 输出：每条检查一行 PASS/FAIL，每条命令的退出码与 status 写进证据目录的 `cli-e2e-commands.txt`，末尾报告被拦截的网络请求数与主机。
