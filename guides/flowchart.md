# 流程图与技术路线图（flowchart）

竞赛论文的「全文技术路线」「模型框架」「系统结构」图是评审第一眼看到的东西。
本规范给四套可直接改用的模板与落盘规矩，对标 ModexAgent 的流程图模板库。

## 内置可视化编辑器（0.24.0 起）

面板「流程图」页自带 draw.io 编辑器：

- **格式互通**：读写标准 drawio XML（`.drawio`），面板里画的图桌面版 draw.io 能打开继续编辑，反之亦然。
- **模板库**：页内「模板：全文技术路线 / 模型框架 / 算法流程 / 系统结构」一键新建，与下文四套模板同源。
- **画布交互**：拖拽移动（10px 吸附）、双击改文字、选中节点拉蓝色手柄连线、双击连线加标签、
  Shift 多选、六向对齐、撤销/重做、Ctrl+滚轮缩放、适应窗口、Delete 删除、Ctrl+S 保存。
- **保存即导出**：保存 `.drawio` 的同时导出同名 `.svg` 到 `figures/`，论文直接引用产物；
  「图表库」页照常预览，「让 AI 改图」照常把文件交给宿主模型。

没有编辑器可用时（旧版本面板），按下面的源码路线走：图以**源码 + 渲染产物**的形式进 `figures/`。

## 落盘规矩

1. 源码与产物同目录同名：`figures/flow_roadmap.mmd` → `figures/flow_roadmap.pdf`（或 `.svg` / `.png`）。
2. 命名前缀统一 `flow_`（技术路线 `flow_roadmap`、模型框架 `flow_framework`、算法流程 `flow_algo_<问题>`、系统结构 `flow_system`）。
3. 渲染优先级：`mmdc`（mermaid-cli）→ `dot`（graphviz）→ 都没有时让宿主模型用 matplotlib 画，
   不许只交源码不交产物——论文里引的是产物。
4. 渲染命令示例（在项目根跑）：
   - `mmdc -i figures/flow_roadmap.mmd -o figures/flow_roadmap.pdf -b transparent`
   - `dot -Tpdf figures/flow_system.dot -o figures/flow_system.pdf`
5. 论文里按普通图引入（Typst `#figure(image("..."))` / LaTeX `\includegraphics`），
    caption 写「全文技术路线」这类评审能直接读的名称。
6. 改图先改源码再重渲染；不要手改产物。重绘走面板「换画法」或让 AI 改 `.mmd` / `.dot`。

## 模板一：全文技术路线图（mermaid）

按「问题 → 数据 → 模型 → 求解 → 检验 → 结论」一条主线，分支只画关键抉择。

```mermaid
flowchart TD
  A[赛题与附件数据] --> B[数据清洗与探索性分析]
  B --> C{问题类型判定}
  C -->|预测| D[模型一：时序/回归]
  C -->|优化| E[模型二：规划/启发式]
  C -->|评价| F[模型三：指标体系/熵权]
  D --> G[求解与参数标定]
  E --> G
  F --> G
  G --> H[灵敏度分析与模型检验]
  H -->|不通过| I[修正假设与参数]
  I --> G
  H -->|通过| J[结论与政策建议]
```

## 模板二：模型框架图（mermaid，分层 subgraph）

```mermaid
flowchart LR
  subgraph 输入层
    X1[附件一] & X2[附件二] & X3[外部数据]
  end
  subgraph 建模层
    M1[特征工程] --> M2[核心模型]
    M2 --> M3[误差修正项]
  end
  subgraph 输出层
    O1[问题一结果] & O2[问题二结果] & O3[灵敏度报告]
  end
  输入层 --> 建模层 --> 输出层
```

## 模板三：算法流程图（mermaid，含判定与回路）

```mermaid
flowchart TD
  S[开始：初始化参数与种群] --> T[编码与适应度计算]
  T --> U{满足终止条件?}
  U -->|否| V[选择 / 交叉 / 变异]
  V --> W[精英保留与局部搜索]
  W --> T
  U -->|是| R[输出最优解与收敛曲线]
  R --> E[结束]
```

## 模板四：系统结构图（graphviz dot，模块簇）

```dot
digraph system {
  rankdir=TB; node [shape=box, style=rounded, fontname="sans-serif"];
  subgraph cluster_data { label="数据层"; clean [label="清洗"]; store [label="特征库"]; }
  subgraph cluster_model { label="模型层"; train [label="训练"]; eval [label="检验"]; }
  subgraph cluster_out { label="交付层"; fig [label="图表"]; paper [label="论文"]; }
  clean -> store -> train -> eval;
  eval -> fig; eval -> paper;
  eval -> train [label="不通过回修", style=dashed];
}
```

## 质量要求

- 节点文字用论文里的同一套术语（与术语表一致），不出现「模块A」这类占位词。
- 判定节点必须有「是/否」或「通过/不通过」两条出边；回路要画回修路径。
- 一张图只讲一件事：技术路线讲全篇顺序，框架讲模块关系，算法讲迭代步骤，不混画。
- 产物宽度按论文版心（约 15–17 cm）设计字号，缩到版心后最小文字仍可读。