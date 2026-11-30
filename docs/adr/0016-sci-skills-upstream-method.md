---
status: accepted
---

# 研究方法以上游 sci-skills 为准，工作台是它的界面与看板

用户另有一个插件 [sci-skills](https://github.com/HerculeWu/sci-skills)，定义了一整套研究方法：找文献、把一篇文献读成论证图、连成论证库、从论证库写提案、分轮实施并由用户判定、建出论文的论证图、校准领域写法、写出论文的一版。工作台此前只覆盖其中的前两步，且另写了一套格式与说明。

本决定规定两者的分工：**方法只在 sci-skills 里定义，工作台不改写它**；提案、进度记录、Paper 的论证图与各 Version **以 sci-skills 写出的文件为唯一权威**，放在 Project 根下（`proposals/`、`papers/`），工作台直接读、监视并写这些文件，不在 dataDir 里另存一份。工作台因此有两个角色：内置 Copilot 用同一套研究技能跑完整流程；用户在 Claude Code、Codex 里用 sci-skills 时，工作台是显示这些文件当前状态的看板。

## Considered Options

- **工作台在 dataDir 里自建存储，与 sci-skills 文件导入导出**：数据受现有契约保护、有 rev。但外部 agent 用 sci-skills 脚本直接写文件，两份存储必须同步，而 sci-skills 已规定「文件胜过记忆、用户可手改」。否决。
- **把方法改写成工作台自己的操作说明**（延续 `argelander-read-paper` 等）：同一件事两份说明，各自漂移。否决；职责重叠的随包操作说明让位或改成薄适配。
- **把 sci-skills 的校验脚本用 TypeScript 重写进工作台**：等于把方法的一部分搬出上游。否决；脚本保持原样，工作台提供入口用自带的 Node 运行随包的那一份，Copilot、CLI 与页面上的检查结果都来自它。
- **Copilot 读用户装在其他 agent 工具里的 sci-skills**：桌面用户可能没装；页面要解析的文件格式必须与研究技能的版本对得上。否决，改为随包带一份钉住的版本。
- **由工作台的 Agent 插件向外部 agent 再分发一份 sci-skills**：外部 agent 一侧 sci-skills 才是主体。否决；用户照常从上游安装，Agent 插件只带一份适配说明（论证库目录在哪、全文怎么取、文献的论证图经哪个命令写入）。
- **看板跟踪外部 agent 的会话与进程**：需要 agent 宿主配合，而工作台只有 CLI 一个入口；sci-skills 自己的原则是状态在上下文之外。否决，看板只显示文件的状态。

## Consequences

- `proposals/`、`papers/` 在 dataDir 之外，是 Project 根下的普通文件：现有契约的保证对它们不自动成立，它们的并发与保护范围要另写条文（[contracts](../contracts.md)）。
- 随包的 sci-skills 与外部 agent 用的那份版本可能不同：工作台遇到看不懂的文件版本只如实报告，不解析、不改写。
- 判定只有用户能作出：用户在页面上写判定、对「留给用户决定」各项的决定与对昂贵 Verification 的 go；agent 写这三类必须经真人确认卡。
- 五个研究技能依赖「每项工作一个全新上下文」，所以 Copilot 要有子会话；标明只能由用户启动的研究技能需要显式入口。这两项是机制，见 [architecture](../architecture.md)。
- sci-skills 需要全文之处一律经工作台的阅读接口从 Work 的主 Doc 取，不另存一份。
- 本决定局部修订 [ADR 0011](0011-copilot-file-and-command-tools.md) 的随包 skill 白名单（随包内容增加研究技能），以及 [ADR 0015](0015-one-operation-catalog-for-copilot-and-cli.md)「操作说明一份服务两个入口」的范围（研究技能不是操作说明）。
- sci-skills 以 CC BY-NC-SA 4.0 发布，工作台是 MIT：随包分发时那一部分仍受其许可约束，须在包内单独标明。

重新讨论的条件：sci-skills 不再由同一位用户维护，或其文件格式需要工作台无法在上游推动的改动。

来源：2026-11-28 sci-skills 对齐设计访谈 Q1、Q3–Q5、Q11–Q18、Q23–Q24、Q27，用户全部采纳推荐答案。规格见本地 `.scratch/sci-skills-alignment/spec.md`。状态更新（2026-11-30）：已在本地分支实施，待用户终验；落地各段见 [contracts](../contracts.md)「与 sci-skills 对齐」。决定内容与批准日期不变。
