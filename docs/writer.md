# Writer：现行能力、用户取舍与渲染边界

状态：现行专题，2026-09-21 从 `46093915:.pi/memory-reference/writer.md` 迁移；Stage 10/11 为带问题关闭，遗留 I030/I031 已由 Stage 12 修复并经用户 smoke 通过。Stage 11 编号由用户确认（原 session D1，持久定位为提交 `5569f98` 的 `.pi/inbox/2026-09-16-mem-merge-stage11.md`）；Stage 12 决策与证据原文在提交 `bf3bf83` 的 `.pi/inbox/2026-09-16-stage12-grilling.md`。产品硬约束摘要在[契约](contracts.md)。

## 来源与状态分层

原始决定及覆盖过程均可从 `ee2095c33eb7d6255b1d119619a8de631a574c1e` 恢复：

- `.pi/inbox/2026-09-15-stage10-writer-grilling.md` D1–D14/D16、F3–F7：Writer 初版、UI 先行、编译求真及首次交付。
- `.pi/inbox/2026-09-15-writer-deps-research-grilling.md` D1–D17、F9/F10：成熟编辑器、共享 IR 主干、工程验收、本机依赖及带问题关闭。
- 旧 Stage 10 方案、Stage 11 scope、writer-rendering-consensus 同在该提交。scope 是历史草案，不是未做完的任务表；TeX4ht 候选已被明确否决为默认路线。Stage 10 缺失 D15/F8 的替代证据见[历史来源缺口](history.md#来源缺口)，不补造原文。
- Stage 12（显式触发、bib 转义/ADS 接入、存量迁移）原始决定与实测证据从 `bf3bf83` 恢复（见文头）。

**渲染触发已改为显式**：Stage 12 起保存后/打开稿件/外部变更/模板切换均不自动编译；Shift+Enter（编辑态=提交当前 cell 并整稿渲染；非编辑态=直接渲染，IME 守门沿用）或顶栏 Render 按钮触发，编译中 spinner。自动保存保留不变；无 ok 缓存/陈旧时预览区显示占位提示，陈旧/失败保护沿用既有机制。

## 工作台与交互

- Write 顶级视图：扁平 manuscript 列表（标题、模板、更新时间）、新建选模板、删除二次确认。分类/标签以后再说；未做稿件 URL 深链。
- 三栏编辑：左 Outline（过滤、跳转、插 label）、中 cells、右 References / Crossrefs / Comments。模板切换、Info（title/authors/affiliations + 扩展字段）、Preamble（模板只读 + 用户可编辑）均保留。
- 八型 cell：latex / abstract-aa / figure / table / code / ack / appendix / recipient。行间加号、空稿首 cell 入口、激活/编辑/删除；同时仅一个编辑态。转 latex 用序列化内容保留源码，转其他类型重置 data，**有损**；模板不支持的既有 cell 无损保留并提示，不擅删。
- comments 是内嵌 per-cell 纯文本便签，who 固定 `You`，不是 reader annotations 或协作 thread 系统。
- 正文和用户 preamble 用 CodeMirror 6 + `@uiw/react-codemirror` + 官方 legacy-modes/stex。替代 Stage 10 textarea/pre overlay 的原因是实际光标/文字错位；不是继续微调 overlay 字体。
- 只启用适用的现成编辑能力，**不为补全清单自研**。stex 只有高亮，CM 补全 UI 不等于开箱接好 LaTeX 命令/文献/label 语义。
- References 只读整个 library，插入**裸 cite key**；Crossrefs 插入**裸 label**，必要时先给目标补 label。不包 cite/eqref 命令、不猜光标上下文。此为后来的明确修订，覆盖 Stage 10 完整 `\cite{key}` 插入。
- 新 UI 全程 zh/en 双语，遵循现行 i18n 规则；不是再做一套 Writer locale loader。

## 用户数据与协作接口

字段定义以 contracts schemas 为准，agent 操作说明见 [writer-data-model](writer-data-model.md)（文件协议权威；本节为工作流与保护边界摘要，不维护另一套字段定义）。

```text
<dataDir>/manuscripts/m_<8hex>/
  manuscript.json       # version/rev、元数据、template、userPreamble、infoValues、cells、comments
  assets/               # 用户原始 figure 资产
  build/                # 派生数据，非用户正文
    numbering.json      # 编号与 cell IR 投影、对应关系、错误
    latexmk/            # 可复用中间编译状态
    artifacts/          # facts/fuser 输入
    assets/             # 物化预览图
<dataDir>/templates/<id>.json
<dataDir>/templates/<id>.deps/  # cls/sty/bst 等
```

- manuscript 独立于 work/doc/library，放 dataDir 而非 statusDir，不挂 annotations，不因预览自动入库或重建文库。
- JSON pretty 2 空格、tmp+rename、rev 乐观锁；manuscript/template/cell 使用 loose schema 保留未知键，规避 plans 的 I010。损坏抛错不静默 reset；列表可跳过单个坏目录并给 warning。
- 稿件、cell、comment id 分别 `m_` / `c_` / `cm_` 加 8hex。cell id 必须唯一，重复会阻止映射，不自动改用户文件。
- web debounce autosave 串行 PUT；rev 冲突 409 提示并接纳 current，**但保留用户尚未保存的编辑**（copilot 票 22）：以编辑器最近一次从服务端确认的稿件为基线，用户改动过的值（字段/单元/便签）叠加在 current 之上并对新 rev 重新保存，同一处两边都改时以用户为准并提示；未改动处取 current（含 agent 新增的未知键）。agent 经 Copilot `writer` 工具写稿件走同一 writerLock＋rev 检查（窄写入：只改点名字段，未知键保留；rev 过期=conflict 零写入，重读后另起请求）；删除稿件需真人确认卡（绑定 rev＋文件字节摘要，期间任何改动使其失效）。已保存内容与本地未保存草稿在页面上下文中分开标注。后续 Render/导出/返回先排空保存队列，失败/冲突不能当保存成功；慢 GET 不得覆盖新本地编辑。
- **离开 Writer 时询问未保存的改动**（2026-11-24，architecture-deepening-2 票 07，用户裁决「能修就修，切走时弹询问」；本条是这条规则的唯一权威位置）。旧定位：Writer 编辑后 800 ms 防抖才 PUT，期间（或 PUT 在途、保存失败时）切 view、关窗格、浏览器 Back/Forward、Copilot 打开 Doc 或关窗，改动静默丢失；只有 Writer 自己的「返回」按钮与 Copilot 的 close/open_manuscript 路径会先保存。新结论：「未保存」＝`RevWriteSession.busy()`（防抖未发、PUT 在途或仍 dirty；非 409 的保存失败保持 dirty，所以也算）；已保存且无在途写入时不问。Writer 经 `useUnsavedSource(describe, { view: "write", paneId })` 注册按其所在窗格的 workspace 离开守卫，正文 `writer.unsavedLeave`，标题与两个按钮沿用 `leaveDialog.*`。会换掉或关掉 Writer 窗格的路径都按该窗格的 view 与 id 问它：活动栏与窗格菜单切 view、关窗格（pane manager）、浏览器 Back/Forward 到别的 Doc 地址或探索地址（`openDoc`、`leaveDocPane`）、Copilot 的 switch_view / close_pane / open_doc。「继续编辑」留下，改动仍在并照常保存；「放弃」才离开。Back/Forward 被「继续编辑」拒绝时不动历史（不 push、不 replace）：人留在 Writer、改动不丢，地址栏可能停在浏览器已移到的那一条（与「Back 到 `#argument/` 被拒时地址不推回」同一模式；探索与论证图直接写 history，应用没有可靠的「Writer 当时的地址」可推回，推错比不推更糟）；每次 Back/Forward 各自提问，且只在那次导航会换掉 Writer 窗格时才问（例如后退到 `/` 不换窗格，就不问；前进或后退到 Doc 地址或探索地址要换掉它，会问）。询问期间地址又被别的导航移走时，晚到的「放弃」作废，什么都不做，Writer 与未保存内容留在原处。Copilot 来源不弹窗，直接拒绝（`leave_blocked`）。同一声明也驱动关窗/刷新的 `beforeunload`。原因：Writer 的改动只在内存里等防抖，其余页面（Doc、论证图）早已有同类保护。不变：用户点「返回」仍是保存成功才返回；Copilot 的 close/open_manuscript 仍先 flush（`registerLeave`）；保存时机与 409 变基不动。已知且不在本票改变的：①在途 PUT 期间选「放弃」，那次已发出的保存仍可能落盘（卸载只清防抖）；②非 409 的保存失败后选「继续编辑」不会自动重试，要等下一次输入、渲染或返回才再保存；③「409 且无 saved base」分支本地内容已被服务端版本替换，只设 `writeFailed`，不算未保存（该分支加载后不可达）；④Back 到 `#argument/` 地址且 Writer 守卫拒绝时地址不推回（`ensureLibraryPane` 路径对 Doc 窗格原本就是这样）；⑤同一稿件开在两个窗格时彼此不询问。
- Writer REST 提供模板读取、稿件 CRUD、资产、export、numbering GET/刷新 POST；写路由经受保护的 Hono 底座（`server/src/protected-app.ts`）默认受跨站守卫，并有独立 writerLock。协作接口为稳定 JSON 文件契约，**尚无独立 Writer CLI，也无 template 管理 CRUD UI/CLI/REST**。
- watcher 指纹 manuscript.json 与模板 JSON，WS `writer.changed` 有显式 dispatcher 分支；本地写入时 external 重取 defer。资产/模板依赖/bibliography 并非都受监控，必要时手动刷新；不能只写资产就承诺 UI 立即更新。
- **Copilot 的 Cell/资产/Render 操作（copilot 票 23）**：`writer` 工具的 insert/update/delete/convert_cell、add_comment、insert_reference（裸 key/label，key 须在 library）、render_manuscript（`set_figure_image` 已于 2026-10-06 票 33 lane 1 随 Copilot 附件一并移除：Copilot 没有文件上传，figure 图片只经页面自己的图片选择器） 都经 `server/src/writer-actions.ts` 的同一 writerLock＋expectedRev 窄写入（只改点名 cell，未知键保留，转换沿用有损语义）；Render 即页面 Render 按钮的 single-flight 编译（只编译已保存稿件，保存/打开/切换永不编译，Stop 不打断已提交编译）；Export/选中/编辑/面板折叠/标签页/模板警告关闭/列表重试走绑定视图的真实控件。**§14.1 TeX 安全**：agent 写入 compiler 可达字段（cell 各字段、userPreamble、标题/作者/机构/Info 值、新建标题）先过 `agentTexProblem`（拒 `\input`/`\write`/`\openin`/`\csname`/`^^`、读文件或跑程序的宏包、带路径/URL 的 bibliography 命令等），但**这道筛查只是尽力而为，可被绕过**（评审已用 `\@nameuse{@@input}` 绕过）；**真正的边界是 OS 沙箱，其余编译期设置只是纵深防御**。事实：引擎自身设置挡不住读文件——pdfTeX 的 `\pdfobj stream file{/abs/x}`（及 `\pdfximage`、XeTeX `\XeTeXpdffile`、biber）不遵守 `openin_any`，实测在 `shell_escape=f openin_any=p` 下仍把任意绝对路径文件的字节嵌进 PDF（`writer-render-safety.test.ts` 有无沙箱的对照用例）。因此（`infra/src/tex/sandbox.ts`）：bubblewrap 可用时，Writer 的 latexmk 整个跑在 bwrap 里——只读绑定 `/usr` 及 TeX 需要的 `/etc/texmf`、`/etc/fonts`、`/var/lib/texmf` 等，工作区可写，`--unshare-all`（无网络、独立 pid/ipc），无 HOME、无 dataDir（工作区除外）、无 `/tmp`（工作区除外）、无其余 `/etc`；环境为洗净的最小集合（`writerTexEnv`，不含服务器变量）。其上仍保留纵深防御：`openin_any=p`/`openout_any=p`、`shell_escape=f`（默认受限模式的 `kpsewhich -var-value=NAME` 能读出服务器环境变量）、latexmk `$biber` 恒失败。**没有可用 bwrap（如 macOS、Windows、禁用用户命名空间的 Linux）时（2026-10-16 [ADR 0011](adr/0011-copilot-file-and-command-tools.md) 取代第 3 轮「Copilot 绝不引发编译」的门；该门由用户 2026-10-13 签字，ADR 0011 随 Copilot 获得通用文件与命令工具而撤销它）**：不套沙箱，照常编译——`render_manuscript`、视图动作 `commit_cell` 与页面代 Copilot 发出的刷新请求（`X-Copilot-Action` 标记仍由页面发送，服务端不再据它拒绝）都与用户自己点 Render 走同一条编译，有无 bwrap 只决定这次编译是否套沙箱。**残余风险（须用户知悉）**：无沙箱时 Copilot 触发的编译与用户自己点 Render 一样不受限，可能编译 agent 写入的内容，或经 Library 进来的内容（Copilot `import_works mode:bib` 的 BibTeX 文本原样进入 `library.bib`，再进 `references.bib` 与 .bbl，pdfTeX 文件原语能经此执行）；这样的 PDF 可能含任意本地文件字节。这一风险已不再是 Copilot 独有的：Copilot 现可经命令工具直接读文件，见 [contracts](contracts.md) 的「Copilot 的文件与命令工具不受本契约保护」。有 bwrap 时这些都在沙箱内被切断（有真实 latexmk 对照测试）。Reader/摄入编译仍未沙箱化（另行跟进）。沙箱细节：只绑定 TeX 自己报告的安装根（`kpsewhich -var-value=SELFAUTOPARENT`）与实际 TeX 二进制所在目录（只读，且拒绝 `/`、home、/tmp 等可能含用户数据的父目录），工作区固定挂在 `/work`，沙箱内 PATH 最小、HOME/TMPDIR=/work、固定主机名、`--unshare-all`、bwrap 选项经 fd 传递，故 `/proc/self/environ`、`/proc/1/cmdline` 不含主机路径（`/proc/self/mountinfo` 仍可能显示工作区的主机路径，未遮蔽）；可用性探测异步，否定结果每分钟最多重试一次。**输出通道分析**：`render_manuscript` 返回值、`numbering.json` 预览来自源码 AST/aux/事件（不含 PDF 字节），导出 zip 只含源码、bib、资产与模板依赖（不含 PDF）；但编译产生的 PDF 留在 `build/latexmk/`，用户日后若导入/上传它就可能被 agent 读到，所以必须在编译时就切断读取；预览图物化（`build/assets`）同理。**对用户的可见影响**：沙箱内用户自己的稿件也不能 `\input`/`\includegraphics`/`\bibliography` 绝对路径或读工作区外任何文件，不能用 biber/biblatex，不能 shell escape，也没有网络。用户在页面里自己键入的内容不过滤。Reader/摄入编译不在此改动内（另行跟进）。预览表格体经 `safeTableHtml` 白名单后才注入。cell 不可调序、无模板/Info 字段管理，因为页面没有。
- 单用户、多 pane 依赖 rev+409 收敛，不做跨进程同稿件同时编译保证。外部原子文件写入是协作接口，不等于任意并发写安全。
- 删除稿件物理删除整个目录；先取消进程组并 drain 正在编译的任务，再 rm，避免后台构建复活目录。`build/` 只在停止服务后可清理重建；不能连同 manuscript.json/原始 assets 当缓存删除。
- `literatures/manuscripts/`、`literatures/templates/` 已被 gitignore；操作前仍实际核实范围，不整体 git add 用户库。

## Template 与导出

- 内置 aa/report/letter 随包，以 contracts TS 常量为单源；**旧方案 dist/templates/*.json 未采用**。用户 `<id>.json` 同 id 覆盖；坏 JSON/schema 或文件名与内部 id 不符则 warning 跳过。
- 模板是声明式数据：preamble、types、infoFields（text/textarea）、frontMatter、deps、bibliographyStyle。cell→LaTeX 序列化规则全局固定在代码，模板不提供执行代码或自定义序列化器；不做 template 内容管理 UI，但选择/切换保留。
- frontMatter 在 begin document 之后展开 title/authors/affiliations/info 占位符，未知占位符为空串。A&A abstract 在 maketitle 前组装供 class 消费，同时保留 cell 源码映射，**不改存储顺序**。
- 内置 Report/Letter bibliographyStyle 为 plainnat；源码有效显式声明优先，注释/代码示例不算。旧自定义模板没 style 就需自行声明，不暗换 plainnat。
- 资产上传原样保存，cell 只存文件名，净化路径、重名加 -N 不覆盖。序列化不自动转义 LaTeX 特殊字符；表格 CSV 仍是简单逗号分割、不支持引号转义。
- server 导出 zip = 单个 `manuscript.tex` + **独立** `references.bib`（只收被引 key、原条目原样摘块、不重新格式化）+ 被引 figure 原资产 + **模板 cls/sty/bst 依赖放 zip 根目录**（与编译同等校验，Stage 12 追加）。缺 key 留 missing 注释/警告；新能力兼容可选参数/星号引用，不回退旧简单正则。
- 缺依赖、缺引用、未验证编译等通过响应头及 `EXPORT-WARNINGS.txt` 提示。下载成功不等于可编译；仍可编辑、保存、导出源码，不偷偷换模板或样式。
- `.cls/.sty/.bst` 放 `<id>.deps/` 并安全复制到编译输入，拒 symlink。**aa.cls/aa.bst 不随 npm 分发**：许可未核清；不能从单文件 all-rights-reserved 头推出一切分发永久不合法，也不能自行改标 MIT。
- 本机 A&A 安装来源、版本与 hash 保留在私有 `.scratch/memory-migration/local-environment.md`，公开文档不宣称每台机器已安装；未来分发重新核查许可。

## 编译与 IR：共享主干，隔离外层副作用

核心意图（2026-09-15 D13，用户“这一直是我想要的”）：**不是因转换器受阻才妥协，而是优先复用已有模块，不再造 Writer 渲染管线。**

`cells + template + bib + assets → 输入组装/源码映射 → compileTex/latexmk → facts + source AST → 共享 Fuser/IR → cell 投影/展示上下文适配`。

- latexmk 按需跑文献处理与必要多遍，放开 Stage 10 单遍 pdflatex 限制；PDF 产物不展示。不引入 TeX4ht/make4ht 运行依赖；只有具体、已证实且难以合理解决的复用缺口才重新向用户讨论。
- 复用编译、插桩、事实/源码解析、融合、数学和段展示；Writer profile 显式扩展编译态 natbib 语义及映射。**保持 reader 默认显示、CLI 冻结输出和 annotations 契约**；不共享摄入身份归并/library rebuild/doc 删除归档副作用。
- 引用内容/格式、章节、逐行公式、图表号遵循模板编译事实；citep/citet/ref/eqref 不压成同一种 key 芯片。不在 web 自行排号。保留 KaTeX/cell 流式布局，不追求 PDF 分页、栏宽、字体/像素复刻。
- IR 源跨度投影到 cell；侧栏优先当前 IR，未编译源码扫描只作插入目标提示，不是印刷编号真值。旧正文正则 renderer 已移除；无 IR 时待编译提示/源码，不以启发式冒充已编译预览。
- 稳定 latexmk 工作目录保留中间物，输入未变保 mtime。input fingerprint 包括模板、cell 身份/源码、bib、deps、资产；仅 main.tex hash 不足。刷新仍交 latexmk 检查其记录的系统样式依赖，并以当前 fuser 投影，不直接缓存短路。
- 显式渲染请求按 dataDir+稿件隔离 single-flight，运行中合并一个最新 follow-up，不积压全部中间版本。Stage 12 起自动入口已取消（见文头显式触发）；不将加长 debounce 当成完成修复。
- **latexmk 缓存自愈**：稳定工作目录曾在编译失败后死锁（坏 bbl 阻断 bibtex 重跑）；失败路径现清理 aux/bbl/blg/fdb_latexmk/log（输入不动），下次显式编译自动恢复。
- **失败日志只留最近一次**（desktop-app 票 08，2026-10-13）：渲染失败时，完整的编译日志——引擎的 `.log`、bibtex 的 `.blg`、latexmk 自己的 stdout / stderr（biber 在 Writer 里被禁用，走 biber 的稿件失败时，线索 `Error return from 'biber main'` 就在 latexmk 的输出里）——在上述清理之前另存为 `<dataDir>/manuscripts/<稿件 id>/build/compile-failure.log`（机制与大小上限见 [tex-pipeline](tex-pipeline.md#执行层)），下一次失败替换它。「最近一次」指最近一次渲染：**编译成功的渲染会删掉这份旧日志**（早已修好的稿件不再留着失败日志），连同进程被杀时可能留在旁边的收集文件 `compile-failure.log.partial` 一起删；删不掉（例如那里是个目录）不影响渲染结果。文件在编译工作目录（`build/latexmk/…`）之外，由 server 进程写入，内容是 `compileTex` 本来就要读的那份日志；沙箱的可写范围没有为此放宽。稿件删除时随目录一起删除。预览的错误信息、`numbering.json`、缓存与重试行为不变。
- **bib 与期刊宏（Stage 12）**：书目字段、转义和 cite key 规则以 [library](library.md) 为权威。Writer 编译组装 preamble 与导出 manuscript.tex 注入同一组 `\providecommand` 期刊宏（覆盖 ADS 常见天文期刊，标注映射来源）；reader 管线不动。
- 输入/保存不等待编译；只能在精确源码、模板、目标仍对应时保留旧投影并标陈旧。**同名 label/旧 envIndex 不足以绑定新目标**；新增或结构变化处未解析。失败提供可查看错误，不清稿件、不假装成功。

## 兼容性与验收解释

**I033（已接受）**：以下兼容范围不是任意模板/BibLaTeX/宏的保证，也没有真实大稿性能保证；新真实需求需明确立项。Stage 12 修的是 bib 转义根因，不能以接受边界豁免未来新的受害案例。

- 首轮目标：现有模板、常规 natbib 作者年/数字、多 key、前后注/可选参数、星号、编译态标点。已测 `sort&compress` 等不等于任意 natbib 宏完整兼容。
- 明确不承诺 BibLaTeX/任意外部模板/自定义宏全覆盖；longnamesfirst、superscript、正文中途切 citation style 明确报不支持。跨 cell 的单个 IR 块无法安全归属时警告、不猜测；完整环境应放同一 cell。KaTeX 仍受其语法边界约束。
- Stage 10 工程四门/合成浏览器通过，但用户 smoke 指出引用插入/样式、xref、正文公式无号、overlay 光标四类问题后决定关闭；不能把 UI Gate 通过当整个产品通过。
- Stage 11 四门、65 组合成引用与 PDF 文本对拍、A&A 临时类测试、发布包离线安装与真实 Chrome/CDP 通过均有原始记录；仅证明受测范围。用户 Report citation 仍未通过、自动编译影响输入（当时记 I030/I031），其余 smoke 用户确认通过。不以工程绿覆盖用户反馈。
- Stage 12 修复 I030（根因：`workToBibtex` 不转义，`journal = {A&A}` 裸 `&` 导致编译失败）与 I031：四门 1066 passed+1 skip；真实 Chrome/CDP 探针验证打开/输入/暂停 0 编译、Shift+Enter 恰好 1 次、Render 第 2 次；迁移后真实稿件编译与导出 zip 自编译 EXIT=0；**用户 smoke“渲染没问题”**。latexmk 缓存自愈与全角逗号边界（I034）见文头与[工程](engineering.md)。
- **按键只重渲染正在编辑的单元**（2026-11-11，用户反馈打字不跟手）。原因：每次按键深拷贝整份稿件并重渲染所有单元，其余单元的 KaTeX 排版、表格解析和图标全部重跑。现在：按键只替换被编辑单元的对象，其余单元保持对象身份（保存应答与重新获取带回的相等单元也复用旧对象，`shareWriterCells`）；单元及其下方的添加按钮整体记忆化，传下去的回调、编号结果与交叉引用目标集合在内容不变时保持同一对象；大纲随输入低优先级更新。陈旧保护不变：`writerNumberingForDraft` 仍对每份草稿做精确源码比对，渲染后的第一次按键使整份预览变陈旧（所有单元各重渲染一次以显示提示），之后的按键不再触及其他单元。显式渲染、保存链与冲突处理不变。回归：`writer-view.test.tsx`「typing in one cell does not typeset the other cells again」统计 KaTeX 调用次数。**证据范围**：无 TeX 的容器里用 headless Chromium、拦截的合成预览（60 个单元、480 个公式）测得每次按键的脚本时间约 290 ms → 约 31 ms；不是真实稿件或用户机器上的测量，绝对值不作承诺。
- 未用真实大稿做性能基准；Texifier 只是性能参照，不是延迟承诺或新增 PDF 目标。OS IME/任意浏览器/宏包不作全称保证。
- 持久回归入口：contracts writer-rendering、infra tex-cache、server writer-preview/writer-numbering、web writer-preview/writer-codemirror/writer-view；源码提交和验收摘要见[历史](history.md)。
