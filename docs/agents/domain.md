# Domain docs

本仓库采用 **single-context**：根目录 [CONTEXT.md](../../CONTEXT.md) 和 [docs/adr/](../adr/)。workspace 包是技术分层，不按包拆领域词汇。

## 阅读与使用

- 开发、设计或修改前先读 `CONTEXT.md` 和 [硬契约](../contracts.md)；实施、调试、验收另读 [工程指南](../engineering.md)。
- 阅读本任务涉及的 ADR。当前入口：[Work 与 Doc 分离](../adr/0001-work-doc-identity.md)、[编译事实与共享 IR](../adr/0002-compiled-ir.md)、[标注内容绑定与整批归档](../adr/0003-annotation-epochs.md)、[临时探索与持久文库](../adr/0004-discovery-library-separation.md)。新 ADR 创建后同步此入口。
- Copilot 与新增文本输入的设计决定：[UI 能力对等与结构化上下文](../adr/0005-copilot-ui-parity.md)、[可读文本接入共享 IR](../adr/0006-text-input-to-shared-ir.md)，以及局部取代 0005 能力上限的[通用文件与命令能力](../adr/0011-copilot-file-and-command-tools.md)（2026-10-16；2026-10-17 由 Copilot 票 57–59 实施）。0005、0006 这些决定本身不代表新能力已经实现。
- 全局数据与邮件：[全局数据范围](../adr/0007-global-data-scope.md)、[邮件以远端为准与真人确认](../adr/0008-mail-remote-authority.md)。已实施（邮件与全局数据目录；各自的契约在 [contracts](../contracts.md)）。
- 文献仓：[跨项目复制存取，而非全局 Library](../adr/0013-shelf-copy-not-global-library.md)（局部修订 0007「不授权全局 Library 复用」）。已实施（2026-10-23 起，见 [contracts](../contracts.md)「文献仓」）。
- 项目迁入：[agent 访谈加迁入清单，而非导入器](../adr/0014-project-intake-by-interview.md)（局部修订 0011 的随包 skill 白名单）；数据保护见 [contracts](../contracts.md)「项目迁入」。已实施（2026-10-26 起）。
- 操作目录与外部 agent：[Copilot 与 CLI 共用一份操作目录](../adr/0015-one-operation-catalog-for-copilot-and-cli.md)（局部修订 0011 的 skill 白名单与 CLI 只读、0014 的外部 agent 只读）；数据保护见 [contracts](../contracts.md)「操作目录与外部 agent」。已实施（release-0.2，2026-10-29）：代码形状与 CLI 派生规则见 [operation-catalog](../operation-catalog.md)。
- 论证图：[属于 Work，出处只作参考](../adr/0009-argument-graph-work-owned.md)。数据与读写接口、画布、视图（发布页面上下文）、手动编辑、Work 合并跟随、CLI、Copilot 工具与确认卡、整理 skill 均已实施并经工程核查；用户终验是独立的一步，CLI 新命令的冻结面（[contracts](../contracts.md)「CLI 论证图命令冻结契约」）在其通过后生效。
- 与 sci-skills 对齐（2026-11-28 设计访谈；2026-11-28 至 11-30 在本地分支实施，待用户终验，落地各段见 [contracts](../contracts.md)「与 sci-skills 对齐」）：[研究方法以上游 sci-skills 为准，工作台是它的界面与看板](../adr/0016-sci-skills-upstream-method.md)（局部修订 0011 的随包 skill 白名单、0015 的操作说明范围）；[论证图改用共享 schema，按论证库目录的形状存放](../adr/0017-argument-graph-shared-schema.md)（局部修订 0009 的出处与格式、0015 的「冻结面不动」）。数据保护见 [contracts](../contracts.md)「与 sci-skills 对齐」（2026-11-28 获批，各款自实施落地之日起生效，落地前旧条文照旧有效）。
- 桌面应用：[Tauri 壳加 Node sidecar，页面经本地 HTTP 加载](../adr/0010-desktop-app-tauri-node-sidecar.md)。已实施，机制见 [architecture](../architecture.md)「桌面宿主」「桌面壳」。
- 应用内教程：[在独立的教程 Project 里运行](../adr/0012-in-app-tutorial-in-its-own-project.md)（含示例冻结与回归守护、示例数据的许可边界、撤回的随包离线探索缓存）。2026-10-21 由 in-app-tutorial 票 15–27 实施；用户终验另行记录。
- 输出、票据、测试命名使用 glossary 中的规范术语；定义冲突立即指出，不漂移到被排除的同义词。
- `CONTEXT.md` 只写领域定义，不收实现细节、规格、工作进度或工程笔记；成熟的领域词条一经确认就在获授权任务内更新。
- ADR 只记录同时满足“难以逆转、没有背景会令人困惑、确有取舍”的决定。保留原决策日期、来源、理由；迁移日期不是重新批准日期。重大修订通过明确的替代关系记录。
- 通用 Matt 行为允许 glossary/ADR 尚不存在时继续探索；本仓库已建立这些入口。已声明的硬契约或必读专题丢失时，先报告并恢复，不当作不存在的约束。
- 文档与实现不符时，区分实现偏差、过时事实和有权的新决策。不能用较新的代码自动推翻用户决定；有歧义时保留约束并询问。

## 按工作面补读

| 工作面 | 权威入口 |
|---|---|
| 产品能力、包职责、存储与同步概览 | [architecture](../architecture.md) |
| 操作目录的代码形状、Copilot/CLI 派生规则 | [operation-catalog](../operation-catalog.md)；数据保护在 [contracts](../contracts.md) |
| 文库身份、cite key、手动创建、上传、arXiv 获取 | [library](../library.md) |
| LaTeX 编译、插桩、宏、编号、引用、作者、图转换 | [tex-pipeline](../tex-pipeline.md) |
| Reader、标注 target/canonical text、共同 epoch、资产与草稿 | [annotations](../annotations.md)；数据保护和冻结 CLI 全文在 [contracts](../contracts.md) |
| 科研计划页面、plans 存储、未来 agent 计划接口 | [plans](../plans.md) |
| 论证图的存储、schema、审计、HTTP 与 WS、画布、视图与编辑、CLI、Copilot 工具、Work 合并跟随 | [argument-graph](../argument-graph.md)；数据保护边界在 [contracts](../contracts.md) |
| 论证库：成员与链接清单（`links.json`）、`library.json` 的重建与过期判断、成员校验、引用计数、`argument_library` 操作、监视 | [argument-library](../argument-library.md)；数据保护在 [contracts](../contracts.md)「与 sci-skills 对齐」 |
| 提案与进度记录：`proposals/` 的读取、有界与监视、「研究」视图（只读）、等你处理的顺序、检查发现 | [research](../research.md)；数据保护在 [contracts](../contracts.md)「与 sci-skills 对齐」第四、五款 |
| ADS 探索、saved-only 库图与缓存自愈 | [discovery](../discovery.md) |
| Writer 工作流、共享预览、陈旧保护与兼容性 | [writer](../writer.md)；文件协议用既有 [writer-data-model](../writer-data-model.md)；共享管线另读 tex-pipeline |
| 构建、测试、打包、依赖与迁移教训 | [engineering](../engineering.md) |
| 当前任务、推后或未验证问题 | [本地 tracker 规则](issue-tracker.md)，按任务读取 `.scratch/`；不把旧阶段视为待执行票据 |
| 面向用户的英文说明（安装、配置、CLI、agent 集成） | [README](../../README.md)、[README.zh-CN](../../README.zh-CN.md) 与 [docs/user/](../user/)；只作对外说明，产品事实与契约仍以上列中文专题为准，冲突时以专题为准并修正用户文档 |
| 历史决定、阶段结果、原文恢复 | [history](../history.md) |
| 本次旧记忆去向与保真证据 | [迁移审计](../migrations/memory-to-domain-modeling.md) |

## 权威与维护

每项现行知识只有一个完整权威位置，概览与安全提示可短述并指向原文。字段/schema 查询可回到源码；源码证明当前实现，不自动改变产品契约。技术细节进专题，任务过程进本地票据，历史证据进 Git，不再建立中央会话 inbox。

在当前设计/实施任务授权内及时更新相关已确认知识；纯只读任务不写。未确认想法保留在相应本地规格/票据中并标明待确认，不升级成 glossary、accepted ADR 或现行契约。无长期变化的 session 不强制创建记录。

工程文档可进入公开仓库；规格草案、票据、讨论、原始诊断材料和本机私有信息放被忽略的 `.scratch/`。公开材料仅保留可公开结论与必要来源，不含凭据或完整敏感日志。提交/推送及删除历史仍须相应授权。
