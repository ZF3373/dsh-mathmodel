# 工作流程与目录约定

数学建模竞赛与科研论文写作按六个阶段推进。每个阶段有明确的产物，产物齐了再进下一阶段。阶段的当前进度由产物推导，用 `mma_check` 查看，不要凭印象判断。

## 阶段

| 阶段 | 做什么 | 产物 | 齐备标志 |
|---|---|---|---|
| 1 初始化 | 明确赛事、语言、排版引擎、子问题数 | 项目骨架 | `.mma/project.json` 存在 |
| 2 赛题分析与建模 | 拆子问题、预检歧义假设、选模型、写公式 | `reports/ANALYSIS_MODELING_REPORT.md` | 报告非空 |
| 3 编码与图表 | 写可复现的求解代码，跑出结果，画数据图 | `code/`、`results/registry.json`、`figures/` | 脚本、登记、图各至少一个 |
| 4 论文撰写 | 按章节组织正文，插入图表与公式 | `paper/` | 主文件与至少一节正文存在 |
| 5 校验 | 修 `mma_check` 报出的 error，再处理 warn | 零 error | error 数为 0 |
| 6 编译与提交 | 编译 PDF，目检版式，整理提交材料 | PDF 与提交清单 | 不在本插件范围内 |

## 目录

```
.
├── .mma/project.json              项目配置，由 mma_init 维护
├── .mma/translate.json            翻译工作区，由 mma_translate 维护
├── .mma/glossary.json             翻译术语表，由 mma_glossary 维护
├── reports/
│   └── ANALYSIS_MODELING_REPORT.md  建模报告，交给编码阶段实现
├── code/                          求解代码，每个子问题一个入口
├── results/
│   └── registry.json              结果登记表，论文数值的唯一事实来源
├── figures/                       论文用图，矢量 PDF 优先
├── library/                       文献库：PDF 与 papers.json（mma_library 维护）
└── paper/                         论文源文件
    ├── main.typ | main.tex | paper.md
    └── sections/
```

## 工具使用顺序

1. 开始：`mma_init`，得到骨架与当前阶段。
2. 进入每个阶段前：`mma_guide` 取该阶段的规范。
3. 编码阶段：每跑出一个要写进论文的数值，立即 `mma_record` 登记。
4. 每写完一节、以及交稿前：`mma_check`。先修 error，再处理 warn。
5. 附加工作流：翻译论文用 `mma_translate` + `mma_glossary` + `mma_check(scope="translate")`；整理文献用 `mma_library` + `mma_check(scope="library")`。规范见 `mma_guide(topic="translation")` 与 `mma_guide(topic="literature")`。

## 硬规则

- 论文里的每个结果数值都必须能在登记表里找到来源。没有登记的数不要写。
- 数据图放结果章节，流程图与技术路线图放方法章节。
- 阶段产物不齐不要往下走；缺什么以 `mma_check` 的输出为准。
- 摘要最后写。它是全文的浓缩，提前写必然与正文不符。

## 任意入口

已经有代码和结果、只想整理成文，或只想检查一篇写好的论文，都可以直接从对应阶段开始；对已有项目先运行一次 `mma_init`，它只补骨架，不覆盖已有文件。
