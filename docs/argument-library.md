# 论证库：成员、链接清单、`library.json` 与引用计数

状态：已实施（2026-11-29 数据层与操作，2026-11-30 页面）。词汇见 [CONTEXT](../CONTEXT.md)「论证」（Argument Library、Audit Note、Short），取舍见 [ADR 0016](adr/0016-sci-skills-upstream-method.md)、[ADR 0017](adr/0017-argument-graph-shared-schema.md)，数据保护见 [contracts](contracts.md)「与 sci-skills 对齐」第一、三、七款（含 2026-11-29 局部修订）。文献文件夹里的 `argument.json` / `reading.json` 的存取见 [argument-graph](argument-graph.md)「共享 schema 的新机制」；本页只写**库级**的东西：谁是成员、成员之间怎么连、`library.json` 怎么来、它旧了怎么看出来、有多少地方引用了某个成员的卡片。页面（票 09）、Short 与校准的专门操作不在本票：它们只被监视与列出文件名。

## 一个 Project 一个论证库

论证库就是 `<dataDir>/argument-library/` 这一个目录，不另设「库」对象，所以每个 Project 至多一个。目录里：

| 条目 | 谁写 | 工作台怎么对待 |
|---|---|---|
| `<文件夹名>/`（`argument.json`、`reading.json`、`figures/`） | `read-a-paper`、页面、`argument` 操作 | 存取见 [argument-graph](argument-graph.md)；文件夹名由引用键得出（[argument-graph](argument-graph.md) 的「文件夹命名」） |
| **`links.json`**（链接清单） | 用户或 agent，经下列操作或直接写文件 | 读写见下 |
| `library.json` | `library.mjs merge`（`rebuild` 或 agent 直接运行脚本） | 只读；`rebuild` 经运行器重建 |
| `shorts/`、`writing/` | 研究技能 | 只监视、列出文件名，不读不写 |

**链接清单的位置与名字：`argument-library/links.json`。** 理由：随包脚本运行器要求链接清单是论证库目录里的普通文件、其 `papers[].dir` 解析后也落在该目录内（票 03 的规则）；`links.json` 以 `.json` 结尾，而 `encodeCiteKeyForFolder` 拒绝一切以 `.json` 结尾的名字作文件夹名，所以它不会与任何文献文件夹重名，也不与 `library.json`、`shorts`、`writing` 冲突；票 04 的监视认文献文件夹靠「名字能解码成引用键」，`links.json` 解不出，所以不会被当成文献文件夹，它自己的变化走 `argument-library.changed` 的 `links` 部分。上游文档没有规定这个文件的名字（`merging.md` 只说「一个你写的 JSON 文件」），`skills/argelander-run-research-scripts` 的示例用的也是 `links.json`。

**格式就是上游的链接清单**（`sci-skills/skills/build-argument-library/merging.md`）：

```json
{
  "papers": [ { "key": "lee2024", "dir": "lee2024", "label": "Lee et al. 2024", "year": 2024 } ],
  "links":  [ { "from": { "paper": "smith2021", "card": "e-width" }, "to": { "paper": "lee2024", "card": "n-width" }, "role": "grounds" } ],
  "notes":  [ { "paper": "lee2024", "card": "n-width", "note": "Cites Smith et al. 2021 for ..." } ]
}
```

- **成员** = `papers` 的一项：`key` 是 Work 的引用键（与 Work 的对应靠 `cite_key === key`；Work 被合并掉或删除后，成员仍在清单里，读时标出「没有 Work 带这个键」`workState: "none"`；文献库本身读不了时标 `workState: "unreadable"`，那是「不知道」，不是「没有」，`workId` 为 `null` 不能当作后者）；`dir` 是 `argumentFolderName(key)`（相对清单所在目录）；`label`、`year` 可省，省了就是上游的默认（键；`reading.json` 里的年份）。
- **`dir` 是读、检查、合并的同一个文件夹。** 过期判断、`library check` 与 `library merge` 都按各成员的 `papers[].dir` 找文件夹（不是按引用键推出的文件夹名；手写清单可以让 `dir` 指到库内别的文件夹）。`dir` 须是相对路径、不含 `..`、解析后落在论证库目录内，且从库往下的路径里没有符号链接，`argument.json`、`reading.json` 也不是符号链接（core `memberFolderProblem`；比运行器的合并护栏——解析后落在库内的链接也放行——更严一档）。`argument.json`、`reading.json` 存在时还必须是**普通文件**：管道（FIFO）、套接字、设备、文件夹一律不合格，且**不被打开**（打开 FIFO 读会无限阻塞整个进程），也先于 `library check` 进程被拦下（不必等运行器超时）。不合格的成员 `read` 与 `rebuild` **一致地**列出：`dir` 的问题是 `dir_outside_library`，文件不是普通文件是 `not_regular_file`，都说明具体原因，其余成员照常合并，不会因它让整次重建被运行器拒绝；改好 `dir` 后重建即可。
- 成员是**用户显式选定**的：`add_member` 一次一个 Work；不会把「有论证图的全部 Work」自动当作成员（CONTEXT）。
- 工作台读写时**原样保留**清单里的未知键（顶层、成员、连接、连接的端点、记录都是）：`read` 给出的连接与记录带着它们，原样传回 `write_links` / `write_notes` 被接受，文件字节不变（schema 对这三种项是透传的，不是严格的）；这两个写操作永远不动 `papers`。**例外：键名恰为 `__proto__`**——工具层的 schema 保不住这种键，所以当要被整体替换的 `links`（或 `notes`）里任何位置有它时，`write_links`（`write_notes`）以 `invalid` 如实拒绝、不写，请手改文件；不替换那一部分的写（如 `add_member`）照常保留它。写入是上游同样的文本（`JSON.stringify(v, null, 2)` 加换行），先以**排他创建**（`wx`）写同目录的点开头临时文件再改名（该名字已被占用，包括预置的符号链接，则不跟随写入，如实报错）；写出的字节与原文件相同则不写。
- **论证库目录本身是符号链接时（现状，行为不改）：** 运行器的合并护栏拒绝（`merge` 不读也不写链接之外），而清单（`links.json`）的读写会跟随该链接；`memberFolderProblem` 另用 realpath 比较，成员文件夹不得解析到库外。
- `links.json` 本身是符号链接时（现状，与票 04 对 `argument.json` 一致）：读按链接指向的内容读；写用同目录临时文件改名，把链接换成一个普通文件，链接的目标不动。
- `add_member` 对键的比较是字符串精确的：与已有成员只差大小写的键（两个 Work 的引用键只差大小写）被当作**另一个**成员加入，不算 `noop`。在区分大小写的文件系统上它们是两个文件夹；在不区分的文件系统上两者指向同一个文件夹，合并出两份相同内容。这是现行为，未做裁决。
- 清单读不出、不是 JSON、没有可用的 `papers`/`links`/`notes` 时，读如实报告（`linkList.state: "invalid"`，原因类别 `unreadable` / `not_json` / `shape` 与问题清单）；**任何写都拒绝**（`error`），不重置、不修复、不覆盖。
- 成员的 `key` 原样存储，哪怕上游脚本的 `KEY` 规则（`^[A-Za-z0-9._-]+$`）暂不接受它（含 `&`、`+`、非 ASCII 字母的引用键）：这样的键让上游的 `check` 与 `merge` 拒绝整份清单里的该项，所以见下文「重建」。

## 操作（`argument_library` 领域）

目录条目在 `packages/contracts/src/argument-library-catalog.ts`，参数与答案在 `argument-library-ops.ts`；Copilot 工具 `argument_library`、CLI `argelanderspace argument_library <名>` 与 `POST /api/operations/run` 都是它们的派生，共用 `packages/server/src/argument-library-operations.ts`。CLI 无工作台时在本进程里运行（同一套函数、自己的锁），有工作台时交给它；两条路径的 stdout 与退出码一致（测试逐字节比对）。

| 操作 | effect | 确认 | 做什么 |
|---|---|---|---|
| `read` | read | none | 成员（Work 与 `workState`、是否在 `library.json`、没进去的原因）、连接、Audit Note、`library.json` 的状态、统计、`shorts/` 与 `writing/` 下的文件（相对路径，如 `labels/Key.json`，至多三层、500 个，只列普通文件；读不了的那个文件夹列在 `unreadableFolders`，不当作空；文件夹本身或论证库文件夹是符号链接也算读不了，列表与文件路由一样不跟随；列表不全〔多于 500 个、或在三层以下〕的列在 `truncatedFolders`）、`links.json` 的指纹。**`library.json` 的 `version` 不认识时不解析它**（值不是 `1` 也不缺失：`2`、`"1"`、`null`、`[1]`、`0` 都是）：每个成员的 `inLibrary` 是 `null`（不知道，与「不存在」「读不了」同一口径）、统计的 `inLibrary`、`cards`、`edges`、`crossEdges` 为 `null`，`library` 状态是 `unknown`＋`problem: "unknown_version"`＋`version`（原值）；`links` 与 `notes` 的数目来自 `links.json`，照旧 |
| `add_member` `{workId, label?, year?, expectedFingerprint}` | write | none | Work 的引用键加入 `papers`；已是成员则 `noop` |
| `remove_member` `{key, expectedFingerprint}` | write | **card** | 成员连同它的连接与 Audit Note 移出清单；卡上写明会有几处引用失效 |
| `write_links` `{links, expectedFingerprint}` | write | none | 整体替换 `links`；两端必须是成员且不在同一篇 |
| `write_notes` `{notes, expectedFingerprint}` | write | none | 整体替换 `notes`；`paper` 必须是成员 |
| `rebuild` | write | none | 调随包 `library merge` 重建 `library.json` |
| `card` `{id}` / `uses` `{id}` | read | none | 随包 `library card` / `library uses` 的输出，`id` 是 `<key>:<card id>` |
| `references` `{id}` | read | none | 引用计数，`id` 是键或 `<key>:<card id>` |

**并发检查**：清单的四个写操作都要带 `expectedFingerprint`——`read` 给出的 `links.json` 字节的 SHA-256（没有文件时 `null`）；与现在的内容不符返回 `conflict`（带当前指纹）、零写入。同进程的写在论证库锁里串行（与 `library merge`、页面的 `argument.json` 写入同一把锁）；跨进程同时写同一个清单不支持（I013），外部 agent 直接改文件等同用户手改磁盘（契约第三款）。

**哪些要确认卡，以及为什么**：只有 `remove_member`。它让清单丢掉成员的连接与 Audit Note（那是用户的判断，重建不回来），并使提案与 Paper 里对它的卡片的引用悬空，而这两样都不能由输入重建。`write_links` / `write_notes` 虽然整体替换，但调用方必须带着刚读到的指纹，它改的只是清单里的判断，不涉及清单之外的任何文件，所以不设卡；如果用户希望「覆盖非空清单」也要卡，加一个条件确认即可（`conditional` 的先例是 `argument.replace`），本票没有这样定。`rebuild` 只是用输入重写 `library.json`，与票 03 对 `library merge` 的补定（e）一致，不设卡。

**确认卡的内容与绑定**：卡片种类 `argument_library_remove_member`（contracts `copilot.ts`；服务端 `copilot-confirmations/argument-library-remove.ts`；页面 `copilot/confirmations/argument-library-remove.tsx`）。卡上有成员的标签与 Work、将随之移出的连接数与 Audit Note 数、**引用计数**（`known` 与 `unknown`：有文件读不了时写「至少 N 处，另有 M 个文件读不了」，从不写成 0）。`objectDigest` 绑定 `links.json` 的指纹、引用计数（含各文件的计数）与卡上展示的 **Work 本身**（id 与标题；`impactDigest` 绑定）。所以卡显示后该 Work 改了引用键（成员随之找不到它）或标题，卡作废（`changed` / `expired`）。卡上的 Work：文献库读不了时 `work: null` 加 `workUnknown: true`，写作「文献：不知道」，不写成「没有这个 Work」。批准前、点击时的检查（Copilot 的卡 `check`，CLI 卡通道的 `recheck`，共用 `removalStillHolds`）区分三种：**没变**——放行；**变了**——链接清单不在了、指纹变了、成员已不在其中，或引用数（含 `known`、`unknown` 与各文件的计数）变了，或卡上写着文献库读不了而现在读得了：Copilot `changed`、CLI `expired`，什么都没移除；**读不了**——链接清单读不了或不合格式、文献库读不了而卡上写的是已知的 Work：这是系统错误，Copilot 给 `{ error }`（页面显示「确认时的检查无法读取…」，不当作用户的改动），CLI 答 `error`，同样什么都没移除。提案或 Paper 文件读不了、或读不了的又能读了，改变的是卡上告知的 `unknown` 数与文件列表，所以算「变了」，不是读不了。经 CLI 时卡片出现在运行中的工作台里（退出码 3 拒绝、4 中断、130 Ctrl-C，工作台未运行 `workbench_required`，见 [operation-catalog](operation-catalog.md)「确认卡」）。

## 重建 `library.json`

`rebuild` 的步骤（`rebuildLibrary`）：读清单 → 对每个成员逐个运行 `library check <成员文件夹>`（经 `sci run-script` 的运行器，随包脚本，读检查的护栏同 `sci`）→ 通过的成员进入合并；**不通过的不进 `library.json`，逐条列出原因**（脚本自己的 `error:` 行，去掉论证库文件夹的绝对路径前缀；脚本打印的是运行器交给它的真实路径〔符号链接已解析〕，所以前缀按这个拼写剥，Project 文件夹经符号链接进入时也不漏本机路径）→ 只涉及留下的成员的连接与 Audit Note 照常合并，涉及被排除成员的不合并，数目如实报告（`droppedLinks`、`droppedNotes`）→ 经 `sci run-script-write` 运行 `library merge`。脚本对输入是「全部合格才写」，所以有被排除的成员时，合并的输入是同目录里的一个**点开头的临时清单**（`.links.json.rebuild.<16 位十六进制随机数>.json`，以独占方式创建、权限 0600，保证 `dir` 的相对含义不变，用完删除，不会被监视当作文献文件夹）；**没有任何要排除的就直接把真正的 `links.json` 交给脚本**，所以输出与直接运行随包脚本逐字节相同（测试以两种方式钉住：无排除时与脚本对同一清单的输出比对，有排除时与脚本对一份手工过滤的清单的输出比对）。写入在运行器里原子（临时输出改名，运行器自己加论证库锁），不自动重建，也不因读而重建。

**成员校验的五种「没进来」**（`read` 的 `members[].leftOut.reason`；`read` 与 `rebuild` 的判断是同一个，一个成员不会在 `read` 里「只差重建」而在 `rebuild` 里被排除，反之亦然）：

- `dir_outside_library`：成员的 `dir` 不合格（见上文），说明为具体原因。先于其余各项判断。
- `not_regular_file`：成员的 `argument.json` 或 `reading.json` 是管道、套接字、设备或文件夹（见上文）：不打开、不起 `check`，其余成员照常合并。

- `check_failed`：`library check` 不通过，`problems` 是脚本的逐条原因（缺 `reading.json`、不合 schema、有环而没有 Audit Note 点名……）。
- `upstream_key_rule`：成员的引用键不满足上游 `KEY` 规则（含 `&`、`+`、非 ASCII 字母），说明为「上游 key 规则暂不接受」。**不绕过、不改随包脚本**（契约第七款；Q7 的代价就是上游要放宽字符集）：这样的成员留在清单里、读时如实报告、重建时被排除；上游放宽后（随包副本换成新提交）无需改动数据，重建即可。
- `not_rebuilt`：通过检查，只是 `library.json` 是在它加入之前做的（或还没有 `library.json`）。
- `check_unavailable`：没有随包脚本，或检查的调用被运行器拒绝（`detail` 说明），不能判断。`rebuild` 不合并这样的成员，`read` 同样把它算作排除（不报成「成员缺失」）。

## `library.json` 是否过期

`read` 的 `library` 字段：`absent`（还没有）、`current`、`stale`（带 `reasons`）、`unknown`（有输入读不了，不能下结论，`unreadable` 列出）、`unreadable`（`library.json` 自己读不了）。`library.json` 的 `version` 不认识（缺失算认识，其余不是 `1` 的都不认识）时同样是 `unknown`，但此外**根本不解析它**：成员是否在其中、卡片数、边数都不知道（`null`），不比较输入，不报 `current`。**不重建、不写任何东西。**

**做法：用内容比对，不用修改时间，也不记录输入摘要。** 理由：mtime 会在内容不变时变（复制、检出、同步），也会在内容变了时不变（恢复备份）；`library.json` 可能是 agent 直接运行随包脚本做的，没有「当时输入的摘要」可比；而 `merge` 的输出形状是 `merging.md` 写明的——每篇的卡片原样、id 加 `<key>:` 前缀，加 `references`、`audit`，边与 `cross` 标记，成员条目与身份。所以把 `library.json` 的内容与现在的输入从输入出发逐项比较（core `argument-library/library-state.ts` 的 `compareLibrary`，纯函数）：成员条目（`dir`、`label`、`year`）、身份（标题、作者、doi、arxiv、bibcode）、卡片与图表、成员内部的边、参考条目与 Audit Note（该文献自己的，再接链接清单的）、跨文献连接的集合；清单里新增的成员（`member_missing`）、`library.json` 里已不在清单的成员（`member_removed`）、被排除的成员仍留在 `library.json` 里（算 `member_removed`）。`reasons` 点名哪个成员的哪一部分变了（`member_changed` 的 `what`：`entry`/`identity`/`arguments`/`figures`/`edges`/`references`/`audit`）、`links_changed`。

Audit Note 的比较是**精确**的：一张卡在 `library.json` 里的 Audit Note 必须恰好是输入给出的（该文献自己的——同一张卡在一条记录的 `cards` 里写两遍则 `merge` 写两遍，期望值也算两遍——再接链接清单的，按顺序），再接 `merge` 为跨文献环追加的那一条环说明。环说明**不靠文字前缀放行，而是算出来逐条相等比较**：core 的 `cycleNotes` 按 `library.json` 自己的边（含跨文献边）复算 `merge` 的做法——强连通分量（多于一张卡，或有自环）且其中有一条跨文献边，成员 id 排序，该分量每张卡恰得一条 `Circular dependency across papers, through: <ids>.`（一张卡只属于一个分量，所以不涉及发现顺序）；每张卡的 Audit Note 必须与期望值逐条相等，不多不少。所以用户或 agent 写了一条以该前缀开头的普通记录后又删掉、手改 `library.json` 加/删/改/重复环说明，都是 `stale`；真环仍是 `current`。每个成员读的是它自己的 `dir` 文件夹（同上）。`library.json` 的 `version` 不是 1（缺省不算一个值）时内容不能与重建结果比较，报 `unknown`（`problem: "unknown_version"`，带 `version`），不报 `current`。

**比较从输入出发，不是逐项双向比较**：它问「输入要求的内容是否都在 `library.json` 里、且与 `merge` 写出的一样」，不反过来问「`library.json` 里还有没有别的」。`library.json` 里**多出来的**、不属于任何被比较成员的内容——非成员的卡片或图表、`cross: false` 的额外边、卡片或成员条目上多余的字段、顶层多余的键——不参与判断（它们只可能来自手改生成文件；一条多出来的边若让 `library.json` 自己的边多出一个环，该环的说明仍按上文复算要求）。同样不参与的还有成员与连接的**顺序**：只调换 `papers` 或 `links` 的先后仍算 `current`；而一张卡自己的 Audit Note 的先后是读者看到的，按顺序比较。

不比较的：指向已不存在的卡片的连接或记录（`merge` 运行时会报告）。**这个比较与脚本的输出形状绑在一起**：上游改了形状会让所有库变成「过期」（假阳性，安全方向）；测试用真脚本的输出钉住它（刚重建 → `current`；改论证、改身份、改 Audit Note、改连接、增删成员 → 各自 `stale` 并点名），并验证只改 mtime 不改内容仍是 `current`。

## 引用计数

给定一个键或 `<键>:<卡片 id>`，数出 Project 根下引用它的处数（core `argument-library/references.ts`：纯函数 `countInProposal`、`countInPaperArgument` 加读取层 `readReferenceCount`）。**口径**：

- 范围：`proposals/<名>/round-N.json`（逐个，只认这个文件名形式）与 `papers/<paper>/argument.json`。进度记录（`round-N.progress.md`）、`table.md`、各 Version 不计。
- 提案：`kind: "library"` 的卡片，其 `id` 点名目标，每张一处；以及任何文本里**反引号**中的 `<键>:<卡片 id>`，每次出现一处（库卡片自己的 `id` 字段不重复数）。反引号里的形状对齐上游脚本：提案是 `proposal.mjs` 的 `CARD_REF`，Paper 是 `paper-argument.mjs` 的 `LIBRARY_REF`——反引号内不含空白，`<卡片 id>` 以 `//` 开头的（网址）不算，Paper 一侧还排除以 `/` 开头的；与上游不同只在键的部分：上游是 `[A-Za-z0-9._-]+`，这里是除空白、反引号与 `:` 外的任意字符，所以含 `&`、`+`、非 ASCII 字母的键也能数到。
- Paper 论证图：每个 `grounds[].source` 点名目标算一处，每个 `sources` 条目点名目标算一处，文本里反引号中的 `<键>:<卡片 id>` 每次一处。同一张卡片在两处被点名就是两处。
- 目标是键时数该成员的所有卡片（名字以 `<键>:` 开头）；是卡片时要求整个名字相等。名字按**字符串**比较，不由键构造正则，所以含 `&`、`+`、非 ASCII 字母的键与别的键一样可靠；`Smith2021b:x` 不算 `Smith2021` 的引用。
- **读不了的文件计为「未知」，不是 0**：读失败、不是 JSON、不具备该文件类的形状（提案要有 `cards` 数组，Paper 图要有 `arguments` 数组）、版本不是 1、符号链接（不跟随；包括顶层的 `proposals/`、`papers/` 本身是链接）、名字像 `round-N.json` / `argument.json` 却不是普通文件（文件夹、FIFO；不打开），都给 `count: null` 与原因（`unreadable`/`not_json`/`bad_shape`/`unknown_version`/`symbolic_link`/`not_regular_file`/`too_large`，以及扫描没做完时的 `too_slow`/`scan_failed`，见下）；结果是 `{known, unknown, files}`，真实数目至少是 `known`。目录读不了同样记一项未知。`files` 只列计数非 0 或未知的文件。
- **读取上限**：一个提案或 Paper 文件超过 **32 MB**（core `REFERENCE_FILE_MAX_BYTES`；真实的 `round-N.json`、`argument.json` 远小于它）不读入内存：`readRegularFile` 在读之前用打开的句柄的 `fstat` 大小判断，超限抛 `ETOOBIG`，计为未知、原因 `too_large`，从不当 0；读的过程中涨过上限同样算。工作台自己写的 `argument.json`、`reading.json`、`links.json`、`library.json` 各有读取上限，见下文「工作台自写文件的读取上限」。
- **做法：异步、缓存、有总时间上限**（票 19；core `argument-library/reference-scan.ts` 与 worker 文件 `reference-scan-worker.js`）。确认卡的出卡、卡上每次点击的复核、待决卡随变化的复查、`argument_library.references`、页面的移出与影响对话框都经这条异步路径数；数的**口径与结果和同步实现逐项相同**（`known`/`unknown`、每个被跳过文件的点名与原因、「至少 N」的三态；同步的 `readReferenceCount`、`readReferenceProfile` 仍在，供不经工作台、在本进程内执行的路径和测试作参照，答复不变）。
  - **不占事件循环**：列目录与每个文件的 `lstat`（大小、mtime、ctime、inode、设备）在事件循环里按约 10 ms 一片、片间让出；文件的读取、解析与遍历在**一个 worker 线程**里做（一次扫描一个；文件内读取守卫与 `readRegularFile` 相同：`lstat` 后不跟随链接、非普通文件不打开、非阻塞打开后再问句柄、在句柄上按大小判上限），worker 每读完一个文件就把它的结果（只含可能是卡名的字符串及次数）交回。主线程从不持有文件正文与解析树，内存随单个最大文件而不是总量涨。
  - **按文件的戳缓存，只在内存**：一个文件的结果按（大小、mtimeNs、ctimeNs、inode、设备）记住，戳不变才复用，所以点击时的复核仍是「点击那一刻的文件」的数；戳变了（内容改了、只改 mtime、换了 inode）就重读，删了的不再出现，新增的读一次。刚写的文件（最新时间离扫描开始不足 2 s）**不缓存**（同一时钟刻度内的改写会保持同一个戳）。缓存有上限（**2 万个文件**、合计 100 万个卡名，先进先出：一个 2 万个文件的 Project 第二次扫描一个也不重读；100 万个卡名按每条约 100 字节估计，最坏不到约 100 MB），**随进程存活、键是文件戳、各工作台实例共用**（它只是「这个文件现在是什么」的记忆，谁问都一样），不落盘，进程退出即清。
  - **并发的复查共用扫描**：同一工作台、同一 Project 同时至多一次在跑、一次在等；先到的得到在跑的，其余得到那次等着的，它在调用之后才开始，所以答案不会比问题更旧。
  - **按工作台实例管理**：在跑的 worker、关闭计数与上面的共用槽属于一个 `ReferenceScanScope`（core `createReferenceScanScope()`；`createServer` 为自己建一个，经 `createApp({ referenceScans })` 交给论证库的各条路径，关闭时只 `stopReferenceScans(scope)` 它自己的）。同进程里关闭一个工作台只让它自己在途的扫描成为 `scan_failed`，另一个工作台的扫描照常完成；不传 scope 的调用（一次性的 CLI 进程、测试）用进程的默认 scope。
  - **一个坏文件不拖累后面的文件**：worker 对每个文件整体包了 try/catch，遍历用显式栈（不递归），嵌套几十万层的文件也不会让栈溢出；万一仍失败，只有那一个文件记为 `unreadable`，其余照常处理。同步实现同样不抛。
  - **点击时扫描没做完不是「变了」**：确认卡/确认框复核时，若数目因扫描没做完（`too_slow`/`scan_failed`）而与出卡时不同，复核答「系统问题」——check 返回 `{ error }`、操作答 error、零写入、卡不作废，文案说「引用的统计没有做完，不知道卡还对不对」；只有扫描完成且数目确实不同才是 `expired`。出卡时就是「至少 N」而复核时数目相同，照常可批准。与「链接清单读不了」同一口径（`replace`/`clear` 的卡、`remove_member` 的卡与页面的移出确认同此）。
- **总时间上限 20 s**：超时则结束 worker，没读到的文件记为未知、原因 `too_slow`（「不知道：扫描太久」，计入 `unknown`），已读到的保留并进缓存，下次扫描接着走；绝不把部分数目当确数。worker 起不来或中途失败、或工作台正在关闭，没读到的文件记为未知、原因 `scan_failed`。关闭工作台时 worker 立即结束，等待中的扫描随之返回，不挂住进程。随包的 `reference-scan-worker.js` 在 `dist/` 里与 `bin.js` 并列（`copy-assets.mjs`；缺了则每个文件都是 `scan_failed`）。
  - 在审查那个夹具（2000 个约 100 KB 的提案加一个约 30 MB 的 Paper，共约 200 MB）上：同步实现单次占用事件循环约 1.97 s；异步首次扫描事件循环最大延迟 22–34 ms（总耗时约 2.3–3.2 s），文件都没变时再扫一次约 60–90 ms、最大延迟约 10 ms；进程峰值 RSS 约 490–510 MB（同步实现测得约 344 MB）——单个 30 MB Paper 的 JSON 解析在 worker 里仍要几百 MB 的堆，缓存另占，所以内存没有因此变小，变的是它不再与总量成线性、也不再在事件循环里出现。
- **Work 合并时的影响说明仍是同步的**：合并说明里「被吸收的键的文件夹留着，它的卡被多少处引用」（core `merge.ts` `impactOf`，经 `citationStandingAt`）用的是**同步**的全量扫描，不走缓存也不走 worker：合并发生在 `LibraryStore` 保存之后的同步段里（`add-manual`、`build`，调用方是同步的，包括以 CLI 进程运行的路径），一个 Work 合并只算一次；一个很大的 Project 上它会在合并那一刻占住事件循环，数的口径与结果和异步路径逐项相同（同一份提取代码）。现在同步实现的调用方只有这条合并说明与不经工作台的测试参照。
- **不论是否成员都数**：引用名字里的是键，不是成员身份；不在链接清单里的键同样被数（确认卡据此如实告知）。**ghost**：名字里的卡 id 本来就不在该成员的图里的引用，也被计为「会失效」（偏多的方向，保持）。

这是论证图页面的失效告知（重读文献、改种类、删卡前）、合并 Work 与文献仓取入时的告知，以及 `remove_member` 的卡共用的读取层：它们自己决定怎么措辞，数在这里数。

## 工作台自写文件的读取上限

工作台自己写、外部写入也可能出现的文件，读取都经 `readRegularFile(file, maxBytes, …)`：在**打开的句柄**上先看大小，超限就不读（一个 1 GiB 的稀疏文件也是毫秒级返回，内存不动）。上限集中在 contracts `ARGUMENT_LIBRARY_READ_LIMITS`（Paper 的 `argument.json` 沿用 `PAPER_LIMITS.argumentMaxBytes`，同为 16 MiB）。**超限是「读不了」的一个明确类别**（`too_large`，带文件名与上限，不带本机路径）：不当作不存在、不当作空、不当作 0，与不存在、坏 JSON、符号链接（不是普通文件时的 `ENOTREGULAR`）、FIFO 各自区分。凡对「读不了」拒绝写入的规则，对超限同样适用：零写入，文件字节与 mtime 不变。

| 文件 | 上限 | 超限时 | 用户看到 |
|---|---|---|---|
| Work 的 `argument.json`（`readBytes`） | 16 MiB | `ArgumentLibraryFileError`（`kind: "corrupt"`，`problem: {reason: "too_large", file, limit}`），与既有的「读不了」同一处置：读、写、清空、重命名后的写都抛出，**不当作「没有图」**，写入一律拒绝且零写入 | 页面：`GET/PUT /api/works/:id/argument` 答 500 `argument file is unreadable (corrupt)`，另带 `reason: "too_large"`、`file`、`limit_bytes`，页面进入「论证图文件读不了」状态；Copilot：「Work 的论证文件夹里有文件超过 16 MiB 读取上限、没读，不是空图，没有改动，告诉用户」；CLI 的论证命令经同一操作目录，口径相同 |
| Work 的 `reading.json` | 16 MiB | 读文件夹时 `reading` 为 `unreadable`＋`code: "ETOOBIG"`（没有指纹）；`argument.json` 照常读；写 `reading.json`、重命名后同写两个文件，都像「读不了」一样拒绝 | 页面与 Copilot 把阅读记录当作读不了（既有措辞），写入被拒 |
| 论证库成员的两个文件 | 同上 | 成员的输入读不了：`library.json` 的比较给 `unknown`（`unreadable` 点名该成员），不算 `current`；`memberFolderProblem` 另在送给随包脚本的 `check`/`merge` 之前就把超限的成员排除（原因 `too_large`，自己的一类，文字点名文件与上限，不借用 `not_regular_file`；rebuild 的摘要写「key: too_large」），因为脚本会整份读 | 成员行「被排除」并点名；`library` 状态 `unknown` |
| `links.json` | 8 MiB | `readLinkList` 答 `invalid`＋`reason: "too_large"`，问题文字「links.json is over the 8 MiB limit and was not read」；读这份清单的答复里 `stats.members`、`inLibrary`、`leftOut`、`links`、`notes` 为 `null`（不知道，不是 0；页面不显示数目，「加入成员」「重建」「建论证库」按钮禁用并说明原因），没有指纹；`writeLinkList` 答 `unusable`，文件不动，任何指纹都拒 | 页面与操作按「链接清单读不了、不可写」处理（既有的 `links.json could not be read` 同一条路径），不说「没有清单」 |
| `library.json`（论证库的） | 64 MiB | `readLibraryJson` 答 `unreadable`＋`reason: "too_large"`；既不是 `absent`，也不是 `stale`/`current`；`library card`/`uses` 答「library.json is over the 64 MiB read limit and was not read」 | 论证库页的横幅「library.json 超过 64 MiB 上限，没有读取：不画论证库，也不知道它是否最新」 |
| 旧格式图文件（`argument-graphs/<id>.json`，只读） | 16 MiB | `loadArgumentGraph` 抛 `ArgumentGraphFileError`（`corrupt`，`problem: {reason: "too_large", file, limit}`），不当作空图；不改写；`read_legacy` 与页面的旧图路由都点名文件与上限 | 旧图读不了的既有页面状态 |
| Work 合并时拷贝的 `argument.json`、`reading.json`、`figures/` 里的文件；**文献仓加入/预览**读的同样三类（一份 `figures/` 的上限、合并的、文献仓的、`/figure` 路由的是同一个常量 `ARGUMENT_LIBRARY_READ_LIMITS.figureBytes`） | 16 MiB、16 MiB、25 MiB | 该文件「读不了」：合并说明报 `absorbed_unreadable`（`code: ETOOBIG`），什么都不拷、不移动，幸存者的文件夹不动（Work 的合并本身照常完成）。**文献仓**的加入与预览：整次拒绝，类别 `too_large`（不是 `invalid`），`item.path` 点名文件、答复带 `limit_bytes`，零写入；读取全带上限，且只读一遍（用做校验的同一次读取的字节拷进条目，不再无上限重读） | 合并说明、文献仓对话框里点名文件与上限 |

`figures/` 的清单只是 `readdir` 的文件名，没有读文件内容，所以没有上限；上述各个文件在**写入**时没有大小检查（工作台自己写出的文件不会接近上限）。**有界读取**：`readRegularFile` 带上限时，检查之后按**已检查的大小**读定长（不是读到 EOF），检查后文件被别的进程续写变大也不会多读；检查时大小为 0 的文件（`/proc` 一类）按块有界地读，超过上限就拒（`ETOOBIG`）。

**`library.json` 的 64 MiB 与成员的 16 MiB 的关系**：随包脚本 `merge` 把各成员的卡写进同一个 `library.json`，每个成员文件至多 16 MiB 是工作台读得了的上限，而 `library.json` 是它们的合并，所以少数很大的成员合并后能让脚本写出一个工作台读不了的 `library.json`（超过 64 MiB）；那时页面如实显示「library.json 超过 64 MiB 上限」，不画图也不说它是否最新，成员与链接清单照常；解决是让成员的文件小一些再重建。

## 监视、HTTP 与 WS

- **磁盘监视**（`watch.ts`）：新增一个子指纹 `argumentLibraryFilesFingerprint`，按部分给出 `library.json`、`links.json` 的 `mtimeNs:size`，以及 `shorts/`、`writing/` 里文件名加戳的列表（`writing/` 到三层、至多 500 项；点开头的临时文件忽略）。回调 `onArgumentLibraryFilesChange(parts)` 一次轮询至多一次，`parts` 排序。文献文件夹仍由 `onArgumentLibraryChange` 通知，两者互不重复。
- **WS**：`argument-library.changed {parts: ("library"|"links"|"shorts"|"writing")[], at}`。服务器自己的清单写入、重建立即广播（`parts` 单项），磁盘监视看到变化再广播一次（含外部 agent 或手改；页面的重读是幂等的）。web 的 `ws-bus.ts` 表与 `ws-bus.test.ts` 的穷尽表已登记。
- **HTTP**（供票 09 的页面）：`GET /api/argument-library`（= `read` 的答案，`no-store`，不写、不重建）、`GET /api/argument-library/references?id=<键或键:卡片>`（`id` 不合格式 400）。写操作经 `POST /api/operations/run`（CLI 用）与 Copilot 工具，页面自己的写路由属于票 09。

## 页面：Library 页的论证库模式（票 09，2026-11-29；修复轮 2026-11-30）

入口是 Library 页左栏的「论证库」按钮，深链接 `#argument-library`（概览）与 `#argument-library/<成员键>`（展开一篇）。与探索、单篇论证图一次只开一个（`lib/argument-library-route.ts`，由 Shell 的 `onNav`、启动与 `switchView` 接入）。路由是 `lib/hash-route.ts` 的 `createHashRoute(prefix, { optionalKey: true })`，不另写一份。web：`argument-library/`（`ArgumentLibraryMode`、`CardPanel`、`MemberDialogs`、纯函数 `model.ts`、读取 `useArgumentLibrary`）。

- **历史记录与返回**：进入模式 push 一条；**从概览展开一篇再 push 一条**（条目带标记），所以浏览器 Back 回到概览；在展开的文献之间换另一篇只 replace，不把每篇都走一遍；深链接直接进入展开态的，返回概览是 replace 地址（它身后没有我们的条目）。展开一篇时头部有「全部文献」（`library-all-papers`，原型 7 项），点它、点「文献概览」切换钮、或在没有面板和对话框时按 Esc 都回到概览——有标记的条目走浏览器的 Back，不在历史里多出一条概览。Esc 先关打开的卡片面板（焦点还给画布上的节点，与论证图页一致），再离开展开的文献。**Esc 只在本窗格内生效**（事件来自本窗格内的元素才处理；两窗格并排时另一个窗格〔研究页的卡片〕里的 Esc 不动论证库，也不触发 Back）。回到概览后（按钮、Esc、Back、切换钮）焦点落到刚才展开的那篇文献的节点（找不到则是左栏的成员项），不落到 body。展开后切到「全景」不是 Back：展开的文献被放下，地址改成 `#argument-library`（原位替换并去掉「展开」标记），所以全景里按 Esc 什么都不做、Back 回到进入前。不在 `library.json` 里的成员（深链接或被排除）展开成「这篇不在 library.json 里」的空态加成员面板（写明原因）与返回入口；不是成员的键、解不出的编码回到概览并把地址栏改回 `#argument-library`。
- **请求驱动**：`LibraryView` 的 `libraryMode` 带 `seq`，每一次请求（`argumentLibraryBus.request`：手改 hash、Back/Forward、研究页对同一张卡的第二次跳转）都使 `ArgumentLibraryMode` 重新设定打开的文献与选中的卡片；到达的非规范地址（坏编码）被 replace 成规范的。没有「控制句柄」这种旁路。
- **先文献概览、全景作切换**（原型第 7 项）：概览每篇文献一个节点，边写两篇之间的连接数；点一篇展开它的卡片与连到它的别篇的卡片（别篇的卡片标出所属文献）；「全景」是全部卡片。常量 `DEFAULT_LIBRARY_VIEW` 管默认。**跨文献连接**在概览、展开、全景里都是同一个颜色 `--ag-cross`（`argelander.css` 的语义 token）与同一个粗线类 `lg-edge-heavy`（静止与高亮时都是；图例用同一个类与 token，不再另写线宽）；文献内的边仍按角色着色；被 Audit Note 点名的卡/文献有 `!` 角标。左栏列出全部 Audit Note，来自链接清单的（被引文献与引用文献的比较）和跨文献环的标「论证库 · 跨文献」，来自某篇 `reading.json` 的标「文献内」。
- **Audit Note 的数**：头部徽章、左栏标题与给 Copilot 的 `auditNotes` 是同一个数（`auditNotesOf`）。**一条 Audit Note 的身份是「来源＋它点名的卡」，不是文字**：来自链接清单的（`links.json` 的 `notes`，每条点名一张卡）每条一条，标「论证库 · 跨文献」；`merge` 为跨文献环追加的环说明（"Circular dependency across papers, through: …"，点名环上每张卡）一环一条，也标跨文献；其余是某篇文献自己的 `reading.json` 写的，每个（文献，文字）一条、点名该文献里带这句话的卡，标「文献内」——所以两篇文献各自写了同一句话是两条，不合并。`library.json` 只留文字在卡上，不留一条 note 的边界，所以同一篇里写了同一句话的两条 note 与一条点名两张卡的 note 分不开，算一条（已知限制）。链接清单不存在、读不了、或在 `library.json` 建成之后改过（`links_changed`）时，单篇上的一句话来自链接清单还是来自文献判断不出，标「来源不明」，不标「文献内」。`library.json` 不画（不存在、读不了、版本不认识、太大）时没有这个数（徽章不显示，Copilot 收到 `null`）。
- **如实显示**：`links.json` 读不了/不合格式只报类别，**不当空库**——标题不写「N 篇」、不显示成员计数、不说「没有成员」，左栏写「不知道」，主区说 `links.json` 用不了；`library.json` 过期（点名哪些成员、连接变了）、`unknown`（读不了的输入数）、不存在、读不了各有自己的提示，且过期/未知时明说看到的可能不是最新；**版本不认识的 `library.json` 不解析不绘制**（读取层 `read` 与 `/graph` 同样：`/graph` 答 `state: "unknown_version"` 带版本号，`read` 的成员 `inLibrary` 与统计为 `null`；左栏与成员面板写「不知道：library.json 的版本不认识」，与「不存在」「读不了」的「不知道」一个口径；规格「不单独提问的实现选择」第 3 条）；`shorts/`、`writing/` 读不了的文件夹说「读不了」而不是「没有文件」；`library.json` 里缺 id/键或**字段类型不对**的条目整条不显示、计入 `skipped` 并告知数目（横幅写「缺 id 或键、或有字段类型不对」）（一条记录要么完整要么不画，不改写字段）；成员的「没进来」五种原因与 `not_rebuilt`、`no_library`（`library.json` 不存在或读不了：是否在里面**不知道**，不再先看检查结果）、Work 的 `none`/`unreadable` 分别写明。
- **刷新是一对数据**：`useArgumentLibrary` 的成员读取与图读取一起替换——两份都成功才替换；任一失败则**两份都保留上一次的**，横幅用危险色写明「现在显示的一切都是上一次成功读取的、不是当前的」。**第一次加载**没有旧数据可保留：任一份失败，页面什么都不持有，主区写「读不了论证库」加原因与重试，不写任何「没有成员」「空库」的话，头部没有计数与 Audit Note 徽章；横幅写「读不了论证库（原因）」，不写「重新」或「上一次」；之后重试时只要还有一份失败，仍是这个失败态，两份都答了才显示。给 Copilot 的页面上下文这时 `phase: ready` 加 `refreshFailed: true`，各状态是旧读取的，不再自相矛盾（`failed` 只在从没读到过时出现）。
- **太大的库**：`/graph` 超过 1500 张卡片时不发卡片与边，只发文献、每对文献之间的连接数与卡片总数（`tooLarge`）；页面如实说明「太大，只显示文献级概览」，没有全景与展开（点文献出成员面板）、不列 Audit Note。**跳转到卡**（深链接 `#argument-library/<键>`、研究页的「在论证库中打开」）也不进入展开：停在概览，打开该篇的成员面板，面板里写明「这个论证库太大，这里只显示文献级概览；要看这张卡，请在该文献的论证图中打开」，并给「在论证图中打开这张卡」的入口（`LibraryView.openArgument` 带上卡 id，论证图页打开时选中它，`ArgumentGraphMode` 的 `initialCard`）；地址改回 `#argument-library`。（复审测到 5000 张卡的全景超过 60 秒无响应。）
- **页面自己的路由**（操作路由要 CLI 的运行令牌，浏览器没有）：`server/src/argument-library-page-routes.ts`（用 `routes.withDefaults({ noStore: true })` 注册）——`GET /api/argument-library/graph`（`library.json` 的卡片与边，类别化，不重建）、`GET .../removal?key&fingerprint`（移出对话框的数目；缺参数 400）、`POST .../members`、`DELETE .../members/:key`、`POST .../rebuild`（答复不带本机路径：不含脚本的 `wrote`/`stdout`）、`GET .../file?name=shorts|writing/…`。**页面只读连接与 Audit Note，没有 `PUT links/notes` 的路由**（整体覆盖要不要给页面入口，用户尚未裁决）。写入都是 `argument_library` 操作用的同一批函数、同一把锁，且带刚读到的 `links.json` 指纹，不符 `409 conflict` 零写入；`links.json` 不合格式时 add/remove/rebuild 都零写入。
- **Copilot 写这两个文件夹**（用户 2026-11-30 批准）：Copilot 的 `write` 与 `edit` 可以写 `shorts/` 与 `writing/`（Short、校准产物），数据目录里其余一切仍拒写（成员的 `argument.json`、`reading.json`、`figures/`，`library.json`、`links.json` 经操作）；判定与测试见 [architecture](architecture.md)「Copilot 的文件与命令工具」。写入后本页的文件列表随既有的文件夹监视刷新。研究技能的启动说明另写：`writing/` 里需要计算得出的产物（如校准的统计）可由经命令工具运行的脚本写入，只写 `writing/`，逐次确认档下命令卡照常出（用户 2026-12-01 批准；命令工具不设防，启动说明只要求模型让脚本只写 `writing/`，不是命令工具的限制）。
- **文件路由**：`shorts/` 与 `writing/` 之下至多三层（`writing/labels/<Key>.json` 这样的校准产物也在内），列表与路由是同一个深度（`listLibraryFolder` 递归、有界：三个路径分量、500 个文件，只列普通文件，目录与点开头不列）。读法是研究页文件路由的同一个函数 core `readTextUnderRoot`（`research/file.ts`，没有第三份实现）：逐段 `lstat`、`O_NOFOLLOW`、句柄 `fstat`、读前复核路径、拒绝多个硬链接，论证库目录本身必须是数据目录下真实的 `argument-library`（不是链接）：**这个检查做一次并钉住**（`pinRoot`：真实路径字符串与 dev:ino），`readTextUnderRoot` 对照这个钉住的期望（`/proc/self/fd` 给出的真实路径、逐段 dev:ino、没有 `/proc` 时的多遍复核都与它比，不再重新 `realpath(root)`）。复审用 `renameat2(RENAME_EXCHANGE)` 把真实目录与指向外部的链接互换，修前 40 秒 39753 次请求里 550 次读到外部文件；测试里的同类探针修前 138/13065，修后 0。研究页的文件路由（根是 Project 根）用同一机制：`readProjectText` 先钉住 Project 根，守卫与读取都针对钉住的根（修前同一探针 138/9190，修后 0）。列表（`listLibraryFolder`）与路由一致：`shorts/`、`writing/` 或论证库文件夹本身是符号链接时不跟随，按读不了显示。状态码与研究页一致（`researchFileStatus`）：`not_allowed`/链接/硬链接/非普通文件 403，超过 1 MB 413，非 UTF-8 文本 415（不显示替换乱码），不存在 404，路径不合格式 400。
- **移出成员**：页面自己的确认对话框，打开时读 `removal`，写明连接数、Audit Note 数与引用计数；措辞与 Copilot 确认卡是**同一个函数**（`copilot/confirmations/library-removal-sentences.ts`，没有 Work 时也一致）；点确认时把所示数目的 `digest` 随 DELETE 送上，服务端重新计数，不符返回 `409 expired`、什么都不移除，对话框更新数目并保留「之前显示的是…」，由用户按新数目再决定。读不了的数目是「至少 N」或「不知道」。**这是两条入口，不要混为一谈**：页面的移出靠「所示数目的摘要复核」而不是确认卡；Copilot 与 CLI 的移出走确认卡（Copilot 没有发 HTTP 的业务工具，所以页面的路由 Copilot 用不到；bash 不在契约保护之内，见 contracts）。
- **Copilot 页面上下文**：`PageContext.argumentLibrary`（模式、成员数、`links.json`/`library.json` 的状态〔`links.json` 不合格式写成 `invalid:<原因>`〕、被排除成员数、Audit Note 数、打开的成员与选中的卡片 id；长 id 截断并标记；无卡片文字），**读不了的数目是 `null`，不是 0**；模式开着时取代 Library 页的上下文，`phase: ready` 才算完整。系统提示的 Library 一句加了这个字段、`null` 与 `refreshFailed` 的含义与 `argument_library` 工具的指引。
- **窄屏**：左栏沿用 `.lib-side` 的宽度与窗格的 `@container` 规则（250px，容器 ≤780 时 198px），不再写死；卡片面板与画布共用「窗格宽度减左栏」，放不下并排时面板是浮层且不盖住左栏；不做抽屉（那需要原型审阅）。
- **启动研究技能的按钮（接 `ws.startSkill`）**：只有头部「建论证库」一个，启动 `build-argument-library`；纯文字按钮，对象只有论证库本身（不带当前打开的那篇成员，免得把技能引向它），没有 Copilot 面板不画，链接清单读不了时不可点；空库页上它是次级按钮（空态里的「加入成员…」是页面唯一的主按钮）。Short 缺失只显示空态，没有生成按钮，校准产物只能打开文件，与已批准的原型一致。
- **不画的**：连接与 Audit Note 的页面编辑（只能经操作或直接写文件）；`card`/`uses` 两个文本操作的页面入口（页面直接用 `library.json` 的边给出上一层与下一层）。
- 研究页提案里的论证库卡片引用若解析得到，显示「在论证库中打开」，经 `openArgumentLibrary(key, card)` 跳到论证库里的原卡；已开着时再次跳转也会重新选中；解析不出的仍只显示文字。从研究页跳来时，窗格变成 Library 页的方式与 `switchView` 一致：问 Library 页的离开守卫，并在被离开的历史条目上记下原视图，所以浏览器 Back 回到研究页，不是文献列表（`workspace-state.ts` 的 `openArgumentLibrary`；已有 Library 窗格时只是选中它，不记录）。

## 文件

contracts：`argument-library-ops.ts`（链接清单与操作的参数、答案、WS，页面自己的 `/graph`、`/removal` 与页面上下文的形状）、`argument-library-catalog.ts`、`copilot.ts`（卡与记录）、`plan-ops.ts`（操作记录的 `library_member` 对象）。core：`argument-library/{link-list,references,library-state}.ts`、`research/file.ts` 的 `readTextUnderRoot`（页面文件路由与研究页共用）。server：`argument-library-operations.ts`（读、写、重建、查询、引用计数的服务）、`argument-library-page-routes.ts`（Library 页的 `/graph`、`/file`、`/removal`、`/members`、`/rebuild`）、`argument-library-catalog-handlers.ts`（目录处理器与确认序列）、`copilot-argument-library-tool.ts`、`copilot-confirmations/argument-library-remove.ts`、`app.ts`（HTTP、运行时）、`local-operations.ts`（CLI 本进程）、`watch.ts`、`server.ts`。web：`argument-library/`（页面：`ArgumentLibraryMode.tsx`、`CardPanel.tsx`、`MemberDialogs.tsx`、`model.ts`、`useArgumentLibrary.ts`、`argument-library.css`）、`api/argument-library.ts`、`lib/argument-library-route.ts`、`copilot/confirmations/{argument-library-remove.tsx,library-removal-sentences.ts}`、`api/ws-bus.ts`、locales。测试与端到端：见各包 `argument-library-*` 测试与 `packages/app/scripts/cli-e2e-lib.mjs` 的 `argument_library` 一节。
