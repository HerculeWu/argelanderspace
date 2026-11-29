# 硬契约与用户数据保护

状态：现行。2026-09-21 从已批准旧契约迁移；没有重新批准产品行为或解除冻结。来源：`46093915ab1c597eb3b1ce0a28ce73aaef99f37a:.pi/memory/contracts-and-decisions.md`，CLI annot 细则来自同提交 `.pi/memory-reference/annotations.md`。历史决定与恢复方法见 [history](history.md)。

## 产品与执行边界

- ArgelanderSpace 是单用户科研工作台；webui 是可独立操作的应用，不只是 agent 看板。note/label 等尚未补齐的写路径不构成永久只读定位。
- 项目级文件存储；dataDir 按 cwd/显式配置解析，不向上查找。全局库复用、SQLite、多用户部署没有实施授权。（2026-10-13 修订，desktop-app 票 05。旧定位：本条的「显式配置」原指解析链 `--data-dir` > 环境变量 `ARGELANDERSPACE_DATA_DIR` > config.toml `data_dir` > `./literatures`。新结论：解析链为 `--data-dir` > config.toml `data_dir` > `./literatures`，环境变量一级去掉，设置了也不起作用；config.toml 的 `data_dir` 只接受相对路径，写绝对路径（POSIX 或 Windows 任一种写法）是配置错误（`ConfigError`，点名该键、不回显值，CLI exit 1），`--data-dir` 仍可给绝对路径。范围：只改 dataDir 的来源与 config 值的合法性；「按 cwd 解析、不向上查找」与本条其余内容不变。同批：全局数据目录、全局缓存目录只认 config.toml 的 `global_dir` / `global_cache_dir`，不再认环境变量，仍须是绝对路径，见 [architecture](architecture.md#数据与配置)。原因：工作台的配置只留 config.toml 一个来源，命令行参数作单次覆盖；配置文件要能分享，不应指向某台机器上的路径。批准：用户 2026-10-13 一次性批准的约束变更清单中的修改 2、3。）（2026-10-14 修订，desktop-app 票 10。旧定位：上一修订中「config.toml 的 `data_dir` 只接受相对路径，写绝对路径（POSIX 或 Windows 任一种写法）是配置错误（`ConfigError`，点名该键、不回显值，CLI exit 1）」对所有命令成立，`serve` 也因此拒绝启动。新结论：CLI 命令照旧，遇到这种写法报 `ConfigError`、点名该键、不回显值、exit 1；`serve` 不再拒绝启动，改用默认的 `./literatures`（给了 `--data-dir` 时用它）照常启动，并在终端与页面点名 `data_dir`、不回显值；没有 `--data-dir` 时页面醒目说明现在打开的是默认数据位置、不是配置里写的位置，给了 `--data-dir` 时如实说明配置里的 `data_dir` 无效、用的是命令行指定的位置。范围：只改这一种配置错误对 `serve` 的效果；`data_dir` 只接受相对路径这条合法性规则、解析链以及本条其余内容不变。原因：长时间运行的工作台遇到坏配置照常启动并醒目提示，与 `serve` 对其余坏键的处理一致，一个笔误不让用户打不开工作台。批准：用户 2026-10-14 在 desktop-app 票 10 的裁决。）（2026-10-23 局部修订，文献仓。旧定位：「全局库复用……没有实施授权」。新结论：授权文献仓（[ADR 0013](adr/0013-shelf-copy-not-global-library.md)）这种跨项目复制存取；全局 Library、全局工作区、SQLite、多用户部署仍没有实施授权。范围：只放开文献仓，dataDir 的解析与本条其余内容不变。批准：用户 2026-10-23 文献仓设计访谈。）
- CLI + skills、无 MCP 是现行接入选择，不依赖对 agent 上游能力的永久断言。文献问答必须走 sanctioned CLI/skills，不以内部 JSON、源码或标注 archive 替代文献接口；开发任务可以读源码。
- 正文摄入支持既有 LaTeX 路线与本阶段新增的本地 PDF Doc（条目内上传、arXiv PDF 获取），其不可变原件与独立标注/进度规则见下文。DOI 创建无正文条目不表示恢复 DOI/出版商 PDF、OCR 或 HTML 摄入；这些旧能力仍封存于 `ocr-features`。
- 具体条目、主正文、cite key、上传/arXiv 场景规则见 [library](library.md)；技术文档不能把“已有能力”扩成“所有输入都兼容”。
- 编译失败硬失败，无无编译全文降级；插桩失败可干净编译回退，图失败可降级无图，三者不能混淆。印刷显示号与结构寻址 id 分离，未编号 display 不自产号；不承诺重摄入前后结构 id 逐位置稳定。
- 新阶段和开放问题由用户决定。已关闭阶段的实施、审查、自行 commit/push 授权不永久继承；常规回归与用户 smoke 是不同证据。
- 用户数据迁移先备份、说明回滚并获授权；不直接在真实文献库上做破坏性探针。跨进程并发能力只按明确支持范围承诺。
- 全局数据（[ADR 0007](adr/0007-global-data-scope.md)）与项目数据分开，不因此迁移项目数据或授权全局 Library（文献仓是复制存取，不是全局 Library，见下文「文献仓」一条）。Mail（[ADR 0008](adr/0008-mail-remote-authority.md)；账户管理、收信/阅读〔票 05〕、管理操作与服务端搜索〔票 06〕、写信与发送〔票 07，含下述发送并发/缓存互斥的如实表述〕与 INBOX 实时更新〔票 08：每进程每账户一条只读 INBOX 连接，登录被拒不自动重试，退出时全部清理〕均已实施）的明确支持范围：多个工作台进程可同时使用同一组邮箱账户；账户配置原子替换并带 rev 乐观检查（实现为跨进程文件锁内“读—比对 rev—写”，rev 不符返回 409 且不覆盖；账户文件损坏时报 500 且不覆盖）；删除账户同时删凭据与该账户全局缓存，绝不触碰远端邮件；邮件缓存是可丢弃派生数据，不加锁，最坏重新拉取（读信写缓存前会确认账户仍存在，同进程内删除账户时抓取中的结果不会重建缓存；但另一进程恰在“确认账户存在”与“写文件”之间删除该账户的极小窗口仍可能留下孤儿缓存目录，它只是可丢弃的残留，不含用户数据，可手动删除）；凭据回退文件（仅经用户同意才存在）读-改-写不加锁，两进程同刻写不同账户时后写者胜、可能丢一次写，用户重输一个密码即可；远端并发由 IMAP 服务器处理。这一例外不扩展到项目数据的 I013。Copilot 的发送/回复/转发/删除/移动必须经真人确认卡（票 09 已实施；模型不能自批、卡片内容即实际发送内容、邮件内容为不可信数据，机制见 [architecture](architecture.md)“Mail 的 Copilot 工具与页面上下文”）；凭据不写入日志、文档或票据，钥匙串不可用时仅经用户明确同意才落受限文件。发送：8 秒撤销窗口由唯一属主进程的内存计时器持有，进入窗口前最终邮件已存入服务器 Drafts；窗口内进程退出（含优雅关停，关停第一步同步 dispose）的邮件留在 Drafts、重启后绝不自动补发并如实报告（`interrupted`/`unknown`），SMTP 不自动重试，同一草稿同时只能有一次发送（进程内守卫＋缓存中的 O_EXCL claim），窗口内的草稿被冻结；SMTP 已接受的 Message-ID 在 7 天内再发送或存回草稿一律拒绝（`already_sent`，sent 守卫同在缓存与进程内，用来挡住应答丢失后的再次发送）；SMTP 结果模糊（`outcome_unknown`）时不写 sent 守卫；服务器以 `unknown` 状态报告，web 不自动重发，由用户决定；claim 与 sent 守卫都按“账户＋Message-ID”，只在同一发件账户内成立；sent 守卫的磁盘写入是尽力而为（邮件已发出，不因写失败而改判），写失败时只有本进程看得见，其它进程与重启后的进程看不到。窗口标记与暂存附件在全局缓存：缓存丢失**不会丢邮件**（邮件在远端 Drafts），但会丢“未发出”提示，并且**会失去跨进程互斥（含 sent 守卫）**——缓存目录被整体删除时，若另一个 server 进程恰在此时对同一草稿发起发送，可能出现重复发送（已知剩余窗口，未加额外锁）；删除账户清掉其标记，暂存附件不属于账户、由 7 天清扫处理。机制见 [architecture](architecture.md)“Mail 写信与发送”。
- **凭据存储的范围**（2026-10-14 修订，desktop-app 票 12）。旧定位：上一条 Mail 支持范围中的凭据规则——钥匙串优先、钥匙串不可用时仅经用户明确同意才落受限文件、凭据不写入日志/文档/票据、凭据回退文件读-改-写不加锁（两进程同刻写时后写者胜、可能丢一次写）——只针对邮箱密码，凭据存储只服务 Mail。新结论：凭据存储按「用途加标识」寻址，除邮箱密码外还保存 ADS token（新的用途，钥匙串服务名与后备文件均与邮箱密码分开），上述规则对 ADS token 同样成立；ADS token 的后备文件沿用同一并发边界：两个进程同刻写入时后写的赢，可能丢一次写，用户重新填写或导入一次即可。邮箱密码的钥匙串服务名、后备文件格式与读取行为不变，已保存的邮箱密码不经任何迁移即可读到。ADS token 只从凭据存储读取（server 与 CLI 都在需要时读，不在启动时固化），环境变量 `ADS_DEV_KEY`、config.toml 的 `ads_dev_key`、`~/.ads/dev_key` 都不再生效；从 `~/.ads/dev_key` 导入只读取该文件，不改动、不删除它。范围：只扩大凭据存储的用途并把同一组规则用于 ADS token；Mail 的其余支持范围、邮箱密码的存储与本文件其余条文不变；模型 provider 的凭据不在凭据存储内，不受本条影响。原因：ADS token 改为在设置页填写并由工作台保存（desktop-app 设计访谈「凭据」）。批准：用户 2026-10-13 一次性批准的约束变更清单中的修改 4（ADS token 只从凭据存储读）与修改 5（凭据存储泛化为通用、ADS token 的后备文件沿用邮箱密码的并发边界）。机制见 [architecture](architecture.md)「凭据存储」。
- **最近打开的项目是全局数据**（2026-10-15 新增，desktop-app 票 18）。新增约束：桌面应用记住的最近打开的项目（每条只有文件夹路径与上次打开时间，至多 200 条）是全局数据（[ADR 0007](adr/0007-global-data-scope.md)），存在全局数据目录下的一个版本化文件，不进 `config.toml`，也不随项目目录存放；它不含项目数据，丢失只是少了快捷入口。并发范围：每次改动先读、再把整份新文件写在旁边后改名替换（原子替换），不加锁；几个进程同时改时后写的赢，可能丢掉另一个进程的一次改动。文件读不了（读取失败、不是 JSON、形状不对、版本更新）时当作空列表并记日志（只记原因类别），下次成功打开项目时整份重写，旧字节不保全、不报数据错误；文件本身可读而只是其中某条不合格时，只略去该条、其余保留（同样只记原因类别），下次写入时被略去的条目不再写回。范围：只新增这一条，本文件其余条文不变；文件格式、位置与谁来写见 [architecture](architecture.md#桌面宿主desktop-app-票-17)「欢迎状态与最近项目」。来源：desktop-app 设计访谈「最近打开的项目存全局数据，上限 200 条，不进 `config.toml`」与规格「Project 与项目数据的定位」、规格补定项 6（读不了当作空列表、下次成功打开时重写）。批准：用户 2026-10-13 一次性批准的约束变更清单中的新增 5（两项新的全局数据：最近打开的项目、日志目录，并发都是后写的赢）；其中日志目录一半已由票 06 写入「用户日志」一节，本条写入另一半。
- **Rust 侧不放业务逻辑；桌面壳不进四门**（2026-10-15 新增，desktop-app 票 20）。新增约束：桌面壳（`packages/desktop/`，Tauri 的 Rust 工程）只开窗口、看管桌面宿主、处理宿主经行协议提出的原生请求（选文件夹、打开日志文件夹、用系统编辑器打开配置文件、打开 skills 文件夹等）、切换 Project 时按宿主报告的下一个 Project 重启宿主、关窗退出、宿主意外退出时的原生对话框、单实例；进入哪个 Project、最近项目、端口、设置、日志的内容与隐私规则等业务逻辑都在 TypeScript 的宿主与 server 里，不进 Rust，也不改走 Tauri 的进程间调用，所以新的业务功能不需要动 Rust。例外只有一处：宿主不在时（第一个宿主就绪之前、宿主退出之后、崩溃对话框前后），壳把自己写定的事件写进日志目录下它自己的一个文件——记录的格式与字段由壳写定，只有固定的词、数字、时长与版本号，不含路径与名字，事件与字段同宿主 `SHELL_EVENTS` 表，按最近一次宿主报告的日志级别过滤（没有宿主报告过时用默认级别）；日志的隐私规则仍以「用户日志」一节为准，这一例外不让任何业务逻辑进 Rust（2026-10-15 补写，desktop-app 票 20 修订轮：首轮措辞「日志……不进 Rust」与票据「What to build」写明的「宿主不在时写同目录下的一个小文件」字面矛盾，按两轴审查补上这一例外；不是新的批准，批准仍是下文所记）。（2026-10-15 补写，desktop-app 票 21：壳的职责还包括规格「进程结构」本已写明的菜单、页面外链交系统浏览器、下载的保存对话框。菜单项除「关于」「退出」〔等同关窗〕外都以行协议交给宿主，按页面同种请求或「打开最近项目」办理；最近项目的条目、语言由宿主给出；除原生能力的胶水（保存对话框的起点、建议名与覆盖确认、每个下载结果的判定，菜单结构与快捷键，本地页面地址的校验等）外，壳里只有菜单与原生对话框的显示文字〔同崩溃对话框〕和「哪些地址可以交给系统浏览器」这一安全规则〔只有 `http`/`https`〕，不因此把业务逻辑放进 Rust。不是新的批准；票 21 修订轮按审查改了这句措辞，同样不是新的批准。）桌面壳不进常规代码验收四门：它不是 pnpm 包，`pnpm -r build/test/typecheck` 不碰它，`biome.json` 的 `files.includes` 排除 `packages/desktop`；它自己的检查是 `cargo build` 与 `cargo test`（见 [engineering](engineering.md#桌面壳desktop-app-票-20)），发布工作流另行处理。范围：只新增这一条，本文件其余条文与四门本身不变。机制见 [architecture](architecture.md#桌面壳desktop-app-票-20)。来源：[ADR 0010](adr/0010-desktop-app-tauri-node-sidecar.md)「Consequences」与 desktop-app 设计访谈（桌面壳放在 `packages/desktop/`、不进四门）。批准：用户 2026-10-13 一次性批准的约束变更清单中的新增 2。
- **桌面应用的页面必须从本地 server 的 HTTP 地址加载**（2026-10-15 新增，desktop-app 票 20）。新增约束：桌面应用的窗口只加载桌面宿主就绪时报告的本地 server 地址（`http://127.0.0.1:<端口>/`），与浏览器形态是同一个页面、同一个跨来源守卫；页面不打进壳的资源，不经自定义协议加载，也不调用 Tauri 的任何接口——壳对本地地址不授予任何 Tauri 权限（不定义 capability、不注册自己的命令；插件与核心命令无任何权限）。范围：只新增这一条，本文件其余条文不变；壳如何让页面里也看不到 Tauri 的调用入口是实现机制，见 [architecture](architecture.md#桌面壳desktop-app-票-20)。来源：[ADR 0010](adr/0010-desktop-app-tauri-node-sidecar.md)「Considered Options」「Consequences」与 desktop-app 规格「进程结构」（「页面不调用 Tauri 的任何接口」）。批准：用户 2026-10-13 一次性批准的约束变更清单中的新增 3。
- **应用不替用户修改系统 PATH，不往其他 agent 工具的目录里写文件**（2026-10-15 新增，desktop-app 票 24）。新增约束：工作台（桌面应用与浏览器形态的任何进程）不修改系统或用户的环境变量（含 `PATH`）与 shell 配置（如 `~/.profile`、`~/.bashrc`）；工作台给自己启动的子进程设定的环境（如 TeX 编译、桌面宿主的 sidecar）只属于那个子进程，不在此列。「安装命令行工具」只在用户级的可执行目录里放一个带本应用标记的启动脚本，该目录不在 `PATH` 中时只把用户需要自己添加的那一行显示出来，由用户决定改不改。同名而不带标记的文件（含符号链接与目录）不覆盖、如实报告；卸载只删带标记的启动脚本，不删目录。工作台也不往其他 agent 工具的目录（如 `~/.pi/agent/skills/`、项目的 `.pi/skills/` 等任何 agent 自己的配置或 skills 目录）里写任何东西：随包的 skills 只经「显示 skills 文件夹」打开它所在的目录，由用户自己复制。范围：只新增这一条，本文件其余条文不变；启动脚本的位置、标记与 PATH 报告的机制见 [architecture](architecture.md#桌面宿主desktop-app-票-17)「命令行工具与 skills 文件夹」。来源：desktop-app 设计访谈「命令行工具与 skills」与规格「命令行工具与 skills」（「应用不修改系统或用户的环境变量」「应用不往其他 agent 工具的目录里写任何东西」）、User Story 57–60。批准：用户 2026-10-13 一次性批准的约束变更清单中的新增 4；其中「不自动上传日志」一半已由票 14 写入「用户日志」一节，本条写入其余部分。（2026-10-15 补写，desktop-app 票 24 修订轮：首轮措辞「不修改任何环境变量」比批准〔「不替用户修改系统 PATH」〕与规格〔「不修改系统或用户的环境变量」〕宽，字面上与子进程环境冲突，按两轴审查改为与规格一致并写明子进程环境不在此列；不是新的批准。）
- **只管发布的 Actions 工作流；四门不变，不上 CI**（2026-10-15 新增，desktop-app 票 26）。新增约束：仓库里的 GitHub Actions 只有一个只管发布的工作流：它只在维护者推送版本标签或手动触发时运行，构建桌面安装包并运行桌面包冒烟，产物只放成 GitHub Release 的**草稿**——草稿由人看过后手动公开，工作流里没有公开发布的一步；它不运行常规代码验收四门，也不在普通推送或合并请求时运行。常规代码验收四门不变，仍在本机运行，不上 CI；桌面壳也仍不进四门（见上条）。范围：只新增这一条，本文件其余条文与四门本身不变；工作流的文件、目标平台、标签规则、权限与固定版本等做法以及「无 CI」的观测见 [engineering](engineering.md#发布工作流desktop-app-票-26)。（2026-10-15 补写，desktop-app 票 26 修订轮：首轮措辞把文件名、标签与版本的对应、「四个目标平台」、权限最小化、action 固定到提交与 Node 签名必核写进了契约，超出批准的「修改 9」，且「四个平台」与用户同日「先只发 Linux」的裁决不符；按两轴审查只留批准的内容，其余移到 engineering。不是新的批准。）来源：desktop-app 设计访谈「分发与开发」（「GitHub Actions 构建，手动触发或打 tag 时运行，产物先放成 Release 草稿，用户看过再公开」）、规格「打包与发布」与规格补定项 11（「发布工作流里运行构建和打包冒烟，不运行完整四门」）、User Story 78。批准：用户 2026-10-13 一次性批准的约束变更清单中的修改 9。
- **Copilot 的文件与命令工具不受本契约保护**（2026-10-16 新增）。新增约束：Copilot 经 read / bash / edit / write 等通用工具（[ADR 0011](adr/0011-copilot-file-and-command-tools.md)）对项目数据或全局数据的直接改动，等同于用户手改磁盘，本文件的各项保证（标注三态与归档、删除确认、rev 检查、Mail 发送的真人确认等）对它不成立，与 I014 同性质；这些保证只对业务工具与页面的访问路径成立。Copilot 修改业务数据仍须经业务工具；edit / write 工具拒绝写入 dataDir 与全局数据目录，bash 不设防。各工具受设置「关闭 / 逐次确认 / 自动」约束，默认逐次确认。本条不改变 CLI + skills 作为文献问答接口的规定（Copilot 经命令调用 CLI 时只用于读），也不改变本文件其余条文。批准：用户 2026-10-16 pre-release 反馈访谈 Q1、Q9–Q17。（2026-10-17 局部修订：edit / write 的拒绝范围扩大为 dataDir、全局数据目录、配置目录、全局缓存目录与 Pi 的程序目录，「命令」「写文件」两类许可分开只是尽力而为，理由、边界与来源见 [ADR 0011](adr/0011-copilot-file-and-command-tools.md)「业务数据仍走业务工具」一条；本条其余内容不变。批准：用户 2026-10-17 对票 57 审查问题的答复。）
- **教程进度与教程 Project**（2026-10-21 新增，in-app-tutorial 票 28）。新增约束：教程进度（绑定哪个教程 Project、各步已完成或已跳过、停在哪一步）是全局数据（[ADR 0007](adr/0007-global-data-scope.md)），并发范围是整份文件原子替换（写在旁边后改名），不加锁，几个进程同时写时后写的赢，不支持两个工作台同时跑教程。教程层只在当前打开的 Project 等于教程进度绑定的路径时挂载，用户自己的 Project 永远没有教程层。教程对产品的唯一主动操作是导航，不写项目数据，也不向输入框写值。「重新开始」与 `argelanderspace tutorial --reset` 只清空根目录带教程标记的文件夹，且都经两步确认（桌面：点「重新开始…」再在对话框里确认；命令行：给出 `--reset` 再在终端回答 `y`）。范围：只新增这一条，本文件其余条文不变；文件位置与形状、`/api/tutorial`、教程层的挂载与锚定、宿主接口与 `tutorial` 命令的机制见 [architecture](architecture.md#教程进度与-apitutorialin-app-tutorial-票-18)，取舍、否决项与重新讨论的条件见 [ADR 0012](adr/0012-in-app-tutorial-in-its-own-project.md)。来源：应用内教程规格 §6「进度、前置条件与重入」、§5「门控与锚定」与 §9「术语、ADR 与契约」（决策票 07、09、12）。批准：用户 2026-10-21 对应用内教程规格的批准（§9 写明新增本条与其四句内容）。
- **文献仓**（2026-10-23 新增）。新增约束：文献仓是全局数据（[ADR 0007](adr/0007-global-data-scope.md)、[ADR 0013](adr/0013-shelf-copy-not-global-library.md)），与项目之间**只经复制**：项目里的 Work、Doc、标注与文献仓里的副本互不引用、互不影响；项目里删除 Doc 仍是只作用于本项目的全局物理删除，不碰文献仓。**加入**：标注只经服务端标注访问路径读取当前标注（三态规则不变，系统错误不当作 mismatch），归档永不进入文献仓；任一项读不了、校验不过或 Doc 正在处理（busy）→ 整次中止，文献仓零写入、项目数据零改动，如实报告是哪一项。**替换与删除**：同一篇（只认 DOI、arXiv、OpenAlex 号）再次加入时经确认后整条替换，不合并；删除文献仓条目需确认；两者都只动文献仓。**取入**：Doc id 与正文字节保持不变；项目里已有同 id 的 Doc 时跳过它，本地 Doc 与标注一个字节不动；并入已有 Work 时书目只补空字段、项目字段不动；已有非空论证图时保留本地的；取入不触发归档。**并发范围**：文献仓的写入（加入、替换、删除）在跨进程锁内进行，条目先写到旁边再改名就位，失败不留半个条目、不改动已有条目；取入只读文献仓并校验条目完整；取入对项目数据的写入沿用项目现有边界（进程内加锁，跨进程不支持，I013 不因此扩展）。**版本**：带有本版本看不懂的格式版本的条目不取入、绝不改写。**Copilot**：加入、替换、删除、取入都必须经真人确认卡，模型不能自批；CLI 本期不提供文献仓命令。**教程**：教程 Project 里没有文献仓入口。范围：只新增这一条，本文件其余条文不变；标注三态、归档权限、CLI annot 冻结、PDF 原件不可变照旧。批准：用户 2026-10-23 文献仓设计访谈 Q1–Q23 及同日对本条文的批准。（2026-10-23 局部修订一，shelf 票 03 审查。旧定位：「加入」中「整次中止，文献仓零写入、项目数据零改动」。新结论：中止时文献仓零写入；项目数据零改动，唯一例外是标注访问路径对所选标注的 Doc 本来就会做的归档（指纹已知不同的旧当前标注移入归档），它可能在后一项失败前已经发生，结果如实报告。范围：只限这一种归档；其余项目文件仍一个字节不动，未勾选标注的 Doc 不经访问路径、不归档。原因：加入读标注必须走访问路径，三态与归档规则不能为加入另开一套。批准：用户 2026-10-23。）（2026-10-23 局部修订二，shelf 票 04 审查。旧定位：「取入」中「Doc id 与正文字节保持不变」。新结论：LaTeX/文本 Doc 的 IR 里只有 `source` 与 `meta` 身份元数据可以按项目上传路径的既有做法（`stampSource`）写入目标 Work 的 DOI/arXiv（无标识符时为标题），使下次库构建把它放回同一 Work；正文（sections/blocks、图片与其余字节）、Doc id、PDF 原件与标注不变，`source`/`meta` 本就不进标注指纹，取入的标注仍是当前标注。范围：只在取入、且 IR 推出的身份与目标 Work 对不上时；文献仓里的条目字节不改。原因：否则这类 Doc 只能被跳过、永远取不进该项目。批准：用户 2026-10-23。）（2026-10-24 局部修订三，教程加文献仓。旧定位：「**教程**：教程 Project 里没有文献仓入口。」新结论：教程 Project 与普通 Project 一样提供文献仓的全部入口、「文献仓已有」提示与 Copilot 工具；教程第 2 章引导用户把示例文献加入其本人的文献仓，这是用户自己的操作，写入照常是全局数据，重新开始教程不清除它。范围：只撤掉这一句限制；「教程进度与教程 Project」一条（教程对产品的唯一主动操作是导航）与本条其余内容不变。理由与否决项见 [ADR 0012](adr/0012-in-app-tutorial-in-its-own-project.md)「其他」。批准：用户 2026-10-24 教程加文献仓访谈。）
- **项目迁入**（2026-10-26 新增）。新增约束：项目迁入（[CONTEXT](../CONTEXT.md)「数据范围」、[ADR 0014](adr/0014-project-intake-by-interview.md)）由 agent 访谈驱动，写入只经下列业务工具与既有业务工具，不新增导入器，不新增 CLI 写命令。
  **本地 PDF 挂载**：Copilot 可把本机路径上的一个 PDF 挂到当前 Project 里一个已有的 Work。源文件只读取一次、从不以写方式打开，也不移动、改名或删除；挂上的是复制进 dataDir 的那份字节，与用户上传走同一套规则——同一 Work 内逐字节相同则复用，大小与页数上限、可信解析、原件不可变、唯一 owner、元数据、空标注与阅读位置 sidecar、DocMutationRegistry 与 libraryLock 均照「本地 PDF Doc」一节，不另开一套；源文件不是普通文件、读不了或校验不过 → 整次零写入，如实报告原因类别。
  **ADS libraries**：只读用户在 ADS 上的 libraries 及其 bibcode，凭据只从凭据存储读取；工作台从不创建、修改或删除用户的 ADS library。
  **批量 bibcode 导入**：一次导入多条时逐条处理、逐条报告结果；会合并已有 Work 的条目单独拒绝、对该条零写入，其余照常；ADS 不可达的条目失败、不留桩；批量导入不自动排 arXiv PDF 任务。Discovery「保存候选不批量」不变。
  **原文件**：上述业务工具从不写 dataDir 以外的任何位置，所以「迁入只读取或复制用户原有文件，从不移动、改写或删除」只对业务工具成立；Copilot 经 bash / edit / write 的操作（如 scp、解压、写迁入清单）照「Copilot 的文件与命令工具不受本契约保护」一条，由迁入 skill 的规则与逐次确认约束，不在本契约保证之内。迁入清单是 Project 根下的普通文件，不受本契约保护。
  **外部 agent**：经 CLI + skills 只做读取与准备，CLI 冻结面与 I013 不变。**教程**：第 9 章与结束页只做导航，「教程进度与教程 Project」一条不变。
  范围：只新增这一条，本文件其余条文不变；动作名、参数与上限在实施时写入 [library](library.md)。批准：用户 2026-10-26 项目迁入设计访谈 Q1–Q21 及同日对本条文的批准。（2026-10-26 局部修订一，project-intake 票 01 审查。旧定位：「本地 PDF 挂载」中「源文件不是普通文件、读不了或校验不过 → 整次零写入」。新结论：任务入队之前的失败（文件工具设置为关闭、路径不合格、源文件不是普通文件或读不了、读取中被改动、超限、Work 不存在、入队前已知 Doc 正忙）dataDir 一个字节不写；PDFium 可信解析与内存余量检查在与页面上传共用的任务之内进行，任务之内的失败（解析失败——不是 PDF、加密、超页数、内存不足等——或任务运行时才发现 Doc 正忙）不产生 Doc、sidecar、Library 改动与广播，与页面上传一样在 `jobs/` 留一条失败的任务记录，spool 临时副本随即删除。Copilot 会话与操作记录照常写入 `copilot/`，不在零写入之内（与其他 Copilot 工具相同）。范围：只限这条任务记录、临时副本与 Copilot 会话记录；其余项目文件一个字节不动。原因：校验必须走上传同一条路径，不为挂载另写一套或解析两次。批准：用户 2026-10-26；任务内 busy 与 Copilot 会话记录两处措辞经用户同日复审后批准。）
- **操作目录与外部 agent**（2026-10-28 新增；2026-10-29 随 release-0.2 票 01–15 实施，下列被修订的旧条文自此按本条修订）。新增约束：每个业务**操作**（[CONTEXT](../CONTEXT.md)「界面与沟通」、[ADR 0015](adr/0015-one-operation-catalog-for-copilot-and-cli.md)）只定义一次，Copilot 工具与 CLI 子命令由它派生、名称一一对应；外部 agent 经 CLI 与 Copilot 经业务工具得到相同的效果与相同的保护。**单写入者**：CLI 写入命令检测到同一 dataDir 的工作台正在运行时交给 server 执行，否则在本进程内调用同一套服务；同一 dataDir 不再出现 CLI 与 server 同时写入。（2026-10-28 票 02 已落地目录操作的这条路由：实例记录 `<dataDir>/workbench.json`、令牌握手与陈旧记录处理、同 dataDir 第二个 `serve` 拒绝启动，见 [operation-catalog](operation-catalog.md)「运行中的工作台」；令牌是随运行生成的本机凭据，不进日志。既有 16 个命令仍不经此路由，其与 server 并发写的限制照旧。）**确认**：凡在 Copilot 中要真人确认卡的操作，经 CLI 时卡片出现在运行中的工作台里，CLI 阻塞等待，不设超时；CLI 中断即撤回卡片，工作台退出则 CLI 报告已中断；用户拒绝以固定的退出码与错误码区分于执行失败；工作台未运行时这类命令拒绝执行、不自动启动工作台，导航操作同样如此。不以 agent 宿主自身的权限提示或 `--yes` 之类参数替代确认卡。（2026-10-28 票 04 已落地确认卡：退出码 3 `denied`、4 中断、130 Ctrl-C，工作台未运行为 `workbench_required`；见 [operation-catalog](operation-catalog.md)「确认卡」。2026-10-29 票 06：Library 的 `import_works`（含批量 bibcode）、`attach_local_pdf`、ADS libraries 两个读取、`acquire_arxiv_pdf`、`attach_arxiv`、`read_jobs` 进目录；`attach_arxiv` 仅在替换既有 arXiv Doc 正文时要确认卡，其余调用不要；无工作台时任务在 CLI 进程内跑并等到结束（含按 `auto_ingest_arxiv` 排的自动 arXiv PDF 任务，与工作台路径效果相同；2026-10-29 用户裁决），`attach_local_pdf` 经 CLI 不受 Copilot 的 `copilot_file_tools` 约束；逐条报告、合并时拒绝、arXiv 任务排队等既有语义不变，见 [operation-catalog](operation-catalog.md)「Library 领域」。）**冻结面不动**：`annot` 仍真只读；`argument get/put`、`pdf-path` 输出与错误逐字节不变；新命令只做增量，既有 16 个命令不改名。**v0.2.0 范围**：文献主线（Library、阅读与标注、论证图、探索、迁入）与只读 ADS 搜索；Plan、Writer、Mail、文献仓的 CLI 推后，「文献仓」一条中「CLI 本期不提供文献仓命令」照旧。由此局部修订：「Copilot 的文件与命令工具不受本契约保护」一条中「Copilot 经命令调用 CLI 时只用于读」——改为 CLI 写入按本条的单写入者与确认规则执行，Copilot 修改业务数据仍首选业务工具；「项目迁入」一条中「不新增 CLI 写命令」与「外部 agent：经 CLI + skills 只做读取与准备」——改为迁入所用的操作同样有 CLI 入口，外部 agent 可完成整个迁入；「删除生命周期」中「CLI 与 server 跨进程同时 mutate 同 doc 不支持」——同一 dataDir 内由单写入者消除，CLI 删除 Doc 经确认卡。范围：只新增本条并作上述修订；标注三态与归档权限、删除的全局物理语义、凭据只从凭据存储读取、CLI + skills 无 MCP 均不变。原因：人和 agent 共用一套操作，外部 agent 应与 Copilot 效果相同。批准：用户 2026-10-28 Copilot / CLI / Agent 插件设计访谈 Q5、Q11–Q17、Q20–Q23。
- **与 sci-skills 对齐**（2026-11-28 新增；**分批实施中，已落地的部分见下文「落地情况」**——下列各款自相应实施落地之日起生效并修订所指旧条文，落地之前旧条文照旧有效、继续描述现行行为）。取舍见 [ADR 0016](adr/0016-sci-skills-upstream-method.md)、[ADR 0017](adr/0017-argument-graph-shared-schema.md)，词汇见 [CONTEXT](../CONTEXT.md)「论证」「研究流程」。
  **一、论证图改用共享 schema**（修订「论证图（现行）」一节）：论证图的唯一格式是 sci-skills 的共享 schema；文献的论证图仍是 Work 级项目数据，每个 Work 至多一张，存于 dataDir 内的论证库目录，以引用键为文件夹名。不合共享 schema 的内容拒绝写入、零写入；图规则上的问题（环、无人使用却不是 End 的卡片等）不拒绝，由论证检查现算，检查结果永不落盘。写入方必须基于它读到的内容：以内容指纹比对，不符即拒绝并要求重读，不覆盖（取代版本号）。覆盖非空的图的既有规则照旧（页面确认对话框；Copilot 整图替换或清空须经真人确认卡）。旧格式的图文件原样保留在磁盘上，工作台不改写、不删除、不自动转换。出处的跳转不保存，解析不出时只显示文字、不报错。Work 合并的既有规则照旧（幸存者保留自己的图，另一张留在磁盘上不删除）；另加：被并入的 Work 若是论证库成员，结果如实说明有几处引用将失效。重读文献、把文献移出论证库或删除它同样不自动改写引用，动作前告知有几处会失效。
  **二、`argument get` / `argument put` 退役**（修订「CLI 论证图命令冻结契约」与「操作目录与外部 agent」中「冻结面不动」）：两个命令自实施之日起不再读写任何图，调用时 stdout 空、stderr 一行固定文案指向新命令、exit 1；该文案自定稿起冻结。`pdf-path` 的冻结面不变，其余既有冻结命令不受影响。
  **三、论证库目录是研究技能的认可读取面**（修订本节「文献问答必须走 sanctioned CLI/skills，不以内部 JSON……替代文献接口」）：例外只限论证库目录内的 `argument.json`、`reading.json`、`figures/`、`library.json`（论证库的，不是文献库的）、链接清单、`shorts/`、`writing/`，研究技能及其脚本可按路径直接读。文献正文、标注与标注归档照旧只经阅读接口；本例外不开放 IR、文献库的 `library.json` 或任何标注文件。外部 agent 直接写入论证库目录等同于用户手改磁盘：工作台发现变化后刷新，除写入时的内容指纹比对外不另设保护；跨进程同时写同一张图不支持（I013 的边界照旧）。
  **四、`proposals/` 与 `papers/`**：这两个目录是 Project 根下、dataDir 之外的普通文件，以文件为权威，工作台不为它们另存副本。工作台对它们的写入只有用户的三类决定（见第五款）与页面上对 Paper 论证图的编辑；每次写入前重读文件，文件自读取后变过即拒绝并要求重读，写入为同目录临时文件加改名。工作台从不改写提案文件（`round-N.json`）、`table.md`、各 Version（`vN/`）与 `final/`。文件读不了、不合格式或版本不认识时如实报告类别，不重置、不修复、不改写。跨进程同时写同一文件不支持，不加文件锁。
  **五、判定必须由真人作出**：写入对 Conjecture 的判定、对「留给用户决定」各项的决定、对昂贵 Verification 的 go，经 Copilot 或 CLI 时必须过真人确认卡，卡上是将要写入的原文，模型不能自批；工作台未运行时这类命令拒绝执行。外部 agent 或 Copilot 的文件工具绕过操作直接改进度记录，不在本保证之内（与「Copilot 的文件与命令工具不受本契约保护」同性质）。
  **六、子会话**：子会话沿用发起它的 Copilot 会话的工具权限设置与确认卡规则；用户 Stop 同时停止子会话；子会话不能再发起子会话；同一时刻至多一个。
  **七、随包研究技能**（修订 [ADR 0011](adr/0011-copilot-file-and-command-tools.md) 的随包 skill 白名单）：随包内容增加一份钉住版本的 sci-skills，工作台不修改其文本与脚本；运行随包脚本的入口只运行随包目录内的脚本，不接受任意路径。
  范围：只新增本条并作上述修订；标注三态与归档权限、删除的全局物理语义、CLI annot 冻结、PDF 原件不可变、凭据规则、文献仓「只经复制」、I013 均不变。文献仓复制一篇文献时所带的论证图改为该文献自己的 `argument.json`、`reading.json` 与图，不带跨文献连接、论证库的 Audit Note、Short 与校准。批准：用户 2026-11-28 sci-skills 对齐设计访谈 Q1–Q33，及同日对七条草案的逐条批准（「1 我批准」）。（2026-11-29 局部修订与落地记录。批准：用户 2026-11-29 对实施中提出的各项的答复「2到7都按你的建议」。范围：只限下列各点，本条其余内容不变。
  **落地情况**：随包研究技能与许可声明（第七款）、运行随包脚本的入口（第七款）、论证图新存储与读写接口（第一、三款的存储层）、子会话（第六款）已于 2026-11-28 实施；操作与 CLI 的切换（第一款的操作、Copilot 工具与 CLI 部分，第一款补充的 `paper.id` 规则，第二款）与论证库的成员、链接清单、`library.json` 重建和引用计数（第一款「把文献移出论证库……动作前告知有几处会失效」，经「移出成员」确认卡）已于 **2026-11-29** 实施（本地分支，尚未发布）；页面切换与 `proposals/` 的只读读取已于 **2026-11-29** 实施（见下两段）；Work 合并与删除的引用告知、文献仓跟随、`proposals/` 的写入（第五款的三类决定）与 `papers/` 的读写尚未实施，这些部分落地前旧条文照旧有效（其中 Work 合并与文献仓带走仍按「论证图（现行）」的旧规则读写旧格式的图）。
  **第一款的页面部分落地（2026-11-29）**：论证图页面读写共享 schema 的 `argument.json`（内容指纹并发，磁盘变化后刷新），不再读写旧格式的图；只有旧格式图的 Work 由页面只读显示并标明，旧文件不转换、不改写、不删除——旧的页面写入接口自该日起一律拒绝。页面保存要求草稿所产生的整份文件合共享 schema，未写完的内容留在页面草稿里（关面板、切卡保留，离开页面时拦一次，只有「放弃草稿」丢弃，不落盘）；指纹不符时不覆盖，未保存的文字保留，可逐字段套回卡片现状，双方都改过的字段标出并显示对方的值。「论证图（现行）」一节关于页面的条文自该日起由本段取代：「所有写入带版本号」改为内容指纹；「页面的清空有确认对话框」照旧成立，清空即删除该 Work 的 `argument.json`，对话框写明将删的卡、图表与边数。**页面上让某个卡片 id 消失的写入**（删除一张卡、改变卡的种类从而换 id、清空）在动作前告知将失效的引用——提案与 Paper 里的引用、论证库链接清单里的连接与 Audit Note、该 Work 自己 `reading.json` 里点名它的条目；数目读不出时说「至少」或「不知道」，不当作零；点确认时重新核对数目，变了就不写入、先更新数目。这一告知不等价于确认卡的摘要绑定：核对与写入之间仍有极短的间隔。改变种类时同步改写该 Work 已有的 `reading.json` 里指向旧 id 的条目（不创建该文件；它读不了时不改它并在保存前说明），两个文件先后写入：后一步失败则把前一步恢复成原内容并如实说明两个文件内容未变；恢复前发现文件已被别处改写则不恢复、按冲突报告；只有恢复也失败时才出现两个文件不一致，此时如实报告，不说「没有写入」。服务端不照单接受客户端声明的 id 改名：一次至多一条，并核对它确是同一张卡换了种类（核对的范围见 [argument-graph](argument-graph.md)，不比较全部文字）。论证检查的结果随 `argument.json`、`reading.json` 与图表文件的变化作废重算；图规则没有跑完时页面如实显示，不显示为通过；页面不自动创建 `reading.json`。Copilot 的页面上下文是页面显示的 `argument.json`，以内容指纹标识，不含检查结果；旧对话里旧格式的页面记录仍可读回。教程示例因此新增了新格式的论证图，示例版本递增，旧教程 Project 显示「示例已过期」。
  **第四款的读取部分落地（2026-11-29）**：工作台只读地读取 `proposals/`——提案（`round-N.json`，按随包 schema 校验）、进度记录（`round-N.progress.md`，按上游格式解析）与 `table.md`；这一批实施对 `proposals/` **无任何写入**，写入仍待第五款落地。读不了、不合格式、版本不认识、符号链接、不是普通文件、过大、条目过多各按类别如实报告，不解析、不改写、不重置，也不答成「不存在」；记录不存在或读不了时，「等你处理」是「不知道」，不是「没有」。监视有界（深度、文件夹数、每个文件夹的条目数与单文件大小设上限，不跟随符号链接，不打开管道），外部写入后看板自动刷新。「等你处理」只把进度记录里与某一项**逐字对应**、带用户署名与合法日期、且不在说「未决」的 Decided 行当作用户的决定，一行至多对应一项；其余一律列出，至多加「记录里可能已决定」的标注。工作台不验证署名的真伪：直接改进度记录写出这种行的，属第五款所说「不在本保证之内」。研究页打开文件的接口只打开 `proposals/` 内的普通文件，以及所读那一轮的进度记录里页面给出打开按钮的字段点名的 Project 内路径；dataDir 内的任何路径、点开头的路径、符号链接、非普通文件、有多个硬链接的文件、超过上限的文件一律拒绝，第三款「不开放 IR、文献库的 `library.json` 或任何标注文件」因此对这个接口同样成立。打开时不跟随符号链接并在读取前复核所开的就是所问的文件；在没有内核路径核对的平台（macOS、Windows）上这是降低而非杜绝并发替换的残余，实测见 [research](research.md)。`proposal.list` / `proposal.read` 是只读的目录操作（Copilot 工具与 CLI 同名），答复有界、可续读且不丢内容，文字带不可信标记；Copilot 的研究页上下文不含文件正文。系统指令写明页面只读、判定与决定和 go 由用户作出、模型不得代写。
  **第二款落地（2026-11-29 生效）**：`argument get` 与 `argument put` 自该日起不读写任何图。给这两个子命令的参数（含 `--help`）一概 stdout 空、exit 1，stderr 恰为下列一行（末尾换行），该文案自该日冻结，由 `packages/cli/tests/argument.test.ts` 的 golden 钉住：
  `error: "argument get" is retired and no longer reads any graph; use "argelanderspace argument read" instead`
  `error: "argument put" is retired and no longer writes any graph; use "argelanderspace argument replace" instead`
  不在冻结之内的三种情形（都发生在进入子命令之前，属「不冻结的用法错误」同类）：程序级选项 `--version` / `-V` 照旧打印版本并 exit 0；全局选项缺值（如 `--data-dir` 后无值）是用法错误；`help` 命令（`argument help get`、`help argument put` 等）照旧打印帮助并 exit 0，帮助文字写明该命令已退役。「CLI 论证图命令冻结契约」里 `argument get`、`argument put` 两节与其「约定」「不写盘」中关于这两个命令的条文自该日起不再是现行契约，只作历史保留；`pdf-path` 一节照旧冻结，其输出逐字未变。「论证图（现行）」一节中「所有写入带版本号」对操作、Copilot 工具与 CLI 改为内容指纹（第一款），「CLI 整图写入覆盖非空的图须带显式的替换标志」改为 `argument replace` / `argument clear` 须经运行中工作台的真人确认卡、工作台未运行时拒绝执行（与「操作目录与外部 agent」的确认规则一致）；整图清空的含义是删除该 Work 的 `argument.json`（共享 schema 下空图不是合法文件），`reading.json` 与 `figures/` 不动。
  **论证检查的如实性**（第一款「由论证检查现算」的补充）：检查结果必须说明图规则那一段是否确实执行；上游脚本在图规则之前停下（缺 `reading.json`、悬空边等）时不得报成已检查。读取论证库目录与旧格式图文件时，不是普通文件的目录项（管道、套接字、设备、目录）一律按读不了处理、不打开，任何写入因此拒绝，不覆盖。
  **第一款补充**：论证库里每篇文献的文件夹名就是引用键；只有含空格、`/ \ : * ? " < > |`、`%`、控制字符、首尾的点或属于 Windows 保留名的键，才把这些字符写成 `%XX`（映射可逆）；两个只差大小写的键，后来者拒绝。经工作台写入时，`argument.json` 的 `paper.id` 必须等于该 Work 的引用键，不一致拒绝、零写入；外部直接写入的文件若不一致，作为论证检查的发现显示。已存在的 `argument.json` 读不了、不合 schema 或版本不认识时，写入一律拒绝，不进入内容指纹比对。
  **第三、七款对「运行随包脚本」入口的定性**：旧定位：第三款写「例外只限论证库目录内的……」，第七款写「入口只运行随包目录内的脚本，不接受任意路径」，未区分读与写。新结论：**写入是保证**——该入口只写固定位置（论证库目录里的 `library.json`；`proposals/<name>/` 下由 `progress init`、`proposal convert` 生成的文件），已存在的目录项不覆盖，`library.json` 的写入原子并在工作台内加锁；**读取是护栏，不是安全边界**——位置检查、`..` 与符号链接的拒绝、文件夹遍历，是为了让照说明行事的 agent 不把内部 JSON 当文献接口用（第三款的本意），不防本机上有意绕开的调用方：无工作台时 CLI 的 Project 根是当前目录、dataDir 可由命令行指定，调用方本来就以用户身份运行，Copilot 的读文件工具同样不限路径。Copilot 的文件工具设置为「关闭」时不提供这个入口的工具；CLI 不受该设置约束。原因：三轮独立审查表明读取限制在无工作台的 CLI 路径上不可能成为针对调用方的保护，而写入一侧三轮均未被攻破。
  **第四款补充**：经「运行随包脚本」入口由上游脚本写出的文件，算作 agent 用脚本写的，性质同 agent 直接写文件，不算工作台自己的写入；第四款「工作台对它们的写入只有……」「写入为同目录临时文件加改名」不适用于它们，工作台对它们的保证只限上一段所列。
  **第六款补充**：「同一时刻至多一个」按每个 Copilot 会话计，不同 Copilot 会话可以各有一个子会话。子会话与发起它的 Copilot 会话共用用户给过的「本会话内允许」：会话里已给的允许对子会话生效，在来自子会话的确认卡上给的允许也延续到该会话之后的运行；这个允许只能由真人点击设置。子会话里发出的 Mail 的 8 秒撤销与删除 Task 的撤销，在 Copilot 面板上与主会话的同样可用。子会话未完成（被停止、失败或中断）时，交回的结果列出它已执行与结果未知的写操作。）

## Agent 输出冻结与回归策略必须分开

**2026-09-01 已退出 Python→TS 重构期**：bug-for-bug、Python 逐字段 parity 作为项目通用验收基线退役。普通 golden 可按行为变更从 TS 管线自洽重冻并人工抽查，不能因此恢复旧行为。

**但 Stage 6/7/8 的明确 agent 接口冻结继续有效**（Stage 6 Q7；Stage 7 硬约束；Stage 8 硬约束）：

- 既有 search/read/show/ref/note/label/list 命令面、markdown token、bib/ref JSON、深链接格式不擅改；golden `.md` 不重冻，继续作冻结守卫。
- 新命令 **annot 自诞生起入冻结面**。字段、顺序、排序、stdout/stderr、错误形态等详见本文件“CLI annot 冻结契约”。新增能力不等于可以顺手改旧接口。
- JSON fixture 的 agent 不可见 meta/图尺寸等增量可以走普通回归更新；已验证的每篇具体内容修正、原结构 id 位移，不等于获得无限输出变更授权。影响冻结面时先明确新决定，不借“普通 golden 可重冻”绕开。
- `search` 空 note 提示刻意走 stderr，stdout JSONL 可 pipe；`annot` mismatch 不能返回旧标注，也不能为了修文案偷偷改冻结输出。

冻结是在项目脱离重构后单独成立的契约，不能随旧重构细录一起删掉。

## 文档标注：独立用户数据

来源：2026-09-10 Stage 8 产品定位、Q1–Q20 与用户终稿四修正；2026-09-12 关闭。实施细节见 [annotations](annotations.md)。

- 标注属于 **doc 而非 work**，数据在 annotations sidecar，不进 render IR。
- 标注 = 目标位置 + 内容，高亮只是显示。target 三型 document / structure / text；文本任意重叠。
- body Markdown+数学，校验 trim 非空但保存原始字节；target/snapshot/created_at 创建后不可变，移动位置必须删旧建新。updated_at 仅 body 字节变化时 bump。
- 只保证所属 doc 的当前内容成立；**不同内容原位替换 → 整批失效归档**，同指纹重摄入保留。不做逐条 salvage、置信度、自动 re-anchor、隐式 migration 或跨 doc 自动迁移。
- 想保留旧标注就保留独立旧 doc；quote/snapshot 是显示与未来显式迁移的参考，不作为本阶段自动定位/逐条有效性检查。
- canonical text 使用 UTF-16 offsets，math/cite/xref 原子段；选到内部则创建时扩到完整段。跨容器/跨块拒绝并提示；正文 DOM 不嵌套 span，CSS Custom Highlight 负责重叠。
- 无 author/status/thread/color/kind 等提前扩展，无纯无 body highlight、reference target、右键菜单。结构 target 的 `kind` 判别字段不等于引入上述 annotation 分类字段。

### 内容指纹三态硬规则（保留原规则与异常分支）

指纹是 annotation-addressable rendering 的 SHA-256 canonical projection，包含 id↔内容绑定与资产内容 hash，非论文语义版本。完整投影在专题中，以下规则为数据保护权威。

1. **fingerprint 成功且相同** → annotations 正常有效；
2. **成功但不同** → 确定的文档替换：归档 current、建绑定新指纹的空 current；
3. **无法计算** → 系统错误，**绝不当 mismatch**：保留全部用户 annotation 原状，不归档/不删除/不重写 current/不广播 invalidate。
   - doc 不存在 → 404，不碰 annotations；
   - IR JSON 损坏/schema 无效 → 500 / CLI exit 1，不碰 annotations；
   - current.json 损坏/schema 无效 → 500 / CLI exit 1，**绝不静默 reset**；
   - IR 无 `imgPath` → 正常“无资产”，canonical 中写明确 null/absence，不算失败；
   - IR 声称有 `imgPath` 但 asset 丢失/不可读/hash 失败 → fingerprint 失败 → 500，不碰；
   - archive 写入/rename 失败 → 原 current 必须保持，返回 500；
   - **特殊中间态**：旧 current 已成功入 archive、但新空 current 创建失败 → 用户数据已安全在 archive，返回 500；下一次访问允许重建新 current。**只有新 current 完整建立后才广播 `invalidate`**。

不能把这段压成一句 fail-closed，不能把系统错误当正文替换。

**文本 Doc 的生成同样受此三态约束**（Copilot 票 25、28）：生成器是发布边界而不是归档者，**永不归档、永不广播 `annotation.changed`**，归档只发生在标注 GET/PUT 访问路径（`ensure` 仍是唯一归档者）。候选内容指纹与已发布内容相同则发布并保留标注；不同且当前标注为空（或不存在、或已因更早的未归档发布而过期）也直接发布；**不同且当前标注非空 → 返回 409 `confirmation_required` 及影响（将被归档的标注条数、标注 rev、旧/新指纹、源 rev/已发布源 rev），零写入**，只有真人在页面确认卡上点击后，才把这些值原样随 `confirm` 回传；服务端在与写入同一临界区内重新读取并逐项比对，任何一项变化（源已保存新版本→`stale`；其余任何一项——Doc id、标注数、标注 rev、新旧指纹、已发布源 rev——不再相符→409 `confirmation_changed`，**即使此时已无风险（标注已清空、指纹已相同、首次生成）也照样拒绝而不发布**，仍有风险时附最新影响，已无风险时不附，用户重新生成即可）都不发布；确认绑定 Doc id，A 的确认不能用于 B。成功结果的 `replacedAnnotations` 如实报告这次发布留给下次标注访问去归档的条数（保留或无标注为 0）。等待确认期间不持有业务锁或 writer pin。标注/已发布正文/指纹无法读取或计算 → 500（`annotations_unreadable`/`reading_unreadable`/`fingerprint_failed`/`asset_unreadable`），不触碰 IR、current 与 archive 的任何字节，也不能用确认绕过。发布前失败（含 `publish_failed`）保留旧 IR 与标注；发布后随后的标注访问若在归档/新 current 阶段失败，沿上文中间态规则如实报 500（旧批次已安全在 archive、下次访问重建），正文**不回滚**。机制见 [library](library.md#文本-doccopilot-票-25)；模型与 agent 的文本工具（票 29）只能请求：工具参数里没有 `confirm`，遇 409 `confirmation_required` 只生成绑定该 Doc 与全部 impact 值的真人确认卡；仅在真人点击批准（点击时已按生成自身代码只读重验，系统错误如实报错而非当作「已变化」）之后，宿主才把卡上的 impact 作为 `confirm` 回传，服务端在发布临界区内再次逐项比对；该次生成写入前先记入操作日志，重启后如实报告结果未知而非「已过期」。

### 归档权限与 PUT

- **归档权威仅 server GET/PUT annotations 访问路径**，共享幂等 ensureCurrentAnnotations；watcher 只通知，不承担归档写操作。未来若 eager，只可在确定性 ingest/job 完成边界另行设计。
- **CLI annot 真只读**：自行算 fingerprint，match 输出，mismatch 空 stdout+固定 stderr note，零写盘零归档。冻结文案含“archived”也不表示 CLI 实际归档。
- archive 字节原样保全外部未知键，不经 zod round-trip 重写；归档前仍做合法性 gate。UTC 毫秒名+旧指纹前8，碰撞加 -N，绝不覆盖已有档案；archive 对正常 reader/agent 不开放。
- 新 fingerprint epoch rev 从 0 开始，**PUT 必须双校验**：请求 fingerprint 不同 → ensure 后 409 document changed；相同而 rev 不同 → 409 rev mismatch；基础设施错误 → 500，不得假装 reload 成功。
- 文本创建目标遇 epoch 改变不能静默转为结构标注；应关闭并要求重新选。编辑草稿在 document-changed 后保留但禁存。
- Copilot 的标注写入（`reader` 工具）经同一 `annotations-access` 的 `commit`（原 `commitAnnotations`）处理（与 PUT 同锁、同 ensure、同指纹+rev 双检查、同三态）；工具层不自行 ensure/归档/写文件，不读 archive；机制见 [annotations](annotations.md#copilot-写入-latex-标注票-19)。PDF 工作台标注的 Copilot 写入同样不走 LaTeX ensure/归档：在 `annotationLock` 内经 core `commitPdfAnnotationChange`，对原件不可变 SHA-256 与 sidecar rev 双检、保留未知键、原子替换，PDF 字节永不改，见 [annotations](annotations.md#copilot-写入-pdf-标注票-21)。

### 删除生命周期

`DELETE /api/paper/:doc_id` 是 **全局物理删除**：output + annotations（含 archive）一起删，扫描全部 works 摘除 doc_id，剩余 doc_ids[0] 自然递补为主，立即广播 library.changed。不是只从当前 work 解除关联。

- server 已知同 doc queued/running mutation → DELETE busy 409；反向删除中 upload 不得写入。DocMutationRegistry 生命周期互斥，不仅是 libraryLock。
- workspace 显式三态：删非 current 不变；删 current 且该 work 有剩则切新主；无剩则 currentDoc=null，并主动更新 paper list，不能等 watcher 碰巧修好。
- CLI 与 server 跨进程同时 mutate 同 doc 不支持，不做 filesystem lock；CLI 文档删除命令未提供。
- Copilot `library.delete_doc` 复用同一全局删除处理，永远要真人确认卡（与对话框同范围文案，列出所有持有该 Doc 的 Work 与标注计数；模型不能自批）；库步骤为窄写入、只写 library.json，见 [library](library.md) 的“Doc 删除（Copilot 票 16）”。
- **文本 Doc 的删除**（Copilot 票 25）复用同一全局物理删除：`output/<id>/` 内的文本源（含尚未生成的文字）、图片、已生成的阅读正文，加当前/归档标注，并摘除所有 Work 关联；来源 PDF 只是文件关系，**不级联删除**。从未生成的草稿没有阅读正文，无标注可绑定，删除确认里的标注数仅当 `annotations/<id>` 确实不存在时才为已知 0，目录存在则是未知（不推断为 0）；页面对话框与 Copilot 确认卡用同一服务端判断。详见 [library](library.md#文本-doccopilot-票-25)。
- 绕过入口手动 rm output 后 orphan annotations 不自动清理，**无访问保证**，不能写成已有 migration 输入渠道。

### 本地 PDF Doc（Web 上传与只读基础阅读）

本段只增加新 PDF 分支；既有 LaTeX IR、三态归档、CLI annot 冻结和 Writer 契约不变。

- 一个 PDF Doc 恰好属于一个现存 Work，owner 仅由 Library 的 Work–Doc `doc_ids` 关联推导。同一 Work 内同 SHA-256 且逐字节相同的**用户上传**复用已关联 PDF；跨 Work 必须是新的 Doc、新物理文件、新 sidecar。用户主动 arXiv PDF 重新获取每次成功均为新 Doc，即使 bytes 相同；同一次在途请求重复提交才复用 Job。不是全局共享内容存储。
- PDF metadata 记录来源、UTC acquisition time、原件 byte length 与 SHA-256、页信息。arXiv PDF 来源记录规范 arXiv ID，不要求也不伪称已核实官方 `vN`；本功能不查询额外 arXiv version API。原 PDF bytes 不可变。
- PDF 是不可变原文件；无 PDF 原位替换。单文件硬上限 50 MiB，25 MiB 起显示资源警告，可信解析最多 100 页；PDFium 探测串行，低于 512 MiB 进程外空闲内存则拒绝启动（2026-10-16 局部修订，desktop-app 票 30。旧定位：本句「空闲内存」，实现一直是 `os.freemem()`。新结论：「空闲内存」指按平台取的**可用内存**——Linux 为 `/proc/meminfo` 的 `MemAvailable`（Node 24 的 `os.freemem()` 在 Linux 上本来就读它，本机 Node 24.15.0 实测两者一致），macOS 为 `vm_stat` 的 free＋inactive＋speculative 页，Windows 及其他为 `os.freemem()`（Windows 上即可用物理内存），取不到时退回 `os.freemem()`；取法与理由见 [library](library.md)，代码 `server/src/available-memory.ts`。512 MiB 阈值、两处检查点〔PDFium 探测、PDF 物化〕与拒绝语义不变，不扩大任何权限。范围：这一条余量检查。原因：macOS 上 `os.freemem()` 只数完全空闲的页，平常远低于 512 MiB，runner 上的 PDF 上传因此被误拒〔票 30 第一轮 run 38819382648〕。批准来源：用户 2026-10-16 在票 30 裁决将 os.freemem 问题并入本票修。）超过 100 页需先完成虚拟化及复杂样本实证。
- 完整原始 bytes 成功通过固定 EmbedPDF 2.15.1/PDFium 可信解析后，Server 才创建版本化 PDF metadata、空工作台标注 sidecar、null 阅读位置 sidecar 并挂载 Work。失败的临时目录不作为 Doc；不按 PDF 标题 seed Work。Library rebuild 保留既有 PDF 关联，不猜测恢复丢失 owner。
- PDF Reader snapshot、原件和 sidecar 每次访问独立验证：metadata `doc_id`/schema、唯一 owner、原件 byte length+SHA-256、标注 sidecar schema 与 `doc_id`/hash 绑定。前端再 hash 校验实际收到的原件 bytes，把同一 buffer 交给 SDK；不让 SDK 按路径另取文件。响应 no-store。
- 可计算且不同的 hash → **409 document changed**；原件/metadata 缺失或不可读、hash 无法算、annotation sidecar 损坏或未来 schema、归属不唯一 → **500（所有权不唯一是数据一致性错误）**，未知/unowned Doc → 404。已知错误不触发清空、迁移、归档、重绑 hash、写空替代 sidecar 或通知成功；旧数据 bytes 原样保留。
- Reading position 是独立 per-PDF-Doc 用户数据：`reading-position.json` 版本 1 的 `position` 为 `null` 或 `{page_index, x, y}`；x/y 是归一化可见页坐标，按 Reader 视口中心记录，缩放和旋转无关。它绑定固定 PDF SHA-256，有独立单调 `rev`，不与 annotations.rev 共享。`GET/PUT /api/paper/:doc_id/pdf/reading-position` 验证 owner、同一份原 PDF bytes/hash、sidecar schema/binding 和页范围；PUT 对独立 expected rev 检查并以同目录临时文件+rename 原子替换。rev 冲突返回 409，不覆盖新值；busy、content-changed、坏/未来/缺失 sidecar、读取/写入/rename 失败分别拒绝且保留原 bytes，不生成空初始 sidecar。PDF snapshot 仍可提供经验证正文/标注，进度异常通过 `reading_position.status="error"` 单独呈现。PDF Reader 合并滚动写入、同 Doc 串行并只接纳当前代；失败后的显式 Retry 先重读绑定正确的 sidecar：expected rev 未变化时重发当前最新位置，新 rev 已保存相同最新位置时确认已保存，否则保留本地最新位置并继续报告冲突，不重放 Retry 开始时的旧 capture。若初次 snapshot 进度读取失败但 Retry 能读到合法现存 sidecar，则在没有 explicit link/当前会话用户接管时恢复其位置；迟到回复受 Doc/用户输入代际保护。深链接优先于恢复，用户 wheel/keyboard 接管取消迟到恢复，`pdf-reading-position.changed` 仅作通知、不驱动其他标签页跳动。
- PDF 初始 annotations 是绑定同一不可变 SHA-256、rev 0 的空集合，reading position 是独立 rev 0/null 文件；Published PDF 意外缺 sidecar 按数据错误，不当作首次打开。Ticket 05/06 提供独立 PDF sidecar 与 `PUT /api/paper/:doc_id/pdf/annotations` optimistic-revision 写入，启用 rectangle/page_comment/document_comment 及从真实文字层选择创建的 highlight/underline/strikeout。跨页文字目标是一条逻辑标注，含不可变 quote 与按页分组的归一化页局部矩形；无文字层时不生成文字 target。`GET /api/paper/:doc_id/pdf/annotations/count` 读取 PDF sidecar 的真实计数，损坏/不可读是未知错误而非零。PDF 内嵌标注始终只读且不进入工作台集合；绝不将工作台标注写回原 PDF，也不走 LaTeX ensure/archive。完整字段、坐标与保留未知字段说明见 [annotations](annotations.md)。
- PDF 发布、去重和物理删除复用 DocMutationRegistry 双向互斥与 libraryLock 发布临界区。删除 PDF 同时移除原件、metadata、工作台 sidecar 和全局 Work 关联，主位递补；跨进程文件事务仍不承诺。

### Reader 与 annotations 共同 epoch（2026-09-13/14）

来源：epoch-review D1–D9、已批准 v2 及最终验收，原文见 [history](history.md)。I001 已修，以下长期取舍不随工程关闭失效：

- 正文/标注/资产由同次一致性读取共同接纳，不能凭相同 docId、Promise.all、mtime 或随机图片 URL 猜 epoch。同 fingerprint 不代表完整 IR 不变，仍接纳新 IR；rev 仅同 epoch 写锁，不是正文版本。
- 更新/失败保留旧文字布局与当前页面会话草稿；图片占位、高亮隐藏，标注写入/创建/定位及旧导航暂停。失败有明确状态和手动重试，不无限自动重试；确定 doc 不存在则 missing。
- 创建草稿文字需新选目标后由用户**显式**使用，不自动绑定/保存；跨 fingerprint 编辑草稿保留但禁存。不保证 F5/关闭浏览器/切 doc 后恢复，不新增持久草稿或迁移。
- 图必须校验实际返回 bytes 与已接纳 manifest 的 hash；不保历史图片、不新增资产 watcher，单独手改资产无通知不承诺即时发现。不借 server 强化校验改变 CLI legacy 行为或冻结错误形态。
- 图片首次失配只给一次追加自动 coherent GET，所有通知/尾随请求共用额度；额度用尽后即使曾短暂 ready，也不能凭后续通知重新开额度。只手动重试或切 doc 重置。可能因重复/自发 invalidate 而要求手动重试，是用户明确接受的保守取舍。
- server 已知 queued/running 内容 mutation 或删除 busy 时不读半成品、不 ensure/归档/广播 invalidate；只做 library rebuild 的全局 refresh 不等于正文 busy。server 同步临界段不等于跨进程文件事务。

完整接纳/草稿/图片规则见 [annotations](annotations.md)，原指纹三态及错误分支全部不变。

## 论证图（现行）

（2026-11-28：本节与下文「CLI 论证图命令冻结契约」已有获批的修订，见「产品与执行边界」的「与 sci-skills 对齐」一条第一、二款。2026-11-29 起操作、Copilot 工具、CLI 与页面的部分都已按该修订生效，见该条「落地情况」「第二款落地」与「第一款的页面部分落地」；本节现在只对尚未切换的部分——Work 合并与文献仓对旧格式图的处理——继续描述现行行为，其余条文作历史保留。）

来源：2026-10-11 至 10-12 论证图设计访谈；归属取舍见 [ADR 0009](adr/0009-argument-graph-work-owned.md)。以下是必须成立的边界；机制见 [argument-graph](argument-graph.md)。数据层、读写接口、视图、手动编辑、Work 合并跟随、CLI、Copilot 工具与整图替换确认卡均已实施并经工程核查；用户终验于 2026-10-13 通过，CLI 命令的冻结面自该日生效（见「CLI 论证图命令冻结契约」）。

- 论证图是 **Work 级项目数据**，每个 Work 至多一张，不是 Doc。它不参与内容指纹、标注归档或 Doc 的全局物理删除；出处的跳转目标不受保护，失效时只剩显示文字。
- 存储允许环，自环是结构错误、直接拒绝。同一对论证、同一角色至多一条边。只有论证的短标题必填；缺 Claim/Grounds/Warrant 是审计发现，不是写入失败。审计结果永不落盘。
- 所有写入带版本号：写入方必须基于它读到的最新版本，否则拒绝并要求重读，不覆盖。页面未保存的文字在冲突后保留，但需要用户重新应用。
- **覆盖非空的图**：页面的清空有确认对话框；Copilot 逐条增删改不需确认，整图替换或清空非空的图必须经真人确认卡（写明将被替换的论证数，模型不能自批）；CLI 整图写入覆盖非空的图须带显式的替换标志。
- **Work 合并**：幸存 Work 没有图时接手被并入 Work 的图；两边都有时保留幸存者的，另一张留在磁盘上不删除、不展示，并在结果中如实说明。Copilot 路径对会合并 Work 的导入照旧整条拒绝。
- 跨进程同时写同一张图不支持，不加文件锁（I013 的边界同样适用）；工作台发现磁盘变化后刷新页面。
- 新的 CLI 论证图命令在发布后进入冻结面：`argument get` 读出的 JSON 带 `version: 1`；`argument put` 的输入文件可省 `version`（写了必须是 1），成功输出是 `{work_id, rev, link}` 一行、不含 `version`（2026-10-13 修订：原句「读出与写入的 JSON 带 `version: 1`」与终验通过的实现不符，按实现改写）。字段、键序和错误形态的改动需要新的明确决定。实现与原型验收完成之前不算发布；用户终验已于 2026-10-13 通过。既有冻结命令的输出不因此改动。命令为 `argument get` / `argument put` / `pdf-path`；每个命令每种结果的 stdout / stderr / exit code 见「CLI 论证图命令冻结契约」（2026-10-13 生效），机制见 [argument-graph](argument-graph.md)「CLI」。

## 用户日志（2026-10-13 新增）

来源：desktop-app 设计访谈与规格的「日志」；用户 2026-10-13 一次性批准的约束变更清单中的新增 1（日志隐私规则进硬契约）与新增 5（日志目录是新的全局数据）；「引擎内建错误类型的消息也丢弃」与「由标题或本地文件夹名派生的标识符写成哈希」是用户同日在票 06 实施中的裁决。本节只新增约束，不改动其他条文。机制、各字段的具体检查与数值见 [architecture](architecture.md#用户日志)。

- **不进用户日志的内容**：凭据；邮件正文、地址和服务器应答；文献正文；标注、笔记、稿件的内容；Copilot 对话内容。文献标题不进，只记标识符。由标题或本地文件夹名派生的 Work / Doc 标识符不原样进日志，写成哈希（用户 2026-10-13 裁决）；哈希不加盐，同一个标识符每次得到同一个写法，所以知道或猜到标识符的人可以核对某条记录说的是不是它。**例外（用户 2026-10-13 在 desktop-app 票 08 的裁决）**：编译失败的记录可以带缺失文件的文件名，只限扩展名在代码写定名单内的 TeX 发行版一类文件（宏包、文类、字体度量、参考文献样式等）——这些名字取自文档可控的文本，用户自己起名的 `.sty` 等也在其中——并且名字须合乎不含目录与空白的短文件名形态、有长度上限、每条记录有个数上限，不合的不记；其余缺失文件只记扩展名（须在另一张写定名单内，否则写成固定值）。
- **由日志模块的接口保证，不靠调用方自觉**：一条记录是创建 logger 时在代码里列出的事件名之一，加若干具名字段；logger 没有接收文本的方法，不在事件表里的事件名不写出，不是由字段构造函数产生的字段值不写出，字段名只能是小写标识符形态的短名。事件表之外，日志模块自己还会写两种内容固定的记录：收到不在事件表里的事件名时写一条拒绝记录（不带原事件名与任何字段），单次运行写满大小上限时写一条截断标记。字段只有标识符、枚举值、数字、时长、路径、网址、错误七种，没有接收句子的种类。其中标识符、路径、网址的主机，以及错误的名称与错误码，仍是内容来自调用方的字符串，接口只保证它们各自受下列限制，限制之内的内容它分辨不了：
  - 标识符：不含空白与 `@` 的 ASCII 短串，有长度上限，不合的整体写成占位符。Work / Doc 标识符有专门的字段：只有形态上由 DOI、arXiv 号、OpenAlex 号或随机数构成的才原样写出，其余（含判断不了的形态）写成前缀加哈希，同一个标识符每次得到同一个写法；通用的标识符字段遇到已知的标题派生形态也写成哈希。
  - 枚举值：必须是调用处给出的那张表里的值，否则写成占位符；这张表由调用处的代码提供。
  - 路径：只接受绝对路径形态，其余写成占位符；用户主目录写成 `~`，控制字符、bidi 控制符与零宽字符被替换，有长度上限。主目录之下的文件夹名（例如项目文件夹名）照实写出，例外是开头形如由标题或本地文件夹名派生的 Work / Doc 标识符的路径段（文件夹名或文件名，含经过 URL 编码的写法）：这一段写成哈希，与标识符字段对同一个标识符的写法相同，代码写定的文件扩展名保留。记录里的每一处路径都按这条规则写：路径字段、系统错误的路径、原因链各层的路径、调用栈帧的文件位置。
  - 网址：只留协议、主机与端口；协议须在代码写定的名单内，主机（连同端口）有长度上限，其余写成占位符。
  - 错误：记名称（须是标识符形态的短名，否则写成 `Error`）与错误码（数字，或限定字符集内的短串——按上面通用标识符字段的规则写出，已知的标题派生形态写成哈希；不合的不记）；系统错误另记系统调用名，以及——调用处没有要求省略时——路径（按上面的路径规则；调用处要求省略时原因链各层的路径同样不记。用户 2026-10-13 在票 07 实施中的裁决）；调用栈每帧只有文件位置（按上面的路径规则）与行列号，不含函数名。栈文本的首行（名称与消息）按错误当前的名称与消息从开头切除，对不上时不记调用栈；错误的消息在栈文本生成之后被改写、或栈文本被换成别的内容，而它的开头仍与当前的名称与消息相符时，接口分辨不了，其后形如栈帧的行会按帧的规则写出。原因链按同样的规则逐层记录，层数有上限；抛出的不是 Error 时只记它的类型。**消息文本默认丢弃**，只有错误类型自己明确声明「消息不含运行时值」才保留（保留的消息仍替换主目录、控制字符、bidi 控制符与零宽字符，并有长度上限），引擎内建的错误类型也不例外。
- **日志目录是全局数据**（[ADR 0007](adr/0007-global-data-scope.md)）：全局数据目录下的 `logs/`。并发范围：每个长时间运行的进程每次启动写它自己的一个文件，不写别的进程的文件；启动时的清理（保留的文件个数与合计大小有上限，数值见 [architecture](architecture.md#用户日志)）尽力而为、不加锁，几个进程同时清理最坏是多删或少删几个旧文件；仍在运行的进程，其文件被后启动的进程清掉时只丢那一份日志。日志丢失不影响任何用户数据。
- **应用不自动上传日志**（2026-10-14 新增，desktop-app 票 14）。新增约束：工作台不会自动把用户日志、诊断包、编译失败日志或其他运行记录发往工作台以外的任何地方——没有自动上传、遥测或崩溃上报。诊断包只在用户点击「导出诊断包」时生成，作为该次请求的应答交给用户保存，发不发、发给谁由用户决定；编译失败日志含论文或稿件的源码片段，只在用户在导出对话框里勾选时放进包里，默认不勾。范围：只新增这一条，本文件其余条文不变；机制与诊断包的内容、略去规则见 [architecture](architecture.md#诊断desktop-app-票-14)。来源：desktop-app 设计访谈与规格的「诊断」（「不做自动上传、遥测或崩溃自动上报」）与 User Story 68。批准：用户 2026-10-13 批准的新约束（desktop-app 票 14「契约与文档」）。

## 设置与 config.toml（2026-10-13 批准，desktop-app 票 10 写入）

来源：desktop-app 设计访谈的「设置」一节与规格的「配置文件按行修改」「设置接口与页面」；用户 2026-10-13 一次性批准的约束变更清单中的修改 7（`config.toml` 从只读改为可由设置页按行修改）。本节只记这一处修订，不改动其他条文。机制见 [architecture](architecture.md#设置接口文件监视与界面偏好desktop-app-票-10)。

- **`config.toml` 可由设置页按行修改**（局部修订）。旧定位：`config.toml` 对工作台只读，只由用户手改，工作台的任何进程都不写它；这一点此前没有在本文件单列成条，是「工作台的配置只有 `config.toml` 一个来源、每次现读」之下的既有事实（见 [architecture](architecture.md#数据与配置)）。新结论：运行中的 server 可以经设置接口修改 `config.toml`，一次只改一个键，只动该键所在的那一行——改它的值、删去该行以恢复默认、或在所属分组末尾新增一行；其余字节原样保留，包括注释、未知键、空行、换行符风格与文件开头的字节序标记；写入在跨进程文件锁内重新读取、修改，再原子替换。范围：只有设置页的修改接口这一条写入路径，并且只限设置 schema 标为可由页面修改的键；CLI 的任何命令仍不写 `config.toml`；读取规则不变（CLI 的严格读取、已知键的值出错时只点名键不回显值、`data_dir` 只接受相对路径）。原因：设置要能在界面里改，文件同时仍要能手改、带注释、可分享。批准：用户 2026-10-13 一次性批准的约束变更清单中的修改 7。
- **坏文件不自动重写**：工作台不重写、不重置、也不「修复」用户写坏的 `config.toml`。页面无法安全修改某个键时——该键或它所在的分组以点号形式、行内表、多行字符串或表数组写成，该键出现多次，或修改后的自检不通过——拒绝这一次修改并给出原因类别，文件字节不变。文件整体无法解析或读不了期间，设置页对 `config.toml` 里的键只读，修改接口一律拒绝，直到用户自己把文件修好。拒绝原因与问题清单只有键名和类别，不带值。批准：同上（设计访谈「设置」：「绝不自动重写或重置文件。整体无法解析期间设置界面只读」）。

## CLI annot 冻结契约

`annot <doc_id>` 直读磁盘、自算 fingerprint，不走 HTTP、不触发 ensure 写归档。match 输出 current JSONL；mismatch 隐藏旧标注，stdout 零行、exit 0、stderr 固定：

```text
note: document content changed since its annotations were written; they are archived and not shown
```

该文案含 archived 是已冻结措辞，不代表 CLI 真的归档；server 下次访问才归档。零 annotations stdout 空且无 hint。unknown doc 复用 error+候选列表；其余 error: <msg>、exit1。corrupt IR 不带路径是已记录既有 helper 形态。

每行键序冻结：

`id, doc_id, target, context, body, created_at, updated_at, link`。

排序：文档阅读序，document 在前，与 web sortAnnotations 同序（500轮对拍）。先物化全部输出行再打印，坏 target 不得先吐半份输出。

- target 直接用存储 contract，不新造 agent target。
- context 按类别提供：document 只有 title；section/float 走 section_id+section_path；text/paragraph/list 另带完整 canonical container_text。不能为所有类型伪造相同字段集。
- equation/figure/table/code/algorithm 完整正文由 show 读取，section/full doc 由 read；annot 只告诉 agent 用户在何处留了什么意见。
- link `/doc/<doc_id>#ann-<annotation_id>`，端口取 config.toml `port` > 1859。（2026-10-13 修订，desktop-app 票 05。旧定位：原句「端口链沿用 env > config >8000」，即环境变量 `ARGELANDERSPACE_PORT` > config `port` > 8000。新结论：config.toml `port` > 1859，环境变量不再读取，设置了也不起作用。范围：只改 link 里端口数字的来源与默认值，所有带深链接的既有冻结命令同此；link 的字段、键序、格式与其余冻结输出逐字不变。原因：工作台自己的环境变量全部去掉，默认端口改为 1859，CLI、`serve` 共用一个常量。批准：用户 2026-10-13 一次性批准的约束变更清单中的修改 1。）
- archive 不暴露。未来迁移若需访问必须另立 sanctioned CLI surface；skills 不准直接读内部 current/archive JSON 代替接口。

## CLI 论证图命令冻结契约（2026-10-13 生效）

**状态：自 2026-10-13 生效**（用户终验通过）；**2026-11-29 起 `argument get`、`argument put` 已退役**，下文这两个命令的条文只作历史保留，现行行为与冻结文案见「产品与执行边界」的「与 sci-skills 对齐」一条「第二款落地」，`pdf-path` 一节照旧冻结。下列清单与已构建的 CLI 实现逐条一致（`packages/cli/tests/argument.test.ts` 的 golden 钉住），自生效日起是与「CLI annot 冻结契约」同等的冻结面，改动需要新的明确决定。既有命令的冻结输出不受影响。来源：论证图票 07 的最终清单（用户 2026-10-12 批准范围）。

### 约定

错误一律 `stdout` 空、`stderr` 为 `error: …` 加换行、exit 1，除特别注明每条都是**单行**（只有「校验失败」是头一行加每个问题一行）。`<q>` 是 JSON 字符串（引号、反斜杠、换行、C0 控制字符转义），**另外**把 U+007F、C1 控制符（U+0080–U+009F，含 NEL U+0085）、U+2028 / U+2029、bidi 标记与控制符（U+061C、U+200E / U+200F、U+202A–U+202E、U+2066–U+2069）写成 `\uXXXX`，所以任何值都不可能伪造出额外的行，也不会改变显示顺序；用到 work id / doc id 的 `<q>` 在超过 100 个字符时截到 100 个字符加 `…`（在引号内）。`<file>` 是命令行给的原样路径经 JSON 引号；stdin 写作 `stdin`。所有措辞由本仓库写，不转述 zod、commander（用法错误除外）、V8 / Node 的原句。**形态冻结**＝上述 stdout / stderr / exit code 的文字、JSON 字段与键序，golden 逐字钉住。**同一轮报出哪些问题的组合与行的顺序不冻结，冻结的是每类问题的行形与文案**（例如 `put` 的校验问题行的先后，以及类型级错误存在时结构规则是否同轮出现）。**不冻结**＝括号里的底层错误码 `(<CODE>)` 的取值（EACCES、ENOENT、EISDIR 等随系统与场景而定，格式 `(<大写错误码>)` 冻结；拿不到错误码时拼作 `UNKNOWN`，CLI 与 store 一致）、帮助与用法文本、`unexpected failure (<名>)` 的名。

### `argument get <workId>`
- 成功：exit 0，stderr 空，stdout 为缩进 2 空格的 JSON 加结尾换行；键序 `version, rev, work_id, arguments, edges`；论证 `id, title, claim, grounds, warrant, backing, qualifier, rebuttal, warrant_implicit, kind, sources`；出处 `text, target`；目标 `doc_id`，然后 `anchor` 或 `page`（只出现其一；无 target 则无该键）；边 `from, to, role`。没有图（文件不存在，含 `argument-graphs/` 不存在）：`arguments: []`、`edges: []`、`rev: 0`。零论证的已存图按存储的 `rev` 原样输出。键序由类型上穷尽 schema 全部键的构造函数生成，与存储文件的键序无关。读命令不写盘。
- 未知 Work（含已被合并掉的 Work）：`error: unknown work "<id>" — closest matches: <最多 12 个，逗号分隔>` / `error: unknown work "<id>" — available: <最多 12 个> … (<N> total)`（超过 12 个时才有 ` … (<N> total)`）/ 库里没有任何 Work 时 `error: unknown work "<id>" — the library at <q> has no works`（`<q>` 是 `library.json` 的绝对路径，`--data-dir` 指错时据此看出找的位置）。这里 `<id>` 与候选是转义后的原值（不截断，不带额外引号）。**空 id**（`argument get ""`）不与候选做匹配（空串会匹配一切），直接走 `available:` 分支。
- `library.json` 读不了：`error: library file <q> is not valid JSON` / `error: library file <q> could not be read (<CODE>)` / `error: library file <q> has an unexpected structure`（`<q>` 是库文件绝对路径）。
- Work 的 id 不能作文件名（过长；非良构 Unicode 的 id 无法经命令行给出，不可达，不在冻结面）：`error: work <q> cannot have an argument graph: its id cannot be used as a file name`。
- 已存图文件不可用，文件不被改动，stdout 空：`error: stored argument graph <q> <尾部>`，`<q>` 是图文件绝对路径，尾部之一：`could not be read (<CODE>)`（权限、是目录 EISDIR、`argument-graphs/` 是普通文件 ENOTDIR 等任何非 ENOENT 的读取失败）、`is not valid JSON`、`does not match the argument graph format`（含磁盘文件里的未知键）、`has version <n>; this build only reads version 1`、`belongs to work <q>`。
- 坏的 `config.toml`（`ConfigError`）：原样透出仓库自己的文案，与既有 `note` 同形，例如 `error: <path>/config.toml: "port" must be an integer between 0 and 65535`；三个新命令都是这样。
- 其余未预料的失败：`error: file system error (<CODE>)` 或 `error: unexpected failure (<名>)`。

### `argument put <workId> <file> --rev <n> [--replace]`
- 检查顺序（先失败者先报告）：`--rev` → 库与 Work（未知 Work / 库文件 / id 不能作文件名，同 `get`）→ 读输入（stdin 是终端在此拒绝）→ JSON → `work_id` → schema＋结构校验 → 已存图可读 → `rev` → `--replace` → 写入。
- 成功：exit 0，stderr 空，stdout 一行 `{"work_id":<q>,"rev":<新 rev>,"link":"http://localhost:<port>/#argument/<encodeURIComponent(work id)>"}` 加换行；键序 `work_id, rev, link`；`<port>` 取 config.toml `port` > 1859（同其他带深链接的命令；`link` 与 web 的 `lib/argument-route.ts` 同格式）。（2026-10-13 修订，desktop-app 票 05。旧定位：原句「`<port>` 取 `ARGELANDERSPACE_PORT` > config `port` > 8000」。新结论：config.toml `port` > 1859，环境变量不再读取。范围：只改 `<port>` 的来源与默认值；成功输出的字段、键序、格式不变。原因与批准同「CLI annot 冻结契约」link 一条的修订：用户 2026-10-13 一次性批准的约束变更清单中的修改 1。）
- `--rev` 缺失：`error: --rev is required: pass the rev that \`argument get\` printed (0 when the work has no graph)`。`--rev` 不是非负安全整数（`-1`、`1.5`、`abc`、`01`、空串、`1e3`、超过 2^53-1）：`error: --rev must be a non-negative integer, got "<转义后的原值>"`。两者都在读库之前，故与 Work 是否存在无关。
- 未知 Work / 库文件读不了 / id 不能作文件名：同 `get`。
- 输入读不了：`error: cannot read <file> (<CODE>)`，stdin：`error: cannot read stdin (<CODE>)`（stdin 是目录：`EISDIR`）。
- **stdin 是终端（TTY）**：`error: stdin is a terminal; "-" reads the graph from a pipe or a redirected file`，单行，exit 1，stdout 空，零写入；不等待输入。`-` 异步读 stdin 到 EOF：写端一直不关时 SIGINT / SIGTERM 立即终止进程（非 0 退出，零写入）；管道写端延迟、分段、多 MB、多字节字符被分块切开，都完整读入。
- 不是 JSON（含空输入）：`error: <file> is not valid JSON`，stdin：`error: stdin is not valid JSON`，不带引擎消息。
- `work_id` 不符（文件里写了字符串且不等于命令行）：`error: work_id in <file> is <q>, which does not match work <q>`（前一个是文件里的值，后一个是命令行的）。文件里的 `work_id` 不是字符串（数字、`null`、对象）：`error: work_id in <file> must be a string`（stdin 写作 `stdin`）。
- 校验失败：第一行 `error: <file> is not a valid argument graph (<N> issue[s]); nothing was written`，随后每个问题**恰好一行** `  <位置>: <句子>`（去重，超过 100 条则末行 `  … <M> more`）。位置是 JSON 路径，**下标 0 起始**：`arguments[1].title`、`edges[0].to`、`arguments[0].sources[2].target.page`，根为 `<root>`。句子（逐字冻结）：
  - `is required`（缺必填字段，且仅限这些位置：根的 `arguments`、`edges`，`arguments[i].id`、`arguments[i].title`，`arguments[i].sources[j].text`，`…target.doc_id`，`edges[i].from`、`edges[i].to`、`edges[i].role`；`version`、`rev`、`work_id` 在文件里可省，其余论证字段有默认值）
  - `must be an object` / `must be an array` / `must be a string` / `must be a number` / `must be a boolean` / `must be an integer`
  - `must be at most <N> characters`（字符串；N 为 64 / 80 / 512 / 20000）、`must have at most <N> items`（`arguments` 500、`edges` 5000、出处 50）、`must be at most <N>`（数值，如页码 9007199254740991）
  - `must not be empty`（空字符串）、`must be at least <N> characters`、`must have at least <N> items`、`must be at least <N>` / `must be greater than <N>`（数值，页码为 `must be greater than 0`）
  - `must be 1`（`version`：缺省按 1，不报；写了不是 1，含 `null`、字符串 `"1"`、2、0，就报这一句）、`must be one of native, end, normal` / `must be one of grounds, warrant, backing, rebuttal`
  - `unknown field <q>`（每个未知键一行，位置是它所在的对象；`<q>` 截到 100 字符，**去重按完整键名**，所以前 100 字符相同的两个键各占一行、计数不少；名为 `__proto__` 的键也是未知字段，在任一层都报，不会被静默忽略）
  - `must not be blank`（短标题仅空白）、`must have exactly one of anchor or page`（出处目标）：这两条与结构规则一样，由 contracts 在 issue 的 `params.rule`（`blank_title`、`target_anchor_or_page`）里给出，CLI 按 rule 映射，不看路径
  - `duplicate id <q>`（位置 `arguments[i].id`）、`refers to unknown argument <q>`（位置 `edges[i].from` / `.to`）、`connects argument <q> to itself`（位置 `edges[i]`）、`duplicate <role> edge from <q> to <q>`（位置 `edges[i]`）
  - 兜底：`does not satisfy the argument graph format`（库里出现我们没映射的 issue 种类时；不透传库的原文）
  （类型级错误存在时 zod 不运行结构规则，重复 id / 悬空边 / 自环 / 重复边不在同一轮报出；规模超限不阻止结构规则；这属于「同一轮报出哪些问题的组合不冻结」。）
- 已存图不可用（不覆盖）：同 `get` 的 `error: stored argument graph …`。
- `rev` 不符：`error: rev mismatch: the stored graph of work <q> is at rev <当前>, --rev <给的> was given; run \`argument get\` again and rebase your changes; nothing was written`。
- 已存图非空且无 `--replace`：`error: work <q> already has a graph with <N> argument[s]; pass --replace to replace it; nothing was written`。
- 写盘失败：`error: could not write the argument graph (<CODE>); nothing was written`（tmp 文件被清掉；本次调用刚建、仍为空的 `argument-graphs/` 也被移除；清理自己出错不盖掉原始错误）。写入瞬间发现 rev 已变同 `rev` 不符；发现已存图不可用同上。
- 其余未预料的失败：同 `get`。
- **以上失败 stdout 均空、零写入**（不留图文件与 tmp，不改任何已有文件；调用前不存在的 `argument-graphs/` 不会被留下）。

### `pdf-path <docId>`

（只读，不读 PDF 内容，不写盘）
- 成功：exit 0，stderr 空，stdout 一行 `<dataDir 经 realpath 的绝对路径>/output/<docId>/original.pdf`（dataDir 经符号链接给出时仍是真实路径）。不要求 Doc 挂在某个 Work 上，不核对 hash。
- 不存在（空 id、含 `/` `\` 或以 `.` 开头的 id、没有 output 目录、没有这个 Doc；只有 ENOENT 算「没有」）：`error: unknown PDF doc "<id>" — closest matches: …` / `— available: …（最多 12 个，超过则 … (<N> total)）` / 一个 PDF Doc 都没有时 `— there are no PDF docs in <q>`（`<q>` 是 `output/` 的绝对路径）；候选只列 PDF Doc。空 id 走 `available:` 分支（不与候选匹配）。
- 系统错误（权限、I/O，**不**报成「不存在」）：`error: the output directory <q> could not be read (<CODE>)`（`output/` 搜索或列举失败）、`error: doc <q>: its files could not be read (<CODE>)`（Doc 目录、元数据或原件路径读不了）。
- LaTeX/文本等非 PDF Doc：`error: doc <q> is not a PDF doc`。
- 原件缺失：`error: the original PDF of doc <q> is missing`；原件是符号链接、目录或其他非普通文件：`error: the original PDF of doc <q> is not a regular file`。
- Doc 的元数据 / 目录损坏：`error: doc <q>: <原因>`，原因之一：`its metadata is not valid JSON`、`its metadata does not match the PDF doc format`、`its metadata is not a JSON object`、`its metadata is not marked as a PDF doc`、`its metadata belongs to another doc`、`its metadata file is missing`、`its metadata file is not a regular file`、`its folder is not a plain directory`、`the output directory is not a plain directory`（`output` 是普通文件或指向目录的符号链接）、`its files could not be read (<CODE>)`、`its metadata could not be read`。
- 其余未预料的失败：同 `get`。

### 不冻结的用法错误

缺位置参数、多余参数、未知选项或子命令、裸 `argument`、`--rev` 缺值（`argument put W f --rev`）、`--help`：exit 1（`--help` 为 0），stderr 为 commander 的帮助/用法文本，不逐字钉，只测 exit code 与 stdout 为空。顶层 `--help` 的命令列表会多出新命令，契约与既有测试均未冻结帮助文本。

### 不写盘

`get` 与 `pdf-path` 真只读（不建目录、不改文件，测试比对 dataDir 文件列表）；`put` 只有成功才写（原子 tmp＋rename），各种失败零写入。


## 已接受边界的稳定标识

以下保留原问题编号供历史关联，不是待实施队列：

- **I013**：跨进程同时 mutate 同 doc 不支持；只有明确需要这种并发时重议。
- **I014**：手动 rm 绕过入口的 orphan annotations 无自动清理/访问保证；恢复或迁移需另行批准。
- **I015**：CLI docId 沿用本地单用户直读信任模型，无额外穿越防护；corrupt IR 的既有错误形态受冻结保护。安全模型或接口契约明确变更时再议。
- **I017**：结构 id 非印刷号，重摄入可位移，未知深链接静默；section xref 不产右栏 float 卡。新的寻址/卡片语义需明确批准。
- **I019**：标注限一个 logical container、内容变则整批归档、archive 正常不可见；新 target 或显式迁移能力需另行批准。

I016/I018/I020/I032/I033/I034 的具体接受边界分别在 [tex-pipeline](tex-pipeline.md)、[plans](plans.md)、[annotations](annotations.md)、[writer](writer.md) 与 [library](library.md)。完整编号去向在 [迁移审计](migrations/memory-to-domain-modeling.md)。
