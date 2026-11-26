# design.md · dsh-mathmodel 设计

> 立项（G0.5 / G1）、G2 / G3 已完成，G4 真跑与 G6 冷装已实测，见第 11 节。实现与本卡冲突时先改本卡再改代码。
> 执行模式：单人（用户选 A）。

## 1. 立项卡

**给谁**：在 dsh 里做数学建模竞赛（国赛、美赛等）或写科研论文的人。
**解决什么**：模型写作时编造数值、漏引图表、留占位符、泄露内部文件名，以及流程靠自觉、阶段产物不齐就往下走。
**怎么用**：装进 profile 后，对话里按"初始化 → 取规范 → 建模 → 编码并登记结果 → 写作 → 校验"走，每一步由工具给出确定性的状态或问题清单。

| 项 | 决定 | 依据 |
|---|---|---|
| 形态 | 单包 bundle（函数式 `apply` + `inject = ['tools']`） | 四个工具共用一份登记文件和一套检查内核，没有可替换的提供方 |
| 档位 | M | 多工具 + 配置 + 随包数据，单包足够 |
| 包名 | `dsh-mathmodel` | 匹配 `(scope/)?dsh-[a-z0-9-]+`；npm 查询 404，未被占用 |
| 版本 | `0.1.2` | 首发 0.1.0；0.1.1 修数值符号与按节判定；0.1.2 修漏扫与误定位，新增引入与标签两项检查 |
| `engines.dsh` | `>=0.2.2-rc.5 <0.3.0-0` | 本机 dsh 为预发布版本；严格 semver 下只有含同版本组预发布元的范围才覆盖它。待 G6 冷装实证 |
| 拆包 | 不拆 | 官方明令"不要预防性拆分"；没有需要独立演进的角色 |

## 2. 定位与边界

**定位**：流程与质检插件。赛题解读、建模思路、代码与绘图、结果分析、论文结构与润色都由模型用 dsh 内置的 `bash` / 文件 / `web` 完成；插件只补模型做不稳的确定性部分。

| 能力 | 责任方 | 插件介入 |
|---|---|---|
| 赛题解读、建模思路生成 | 模型 | `mma_guide` 按主题给规范 |
| 数据处理与可视化、算法代码 | 模型（内置 bash） | 规范约定图表要求；`mma_record` 登记产出 |
| 结果分析 | 模型 | 数值进登记表，带脚本出处 |
| 论文结构搭建 | 模型 | `mma_init` 生成章节骨架 |
| 公式图表规范 | `mma_check` | 引用存在性、caption、引用键 |
| 文本润色 | 模型 | `mma_check` 报占位符、内部泄露、列表式写作 |

**不做**：内置赛事模板、编译 PDF、云端 code interpreter、联网搜索、多模型路由、WebUI、代跑求解代码。

## 3. 架构

```
模型（dsh agent）
  │ 调用
  ▼
tools 层   src/tools/{init,guide,record,check}.ts   ← 手查参数 + 调 core + 返回规范值
  │
  ▼
core 层    project │ registry │ guides │ inspect │ checks/* │ paper/adapters   ← 不碰 ctx，不启动 dsh 即可单测
  │
  ▼
数据层     项目目录：.mma/project.json、results/registry.json、paper/**、figures/**
           包内数据：guides/*.md
```

分层原则：

1. **core 不碰 `ctx`**。只接收路径与文本，返回结构化结果。检查上下文命名为 `paper` / `check`，不与 Cordis 的 `ctx` 混淆。
2. **工具层薄**。每个工具只做三件事：手查 schema 表达不了的约束并以 `ToolArgsError` 拒绝、调 core、按 `output.schema` 返回规范值。`src/tools/` 之外的代码不导入 `dsh-tools`。
3. **检查表驱动**。每项检查是一条 `{ code, severity, run }`，新增检查只加一条记录。
4. **阶段由产物推导，不存状态**。`stage` 不写进 `project.json`，按各阶段必需产物是否齐备推导。
5. **引擎无关**。检查逻辑只认适配器回答的七个问题（注释、代码块、图引用、文献引用、标签、引入、切节），Typst / LaTeX / Markdown 各实现一份。
6. **按节判定，不按文件累加**。列表过多、空章节都以「一节」为单位：独立章节文件整体算一节，单文件论文按最高级标题切节。按整份文件累加会把「每节三项、四节共十二项」误报成列表过多，也会让 Markdown 单文件论文完全漏检。

## 4. 模块与职责

| 模块 | 文件 | 职责 |
|---|---|---|
| 入口 | `src/index.ts` | 导出 `name` / `inject` / `Config` / `apply`，注册四个工具 |
| 配置 | `src/config.ts` | Schemastery schema |
| 类型 | `src/types.ts` | 项目配置、登记表、问题、阶段的数据结构 |
| 错误 | `src/errors.ts` | `MathModelError` 与 `MMA_*` 错误码 |
| 项目 | `src/project.ts` | 读写 `.mma/project.json`；生成骨架；输入校验 |
| 登记表 | `src/registry.ts` | `results/registry.json` 的读、按 `key` upsert、输入校验 |
| 规范 | `src/guides.ts` | 按主题返回 `guides/*.md` |
| 数值 | `src/numbers.ts` | 从正文扫数；按有效数字比对 |
| 适配器 | `src/paper/adapter.ts`、`src/paper/adapters.ts` | 适配器接口与三种引擎的实现 |
| 检查 | `src/checks/*.ts` | 文本、图表、引入、数值、引用、标签、摘要、阶段八组检查与检查表 |
| 引入 | `src/checks/includes.ts` | `INCLUDE_MISSING`：`#include` / `\input` 目标是否存在 |
| 标签 | `src/checks/labels.ts` | `LABEL_UNRESOLVED`：`\ref` 系列能否找到 `\label` |
| 总装 | `src/inspect.ts` | 读论文、跑检查、推导阶段、汇总 |
| 工具 | `src/tools/*.ts` | 四个工具定义与共享 schema |

## 5. 关键接口

### 5.1 数据结构

```ts
type ProjectConfig = {            // .mma/project.json
  version: 1
  title: string
  kind: 'contest' | 'paper'       // 竞赛论文 / 科研论文
  contest?: string                // 如 cumcm、mcm-icm
  language: 'zh' | 'en'
  engine: 'typst' | 'latex' | 'markdown'
  subProblems?: number            // 子问题数；未定可省略
  dirs: { reports; code; figures; results; paper }   // 均为相对项目根的路径
  paperMain: string               // 相对项目根，如 paper/main.typ
}

type RegistryEntry = {            // results/registry.json 的 entries[] 元素
  key: string                     // ^[a-z0-9][a-z0-9_.-]{0,63}$，如 p1.rmse
  label: string                   // 论文里的叫法
  value: number | string
  unit?: string
  subProblem?: number
  source: string                  // 产生该值的脚本，相对项目根
  note?: string
  recordedAt: string              // ISO 8601
}

type Issue = {
  code: IssueCode
  severity: 'error' | 'warn'
  file?: string                   // 相对项目根
  line?: number
  message: string
  hint: string                    // 怎么修
}
```

### 5.2 工具

| 工具 | 入参（必填项加粗） | 返回 | 副作用 |
|---|---|---|---|
| `mma_init` | **projectDir**, **kind**, **title**, **language**, **engine**, contest?, subProblems? | `{ projectDir, stage, created[], paperMain, next }` | 首次调用建骨架；之后只合并配置 |
| `mma_guide` | **topic** | `{ topic, content }` | 无 |
| `mma_record` | **projectDir**, **entries**[] | `{ stored, total, keys[] }` | 按 `key` upsert 登记表 |
| `mma_check` | **projectDir**, scope? | `{ stage, issues[], summary }` | 无 |

**`mma_init` 的幂等语义**：骨架只在首次初始化时生成。之后再调用只合并配置，不新增章节文件，也不换排版引擎。理由：子问题数或引擎变了就另起一套骨架，会与已写的正文并存成两份。子问题数事后才确定时，由模型自行拆分章节。

**`mma_check` 的 scope 语义**：阶段事实永远按完整产物计算，`scope` 只决定返回哪些条目——`all` 返回正文问题加阶段缺项，`stage` 只返回阶段缺项，`paper` 只返回正文问题。阶段是否齐备不应取决于调用者想看多细。`scope=paper` 而主文件不存在时抛 `MMA_PAPER_MAIN_MISSING`；其余 scope 下主文件缺失由阶段推导报告。

`mma_guide` 的 `topic` 与对应文件：

| topic | 文件 | 内容 |
|---|---|---|
| `workflow` | `guides/workflow.md` | 六阶段流程、目录约定、工具使用顺序 |
| `problem-analysis` | `guides/problem-analysis.md` | 子问题拆解、假设歧义预检、数据理解 |
| `modeling` | `guides/modeling.md` | 按题型（预测 / 优化 / 评价 / 机理 / 分类决策）的模型选择与公式规范 |
| `coding` | `guides/coding.md` | 代码组织、可复现要求、结果登记时机 |
| `figure` | `guides/figure.md` | 图类型选择、坐标轴与图例、caption、公式与表格规范 |
| `result-analysis` | `guides/result-analysis.md` | 灵敏度、误差、约束校验、对比实验 |
| `paper-structure` | `guides/paper-structure.md` | 章节组织、摘要最后写、图表位置 |
| `writing` | `guides/writing.md` | 学术表达、避免列表式写作、润色检查表 |
| `references` | `guides/references.md` | 引用格式与文献核验 |

`mma_check` 的检查项：

| code | severity | 判定 |
|---|---|---|
| `STAGE_INCOMPLETE` | error | 当前阶段的必需产物缺失 |
| `PLACEHOLDER` | error | 正文出现 TODO、TBD、待补充、待续写、示例数据、XXX 等 |
| `INTERNAL_LEAK` | error | 正文出现 `.mma/`、`registry.json`、内部报告文件名、工具名 |
| `FIG_MISSING` | error | `image(...)` / `\includegraphics{...}` / `![](...)` 指向的文件不存在 |
| `INCLUDE_MISSING` | error | `#include` / `\input` 指向的源文件不存在 |
| `VALUE_MISSING` | error | 登记表里的数值在正文中找不到 |
| `CITE_UNRESOLVED` | error | `\cite{}` / `@key` 找不到对应文献键，也不是文档里的标签 |
| `LABEL_UNRESOLVED` | error | LaTeX 的 `\ref` 系列找不到 `\label` |
| `CAPTION_MISSING` | warn | 图不在带 caption 的 figure 环境里 |
| `FIG_UNREFERENCED` | warn | `figures/` 下的图未被正文引用 |
| `CITE_UNUSED` | warn | 文献表里定义了、正文一次没引用的键 |
| `ABSTRACT_NO_VALUE` | warn | 竞赛论文的摘要章节里没有具体数值 |
| `NUMBER_UNTRACKED` | warn | 正文里 ≥`untrackedMinDigits` 位有效数字的数不在登记表内（附录与代码文件不计） |
| `SECTION_EMPTY` | warn | 章节只有标题，没有正文 |
| `LIST_HEAVY` | warn | 单节列表项超过 `listLimit` |

**数值比对规则**：论文里的数与登记值四舍五入到 d 位有效数字后相同即视为一致。d 取配置值与登记值自身精度中较小者；整数按写出的全部位数计（100 记 3 位），小数忽略前导零（0.05 记 1 位）。符号参与比对：`-0.87` 与 `0.87` 不同，排版用的 `−`（U+2212）与全角 `－`（U+FF0D）先归一化成 ASCII，全角数字与全角标点（`１２３．４５`、`９５％`）同样先归一化成半角再扫。百分数按两种口径都比一次：正文写「95%」时，登记成 `95` 或 `0.95` 都算一致。附录、数据与代码文件中的数不参与追踪，判定看目录名与文件名的整词（appendix / data），不按路径子串，免得 `metadata.typ` 这类文件整篇漏检。

**引用与标签**：正文里写出的引用只看「掩掉代码块、去掉注释」后的文本——代码块里照抄的 `\cite{}` 与 `image()` 不算正文引用。Typst 的 `@key` 既可能指向文献也可能指向 `<label>`，判定时按「文献键 ∪ 标签」解析，报告时提示两种可能；`CITE_UNUSED` 只统计文献表，标签不算文献，未被引用的标签不报。LaTeX 的 `\ref` 系列有独立语法，找不到 `\label` 报 `LABEL_UNRESOLVED`。引入的源文件（`#include` / `\input`）不存在报 `INCLUDE_MISSING`，这两项都是正文看不出来、只有编译器会报的错误。

**阶段推导**：`modeling`（建模报告非空）→ `coding`（代码 ≥1、登记 ≥1、图 ≥1）→ `writing`（主文件存在且至少一节有正文）→ `verify`（正文检查 error 为 0）。当前阶段取第一个未通过的阶段。

**按节判定的边界**：`SECTION_EMPTY` 与 `LIST_HEAVY` 跳过两类块——第一个标题之前的导言片段，以及主文件里没有标题的引入骨架（Typst 的 `#include` 列表、LaTeX 的 `\input`）。Markdown 单文件论文的首行 `#` 是文档标题，其下每个 `##` 才是章节。

### 5.3 配置

```ts
interface Config {
  valueMatchDigits: number     // 数值比对的有效数字位数，默认 4
  listLimit: number            // LIST_HEAVY 的单节列表数阈值，默认 6
  maxIssues: number            // 返回的问题数上限，默认 200；截断只影响条数，汇总仍按全量
  untrackedMinDigits: number   // NUMBER_UNTRACKED 的最低有效数字位数，默认 5
}
```

### 5.4 错误约定

- 参数违反 schema 表达不了的约束 → `ToolArgsError`（`INVALID_ARGS`），一次列出全部违规。
- 预期失败 → `MathModelError`（本包唯一的错误类，继承 `HarnessError`），`code` 取 `MMA_NOT_INITIALIZED`、`MMA_INVALID_PROJECT`、`MMA_UNKNOWN_TOPIC`、`MMA_PAPER_MAIN_MISSING`、`MMA_FS_IO_ERROR` 之一。
- Node errno 失败转换为 `MMA_FS_IO_ERROR`，原错误留在 `cause`。
- 遵守 `exec.signal`；取消时让 `AbortError` 原样传播。

## 6. 工作流程

```
① mma_init            初始化项目，得到目录骨架与当前阶段
② mma_guide(workflow, problem-analysis, modeling)
                      模型读规范，写 reports/ANALYSIS_MODELING_REPORT.md
③ 模型用 bash 写并运行求解脚本、绘图
   mma_record         每跑出一个关键数值就登记
④ mma_guide(figure, paper-structure, writing)
                      模型写论文
⑤ mma_check           逐条修 error，再处理 warn
⑥ 模型用 bash 编译（typst / xelatex），自查版式
⑦ 回到 ⑤ 直到 error 为 0
```

任一阶段可单独使用：只要跑分析、只写论文、只校验都已存在的项目都可以。

## 7. 目录结构

```
dsh-mathmodel/
├── package.json              # dsh.bundle + engines.dsh + files
├── cordis.patch.yml          # 单行 insert，按包名引用
├── tsconfig.json             # 类型检查基准（noEmit）
├── tsconfig.build.json       # 构建：tsc 直接转译 src/ 到 dist/
├── tsconfig.test.json        # 测试：转译 src/ 与 test/ 到 .test-build/
├── design.md
├── src/
│   ├── index.ts
│   ├── config.ts
│   ├── types.ts
│   ├── errors.ts
│   ├── paths.ts              # 路径越界保护
│   ├── fs.ts                 # 文件读写与 errno 转换
│   ├── project.ts
│   ├── registry.ts
│   ├── guides.ts
│   ├── numbers.ts
│   ├── inspect.ts
│   ├── paper/
│   │   ├── adapter.ts        # 适配器接口、括号匹配与通用切节
│   │   └── adapters.ts       # typst / latex / markdown
│   ├── checks/
│   │   ├── types.ts          # PaperContext、Check、切节、逐行扫描与可读文本
│   │   ├── index.ts          # 检查表
│   │   ├── stage.ts
│   │   ├── text.ts
│   │   ├── figures.ts
│   │   ├── includes.ts       # INCLUDE_MISSING
│   │   ├── values.ts
│   │   ├── citations.ts      # CITE_UNRESOLVED 与 CITE_UNUSED
│   │   ├── labels.ts         # LABEL_UNRESOLVED
│   │   └── abstract.ts       # ABSTRACT_NO_VALUE
│   └── tools/
│       ├── shared.ts
│       ├── init.ts
│       ├── guide.ts
│       ├── record.ts
│       └── check.ts
├── guides/                   # 规范知识，随包分发，全部原创
├── examples/                 # 对话示例与最小样例项目
├── test/                     # 43 个用例，不需要启动 dsh
└── README.md
```

`files` 覆盖 `dist`、`guides`、`cordis.patch.yml`、`README.md`、`LICENSE`。`guides/` 在运行时按模块自身位置定位，不依赖 cwd。

## 8. 依赖与构建

| 类别 | 包 | 范围 | 说明 |
|---|---|---|---|
| peer | `@deepseek-ai/cordis` | `~4.1.0` | `ctx` 类型 |
| peer | `@deepseek-ai/dsh-tools` | `>=0.2.2-rc.5 <0.3.0-0` | `defineTool`、`ToolArgsError` |
| peer | `@deepseek-ai/dsh-error` | `>=0.2.2-rc.5 <0.3.0-0` | `HarnessError` 基类 |
| peer | `@deepseek-ai/schemastery` | `~3.19.0` | `Config` schema |
| dev | 以上四者 + `typescript` + `@types/node` | — | 类型检查与构建 |
| 运行时第三方 | 无 | — | 不引入 YAML / TeX 解析器，检查全部基于正则 |

**构建用 `tsc` 而不是 tsdown**。原因：tsdown 依赖的 `rolldown` 带一个 `preinstall` 脚本，pnpm 11 会因此把 `install` 判为失败，用户冷装时除 `dsh-mathmodel` 外还要多处理一项授权。改用 `tsc` 后，依赖树里唯一的构建脚本就是本包的 `prepare`。`prepare` 带 `--noCheck`：git 安装后只转译，不因宿主类型环境的差异而失败；类型检查由 `pnpm run typecheck` 与 `pnpm test` 负责。

## 9. 运行与扩展

**运行**：

```sh
dsh plugin --profile __PROFILE__ add ./dsh-mathmodel
dsh --profile __PROFILE__ --dump-config        # 应看到 "# == dsh-mathmodel" 这一层
dsh --profile __PROFILE__
```

**扩展**：

- 加一条检查：在 `src/checks/` 写一个 `{ code, severity, run }`，加进检查表，在 `IssueCode` 登记 code。
- 加一个规范主题：在 `guides/` 放一个 Markdown，登记进 `GUIDE_TOPICS`。
- 换排版引擎：在 `src/paper/adapters.ts` 实现适配器，`adapterFor` 按引擎分派；切节可以直接复用 `splitByHeadings`。
- 自带赛事模板：模板留在用户项目里，插件不感知。

## 10. 相对参考项目的继承与改进

参考：`ZF3373/MathModelAgent`（`main` 分支为纯 SKILLS，README 声明"请勿商业用途"）。只继承流程思路与阶段划分，不复制其技能文本、模板与绘图脚本。

| 维度 | 参考项目 | 本插件 |
|---|---|---|
| 阶段流水线 | 六个技能串联，靠模型按 `plan.md` 自觉推进 | 继承六阶段；阶段由产物推导，`mma_check` 报缺什么 |
| 产物契约 | 每阶段落固定文件 | 继承；`mma_init` 直接生成骨架 |
| 阶段硬规则 | 写在技能正文里 | 继承规则，放进 `guides/` 从零重写 |
| 验收 | bash 脚本 + 模型逐项目检 | 表驱动检查，返回带稳定 `code` 的问题清单 |
| 数值一致性 | 模型对照 `RESULTS_REPORT.md` | JSON 登记表为唯一事实来源，按有效数字比对 |
| 知识加载 | 30KB 规范整篇可读 | 按主题取，九个文件 |
| 模板 | 内置 17 套 Typst / LaTeX 模板 | 不内置，引擎中立，用户自带 |
| 依赖 | 桌面版或 Python + Node + Redis | 一个 bundle，零运行时第三方依赖 |

## 11. 验证状态

| 门 | 状态 | 证据 |
|---|---|---|
| G2 代码契约 | 通过 | 类型检查 0 错误；33 个单测通过 |
| G3 打包契约 | 通过 | `pnpm pack` 清单含 patch、入口、`guides/` |
| G4 真跑 | 通过（模型调用未做） | 干净 profile 里 `--dump-config` 可见本层；探针在宿主 `ToolsService` 中查到四个 `mma_*` 并逐个调用成功；错误结果保留 `name` / `code`；卸载后包从 bundles 与 `node_modules` 移除 |
| G6 冷装 | 通过 | 从 GitHub 按 commit 安装：首次被 `ERR_PNPM_GIT_DEP_PREPARE_NOT_ALLOWED` 拒绝，写入确切包键后 `prepare` 构建成功；`engines.dsh` 范围通过兼容性检查 |
| G4 二轮（0.1.x 完善） | 通过 | 临时 profile 用 tarball 安装后复跑探针：四个工具注册并调用成功，`--dump-config` 可见本层；行为探针实测负值与百分数不再误报 `VALUE_MISSING`、`CITE_UNUSED` 与 `ABSTRACT_NO_VALUE` 按预期报出、单节列表多不误报 `LIST_HEAVY`、`project.json` 的 `engine` 非法返回 `MathModelError` / `MMA_INVALID_PROJECT`。验证用的 profile 与 tarball 已删除 |
| G4 三轮（0.1.2） | 通过 | 临时 profile 用 tarball 安装 0.1.2，探针在宿主 `ToolsService` 里确认四个 `mma_*` 注册（33 个工具）；行为探针实测：Typst 项目里全角数字 `０．１４７９` 不再报 `VALUE_MISSING`、摘要里的全角数字不再报 `ABSTRACT_NO_VALUE`、被删掉的章节文件报 `INCLUDE_MISSING`；LaTeX 项目里找不到的 `\ref` 报 `LABEL_UNRESOLVED`、已定义的 `\label` 不报；Markdown 项目里带空格的图片路径 `figures/a b.png` 零问题；登记表里放 `null` 条目时返回 `MathModelError` / `MMA_INVALID_PROJECT` 而不是 `TypeError`。验证用的 profile、探针与 tarball 已删除 |

未做：模型在对话里主动调用工具。测试 profile 没有模型密钥，改为用探针在宿主里直接调用工具，走的是与 agent 循环相同的 `ToolsService.execute`。

### 实测得到的四条事实

1. **`allowBuilds` 的键不是包名**。pnpm 打印的是 `dsh-mathmodel@https://codeload.github.com/<owner>/dsh-mathmodel/tar.gz/<sha>`，必须原样复制；只写包名 pnpm 会提示设置无法识别。换 commit 后键随之变化。
2. **本地目录安装是链接方式**。本包从自己的目录解析 peer，而不是宿主的实例；pnpm 会就此告警。要验证真实安装形态，用 tarball 或 GitHub。
3. **`engines.dsh` 与 DSH peer 范围由兼容性检查按运行中的 dsh 版本核对**，不满足时 `add` 直接被拒（实测：npm `latest` 的旧版 `dsh-web-app` 被拒，本包通过）。
4. **探针要在 `apply` 里同步抓住 `ctx.tools`**。`--patch` 的 overlay 层先于 profile 层应用，此刻工具还没注册（`definitions()` 为空），所以要短暂轮询到 `mma_*` 出现再开跑；工具定义要当场取快照，异步回调里再问 `ctx.tools.executable(name)` 会拿到 `undefined`，因为那时应用已进入退出流程；直接调工具定义上的 `execute` 才稳定。

## 12. 待定项

| 项 | 状态 |
|---|---|
| 模型主动调用工具的回执 | 未做；需要带模型密钥的 profile |
| dsh 是否允许 bundle 携带 skill | 未核实；方案不依赖它 |

## 13. 版本变更记录

### 0.1.2（当前）

**修的缺陷**

| 位置 | 缺陷 | 修法 |
|---|---|---|
| `numbers.ts` | 注释里承诺归一化全角数字，实现只处理了减号，`１２３．４５` 这类数扫不出来 | 全角数字、全角小数点/逗号/加号/百分号统一归一化成半角；长度不变，行号不受影响 |
| `checks/abstract.ts` | 摘要是否含数值按原样判断，全角数字被误判成「摘要没有数值」 | 判定前先走 `normalizeTypographic` |
| `paper/adapters.ts` | Markdown 图片路径的正则要求目标不含空白，路径带空格时整张图被漏掉（既不报 `FIG_MISSING`，又误报 `FIG_UNREFERENCED`） | 支持 `<带 空格>` 与不带尖括号两种写法，尾部的 `"标题"` 仍被识别 |
| `checks/types.ts` | 图、文献等「正文里写出来的引用」只看去注释后的文本，代码块里照抄的 `\cite{}` / `image()` 被当成正文引用 | 新增 `readableText`（先掩代码块、再去注释），图、文献、标签三处引用统一走它 |
| `registry.ts` | 登记表条目不校验，`null` 条目会让 `VALUE_MISSING` 抛 `TypeError`，整个 `mma_check` 崩掉 | 读取时逐条校验，坏条目返回 `MathModelError` / `MMA_INVALID_PROJECT` 并指出 `entries[i]`；写入前先建 `results/` |
| `checks/values.ts` | 原始数据文件按路径子串判定，`metadata.typ` 这类文件整篇漏检 | 改按目录名与文件名的整词（appendix / data）与代码、结果目录判定 |
| `checks/values.ts` | `VALUE_MISSING` 的 `file` 指向产生该值的脚本，引导模型去改代码 | `file` 指向论文主文件，脚本出处写进 `message` |
| `project.ts` | 重复 `mma_init` 会把用户改过的 `paperMain` 回退成默认文件名，检查转去看不存在的文件 | 已有项目保留原 `paperMain` |
| `tools/record.ts` | 局部违规判断写成全局判断，前一条违规会让后续条目跳过解析 | 改用本条的局部结果判断 |

**新增检查**

| code | 级别 | 判定 |
|---|---|---|
| `INCLUDE_MISSING` | error | `#include` / `\input` 指向的源文件不存在（相对当前文件或主文件所在目录），编译必失败 |
| `LABEL_UNRESOLVED` | error | LaTeX 的 `\ref` / `\eqref` / `\autoref` / `\cref` / `\pageref` 找不到 `\label` |

**适配器从五问扩到七问**：注释、代码块、图、文献、标签、引入、切节。Typst 的文献键与标签分开收集——`@key` 判定按「文献键 ∪ 标签」，`CITE_UNUSED` 只统计文献表，未被引用的标签不再被当成文献报出来。

