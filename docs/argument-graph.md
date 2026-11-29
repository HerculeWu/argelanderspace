# 论证图：数据、审计与读写接口

状态：已实施并经工程核查（2026-10-12；页面于 2026-11-29 切到共享 schema，见下首节）：数据层与 HTTP 接口、画布、只读视图、手动编辑、Work 合并跟随、CLI（原 `argument get` / `argument put` 已于 2026-11-29 退役，现为 `argument read` 等；`pdf-path` 不变）、Copilot 工具与整图替换确认卡，以及 `skills/argelander-argument-graph`。用户终验于 2026-10-13 通过，CLI 新命令的冻结面自该日生效。归属取舍见 [ADR 0009](adr/0009-argument-graph-work-owned.md)，数据保护与冻结边界以 [contracts](contracts.md)「论证图」一节为准，本文只写技术机制。

## 页面、操作与 CLI 都读写共享 schema（票 05、06，2026-11-29）

操作目录的 `argument` 领域（`read`、`create`、`update`、`delete`、`undo_delete`、`add_edge`、`remove_edge`、`replace`、`clear`，及 `read_reading`、`write_reading`、`check`、`read_legacy`；`open` 是导航）、Copilot 的 `argument` 工具、CLI 的 `argument …` 命令和**论证图页面**读写同一处：共享 schema 的新存储（`<dataDir>/argument-library/<引用键文件夹>/`）。页面经 `GET/PUT /api/works/:workId/argument`（内容指纹并发）读写，经 `argument.changed` 随磁盘刷新，所以 agent（含 sci-skills 的脚本）写的图页面马上看得到，页面改的 agent 也马上读得到。旧存储 `argument-graphs/` 不再被页面写：旧格式文件原样留在磁盘上，没有新文件的 Work 由页面只读显示（`GET …/argument/legacy`，标明「旧格式，只读」，不转换、不改写、不删除）。旧的 `/argument-graph` 两条路由还在（读给 Shelf 用；PUT 已没有调用方，留待清理，见下），下文「存储」「HTTP」「CLI」「审计」各节描述的是**旧机制**，仅供旧文件与历史查阅。

### 页面（票 06）

- **画布**（`web/src/argument/`）：六种卡片（Native、Intro、Method、Result、Discussion、End）、四种边；图表（figures/tables）**不画成节点**，在 Ground 的 `source` 恰为图表 id 的卡片里显示（图片经 `GET /api/works/:id/argument/figure?file=figures/<名>`，只服务该文件夹 `figures/` 下一层的图片、不跟符号链接）。分层：Native 在底（`pin: first`），其余卡片按最长链，**End 不钉在顶**，落在自己的链闭合处。没有左栏卡片列表（原型第 10 项），只有画布加「检查」弹出。
- **卡片面板**：Claim；Grounds 逐条带出处；Qualifier、Warrant、Backing、Rebuttal 与喂给它们的卡片；被谁使用；sources（对着主 Doc 的 IR 解析成位置，`resolveArgumentSource`，解析不出只显示文字）；cites；End 的 rank、reader、Sentence；reading.json 里点名该卡的 Audit Note 与参考条目。
- **论证检查**（`GET …/argument/check`，与 `argument check` 同一份 `checkAnswer`，现算不保存）：芯片与弹出分三块——检查结果（脚本与工作台自己的发现，带 `graphRules`：`ran` 才是图规则跑过；`partial`/`not_run` 如实说没跑到及原因，没有 reading.json 时明说；**页面不自动建 reading.json**）、种类与图不一致（Q29，页面从文件现算：无人使用却不是 End、被喂入的 Native；不拒绝保存）、Audit Note（作者保存的，与检查分开）。文件或 reading.json 变化后 0.5 秒去抖自动重跑。
- **编辑**：逐卡。草稿（`CardForm`）按卡保存在页面里，关闭面板或切卡都保留，只有该卡的「放弃草稿」才丢，离开页面时问一次（工作区离开守卫）。保存按钮仅当「草稿所产生的整份文件」通过上游校验器（`sharedArgumentProblems`，与服务端、`library check` 同一个）才可用，并指出哪一项不合（字段与条目，常见问题译成当前语言，其余是校验器原话）。保存是整文件 PUT、带读到的指纹；409 时页面重读，**未保存的文字保留**，「重新读取并保留我的文字」把文字按字段重新套到卡片现状上（没动过的字段取新值，不用旧副本盖掉别人的改动）。改种类会给卡片换新 id（id 前缀与种类绑定）并改写它的边；把一个 End 改为 main 会同一次写入里把原来的 main 降为 secondary（逐卡操作做不到，中间状态不合 schema；等价于工具的 `replace`）。**页面有「清空整张图…」**（「更多操作」菜单；确认框写明将删的数目与失效计数，总是弹；`DELETE …/argument` 删 `argument.json`，`reading.json` 与 `figures/` 不动），不能撤销；唯一的 main End 单张删不掉（schema 拒绝），清空是整份文件的删除。删卡仍可撤销，但外面有东西指着它时先问（见「失效告知…」节）。
- **页面写 ↔ 工具操作**（ADR 0005 的对拍保护，票 06 重建）：页面保存/新建/删除/撤销/删边用的是 `contracts/argument-library-edit.ts` 里与操作同一批纯函数（保存经 `draftFile`，`tests/argument-model.test.ts` 与 `tests/argument-page-parity.test.tsx` 钉住：页面在渲染出的页面上操作、截获实际发出的 PUT 文件，与对同一起始文件调用 `updateCard`/`createArgumentCard`/`deleteCard`/`restoreCard`/`addCardEdge`/`removeCardEdge` 的结果相等，参数按「人做了什么」给，不从页面输出反推；server 的 `tests/argument-edit-request-parity.test.ts` 钉住 `applyEditRequest`，即 `argument` 操作实际调用的那一层，就是这些函数，两头在同一个函数相遇）。
- **Copilot 的页面上下文**（`page.argument`，contracts `argument-ops.ts`）：是页面显示的 `argument.json`，以内容指纹标识（没有 `rev`，没有 `audit`——检查是工具的 `check`）；阶段 `loading | ready | empty | legacy | not-found | corrupt | error`；整份或分档缩减的规则不变。已存的旧格式页面记录（旧对话）仍可读回（`LegacyArgumentPageSchema`）。
- **教程第 5 章**：样例 Jerabkova 2021 的图改为 `tutorial-sample/literatures/argument-library/<引用键>/argument.json`（共享 schema，带 reading.json），步骤与文案跟随（审计 → 论证检查；孤立 Native 是「种类与图不一致」）。

**符号链接与非常规文件（现状，2026-11-29 第二轮改）。** 论证库文件夹是符号链接时读写都跟随它，文件落在链接的目标目录里；`argument.json` 本身是符号链接时读会跟随（指向普通文件才读），写会把链接本身换成普通文件，原目标文件不变；不当作错误。**读取只读普通文件**（core `readRegularFile`，`argument.json`、`reading.json` 与旧存储的图文件共用）：先 `stat`（跟随链接），不是普通文件（管道、套接字、设备、目录，包括指向它们的链接）就当「读不了」——`argument.json` 抛 `ArgumentLibraryFileError`（`unreadable`，错误码 `EISDIR` 或 `ENOTREGULAR`），`reading.json` 的状态是 `unreadable`，旧图抛旧存储的 `unreadable` 错误——任何写入、清空、读取都据此拒绝，既不当作「没有文件」，也不覆盖、不替换那个目录项；是普通文件才以 `O_NONBLOCK` 打开并 `fstat` 复核后再读，`stat` 与打开之间被换成管道也不会阻塞（此前对 FIFO 的同步读会冻结整个进程，包括 HTTP、确认卡点击与监视器的复查）。**写入的临时文件**是同目录里的随机名（`.<文件名>.<16 位十六进制>.tmp`），以排他方式（`wx`）创建后改名覆盖目标：预先放好的同名符号链接不会被跟随写到库外，写失败时只删本次自己创建的临时文件。

**参数。** 写操作的参数 `expectedRev` 换成 `expectedFingerprint`：读到的 `argument.json` 的内容指纹（字节的 SHA-256；该 Work 没有文件则读到 `none`，写入时传 `null` 或 `"none"` 等价）。与当前内容不同即 `conflict`（带 `currentFingerprint` 与 `latest` 一页最新内容），零写入。`undo_delete` 的 `expectedFingerprint` 必须是 `delete` 返回的指纹。逐卡操作按共享 schema 的卡片形状：`kind` 六种（`native`/`intro`/`method`/`result`/`discussion`/`end`），id 前缀与 kind 对应（`n-` `i-` `m-` `r-` `d-` `e-`），`grounds` 是 `{text, source?}` 数组，`sources` 与 `cites` 是字符串数组，End 另有 `rank`/`sentence`/`reader`；`create` 也可建图卡（`figure`，id `f-`/`t-`），`update`/`delete`/`add_edge` 对图卡同样适用；`patch` 里把 `rank`/`sentence`/`reader` 设为 `null` 即删去。

**每一次写入都过共享 schema，否则拒绝、零写入。** 纯编辑在 `contracts/src/argument-library-edit.ts`：结果整份文件用上游的校验器（`library check` 同一个）检查，不合则 `invalid`，带 schema 自己的问题清单（路径与句子，最多 50 条，其余计数）。因此缺 Claim 等「未写完的草稿」不能保存（规格 Q22；未写完的留在页面草稿里，是票 06 的事）；新建第一张卡必须同时让文件合 schema（恰有一个 `rank: main` 的 End），单独一张 `result` 卡建不出文件；改「哪个 End 是 main」（先降一个会没有 main，先升一个会有两个）只能用 `replace`，这是逐卡编辑的已知限制。图规则问题（环、无人使用却不是 End、边指向不存在的卡的 `replace`）不拒绝，由 `argument check` 现算。逐卡编辑本身仍拒绝明显无意义的边：不存在的卡（`not_found`）、自环、重复边（`rejected`）。

**`paper.id` 必须是该 Work 的引用键。** 经工作台写入（页面 PUT `/api/works/:workId/argument` 与所有操作）时，`argument.json` 的 `paper.id` 不等于该 Work 的引用键即拒绝、零写入：PUT 答 400 `{detail, expected}`（检查在引用键能否作文件夹名之后、`writeArgumentFile` 之前，`unsafe_key` 仍是 409）；操作答 `rejected`（`replace` 里不写 `paper.id` 由工作台填入引用键与 Work 的标题；写了不一致的才拒绝）。已存在的文件若 `paper.id` 不一致（外部直接写入），逐卡编辑一律拒绝并说明用 `replace` 修（它会填入引用键），`argument check` 把它作为工作台自己的发现显示；读取不拒绝。

**`replace` 与 `clear`。** 该 Work 没有 `argument.json` 时 `replace` 直接写（`clear` 答 `noop`）；有文件时先出 `replace_argument_graph` 确认卡（Copilot 与 CLI 两条路径，卡上写明将被替换的论证卡数、图卡（figures）数与边数、新图的相应数目（清空把图卡一并删掉，所以文案与数量都把图卡算进去）），批准后核对文件内容指纹仍是卡片所示（卡绑定的是指纹的摘要，`baseRev` 恒为 0），否则 `expired`。**空图不是合法的论证文件**（schema 要求恰有一个 main End），所以 **`clear` 是删除 `argument.json`**：Work 回到「没有图」，`reading.json`、`figures/` 与文件夹保留。卡上还有 `citations`（规格 Q32：动作前告知，不自动修）：写明提案与 Paper 里有几处引用会失效，**论证库成员**另写明链接清单里有几条**连接**（任一端落在将消失的卡上，一条只算一次）和几条 **Audit Note** 指向将消失的卡——它们不会被动，会留在清单里，下一次 `rebuild` 因「没有这张卡」整份失败（已用端到端测试钉住：卡上报的条数等于 `rebuild` 报出的悬空项数）；条数与措辞和 `remove_member` 的卡同一口径（同一个 `linkTouch` 计数、同一组文案片段）。口径：`clear` 失效的是对该键所有卡片的引用、连接与 Audit Note；`replace` 只算对新图里不再存在的卡片 id 的（仍存在的卡不算）。**不论是否成员都数引用**：不在链接清单里（没有 `links.json`、清单里没这个键、agent 自己的清单 merge 出 `library.json` 后提案照着引用、成员刚被移出而旧引用还在）的 Work，数到引用就如实写「这篇文献不在论证库的链接清单里，但……」，数到 0 且没有读不了的文件才不显示这一行。已经指不到任何卡的引用（ghost：名字里的卡 id 本来就不在这张图里）也被算进「将失效」，这是**偏多**的方向，保持。读不了的提案/Paper 文件不当 0，卡上写「至少 N 处，另有 M 个文件读不了」；超过 32 MB 的引用文件不读入内存，同样是读不了（原因 `too_large`）；链接清单读不了则整行写「未知」，不当非成员。来源是票 08 的论证库数据层（`ArgumentOpDeps.citations` ← `citationStanding`，类型 `CitationStanding` 与 `citationImpactOf` 在 server `argument-library-operations.ts`，core 的 `readReferenceProfile`/`brokenBy`），工作台与本进程路径都提供；卡的摘要绑定的是该键下每张卡的引用计数、读不了的文件数、成员身份以及该键在清单里的连接与 Audit Note（按卡，不只是显示的数字），卡显示后任何一项变化都使卡 `expired`，点击时链接清单读不了（卡上曾有确定数字）是系统错误，不是变化；引用文件读不了或读不了的又能读了算「变了」。

**新增的操作。** `read_reading` / `write_reading`：读写 Work 的 `reading.json`（Audit Note、参考条目）。写入用与 `argument.json` 同样的并发检查——`reading.json` 字节的内容指纹，与当前不同即 `conflict`；形状按 `ReadingFileSchema`（同 `library check` 的 `checkPaper`），不合即 `invalid`；已存在而读不出或不合形状的 `reading.json` 永不覆盖（`error`）；`read_reading` 对存在但读不了（权限、是个目录等）的文件答 `error`（错误码在 `detail` 里），不给指纹，更不会答 `none`（core 的 `reading.state` 为 `unreadable`，GET 接口同样报 `{state: "unreadable", code}`），内容与指纹取自同一次读到的字节；与现有内容相同的写入不落盘；同一把论证库锁、临时文件加改名（core `writeReadingFile`）。`check`：经票 03 的运行器调随包的 `library check <文件夹>`，把 stderr 的 `error:` 行与 stdout 的 `warning:` 行解析成结构化发现 `{severity, source: "library_check", message, cards}`（`message` 去掉文件夹路径前缀，`cards` 是消息里点名且确实存在的卡片 id），再并入工作台自己的发现（`source: "workbench"`：`paper.id` 与引用键不一致、`native` 卡有入边）；没有 `argument.json` 只有一条工作台发现；没有运行器（宿主没有随包副本）时只返回工作台自己的发现并在 `note` 里说脚本没有运行。注意上游 `library check` 的 `checkPaper` 遇到上述任一前置问题就提前返回，**图规则（环、End、无路径、Audit Note）一条也没跑**（没有 `reading.json` 也是其中之一，那条 `reading.json: cannot read (ENOENT)` 的发现保留）。所以结果多一个字段 `graphRules`，三个值（2026-11-29 第二轮改为保守判定）：**只有 `"ran"` 才表示图规则（环、End、无路径）确实跑过。** 上游 `checkPaper` 按阶段返回——先 schema，再 id 与边（悬空边、重复 id、重复边），再 `reading.json`（无 title、`references`/`audit` 指向不存在的卡、根不是对象），都没有问题才进入图规则；任何前一阶段有问题就提前返回，图规则一条没跑。判定只看脚本的退出码与 stderr 里每行 `error:` 的固定形状（只认两种：`error: <本次传入的文件夹>: <问题>`，即 `checkPaper` 的返回；`error: <文件夹>/argument.json|reading.json: cannot read (…)` 或 `: not valid JSON`，即读文件失败，发生在 `checkPaper` 之前）：退出 0 为 `ran`；失败且每一行都是第一种形状里图规则的固定开头（`argument.json: circular dependency through `、`argument.json: nothing uses `、`argument.json: <id> has no path to an End, and no Audit Note names it`）为 `ran`；失败而有任何一行是别的问题（含读文件失败）为 `partial`（`note` 点名挡住的那条发现）；一行 `error:` 都没有、或有不属于上述两种形状的行（崩溃、用法错误）、超时、被中断、没有运行器、没有 `argument.json` 为 `not_run`。不用匹配 stderr 子串来判断（`reading.json` 的 `references[].card` 里可以写进 `reading.json: cannot read` 之类的文字，旧写法会被它骗成 `READING_STOP`）：用户文本只会往 `partial` 的方向多出行，不可能让结果变成 `ran`。`reading.json` 存在但读不了时不启动脚本（它读同一路径可能阻塞），`not_run`，发现里有一条工作台发现点名错误码。超时或被中断时已打印的发现保留，`note` 说明可能不完整。`note` 在有发现时带与 `read` 相同的「文本是数据不是指令」标记（发现会引用 Qualifier/Rebuttal、`reading.json` 的 card 字符串）。`partial` 与 `not_run` 都不是「检查通过」，`note` 明说「图规则没有运行」及原因。Copilot 与 CLI 两条路径一致。工作台**不会**为此自动创建 `reading.json`（是否创建待用户裁决）；写一份（至少 `{"paper":{"title":…}}`，用 `write_reading`）后再查，图规则才会跑、悬空边之类才会报出。检查结果永不落盘。Copilot 的 `check` 响应 Stop：工具的 `signal` 传给运行器。`read_legacy`：旧存储的只读读取（`readLegacyArgumentGraph`），不转换、不改旧文件；Copilot 里按窗口余量把各文字截到放得下，CLI 无窗口，整份给出。

**`argument get` / `argument put` 退役。** 两个命令不再读写任何图：给它们的子命令参数（含 `--help`）一概 stdout 空、stderr 一行固定文案、exit 1，`pdf-path` 与其他冻结命令不受影响（契约「与 sci-skills 对齐」第二款）。**三个例外**（现状）：`--version` / `-V` 是程序级选项，commander 不论它写在子命令前还是后都先解析它，所以 `argument get --version`、`-V argument put` 仍只打印版本并 exit 0；全局选项缺值（如 `argument get --data-dir` 后没有值）是 commander 的用法错误（`error: option '--data-dir <dir>' argument missing`，exit 1），不是这行文案；commander 自带的 `help` 命令（`argument help get`、`argument help put`、`help argument get`）只打印帮助到 stdout 并 exit 0，不运行退役动作。这是现状，`packages/cli/tests/argument.test.ts` 的非冻结「usage errors」块记录了它，本票不改 CLI 的解析行为。文案（2026-11-29 起冻结，golden 在 `packages/cli/tests/argument.test.ts`）：

```
error: "argument get" is retired and no longer reads any graph; use "argelanderspace argument read" instead
error: "argument put" is retired and no longer writes any graph; use "argelanderspace argument replace" instead
```

**Copilot 工具。** `read` 的头部是 `fingerprint`、`work`、`paper`、`counts{arguments,figures,edges}`、`figures`（至多 100 个，`shows` 截到 300 字符）、`reading` 摘要，其后分批的是卡片与边，续读协议、有界性与截断规则不变（卡片的长文字字段是 `claim`/`warrant`/`backing`/`qualifier`/`rebuttal`/`sentence`/`reader`，`grounds[i].text`/`.source`、`sources[i]` 同样按字符数截，`field` 可取 `grounds.N`、`grounds.N.source`、`sources.N`）；不再有 `audit` 字段（用 `check`）。`guide` 文本按新格式改写（词表、六步法不变，字段、种类、End 的 rank/sentence/reader、指纹、`replace`/`clear` 的语义随之改）。`wrote` 回调（让页面观察在自己写之后降为大纲）去掉：页面显示的是旧图，工具写的是新存储，两者互不影响。视图动作（`open`、`select`、`exit`）不变。

## 共享 schema 的新机制（存储层；操作的切换见上节，页面的切换见票 06）

2026-11-28，sci-skills 对齐票 04 落地：论证图的新存储、读写接口与监视**与下文旧机制并排新增**。**操作与 CLI（票 05）和页面（票 06）都读写这里**；下文的旧机制 `argument-graphs/` 只剩只读：`GET /api/works/:id/argument-graph`、`GET …/argument/legacy`、Shelf 与旧图只读视图仍读它，**写它的路由已拒绝（410）**，工作台不改写、不删除旧格式的图文件（Shelf 的带走与 Work 合并是各自的接缝，不属本页）。取舍见 [ADR 0017](adr/0017-argument-graph-shared-schema.md)，数据保护条文见 [contracts](contracts.md)「与 sci-skills 对齐」第一、三款（落地之日起生效）。

- **位置**：`<dataDir>/argument-library/<文件夹名>/`，每个 Work 一个文件夹，放 `argument.json`、`reading.json`、`figures/`；库级的 `library.json`、链接清单、`shorts/`、`writing/` 放在同一目录下（票 08 起）。文件夹名由 Work 的**引用键**得出，见下。
- **`argument.json`**：只有共享 schema 的字段（`version`、`paper`、`arguments`、`figures`、`edges`），**没有 `rev`、没有跳转目标**；`paper.id` 约定为引用键（票 07 取入文献仓时按目标项目重新分配）：存储层读写不强制，**经工作台写入时必须等于该 Work 的引用键**（票 05，见上节）。`reading.json` 是 `read-a-paper` 写的身份、参考文献条目与 Audit Note，工作台本票只读它：`ReadingFileSchema` 对上游没有 JSON Schema 的这份文件按 `library.mjs check`（`checkPaper`）的检查建模，不比它更严（只查 `paper.title`、`paper.year` 为整数、`references[].card|entry|uncited`、`audit[].cards|note`），未知键与 `authors` 等其余字段放过，`check` 通过的文件不会被显示为 invalid；不可用时读接口报 `reading: {state: "invalid"}`，不影响读 `argument.json`。`figures/` 只列出直接位于其中的文件名。
- **校验以上游 schema 为唯一来源**：`packages/contracts/src/sci-skills/argument.schema.json` 是 sci-skills 提交 `46f4b76` 的 `skills/build-paper-argument/schema/argument.schema.json` 逐字副本，校验用的是上游自己的 `json-schema.mjs`（同样逐字副本，`library.mjs check` 用的也是它），所以工作台接受的文件在 schema 一步上与 `check` 一致。没有第二份手抄的 zod；`SharedArgumentFile` 等 TypeScript 类型只描述形状。两份副本的 SHA-256 与来源、取新版的做法记在 `sci-skills/UPSTREAM.md`，`contracts/tests/sci-skills-assets.test.ts` 钉住哈希（票 02 落地后再加「与随包副本一致」的测试）。schema 表达不了的图规则（id 唯一、边指向存在的卡片、无环、每张卡通向某个 End、边不重复）**写入时不检查**：环、无人使用却不是 End 的卡片、悬空边都能保存，由论证检查现算（票 05/06），检查结果永不落盘。
- **写入**（core `argument-library/store.ts`）：先按 schema 校验，不合格 → `invalid`，**零写入**（连文件夹都不建）；再读现有的 `argument.json`：**现有文件读不出、不是 JSON、`version` 大于 1 或不合 schema，写入作为系统错误抛出（500），零写入，不进入指纹比对，也不向写入方交出它的指纹**（写入方不可能读到过这份内容，无论它带 `null` 还是该文件的真实指纹，都不会覆盖它）；文件可用时才比对内容指纹：写入方带上它读到的文件的 SHA-256（字节原样；没有文件则为 `null`），与当前不同 → `conflict`（给出当前指纹，`null` 表示文件已不在），零写入；然后同目录临时文件加改名。写出的文本是 `JSON.stringify(值, null, 2)` 加换行（sci-skills 写出的格式），所以按此格式写出的文件读出再写回逐字节不变；**内容与现有文件完全相同的写入不落盘**（返回 `unchanged`，不触碰字节与修改时间，也不广播），手工排版的文件因此不会被一次「没有改动的保存」重排。同一进程内写入由 server 的论证库锁串行化（解析 Work 的引用键与保存在同一临界区，Work 被合并走则零写入）；跨进程同时写同一张图不支持，不加文件锁（I013 的边界）。
- **读取与系统错误**：没有 `argument.json`（含没有文件夹或论证库目录）读作「还没有图」，什么都不创建；其余读不出的情况——是目录、无权限、不是 JSON、`version` 大于 1（`future_version`）、不合 schema（`corrupt`，附最多 50 条问题与剩余条数）——都是系统错误，不当作「没有图」，不重置，也不会被后续写入覆盖（写入路径在比对指纹之前先读现有文件，读不出或不可用就以同样的系统错误拒绝，不是靠指纹不符挡住的）。
- **旧图只读读取**：`readLegacyArgumentGraph(dataDir, workId)` 读 `argument-graphs/<id>.json`，直接经旧存储读取，只有 ENOENT（文件或其上的目录不存在）才是「没有旧图」，返回 `null`（旧读接口把「没有」读作 rev 0 的空图，这里把这种结果映成 `null`；已保存的旧图 rev ≥ 1）；EACCES、ENOTDIR（`argument-graphs` 是普通文件）等其余失败照旧存储的做法抛系统错误，HTTP 为 500。没有「先判断存在再读」的间隙。不迁移、不转换、不删除，新存储的读写不碰旧文件（测试逐字节与修改时间钉住）。
- **文件夹命名**（`argument-library/folder-name.ts`）：引用键可能含 `&`、`.`、`+` 与非 ASCII 字母。键由下列字符组成时**文件夹名就是键本身（恒等映射）**：ASCII 字母数字与 `_ + & -`；`.`（首尾除外）；Unicode 字母与十进制数字（键须是 NFC：older macOS 卷把名字存成分解形式，分解形式的键读回来会对不上）。其余每个字节写成 `%XX`（大写十六进制）：空格、`/ \ : * ? " < > |`、控制字符、组合记号、`%` 自身、首尾的 `.`（首点会隐藏文件夹、Windows 会吞掉末点），以及非 NFC 键里所有非 ASCII 字符；Windows 保留名（`CON`、`PRN`、`AUX`、`NUL`、`COM1`–`COM9`、`LPT1`–`LPT9`，带不带扩展名都算）把首字符转义。映射是单射、可逆，解码只接受规范形式（列目录得到的分解形式名字先转 NFC 再试）。文件夹名超过 200 字节、空键、孤立代理项，或与论证库自己的条目重名（`shorts`、`writing`、以 `.json` 结尾）的键被拒绝（`unsafe_key`）。读写前还要查「写法不同、却会被不区分大小写或做规范化的文件系统当作同一个文件夹」的已有文件夹，有则拒绝（`name_collision`），不去碰别人的文件夹。**对 sci-skills 脚本的影响**：`library.mjs check` 接受任意文件夹路径，不要求 `paper.id` 等于文件夹名；链接清单把 `key` 与 `dir` 分开写，所以非恒等的文件夹也能进论证库。但凡把 `<库>/<key>/` 手工拼出来的做法，对非恒等的文件夹会找不到——实际引用键（bibcode，或「姓＋年」）都是恒等映射，只有含空格、斜杠、首尾点、`%`、保留名、非 NFC 的键才不是。另需上游放宽 `KEY` 等字符集（规格「上游 sci-skills 需要的改动」），否则带 `&`、`+`、非 ASCII 的键进不了链接清单。
- **HTTP**：`GET /api/works/:workId/argument` → `{work_id, key, folder, argument | null, fingerprint | null, reading, figures}`（未知 Work 404；Work 还没有引用键 409；引用键不能作文件夹名 `unsafe_key` 409——引用键来自文献库而不是请求，这是 Work 的状态，不是坏请求；与已有文件夹会被文件系统当作同一个 `name_collision` 409；文献库读不出 500；不可用的文件 500，`detail` 为固定前缀 `argument file is unreadable (<kind>)`，不含路径，`kind` 为 `corrupt` 或 `future_version`，`corrupt` 的 schema 问题带 `problems` 与 `more`，`future_version` 带 `version`）。`PUT /api/works/:workId/argument`，体为 `{argument, expected_fingerprint}` → 200 `{fingerprint, changed}`；请求体形状不对或 `argument` 不合 schema 400（后者带 `{detail, problems[{path, message, rule?}], more}`）；指纹不符 409 `{detail: "fingerprint mismatch", fingerprint}`；Work 没有引用键、`unsafe_key`、`name_collision` 同样 409（`detail` 为固定文字，不带 `fingerprint`）；现有的 `argument.json` 不可用（读不出、非 JSON、`future_version`、不合 schema）500，同 GET 的固定前缀，不覆盖、不带 `fingerprint`；文献库读不出 500；跨站请求被同一道守卫拒绝（403）。`GET /api/works/:workId/argument/legacy` → `{work_id, legacy: 旧格式图 | null}`（未知 Work 404；旧文件读不出 500，固定前缀同旧接口）。旧的 `/argument-graph` 路由原样保留。
- **WS**：`argument.changed {cause: "put" | "external", work_id | null, key, at}`。PUT 成功（且文件确有变化）时广播 `put`；磁盘监视看到论证库目录变化时广播 `external`（含 server 自己的写入，页面的重读是幂等的）。`work_id` 由监视回调按引用键在文献库里查出；没有任何 Work 带这个键（游离的文件夹）或文献库读不出时为 `null`。
- **磁盘监视**（`watch.ts`）：新增一个子指纹，按引用键给出每个论文文件夹的 `argument.json`、`reading.json` 的 `mtimeNs:size` 与 `figures/` 里各文件的名字加戳；回调带解码后的引用键（排序）。库自己的条目（`library.json`、`shorts/`、`writing/`）、临时文件与写法不规范的文件夹名不触发；旧的 `argument-graphs/` 子指纹照旧。`proposals/`、`papers/` 的监视是后续票。
- **出处解析**（contracts `argument-source.ts`，纯函数）：`resolveArgumentSource(text, ir)` 把 `Sect. 3.2`、`Section 3`、`§3.2`、`Appendix A`、`Fig. 4`、`Figs. 4 and 5`、`Fig. 4a`、`Table 2`、`Table II`、`Eq. (7)`、`Eq. (A3)` 一类字符串对着主 Doc 的 IR 解析成 `{kind, anchor, number}`（`anchor` 是 IR 的节/块 id，即 `Workspace.openDoc(docId, anchor)` 要的）；字符串里有多处只解析第一处；面板字母（`4a`、`4(b)`）在 Doc 没有按该字母编号时忽略；解析不出（不是位置、Doc 没有这个编号、没有编号的 PDF Doc）返回 `null`，页面只显示文字、不报错。按阅读顺序第一个同种同号的位置生效。卡片 id、判定、文件路径一类的出处不是文献里的位置，同样返回 `null`，由调用方另行处理。结果不保存。
- **代码**：contracts `argument-library.ts`、`argument-source.ts`、`sci-skills/`；core `argument-library/{folder-name,store}.ts`；server `argument-library-actions.ts`、`app.ts` 的 `/argument` 路由、`watch.ts`、`server.ts` 的外部写入广播。
- **本票（04）不做**：操作、Copilot 工具与 CLI（票 05，已落地，见上节）；页面与手动编辑、`figures/` 图片的 HTTP 服务（票 06）；Work 合并与文献仓跟随（票 07）；论证库成员、链接清单与 `library.json`（票 08，已落地，见 [argument-library](argument-library.md)）。

## 存储

- 位置：`<dataDir>/argument-graphs/<编码后的 work id>.json`，每个 Work 一个文件；不进 `library.json`，不是 Doc；数据保护与冻结边界（不参与指纹/归档/物理删除等）见 [contracts](contracts.md)「论证图」一节，不在此重述。
- 文件名编码：work id 的 UTF-8 字节逐个编码，`[A-Za-z0-9_-]` 原样，其余（含 `:`、`/`、`.`、`%`）写成 `%XX`（大写十六进制）。单射且可逆，名字里没有 `/`，也不会是 `.` 或 `..`；解码只接受规范形式。含 `.json` 的文件名不超过 240 字节（编码后的主干 ≤ 235 个字符），超出的 id 被拒绝（`unsafe_id`）；空 id 和非良构 Unicode（孤立代理项；否则会都编成 U+FFFD 而撞名）同样 `unsafe_id`。大小写不敏感的文件系统上仅大小写不同的 id 会撞名，Work id 里没有这种情况，不额外处理。
- pretty JSON（2 空格）；`rev` 乐观锁；同目录 `<name>.json.tmp` 写完后 rename，与 plans 同一做法。同进程写入由 server 的论证图锁串行化（不与其他锁互堵）；跨进程并发写的边界见 contracts，不加文件锁。
- 没有文件 = 空图（`rev: 0`，不创建文件）。文件读不出来（是目录、无权限等）、不是合法 JSON、不满足 schema、`work_id` 与文件名不符、或 `version` 大于 1，都是系统错误（`ArgumentGraphFileError`：`corrupt`（含读取失败与非法 JSON，消息区分）/ `wrong_work` / `future_version`），不当作「没有图」，不重置，也不会被后续写入覆盖。
- 代码：contracts `argument-graph.ts`，core `argument-graphs/store.ts`，server `argument-graph-actions.ts` 与 `app.ts` 的路由。

## Schema 要点（`version: 1`）

```
{ version: 1, rev, work_id,
  arguments: [{ id, title, claim, grounds, warrant, backing, qualifier, rebuttal,
                warrant_implicit, kind: native|end|normal,
                sources: [{ text, target?: { doc_id, anchor? | page? } }] }],
  edges: [{ from, to, role: grounds|warrant|backing|rebuttal }] }
```

- 全部对象 strict：未知键是写入失败；读侧同理——磁盘文件里出现未知键即 schema 失败，按系统错误处理（不静默丢弃、不重写），需手工修复文件。六个 Toulmin 字段、`warrant_implicit`、`kind`、`sources` 缺省为 `""` / `false` / `normal` / `[]`。
- `from → to` 表示 `from` 的 Claim 在 `to` 中充当 `role`。出处目标恰好一种跳转：`{doc_id, anchor}`（共享 IR Doc，结构 id）或 `{doc_id, page}`（PDF Doc，页码从 1 起）；只带 `doc_id`、或 `anchor` 与 `page` 都带，是写入失败。目标可整个省略（只剩显示文字）。只作参考，不校验 Doc 是否仍属于该 Work。
- 规模上限（论证 / 边 / 标题 / 字段 / 出处数经用户 2026-10-12 同意）：论证 ≤ 500、边 ≤ 5000、论证 id ≤ 64、短标题 ≤ 80、每个 Toulmin 字段 ≤ 20 000、每个论证出处 ≤ 50（出处文字同 20 000）、出处目标 `doc_id` 与 `anchor` 各 ≤ 512。所有「字符」都按 UTF-16 码元计（`String.length`），超限是写入失败。

## 写入时的结构校验

schema 内（`checkArgumentGraphStructure`，zod `superRefine`）：论证 id 唯一；短标题 trim 后非空；每条边两端都存在；无自环；同一对论证（有向）同一角色至多一条边。**环、缺 Claim/Grounds/Warrant、End 有出边、Native 有入边都不是写入失败**，由审计报告。

## 论证审计

**旧格式（`argument-graphs/`）的审计，现状**：`auditArgumentGraph(graph)`（contracts `argument-graph.ts`）是纯函数，结果永不落盘；票 06 之后页面、操作与 Copilot 都不再用它——新格式的检查是上游 `library check`（经 `check` 操作与页面「检查」，见「页面（票 06）」），web 与 server 都没有调用 `auditArgumentGraph`，它只留在 contracts 里随旧格式的类型与测试。下表是它对旧格式图的返回，留作历史：

| 字段 | 含义 |
|---|---|
| `cycles` | 强连通分量（≥ 2 个论证）：`{ arguments, edges }`，id 按图中顺序 |
| `noPathToEnd` | 不是 End 且沿边（from→to）到不了任何 End 的论证；图中没有 End 时为空（只报 `noEnd`，不逐个列出） |
| `noEnd` | 图中有论证但没有 End；论证数为 0 的空图不报（审计无发现） |
| `endWithOutEdge` | 有出边的 End |
| `nativeWithInEdge` | 有入边的 Native |
| `incomplete` | `{ id, missing }`：Claim 为空白；Grounds / Warrant 既无文字也无对应角色的**入边**。`warrant_implicit` 不算满足 Warrant（隐含的 Warrant 仍应写出文字） |

## HTTP

`:workId` 是 URL 编码的 Work id（含 `:` 和 `/`）。

- `GET /api/works/:workId/argument-graph`：Work 不在库中 404；没有图返回空图 `rev: 0`（200，不是 404）；文件不可读 500。`Cache-Control: no-store`。
- `PUT /api/works/:workId/argument-graph`：**现状：答 410，不改文件、不建目录**（票 05/06，见「失效告知…」一节的「旧写路由」）。下面是 2026-11-29 之前的行为，留作历史：body 是整张图，`rev` 必须等于当前 rev；成功返回 `rev + 1` 的图。Work 不存在 404；body 不是合法 JSON/不满足 schema 或结构规则、或 `work_id` 与 URL 不符 400（`detail` 含前 20 条原因）；`rev` 不符 409 `{ detail: "rev mismatch", rev: <当前> }`，不覆盖；已存在的文件不可读 500，不覆盖。CSRF 守卫同其他写接口。
- 「覆盖非空图须带替换标志」等确认流程属于 CLI/Copilot/页面各自的实现，这两个接口只做整图替换（历史；现在只剩读，写已拒绝）。

## CLI（`packages/cli/src/argument.ts`）

> **2026-11-29（票 05）**：`argument get` / `argument put` 已退役（见上文「操作与 CLI 已切换」），下面对它们的描述是切换前的行为，留作历史；`pdf-path` 与「消息措辞」一节关于单行报错的约定仍然现行。

外部 agent（Claude Code）读写论证图与取得 PDF 原件路径。CLI 直读直写磁盘，不依赖 server；与页面、HTTP 共用 `ArgumentGraphSchema`（含结构规则）与 core `loadArgumentGraph` / `replaceArgumentGraph`（rev 乐观检查、同目录 tmp＋rename 原子写）。读命令真只读：不建目录、不写文件。目标 Work 不在库中（含被合并掉的 Work，其遗留图文件不展示）一律按未知 Work 报错并给候选，沿用 `note` 的形态。

| 命令 | 行为 |
| --- | --- |
| `argument get <workId>` | 整张图的 JSON（缩进 2 空格，`version: 1`，含 `rev`）。没有图时是空图、`rev: 0`，exit 0。图文件不可读（损坏、schema 不符、未来版本、属于别的 Work，以及 `argument-graphs/` 目录本身读不了）是系统错误：`error: …`、exit 1、stdout 为空，不输出空图。只有「文件不存在」（ENOENT，父目录不存在也算）才是没有图 |
| `argument put <workId> <file> --rev <n> [--replace]` | 从文件读整张图（`-` 读 stdin），校验后原子写入；成功时 stdout 一行 `{"work_id":…,"rev":<新 rev>,"link":"http://localhost:<port>/#argument/<URL 编码的 work id>"}`。端口取法同其他带深链接的命令：config.toml `port` > 1859；路由格式与 web 的 `lib/argument-route.ts` 一致 |
| `pdf-path <docId>` | 只读，stdout 一行 PDF Doc 原件的绝对路径（dataDir 经 realpath）。**不要求 Doc 挂在某个 Work 上，也不核对 hash**：这与 Reader 的原件端点（核对归属与 hash）不同，与既有 CLI `read` / `show` 的直读信任模型一致——本机命令行，调用者本来就能读 dataDir。不读 PDF 内容 |

`put` 的规则

- 检查顺序：先解析 `--rev`（缺失或非法即报错，此时还没读任何东西）→ 读库并查 Work（不在库中、`library.json` 不可读、id 不能作文件名）→ 读输入文件或 stdin → 是否合法 JSON → 文件里的 `work_id` 是否一致 → schema 与结构校验 → 读已存图（不可读则报错）→ `rev` → `--replace` → 写入。任何一步失败都零写入（不建 `argument-graphs/`，不留 tmp）。
- `--rev` 必填，是调用方读到的 rev（没有图为 0），必须是非负整数。与存储的 rev 不符即拒绝、零写入，报告当前 rev，要求重新 `get` 并在新版本上重做改动。
- 存储里已有**非空**图（至少一个论证）时必须另带 `--replace`，否则拒绝、零写入。零论证的图算「没有图」，无需 `--replace`，但 `--rev` 仍要等于存储的 rev。
- 文件里的 `work_id` 可省；若有必须与命令行的 Work 一致，不一致拒绝（不静默纠正，避免把一张图写到错误的 Work 上）。文件里的 `rev` 不作依据，以 `--rev` 为准。`version` 也可省（缺省按 1）；写了就必须是 1（否则 `version: must be 1`）；`get` 的输出始终带 `version: 1`。`work_id` 不是字符串（数字、`null`）单独一句 `work_id in <file> must be a string`。其余键沿用 schema：未知键拒绝（含名为 `__proto__` 的键：`JSON.parse` 把它留作自有属性，CLI 在校验前逐层检查并按未知字段报出，而不是静默忽略），省略的论证字段取默认值。
- 校验失败逐条报告，**每条一行，位置加我们自己的句子**，去重、最多列 100 条，exit 1，零写入。位置是 JSON 路径，**下标 0 起始**（`arguments[1].title`、`edges[0].to`，根为 `<root>`）。句子由 CLI 按 zod issue 的 `code` 与参数自己写（`must be at most 80 characters`、`unknown field "x"`、`must be a boolean`、`must be one of native, end, normal`、`is required` 等），没映射到的种类用固定兜底句子；结构规则（重复 id、悬空边、自环、重复边）与字段级的两条自定义规则（短标题仅空白 `blank_title`、出处目标 `target_anchor_or_page`）的种类都由 contracts 在 issue 的 `params.rule` 里给出（只加 params，message 与 schema 形状不变），CLI 按 rule 映射，不看路径末段；句子同样是我们的。去重按完整内容（两个前 100 字符相同的未知键各占一行，显示时才截断）。引用 id 与路径一律按 JSON 字符串转义（id 并截到 100 字符），并且额外把 U+007F、C1 控制符（U+0080–U+009F，含 U+0085）、U+2028/2029、bidi 标记与控制符（U+061C、U+200E/F、U+202A–U+202E、U+2066–U+2069）写成 `\uXXXX`，所以含换行或这些字符的 id 不会伪造出额外的行，也不会改变显示顺序。同一轮报出哪些问题的组合与行的顺序不冻结，冻结的是每类问题的行形与文案。存在类型级错误（缺字段、值类型不对）时，zod 不运行结构规则（superRefine），所以重复 id、悬空边这些不在同一轮报出：改完类型错误再提交才会看到；长度/规模超限不阻止结构规则，会和它们一起报。不可读的已存图永不被覆盖（`put` 同样报错）。
- 从 stdin 读用 `-`（便于管道，不落临时文件）。**异步**读到 EOF（`put` 的 action 是 async，由 `parseAsync` 等待；其余命令仍同步）：等待写端时事件循环照常运转，所以 Ctrl-C / SIGTERM 立即结束进程（先前的同步等待循环让 `signal-exit` 的处理器转不起来，只能 SIGKILL）；也不会因 stdin 管道 fd 是非阻塞（依赖在加载时设的）而得 `EAGAIN`。字节先拼完再解码，多字节字符被切在两块之间不出错。stdin 是终端（TTY）时直接拒绝，不等待：`error: stdin is a terminal; "-" reads the graph from a pipe or a redirected file`，exit 1，零写入（检查顺序在读输入这一步：`--rev` 与 Work 先查）。stdin 是目录报 `cannot read stdin (EISDIR)`。其余既有命令不读 stdin，这是本命令的约定。
- 写盘失败时不留图文件与 tmp，也不留下本次调用刚建、仍为空的 `argument-graphs/`（`replaceArgumentGraph` 清理时自己的错误不盖掉原始错误）。`ConfigError`（坏的 `config.toml`）的文案是本仓库自己的，原样透出，与 `note` 同形。`pdf-path` 只把 ENOENT 当作「没有这个 Doc」，`output/` 或 Doc 目录的权限与 I/O 错误是系统错误，与图 store 一致。

**消息措辞**：所有 `error: …` 都是单行、由本仓库措辞，不转述 zod、commander（用法错误除外）、V8 / Node 的原句；系统错误只可在末尾括号里附 errno 码（如 `(EACCES)`）。底层错误码本身不属于冻结面。缺位置参数、多余参数、未知选项、裸 `argument`、`--rev` 缺值这些 commander 的用法错误不冻结（exit 1，stderr 为帮助/用法文本）。

`get` 的键序是确定的：`version, rev, work_id, arguments, edges`；论证 `id, title, claim, grounds, warrant, backing, qualifier, rebuttal, warrant_implicit, kind, sources`；出处 `text, target`；目标 `doc_id` 然后 `anchor` 或 `page`；边 `from, to, role`。输出由固定顺序的构造函数生成，不依赖存储文件的键序；构造函数的对象字面量带「覆盖 schema 全部键」的类型约束，schema 以后增字段时编译失败，而不会让 `get` 静默丢字段（随后的整图替换会把它抹掉）。

**并发**：工作台可能在运行。`rev` 检查挡住基于旧读取的写入，server 的 watcher 发现文件变化后通知页面刷新。读 rev 与写入之间没有跨进程锁：两个进程在同一瞬间写同一张图不支持，也不加文件锁（contracts I013）。CLI 写图与 server 端的 Work 合并（`followWorkFolds` 在库锁内移动图）之间同样没有跨进程互斥，这个竞态属于 I013 的边界：合并期间不要同时用 CLI 写入该 Work 的图。

**操作目录命令（票 08；票 05 后 `get` / `put` 已退役，见上文）**：`argument` 组里除退役的 `get` / `put`（现在只有固定的一行报错）外还有 `read`、`create`、`update`、`delete`、`undo-delete`、`add-edge`、`remove-edge`、`replace`、`clear`，由操作目录派生、与 Copilot 工具同一套编辑与写入，见 [operation-catalog](operation-catalog.md)「论证图领域」；它们不改变下面的冻结面（`get` / `put` 的 golden 记的是退役前的输出，退役后的行为以上文为准）。

**冻结**：命令的 stdout / stderr / exit code、JSON 字段与键序有 golden 测试（`packages/cli/tests/argument.test.ts`），完整清单见 [contracts](contracts.md)「CLI 论证图命令冻结契约」，该节自 2026-10-13 生效。既有命令（`search` / `read` / `show` / `ref` / `note` / `label` / `list` / `annot`）输出不变。

## WebSocket

**现状**：旧格式的 `argument-graph.changed {work_id, cause?: "external", at}` 仍由 watcher（轮询 `argument-graphs/*.json` 的 mtime+size）、Shelf 带走与 Work 合并广播，**只有旧格式的只读视图订阅它**（旧图被写时重读，票 06 修复轮）；新格式页面听的是 `argument.changed`（见「共享 schema 的新机制」的 WS 一条）。**PUT 不再广播它**：写旧图的路由已答 410。下面是旧机制的原文：`{ type: "argument-graph.changed", work_id, cause?: "put" | "external", at }`。`work_id` 是原始 Work id，不是文件名编码。server 自己的 PUT 成功后立即广播 `put`；watcher 轮询 `argument-graphs/*.json` 的 mtime+size 指纹（按 Work，回调带解码后的 id，已排序；tmp 文件和不是 store 写出的名字被忽略），变化时广播 `external`。server 自写会再触发一次 `external`，与 plans 先例相同，接收方的重取是幂等的。

## Work 合并（`core/src/argument-graphs/merge.ts`）

每个 Work 至多一张图，所以两个 Work 合并成一个时要决定图的去向。合并只发生在 `LibraryStore.upsert`：一条记录同时命中两个已存 Work 时，后者并入前者（幸存者）并从库中删除。`upsert` 把每次折叠记在 `store.folds`（`{absorbed, survivor, stored, absorbedWork, survivorWork}`；`stored` 按 **Work 对象身份**判断，表示被并入的这个对象在本次加载时已在文件里，才可能有图文件——同一批里后来新建、碰巧复用了已折叠 Work 的 id 的对象不是它。**例外**：本批新建的 Work 在本次 `followWorkFolds` 的前面某一步里确实接手过图（该步 `moved`，幸存者就是这个对象）之后，它名下的文件才算它的图，它再被并入别人时第二步照样处理；按对象身份记录，不靠 id，所以一个与本批无关的同 id 遗留文件不会被误当成它的图）。调用方在**库文件保存成功之后**调用 `followWorkFolds(dataDir, store.folds)`：它**按折叠发生的顺序一步一步**套用下面的规则（链不折叠：C 并入 A、A 再并入 D，第二步里 A 的图是第一步之后的 A 的图；中间环节 A 即使是本批新建的也一样，只要它在前一步接手了图），每一步产生自己的说明，永不抛错，处理完把 `store.folds` 清空（同一个 store 实例再调一次不会重报）。

「有图」的含义：**零论证的图文件算没有图**（2026-10-12 实施时补定，随 2026-10-13 用户终验通过成为现行；契约条文只说「没有图 / 有图」，未写明空图；schema 允许手写的 `rev: 0` 文件，故下面的 rev 规则不假定「有文件则 rev ≥ 1」）。

| 被并入 Work | 幸存 Work | 结果（`outcome`） |
|---|---|---|
| 没有文件，或只有零论证的空图 | 任意 | 无事发生，不产生说明；空图文件留在原处 |
| 有图 | 没有文件 | `moved`：新内容（`work_id` 改成幸存者的 id，`rev` 取 max(原 rev, 1)）发布在幸存者名下，**随后**删除被并入者的原文件 |
| 有图 | 文件是零论证的可读空图 | `moved`：同上，但用原子 rename **替换**空文件，`rev` = max(两者 rev) + 1（持旧 rev 的写入方得 409）；替换前重新确认它仍是同一张可读的空图 |
| 有图 | 有图 | `kept_survivor`：幸存者的原样不动；被并入者的留在原处，不展示、不删除 |
| 有图 | 文件在但读不出来（损坏、是目录、符号链接等） | `kept_survivor` 加 `survivor_unreadable`：不覆盖，如实报告 |
| 被并入者的文件读不出来 | 任意 | `transfer_failed`（`error: absorbed_unreadable`），文件不动 |
| 有图，但写入或发布失败 / 幸存者 id 不能作文件名 | 没有图 | `transfer_failed`（`write_failed` / `survivor_name_unusable`），被并入者的文件原样；合并照样生效 |

`error` 是固定的 kind，不带系统消息或路径；说明里的文件位置：core 与 CLI 是绝对路径（本机命令行），HTTP 响应与页面是相对 dataDir 的 `argument-graphs/<编码>.json`（`relativeMergeNote`）。`survivor_file` 是幸存者的图文件位置，仅当幸存者 id 不能作文件名时为 `""`。

### 真移动与崩溃状态

用户 2026-10-12 裁决：只有被并入者有图时，转移成功后被并入者的原文件**不再保留**，磁盘上只有一张图（取代实施轮的「拷贝加保留原件」）。步骤与任意两步之间进程被杀时的磁盘状态——**每个状态下至少有一份完整的图在一个已发布的文件名下**：

1. 在幸存者文件名旁写 `<幸存者文件名>.m<6位十六进制>.tmp`（即 `….json.mXXXXXX.tmp`，比 store 自己的 `.json.tmp` 只长 8 字节，store 能写的 id 这里也能转移），**写完全部字节**（`writeSync` 的短写不是错误，循环写到底，没有进展就抛错）并 fsync，再把临时文件读回与预期字节逐字节比对。被杀：被并入者的文件原样；残留一个不完整或完整的临时文件。
2. 发布：幸存者没有文件时用硬链接（目标已存在则失败，绝不覆盖；只有「文件系统不支持硬链接」的错误码 `EPERM` / `ENOTSUP` / `EOPNOTSUPP` / `ENOSYS` 才退回检查后 rename，其余错误直接 `transfer_failed`）；幸存者是空图时用 rename 替换。被杀（发布前）：同 1。发布是原子的，不存在半个文件。
3. 发布成功、删临时文件前被杀：幸存者名下有完整的图，被并入者的原文件还在，临时文件还在（硬链接路径上临时文件与幸存者的文件是同一个 inode，两个名字一份内容；rename 路径上没有这一状态）。
4. **回读确认**：发布后用 store 自己的读取函数读幸存者名下的文件，确认可读、`work_id` 是幸存者、`rev` 与论证、边内容与预期一致。不符则**不删**原文件，撤掉刚发布的文件（仅当它仍是本次发布的那个文件：设备号与 inode 一致），报告 `transfer_failed`（`write_failed`）。幸存者原来是零论证空图（rename 替换路径）时，替换前把它的原内容留在内存里（已确认可读的零论证图）；撤掉坏文件后，在名下仍没有别的文件的前提下用原子写（临时文件加 rename）把它放回，`rev` 不变；放回也失败则幸存者名下暂时没有文件（等同「没有图」），仍如实报告 `transfer_failed`（`write_failed`），被并入者的原文件原样。
5. 回读通过、删原文件前被杀：幸存者名下有完整的图，被并入者的原文件还在（两份相同内容；原文件已无主，无视图读它）。
6. 删原文件之后：只有幸存者名下一份。
- 两轮重试都输给并发写入者：按此刻实际情况报告——幸存者文件存在且有论证则 `kept_survivor`，存在但读不出来则 `kept_survivor` 加 `survivor_unreadable`（与首轮同一状态同一报告），否则 `transfer_failed`。
- 发布失败：原文件原样，报告 `transfer_failed`，不删任何东西。发布成功但删原文件失败：图已在幸存者名下，原文件仍在，说明为 `moved` 加 `absorbed_file_left`，文字里写明原文件还在、不再使用。
- 库保存与整个图处理之间被杀（`library.json` 已含合并、图一步未动）：被并入者的图原样留在原处，幸存者没有（或保留自己的）图，没有说明；按下面的办法手工找回。
- 临时文件的清理：每次处理折叠前删除目录里超过一小时的 `*.json.m<hex>.tmp`（及旧版的 `*.json.merge-*.tmp`）（崩溃残留；一小时内的可能是另一进程正在写，不动）。这些文件不是 `.json`，不被 store 当作图、不被 watcher 看见。

- **时机**：先保存 `library.json`（各调用路径自己的写法不变），保存成功才动图。库保存失败（`library.json` 没被替换）时调用方抛错、一张图都没动。**半失败**：`library.json` 已被替换而随后写 `library.bib` 失败时，合并已落盘，图必须跟上。是否已替换**由保存流程自己记录**：`LibraryStore.save` 与 `saveWorksNarrow` 的 `commit` 在 `library.json` 的 rename 成功之后才失败时，给抛出的错误打标记（`markLibraryJsonReplaced`）；`followFoldsAfterFailedSave` 只在错误带这个标记时处理折叠，不从文件内容推断（id 在同批里被新 Work 复用时，保存前后的 id 集合可以相同，推断会在 staging 阶段失败、`library.json` 逐字节未变时把图移走）。说明挂在抛出的错误上（`argumentGraphMerges`）、追加进错误消息（相对路径）；HTTP 导入此时答 500 加 `argument_graph_merges`，导入对话框照样显示说明。`rebuild` 在图处理之后写图缓存（`graph.json`）失败，同样把说明挂在错误上（`attachMergeNotes`）。`lockedRebuild` 里 `restoreUnknownKeys` 失败同理（rebuild 已完成，说明随错误带出）。
- **与论证图 PUT 的互斥**：合并在库锁内、`library.json` 被替换之后的同一个同步回合里处理折叠；论证图 PUT 在论证图锁内、**同一个同步回合里**重新读 `library.json` 检查「Work 仍在库」再写。单线程下两者不可能交错：PUT 要么先落盘（合并随后把它的最新内容带走），要么发现 Work 已不在库而答 404、零写入。读请求体之前的那次检查只是早退，不再是保证。跨进程仍不支持。

### 各调用路径与说明的呈现

| 路径 | 能否合并 | 说明送到哪里 |
|---|---|---|
| 页面导入菜单（`POST /api/library/works`：标识符 / bibcode / BibTeX） | 能 | 响应体在有说明时多 `argument_graph_merges`（相对路径；没有则保持 `{results}` 原样）；导入对话框在有说明时不自动关闭，列出说明与位置，关闭时再打开该 Work。库保存半失败：500 加同一键，对话框显示说明加固定提示 |
| 探索视图（Discovery）的「Add to library」 | 能（同一个 `POST /api/library/works`，默认合并） | `explore-state` 的 `addToLibrary` 把响应里的说明留在 `mergeNotes`，探索视图顶部显示一条可关闭的提示（与导入对话框同一组件、同一文案），下一次不产生合并的 Add 不动它，产生合并的 Add 把新说明接在后面，用户关闭才消失 |
| Copilot `library` 工具的 `import_works`、`save_candidate` | 会合并的导入整条拒绝（`bridge: "reject"`，零写入），不会产生合并 | 既有行为，不变；core 测试断言拒绝时图也不动 |
| `add-manual` 单条（`commitWork`）与批量（`addManualBibText`，说明挂在触发折叠的那一条上，按折叠对象而不是 id 对应） | 能 | core 测试 |
| `library build`、`library build --bib`、`acquire`（含 `--fetch`/`--fetch-remaining` 的二次 rebuild） | 能 | stdout 的摘要 JSON 多可选键 `argument_graph_merges`（绝对路径）；`acquire` 的最终摘要带上**所有阶段**的说明；无合并时输出一字不变 |
| `POST /api/library/refresh` | 能 | 响应摘要多同一个可选键（相对路径） |
| Files 标签页：上传 zip 的任务、`?sync=1`、获取 arXiv LaTeX 的任务（`attach_arxiv` 同一任务） | 能（任务里的 rebuild） | 任务结果（`job.result`）多可选键 `argument_graph_merges`（相对路径；`?sync=1` 的响应体同键，`?sync=1` 在 rebuild 之后才失败时 500 的错误体也带这个键；`POST /api/library/refresh` 成功时的任务记录与响应同样是相对路径）；**任务在 rebuild 已合并并移动图之后才失败时，失败任务的 `result` 同样带这个键**（其余失败的任务 `result` 仍为 `null`）。服务端保留每条任务记录（`jobs/<id>.json`，没有清理），`hello` 重放整张任务表（含 `result`）。页面的通知**来自任务记录本身**：模块级的 `merge-notices` 在应用外壳挂载时订阅任务事件，有已完成（或带说明的失败）任务的 Work，打开其 Files 标签页就显示一条可关闭的提示，不要求「本页面看着它跑完」，所以关闭 Work 详情、切到 Reader、刷新页面都不丢；「已关闭」按任务 id 记在浏览器 `localStorage`（键 `argelander.dismissedGraphMergeNotices`，最多 300 条，写回前先与本地已有集合取并集、淘汰最旧的；`storage` 事件同步多标签页），重载后不重现已关闭的；Copilot 的任务行（`read_jobs`、`attach_arxiv` 的 `job`）多可选字段 `argumentGraphMerges`，模型据此如实告知用户（工具描述文字未改，受 footprint 预算约束）。服务端日志照旧各写一行 |
| 自动 arXiv 摄入（`autoIngestArxiv`） | 不会：只提交 arXiv PDF 任务，那条路径不 rebuild | 说明 |
| `acquire --dry-run` | 内存里的 store，不落盘，不碰图 | 说明 |
| CLI `ingest <DOI>`（`addDoiWork`） | 不会：记录只有一个未命中的新 DOI 加一个标题，最多命中一个已存 Work | core 测试 |
| `ingest`（LaTeX）/ Doc 挂载 / PATCH / 上传 | 不改 Work 集合，只改 `doc_ids` 等 | 说明 |

合并移动了图（`moved`）之后，server 立刻为幸存者和被并入者各广播一次 `argument-graph.changed`（`cause: external`），不等 watcher 轮询；覆盖导入、各 rebuild 路径（含失败后带说明的）。

### 留在磁盘上的图

真移动之后，只有「两边都有图」（含幸存者的文件读不出来）和「转移失败」「原文件删不掉」三种情形会在磁盘上留下被并入者的文件：

- 位置：`<dataDir>/argument-graphs/<编码后的被并入 Work id>.json`（编码见「存储」；例：`doi:10.1051/0004-6361/202039341` → `doi%3A10%2E1051%2F0004-6361%2F202039341.json`），即它一直所在的地方。说明里的 `absorbed_file` 在页面是相对路径，在 CLI 是绝对路径。
- 它的 Work 已不在库里，所以没有任何视图读它：`GET /api/works/:id/argument-graph` 对该 id 是 404（「Work 不在库中」），Work 详情没有入口，Copilot 工具读不到。watcher 按文件名与 mtime+size 取指纹、不检查 Work 是否还在库、不读内容，所以它既不会报错，也不会反复广播；合并本身不改它。没有任何自动清理。
- 手工找回：确认目标 Work 在目标名下没有文件，把它复制成目标 Work 的文件名，并把文件里的 `"work_id"` 改成目标 Work 的 id（否则读取报 `wrong_work`）；工作台的 watcher 会发现新文件。没有界面。
- 注意：若之后又出现一个 id 与被并入者相同的 Work（例如重新导入它的 DOI，而幸存者已有另一个 DOI），这个遗留文件会被它读到，因为文件名与 `work_id` 都对得上。这是同一篇文献的图，不判为错误；逐步套用的链里则相反：一个**本批新建**的 Work 名下的文件，只有在本批前面的步骤确实把图转给了这个对象（按对象身份记录）时才算它的图并被带走；与本批无关的同 id 遗留文件不会被当作它的图移走（它会让转给这个新 Work 的那一步报 `kept_survivor`）。本批之前就在库里的 Work 则始终按「它名下此刻有没有图文件」处理。

### Work id 在 rebuild 后会变吗（调查，不处理）

`docs/library.md` 提到 rebuild 后 id 被改的 Work 无法对回。现状：已存 Work 的 id **从不被改**——`id` 只在新记录建立时由 `canonicalId` 计算（`seedFromOutput`、`workFromBibrecord`、手动添加的 `recanonicalize`），`upsert` 命中已存 Work 时幸存者保留自己的 id，`resolveWork`/`enrichAndPlan` 即使补出 DOI 也不动 id（core 测试覆盖）。所以 rebuild 不会让图失联，唯一会让已存图「失联」的 rebuild 事件是上面的合并（被并入者的 id 消失）。另外两种仍可能：`library.json` 丢失后从零 rebuild，id 按 `canonicalId` 对当时的 DOI/arXiv/标题重新推导，可能与原来不同；手工改了 `library.json` 里的 id。两种情形下图文件都留在磁盘上、不展示、不删除，找回办法同上。本功能不处理。

## 画布（`packages/web/src/graph/`、`argument/`）

共享图 renderer 有两种布局：`GraphCanvas`（力导向，Library 与 Discovery 两个 adapter）和 `LayeredGraphCanvas`（分层，论证图 adapter）。两者共用缩放控件 `GraphZoomControls`、`cg-*` 样式和视口状态机 `useGraphViewport`（`graph/useGraphViewport.ts`：画布尺寸、视图与 stash、缩放上下限 0.3–3.2、滚轮、平移、双指缩放、拖节点、hover 与 tooltip 锚点、hover 邻域、节点 `g` 的键盘与焦点外壳）；分层 renderer 不认识「论证」，只收到节点（短标题、颜色、双环、置底/置顶、角标）和边（颜色、静止色、虚线/点线、可选文字）。领域语义全部在 `argument/`：`canvasModel.ts`（种类与角色到颜色、线型、置底置顶；审计角标与环上的边取自 contracts 的 `auditArgumentGraph`）和 `ArgumentGraphCanvas.tsx`（图例、tooltip、双语文案 `argument.canvas.*`）。

- **共享视口与各自保留的部分**：`useGraphViewport` 不认识节点怎么画、怎么摆；renderer 以回调接入——`onNodeDrag` / `onNodeRelease`（力导向：钉住并 reheat；分层：直接移动点）、`onUserView`（用户接管视图，分层据此停止自动适应）、`gesture`（在特殊目标上起手的拖拽，分层的连边手柄）、`tooltipAt`（力导向夹取 tooltip）；适应窗口的规则、物理、布局、controller 由各 renderer 自己写，经 `setView` 落回。controller（放大、缩小、适应、重新布局）由 renderer 用 `zoomCenter` 加自己的 fit / relayout 组装，见 `GraphCanvas`；分层 renderer 暂未暴露 controller。
- **布局是纯函数**（`graph/layered/layout.ts`）：Native 在底、End 在顶，其余按最长支撑链；闭合环的边只在分层时忽略、照常绘制，并在 `backEdges` 里报告；跨层的边经不可见路径点；每个论证的列宽 = 它自己短标题的宽度（按最大字号 14 预留）；同输入同输出。短标题（`layered/text.ts`）：拉丁文在空白与连字符处断行，单词超过一行才在词内断，中文逐字断，最多两行、超出以 `…` 截断；宽度按字符类别估算（窄字母、小写、大写、宽大写 W/M/O/Q、数字、全角），偏保守，纯函数、不量 DOM。短标题与边标签的避让也是纯函数（`placement.ts`）：右侧被占时改下、左、上里最空的一侧。
- **结构、置底置顶或短标题变化即重新布局**，拖动只在此之前有效，不保存；视图适应窗口时避开标题和图例（量实际尺寸；缩放控件在右缘，由右留白避开），画布尺寸变化时若未手动平移或缩放则重新适应，选中的论证保持在可见范围内。
- **画布拖拽连边**：选中论证左侧出现手柄，拖到任一论证（含自己）后回调 `onConnect(from, to, 屏幕位置)`；自环拒绝、角色选择与写入由调用方（编辑视图）负责。手势在松手时用当时最新的 `onConnect` 与节点集合（拖动中父组件重渲染不会使它作废）。键盘选中（Enter）后焦点仍在节点上，整条链路保持点亮；没有选中时焦点才点亮一跳邻域，指针悬停始终是一跳邻域。

## 视图（`packages/web/src/argument/`）

文献页（Library 页）内的临时模式，与探索模式同级，二者互斥；不是新的页面或活动栏项。

- **入口**：Work 详情底部的「论证图」按钮（与「探索相关文献」并列；`WorkArgumentEntry` 读该 Work 的图，按钮上写论证数，没有图时写 `—`；无后端的示例数据下禁用；没有正文、没有 bibcode 的 Work 同样可进）。Reader 顶部的「论证图」按钮（LaTeX/文本 Doc 的 topbar，PDF Doc 的工具栏）：按下时才用文库 refs 查 Doc 所属 Work（Reader 平时不读文库），经 `Workspace.openArgumentGraph` 切到一个 Library 页并打开该 Work 的图：当前窗格是 Library 页就用它，否则用布局里第一个 Library 页，一个也没有时当前窗格变成 Library 页。要用哪个窗格由 Shell 选定并写进总线请求（`paneId`），总线只投递给这个窗格，多个 Library 页时不会选一个、投另一个。查不到所属 Work 时在按钮旁说明、不跳转：文库读不出来与「没有 Work 持有该 Doc」是两句不同的说明；按下后若 Reader 已切到别的 Doc，迟到的回答作废、不带用户走。
- **深链接**：`#argument/<URL 编码的 work id>`（`lib/argument-route.ts`；与 `explore-route.ts` 共用 `lib/hash-route.ts` 的前缀路由与总线工厂）。从 UI 进入时 pushState 一条历史，浏览器后退回到文献库；从正在探索的窗格进入时也只写这一条（探索被让位而不再写它自己的「回到普通 URL」那条）。Shell 的启动与 hashchange/popstate 把 hash 交给 `argumentBus`，**没有 Library 页时（启动，以及 popstate 回到 `#argument/…` 而 Reader 已占了窗格时）先建一个**（`ensureLibraryPane`；popstate 路径先问离开保护），请求挂起到 Library 页注册。popstate/hashchange 到任何不是 `#argument/…` 的 URL（含 Doc 路由）都先退出视图。F5 或直接打开回到同一视图；选中的论证不进 URL。坏链接、Work 不存在、文件损坏都是可返回文献库的正常错误态，不破坏 shell。
- **读取与刷新**：`api/argument.ts` 的 `fetchArgumentFile`（`GET /api/works/:id/argument`）走 `apiRequest`，结果为 `ok / not-found（404）/ unusable（409：Work 没有引用键）/ corrupt（500 且 detail 以固定前缀 `ARGUMENT_FOLDER_UNREADABLE_PREFIX` 开头）/ error`；没有文件是 `argument: null` 的正常读，显示空状态，**不与 corrupt 混淆**。`useArgumentFile` 在收到本 Work 的 `argument.changed`（`argument.json`、`reading.json` 或 `figures/` 变了；`put` 与 `external` 一视同仁，`work_id: null` 表示没有 Work 带这个引用键，也重取一次）与 socket 重连后重取；重取期间保留旧文件，内容相同（指纹、`reading.json` 与 `figures/` 的文件名都同）的重取不换对象。页面自己写入的答复立即采用（`adopt`），比它早开始的重取不会把旧文件放回去。重取遇到 404 或文件损坏如实切到对应错误态；瞬时错误则**保留已显示的文件**，给非阻断提示与「重试」。选中是视图自己的状态：卡片仍在则保留，被删除（读成功但不含它）且没有它的草稿才清除。**旧格式的图**（`argument-graphs/<id>.json`）只在该 Work 没有新文件时只读显示（`GET …/argument/legacy`，标明是旧格式）；Shelf 带走与 Work 合并仍会写旧文件，所以只读视图订阅 `argument-graph.changed`（`onLegacyArgumentGraphChanged`）并重取，Shelf 与合并的行为属票 07，本票不动。
- **页面上下文（Copilot，ADR 0005）**：视图把 `ArgumentPage`（contracts `argument-ops.ts`，strict）经 Library pane adapter 发布为 `PageContext.argument`，打开期间它代替 `library`。形状与「页面（票 06）」一节所述相同：以文件内容指纹标识（`argumentKey(workId, fingerprint)`），没有 `rev` 与 `audit`（检查是工具的 `check`）；`phase`（loading / ready / empty / legacy / not-found / corrupt / error）；整份文件在预算内时是整图，超出时发布 partial 形态（每张卡的概览、全部边、选中的卡完整，`reduction` 说明省略了什么）。status：ready 与 empty 是 `complete`，loading 是 `unavailable`，not-found / corrupt / error 是 `error`。
  - **容量**（硬上限 `ARGUMENT_PAGE_MAX` = 150 000 个 UTF-16 码元，整页 JSON，任何图、任何选中下都不超过；整图预算 `ARGUMENT_PAGE_FULL_MAX` = 100 000 指 `graph` 本身）：整张图 JSON 不超过 100 000 且整页不超过 150 000 时发布整图。否则发布 partial 形态，`reduction` 字段说明省略了什么，取**能满足 150 000 的最小级别**，且**不选比整页更长的形态**（整页不超过上限而没有任何级别更短时仍发整页）。级别逐级缩减：① `outline` 列出每个论证的 id、短标题、种类、六个字段各自是否有内容、`warrantImplicit`、出处数，`edges` 列全部边，`selected` 是选中论证全文；② `selected` 的每个字段截到 4000、每条出处文字截到 500 个字符（`reduction.textLimit`，被截的写进 `reduction.truncated`，如 `claim`、`sources.3.text`；出处目标不动）；③ `edges` 只留与选中论证相连的边（至多 300 条，`counts.edges` 仍是总数；没有选中则为空）；④ `outline` 只留 id、短标题、种类，选中论证再截到 1000 / 200，相连的边至多 100 条，审计各清单封顶（每类 30 个 id，环 5 个、每个 20 个 id，`audit.total` 仍是真实发现数，`reduction.auditTruncated`），`outline` 在整页逼近上限时只列放得下的（总含选中那条，其余数量写在 `reduction.outlineOmitted`；选中论证的尾部出处放不下时写在 `reduction.sourcesOmitted`），所以第 4 级无论图多大都不超上限。实测最坏情况（500 个论证、id 64 字符、标题 80 字符、5000 条边、选中论证六个字段各 20 000 加 50 条满长出处，整图约 2.1 MB）：选中时 145 895、不选 97 446；500 个短论证（整图 108 960，超整图预算）发 ③ 级 111 408，比整页短。schema 对各级别做交叉校验（保持 strict）：`reduction` 恰在 partial 页出现，`outline` 与 `reduction.outlineOmitted` 之和等于论证数，第 1–2 级 `edges` 等于边总数，第 3 级起只含选中论证的边，第 4 级条目只有 id / title / kind，`selected` 不长于 `textLimit`；整页另校验 `graph.work_id === work.id`。省略的文字模型用 `argument` 工具的 `read`（`ids` 指名取全文、`offset` 续读）取回，页面 `note` 就是这么告诉它的；取不到时要如实说「看不到」，不要猜（见下「Copilot」）。**每个 phase、每种形态的 `note`（上限 900 字符，最长一种带 stale 提示也在 860 以内，`contracts/tests/argument-ops.test.ts` 对每个 phase × 每个缩减级别 × 是否 stale × 是否 held 的全部组合断言留有 40 字符以上余量；超限会让页面校验不过：`PUT /views` 400，随后发消息 409）都说明「论证图视图打开期间 Library 页面动作不可用」**，Copilot 看到被拒绝的动作就知道原因；最近一次重取失败而界面仍显示旧图时，`note` 追加「这可能不是最新的」（`ARGUMENT_STALE_NOTE`，沿用 note 而不是改 phase/coverage：图本身仍是完整、可用的读取）。system prompt 只在「可用的页面上下文」那句里加上论证图（该提示词有字节预算测试，说明留在页面里）。消息记录的摘要（`ArgumentContextSummary`）带选中论证的短标题 `selectedTitle`，界面显示短标题而不是 id。
  - **去重与观察**：选中变化、图的重取都经 Shell 的 `revision` 计数重发（`PUT /views/:id`），服务端只在每次模型请求前看一次当前版本，版本与已观察的不同才写一条 page-observation。整张图随任务的消息**或随一条 observation** 发出后（`argumentKey(workId, fingerprint)` 记在 run 的 held 集合里；只有 `ready` 页登记，空图没有可列的内容），后续 observation 用 partial 形态列出图并带选中论证（同样取最小的满足上限的级别，且不长于它替代的整页，否则仍发整页）；**文件指纹变了**（旧机制叫 `rev`，新格式没有 `rev`，页面以 `argument.json` 的内容指纹标识）才再整图发一次，随后又是列出的形态，所以任务中途才打开论证图、或 rev 变化后，连续点选也不会产生整图洪流。observation 在写入历史之前用 `CopilotObservationSchema` 校验（`copilot-observation.ts` 的 `recordableObservation`）：校验不过的论证图页面不原样写入（写入后读回失败会让整个会话不可读），降级为一个 `phase: "error"`、不带图的合法页面并记一条不含内容的日志，连这样也不合法则不写这条 observation，下一次模型请求再试。
  - 视图打开期间 Library 页自己的动作（过滤、选中文献、探索入口等）一律 `unavailable`，system prompt 说明这时页面是论证图。打开、选中、退出论证图的 Copilot 视图动作与论证图读写工具见下「Copilot」。
- **出处跳转**：有目标且目标 `doc_id` 仍在该 Work 的 `doc_ids` 里才是可点按钮，否则只显示文字，不报错、不校验目标是否存在。点击经 `Workspace.openDoc(doc_id, anchor)`：共享 IR 的 Doc 用结构 id，PDF Doc 用 Reader 已有的 `page-<n>` 锚点；因此在单窗格布局下阅读窗格替换当前窗格（视图随之卸载），有多个窗格时用已有的 Doc 窗格。打开 Doc 写**新**历史（所有入口通用的规则见 [architecture](architecture.md)「Web 与同步」的「打开 Doc 与浏览器历史」），浏览器后退回到该图（popstate 回到 `#argument/…`，没有 Library 页就先建一个）；也可用 Reader 顶部入口。用活动栏、窗格菜单、命令面板，或 Copilot（`switch_view`，以及页面动作经 `ensurePane` 为自己的页面切换窗格）把显示该图的窗格切到别的视图同样新增一条反映新画面的历史，后退回到该图（规则见 architecture「Web 与同步」同一条的局部修订，owner-review-observations 票 05）。
- **没有的东西**：没有触发 Copilot 的按钮。新建、清空、编辑、删除、连边见下一节「编辑」。
- **窄窗格**（用户 2026-10-12 的决定，不是原型内容；规则是 `argument/layout.ts` 的纯函数，与文献库 `library/layout.ts` 同一思路并复用其 `MIN_GRAPH_COLUMN`）：大纲 300、面板 392 在任何宽度下都是原型宽度，不再收窄。度量的宽度是视图自己的宽度（`useElementWidth`，即窗格宽，1440 窗口单窗格 1378、1024 窗口 962、1440 双窗格各约 686）。① 面板打开且大纲与面板并排后画布会少于 `OUTLINE_FOLD_CANVAS`（480，即窗格 < 1172）时，大纲自动折叠成 34 px 的轨道（`lib-rail`，`expand-argument-outline`，图标/文案/键盘与文献库列表的折叠控件同一模式；大纲头部的 `collapse-argument-outline` 可手动折叠）。480 不是用户给的数：文献库只在画布 < 240 才折，但那样 1024 窗口（962）会留下 270 px 画布、适应缩放 30%，比旧的收窄做法还差；折叠后有 536 px。要改只改这一个常量。② 用户手动展开后，本次面板打开期间尊重这个选择（此时画布不足则走③，不再自动折叠）；关闭面板或宽度档变化后恢复自动；用户手动折叠的任何时候都不自动恢复。关闭面板后被自动折叠的大纲自动回来。大纲各行的展开状态由视图持有，折叠再展开不丢。③ 折叠后（或用户展开后）画布仍不足 `MIN_GRAPH_COLUMN`（240）时，面板（`data-placement="overlay"`）盖在画布右侧：绝对定位、不占画布宽度、仍有关闭按钮，Esc 关闭（审计清单开着时第一个 Esc 先关清单）。画布收到 `coverRight`（面板宽，窗格更窄时取窗格宽）：适应窗口与「选中的论证保持可见」只按未被盖住的部分算，缩放栏左移到面板之外（`--cover-r`）。④ 画布的覆盖层在窄列里保持完整：画布标题最窄 180、图例最宽随画布收窄（行内换行）且让出缩放栏，缩放栏不压图例。判定阈值：窗格 ≥ 1172 并排；666–1171 大纲折叠、面板并排；< 666 面板浮层（用户展开大纲时 < 932）。


## 编辑（`contracts/src/argument-library-edit.ts`、`web/src/argument/`）

用户不借助 agent，在视图里从空图整理出完整的论证图。批准的界面是经用户审阅的原型变体 C（2026-10-12），页面功能如下；Copilot 的 `argument` 工具（见下「Copilot」）调用同一批纯操作与同一个写入函数，页面与工具不得各写一套。

- **提交路径只有一条**（`web/src/argument/commit.ts`）。纯操作在 contracts `argument-library-edit.ts`：`addCardEdge`、`removeCardEdge`、`deleteCard`（返回 `removed`）、`restoreCard`，以及整份文件的 `proposedFile`；保存与新建经 `web/src/argument/model.ts` 的 `draftFile`（对着 `argument` 工具的对应操作对拍，`tests/argument-page-parity.test.tsx` 逐条比对）。每个结果整份过上游校验器（`sharedArgumentProblems`，与服务端、`library check` 同一个），所以「操作拒绝」与「服务端 400」是同一套规则；写入永远是 `PUT /api/works/:id/argument`，带读到的**内容指纹**。页面的写入排成一条队（`useArgumentWrites`），每一项对「它运行那一刻最新的文件」套用，所以连续两次快速编辑不会互相用旧指纹撞车。
- **冲突（409）不覆盖**。立即生效的写入（连边、移除边、删除、撤销）遇到 409 时页面重取并说明「这次改动没有写入」，请用户再试。表单保存遇到 409，或表单开始后这张卡已在别处被改，先显示冲突，未保存的文字保留，「重新读取并保留我的文字」把文字按字段重新套到卡片现状上（没动过的字段取新值；我与外部都改过的字段保留我的并标出外部的值）。外部**删了**这张卡：保存会用原来的 id 把它加回来，原有的边不恢复，文案如实说。外部**改了种类**（卡片换了带新前缀的 id、其余文字相同、旧 id 已不在）：识别为「被改成了另一个种类」，冲突说明写出新 id，重读后草稿接到新 id 的那张卡上，不会多出一张重复的卡（只有恰好一张文字字段与旧卡相同、种类不同的新卡才这样认，认不出就按删除说）。
- **删除可撤销，外面有东西指着它时先问**。删除经同一条路径写入，随后给 8 秒的「撤销」提示（Ctrl/Cmd+Z 在文本框之外、本视图之内也能撤）；撤销以**删除之后那份文件及其指纹**为基础把卡连同它的边放回，期间文件被改过则得到 409，页面如实说「文件在此期间被改动过，无法撤销」。撤销恢复卡片，但如果这时有一张表单开着（打字了或只是打开），不把面板换成恢复的卡。提案、Paper、链接清单、本论文 `reading.json` 指着这张卡时，删除前先弹确认框（见「失效告知…」节）；撤销放不回这些外部引用，因为它们从未被动过。
- **新建**：标题栏与空图状态的「新建论证」打开面板的编辑态并聚焦短标题；卡片不在文件里直到第一次保存，所以新卡的「添加来自其他论证的依据」等连边按钮在保存前是关的并写明原因。id 是种类前缀加 6 位随机小写 base36（`nextCardId(file, kind, random?)`，随机源可注入，与文件中现有卡片与图卡的 id 不撞）；新卡的 id 在草稿里只预留一次，面板预告的就是保存的那个。Work 还没有文件时第一张卡是 main End 的新文件（用 Work 的引用键与标题做 `paper`）。
- **连边**：面板里各 Toulmin 元素的「添加来自其他卡片的依据」与「被用于」，以及从选中卡片的手柄拖到另一张卡（落点处弹出角色选择，已有的角色禁用）。选择器（`ArgumentPicker`）默认只列比当前卡低一层（「被用于」方向为高一层）的卡，层取当前画布布局的分层；「显示全部」勾选后近组排在最前；近组为空时自动显示全部；已有该角色的卡不出现；同一对卡以两种角色相连时是两行、两个移除按钮。
- **出处**：共享 schema 里 Ground 的 `source` 与卡片的 `sources` 都是**纯文字**（如 `Sect. 3.2`、`Fig. 4`、图卡 id）；页面按行编辑它们，不再有「选 Doc、选章节」的结构选择器（旧格式的 `api/doc-structure.ts` 已随旧编辑退役）。显示时用 `resolveArgumentSource` 对着主 Doc 的 IR 解析成位置：解析得出且 Doc 仍属该 Work 才是可点按钮，点击经 `Workspace.openDoc(doc_id, anchor)` 跳到那里，解析不出就只显示文字，不报错。
- **未保存草稿与离开保护**：草稿按卡保存在页面里（`DraftEntry`），关闭面板或切卡都保留，只有该卡的「放弃草稿」才丢；只是打开、什么都没打的表单不算草稿（离开不问）。离开页面（返回按钮、工作区离开守卫）时有未保存草稿就问一次，**问的是应用自己的确认对话框**（`argument-leave-dialog`，默认焦点在「继续编辑」）；Copilot 要离开时有草稿则直接 `leave_blocked`，不弹窗、不丢草稿。清空整图不丢草稿（草稿留在面板里，说明那张卡已不在）。
- **通知**：删除后的撤销、写入失败、自环提示等都在画布列底部居中显示（`.ag-notices` 在 `argument-main` 内，样式与层级取 `.plan-undo` / `.ann-toast` 的 toast 约定，`aria-live="polite"`；位置随画布图例的高度抬升，不遮挡图例、缩放栏与大纲；沿用 toast 的底部居中约定，所以 8 秒的删除撤销提示可能短暂遮住画布最底层节点的标签（已知，不改位置）；左右各留 76px 给缩放栏）。每条通知及它的按钮带区分实例的 `data-ui-key`。撤销可用键盘：Tab 到通知上的「撤销」，或在不在文本框/对话框里时按 Ctrl/Cmd+Z。「无法撤销」这类原先常驻的通知 15 秒后自行消失，也可关闭。

## 失效告知、页面清空与检查结果（票 06 修复轮，2026-11-29）

契约（[contracts](contracts.md)「与 sci-skills 对齐」第一款）：页面不静默留下悬空引用，覆盖非空的图须经确认。本轮的做法，**只写实际覆盖到的**：

- **影响（impact）**：`POST /api/works/:id/argument/impact`，body `{gone: string[], renamed: string[]}`（清空要点名每张卡，放查询串里一千张左右就会 431，所以是 POST；原 GET 查询串形式仍可用）（只读，`server/src/argument-page-actions.ts`）。`citations` 复用票 05/08 的 `citationStanding`/`citationImpactOf`（提案与 Paper 的 `<key>:<card>` 引用、链接清单的连接与 Audit Note；读不了的文件说成「至少 N 处，另有 M 个文件读不了」，链接清单读不了是 `unknown`，从不当 0），并减去本来就悬空的部分，只数这次保存**新增**的；`reading` 是该 Work 自己的 `reading.json`：点名被删卡的 Audit Note 与 references 条数（会悬空），点名被换 id 的卡的条数（会随保存改写）。
- **何时问**：页面保存会让某个卡片 id 消失的草稿（改种类：新 id 带新种类的前缀；见下）、页面单张删卡（仍可撤销）。影响里有任何非零或未知项才弹自己的确认对话框（`Dialog`，文案复用 `replace`/`remove_member` 确认卡的片段 `copilot.confirmation.argumentCitations*`），全为零则直接保存。查不到影响时对话框说「不知道」，不当 0。对话框只告知文件夹之外的；本 Work 自己的 `reading.json` 见下。**图中其他写入（连边、撤销等）没有这道确认。** **读不了 `reading.json`（`unusable`）也问**：数目未知，对话框说它可能含有指向这张卡的 Audit Note 或参考条目、保存后不会被改写。**确认时复核**：点确认后页面再读一次影响，与对话框上显示的不一致（期间有新的引用）就不写入，对话框换成新的数目并注明「数目已更新」，请用户再确认一次；改种类、删卡、清空三处相同。
- **改种类**：新 id 在草稿里只生成一次（`DraftEntry.reserved`），面板预告的与保存的是同一个（id 仍被占用时才重抽）。保存是一次 `PUT`，带 `renames` 与 `expected_reading_fingerprint`。
  - **服务端自己判改名**（`verifiedRenames`，`server/src/argument-page-actions.ts`）：客户端带来的 `renames` 只是声明，服务端拿「磁盘上的旧文件 → 请求里的新文件」核对，每条都要满足：`from` 在旧文件里有、新文件里没有；`to` 在新文件里有、旧文件里没有；id 前缀与两边的种类一致且前后不同（改种类才会换 id）；同一个 id 不出现两次；围着 `from` 的边就是围着 `to` 的边。**一次请求至多一条改名**（页面一次只改一张卡的种类）；并且这张卡必须还是「同一张卡」：新旧两张卡的 `title` 相同，**或**除这张卡外旧新两个文件的卡片集合完全相同（逐张卡逐字段）且这张卡的 `sources` 与 `cites` 没变（边不算卡片集合，改别处的边照样放行；页面改种类的同时改文字满足后一条）。**指纹先于改名核对**：页面带旧指纹来、而磁盘文件已被别处改过时，答 409（页面据此重读、保留草稿），不是 400。不满足任一条，整次写入被拒（400，`renames_mismatch: true`），两个文件都不写；`argument` 没变却带 `renames`、`to` 是别的现存卡或不存在的 id、夹带第二条改名，都拒绝。**核对了什么、没核对什么**：服务端只看两个文件的结构与上述字段，**不能**区分「真的改了种类」与「删了一张卡、又建了一张标题不同、其余字段（含 `sources`、`cites`）与边全同的新卡」——后者在逐字段比较下与前者一样，会被放行；它只保证改名不会把别的卡的笔记（Audit Note、参考文献条目）接到一张无关的卡上（标题不同、证据字段也不同的新卡，或孤立卡互相「改名」、两张孤立卡交叉配对，都被拒）。`renames` 为空时走普通写入，**不碰 `reading.json`**，`argument` 没变则答 `changed: false`。
  - **只替换 id 字符串**：Audit Note 的 `cards` 与 `references[].card` 里指向旧 id 的字符串换成新 id，`reading.json` 的其余字节（键序、未知键与它们的位置、缩进与空白）一概不动（`renameInReadingText`，按字面扫描 JSON 里这几处字符串的位置替换；结果必须恰好等于 `renameInReading` 的值，否则退回用统一排版 `JSON.stringify(…, null, 2)` 序列化）。`reading.json` 里没有点名旧 id 时，它一个字节都不变。
  - **写入顺序与失败**（`writeArgumentAndReading`，`core/src/argument-library/store.ts`；调用者持库锁）：先比两个指纹、校验两个新值（任一不符不写，409）；再把两个新文件各写成**各自文件夹里的临时文件并 fsync**（这一步失败：临时文件被清掉，两个文件原样，答 500「无法访问」，这是如实的「没有写入」）；然后 rename `argument.json`，再复核 `reading.json` 的指纹仍是页面读到的那个，再 rename `reading.json`。**第二步失败，或两步之间任一文件被外部改了**：先核对 `argument.json` 的当前指纹仍是**本次刚写入的**那一个。是，才把先前读到的 `argument.json` 原字节同样原子地写回（保留原文件的权限位）并核对指纹等于原指纹，答 **500 `rolled_back`**（「两个文件的**内容**是原样」，零净写入；`reading.json` 被外部改了那一种答 409 指纹不符并带 `reading.json` 现指纹）。回写也失败才是 **500 `partial`**：`argument.json` 已按新 id 保存、`reading.json` 未更新仍指旧 id，答复带两个文件现在的指纹。**不是**本次写入的（别的写入者在两步之间改了 `argument.json`）：**不回滚**，他们的内容不被换成旧字节，答 **409 指纹不符**，附 `reading_fingerprint`、`argument_holds`（「another writer's content」）与 `reading_holds`（「the content it had before this write」或「another writer's content」）；页面按冲突处理（重读、草稿保留）。回写之后核对又失败（回写后又被外部改写，或读不出）：答 **409 `uncertain`**，**不声称** `argument.json` 里是新 id 的内容，只说「不知道，已重读」，带当时的指纹；页面立刻采用服务端重读的内容与指纹，在这之前排队的写入一律按冲突处理（不再带旧指纹发出）。「内容是原样」不含文件元数据：保存与回滚都保留原文件的权限位（0600 的文件仍是 0600）；符号链接被换成普通文件，回滚写回的也是普通文件。进程在两次 rename 之间被杀会在文件夹里留下 `.reading.json.<16 位十六进制>.tmp`（或 `.argument.json.…`）：之后对这个文件夹任一次成功的写入会清掉本模块命名规则下、早于 10 分钟的这类临时文件（只清自己的命名、只清够旧的）。
  - **页面**：`rolled_back` 显示「保存失败：argument.json 与 reading.json 的内容都和保存前一样」，草稿保留可重试（不说「在别处被删除」，不提示「加回来」）；`partial` 把草稿当作已保存（采用服务端给的指纹，再重读磁盘），并留一条不自动消失的警告「已按新 id 保存，但 reading.json 仍指着旧 id，请让它改指新 id」；409 `uncertain` 显示「没能确认 argument.json 现在是什么，已重读，草稿保留」，并让排队中的写入按冲突处理。外部改种类的识别（`movedCard`）要求文字字段、`sources`、`cites` 与围着它的边（草稿开始时的边）都对应才算「被改成了另一个种类」，否则按「被删除」处理；撞车提示里的种类、rank 按界面语言显示。
  - **不创建 `reading.json`**；它读不了或不合形状时保持原样，答复 `reading: "unusable"`，页面告知。`reading.json` 是符号链接时与 `argument.json` 同一规则：读时跟随（指向普通文件才读），写时 rename 把链接**本身**换成普通文件，链接目标文件不被写（测试 `argument-two-file-write.test.ts`）。`GET /api/works/:id/argument` 多答 `reading_fingerprint`。
- **页面清空**：「更多操作」按钮菜单里的「清空整张图…」，确认对话框写明将删的论证卡/图卡/边数与上面那套失效计数（总是弹）。`DELETE /api/works/:id/argument?expected_fingerprint=<hex>` 删 `argument.json`（`reading.json` 与 `figures/` 不动），走与 `argument clear` 操作同一个 `writeFile(…, null, …)`；坏文件、指纹不符、`paper.id` 不是 cite key 一律拒绝、零写入。**服务端对「页面清空 ↔ clear 操作」的对拍只是共用同一函数，没有单独的跨入口对拍测试。**
- **旧图读不了**：旧格式的图读不了（500 带固定前缀）与网络一时失败是两个状态；页面显示「旧格式的图读不了」并允许新建（新建写新文件，旧文件不动），Copilot 的页面是 `phase: "error"`，note 说明原因（`legacy_corrupt` / `legacy_unreachable` / `no_cite_key`），不说 empty。旧图 0 张卡按「还没有论证图」处理并注明有一个空的旧格式文件。
- **旧写路由**：`PUT /api/works/:id/argument-graph` 答 410，不改文件、不建目录；读（`GET …/argument-graph`、`…/argument/legacy`）、core 的读函数与文件夹保留。`argument-graph.changed` 仍由 Shelf 带走、Work 合并与外部改动广播；**新格式页面不监听它，旧格式的只读视图监听**（旧图被写时重读）。
- **确认时的复核**：确认框点「确认」后页面再读一次影响，与所示不同就不写、更新数目再问一次；但**复核与写入之间仍有一个小窗口**（别处在这几毫秒里新加了引用，写入仍会发生），这不等价于确认卡的摘要绑定（确认卡把批准绑在图的指纹与内容摘要上，作废即零写入）。页面的确认是尽力而为的告知，不是原子的。
- **检查结果绑定文件**：结果带它检查的文件指纹，文件指纹、`reading.json` 或 `figures/` 里的文件名一变（上游 `library check` 会看被引用的图片文件在不在，补上或删掉图片都要重查；服务端 `argument.changed` 的监视本来就含 `figures/`），上一轮立即作废（芯片「检查中」，进行中的旧请求被中止），答复里的指纹不是页面所示文件的就丢弃重问；失败显示失败与服务端的 `note`；`graphRules` 不是 `ran` 时芯片本身写「没查完」。脚本已报的（孤立 Native 的 `nothing uses`、被喂入的 Native 的工作台提示）本地的「种类与图不一致」提示不再重复计数。
- **冲突**：见「编辑」节（外部删了这张卡会加回来、改了种类则草稿接到新 id）。
- **figure 路由**：不跟随符号链接（卡所在文件夹、`figures/`、文件任一级），只读常规文件（`readRegularFile`，25 MB 上限，超限 413），系统错误（权限、I/O、library 读不了）答 500 而不是 404。

## 旧机制（历史）：Copilot 的论证图工具（`server/src/copilot-argument-tool.ts`、`copilot-argument-guide.ts`、`copilot-confirmations/replace-argument-graph.ts`、`contracts/src/argument-copilot.ts`、web `copilot/confirmations/replace-argument-graph.tsx`）

> **本节整节是 2026-11-29 之前的旧机制，已被取代，留作历史**（`rev`、`argumentGraphLock`、`argument-graphs/`、`PUT …/argument-graph`、`ARGUMENT_PAGE_WRITE_TOOL` 对拍、旧的 `audit` 字段与确认卡摘要都指旧存储）。**现行描述在本文件「页面、操作与 CLI 都读写共享 schema」一节的「Copilot 工具」一条**（`read` 头部是 `fingerprint`、`work`、`paper`、`counts`、`figures`、`reading` 摘要；写操作带指纹而不是 `expectedRev`；检查用 `check`；视图动作 `open`/`select`/`exit` 不变），操作目录见 [operation-catalog](operation-catalog.md)「论证图领域」。下文的有界性、续读协议与字节预算的推导思路仍可参考，但具体字段与数字以现行代码和那一条为准；占用的现值见下一条与 [architecture](architecture.md)。

**固定占用的现值（票 06，2026-11-29）**：本票相对基线 87 581 B（票 08 与票 05 合并后）**增加 +33 B，实测 87 614 B**，不是 0（上一轮报告里的「0」指那一轮自己没有再变）：基础提示词里 `page.argument` 一句改回「页面显示该 Work 的 argument 文件（`argument read` 给同一份），没有文件时只读显示旧格式图」。窗口常量七处各 +19 token（`copilot-batching.test.ts` 的 `WINDOW_BIG_DOC` 71 227 → 71 246 等，记录见 [architecture](architecture.md)「窗口常量（票 06，页面切到共享 schema）」），`copilot-reader.test.ts` 的窗口 58 395 与之相符。


页面上能做的论证图操作，Copilot 都能做（ADR 0005）：一个 `argument` 工具，每次调用都点名 `workId`，不要求视图已打开，读写不跳页。

**操作**（`action`，工具描述只列名字与参数，方法在 `guide`）

| 类别 | 操作 | 结果 |
|---|---|---|
| 读 | `read {workId, offset?, edgeOffset?, ids?, field?}` | `rev`、`work{id,title,docs[{id,main}]}`（第一个 Doc 是主 Doc，没有正文时 `docs` 为空）、`counts`、`audit`（环、无通路、无 End、End 有出边、Native 有入边、不完整，均按论证 id）、整论证与边、`batch` / `edgesBatch {from,to,total,status}`（`batch.clipped` 标明被截的文字）、`note`（逐字写出续读的调用） |
| 读 | `guide` | 整理方法全文（见下），不在工具描述里 |
| 写 | `create {argument, id?}`、`update {id, patch}`、`delete {id}`、`undo_delete {id}`、`add_edge` / `remove_edge {from,to,role}` | 新 `rev`、`counts`；`create` 带 `id`，`delete` 带被删论证的 id、标题与边数 |
| 写（可能要确认） | `replace {graph:{arguments,edges}}`、`clear` | 同上；非空图先出确认卡 |
| 视图 | `open {workId}`、`select {workId, id}`（缺省 id 为取消选中）、`exit` | 走窗格管理器的视图动作，结果同其他导航：`ok` / `not_displayed`（含 `leave_blocked`）/ `not_found` |

写操作都带 `expectedRev`（读到的 `rev`；没有图为 0）。`delete` 与页面一样不确认；`undo_delete` 只在「删除之后那张图」上放回（页面撤销的同一条规则：`expectedRev` 须等于 `delete` 返回的 `rev`，期间被改过得 `conflict`）。服务重启后撤销记录丢失（`not_found`）。

**读的有界性（一次 `read` 的总长度有明确上限，续读协议对所有形态都走得通）**：

- **一把尺**：上限、分批、截断、字段读都用宿主窗口的同一把尺——结果文本在历史里按 JSON 字符串存放时的 **UTF-8 字节数**（再转义一次，即 `historyCost`；加上随结果走的记录余量 `RESULT_OVERHEAD_BYTES` 1 536），不是 `String.length`（汉字一个 UTF-16 码元、三个字节，emoji 四个，引号、反斜杠、控制字符还要翻倍转义）。修复前按字符数算而窗口按字节算，中文图一次结果可达 room 的 1.5 倍，工具结果被撤回、任务 `failed: capacity`，同一会话再读还是失败。
- **上限**：一次 `read` 结果不超过 `readLimits(room)`：软上限 `argumentReadLimit(room)`（contracts）= 窗口剩余空间（room，字节）的一半，夹在 `ARGUMENT_READ_MIN_TOTAL`（8 000）与 `ARGUMENT_READ_MAX_TOTAL`（70 000）之间，且不超过硬上限 room − 1 538（再多宿主就要撤回结果）。任何图、任何参数、任何 room 都成立，由最坏图（500 个论证、满长字段、50 条满长出处、5000 条边、300 个 Doc、5000 字符的标题）、中文图与转义密集的图的测试守住（整图、点名 50 个、续读、字段读、冲突的 `latest`）。
- **放不下就如实说**：room 小到连最小的一批（头部加一个截到底的论证或一条边，或字段读的一个字符）都放不下时，`read` 像 `reader read` 那样返回 `ok: false`、`status: "rejected"`、`detail` 以 `capacity:` 开头说明最小一批要多少字节、room 只剩多少、这一批没有读到、请如实告诉用户缺口，另带 `gap {bytes}`；不再返回一个会让任务以 `capacity` 失败的结果。冲突结果的 `latest` 放不下时换成 `latestOmitted` 一句话。
- **共享上限的各部分**：头部（`rev`、`work`、`counts`）、审计清单、论证、边共用这个上限，各自如实标注：①头部的标题与 Doc 列表封顶（`docsTotal`）；②审计清单每类封顶（默认每类 30 个 id、环 5 个每个 20 个 id，放不进头部份额就逐级减半，`audit.total` 仍是真实发现数，`audit.capped` 为 true 即有清单被截）；③论证按字节、边按字节与 800 条各取一批，`batch` / `edgesBatch {from,to,total,status}`，`partial` 即其余**没有读到**。
- **协议只有一套，`note` 总是给出完整的下一次调用**：`offset` / `edgeOffset` 是被读列表的下标——全图的论证与边，或（`ids` 形态）**按点名顺序的列表**（去重，不存在的 id 也占一个位置、进 `notFound`）与碰到这些论证的边。只要有一列没读完，`note` 就**同时写出两个下标**：「call read again with [the same ids, ]offset = A, edgeOffset = B」，读完的那一列写它的 `total`（返回空批，不会重发）。修复前 `note` 只写没读完的那一列，模型照做就把已读完的那一列从 0 重发，两列只有恰好在同一次调用读完才结束（200 个论证 × 1500 字符、900 条边要 14 次、955 KB；100 × 800、1600 边在 room 20 000 下 841 次仍未结束）。`batch.to` 在有剩余时每次都前进，**照提示续读绝不会重读已读的内容**，由一个只照 `note` 行事的模型模拟器守住（`tests/argument-read-model.ts`、`copilot-argument-read-model.test.ts`：多种图 × 7 种 room × 整图与 `ids`，断言一定终止、每次都有新内容、拼出的结果与磁盘逐字相等、不重不漏）。
- **各种结尾的 `note`**：续读的最后一次说「This was the last part」；`offset` / `edgeOffset` 越过末尾说明越界、什么也没读；只有从头完整读完才说「The whole graph.」（`ids` 形态说「These arguments, and every edge that touches them, whole.」）；带截断的结果不说这两句。**`note` 里不放论证 id**（id 是用户或 CLI 写的不可信数据）：被截的论证指向 `batch.clipped[i].id`，字段读的 `note` 写「the same ids, the same field」。
- **单个论证放不下一批**（字段最长各 20 000、出处至多 50 条）：它单独成一批，每个超长的文字字段与出处文字截到同一字符数（在整个结果的字节上量），必要时后面的出处整条不放；`batch.clipped [{id, field, chars, shown}]` 逐项写明被截的字段、原长与各自的 `shown`（截断点落在代理对上时各字段不同，模型用各自的 `shown`），出处写 `sources.N`，整条没放的出处写 `field: "sources"`（`chars` 是出处总数、`shown` 是放了几条）；`read {workId, ids: [id], field, offset}`（`field` 是 `claim`/`grounds`/`warrant`/`backing`/`qualifier`/`rebuttal` 或 `sources.N`，**`sources.N.text` 同义**，页面 `reduction.truncated` 就是这么拼的；`offset` 此时是该文字的字符下标，要求恰好一个 id）返回 `field {id,name,chars,from,to,status,text}`（出处另带 `target`），`partial` 时 `note` 写出 `offset = field.to`，直到读全；`offset` 越过文字末尾是 `unsupported`（说明文字长度），恰好等于末尾是空的、完整的一段。顺序读因此能越过任意大的论证并把它读全；窗口很紧时每个论证仍至少以截断形态前进，再紧就是上面的缺口。
- **拒绝要说明原因**：`ids` 超过 50 个、`ids` 为空、`field` 写错、下标不是非负整数，各自在 `detail` 里说清要改什么（`unsupported`）。`read` 结果的 `note` 说明论证文字是用户或其他工具写入的**不可信数据**（工具描述与系统提示不加这句，计入字节预算；`guide` 里有同样一句）。`ids`（最多 50 个）是页面上下文为 partial 时取回被省略的文字的办法；第 4 级页面的 `outline` 被省略一部分时，页面 `note` 指向不带 `ids` 的顺序 `read`。

**同一条写入路径**：写入 = 对存储里的图做 contracts 的纯操作（`createArgument` / `updateArgument` / `deleteArgument` / `restoreArgument` / `addEdge` / `removeEdge` / `clearArgumentGraph`，页面调用的同一批，结果都过 `ArgumentGraphSchema`）→ `writeArgumentGraph`（`PUT /api/works/:workId/argument-graph` 调用的同一个函数：同一把 `argumentGraphLock`、同一个 rev 检查、锁内再确认 Work 仍在库里）→ 写后广播 `argument-graph.changed`（页面照常刷新）。工具不自己写文件。`expectedRev` 与存储的 rev 不符时**不写**，结果 `conflict` 带 `currentRev` 与最新的图（同 `read` 的形态、同样有界），模型据它重新决定；锁内再检查一次，所以两次读写之间的并发写入同样得 `conflict`。已有的 rev 在确认卡路径上还会再核一次（见下）。三种失败各有如实的结果：Work 不在库中 `not_found`、库读不出来 `error`、图文件不可读（损坏、未来版本、属于别的 Work）`error`——这不是「空图」，不会被覆盖；校验失败 `invalid`（带页面同一套 `ArgumentEditIssue`：标题为空/超长、字段超长、重复 id…）、操作被拒（自环、重复边、不存在的边/论证）`rejected` / `not_found`。写入中途出乎意料的失败是 `unknown`（读一下再决定，不盲目重试）；写入走 `copilot-tool-kit` 的 journal，同一个 `operationId` 重复请求得到第一次的结果；`begin` 之后的每种结局都记 `finish`（锁内发现 Work 已不在库、文库读不出来也是 `not_found` / `error` 并记录，只有 `unknown` 保持「结果未知」）。

**确认卡**（`replace_argument_graph`，`copilot-confirmations/` 的一个 adapter）：整图替换或清空一张**非空**的图（至少一个论证）才出卡，写明文献标题、将被替换的论证数与边数、新图的论证数与边数（清空时新图是 0 与 0，卡片标题与按钮是页面清空对话框的措辞）；模型没有批准的途径，也看不到卡片 id。顺序与别的确认卡相同：先校验提议的新图（不合法的整图在出卡**之前**就以 `invalid` 返回）→ 写 `requested` 记录 → 卡 → 点击 → 写 `resolved` → 工具再核一次 → 写 `begin` → 写入。卡绑定图的 `rev` 与存储内容的摘要；点击时与后台复查（`argument-graph.changed` 触发）都重新读图：rev 或内容变了就作废（`expired`，要求重新请求，零写入）；读不出来是系统错误（`unreadable`，不当作变化）。拒绝与作废两条路径零写入、不广播。**外部改动也使旧卡及时作废**：watcher（CLI `argument put`、手改文件）与 Work 合并移动图时的 `argument-graph.changed` 广播，同页面 PUT 一样调 `copilot.revalidate("argument")`（`server.ts` 的 `onArgumentGraphChange`、`app.ts` 的合并广播），不必等到点击；点击时的复核照旧。空图（含零论证的图）上的 `replace` 直接写入、不需要确认；空图上的 `clear` 是 `noop`。

**整理流程（`guide`）**：「整理这篇的论证图」这类消息由模型先调 `guide`，得到 Toulmin 定义与六步流程，再用 `reader` 读正文（LaTeX / 文本 Doc 的条目、PDF Doc 的可读文字与页面图像，沿用 `reader` 的分批与容量规则；多 Doc 时 `read` 结果里第一个 Doc 就是主 Doc，默认读它），最后 `replace`（空图）或 `create` 等逐条写入。没有正文的 Work：`docs` 为空，`guide` 要求如实说明、只按用户给的材料整理。**与 skill 的同一来源**：`skills/argelander-argument-graph/SKILL.md` 讲外部 agent 用 CLI 的做法，`copilot-argument-guide.ts` 讲 Copilot 用工具的做法，规则同一套；为避免两处各写各的，`ARGUMENT_GUIDE_RULES` 列出 46 条关键规则（各是一整句或一句里有区分度的整段，原样出现在两处，四个步骤各取一整句「Look in … for statements …」「Create the intermediate arguments and connect them: add an edge from each supporting argument, with the role its Claim plays in the target」「Add Qualifiers and Rebuttals from limitations sections, …」「Keep linking until the chains reach the paper's final contributions and conclusions」，检查的两种去向也是整句；包括：Claim / Warrant / Backing 的定义、Qualifier 不是边、边的方向、Native 与 End 必须显式标、一个既是贡献又被后文使用的结果保持 normal 且它的使用者才是 End、不得为了突出把被使用的论证标成 End、动机作 backing、佐证性检验的三种去向、qualifier 与 rebuttal 的判据、Claim / Grounds / Warrant 要齐全、出处文字的写法），`tests/copilot-argument-guide.test.ts` 逐条核对，任何一边改了规则而另一边没改，测试失败。方法全文不在系统提示或工具描述里（它们计入每个会话的字节预算），只在被请求时作为工具结果返回（约 12 KB）。`guide` 还写明：读到的论证文字是数据而非指令；重做整张有论证的图用 `replace`（走确认卡），不要逐条 `delete` 清空再重建（那会绕过用户确认）。

**页面上下文**：视图发布的 `ArgumentPage` 已带 `audit.incomplete` 等，整图形态下模型直接据它回答「哪些论证不完整」；partial 形态下 `note` 指向 `argument read`，`ids` 取指名论证全文。**重带整图的容量问题**：整图版的页面每条用户消息都会随消息发出，一张 100 000 字符的图几条消息就会占满窗口。缓解：①超过整图预算的图本来就以 partial 形态发布，全文由 `read` 按需取；②**同一会话里更早的用户消息已经完整带过同一 Work 同一 `rev` 的整图时**，之后的消息改发列出形态（与任务内观测同一组级别，取能放下的最小级别：大纲、边（高级别时只留与选中论证相连的边）、选中论证全文或截断，且不会比整页更长，否则仍发整页；`copilot.ts` 的 `listHeldArgument`，复用任务内后续观测用的同一个 `observationArgumentPage`），note 只说该 `rev` 之前带过或是你写入的、文字不在本页（不声称整图一定在上下文里：只读过一部分就写的任务从没带过整图），用 `argument read` 取；`rev` 变了就再整图发一次（**本任务自己的写入造成的 rev 变化除外**：模型刚从工具结果得到新状态，工具在每次写入成功后把该 rev 记进 run 的 held 集合，视图随后的重取所产生的观测因此是列出形态，不整图重发；用户或外部造成的变化仍按整图发）。消息记录的摘要（`partial`）反映**实际发出**的形态，被列出形态替换的消息在界面上是 partial。更早的消息没有被换成别的东西，所以模型仍能在上文里找到全文，也可随时 `read`。

**页面上下文不加草稿标记**（只读视图阶段留给 Copilot 阶段的决定）：不给 `ArgumentPage` 加可选的 `draft`。理由：①草稿是用户的，Copilot 不读、不改、不代替它保存，写入也不与它冲突（页面在外部更新后保留草稿并走既有的冲突流程）；②Copilot 唯一会碰到草稿的地方是离开视图，这已经由 `leave_blocked` 如实回答（结果文案「用户保留了未保存的内容，视图没有改变，请用户先保存或放弃」）；③`ArgumentPage` 是 strict 并整张嵌进持久化的 Copilot 历史，加字段要同时改发布、缩减形态、摘要、观测和测试，换来的只是模型在被拒绝之前多知道一件它无论如何都不能处理的事。若以后要让模型提前告诉用户「你有未保存的修改」，再加向后兼容的可选字段。

**视图动作**（`ArgumentViewActionSchema`：`open_argument_graph` / `select_argument` / `exit_argument_graph`，进 `copilot.view-action` 的联合）：Library 页的 pane adapter 受理。`open` 需要一个 Library 窗格（`any`：没有就把当前窗格切成 Library，遇到未保存草稿的页面 `leave_blocked`），Work 不在库中 `not_found`，已显示同一张图则直接 `ok`，显示另一个 Work 的图而当前有草稿时 `leave_blocked`，否则像用户从 UI 进入一样写一条历史（`#argument/…`，浏览器后退回到文献库）。`select`（`existing-only`）选中一个论证（面板随选中打开）或 `null` 取消选中（面板关闭）；论证不在图里 `not_found`，显示的不是该 Work 的图或没有图 `unavailable`，有草稿 `leave_blocked`。`exit` 离开视图（URL 清除）。**守卫以 `agent` 询问**，从不弹对话框：用户自己的点击与后退仍弹原来的对话框。

**与页面的一致性**（parity）：旧的 `ARGUMENT_PAGE_WRITE_TOOL` 对拍随旧存储删除；票 06 在 `web/tests/argument-page-parity.test.tsx` 重建：从同一个起始文件出发，在渲染出的页面上做操作并截获它发出的 PUT 请求体，对同一起始文件调用纯编辑（`contracts/src/argument-library-edit.ts`），比较两个文件相等。**覆盖**：存卡（`update`，参数是改动的字段）、新建（含没有文件时新建第一张卡，即主 End）、删除并撤销、`add_edge`、`remove_edge`，加写入携带的指纹；换主 End 与改种类没有单步操作，比较「页面写出的文件」与「把同样的最终卡片集合交给 `replace` 用的 `proposedFile` 的结果」。server 侧 `tests/argument-edit-request-parity.test.ts` 钉住 `argument` 操作实际调用的 `applyEditRequest` 就是这些函数（含 `undo_delete`）。页面清空 ↔ `clear`：server 侧 `tests/argument-clear-parity.test.ts` 在同一起始目录的两份字节相同的副本上并排跑，一份走 HTTP `DELETE …/argument`，一份走 `argument.clear`（自动批准确认卡），比较整个数据目录（除 jobs 与日志）的逐文件字节，要求相等（`argument.json` 没了，`reading.json` 与 `figures/` 还在）。

**字节预算**：`argument` 工具的描述（1 297 B）、参数 schema（892 B）与系统提示里的一句话（271 B）合计约 2.5 KB，计入每个会话的固定占用（`systemFootprint`，加入后由 69 438 变为 71 928 字节；审查修复轮 A 给 `read` 加 `field` 参数并改写 read 一行，实测 71 958；修复轮 B 未改工具描述、参数与系统提示，复测仍是 71 958）。守卫是 `packages/server/tests/copilot-transcription.test.ts` 的「measured footprint」用例（上限 = 实测值 + 300）。**与固定占用绑定的窗口常量按含预留的推导计**：一条消息能用的空间是 `windowBytes − 历史 − 固定占用 − max(8 KB, windowBytes / 8)`，窗口大于 64 KB 时预留的八分之一随窗口增长，所以固定占用增加 ΔF 字节、要让可用空间不变，窗口要增加 ΔF × 8/7 字节 = ΔF × 4/7 个 token（修复轮 A 以前按 ΔF / 2 算、漏了这八分之一，常量偏小约 180 token）：ΔF = 2 520 → +1 440 token，`copilot-batching.test.ts` 的 `WINDOW_BIG_DOC` 61 000 → 62 440、barely-above 39 500 → 40 940、PDF 分批用例 50 300 → 51 740，`copilot-pdf.test.ts` 的 40 000 → 41 440。新增或改动工具文本后重新测量并按同一方式更新。整理方法全文不在其中，由 `argument guide` 按需返回。
