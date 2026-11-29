# 工作流程与目录约定

两条流水线，按项目 kind 选择：**竞赛（contest）**四步，**科研（research）**六步。用 `mma_workflow(action="start")` 启动后，步骤时间线由产物推导，关键处设审批门停下来等用户拍板。不启动工作流也能用 `mma_check` 按四阶段口径单独校验。

## 竞赛流水线（contest）

| 步骤 | 做什么 | 产物 | 审批门 |
|---|---|---|---|
| modeling 赛题分析与建模 | 拆子问题、预检歧义假设、选模型（参考 model-selection 规范）、写公式 | `reports/ANALYSIS_MODELING_REPORT.md` 非空 | ✓ 建模思路须用户确认 |
| coding 编码与图表 | 可复现求解代码，跑结果，画数据图（遵守编码防错速查） | 脚本、登记、图各 ≥1 | |
| writing 论文撰写 | 按章节组织正文，插入图表公式 | 主文件存在且至少一节有正文 | |
| verify 校验 | 编译修到通过；修 `mma_check` 的 error 再处理 warn；写验收报告 | 编译产出 PDF + error 数为 0 + `reports/VERIFY_REPORT.md` | ✓ 交稿前须用户确认 |

verify 步骤的固定动作：

1. 先编译：Typst 用 `typst compile paper/main.typ`；LaTeX 用 `xelatex -interaction=nonstopmode` **跑两遍**（解决交叉引用），编译失败逐条修到通过。编译器没装先告诉用户（面板「文件」页有环境自检）。
2. `mma_check`：先修 severity=error，再处理 warn；竞赛论文缺摘要章节（`ABSTRACT_MISSING`）或缺灵敏度分析（`SENSITIVITY_MISSING`）在这里补。
3. 写 `reports/VERIFY_REPORT.md`：结论 PASS/FAIL + 检查项表（章节结构、图表引用、数值一致性、文本门禁、编译、仍需处理的问题）。编译没产出 PDF 或 error 未清零就写 FAIL，不要硬写 PASS。

## 科研流水线（research）

| 步骤 | 做什么 | 产物 | 审批门 |
|---|---|---|---|
| survey 文献综述 | 检索 arXiv/Google Scholar（模型用 web），登记文献，写结构化综述 | 文献库 ≥1 条 + `reports/LITERATURE_SURVEY.md` | |
| idea 想法生成 | 从综述缺口提炼研究想法与贡献点 | `reports/IDEA_REPORT.md` | |
| novelty 新颖性验证 | 逐条核对贡献点与已有工作的差异 | `reports/NOVELTY_REPORT.md` | ✓ 研究方向须用户确认 |
| experiment 实验闭环 | 计划→代码→审查→运行→结果→消融（见 experiment 规范） | 脚本、登记、图各 ≥1 + `reports/EXPERIMENT_REPORT.md` | ✓ 实验结果须用户确认 |
| writing 论文撰写 | 按章节组织正文；先用面板「写作支撑」卡片汇总素材、收集引用 | 主文件存在且至少一节有正文 | |
| review 对抗审稿 | 跨模型审稿循环（见 review 规范） | 论文零 error + 审稿 ≥1 轮且最新评分达标 + 无审后改动 | ✓ 提交前须用户确认 |

writing 步骤的面板辅助（产物不是门禁项，但写之前先备齐）：

1. **写作素材包**：面板「生成写作素材包」把想法、新颖性结论、登记数值、图表清单、实验报告节选、文献库条目汇成 `reports/WRITING_BRIEF.md`——动笔前先读它，数与图都有出处。
2. **引用候选**：面板「检索引用候选」按检索词（留空默认绑定想法标题）检索真实文献并入库，清单落 `reports/CITATION_CANDIDATES.md`；引用只引这里的键。
3. **导出 references.bib**：正文写完、引用键落定后，面板「导出 references.bib」把文献库合成 BibTeX 到论文目录；`mma_check` 再核对 CITE_UNRESOLVED / CITE_UNUSED。

科研模板下 `mma_check` 的四阶段映射：modeling = survey+idea+novelty，coding = experiment，writing = writing，verify = review。

## 审批门纪律（由用户拍板）

- 审批门处**必须停下来**：向用户汇报本步产物与下一步计划，等用户明确表态。
- 用户同意 → `mma_workflow(action="approve", decision="approve")`。
- 用户要改 → `mma_workflow(action="approve", decision="revise", comment=用户原话)`，然后逐条修改，改完产物齐备会再次停在门口等确认。
- **未取得用户明确同意前不要调用 approve**；comment 原样记录用户的话，不要转述或概括。
- 面板「流水线」视图的拍板条只是把这两句话预填进会话，决定权始终在用户。

## 目录

```
.
├── .mma/project.json              项目配置，由 mma_init 维护
├── .mma/workflow.json             工作流模板与审批事件，由 mma_workflow 维护
├── .mma/review.json               对抗审稿轮次，由 mma_review 维护
├── .mma/translate.json            翻译工作区，由 mma_translate 维护
├── .mma/glossary.json             翻译术语表，由 mma_glossary 维护
├── reports/
│   ├── ANALYSIS_MODELING_REPORT.md  竞赛：建模报告
│   ├── LITERATURE_SURVEY.md         科研：结构化文献综述
│   ├── IDEA_REPORT.md               科研：研究想法与贡献点（含对擂胜率，若有）
│   ├── NOVELTY_REPORT.md            科研：新颖性验证
│   ├── EXPERIMENT_REPORT.md         科研：实验报告（计划/环境/结果/消融）
│   ├── WRITING_BRIEF.md             科研：写作素材包（面板「写作支撑」产出）
│   └── CITATION_CANDIDATES.md       科研：引用候选清单（面板「写作支撑」产出）
├── code/                          求解与实验代码，每个子问题一个入口
├── results/
│   └── registry.json              结果登记表，论文数值的唯一事实来源
├── figures/                       论文用图，矢量 PDF 优先
├── library/                       文献库：PDF 与 papers.json（mma_library 维护）
├── problems/                      赛题原文（面板「文件」页上传，未解析的原始材料）
├── data/                          数据附件（同上：Excel / CSV / 压缩包）
└── paper/                         论文源文件
    ├── main.typ | main.tex | paper.md
    ├── references.bib             文献表（面板「导出 references.bib」生成，typst/latex）
    └── sections/
```

## 开赛材料从哪来

用户通过右栏面板「文件」页顶部的**开赛材料**收件箱把赛题与数据拖进项目：赛题进 `problems/`，数据附件进 `data/`。这一层只负责收文件（格式白名单、64MB 上限、同名自动加序号、删除进 `.mma/trash`），**不做解析**——解析、建模、出图、成文仍是 agent 调 `mma_*` 工具按流水线做。

所以接手一次比赛时的固定动作：

1. 先看 `problems/` 与 `data/` 里有什么（面板收件箱也列了同样的清单）。两个目录都空，就先向用户要材料，不要凭空开始。
2. 赛题是 PDF/图片时，排版结构（题号、附件表、数据说明）就读文件本身；数据附件先看清楚列名与量纲，再决定建模路线。
3. 材料齐了才 `mma_init`（或对已有项目补骨架），然后 `mma_workflow(action="start", template="contest")`。

面板顶部的**本机环境**自检报告 xelatex / typst / pandoc / python / pandas / matplotlib 是否可用。缺 xelatex 且缺 typst 就意味着最后交不出 PDF——在建模之前就让用户知道，别等到排版那一步。

## 工具使用顺序

1. 开始：`mma_init` 建骨架，`mma_workflow(action="start")` 启动流水线。
2. 进入每个步骤前：`mma_guide` 取对应规范（科研依次取 literature、experiment、review 等）。
3. 每跑出一个要写进论文的数值，立即 `mma_record` 登记。
4. 每完成一个步骤：`mma_workflow(action="status")` 看时间线与下一步；审批门处停下来等用户拍板。
5. 每写完一节、交稿前：`mma_check`，先修 error 再处理 warn。
6. 科研 review 步骤：`mma_review` 登记跨模型审稿轮次，评分达标且无审后改动才算齐备。
7. 附加工作流：翻译用 `mma_translate` + `mma_glossary` + `mma_check(scope="translate")`；文献用 `mma_library` + `mma_check(scope="library")`。

## 硬规则

- 论文里的每个结果数值都必须能在登记表里找到来源。没有登记的数不要写。
- 数据图放结果章节，流程图与技术路线图放方法章节。
- 步骤产物不齐不要往下走；缺什么以 `mma_workflow` / `mma_check` 的输出为准。
- 摘要最后写。它是全文的浓缩，提前写必然与正文不符。
- 审批门与审稿是可控性与质量手段，产出仍须人工复核；本工具辅助科研，不代写代投。

## 任意入口

已经有代码和结果、只想整理成文，或只想检查一篇写好的论文，都可以直接从对应步骤开始；对已有项目先运行一次 `mma_init`，它只补骨架，不覆盖已有文件。不启动工作流时 `mma_check` 按竞赛四阶段口径校验，行为与旧版一致。