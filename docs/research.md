# 研究：提案与进度记录的读取、监视与只读看板

sci-skills 对齐票 12。数据保护的权威在 [contracts](contracts.md)「与 sci-skills 对齐」第四、五款；词汇在 [CONTEXT](../CONTEXT.md)「研究流程」；上游格式在随包 `sci-skills/skills/research-proposal/proposal-output.md` 与 `implement-proposal/progress-format.md`。本篇写这一票做了什么、边界在哪。Paper 的读取与页面（票 14、15）、用户的三类写入（判定、决定、go，票 13）落地后补在这里。

## 范围与保证

- **只读。** 工作台不写 `proposals/` 下任何文件，这一票没有任何写入控件（也没有假按钮）。文件是权威，工作台不另存副本；页面只持有最近一次读取的结果，文件变了就重读。
- **读不了就如实报告类别，不解析、不改写、不当成「不存在」。** 类别（contracts `ReadProblemKind`）：`symbolic_link`、`not_regular_file`（目录、管道、设备在文件位置上）、`unreadable`（带系统错误码，如 `EACCES`）、`too_large`、`not_utf8`、`not_json`、`unknown_version`、`schema_invalid`（带校验器的原话）、`unchecked`（没有可用的随包 schema，所以不信任这份文件）、`bad_format`（进度记录不合上游版式，带原因）、`canvas_only`（这一轮还是 Obsidian 画布）、`too_many_entries`。只有 ENOENT 才是「不存在」。类别不合格的文件，内容不返回给页面。
- **校验用上游的东西。** `round-N.json` 用随包 `proposal.schema.json` 加契约里那份逐字复制的校验器（`json-schema.mjs`）验；schema 在读取时从随包目录取出，并先对着 `PINNED.json` 核对哈希，不是「随包目录原样」就按 `unchecked` 处理。进度记录的结构（标题、三节、`### V<n>|C<n> · 状态` 标题、状态词、各节归属、不重复）由 `core/src/research/record.ts` 按上游 `parseRecord`/`checkRecord` 的同一组规则解析，并由 `core/tests/research-record-parity.test.ts` 与随包 `progress.mjs` 逐项对拍（上游测试里的样例记录、`progress-format.md` 的示例、`initialRecord` 的输出与二十几种畸形变体：每张卡的每个字段、状态词表与 `JUDGED`、已交接的判定都要等于上游函数的结果）；某状态应带哪些字段（如 `waiting` 要有 `**on**`）不是解析条件，由 `progress.mjs check` 报。
- **提案检查的发现来自随包脚本。** `GET …/rounds/:n/checks` 经 `sci.run_script` 同一个运行器跑 `proposal check round-N.json library.json`、`progress check round-N.progress.md`、`progress align round-N.json round-N.progress.md`，把脚本自己的输出给页面（路径前缀去掉 Project 根）。结果状态：`ok`、`findings`（脚本报了问题，`warning:` 行另列、不算失败）、`not_run`（没有 `library.json`、没有记录、没有随包脚本时，写明原因，**绝不报成通过**）、`failed`（超时或崩溃）。每次读取现算，不保存。

## 读取与有界

深度两层：`proposals/<名字>/<文件>`；提案文件夹里的子文件夹（`notes/` 等）不进入。上限（`RESEARCH_LIMITS`）：

| 项 | 上限 | 超出时 |
|---|---|---|
| 提案文件夹数 | 200 | 列表只含前 200 个，答复里 `truncated: true` 与**准确的** `total`（文件夹总数；`proposal list` 另给 `more`＝没列出的个数、`unread`＝超出 200 因而根本没读的个数，`from` 翻页），页面注明；超出 200 的文件夹用名字读（`proposal read <name>` 与带轮次的读取都直接探测该文件夹，不经被截断的列表） |
| 一个提案文件夹里的「相关文件」数（`round-N.json`、`round-N.progress.md`、`round-N.canvas`、`table.md`） | 500 | **先挑出相关文件再谈上限**：无关文件（任意多）不占名额；相关文件多于 500 时该提案的列表项带 `problem: too_many_entries`、`truncated: true`、standing 为「读不了」（不读、不猜最高轮），读某一轮时若它不在已列出的里面就按文件名直接探测（`round-N.json` 等），探到就读并带 `truncated: true`，探不到答 `too_many_entries`（HTTP 500，页面与 `proposal read` 同），**绝不答 `not_found` 或「没有轮次」** |
| 轮次文件、进度记录、`table.md` 大小 | 32 MiB | `too_large`，不读 |
| 从指针打开的文件 | 1 MiB，且为 UTF-8 文本、不含 NUL | `too_large` / `binary` |

符号链接一律不跟随（文件夹或文件位置上的链接报 `symbolic_link`）；不是普通文件的条目（管道、套接字、设备）一律只做 `lstat`、不打开，读取本身再用 `readRegularFile`（非阻塞打开、对句柄再核对），所以检查之后被换成管道也不会挂住进程。提案文件夹只挑文件夹（文件夹位置上的符号链接也算，它被如实报告），`proposals/` 根下的普通文件不是提案、不占 200 个名额、也不参与指纹；文件夹里点名名字之外的文件（`notes.txt`、点开头的临时文件）不参与指纹。

列表只对每个提案的**最高轮**完整读取与校验（其状态、「等你处理」数量）；较低的轮只按目录项判断是不是普通文件，打开那一轮时才读取并校验。

## 监视

`server/src/watch.ts` 增加第八个子指纹：每个提案文件夹里 `round-N.json`、`round-N.progress.md`、`round-N.canvas`、`table.md` 的（类型、大小、纳秒修改时间），全部是 `lstat`（`core/src/research/fingerprint.ts`），1.5 秒轮询，首轮只建基线。变化时广播 WS 消息 `proposals.changed { names, at }`（`names` 是变了的提案文件夹；`proposals/` 自身出现、消失或换了形状**且其下没有提案文件夹可点名**时为空——有提案文件夹随之出现或消失时 `names` 就是那些文件夹；`proposals/` 根下普通文件的变化不广播）。外部 agent 用「写临时文件再改名」写入，是一次变化；点开头的临时文件不引起变化。上限与读取同一口径、同一顺序（先挑出文件夹再取 200 个；一个文件夹里先挑出相关文件再取 500 个），其外的变化不会被注意到。极端目录下（200 个提案文件夹 × 每个 600 个相关文件）单次指纹约 650 ms，是同步 `lstat`，会占住事件循环这么久；实现不变（只在 1.5 秒轮询里发生，正常的 Project 是毫秒级），记在这里作为现状与数字。页面收到后重读列表，并在名字相关（或为空）时重读打开的一轮及它的检查；连接重连（`resync`）时也重读一次。web 的 WS 分发器给它显式分支（`api/ws-bus.ts` 的 `HANDLERS`），穷尽测试登记在 `tests/ws-bus.test.ts`。

## HTTP

只读，`Cache-Control: no-store`，无确认。页面用下面的 HTTP 读取面；Copilot 与 CLI 用同一份读取的两个只读目录条目 `proposal.list` / `proposal.read`（见 [operation-catalog](operation-catalog.md)「提案领域」：有界、文字带不可信标记、长文用 `field`/`offset` 续读；**`shown` 是答复里实际给出的原文字符数**（省略号不算），从 `offset = shown` 续读不丢字符，切口落在字素簇之间：代理对、组合字符、emoji 序列不会被劈开），写入类操作属票 13。`proposal read` 里凡是截断或只取前 N 项的地方都有总数与续读办法：一张卡的文字（含记录的 on / Decided / Results / Deviations / Result，命名为 `progress.…`，深于三层的值以 JSON 为一段文字）有 `fieldsTotal` 与 `from` 翻页；总览的 cards / edges / waiting / rounds 各有 `…Total` 与 `list` + `from` 翻页；被截的等你处理的决定带 `chars`；为适应模型窗口而缩短的列表带 `listed`（各保留几项）。同一个对象（符号链接文件夹、读不了的文件夹、文件夹位置上的普通文件、没有轮次文件的文件夹、文件太多的文件夹、超出 200 个的文件夹、不存在）在 `proposal list`、带轮次的 `proposal read`、不带轮次的 `proposal read`、HTTP 的列表与某一轮五处答复一致，`research-operations-bounds.test.ts` 有对照表测试。

| 路由 | 答复 |
|---|---|
| `GET /api/research/proposals` | `ProposalListResult`：`proposals/` 本身（`absent` / `problem` / `ok`）、每个提案的各轮（`present` / `absent` / 类别）、最高轮的 standing（无记录、k / M 已判定、已交接、读不了、无轮次）、Conjecture 状态计数、等你处理的数量、`table.md` |
| `GET /api/research/proposals/:name/rounds/:n` | `RoundResult`：提案卡与边（或类别）、进度记录（或类别）、最高轮号、等你处理（仅最高轮）、论证库卡片的解析结果、`table.md`；名字不是一个文件夹名 400，没有该提案或轮 404 |
| `GET /api/research/proposals/:name/rounds/:n/checks` | 三个脚本的结果（上节）；用读取层找到的真实文件名（`round-01.json` 也是第 1 轮）；读不了的文件各按原因措辞（符号链接、不是普通文件、不存在、读不了带 errno），不再统称「没有」 |
| `GET /api/research/file?path=&proposal=&round=` | 一个 Project 内文本文件的内容，**按白名单**，见下节 |

### 打开指针里的文件：白名单

这个路由不是通用的文件读取器。能打开的只有两类（core `research/file.ts`）：

- (a) `proposals/` 之内的普通文件（`table.md`、提案文件夹里的说明文件）；
- (b) 请求里带着提案名与轮次（`proposal`、`round`）时，服务端**重读那一轮**，只有**进度记录里页面给出按钮的那几个字段**里指针点名的 Project 内路径才能开：Verification 的 `on`、**Decided** 各行、**Results**、**Deviations**，Conjecture 的 **Result**（contracts `research-pointers.ts` 的 `verificationPointerTexts` / `conjecturePointerTexts` / `pointerPaths`，页面的进度块与服务端用同一份字段清单，`web/tests/research-pointers-page.test.tsx` 把「页面给出的按钮 == 服务端认可的集合」钉成测试）。指针＝反引号里像路径的词。Log、**design**、**User**、卡片自己的文字、提案的 goal 里写的路径只显示为文字，不开；其余路径一律拒绝。

白名单之上仍然拒绝：相对路径含 `..`、绝对路径（400/403）；**路径任一段以点开头**（`.git`、`.env`、`.scratch` 等）；**路径任一段是符号链接**；解析后（`realpath`，且按 dev+ino 比对每一层目录）落在 **dataDir 内**的任何路径——dataDir 里有论证库、`workbench.json`（本机令牌）与标注，即使指针点名了也不开；不是普通文件（目录、管道、设备）；**有多个硬链接的文件**（`nlink > 1`，答「有多个硬链接，不打开」，403：它的另一个名字可能在 dataDir 里）；超过 1 MiB；不是 UTF-8 文本。**读取本身不跟随链接，也不信先前的检查**：`openSync(O_RDONLY | O_NONBLOCK | O_NOFOLLOW)`（最后一段是链接则 `ELOOP`，答符号链接），随后一切问句柄（`fstat`：普通文件、`nlink`、大小），在读第一个字节之前把写出的路径从 Project 根再逐段 `lstat` 走一遍（每段不是符号链接、末段是普通文件），并要求末段的 dev+ino 与句柄一致；**Linux 上再问内核**：`readlink /proc/self/fd/<n>` 给出已打开文件的真实位置，必须恰好等于「Project 根的真实路径＋写出的路径」，所以路径中间的目录在打开瞬间被换成指向 dataDir 的链接也读不到（逐段 `lstat` 对中间的链接是在它自己被问的那一刻跟随的，单靠它挡不住这种换法：测试里的目录互换竞态曾读到 3 次，加这一步后为 0）。没有 `/proc` 的平台（macOS、Windows、没挂 `/proc` 的容器）上只有逐段复核与 dev+ino，只能缩小窗口、不能关死，这是已知的残余，攻击者需要 Project 文件夹的写权限。检查与打开之间被换成指向 dataDir 的链接（末段或中间目录）都读不到：同一路径在 7 秒里被不断换成指向 dataDir 文件的链接，读 68141 次、命中 0（`core/tests/research-file-race.test.ts` 留有界的竞态测试）。Windows 没有 `O_NOFOLLOW`，那里靠逐段 `lstat` 与 dev+ino 复核（NTFS 的文件 id 即 `ino`）；macOS 有 `O_NOFOLLOW`，与 Linux 相同。`readRegularFile` 的这一模式是可选的（`noFollow`），其他调用方的行为不变；提案文件夹里的轮次、记录与 `table.md` 仍用原来的读法（它们的内容只以分类与校验器的话返回，不是文件原文）。「在不在某目录内」用 `isInside` 与 `reachesFolder`（core `path-inside.ts`，Copilot 文件工具写保护 `guardTarget` 的同一个定义：按平台做 NFC 与大小写折叠，真实路径与字面路径都比），所以 macOS/Windows 上的 `Literatures/…` 和经符号链接别名给出的 dataDir 都是同一个拒绝。

状态码：400 不是路径（含 `proposal` 与 `round` 没成对给）；**403** 被拒绝（项目外、dataDir、点开头、不在白名单、符号链接、不是普通文件）；404 不存在；413 太大；415 不是文本；500 系统不让读（带错误码）。422 只用于别处的查询参数不合法。被拒的答复不带文件内容。

### 「等你处理」的顺序

出处是 `implement-proposal/SKILL.md` 的 Reply「At the start of a session」（Waiting on you 的三组）、「Carry one Verification to a pause point」（昂贵 Verification 动用资源前要什么）与「Hand over results」（有条件的依赖）。只从文件读出（`core/src/research/waiting.ts`）。**总原则：漏列比多列危险**（用户看不到该他决定的事，票 13 的 go 对话框也用这份数据），每处拿不准都落在「列出」一边。

1. **卡住 Verification 的决定**，每个 Verification 按提案里卡片的顺序：
   - 记录里 **Decided** 下带 open 标记的项（`→ open`；也认 `-> open`、大小写、其后的句点、括注 `(asked 2026-11-21)` 或更多文字；`→ open-ended` 不算）——一行里只要有这个标记就是未决；
   - 然后是提案卡的 `for_user` 各项与 `met: false` 的 Needs 里**用户还没有决定的**（新一轮开始时记录没有 Decided 行，所以这些就是卡住它的东西）；
   - 然后，对尚未 `done`/`dropped`、`not started`/`in progress`/`waiting` 的 costly Verification，没有 `go — user` 行时的「go」。便宜的 Verification「needs no go, but its For-the-user items are still the user's」，所以它的未决项也在这一组。
   「用户决定了」只认**带用户署名**的 Decided 行（`progress-format.md`：「the decision, `user, <date>`, the user's words」，写作 `… — user, 2026-10-16: "…"`；也认 `–`、` - ` 与 `user:`）且不含 open 标记、不是 go。agent 自己写的行（`→ agent: used scratch space`、`laid out the routes, waiting for the user` 这类叙述）什么也不决定。一行署名的决定消掉的项：这一行**按词**（不是字符子串，`dt` 不在 `width` 里；大小写、`✗`、标点、空格先折叠）逐字点名了的那些项；一项也没点名时，用它自己的决定部分（署名之前的话，至少 12 个字符）去找——**恰好一项**含有这些词才消掉它，几项都含有就一项也不消。所以一行只有逐项点名才消掉多项，一条 `which treatment — user` 不会同时吞掉「which treatment is the control」与「which treatment gets the extra seeds」。
   上游示例的 `✗ storage → open` 与提案 Need `a storage allocation…` 会各列一条：当 open 行的决定部分恰好是**一个**候选项的文字（或含于其中）时合并成一条（保留 open 行）；有多个候选时两条都留（重复是安全方向）。
   **Need 的文字点名了本轮另一个 Verification（`V2`）时仍然列出**，带 `waitingOn: ["V2"]`，页面写「可能在等 V2」：上游里这样的 Verification 是 `waiting · on: Vk`，但 Need 也可能是别的 Verification 只是也在用的真实资源（「GPU hours on the queue V2 also uses」），只有人分得出，不隐藏；
2. **别的工作依赖的判定**（「benchmarks, conditional dependencies」）：`result in` 且带 `benchmark` 标签，或有边从它指向某个 Verification / Conjecture（站在它的结果上的工作；SKILL：「Where a card says a result is read only after another Conjecture is judged, hand it over anyway」）。边指向**提案自己的论证**（如 C2→M1：它的结果会喂给那个论证）不是「别的工作」在等，这样的 Conjecture 在第 3 组；
3. 其余 `result in` 的 Conjecture。

同组按提案里卡片的顺序。`go` 只认 `go — user, <日期>…`（小写 go、破折号、user），「Go with 8 seeds instead of 10 — user…」只是一条决定，不是 go（`progress-format.md` 的 Decided 示例就是这个写法）；没认出的 go 写法只会让「go」多列一次，是安全方向。只有最高轮有等你处理的项。票 13 的 go 对话框列「仍未决的各项」用的就是这份清单里该 Verification 的第 1 组条目。九种漏列情形与首轮的各情形是 `core/tests/research-waiting.test.ts`（与 `research.test.ts`）的测试。

### 论证库卡片的解析

页面读一轮时，把 `kind: "library"` 的卡的 id（`<key>:<card>`）对着 `<dataDir>/argument-library/library.json` 解析：`found`、`missing_card`（文献在库里、卡不在）、`missing_paper`（文献不在库里）；没有 `library.json` 或它读不了时不解析（不是悬空）。悬空的卡标出，只显示文字与解析结果，不报错。论证库页面（票 09）还不存在，所以不提供跳转链接（不做死链）。

## 页面

新顶层视图「研究」，导航顺序为 计划、文献库、阅读、**研究**、写作、邮件（`WORKSPACE_VIEWS = plan, library, doc, research, write, mail`；Copilot 的 `switch_view` 与命令面板随之增加）。左栏分两组：提案（每项带最高轮的 standing 与「等你处理」数量角标）与 Paper（在票 14、15 之前只有一行说明）。主区：提案名、轮次切换、已判定计数、`table.md` 按钮、「分栏 / 画布」切换；五层图（自上而下：目标、展望、Conjecture、自有论证与 Verification、论证库卡片，即上游的自下而上），分栏是默认（常量 `DEFAULT_GRAPH_MODE`，用户改主意时只改它），画布可切换（平移、缩放、适配、键盘可选中）。卡片按记录着色并写出状态词（held / failed / not done / result in / open；无记录时不着色）；Verification 显示状态、它在等什么（`**on**` 指针原样显示，反引号里的项目路径是可打开的链接）、costly 虚线框，Conjecture ↔ Verification 双向列出；`⚠ not shallow`、悬空的论证库卡片有标记。右栏标签页：卡片（内容加它在记录里的部分）、等你处理（带数量）、检查、记录（标题、各 Verification / Conjecture 的状态、Log）。

读取失败、版本不认识、不合格式分别在页面上说明类别与校验器的原话，图不画；记录读不了但提案可用时，图照画、不着色。

Copilot 的页面上下文（contracts `ResearchPageSchema`，`PageContext.research`）：打开的提案名、轮次与最高轮、两个文件的状态类别（`ok` / `absent` / 问题类别）、等你处理的数量、已判定计数、选中的卡的 id 与 kind；**不带任何文件正文**（正文让模型用 `proposal` 工具取）。`phase`：`loading`（还没有答复）、`failed`（列表请求失败，什么都不知道）、`ready`（已答复）；`listState` 给 `proposals/` 本身的状态（`ok` / `absent` / 问题类别 / `failed` / `loading`），所以 0 个提案只有在 `ok` 或 `absent` 时才是「没有」。切换轮次或提案时先清空旧的一轮：新选择与旧轮次的数字不会拼在一起发出（新一轮读到之前是 `proposalFile: loading`、`latest: null`）；列表说不准最高轮（文件太多、`truncated`）时 `latest` 为 `null`，页面不自动打开这样的提案、写「至少第 N 轮」，`proposal read` 不带轮次时同样答 `too_many_entries`。名字超过 200 字符或卡 id 超过 600 字符时页面截断并标 `nameCut` / `idCut`，一个超长的 id 不会让整份页面上下文被 400 拒绝。列表读完（`phase: ready`）即 `complete`，否则 `unavailable`。观察摘要里的 `research` 同形。Copilot 提示词体积与窗口常量见 [architecture](architecture.md)「窗口常量（研究票 12…）」，本篇不重复现值。

页面的文字：卡片详情与记录面板里的字段标签进词条（`research.field.*`、`research.record.*`）；Toulmin 元素（Claim/Grounds/Warrant/Backing/Qualifier/Rebuttal，CONTEXT 里的术语，大写）与上游字段名（卡片的 `design`、`needs`、`yields`、`scale`、`yardstick`、`criterion`、`holds`、`fails`、`exception`，上游文件里就是小写，原样回显；记录的 `Decided`、`claim + criterion`……）两种语言都原样保留；标签不做 `text-transform: uppercase`（含中文的标签与 Verification、Conjecture 这类术语要保持原样大小写）；文件对话框里服务端的英文 `not found` 不显示，用词条的标题（登记在 `locale-parity` 的 `SAME_IN_BOTH`，各写理由），Status、「For the user to decide」、「Effect size」这类不是术语的给中文。左栏读不了的提案写出类别（`research.problemShort.*`），论证库卡片在 `library.json` 读不了时带类别。正文里反引号写的 `<key>:<card>` 在读一轮时一并对着 `library.json` 解析（与 `library` 卡同一张表），悬空的在页面上标 `⚠ 引用悬空`。

## 本票之外

写入 `proposals/`（判定、决定、go 与确认卡，票 13）；启动研究技能的入口（票 11、14）；论证库页面与跳转（票 09）；Paper 的论证图与 Version（票 14、15）。
