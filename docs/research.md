# 研究：提案与进度记录的读取、监视与只读看板

sci-skills 对齐票 12。数据保护的权威在 [contracts](contracts.md)「与 sci-skills 对齐」第四、五款；词汇在 [CONTEXT](../CONTEXT.md)「研究流程」；上游格式在随包 `sci-skills/skills/research-proposal/proposal-output.md` 与 `implement-proposal/progress-format.md`。本篇写这一票做了什么、边界在哪。Paper 的读取与页面（票 14、15）、用户的三类写入（判定、决定、go，票 13）落地后补在这里。

## 范围与保证

- **只读。** 工作台不写 `proposals/` 下任何文件，这一票没有任何写入控件（也没有假按钮）。文件是权威，工作台不另存副本；页面只持有最近一次读取的结果，文件变了就重读。
- **读不了就如实报告类别，不解析、不改写、不当成「不存在」。** 类别（contracts `ReadProblemKind`）：`symbolic_link`、`not_regular_file`（目录、管道、设备在文件位置上）、`unreadable`（带系统错误码，如 `EACCES`）、`too_large`、`not_utf8`、`not_json`、`unknown_version`、`schema_invalid`（带校验器的原话）、`unchecked`（没有可用的随包 schema，所以不信任这份文件）、`bad_format`（进度记录不合上游版式，带原因）、`canvas_only`（这一轮还是 Obsidian 画布）、`too_many_entries`。只有 ENOENT 才是「不存在」。类别不合格的文件，内容不返回给页面。
- **校验用上游的东西。** `round-N.json` 用随包 `proposal.schema.json` 加契约里那份逐字复制的校验器（`json-schema.mjs`）验；schema 在读取时从随包目录取出，并先对着 `PINNED.json` 核对哈希，不是「随包目录原样」就按 `unchecked` 处理。进度记录的结构（标题、三节、`### V<n>|C<n> · 状态` 标题、状态词、各节归属、不重复）由 `core/src/research/record.ts` 按上游 `parseRecord`/`checkRecord` 的同一组规则解析，状态词表由测试与上游脚本的 `V_STATUSES`/`C_STATUSES` 比对；某状态应带哪些字段（如 `waiting` 要有 `**on**`）不是解析条件，由 `progress.mjs check` 报。
- **提案检查的发现来自随包脚本。** `GET …/rounds/:n/checks` 经 `sci.run_script` 同一个运行器跑 `proposal check round-N.json library.json`、`progress check round-N.progress.md`、`progress align round-N.json round-N.progress.md`，把脚本自己的输出给页面（路径前缀去掉 Project 根）。结果状态：`ok`、`findings`（脚本报了问题，`warning:` 行另列、不算失败）、`not_run`（没有 `library.json`、没有记录、没有随包脚本时，写明原因，**绝不报成通过**）、`failed`（超时或崩溃）。每次读取现算，不保存。

## 读取与有界

深度两层：`proposals/<名字>/<文件>`；提案文件夹里的子文件夹（`notes/` 等）不进入。上限（`RESEARCH_LIMITS`）：

| 项 | 上限 | 超出时 |
|---|---|---|
| 提案文件夹数 | 200 | 列表只含前 200 个，答复里 `truncated: true`，页面注明 |
| 一个提案文件夹的条目数 | 500 | 只看前 500 个，该提案 `truncated: true` |
| 轮次文件、进度记录、`table.md` 大小 | 32 MiB | `too_large`，不读 |
| 从指针打开的文件 | 1 MiB，且为 UTF-8 文本、不含 NUL | `too_large` / `binary` |

符号链接一律不跟随（文件夹或文件位置上的链接报 `symbolic_link`）；不是普通文件的条目（管道、套接字、设备）一律只做 `lstat`、不打开，读取本身再用 `readRegularFile`（非阻塞打开、对句柄再核对），所以检查之后被换成管道也不会挂住进程。点名的文件夹、条目按名字排序后取前若干，点名名字之外的文件（`notes.txt`、点开头的临时文件）不参与指纹。

列表只对每个提案的**最高轮**完整读取与校验（其状态、「等你处理」数量）；较低的轮只按目录项判断是不是普通文件，打开那一轮时才读取并校验。

## 监视

`server/src/watch.ts` 增加第八个子指纹：每个提案文件夹里 `round-N.json`、`round-N.progress.md`、`round-N.canvas`、`table.md` 的（类型、大小、纳秒修改时间），全部是 `lstat`（`core/src/research/fingerprint.ts`），1.5 秒轮询，首轮只建基线。变化时广播 WS 消息 `proposals.changed { names, at }`（`names` 是变了的提案文件夹；`proposals/` 自身出现、消失或换了形状时为空）。外部 agent 用「写临时文件再改名」写入，是一次变化；点开头的临时文件不引起变化。上限与读取相同（200 个文件夹、每个 500 个条目），其外的变化不会被注意到。页面收到后重读列表，并在名字相关（或为空）时重读打开的一轮及它的检查；连接重连（`resync`）时也重读一次。web 的 WS 分发器给它显式分支（`api/ws-bus.ts` 的 `HANDLERS`），穷尽测试登记在 `tests/ws-bus.test.ts`。

## HTTP

只读，`Cache-Control: no-store`，无确认。没有加操作目录条目（`proposal.list` 等）：票据要的是页面所用的 HTTP 读取面；Copilot 与外部 agent 读提案已有的途径是 `sci.run_script`（`progress status`、`check`）与文件工具，新增目录条目会改变 Copilot 提示词体积（见下）而票据没有要求，写入类操作属票 13。

| 路由 | 答复 |
|---|---|
| `GET /api/research/proposals` | `ProposalListResult`：`proposals/` 本身（`absent` / `problem` / `ok`）、每个提案的各轮（`present` / `absent` / 类别）、最高轮的 standing（无记录、k / M 已判定、已交接、读不了、无轮次）、Conjecture 状态计数、等你处理的数量、`table.md` |
| `GET /api/research/proposals/:name/rounds/:n` | `RoundResult`：提案卡与边（或类别）、进度记录（或类别）、最高轮号、等你处理（仅最高轮）、论证库卡片的解析结果、`table.md`；名字不是一个文件夹名 400，没有该提案或轮 404 |
| `GET /api/research/proposals/:name/rounds/:n/checks` | 三个脚本的结果（上节） |
| `GET /api/research/file?path=` | Project 内一个文本文件的内容（指针与 `table.md` 用）：相对路径、无 `..`、路径上任何一段是符号链接就拒绝、不在 dataDir 内、普通文件、≤ 1 MiB、非二进制 |

### 「等你处理」的顺序

照 `implement-proposal` 的「Waiting on you」，只从文件读出（`core/src/research/waiting.ts`）：1 卡住 Verification 的决定（记录里 **Decided** 下仍写 `→ open` 的项；尚未 `done`/`dropped` 的 costly Verification 在 `not started`/`in progress`/`waiting` 且没有 `go` 行时的「go」）；2 别的工作依赖的判定（`result in` 且带 `benchmark` 标签，或有边指向某个 Verification / Conjecture 的 Conjecture）；3 其余 `result in`。同组按提案里卡片的顺序。agent 还没写进记录的决定不会出现——文件才是权威。只有最高轮有等你处理的项。

### 论证库卡片的解析

页面读一轮时，把 `kind: "library"` 的卡的 id（`<key>:<card>`）对着 `<dataDir>/argument-library/library.json` 解析：`found`、`missing_card`（文献在库里、卡不在）、`missing_paper`（文献不在库里）；没有 `library.json` 或它读不了时不解析（不是悬空）。悬空的卡标出，只显示文字与解析结果，不报错。论证库页面（票 09）还不存在，所以不提供跳转链接（不做死链）。

## 页面

新顶层视图「研究」，导航顺序为 计划、文献库、阅读、**研究**、写作、邮件（`WORKSPACE_VIEWS = plan, library, doc, research, write, mail`；Copilot 的 `switch_view` 与命令面板随之增加）。左栏分两组：提案（每项带最高轮的 standing 与「等你处理」数量角标）与 Paper（在票 14、15 之前只有一行说明）。主区：提案名、轮次切换、已判定计数、`table.md` 按钮、「分栏 / 画布」切换；五层图（自上而下：目标、展望、Conjecture、自有论证与 Verification、论证库卡片，即上游的自下而上），分栏是默认（常量 `DEFAULT_GRAPH_MODE`，用户改主意时只改它），画布可切换（平移、缩放、适配、键盘可选中）。卡片按记录着色并写出状态词（held / failed / not done / result in / open；无记录时不着色）；Verification 显示状态、它在等什么（`**on**` 指针原样显示，反引号里的项目路径是可打开的链接）、costly 虚线框，Conjecture ↔ Verification 双向列出；`⚠ not shallow`、悬空的论证库卡片有标记。右栏标签页：卡片（内容加它在记录里的部分）、等你处理（带数量）、检查、记录（标题、各 Verification / Conjecture 的状态、Log）。

读取失败、版本不认识、不合格式分别在页面上说明类别与校验器的原话，图不画；记录读不了但提案可用时，图照画、不着色。

Copilot 的页面上下文：这一票不为「研究」页新增页面字段，窗格以视图名发布、状态 `unavailable`（同设置页）。Copilot 提示词体积：`switch_view` 的枚举多一个 `research`，实测 footprint 87592 B（原 87581 B，+11 B，ΔF×4/7 约 6 token）；窗口常量未调，相关用例全部通过。

## 本票之外

写入 `proposals/`（判定、决定、go 与确认卡，票 13）；启动研究技能的入口（票 11、14）；论证库页面与跳转（票 09）；Paper 的论证图与 Version（票 14、15）。
