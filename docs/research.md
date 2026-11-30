# 研究：提案与进度记录的读取、监视、看板与用户三类决定的写入

sci-skills 对齐票 12。数据保护的权威在 [contracts](contracts.md)「与 sci-skills 对齐」第四、五款；词汇在 [CONTEXT](../CONTEXT.md)「研究流程」；上游格式在随包 `sci-skills/skills/research-proposal/proposal-output.md` 与 `implement-proposal/progress-format.md`。本篇写这一票做了什么、边界在哪。Paper 的读取与页面（票 14、15）、用户的三类写入（判定、决定、go，票 13）见下面「写入」一节。

## 范围与保证

- **读取只读；写入只有「写入」一节的三种，且只在用户点击或用户批准确认卡之后。**（票 12 时工作台不写 `proposals/` 下任何文件；票 13 加了用户的判定、决定与 go，别的文件、别的行、别的轮一概不写，工作台也不建进度记录。）文件是权威，工作台不另存副本；页面只持有最近一次读取的结果，文件变了就重读。
- **读不了就如实报告类别，不解析、不改写、不当成「不存在」。** 类别（contracts `ReadProblemKind`）：`symbolic_link`、`not_regular_file`（目录、管道、设备在文件位置上）、`unreadable`（带系统错误码，如 `EACCES`）、`too_large`、`not_utf8`、`not_json`、`unknown_version`、`schema_invalid`（带校验器的原话）、`unchecked`（没有可用的随包 schema，所以不信任这份文件）、`bad_format`（进度记录不合上游版式，带原因）、`canvas_only`（这一轮还是 Obsidian 画布）、`too_many_entries`、`changed_while_reading`（文件路由：目标文件正在被编辑器「写临时文件再改名」覆盖保存，读取时路径对不上先前打开的那个文件；**它不是链接**：只有真的看到链接〔打开时的 `ELOOP`、或复核时 `lstat` 看到链接〕才报 `symbolic_link`，其余对不上的情形先重读至多 3 次，仍不成才报 `changed_while_reading`，页面写「这个文件在读取时被替换了，再试一次」）。只有 ENOENT 才是「不存在」。类别不合格的文件，内容不返回给页面。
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

读取面只读，`Cache-Control: no-store`，无确认（写入的路由见「写入」一节）。页面用下面的 HTTP 读取面；Copilot 与 CLI 用同一份读取的两个只读目录条目 `proposal.list` / `proposal.read`（见 [operation-catalog](operation-catalog.md)「提案领域」：有界、文字带不可信标记、长文用 `field`/`offset` 续读；**`shown` 是答复里实际给出的原文字符数**（省略号不算），从 `offset = shown` 续读不丢字符，切口落在字素簇之间：代理对、组合字符、emoji 序列不会被劈开），写入类操作属票 13。`proposal read` 里凡是截断或只取前 N 项的地方都有总数与续读办法：一张卡的文字（含记录的 on / Decided / Results / Deviations / Result，命名为 `progress.…`，深于三层的值以 JSON 为一段文字）有 `fieldsTotal` 与 `from` 翻页；总览的 cards / edges / waiting / rounds 各有 `…Total` 与 `list` + `from` 翻页；被截的等你处理的决定带 `chars`；为适应模型窗口而缩短的列表带 `listed`（各保留几项）。同一个对象（符号链接文件夹、读不了的文件夹、文件夹位置上的普通文件、没有轮次文件的文件夹、文件太多的文件夹、超出 200 个的文件夹、不存在）在 `proposal list`、带轮次的 `proposal read`、不带轮次的 `proposal read`、HTTP 的列表与某一轮五处答复一致，`research-operations-bounds.test.ts` 有对照表测试。

| 路由 | 答复 |
|---|---|
| `GET /api/research/proposals` | `ProposalListResult`：`proposals/` 本身（`absent` / `problem` / `ok`）、每个提案的各轮（`present` / `absent` / 类别）、最高轮的 standing（无记录、k / M 已判定、已交接、读不了、无轮次）、Conjecture 状态计数、等你处理的数量（与 `waitingState`：known / unknown＋原因）、`table.md` |
| `GET /api/research/proposals/:name/rounds/:n` | `RoundResult`：提案卡与边（或类别）、进度记录（或类别）、最高轮号、等你处理（仅最高轮）与 `waitingState`、论证库卡片的解析结果、`table.md`；名字不是一个文件夹名 400，没有该提案或轮 404 |
| `GET /api/research/proposals/:name/rounds/:n/checks` | 三个脚本的结果（上节）；用读取层找到的真实文件名（`round-01.json` 也是第 1 轮）；读不了的文件各按原因措辞（符号链接、不是普通文件、不存在、读不了带 errno），不再统称「没有」 |
| `GET /api/research/file?path=&proposal=&round=` | 一个 Project 内文本文件的内容，**按白名单**，见下节 |

### 打开指针里的文件：白名单

这个路由不是通用的文件读取器。能打开的只有两类（core `research/file.ts`）：

- (a) `proposals/` 之内的普通文件（`table.md`、提案文件夹里的说明文件）；
- (b) 请求里带着提案名与轮次（`proposal`、`round`）时，服务端**重读那一轮**，只有**进度记录里页面给出按钮的那几个字段**里指针点名的 Project 内路径才能开：Verification 的 `on`、**Decided** 各行、**Results**、**Deviations**，Conjecture 的 **Result**（contracts `research-pointers.ts` 的 `verificationPointerTexts` / `conjecturePointerTexts` / `pointerPaths`，页面的进度块与服务端用同一份字段清单，`web/tests/research-pointers-page.test.tsx` 把「页面给出的按钮 == 服务端认可的集合」钉成测试）。指针＝反引号里像路径的词。Log、**design**、**User**、卡片自己的文字、提案的 goal 里写的路径只显示为文字，不开；其余路径一律拒绝。

白名单之上仍然拒绝：相对路径含 `..`、绝对路径（400/403）；**路径任一段以点开头**（`.git`、`.env`、`.scratch` 等）；**路径任一段是符号链接**；解析后（`realpath`，且按 dev+ino 比对每一层目录）落在 **dataDir 内**的任何路径——dataDir 里有论证库、`workbench.json`（本机令牌）与标注，即使指针点名了也不开；不是普通文件（目录、管道、设备）；**有多个硬链接的文件**（`nlink > 1`，状态 `multiple_links`、403：它的另一个名字可能在 dataDir 里；页面用词条说「这个文件有多个硬链接，不打开」，其余服务端英文 detail 一律改成类别加词条，页面不再显示未翻译的 detail）；超过 1 MiB；不是 UTF-8 文本。**读取本身不跟随链接，也不信先前的检查**：`openSync(O_RDONLY | O_NONBLOCK | O_NOFOLLOW)`（最后一段是链接则 `ELOOP`，答符号链接），随后一切问句柄（`fstat`：普通文件、`nlink`、大小），在读第一个字节之前把写出的路径从 Project 根再逐段 `lstat` 走一遍（每段不是符号链接、末段是普通文件），并要求末段的 dev+ino 与句柄一致；**Linux 上再问内核**：`readlink /proc/self/fd/<n>` 给出已打开文件的真实位置，必须恰好等于「Project 根的真实路径＋写出的路径」，所以路径中间的目录在打开瞬间被换成指向 dataDir 的链接也读不到（逐段 `lstat` 对中间的链接是在它自己被问的那一刻跟随的，单靠它挡不住这种换法：测试里的目录互换竞态曾读到 3 次，加这一步后为 0）。没有 `/proc` 的平台（macOS、Windows、没挂 `/proc` 的容器）上 Node 没有 `openat`，中间一层目录被换成指向 dataDir 的链接再换回来时，这一次「逐段 `lstat`」对中间链接是在它自己被问的那一刻跟随的，单走一遍挡不住：第三轮复审用 `renameat2(RENAME_EXCHANGE)` 不停互换中间目录与指向 dataDir 的链接模拟，49375 次读取里 5512 次读到 dataDir 的内容。现在这条路径改为：**打开前**取一遍每一段的 dev+ino；打开后先逐段 lstat 一遍且末段必须是已打开的那个文件，再重复 4 次「问 realpath（必须等于 Project 根的真实路径＋写出的路径）＋再逐段走一遍（必须与打开前的完全一致）」才返回内容，任何一次不符就拒绝。同一个模拟（`/tmp` 里 `race-read2.mjs noproc`，`readlinkSync` 对 `/proc/self/fd` 恒失败，12 秒、每秒约 12 万次互换）实测：修复前 5512/49375（11%），第一版重复（共两遍）25/74506（0.03%），现在 0/75436、0/75367、0/75217（三次）；这是**降低而不是证明为零**：攻击者需要 Project 文件夹的写权限，并且得在十几微秒里让链接「在、不在、在、不在……」五六次交替。Linux 有 `/proc` 时命中恒为 0（12759 次读取）。`core/tests/research-file-race.test.ts` 在 Linux 上用 `useProc: false` 开关把「没有 `/proc`」这条路径也纳入测试（目录互换 1.5 秒；旧实现 116/15767 命中，新实现 0；没有 `python3` + `ctypes` 的环境跳过这两条）。检查与打开之间被换成指向 dataDir 的链接（末段或中间目录）都读不到：同一路径在 7 秒里被不断换成指向 dataDir 文件的链接，读 68141 次、命中 0（`core/tests/research-file-race.test.ts` 留有界的竞态测试）。**根目录也被钉住**（论证库页面票 09 第二修复轮）：`readProjectText` 一开始用 `pinRoot` 取 Project 根的真实路径字符串与 dev:ino，守卫与读取都针对这个钉住的根；`readTextUnderRoot` 对照它（`/proc` 给出的真实路径必须等于「钉住的真实路径＋写出的路径」、根的 dev:ino 每次复核都要仍是钉住的），而不是重新 `realpath(root)`——后者会跟随换进来的链接而与被打开的文件相符。根（或其中一层）被 `renameat2(RENAME_EXCHANGE)` 与指向数据目录的链接互换的探针：修前 138/9190 次读到数据目录的文件，修后 0（`core/tests/research-file-race.test.ts` 留有界测试）。论证库页面的文件路由是同一个函数，由调用方先钉住并检查论证库目录，见 [argument-library](argument-library.md)。Windows 没有 `O_NOFOLLOW`，那里靠逐段 `lstat` 与 dev+ino 复核（NTFS 的文件 id 即 `ino`）；macOS 有 `O_NOFOLLOW`，与 Linux 相同。`readRegularFile` 的这一模式是可选的（`noFollow`），其他调用方的行为不变；提案文件夹里的轮次、记录与 `table.md` 也用 `noFollow` 模式打开（`readProjectFileBytes`：`O_NOFOLLOW` 加句柄 `fstat`，先前的 `lstat` 之后被换成链接也读不到），但**不拒绝多个硬链接**（备份过的 Project 里的文件常有第二个名字，不能因此整个读不了；拒绝多硬链接只是文件路由这条白名单路径的规则），也不做逐段复核（它们的路径是服务端自己拼的文件夹名加固定的文件名，不是调用方给的）。这三类文件的内容以**解析之后的结构**返回：解析成功时轮次的卡片文字、记录各字段的原文都会返回（所以在页面上可见、在 `proposal.read` 里可读），读不了或不合格式时只返回分类与校验器的话，不返回文件原文。「在不在某目录内」用 `isInside` 与 `reachesFolder`（core `path-inside.ts`，Copilot 文件工具写保护 `guardTarget` 的同一个定义：按平台做 NFC 与大小写折叠，真实路径与字面路径都比），所以 macOS/Windows 上的 `Literatures/…` 和经符号链接别名给出的 dataDir 都是同一个拒绝。

**这套读法是 core 的 `readTextUnderRoot`（`research/file.ts`），不是研究页独有**：Library 页论证库模式的 `GET /api/argument-library/file`（`shorts/`、`writing/` 下的文件）调同一个函数，只是白名单与要避开的目录不同（见 [argument-library](argument-library.md)「页面」），没有第二份实现。

状态码：400 不是路径（含 `proposal` 与 `round` 没成对给）；**403** 被拒绝（项目外、dataDir、点开头、不在白名单、符号链接、不是普通文件）；404 不存在；413 太大；415 不是文本；500 系统不让读（带错误码）。422 只用于别处的查询参数不合法。被拒的答复不带文件内容。

### 「等你处理」的顺序

出处是 `implement-proposal/SKILL.md` 的 Reply「At the start of a session」（Waiting on you 的三组）、「Carry one Verification to a pause point」（昂贵 Verification 动用资源前要什么）与「Hand over results」（有条件的依赖）。只从文件读出（`core/src/research/waiting.ts`）。**总原则：漏列比多列危险**（用户看不到该他决定的事，票 13 的 go 对话框也用这份数据），每处拿不准都落在「列出」一边。

1. **卡住 Verification 的决定**，每个 Verification 按提案里卡片的顺序：
   - 记录里 **Decided** 下带 open 标记的项（`→ open`；也认 `-> open`、`⇒ open`、`= open`、`: open`，大小写、其后的句点、括注 `(asked 2026-11-21)` 或更多文字；`→ open-ended` 不算）——一行里只要有这个标记就是未决。**记录行开头的一个 `✗ `（标记加空白）是标记，不是项文字的一部分**：上游写 `- ✗ <Need> → open`，提案里 Need 的文字不带 ✗；这条规则只有一处（contracts `research-lines.ts` 的 `splitCross`，core 的读与写、页面共用），逐字对应时行与项都去掉开头的 `✗ `；
   - 然后是提案卡的 `for_user` 各项与 `met: false` 的 Needs 里**用户还没有决定的**（新一轮开始时记录没有 Decided 行，所以这些就是卡住它的东西）；
   - 然后，对尚未 `done`/`dropped`、`not started`/`in progress`/`waiting` 的 costly Verification，没有 `go — user` 行时的「go」。便宜的 Verification「needs no go, but its For-the-user items are still the user's」，所以它的未决项也在这一组。
   **永不因猜测而隐藏（第三轮改设计）。** 前三轮每轮收紧一次「这一项像是已经决定了」的相似度判断，每轮复审都找到新的漏列写法（`go → open` 藏掉含 go 一词的项、`k → open` 藏掉「the seeds k」、较长的嵌套项消掉较短的、署名行顺带提到别的项就消掉它、短项 `N` 被 `N-body` 消掉、句中或引号里的 `user:` 被当成署名）。Decided 行是自由文本，用文字相似判断「已决定」本质上不可靠，而漏列是危险方向，所以现在只有一种情形把项移出未决：
   - 提案卡的每个 `for_user` 项与每个 `met: false` 的 Need **始终列出**，除非有一条 Decided 行与它**逐字对应**：该行以这一项的原文开头（规范化只有：首尾空白去掉、连续空白压成一个、Unicode NFC；不折叠大小写，不做子串或按词匹配），其后紧跟分隔（`=`、`→`、`->`、`⇒`、`:`）与决定内容，再是用户署名 `— user, <日期>`（`—` 或 `–`），署名之后**只允许 `progress-format.md` 示例的形状**（`afterSignatureOk`，票 12 的读法，票 13 没有放宽）：行尾，或 `: "用户的话"`（也可以用弯引号）及其后的指针（带扩展名的路径或反引号路径，可带 See）；其余尾巴（括号附注 `(revoked, ask again)`、`: "ok" (withdrawn later)`、`— revoked, ask again`、`; not decided yet`）一律不算逐字对应，该项仍列出；还要求：**日期是合法的日历日期**（`2026-13-45`、`0000-00-00`、`2026-02-30` 不是）；决定内容（分隔符与署名之间）**非空**，且**不是未决的说法**（票 12 的读法，票 13 没有放宽）：折掉括号、强调符号与引号并转小写后，决定内容为空或只有标点，或**以问号开头或结尾**，或**以表里的某个词开头**（整词；汉字词不要求词边界）：`open`、`opened`、`still open`、`leave it open`、`leave open`、`keep open`、`left open`、`undecided`、`not decided`、`tbd`、`tba`、`tbc`、`not yet`、`pending`、`unknown`、`unsure`、`unclear`、`to be decided`、`to be determined`、`待定`、`未定`、`未决`、`尚未决定`、`还没决定`、`还没定`、`暂未`（contracts `research-lines.ts` 的 `UNDECIDED_WORDS` 与 `undecidedTrigger`，新增一种说法是加一行）。`leave it open for now`、`TBD, ask the PI`、`k=10?`、`pending review`、`待定，下周再说`、`open-ended, ask`，以及`待定系数法`、`pending the C1 run, use 8` 因此都读作未决（后两类是已知代价：读的一侧不分，写入一侧在写入前拒绝并点出触发的词，请用户换个说法）；读的一侧相对票 12 唯一的变化是记录行开头的一个 `✗ `（见上）；读的一侧因此多出的「已决」只可能是带用户署名的行，没有署名的行不会让任何项离开清单；该行不含 open 标记、不是 go，署名前的文字里引号成对（引号里的署名不算）；**该行没有续行**（见下）。票 13 以后由工作台写入决定时按这个逐字形状写，所以这条路是走得通的。
   - **一行至多移出一项**：一行可以对应同一个 Verification 下的好几项（项 A＝`the bin width`，项 B＝`the bin width: inner`，行 `the bin width: inner = 0.5 — user, 2026-11-21` 以 A 开头、A 后紧跟分隔符 `:`，也以 B 开头），此时只移出规范化后原文**最长**的那一项（B）；最长的有并列（原文相同的两项，for_user 与 Need 之间也一样）则都移出（文字相同）；较短的候选一律留下，并带这一行作为 `maybeDecided` 标注。
   - **带续行的行不解析**：Decided 的某一项后面跟着缩进的续行（或空行之后的缩进文字）时，上游 `progress.mjs` 的 `listField` 把续行丢掉，而续行可能正是撤回（`  → open (user withdrew)`）。这里条目本身仍与上游完全一致（`tests/research-record-parity.test.ts`），续行另存在条目的 `continuation` 里：带续行的行**不算逐字对应**，项留在清单并标「这一行有续行，未解析」（`maybeDecidedContinued`），页面的卡片详情把续行原文显示在那一项下面（纯文字，不当指针）。这只让「等你处理」的判定更保守，字段解析结果仍与上游一致。
   - **工作台不验证署名的真伪**：agent 若写出逐字形状并带 `— user, <日期>` 的行，同样会把对应的项移出；这属契约第五款所说「绕过操作直接改进度记录不在本保证之内」。
   - 其余一切（措辞不同的真实决定、顺带提及、嵌套、短词、agent 写的行、他人署名、无日期或不合法日期的署名、`→ opened`、`k → still open`、「leave it open」、署名后有尾巴的行、带续行的行）**都不隐藏**。为了不让清单被其实已决定的项塞满，有一条带用户署名、不含 open 标记的 Decided 行**按词**提到该项时，在该项下显示「记录里有一行可能已决定它：<那一行原文>」（`maybeDecided`，原行 `maybeDecidedField` 可读全）；**短项（不到 3 个字符，或只有一个词）不做这种按词匹配**（项 `N` 不会被 `N-body code chosen — user` 引到），保持未决、无标注。项仍在清单里：`maybeDecided` 的项**仍未决**，等用户确认，Copilot 不得当作已决定转述。**两个计数处处同名同义**：`open`＝没有任何可能对应行的项（`proposal.list` 与页面上下文的 `waiting`，`proposal.read` 的 `waitingOpen`），`maybeDecided`＝带标注的项（四处同名），另给总数 `waitingTotal`（＝两者之和，只在 `proposal.read`）；页面角标显示前者并带 `+n`。
   - open 行（`→ open` 及其变体）**各自单独列出，不与提案卡的项合并**（`✗ storage → open` 与 Need `a storage allocation…` 各列一条；重复是安全方向）。
   - 每个决定项带 `field`（`for_user.0`、`needs.1.text`、`progress.decided.N`），文字被答复截短时据此读全。
   原先的「相似即消掉」、`standingFor` 合并与 12 字符头部规则都已删除。复审的 26 种攻击行与前两轮的全部情形、加上 400 个种子的随机属性测试（随机的 for_user/Needs 与随机的 Decided 行：引用、截断、嵌入、大小写变体、加前后缀、引号里的署名；不变量是「凡没有逐字对应行的项都在清单里」，有逐字对应的被移出）是 `core/tests/research-waiting.test.ts`。
   **Need 的文字点名了本轮另一个 Verification（`V2`）时仍然列出**，带 `waitingOn: ["V2"]`，页面写「可能在等 V2」：上游里这样的 Verification 是 `waiting · on: Vk`，但 Need 也可能是别的 Verification 只是也在用的真实资源（「GPU hours on the queue V2 also uses」），只有人分得出，不隐藏；
2. **别的工作依赖的判定**（「benchmarks, conditional dependencies」）：`result in` 且带 `benchmark` 标签，或有边从它指向某个 Verification / Conjecture（站在它的结果上的工作；SKILL：「Where a card says a result is read only after another Conjecture is judged, hand it over anyway」）。边指向**提案自己的论证**（如 C2→M1：它的结果会喂给那个论证）不是「别的工作」在等，这样的 Conjecture 在第 3 组；
3. 其余 `result in` 的 Conjecture。

同组按提案里卡片的顺序。读的一侧认「请给 go」的记录行是：带 open 标记、且以 `go` 加分隔符（`→`、`->`、`⇒`、`=>`、`=`、`:`、`：`）开头的项（票 12 的读法，contracts `OPEN_GO_LIKE`），这样的项出现时不再另列 go；写入一侧只把**恰为** `go → open`（可带一个括号附注或反引号路径，`isOpenGoText`）的行就地替换成 go 行；其它以 `go` 加分隔符开头的 open 行（`go: which cluster → open`、`go → wait for C1 → open`，`isOpenGoLike`）写入一侧不碰：对它发 `decide` 拒绝（`open_go`；理由：写成决定后这一行不再是「请你给 go」的行，读的一侧会把 go 再列出来，而决定并没有给出 go——**不是**「会被读成 go 已给出」，核实过：读的一侧只认 `go — user, <日期>` 为已给出，`go: … → A — user, <日期>` 不是），页面也不放「决定」按钮，只写明「请在记录文件里手工编辑」；`go` 只认 `go — user, <日期>…`（小写 go、破折号、user、**日期**；不带日期的 `go — user` 不算 go，go 照旧列出——往「多列」方向收紧），「Go with 8 seeds instead of 10 — user…」只是一条决定，不是 go（`progress-format.md` 的 Decided 示例就是这个写法）；没认出的 go 写法只会让「go」多列一次，是安全方向。go 行带续行时（续行可能是撤回）不算已给 go：go 照旧列出，并多一条 `go_check`。**go 的核对提示**：go 行里用户原话含明显的否定（not yet、don't、wait、不、先别……）时，该行仍算已给 go（上游字面：没给 go 写 `go → open`），但多一条 `go_check`「请核对：这一行记成了 go，但话里像是没同意」，只是提醒。只有最高轮有等你处理的项。票 13 的 go 对话框列「仍未决的各项」用的就是这份清单里该 Verification 的第 1 组条目。

**「不知道」不是「没有」。** `RoundResult` 与每个提案条目带 `waitingState`：`known`（清单是读出来的，可以为空），或 `unknown` 加原因——不是最高轮（`not_latest`）、文件夹被截短（`truncated`）、提案读不了（`proposal_<类别>`、`proposal_absent`、`no_round`）、进度记录读不了（`record_<类别>`，不存在不算）、文件夹本身读不了（`folder_problem`）、没有读取（`unread`）。`unknown` 时 `waiting` 为空且**什么也没说**：页面写「不知道有什么在等你：<原因>」（不写「没有等你处理的事」），标签页与左栏的角标写 `?` 而不是 0，`proposal.list` / `proposal.read`（`waitingState`、`waitingUnknown`）与 `page.research`（`open.waitingState`）同样给出，Copilot 的工具说明要它在 unknown 时不得说没有等你处理的事。**记录不存在而提案可读**（新一轮还没建记录，最常见）是 `known`：按提案卡列出 for_user、未满足的 Needs 与 costly 的 go（没有记录就是没有任何决定）；记录读得出但没有某张 Verification 的条目时，该卡同样当作「没开始、没有 Decided」列出它要用户做的事。

### 论证库卡片的解析

页面读一轮时，把 `kind: "library"` 的卡的 id（`<key>:<card>`）对着 `<dataDir>/argument-library/library.json` 解析：`found`、`missing_card`（文献在库里、卡不在）、`missing_paper`（文献不在库里）；没有 `library.json` 或它读不了时不解析（不是悬空）。悬空的卡标出，只显示文字与解析结果，不报错。解析得到的卡在提案页显示「在论证库中打开」，经 `openArgumentLibrary(key, card)` 跳到 Library 页论证库模式里的原卡（票 09；论证库模式已开着时再次跳转同一张卡也会重新选中它，见 [argument-library](argument-library.md)「页面」）；解析不出的仍只显示文字，不做死链。

## 页面

新顶层视图「研究」，导航顺序为 计划、文献库、阅读、**研究**、写作、邮件（`WORKSPACE_VIEWS = plan, library, doc, research, write, mail`；Copilot 的 `switch_view` 与命令面板随之增加）。左栏分两组：提案（每项带最高轮的 standing 与「等你处理」数量角标）与 Paper（在票 14、15 之前只有一行说明）。主区：提案名、轮次切换、已判定计数、`table.md` 按钮、「分栏 / 画布」切换；五层图（自上而下：目标、展望、Conjecture、自有论证与 Verification、论证库卡片，即上游的自下而上），分栏是默认（常量 `DEFAULT_GRAPH_MODE`，用户改主意时只改它），画布可切换（平移、缩放、适配、键盘可选中）。卡片按记录着色并写出状态词（held / failed / not done / result in / open；无记录时不着色）；Verification 显示状态、它在等什么（`**on**` 指针原样显示，反引号里的项目路径是可打开的链接）、costly 虚线框，Conjecture ↔ Verification 双向列出；`⚠ not shallow`、悬空的论证库卡片有标记。右栏标签页：卡片（内容加它在记录里的部分）、等你处理（带数量）、检查、记录（标题、各 Verification / Conjecture 的状态、Log）。

读取失败、版本不认识、不合格式分别在页面上说明类别与校验器的原话，图不画；记录读不了但提案可用时，图照画、不着色。

Copilot 的页面上下文（contracts `ResearchPageSchema`，`PageContext.research`）：打开的提案名、轮次与最高轮、两个文件的状态类别（`ok` / `absent` / 问题类别）、等你处理的数量与 `waitingState`（`known` / `unknown`：unknown 时数量不是计数，不得说「没有」）、已判定计数、选中的卡的 id 与 kind；**不带任何文件正文**（正文让模型用 `proposal` 工具取）。`phase`：`loading`（还没有答复）、`failed`（列表请求失败，什么都不知道）、`ready`（已答复）；`listState` 给 `proposals/` 本身的状态（`ok` / `absent` / 问题类别 / `failed` / `loading`），所以 0 个提案只有在 `ok` 或 `absent` 时才是「没有」。切换轮次或提案时先清空旧的一轮：新选择与旧轮次的数字不会拼在一起发出（新一轮读到之前是 `proposalFile: loading`、`latest: null`）；列表说不准最高轮（文件太多、`truncated`）时 `latest` 为 `null`，页面不自动打开这样的提案、写「至少第 N 轮」，`proposal read` 不带轮次时同样答 `too_many_entries`。名字超过 200 字符或卡 id 超过 600 字符时页面截断并标 `nameCut` / `idCut`，一个超长的 id 不会让整份页面上下文被 400 拒绝。列表读完（`phase: ready`）即 `complete`，否则 `unavailable`。观察摘要里的 `research` 同形。Copilot 提示词体积与窗口常量见 [architecture](architecture.md)「窗口常量（研究票 12…）」，本篇不重复现值。

页面的文字：卡片详情与记录面板里的字段标签进词条（`research.field.*`、`research.record.*`）；Toulmin 元素（Claim/Grounds/Warrant/Backing/Qualifier/Rebuttal，CONTEXT 里的术语，大写）与上游字段名（卡片的 `design`、`needs`、`yields`、`scale`、`yardstick`、`criterion`、`holds`、`fails`、`exception`，上游文件里就是小写，原样回显；记录的 `Decided`、`claim + criterion`……）两种语言都原样保留；标签不做 `text-transform: uppercase`（含中文的标签与 Verification、Conjecture 这类术语要保持原样大小写）；文件对话框里服务端的英文 `not found` 不显示，用词条的标题（登记在 `locale-parity` 的 `SAME_IN_BOTH`，各写理由），Status、「For the user to decide」、「Effect size」这类不是术语的给中文。左栏读不了的提案写出类别（`research.problemShort.*`），论证库卡片在 `library.json` 读不了时带类别。正文里反引号写的 `<key>:<card>` 在读一轮时一并对着 `library.json` 解析（与 `library` 卡同一张表），悬空的在页面上标 `⚠ 引用悬空`。

## 写入（票 13）：用户的判定、决定与 go

判定只有用户能作出，用用户的原话。工作台只写这三种，都写进 `round-N.progress.md`，格式照上游 `progress-format.md`，别处一个字节都不动。三个操作是 `proposal.judge` / `decide` / `go`（目录条目、确认卡，见 [operation-catalog](operation-catalog.md)「提案领域」）。代码：core `research/record-write.ts`（纯函数：给记录文本与请求，出新文本与逐行变化，或一个拒绝）、`record-file.ts`（读写文件）；server `research-write.ts`（找目标、检查、串起来）、`research-write-operations.ts`（确认卡操作）、`research-routes.ts`（页面的路由）。

### 三类写入写出什么行

- **判定** `judge {conjecture, judgement: held|failed|not done, words}`：标题行里的状态词（`### C1 · result in` 改成 `### C1 · held`），加一行 `**User**: <日期>: "<原话>"`（卡已有 User 行就整条替换，没有就接在卡的最后一行之后）。`held` / `failed` 只能从 `result in` 来（或改一条已判定、仍带指纹与 Result 行的判定，下一轮提案存在之前允许改）；`not done` 任何状态都可以。没有指纹与 Result 行的卡不能判 held / failed。**`not done` 的改判**（对照上游 `progress-format.md`、SKILL「Until the next round's proposal exists, the user may come back and change a judgement」与 `progress.mjs check`：检查对 `held` / `failed` 要指纹与 Result 行，对 `not done` 只要 `**User**` 行；没有任何一处禁止在 held / failed / not done 之间改判）：与上游一致——`held` ↔ `failed` ↔ `not done` 三者可以互改，直到下一轮提案存在；`not done` 改回 `held` / `failed` 只在记录仍带着指纹与 Result 行时允许（判成 `not done` 只动标题与 User 行，这两行留着），否则拒绝并说明。页面的判定控件与服务端同一条规则：记录仍带指纹与 Result 时给出 held / failed 选项，否则只给 not done 并如实说明原因。**旧判定行后面带着续行说明**（缩进续行、同一条目下的补充文字）时**拒绝**（`user_note_continuation`）并说明有几行，不默默丢掉那些文字；没有续行的旧判定仍整条覆盖。
- **决定** `decide {verification, field, item, decision, words?}`：在该 Verification 的 `**Decided**` 下加一行 `<该项自己的文字> → <决定> — user, <日期>`，有原话时再加 `: "<原话>"`。**这个形状与上面「等你处理」的逐字对应规则（core `waiting.ts` 的 `correspondsTo`）一字不差**：写完，这一项就离开「等你处理」。没有 `**Decided**` 就在 `**Results**` / `**Deviations**` 之前新建一个（没有它们则接在卡的末尾）。目标项按 `field` 定位（`for_user.N`、`needs.N.text`、`progress.decided.N`，与 `proposal read` 的 `waiting` 所列同一套），**不按文字相似找**；写之前核对 `item` 仍是提案（或记录）里的原文，否则 `item_changed`。已有 `→ open` 的记录行（agent 为某项写的）按原位替换成 `[✗ ]<标记前的文字> → <决定> — user, <日期>…`，**保留原行的 `✗ ` 前缀、缩进与列表符号**。**同一项已有 open 行时就地替换**：从卡的 `for_user.N` / `needs.N.text` 决定一项，而记录里已有该项自己的 open 行（行原文与项逐字相等优先，没有再把去掉开头 `✗ ` 的行与项比较；项的原文不剥）时，决定写在那一行的位置，不在别处再加一行；同一项的 open 行出现两次（不知替哪一条）或那一行带续行时拒绝（`open_twice` / `open_continuation`）。反过来，从记录行决定 `✗ <Need> → open`，对应的卡上 Need 按逐字对应规则一并离开清单（一行至多移出一项，`alsoDecided` 如实说出）。**读的一侧已把这一项判为已决（项不在「等你处理」里）时，再次决定拒绝**（`already_decided`，说明在第几行、要改请手工编辑记录）；项仍列出时不用这个理由拒绝（该行带续行、被更长的嵌套项占去、记录里的 open 行本身）：能写就写（记录因此可能有两条同一项的决定，由用户自己整理），不能写就如实说原因。**open 行行尾**：`→ open` 之后**恰好一个括号附注**（括号内不再有括号：`(see notes/x.md)`、`(asked 2026-11-21)`、`(V2)`）或**一个反引号路径**（`openTailOk`，一处）；它**原样放在决定内容之后、署名之前**（`<项> → <决定> (see notes/x.md) — user, <日期>: "<原话>"`），读的一侧因此不需要任何放宽。其他尾巴（括号之外的字、两个或嵌套的括号、括号后还有文字）、含控制符 / 制表符 / 双向符 / 零宽字符的尾巴或里面带署名的附注，无法确定它是说明还是内容，一律拒绝（`open_tail`，文案说「不是恰好一个括号附注或一个反引号路径，或含不可见字符、署名」），不丢也不改写；附注里若有会被读成未决的词（`(still open)`、`(pending review)`、`(why?)`）按 `not_a_decision` 拒绝，含 open 标记（`(: open)`）按 `reads_as_open` 拒绝，并说明。go 行不同：go 的读取只看开头，`go → open (note)` 的附注仍接在署名（及原话）之后。写入后自检：写出的行必须被读的一侧认作对该项的决定（从卡上与从记录行两条路都查），认不出就拒绝、零写入。**决定内容会被读的一侧判为未决时拒绝**（`not_a_decision`，一个码）：空、只有标点、以 `?` 开头或结尾，或以 `UNDECIDED_WORDS` 里的词开头（整词；见上节）。读的一侧（`undecidedTrigger`，与「等你处理」同一个判别）会把写出的行读成「还没决定」，项会继续列在清单里，所以写入前拒绝，文案点出触发的词（页面与确认卡的整句里的 `{{trigger}}`，Copilot 工具的 `detail` 里同样有），请用户换个说法；触发来自 open 行上 **agent 写的附注**而非用户输入时，码另给（`note_not_a_decision` / `note_reads_as_open`），文案是「这一行的附注 (…) 会让整行读成未决，工作台不改写附注，请手工编辑记录」，不叫用户换说法；空括号附注（`()`、`( )`）单独拒绝为 `empty_note`（「括号里没有内容」），不渲染出 `“”`；`待定系数法`、`pending the C1 run, use 8` 这类正常句子也因此被拒，是已知代价。引号不成对（`"` 个数为奇数，或 “ ”个数不同；决定、原话、记录行附注里的都算，卡上路径与记录行路径同一个码）读的一侧找不到署名，拒绝为 `unbalanced_quotes`。**决定内容会让这一行读成 open 时另拒**（`reads_as_open`）：`open the second run`、`wait: open until C1` 写成 `<项> → open the second run — user, …` 后，记录的读法（`→ open` 与 `: open` 在行内任何位置都是标记）把它读成未决，项不会离开清单；这是一个决定，只是写不进这个位置，文案要求换一个说法，不说它「不是决定」。**以 `go` 加分隔符开头的 open 行**（读的一侧同样当作请用户给 go）分两种。①**恰为** `go → open`（可带括号附注或反引号路径）：不是一项待决定，页面放 go 按钮、不放「决定」按钮；对它发 `decide` 拒绝（`open_go`）；go 的未决项列表（对话框、卡）不把它自己算作未决；写 go 时就地替换；同一卡里有两条这样的行时写 go 拒绝（`open_twice`）。`✗ go → open` 也被就地替换，但**换成的行是 `go — user, <日期>`，不带 `✗ `**：读的一侧的 go 只认以 `go` 开头的行，`✗ go — user, …` 不被认作已给出的 go，所以这里不保留标记（与决定行保留 `✗ ` 的规则不同，原因就在读的一侧）。②**以 go 开头但不恰为** `go → open` 的行：工作台不改写它。这一行下页面不放「决定」按钮，只写明它以 go 开头、不是 `go → open`、请在记录文件里手工编辑；这张卡还没有用户的 go 时，这一行下有一个给 go 的入口（读的一侧这时不另列 go 项，go 的入口只能挂在这一行上），旁边写明「写入 go 不会改动这一行」，已有用户的 go 后只剩说明；go 对话框与 go 卡**把它算作未决项**（要勾选「知道了」），因为写 go 后它原样留在记录里、读的一侧仍列着它。写 go：追加一行 `go — user, <日期>`，这一行不动（`goLikeLeft` 如实给出有几行没动，页面在对话框里说明）；已有 go 后再给 go 答 `already_given`，decide 答 `open_go`。同一卡里同时有 `go → open` 与这样的行：go 就地替换前者，后者照②。**便宜的 Verification 不需要 go**：那里的 `go → open` 是普通项，页面不放 go 按钮、写明 go 只用于 costly 的 Verification（说明文字带内边距，不贴卡边），这一行可像别的项一样决定。
- **go** `go {verification, words?}`：只对 `cost: costly` 且状态是 not started / in progress / waiting 的 Verification；加一行 `go — user, <日期>`，有原话时再加 `: "<原话>"`；记录里已有 `go → open` 时，那一行原位变成它。已有 go 行答 `already_given`。

**逐字对应规则的关系。** 写入前后各算一次 `waitingItems`（页面与确认卡用的同一个函数）：写一条决定只许让**它所对应的那一项**离开列表，写一条 go 只许让这个 Verification 的 go 项（以及它的 `go → open` 项）离开，其余项原样还在；否则按 `self_check_failed` 拒绝，什么也不写。两种同文情形如实说出（`alsoDecided`，页面预览与确认卡都显示）：①同一张卡里文字相同的两项按 waiting 的规则一并算决定（同一个问题问了两次）；②agent 为某个未满足的 Need 写的 `[✗ ]<Need 文字> → open` 行被用户决定后，该行改成的那一行逐字对应同文的 Need（开头的 `✗ ` 是标记），**两项一起移出**（行与 Need 本来就是同一件事，列表里是各列一遍）。

### 日期与原话

- **日期是用户本地日历日**（`YYYY-MM-DD`，机器的本地时区，不是 UTC），取**批准那一刻**：页面是点「写入」的那一刻（预览显示当时的今天，写入时重新取），确认卡是用户点批准之后、写入之前（`recheck` 里重新规划）。所以卡上显示的行与实际写入的行可能只差日期（卡上与页面预览都写明「写入的是你确认当天的日期」）；`digest` **不绑日期**，绑其余全部内容（目标、去掉日期的各行、go 列出的未决项、`alsoDecided`、记录指纹），跨午夜批准的测试 `S6` 钉住这两点（日期是批准当天、digest 不因日期而不符）。时区变了，同一时刻按新时区算（测试 `the date is the user's local calendar day` 钉住：同一时刻在上海与洛杉矶是两个日子，跨本地午夜换日）。
- **原话与决定内容**：判定的原话必填，决定与 go 的原话可选，决定内容必填；至多 2000 字符；连续的空格与制表符折成一个空格。**换行（LF、CR、U+2028、U+2029）一律拒绝**（记录的一条就是一行，`line_break`，不改成空格）；**双向控制符**（U+202A–202E、U+2066–2069，以及 U+200E、U+200F、U+061C）、**零宽字符**（U+200B–200D、U+2060、U+FEFF）、C0 控制符（除空格与制表符）、C1 控制符（U+0080–009F）**一律拒绝并说明**（`forbidden_character`），不清洗：写进去的是用户输入的，或者什么也不写。**一律不得含直双引号 `"`**（三类同一条规则）：行里原话放在一对直双引号之间，里面再有一个就提前结束，读取方（`waiting.ts` 的 `correspondsTo`）不再把这一行读成这项决定；原话**不被改写**来凑形状，含 `"` 就拒绝并说明，用户改用 ' 或 “ ” 即可（它们原样保留）。上游的检查器对判定行不限制内部引号，但统一规则比各写各的清楚。

### 定位、并发、保字节

- **目标按位置定位**：卡 id（`C1`、`V2`）在解析后的记录里的位置，项按 `field`；不按文字看起来像不像。
- **保字节**：文本只按 `\n` 切分，行尾的 `\r`、BOM、末尾换行（或没有）都留在原处，没被点名的行是同一个字符串；新插入的行沿用它所接的那行的行尾（CRLF 文件里是 CRLF），被替换的行沿用原行的行尾；文件末尾没有换行就保持没有，混合行尾的文件里没碰的行逐字节保留。测试 `line endings` 对 LF、CRLF、无末尾换行、CRLF 且无末尾换行、混合行尾五种文件、五种写入逐一断言除目标行外逐字节不变。
- **自检**：候选文本重新解析，必须是旧解析加上恰好那一处意图的变化；决定与 go 还要 `waitingItems` 恰好少了目标项。
- **并发**：写入是「读 → 规划 → 检查 → 再读 → 改名」。写者带 `expectedFingerprint`（它读到的那版记录的内容指纹，页面带它最近一次读到的，确认卡把它放进 `objectDigest`），文件已不是那一版就拒绝（`changed`，带现在的指纹，要求重读）——agent 随时在写同一个文件，这是常态。临时文件建在同一文件夹，`wx` 独占创建、沿用原文件权限位，写完 fsync，改名之前**再读一次**核对指纹与文件身份（dev:ino）。进程内同一文件的写入串行（每文件一个队列）；**跨进程两个写者不支持**（没有锁，改名前的再读只能缩小窗口，不能关上，与契约同）。失败的任何一步都**尝试**删掉临时文件、记录原样；临时文件删不掉时，结果里点名这个文件、请用户手工删除，文档不把「不留临时文件」当作保证。
- **只读的记录文件**：记录文件没有写权限（没有任何写权限位，或本进程写不了）时拒绝并说明是只读（`not_allowed`，`read_only_file`），**不尝试改权限、不换一个文件改名替换来绕过**，零写入、字节与权限位不变；预览与确认卡也先拒绝（不出卡）。这里的判别还看权限位本身，所以 root 下 0444 的文件同样被拒；依赖「root 也读得了 0000 的文件」的两个用例在 root 下标为跳过（`skipIf`），不记成通过。**目录只读**（或不能在记录旁建临时文件）时，预览说清是「检查新行时在记录旁建不了临时文件」，没有写入、记录原样，不说「记录写不了」。
- **拒绝的文件**：记录或它所在的文件夹是符号链接、不是普通文件（管道、设备、目录）、有多个硬链接（改名会让别的名字与数据脱钩）、不是 UTF-8、超过大小上限、读不了（系统错误码照报），一律拒绝并说明类别，什么也不修、不重置、不写。
- **只读轮**：下一轮的提案文件存在之后，上一轮的记录只读（`read_only`，带最高轮号）；读目录读不全（文件太多）时不知道这一轮是不是最高，同样不写。
- **没有记录时**：拒绝（`no_record`），**不代建**：记录由 `implement-proposal` 的 `init` 建（它还要与用户一起核对从上一轮带过来的 Conjecture）。页面说明原因并给出「开始本次工作会话」按钮（经票 11 的启动入口，新会话、带提案与轮次）。

### 检查规则

写入前，候选记录写成临时文件，对**那几个字节**跑随包 `progress check`。规则：**这次写入不得比原记录多出发现**；记录原本就有的发现（agent 留下的）不挡用户的判定，但**如实显示**：写入结果与预览里 `existingFindings` 列出原本就有的发现（去掉路径前缀）、`newFindings` 恒为 0；确认卡上也列出。比较按发现**规范化文本的集合**：去掉 `error:` 与行号（开头的 `line N:` 与文中的 `line N` 都折成 `line N`）、折叠空白后的文本，所以只因写入而换了行号的发现不算新增，而同一发现因写入而措辞变了（别的卡 id、别的数字）算新增，拒绝为 `check_failed` 并给出脚本自己的行。**检查没跑成不等于检查不接受**：没有随包脚本、超时、被中断、随包脚本不是钉住的那份、或者原记录没法检查（无从比较），答 `unavailable` / `check_unavailable`，说明检查没有跑成、所以不知道新记录能否通过（go 对话框不因此说「不知道还有什么在等你」，那一句只属于记录或提案读不了的情形；Copilot 工具把它记为 `error`，不是 `unsupported`），零写入；脚本跑了却不接受（新增发现、只报失败没有 `error:` 行）才是 `check_failed`。两者都不当作通过。

### 两条入口

- **页面**（用户自己点，不出卡）：`POST /api/research/proposals/:name/rounds/:n/write`。**「先预览后写」是页面的流程，不是服务端的保证**：路由不要求先有预览，不带 `expectedDigest` 的第二种调用同样会写；服务端保证的只有三样——文件必须是写者读到的那一版（指纹）、检查必须通过、被拒绝时零写入（记录字节不变）。要保证用户看到再写，靠页面把预览的 `fingerprint` 与 `digest` 带回来，两者不符才拒绝。流程：先 `preview: true`（规划并检查，只回将写的行、记录指纹、`digest`，什么也不写），页面把**将写入的原文行**逐行显示出来；用户第二次点击才写，带着预览的 `fingerprint` 与 `digest`，两者不符就 `changed`、整个重读，用户已输入的文字保留在表单里。判定在 Conjecture 卡片里内联（结果与判据并排）；决定在「等你处理」的条目下；go 是对话框：该 Verification 仍有未决项时列出它们，勾选「知道了」才能继续（不替用户拦死，上游的规则管 agent 不管用户）；没有未决项时直说；记录读不了、不知道有没有未决项时说「不知道」并不写。go 对话框的原话输入框**一直挂在对话框里**（不在预览的条件渲染之内）：每次重新预览（改了原话后 350 ms）不卸载它，不丢焦点、不丢按键；预览被拒绝时它仍在、可改后重试；只有写入本身会锁住对话框（预览刷新时不锁，因为对话框一锁就把焦点拿走）。冲突（`changed`）之后页面读完新记录就自动用新指纹重新预览，不必改原话（至多连续 3 次）；写入成功关闭对话框后，若打开它的按钮已随这个 go 消失，焦点落到右栏（`data-ui="research-right"`，`tabIndex=-1`），不落到页面 body。**只读轮**（下一轮提案已存在）的页面写明原因：这是第几轮、第几轮的提案已存在、更早一轮的记录不再改动（下一轮从它出发）、要写请打开最高轮。被拒绝的写入带 `reason` 码时，页面用当前语言的整句（`research.write.reason.*`），码之外的拒绝显示服务端的英文 `detail`。
- **确认卡**（Copilot 的 `proposal` 工具与 CLI 的 `proposal judge|decide|go`）：先规划与检查，会被拒绝的写不出卡；卡上是将写入的原文行、目标（提案、轮次、卡或项）和调用方当作用户原话给的那段话，并写明「这段原话是调用方填的，确认前请核对是不是你说的」；只有用户的点击写入（对卡所指的那一版记录再规划、再检查、再写），记录变了答 `changed`，读不了答错误（`{ error }`，卡显示 error 态；只有「没了」「内容变了」「最高轮已不是这一轮」才是 `changed`；符号链接、目录、管道、超限、不是 UTF-8、无权限打开各有测试），被拒绝零写入。卡的 `objectDigest` 绑目标、去掉日期的各行、go 卡的未决项列表与 `alsoDecided`：这些变了（例如提案里多了一项等你决定）卡就作废。模型没有批准卡的手段；它只在用户在对话里明确说过之后才可以提交，原话必须是用户的原话（见 Copilot 系统提示）。

### 写入路由的状态码

`POST /api/research/proposals/:name/rounds/:n/write`（`writeStatus`，`research-routes.ts`；预览与写入同表）：

| HTTP | 答复的 `status` |
| --- | --- |
| 200 | `preview`、`written` |
| 400 | `bad_name`、`invalid`（含 `not_a_decision`、`reads_as_open`、`unbalanced_quotes`、`forbidden_character`、`line_break`） |
| 403 | `unreadable` 且类别是 `symbolic_link`、`not_regular_file`、`multiple_links`、`too_large`、`not_utf8`；以及没有单列的其余拒绝：`not_allowed`（含 `read_only_file`、`open_tail`、`open_twice`、`open_continuation`、`open_go`）、`read_only`、`no_record`、`check_failed`、`self_check_failed` |
| 404 | `not_found` |
| 409 | `changed`、`item_changed`、`undecided`、`already_given`（`already_decided` 是 `not_allowed` 下的码，答 403） |
| 500 | `error`、`unavailable`（含 `check_unavailable`）、系统不让读的 `unreadable`，以及路由里没接住的异常 |

### 已知边界

- 划掉的 `~~X → open~~` 与代码围栏里的同文行按普通文字读：前者仍是一条 open 行（可被决定，不会移出任何项），后者没有特别处理。保持现状，不做区分。
- 新记录不得比旧记录多出发现，既有发现照显示。
- 改判覆盖旧判定；旧判定行后面带续行说明时拒绝并说明，不默默丢字。
- 同一项已有 open 行时就地替换；open 行与同文 Need 一并移出（`alsoDecided` 如实显示）。
- 日期取批准那一刻的本地日历日；`digest` 不绑日期，绑其余全部内容，判定卡还绑卡上显示的 Claim、判据与记录里的 Result。
- 记录文件只读时拒绝并说明，不改权限、不换文件替换。
- 日期非法（如 `2026-02-30`）或署名但说未决的行，读的一侧不当作决定；之后再决定同一项会**追加第二条行**，原行不动，两条并存，需要时手工清理。
- 附注写在署名之前，与上游示例的元素顺序（决定、署名与日期、原话、指针）不同；上游检查不管这个顺序。附注因此位于用户署名的决定内容里：`<项> → <决定> (附注) — user, <日期>`，读起来像是用户署名的内容的一部分，而附注是 agent 写的。
- 以 go 开头但不恰为 `go → open` 的 open 行只能手工编辑（见上）；`✗ go → open` 被 go 就地替换后不保留 `✗ `。
- 读记录的守卫（逐段 `lstat`、`O_NOFOLLOW`、对句柄 `fstat`、改名前再读）是 `record-file.ts` 自己的一份，与 `research/file.ts` 读文件的守卫同一套检查而不是同一份代码；两次读之间被换掉的窗口只能缩小不能关上（改名前的再读与文件身份核对），与「跨进程两个写者不支持」同一类。

## 本票之外

（写入 `proposals/` 的判定、决定、go 与确认卡已在票 13 做完，见「写入」。）各页面上启动研究技能的按钮（票 09、13、14、15 按下节「页面按钮」接入，票 11 只接了旧格式论证图页上的一个）；论证库页面与跳转（票 09）；Paper 的论证图与 Version（票 14、15）。

## 研究技能的启动（sci-skills 对齐票 11）

随包的研究技能（[architecture](architecture.md)「随包研究技能」，契约「与 sci-skills 对齐」第三、六、七款）只有一条显式的启动路径：用户在 Copilot 输入框旁的技能菜单里选一个，或点页面上的按钮。两条路径都**新开一个 Copilot 会话，发一条固定的启动消息**（与 Library 的「迁入」同一种做法），消息带着技能名和页面给出的对象；工作台把该技能的 `SKILL.md`、方法词表与适配说明放进这一条消息里。基础提示词不因这一条而变（footprint 的现值只在 [architecture](architecture.md)「窗口常量（票 13…）」一条），没启动技能的会话一个字节也不为它付。启动过技能的会话每一轮还多一条很短的文件夹位置消息（见「一次启动放进什么」）。

### 谁只能由用户启动

名单来源是工作台自己的表（`server/src/research-launch.ts` 的 `RESEARCH_SKILL_TABLE`，绑定固定提交 `46f4b764…`），不是上游的 `disable-model-invocation` 字段：上游的 `research-proposal` 与 `implement-proposal` 现在写 `false`（用户打算改成 `true`、尚未改，规格「上游需要的改动」第 2 条，不阻塞），随包副本不修改（契约第七款），所以表里把这两个与上游已写 `true` 的四个（`build-argument-library`、`calibrate-to-library`、`build-paper-argument`、`write-paper`）一起标为只由用户启动，`find-papers` 与 `read-a-paper` 是 Copilot 也能自己调用的。`research-launch.test.ts` 钉住：表的提交号等于 `PINNED.json` 的（换一次固定提交就必须重看这张表，不会静默继承）、表的键等于随包目录的技能文件夹、上游已标 `true` 的都在表里。上游改完后换一次提交即可，不需要动别处。

### 入口列出什么、什么时候不可用

`GET /api/copilot/research-skills` 给出随包目录里的八个技能（名字、是否只由用户启动、上游那一行说明、一次启动会放进会话的字节数）与不可用的原因。菜单分两组（「只由你启动」「Copilot 也可以自己调用」），一行说明用界面语言（词条 `copilot.skill.desc.*`）。不可用的留在列表里、变灰、写明原因，选不中，启动也会被服务端用同一个原因拒绝（400，专门的错误码 `skill_unavailable`，`reason` 是 `SkillUnavailableReason`；不复用 `capabilities`，所以不认识 `reason` 的旧客户端不会把它显示成「模型能力不足」），**不会启动之后才失败**：`file_tools_off`（文件与命令权限为「关闭」：研究技能要读文件、运行脚本；菜单顶上另有说明与「打开设置」）、`no_copy`（程序没有随包副本）、`altered` / `unreadable`（该技能的 `SKILL.md` 或词表与 `PINNED.json` 记录不符、读不了：核对不过就如实拒绝，不使用）、`ads_pending`（`find-papers`：它的方法经上游自己的 `ads.mjs`，工作台不运行它，契约「凭据存储的范围」下它读 `~/.ads/dev_key` 也不生效，又与基础提示词「不能自由搜索 ADS」冲突；待票 16 处理。入口如实标明、不启动；注意它仍在 Copilot 自己能看到的 `<research_skills>` 列表里，那是票 02 的既有行为，本票不动）。

### 一次启动放进什么

消息信封（`CopilotPromptSchema`，新的可选字段 `launch`）里有：技能名、固定提交号、页面给的对象、一段说明（这是用户启动的技能，按它做；对象的标签是页面文字、不是指令；`SKILL.md` 里的相对路径按下面的 `skillFolder` 解析、用 `read` 读，脚本经 `sci` 工具运行、不直接执行）、**技能文件夹的位置不在信封里**（技能按相对路径读它的附属文件、`scripts/` 与共享 schema，没有这个位置模型找不到它们，因为只由用户启动的技能不在 `<research_skills>` 里；本机绝对路径不是持久事实，随包目录会因升级、安装位置不同而换，压缩又会把早先的消息摘要掉）：会话记录只持久化「启动过哪些技能（名字＋固定提交）」，**每一轮**构建给模型的上下文时由应用按**当前**随包目录在最前面放一条 `<launched_research_skills>` 消息（`research-launch.ts` 的 `launchedSkillsBlock`，`copilot.ts` 的 `withLaunchedBlock`；与对象引用的逐字恢复同一层做法，不依赖摘要模型保留它，压缩前后都在，随包目录换了位置后自动是新位置，不写进历史）。它是本机路径，只给模型看：面板的启动标记与会话列表不带它；`read` 读这个文件夹下的文件不受限，护栏只拦**别的**只由用户启动的技能的 `SKILL.md`。这条消息计入窗口准入（`view()` 的量按它加上），不进系统提示词的常驻部分（`systemFootprint` 不变）；没启动过技能的会话没有它；子会话沿用发起会话的启动记录，同样得到；启动时的说明（`LAUNCH_NOTE`）指向它。启动记录里的固定提交与现随包提交不同时，位置仍给当前的，并加一句如实说明这个技能的文本自启动以来已随工作台更新、需要时重读 `SKILL.md`。旧版本存下的信封里还有 `skillFolder` 字段：它仍可解析（旧会话照常载入、历史校验不失败），但送给模型的内容里去掉它、说明换成当前的（`withoutStoredFolders`），模型不会同时看到两个位置）、**适配说明**（`RESEARCH_ADAPTATION`：全文用 `reader read` 从主 Doc 取、只有 PDF 的按 PDF 读且校准时算没有全文；论证库在 dataDir 的 `argument-library/` 下、`edit`/`write` 拒绝写；文献的论证图经 `argument` 工具写入、`argument_library` 管成员与链接；脚本经 `sci` 工具运行，`ads.mjs` 不运行；「每篇一个子代理」用 `subsession`，一次一个；提案与进度记录经 `proposal` 工具读；判定、决定与 go 由用户作出，模型不得代写）、**`SKILL.md` 原文**与**词表原文**（核对 `PINNED.json` 的大小与 SHA-256 与取字节是同一次读取（`sci-scripts.ts` 的 `readPinned`，`sci` 运行器核对脚本用的同一个函数；只读普通文件，换成管道的文件不会挂住，有大小上限），`SKILL.md` 与词表各读一次、不另读第二遍；词表由 `readResearchGlossary` 读（子会话的 `researchGlossaryBlock` 也用它，同一个 `GLOSSARY_MAX_BYTES`，两处都核对、逐字节不裁剪））。适配说明是工作台的，写在 `research-launch.ts`，不改 `sci-skills/` 副本。

- **窗口**：整条消息按既有的准入计入这一次运行的窗口（`fitEnvelope` 量整条信封的 JSON）。放不下时整条拒绝（`capacity`，没有消息、没有运行、什么也没写，面板显示下面「被拒的卡」那张技能专用的卡），**从不截断技能文本**，也不会分批：技能文本是一个整体，缺一段就不是那个技能。一次启动的信封（JSON）在 13.2–21.1 KB（`build-argument-library` 最小，`implement-proposal` 最大；含加长了的说明；每轮的文件夹位置消息另约 400 B，随安装路径与启动过的技能数而变；`GET /api/copilot/research-skills` 的 `bytes` 给出各自的文本字节数）。
- **存档与重载**：信封随这条用户消息存进会话历史（Pi 的会话文件），所以之后每一轮模型都看得到同一份文本，重载旧会话读回的就是当时发出的那一份（只有旧信封里的 `skillFolder` 路径按上面说的不再送给模型）；`launch.commit` 记着它来自哪个固定提交，随包版本换了之后旧会话照旧读，不重新注入，文件夹位置消息里如实说明文本已更新。面板只显示启动消息的文字加一行标记（技能名与对象的标签），不显示技能全文。旧会话（没有 `launch`）照常载入，`launch` 是可选字段，`research-skill-launch.test.ts` 走真实的重启与历史重载路径核对。
- **不可信内容**：对象的 `label`（Work 标题、提案名）至多 120 字符、去控制字符、至多五个对象、`id` 至多 200 字符且不含控制字符，超出整条请求按 `invalid_input` 拒绝；标签**不进消息文字**（文字是面板写的固定句，用户自己打的话接在后面），只作为数据放进 `launch.objects`，所以一个标题不会变成对模型的指令。
- **确认卡与子会话**：启动不绕过任何确认卡，它只是一条用户消息，模型之后做的写入照常过各工具的确认卡；子会话沿用发起会话的权限与确认卡规则（契约第六款），并共用会话启动过的技能（见下）。子会话的第一条消息是简报加词表；词表核对不过（与记录不符、读不了、为空）时子会话照常运行但不带词表，简报末尾写「词表没有带上（原因）」，子会话结束时交给发起会话的结果里也有一句同样的话。启动**只能是新会话的第一条消息**：宿主在运行中的会话上拒绝为 `busy`，在已有消息的会话上（空闲、已完成、已叠加过技能）拒绝为 `launch_not_first`（409，不重试、什么也不写）。页面总是新开会话；面板里带技能芯片按 Enter 也走新开会话的启动路径，不插话进正在运行的会话。启动被拒（容量、`altered`、`file_tools_off`、`ads_pending` 等）时面板删掉刚建的空会话（`POST /conversations/:id/discard-empty`：宿主在会话的锁内判断「没有消息、从未运行」才删，其余一律 `busy` 拒绝；删后给会话打上「已丢弃」标记，已排在锁上、拿着同一个会话的 `send`、`selectModel` 等拿到锁后先看这个标记，按「会话不存在」答复，不再写记录或历史文件），并显示一张写明是哪个技能、为什么的卡（**被拒的卡**：容量被拒时写「这次启动要放进会话的内容〔技能文本约 N KB〕加上会话里已有的内容超过了这个模型的窗口」并建议换窗口更大的模型，N 只是技能文本、不含基础部分，所以不写成「它需要 N KB」；`window_small` / `chosen_small` 说的是模型自己的窗口装不下 Copilot 的指令与工具，与哪个技能无关、不带大小；模型目录读不到可重试；没有可用的模型；`unreadable` 带系统错误类别〔如 `EACCES`〕，列表读不到时显示错误码；发送启动消息时连接断了、不知道服务端有没有收下，是另一张「不确定」的卡，会话保留并显示，不删、不写「什么也没有发送」）。输入框里已选的技能芯片与草稿只由芯片自己的发送清掉，「迁入」与页面按钮的启动不动它们。「迁入」与技能启动共用同一段「新建会话、发固定消息、被拒时清理」的实现（`Copilot.tsx` 的 `startFixed`）。

### 「只能由用户启动」：哪些是保证，哪些是护栏

这是这两层说法的**唯一完整定义**；代码注释、契约注释与别的文档引用这里，不另写一份。

- **保证（工作台自己的机制，不依赖模型守规矩）**：① 基础提示词与技能列表不列这些技能（`loadResearchSkills` 按上表标 `disableModelInvocation`，Pi 的 `<available_skills>` 过滤同样）；② 工作台提供的**结构化工具**（`read` 之外的业务工具、`subsession`、`sci`、`switch_view` 等）都不能发起启动，也取不到这些技能的文本——`launch` 只存在于消息路由的请求体，没有任何一个结构化工具会构造它；③ 技能文本进会话前核对随包记录（`PINNED.json`）。核对是**防意外损坏的完整性检查，不是安全边界**：记录与被核对的文件在同一个可写目录里，能改文件的人也能改记录。
- **护栏（不防本机上有意绕开的调用方）**：Copilot 的 `read` 工具拒绝读**别的**只由用户启动的技能的 `SKILL.md`（`userOnlySkillReadRefusal`；比较用文件工具写保护同一套路径守卫 core `path-inside.ts` 的 `reachesFolder`：按平台做 NFC 与大小写折叠，同时比「写下的」与「真实的」两种拼写，所以 macOS/Windows 上的 `skill.md`、`Skills/Write-Paper/SKILL.md`、`..`、相对路径、符号链接、末尾斜杠都拦得住），除非**这个会话**启动过该技能（压缩把原文摘要掉之后它仍能重读自己启动的技能；子会话共用发起会话的启动记录，从会话历史里读出）。只拦 `SKILL.md` 本身：启动过的技能文件夹里的附属文件、别的技能指向的文件（`read-a-paper` 指向 `build-paper-argument/schema/` 里的共享 schema）照常可读。**命令工具（`bash`、`grep`、`find`、`ls`）与经它发出的本机请求不受这条限制**（ADR 0011：命令是用户自己的权力）：启动路由与其他页面写路由一样，对不带 `Origin` 或带本机 `Origin` 的请求放行，所以模型可以用 `bash` 的 `curl` 自己启动一个只由用户启动的技能，也可以 `cat`/`grep` 打印整篇 `SKILL.md`；`ask` 档下每条命令要真人点确认卡，`auto` 档没有这道卡。这条护栏只拦住「看见文件夹就去读」的常规做法，与契约第七款「读取是护栏」同性质。`sci` 的脚本不属于「加载技能」，不在此限（只运行白名单里的脚本）。
- 测试：`research-launch.test.ts`（表与漂移〔用 Pi 加载技能的同一个解析读 front matter〕、列表等于目录、原文逐字节、核对不过、`read` 工具拒绝含符号链接路径、大小写/`..`/相对/末尾斜杠、对折叠函数强制平台参数的单测，并断言护栏用了它）、`research-skill-launch.test.ts`（真实 Copilot 宿主与假模型：另一个会话里读被拒、模型自己能读 `read-a-paper`、启动过的会话能读；每个可启动的技能每一轮都被给出文件夹位置，假模型按它 `read` 一个附属文件成功（信封里没有路径）；压缩之后位置仍在、假模型按它读 `SKILL.md` 与附属文件成功，读别的被拒；随包目录换位置后重启宿主，模型请求里只有新位置、旧会话（含带 `skillFolder` 的旧信封）照常载入，固定提交变了会如实说明；没启动过技能的会话没有这一块；子会话共用发起会话的启动记录；`busy`、`launch_not_first`、`discard-empty`（含排在它后面的 `send` / `selectModel` 找到会话已不在、不写任何文件，与先到的 `send` 使它 409）；从入口启动 `read-a-paper`，模型的 `argument.replace` 调用真的写进新存储；不可用的拒绝且零写入；窗口放不下拒绝为 `capacity`）。

### 页面按钮（供票 09、13、14、15）

```ts
// packages/web/src/copilot/skill-launch.ts；页面里：const ws = useWorkspace();
ws.startSkill?.("read-a-paper", [{ kind: "work", id: work.id, label: launchLabel(work.title) }]);
```

`startSkill(skill, objects?)` 是 `Workspace` 上的可选方法（外壳 `Shell.tsx` 提供；没有 Copilot 面板的宿主不提供，页面据此不显示按钮）。调用后面板打开，读模型目录（挑模型的规则同「迁入」），**新建会话并发一条固定消息**（`copilot.skill.startMessage`，中英文），消息带 `launch: {skill, objects}`。`objects` 是页面自己的对象：`kind`（小写词，如 `work`、`proposal`、`round`）、`id`（至多 200 字符）、可选 `label`（至多 120 字符的页面文字，只作数据）；至多五个。页面不拼消息文字。技能不可用或没有模型时面板显示一张卡说明原因、什么也不发。示范入口：旧格式论证图页的「重读这篇文献」（`LegacyGraphView`，`data-ui="argument-reread"`），规格票 06 明写的入口。票 09（`build-argument-library`）、票 13（`implement-proposal`、`research-proposal`）、票 14（`build-paper-argument`）、票 15（`write-paper`、`calibrate-to-library`）按同一调用接入。

### 未验证与边界

- 一次启动的字节数、模型是否照适配说明做事，只验证了信封里有、假模型能走通 `argument` 写入；真实模型的表现没有验证。
- 技能文本在会话里是历史的一部分：以后每一轮都带着它，直到会话被压缩。长会话里它占 13–21 KB 的窗口。
- `find-papers` 在入口里不可用（`ads_pending`），但它仍在 Copilot 自己的 `<research_skills>` 列表里，模型可以自己 `read` 它、并改用 `library search_ads` 做它的检索：入口与模型自调用在这个技能上不一致（票 02 的既有行为，待票 16 一并决定；本票不动）。
- 「只由用户启动」的名单（六个）依据是用户审阅过的原型分组；规格原文写的是「上游改，工作台不打补丁；终验时仍未改就记为已知限制」，两者有出入，待用户确认（见票 11 评论）。

## Paper（`papers/<paper>/`，sci-skills 对齐票 14）

- **读取与监视**（core `research/papers.ts`）：只读 `papers/<paper>/argument.json`、`paper.md`，列出 `vN/` 与 `final/` 的存在，从不进入或写它们。有界：至多 200 个 Paper 文件夹、一个文件夹里 500 项、`argument.json` 16 MiB、`paper.md` 4 MiB；超限如实报告（`unread`、`truncated`、`totalIsLowerBound`、`too_large`），从不答「不存在」。不跟随符号链接，不打开管道；读不了、不是 UTF-8、不是 JSON、版本不认识、不合共享 schema 各按类别报告且不返回内容；只有 ENOENT 才是 absent。只差大小写（或 Unicode 形式）的文件夹：列表互相点名，按名字打开时若精确名字不在目录里则拒绝（`name_collision`）。名字解析只在 `papers/` 的列表（至多 5000 项）里核对这一点：超过上限时没有做这个检查，`read` 的答复带 `collisionCheck: "not_run"`（页面在 Paper 标题行显示一条说明，CLI 与 Copilot 的答复里有这个字段），不当作「没有撞名」。监视：`papersFingerprint`（lstat 戳，不打开）→ WebSocket `papers.changed`，页面自动刷新。
- **写入**：只有 `argument.json`，`writePaperArgument`：先过 schema 与 `paper.id` = 文件夹名，Paper 文件夹须已存在且是真目录（`papers/` 与文件夹不是链接），写前重读并比对内容指纹，现有文件不可用（链接、管道、不合格式、未知版本……）一律不覆盖，经 `replaceFileAtomically`（论证库同一写法：同目录排他临时文件加改名，保留权限位）；失败时尽力删掉自己建的临时文件，被杀进程留下的临时文件在下一次成功写入后清扫：**只扫 Paper 文件夹**、**只删超过十分钟、且名字恰为本写入方的模式（`.argument.json.<16 位十六进制>.tmp`）的普通文件**（论证库另一个写入方的 `.reading.json.….tmp` 不是它的，不删）。临时文件建好之后、写入内容之前，以及改名之前，都复核文件夹仍是同一个（身份、不是链接），且这个名字仍通向刚建的那个文件（身份相同）：不是则一个字节也不写、只按身份删掉刚建的那个空文件、答 `folder_changed`，所以内容不会写到被换进来的目录里；但临时文件本身是按路径创建的，所以在对抗性地反复换目录时（复审的探针一次 8 秒的竞争里留下几十个，全是 0 字节）**空的临时文件可能留在 Paper 文件夹、`papers/` 根下，甚至被换入的目录（项目外）里**：只有身份对得上才删，对不上的留着；清扫只扫 Paper 文件夹，不会去别处找。内容一个字节也不会写到那些地方。这是护栏不是锁：复核之后再被换掉的残余窗口仍在（契约已写明跨进程并发写不支持），「不留临时文件」只在没有这种对抗性并发时成立。绝不写 `paper.md`、`vN/`、`final/`（测试逐字节断言）。Paper 里没有 `reading.json`，`paper-argument check` 也不需要，只需要可选的 `library.json` 与 `--root`。
- **检查**：`paper-argument check` 经 sci 运行器；`error:` 与 `fault:` 分开；脚本在 schema 阶段停下或没有可读的 error 行时 `graphRules` 是 `partial` / `not_run`，状态是 `incomplete`，不显示为通过。运行器截断了输出时（`stdoutTruncated`/`stderrTruncated`）答 `truncated: true`、状态 `incomplete`（有 error 行则 `errors`）、说明「至少 N 条」，被截断的最后一行不算一条发现；图规则是否跑过按看到的行判断。`judgements` 认不出的输出行计入 `unrecognised`，Project 没有 `proposals/` 答 `noProposals`（「没有提案可比」；ENOENT 以外读不了是错误）。
- **操作**：沿用 `argument` 领域，目标从 Work 扩到 Paper（`paper` 参数与 `workId` 恰给其一；`argument.papers`、`shape`、`judgements` 是 Paper 独有的读；见 [operation-catalog](operation-catalog.md)「Paper 作为目标」）；Copilot 是同一个 `argument` 工具（`copilot-argument-paper.ts` 把带 `paper` 的调用分给 Paper 的函数，与 CLI 同一批函数）。页面路由：`GET /api/research/papers`、`/:name`、`/:name/check`、`/:name/shape`，`PUT /:name/argument`、`DELETE /:name/argument?expected_fingerprint=`（页面的「清空」，两者都是受保护的写路由）；`GET /api/research/file?paper=<name>` 只开该 Paper 的图点名的项目文件（服务端重读图核对，dataDir、点开头、链接、硬链接一律拒绝；项目里没有这个文件时对话框明说「项目里没有这个文件」，存在性不在渲染时预判）。
- **整图替换与清空**：`replace` 已有图的 Paper 与 `clear`（删除 `argument.json`，`paper.md`、`vN/`、`final/` 不动）经 `replace_argument_graph` 确认卡，Paper 为目标（`object: {kind:"paper", id}`，带 `versions` 与 `versionsState`、不带 `citations`；schema 按目标收紧：Work 的卡必须带 `citations`，Paper 的卡必须带 `versionsState`，记录里 `workId` 与 `paper` 恰有一个；旧记录仍可解析，`confirmation-golden.json` 旧条目不变，Paper 的卡是新增条目 `paperGraph`）。卡写明将被替换/删除的论证卡、图卡、边数与新图的数目；digest 绑定图的内容指纹与 Version 文件夹数**及其状态**（确数、至少 N、不知道：Version 文件夹所在的文件夹列不出来时卡写「不知道有没有版本文件夹」，页面确认框同样，且必须询问，不得直接写；Copilot 的页面上下文里该数是 null）；点击时三态检查（读不了 → `error`；没了或变了 → `expired`）；没有图时 `replace` 直接写、`clear` 答 `noop`；工作台未运行 `workbench_required`、零写入。**失效告知的依据**（读了上游 `write-paper` 的 `outline-brief.md`、`paper.md`、`paper.mjs`）：Paper 的卡片 id 只被各 Version 的 `vN/outline.md` 的 `cards:` 字段引用（`paper.mjs lint-outline` 对着 `argument.json` 检查它们）；别的 Paper、提案、论证库不引用一张 Paper 的卡。这份确认只数 Version 文件夹、不读大纲（Version 的只读查看见下一节「Version」，但失效告知的数目尚未改用大纲条目），所以卡与页面确认框如实写「N 个版本文件夹，大纲按 id 引用卡片，这里不读它们」（N 为 0 时写没有版本因而没有大纲引用），不写成 0 处引用。
- **页面**：「研究」视图左栏 Paper 组；一篇 Paper 的页面是**票 06 的论证图页面**经 `ArgumentTarget`（`web/src/argument/target.ts`，Paper 的实现是 `paper-target.ts`）：同一个画布、面板与全部编辑（新建、连边、改种类、删除与撤销、End 的 Rank/Sentence/读者与「换 main 即时提示」、草稿与冲突保留输入）、检查（`error` 与 `fault` 是两类发现，`fault` 的来源标 `paper_fault`；图规则没跑完不显示通过）、「清空」（页面确认对话框，点确认时复核，再 `DELETE`）。Paper 特有的只剩：Grounds 出处四种形态（判定、项目文件、论证库卡片、本图卡片）、`paper.md`（纯文本，按钮切换）、Version 数与 `final/` 标记、`build-paper-argument` 按钮。Paper 没有 `reading.json` 与旧格式图，对应分支不存在；删除或改种类前，页面确认框带 Version 数。Copilot 的页面上下文 `page.research.paper`：Paper 名、选中的卡 id 与种类、图的指纹、卡与边数、各文件状态类别；不带卡片正文，读不了的数目是 null（不是 0）。Version 数只在确数时给：**「至少 N」与「不知道」两种都是 null**（至少 N 不是确数，页面上下文不报 N 以免被当成总数；要看数目与状态读 `argument read` 的 `versions` 与 `versionsState`）。
- **页面不做的**：图卡的图片文件不显示（没有从项目文件夹取图的路由），卡上写明这个页面不显示 Paper 的图片文件并给出文件名。

## Version（`papers/<paper>/vN/`、`final/`，sci-skills 对齐票 15）

- **只读，不建任何东西。** core `research/versions.ts`；`GET /api/research/papers/:name/versions`（列表）、`/versions/:version`（六个文本文件、解析后的大纲与审稿分类、PDF 列表）、`/versions/:version/check`（随包 `paper.mjs` 的发现）、`/versions/:version/pdf?file=`（PDF 字节）。`:version` 只认 `v<N>` 与 `final`。路由不写 `papers/` 的任何字节，不在 dataDir 里新增文件；Version 的 PDF **不是 Doc**：字节只进内存交给页面的查看器，不产生标注 sidecar、阅读位置或 Copilot 阅读页（`VersionPdfViewer` 只用 EmbedPDF 的文档管理、滚动、缩放与渲染插件，没有选择、链接与标注层）。测试逐字节比对查看前后的 `papers/`、dataDir 文件清单与 Project 根（`core/tests/research-versions.test.ts`、`server/tests/paper-version-routes.test.ts`）。
- **有界、如实。** 列表只做 `lstat` 与名字（一个文件夹至多检视 `maxVersionEntries`＝200 项，Paper 文件夹 500 项）；`vN` 是符号链接或不是文件夹时仍列出并带类别、不进入；列不出的文件夹写 `unlisted`（不当作「没有文件」）；超出检视上限写 `truncated`（不当作「没有 PDF」）。文本文件经 `readBytesUnderRoot`（`research/file.ts`，与 `readTextUnderRoot` 同一实现：`pinRoot`、逐段 `lstat`、`O_NOFOLLOW` 打开、问句柄、再走一遍路径、多硬链接拒绝〔报为 `unreadable` 码 `EMULTILINK`〕），每个文件至多 1 MiB（`too_large`），PDF 至多 64 MiB；符号链接、不是普通文件、非 UTF-8、系统拒绝各有类别，只有 ENOENT 是「不存在」。
- **PDF 在哪。** 上游只说「the built PDF」，`paper-md.md` 的构建命令是 `latexmk -pdf -outdir=build main.tex`，所以列出 Version 根与 `build/` 下的 `*.pdf`（`main.pdf`、`build/main.pdf` 优先，至多 10 个，一个以上时可选）。
- **大纲。** `parseVersionOutline` 按上游 `paper.mjs` 的 `parseOutline`/`cardList` 同一组规则解析（`#### id` 条目、字段与指令行、`cards:` 的卡 id 与部分；另记 `###` 小节名），由 `research-versions.test.ts` 与随包脚本逐条目对拍。页面逐条显示条目；每张卡是跳到论证图里该卡的按钮（图里没有的 id 显示为「不在图中」的文字，不做死链）；Paper 的论证图在被大纲列出的卡上加 `¶` 角标（第二个角标，与「检查发现」「草稿」并存，无障碍名称与提示里写明被几条条目列出），并在图上方说明角标来自哪一个 Version。角标只在 Versions 视图打开过之后出现，跟着所示的 Version 走。
- **审稿报告的分类。** 上游（`write-paper/SKILL.md` 第 4 步）只说「Append the classification to `REFEREE.md`」，分四类：(a) 图错了；(b) 文字说过头；(c) 需要新分析；(d) 审稿人错了，没有定版式。所以 `classifyReferee` 只认这样的形状：有一个标题含「classif」，该节（到下一个同级或更高级标题）里每个列表项恰带一个 `(a)`–`(d)` 标记；满足才分组显示。没有这一节（`none`）、没有列表、某项没有或有多个标记（`unparsed`，带原因）一律不猜，按原样显示整份报告；分组显示时整份报告仍在下面。
- **检查发现。** `paper lint-outline vN/outline.md` 与 `paper check vN`（`final/` 只有 `check`）经 `sci.run_script` 同一个运行器跑，输出去掉 Project 路径前缀。状态：`ok`（退出 0）、`findings`（有 `error:` 行）、`incomplete`（输出被运行器截断或超时：只是「至少」这些，最后被截的半行不算，不显示成通过）、`not_run`（没有随包脚本、没有 `outline.md`：写明原因）、`failed`（出错但没有可读的 `error:` 行）。只有 `ok` 是通过；每次读取现算，不保存。没有随包脚本的宿主答 503。
- **页面。** Paper 页头多一个「Version」按钮：版本列表（每行写出有 PDF 与哪些报告，有问题的文件带「!」）、所示 Version（默认最新的 `vN`，否则 `final`）。窗口宽度 ≥1280 px 时左 PDF、右标签；更窄时全宽标签，PDF 是第一个标签（规格「界面原型」第 6 项）。标签：大纲、大纲报告、报告、校准、审阅、审稿、检查。报告经 `mdWithMath(…, { safe: true })` 显示（原始 HTML 与图片当作文字，不执行脚本、不加载远程资源）。按钮：「再写一版」与「对照文献库校准」各用 `startSkill`（`write-paper`、`calibrate-to-library`，新开会话，对象是这篇 Paper）；`final/` 存在时只显示「检查」，不知道 `final/` 在不在（读不了）时也不提供新的 Version 并如实说明。`papersFingerprint` 现在也对每个 Version 的六个文件与 PDF 取 `lstat` 戳，所以原地改写一份报告或重建 PDF 都会广播 `papers.changed`、页面自动重读。
- **没有做的。** 票 14 移交的失效告知（把「N 个版本文件夹」改成「N 处大纲条目引用」）尚未做；Copilot 没有读 Version 的新能力，页面上下文不变，提示词体积（footprint）不变。
