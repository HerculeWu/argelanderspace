---
status: accepted
---

# 论证图改用 sci-skills 的共享 schema，按论证库目录的形状存放

工作台的论证图（[ADR 0009](0009-argument-graph-work-owned.md)）与 sci-skills 的 `argument.json` 是同一对象的两种格式。后者是一份与其他项目逐字共用的 JSON Schema：论证有六个种类且 id 前缀与种类对应，Grounds 是逐条带出处的列表，另有图表、`cites`，End 论证带 Rank、Sentence 与读者。提案引用论证库的卡片、Paper 的论证图追溯每个数字的来源、写作读取 End 的 Sentence，都依赖这些字段。

本决定：**论证图只留共享 schema 一种格式**。文献的论证图仍是 Work 的项目数据、留在 dataDir 内，但磁盘形状改为 sci-skills 的论证库目录（每篇一个以 key 命名的文件夹，放原样的 `argument.json`、`reading.json` 与 `figures/`；旁边是 `library.json`、链接清单、Short 与校准产物），sci-skills 的脚本直接按路径读它。key 就是 Work 的引用键。

这修订了 ADR 0009 的两点：出处不再保存跳转目标，改为显示时从出处文字解析；「存储允许环」之外新增一条——不合共享 schema 的内容不能保存。「论证图属于 Work、不参与指纹与归档」不变。

## Considered Options

- **两种格式并存，按需转换**：每个下游都要转换，且旧格式的 `normal` 无法判断该是哪个种类、Grounds 没有逐条出处，转换只能靠猜。否决。
- **在共享 schema 上加工作台需要的字段**（rev、跳转目标）：该 schema 被其他项目逐字复制，禁止多余字段。否决；写入冲突改用内容指纹比对，跳转在显示时解析。
- **把文献的论证图移出 dataDir，与提案放在一起**：Work 合并跟随、文献仓复制与确认卡都以它是项目数据为前提。否决。
- **另设一个只含 ASCII 的论文短名作 key**：引用键已是库内唯一且永不改变，有 bibcode 的 Work 其引用键就是 bibcode，而 `cites` 本来只收 bibcode，用它作 key 可按字符串相等对上引用。否决新标识；代价是上游要放宽 key 的字符集。
- **保留冻结的 `argument get` / `argument put` 继续读写旧图**：旧图不再进入任何流程，留着只会让 agent 写出进不了论证库的图；新旧格式的 `version` 又都是 1，无法在原命令上兼容。否决，两个命令退役。
- **自动转换旧图**：同「并存」一条的理由。否决；旧图原样留在磁盘上、只读显示，要进论证库就重读这篇文献。

## Consequences

- `argument get` / `argument put` 的冻结面退役，是对 [contracts](../contracts.md)「CLI 论证图命令冻结契约」与 [ADR 0015](0015-one-operation-catalog-for-copilot-and-cli.md)「冻结面不动」的明确修订；`pdf-path` 不变。条文由用户逐条批准后写入契约。
- sci-skills 按路径读论证库目录，是契约「不以内部 JSON 替代文献接口」的一处例外，同样须写成条文。
- 界面的手动编辑比以前严：缺 Claim、Grounds 为空、带数字的依据没写出处都不能保存，未写完的卡片只留在页面草稿里；环、无人使用却不是 End 的卡片可以保存，作为论证检查的发现显示。
- 一个 Project 至多一个论证库，成员由用户显式选定。文献仓复制一篇文献时只带它自己的 `argument.json`、`reading.json` 与图，不带跨文献连接、论证库的 Audit Note、Short 与校准。
- 提案与 Paper 的论证图以 `key:卡片 id` 引用论证库的卡片，是引用而非副本。重读文献、移出论证库、删除或合并 Work 都可能使引用悬空：工作台不自动改写，动作前告知有几处会失效，事后由论证检查逐条报告。
- 引用键可能含 `&` 与非 ASCII 字母；arXiv 论文发表后 ADS 换了 bibcode，key 仍是当初分配的那个。
- PDF Doc 的出处大多解析不出跳转，只剩文字。

来源：2026-11-28 sci-skills 对齐设计访谈 Q2、Q6–Q10、Q21–Q22、Q29–Q32；Q7 由用户改定为「不设新标识，用 bibcode」。规格见本地 `.scratch/sci-skills-alignment/spec.md`。状态更新（2026-11-30）：已在本地分支实施，待用户终验；[argument-graph](../argument-graph.md) 描述现行实现。决定内容与批准日期不变。
