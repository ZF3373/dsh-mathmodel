# design.md · dsh-mathmodel 设计

> 立项（G0.5 / G1）、G2 / G3 已完成，G4 真跑与 G6 冷装已实测，见第 11 节。实现与本卡冲突时先改本卡再改代码。
> 执行模式：单人（用户选 A）。

## 1. 立项卡

**给谁**：在 dsh 里做数学建模竞赛（国赛、美赛等）或写科研论文的人；也要读外文文献、翻译自己的论文。
**解决什么**：模型写作时编造数值、漏引图表、留占位符、泄露内部文件名，以及流程靠自觉、阶段产物不齐就往下走；翻译时改数字、丢公式、翻代码、术语前后不一；引用文献时元数据凭空编造。
**怎么用**：装进 profile 后，以桌面面板为主体完成「初始化 → 建模/编码产物管理 → 写作/编辑 → 校验」；翻译、文献、工作流审批、审稿与图表重绘也都在面板直接执行。AI 只提供生成内容与解释建议，不再承担必经操作。

| 项 | 决定 | 依据 |
|---|---|---|
| 形态 | 单包 bundle（函数式 `apply` + `inject = ['tools']`） | 工具共用一套登记/检查内核与适配器，没有可替换的提供方 |
| 档位 | M | 多工具 + 配置 + 随包数据，单包足够 |
| 包名 | `dsh-mathmodel` | 匹配 `(scope/)?dsh-[a-z0-9-]+`；npm 查询 404，未被占用 |
| 版本 | `0.6.1` | 0.1.x–0.4.0 工具/翻译/文献/文件面板见第 13 节；0.5.0 增加工作流、审批门与审稿循环；0.6.0 把面板改成操作主体，新增 owner-only Remote 直连、文件直改与宿主模型独立生成；0.6.1 修客户端产物语法不合法导致面板不出现 |
| `engines.dsh` | `>=0.2.2-rc.5 <0.3.0-0` | 本机 dsh 为预发布版本；严格 semver 下只有含同版本组预发布元的范围才覆盖它。待 G6 冷装实证 |
| 拆包 | 不拆 | 官方明令"不要预防性拆分"；翻译与文献复用适配器与检查框架，没有需要独立演进的角色 |

## 2. 定位与边界

**定位**：面板优先的流程、质检与自动化执行插件。0.6.0 起，确定性操作由面板经 owner-only Remote 直连宿主；翻译续写、对抗审稿、图表重绘由宿主当前模型独立生成，不进入会话、不读取聊天上下文。插件仍负责模型做不稳的契约部分：阶段产物、数值来源、图表引用、翻译保真、文献核验、工作流状态与审批记录。

| 能力 | 责任方 | 插件介入 |
|---|---|---|
| 赛题解读、建模思路生成 | 模型 | `mma_guide` 按主题给规范 |
| 数据处理与可视化、算法代码 | 模型（内置 bash） | 规范约定图表要求；`mma_record` 登记产出 |
| 结果分析 | 模型 | 数值进登记表，带脚本出处 |
| 论文结构搭建 | 模型 | `mma_init` 生成章节骨架 |
| 公式图表规范 | `mma_check` | 引用存在性、caption、引用键 |
| 文本润色 | 模型 | `mma_check` 报占位符、内部泄露、列表式写作 |
| 翻译执行 | 宿主当前模型 | 面板 `translateContinue` 直连生成并写回；`mma_translate`/`mma_glossary` 建工作区与术语；`mma_check(scope="translate")` 核对保真 |
| 文献阅读与元数据录入 | 用户/模型 | 面板可直接登记；`mma_library` 落库，`mma_check(scope="library")` 核对文件存在性、查重、bib 覆盖 |
| 流水线推进与关键处拍板 | **面板执行 + 用户决策** | `mma_workflow` 给时间线与审批门；面板直接记录 approve/revise，未取得明确同意不得放行 |
| 对抗审稿（跨模型） | 宿主当前模型任评审者，执行者身份由用户填写 | `reviewRun` 独立生成评审并登记；`mma_review` 强制 reviewer≠executor、轮数上限、趋势与审后改动检测 |

**不做**：内置赛事模板、编译 PDF、PDF 解析与保留排版渲染、云端 code interpreter、联网搜索、外部翻译 API、无人值守自动投稿。0.6.0 起允许插件通过宿主 `ctx.llm` 调用当前模型、通过 `ctx.shell` 执行受限绘图代码；不读取会话消息，不自行管理模型密钥。

**0.6.0 推翻的旧限制**（用户要求「各种操作提供在面板中操作，AI 只是辅助」）：

| 旧限制 | 新口径 | 理由 |
|---|---|---|
| 面板只读，修改一律预填 prompt 开会话 | 面板经 `mathmodel` Remote 直接执行工具与文件操作；AI 仅保留解释建议入口 | 确定性操作不应污染聊天上下文，也不应依赖 agent 循环 |
| 插件内不调用模型 API | 翻译续写、审稿、图表重绘由宿主当前模型独立生成 | 生成任务仍在宿主权限与密钥边界内，但不创建会话 |
| 图表重绘只给建议 | 模型生成 Python，宿主 shell 执行；审计写入路径、超时、备份与失败回滚 | 面板成为可操作主体，同时保留安全边界 |
| 文件删除即物理丢失 | 删除移入 `.mma/trash/`，写入原子替换，重命名拒绝覆盖 | 面板直改需要可恢复性与防误操作 |

## 3. 架构

```
浏览器半侧（右侧栏 tab）
  client/remote.ts（descriptor + 调用封装） / client/panel.tsx
    │ 两段注册：ctx.sidebarRightTabs.register({id:'mathmodel', kind:'mathmodel', guide})
    │           + slots 注册 sidebar.right.pane.tab(key='mathmodel')（会话作用域）
    │ 侧栏入口：sidebar.footer.action → ctx.sidebarRight.openTab('mathmodel')
    │ remote.workspaceFiles：只读预览
    │ remote.mathmodel.$mount：owner-only 直连
    ▼
宿主 Remote 层  src/remote/*
  MathModelRemote(TypertRemoteService) → 独立端点
    ├─ 工具端点：复用 src/tools/* 的 execute 与既有校验
    ├─ 文件端点：路径校验 / 原子写 / trash / 重命名
    └─ 生成端点：ctx.llm 当前模型 + ctx.shell 受限执行
    │
    ▼
tools 层   src/tools/{init,guide,record,check,translate,glossary,library,workflow,review}.ts
    │
    ▼
core 层    project │ registry │ glossary │ library/* │ translate/* │ workflow/* │ review/* │ guides │ inspect │ checks/* │ paper/adapters
           ← 不碰 ctx，不启动 dsh 即可单测
    │
    ▼
数据层     项目目录：.mma/project.json、.mma/translate.json、.mma/glossary.json、
           .mma/workflow.json（模板 + 审批事件）、.mma/review.json（审稿轮次）、
           .mma/trash/**、.mma/backups/**、results/registry.json、library/papers.json、
           paper/**、figures/**、包内 guides/*.md

模型（dsh agent）仍可调用同一套九个工具；面板直连与模型工具调用共享 core，互不污染上下文。
```

分层原则：

1. **core 不碰 `ctx`**。只接收路径与文本，返回结构化结果。检查上下文命名为 `paper` / `check`，翻译上下文命名为 `ctx`（`TranslateContext`），不与 Cordis 的 `ctx` 混淆。
2. **工具层薄**。每个工具只做三件事：手查 schema 表达不了的约束并以 `ToolArgsError` 拒绝、调 core、按 `output.schema` 返回规范值。Remote 工具端点复用同一 `execute`，不复制业务逻辑；只有文件与生成端点放在 `src/remote/`。
3. **检查表驱动**。每项检查是一个判定函数，新增检查只加一条记录。
4. **完成度由产物推导，事件才落盘**。`stage` 与步骤完成度不写进状态文件，按产物推导；落盘的只有三类事件：工作流模板选择、审批决定（approve/revise）、审稿轮次。翻译进度同样不存——按译文文件里有没有对应正文推导。
5. **引擎无关**。检查逻辑只认适配器回答的九个问题（注释、代码块、图引用、文献引用、标签、引入、切节、公式、代码块提取），Typst / LaTeX / Markdown 各实现一份；翻译检查复用同一批适配器。
6. **按节判定，不按文件累加**。列表过多、空章节、翻译对齐都以「一节」为单位：独立章节文件整体算一节，单文件论文按最高级标题切节。按整份文件累加会把「每节三项、四节共十二项」误报成列表过多，也会让 Markdown 单文件论文完全漏检。

## 4. 模块与职责

| 模块 | 文件 | 职责 |
|---|---|---|
| 入口 | `src/index.ts` | 导出 `name` / `inject` / `Config` / `apply`，注册九个工具 |
| 配置 | `src/config.ts` | Schemastery schema |
| 类型 | `src/types.ts` | 项目配置、登记表、术语表、文献库、翻译工作区、问题、阶段的数据结构 |
| 错误 | `src/errors.ts` | `MathModelError` 与 `MMA_*` 错误码 |
| 项目 | `src/project.ts` | 读写 `.mma/project.json`；生成骨架；输入校验 |
| 登记表 | `src/registry.ts` | `results/registry.json` 的读、按 `key` upsert、输入校验 |
| 术语表 | `src/glossary.ts` | `.mma/glossary.json` 的读、按 `term` upsert、术语命中判定 |
| 文献库 | `src/library/registry.ts` | `library/papers.json` 的读、按 `key` upsert、输入校验、DOI/标题归一化 |
| 文献检查 | `src/library/checks.ts` | `LIT_FILE_MISSING` / `LIT_DUPLICATE` / `LIT_BIB_UNTRACKED` |
| 翻译工作区 | `src/translate/workspace.ts` | `.mma/translate.json` 读写校验；源文/译文（文件或目录）加载配对 |
| 翻译分段 | `src/translate/segments.ts` | 章节/段落语义单元切分；公式归一化与掩码 |
| 翻译检查 | `src/translate/checks.ts` | 九项 `TRANSLATE_*` 检查 |
| 规范 | `src/guides.ts` | 按主题返回 `guides/*.md` |
| 数值 | `src/numbers.ts` | 从正文扫数；按有效数字比对 |
| 适配器 | `src/paper/adapter.ts`、`src/paper/adapters.ts` | 适配器接口与三种引擎的实现 |
| 检查 | `src/checks/*.ts` | 文本、图表、引入、数值、引用、标签、摘要、阶段八组检查与检查表 |
| 披露检查 | `src/checks/disclosure.ts` | `AI_DISCLOSURE_MISSING`（warn，仅科研论文）：正文找不到 AI 使用声明措辞时提示；竞赛项目不查 |
| 引入 | `src/checks/includes.ts` | `INCLUDE_MISSING`：`#include` / `\input` 目标是否存在 |
| 标签 | `src/checks/labels.ts` | `LABEL_UNRESOLVED`：`\ref` 系列能否找到 `\label` |
| 总装 | `src/inspect.ts` | 读论文/翻译工作区/文献库/工作流/审稿，跑检查，推导阶段，按 scope 汇总 |
| 工作流状态 | `src/workflow/state.ts` | `.mma/workflow.json` 读写校验；启动、审批事件、时间线组装 |
| 工作流步骤 | `src/workflow/steps.ts` | 两套模板的步骤产物要求；科研步骤 → 四阶段映射 |
| 审稿状态 | `src/review/state.ts` | `.mma/review.json` 读写校验；轮次 upsert 与输入校验（含 0.7.0 的维度/分歧/伦理字段） |
| 审稿检查 | `src/review/checks.ts` | `REVIEW_SCORE_DROP` / `REVIEW_STALE` |
| 审稿提示词 | `src/review/prompts.ts` | NeurIPS 16 字段审稿表、严/宽评审人设、Area Chair 元审、反思与转任务提示 |
| 审稿合成 | `src/review/ensemble.ts` | 维度夹取与均值、Accept/Reject 判定、`Overall×10` 折算、弱点转 issues、分歧合并 |
| 工作区探测 | `src/probe.ts` | 扫目录推引擎/语言/标题/竞赛线索/产物目录；`initFromProbe` 出可直接提交的初始化输入 |
| 值转换 | `src/parse.ts` | 模型松散字段的收敛器：`asString`/`asStringList`/`asInteger`/`asBoolean`/`headText`/`tailText` |
| 想法档案 | `src/ideation/state.ts` | `.mma/ideas.json` 读写校验、标识规范化、撞名处理、回喂清单、`IDEA_REPORT.md` 渲染 |
| 想法提示词 | `src/ideation/prompts.ts` | 出题/反思、新颖性系统与人设、实验规划/改码/回喂/笔记四组模板、对擂裁决模板 |
| 文献检索 | `src/literature/search.ts` | Semantic Scholar / OpenAlex 查询与解析、退避重试、倒排摘要还原、bib 键推导、去重 |
| 实验状态 | `src/experiment/state.ts` | `.mma/experiment.json` 读写校验、运行记录构造、`EXPERIMENT_REPORT.md` 渲染 |
| 科研检查 | `src/research/checks.ts` | `IDEA_THIN` / `NOVELTY_UNCHECKED` / `IDEA_NOT_NOVEL` / `EXPERIMENT_FAILED` / `EXPERIMENT_UNRECORDED` / `REVIEW_ETHICS` |
| 工具 | `src/tools/*.ts` | 九个工具定义与共享 schema |
| 宿主 Remote | `src/remote/index.ts` | `MathModelRemote(TypertRemoteService)`；owner 检查、工具复用、48 个文件/生成/研究/实验/收件箱/编译/写作端点 |
| 文件安全 | `src/remote/files.ts` | 工作区路径/符号链接校验、原子写（文本与二进制）、trash 删除、拒绝覆盖重命名 |
| 开赛收件箱 | `src/intake/upload.ts` | `problems/` 与 `data/` 的落盘、格式白名单、64MB 上限、同名加序号、只删收件箱内文件 |
| 环境自检 | `src/intake/probe.ts` | 六项工具链探测（xelatex/typst/pandoc/python/pandas/matplotlib），走宿主 shell，单项失败不牵连整次 |
| 模型生成 | `src/remote/generation.ts` | 当前模型选择、单轮与多轮流式拼接、JSON 围栏/数组/思考段提取、收敛哨兵 |
| 翻译续写 | `src/remote/translate.ts` | 下一节选择、术语提示、译文段落替换与写回 |
| 审稿生成 | `src/remote/review.ts` | ensemble 多路 → 元审 → 均值 → 反思；单审退回旧形状；审稿意见转任务清单 |
| 图表重绘 | `src/remote/figure.ts` | Python 代码生成、shell 审计执行、备份、替换与失败回滚；导出 `runnerSource` |
| 编译检查 | `src/remote/compile.ts` | 编译器探测、typst/xelatex 编译（xelatex 跑在 paper 目录）、报错解析（导出纯函数供单测）；编译器缺失返回 compiler=null 不抛错 |
| 想法生成 | `src/remote/ideation.ts` | 代码/文献摘要取材、逐个想法的多轮反思、档案 upsert 与报告落盘；对擂排序（`rankIdeas`/`tallyDuels`） |
| 新颖性判定 | `src/remote/novelty.ts` | 多轮「检索 → 判定」、命中文献入库、`NOVELTY_REPORT.md` 渲染 |
| 写作支撑 | `src/remote/writeup.ts` | 引用候选（检索+自动入库+报告）、文献库合成 `references.bib`、写作素材包；导出纯函数 `bibEntriesFromLibrary`/`balanceBraces` |
| 实验闭环 | `src/remote/experiment.ts` | 规划、改码校验与备份、沙箱执行、`final_info.json` 自动登记、失败回喂与重试闸、报告渲染 |
| 客户端 Remote | `client/remote.ts` | zod descriptor（60 端点）、`$mount` 调用封装、Remote 错误转换 |
| 格式 | `client/format.ts` | 体积与日期格式化（三处共用，避免再出现 MB 除数写错十倍） |
| 译文库 | `client/translate-library.tsx` | 三来源（RetainPDF / 本机翻译 / 文件夹）统一列表与筛选；三种阅读器各走各的 |
| 译文库数据 | `src/paper/library.ts` | 文件夹来源的目录清单落盘（`library.json`）、逐目录扫描与失败隔离 |
| 桌面面板 | `client/panel.tsx` | 文件（含开赛材料收件箱与环境自检）/ 流水线 / 研究 / 实验 / 图表库 / 译文 / 文章 / 总览；录入走 `askForm` 表单；所有操作直连 Remote，AI 仅辅助 |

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
  dirs: { reports; code; figures; results; paper; library }   // 均为相对项目根；library 旧配置缺省补 'library'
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

type GlossaryEntry = {            // .mma/glossary.json 的 entries[] 元素
  term: string                    // 源文术语，≤100 字符
  translation: string             // 规定译法，≤200 字符
  note?: string
  recordedAt: string              // ISO 8601
}

type LibraryEntry = {             // library/papers.json 的 entries[] 元素
  key: string                     // 同 KEY_PATTERN，兼作 bib 键，如 smith2024deep
  title: string                   // 原样照抄，≤300 字符
  authors: string[]               // 每位作者一项，1–50 项
  year: number                    // 1500–2100 整数
  venue?: string
  doi?: string                    // 必须 ^10\.\d{4,9}\/
  url?: string                    // 必须 http(s)://
  file?: string                   // 项目内相对路径，通常在 library/ 下
  tags?: string[]
  status?: 'unread' | 'reading' | 'read'
  note?: string
  registeredAt: string            // ISO 8601
}

type TranslateConfig = {          // .mma/translate.json
  version: 1
  source: string                  // 相对项目根，文件或目录
  target: string                  // 相对项目根，与 source 同形态
  targetLang: 'zh' | 'en'
  engine: 'typst' | 'latex' | 'markdown'
  createdAt: string               // ISO 8601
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
| `mma_check` | **projectDir**, scope? | `{ stage?, issues[], summary }` | 无；scope=translate 不返回 stage |
| `mma_translate` | **projectDir**, source?, target?, targetLang?, engine? | `{ source, target, targetLang, engine, configured, totalSections, doneSections, next?, nextHint }` | 带 source/target 时写 `.mma/translate.json`；不带时只读 |
| `mma_glossary` | **projectDir**, **entries**[] | `{ stored, total, terms[] }` | 按 `term` upsert 术语表 |
| `mma_library` | **projectDir**, **entries**[] | `{ stored, total, keys[] }` | 按 `key` upsert 文献库 |

**`mma_init` 的幂等语义**：骨架只在首次初始化时生成。之后再调用只合并配置，不新增章节文件，也不换排版引擎。理由：子问题数或引擎变了就另起一套骨架，会与已写的正文并存成两份。子问题数事后才确定时，由模型自行拆分章节。

**`mma_translate` 的两种形态**：带 `source` / `target` / `targetLang`（三者必须同时提供）时建立或覆盖工作区配置，`engine` 缺省继承项目；不带时查询进度。返回值里 `next` 是下一个未译章节的段落级计划（语义单元，附本节命中的术语表条目）——这是 RetainPDF「先恢复完整语义单元再翻译」经验的插件化：模型按段作业，不把一句话拆进两个单元。源文与译文可以是文件或目录；目录模式按相对路径逐文件配对，用于多文件论文的逐节翻译。译文还没落盘不是错误，所有章节都算未译。

**`mma_check` 的 scope 语义**：阶段事实永远按完整产物计算，`scope` 只决定返回哪些条目——`all` 返回正文问题加阶段缺项加文献库问题，`stage` 只返回阶段缺项，`paper` 只返回正文问题，`library` 只返回文献库问题，`translate` 只返回翻译一致性问题（不返回 stage）。阶段是否齐备不应取决于调用者想看多细。`scope=paper` 而主文件不存在时抛 `MMA_PAPER_MAIN_MISSING`；`scope=translate` 而工作区未建立时抛 `MMA_NO_WORKSPACE`；其余 scope 下主文件缺失由阶段推导报告。

`mma_guide` 的 `topic` 与对应文件：

| topic | 文件 | 内容 |
|---|---|---|
| `workflow` | `guides/workflow.md` | 六阶段流程、目录约定、工具使用顺序 |
| `problem-analysis` | `guides/problem-analysis.md` | 子问题拆解、假设歧义预检、数据理解 |
| `modeling` | `guides/modeling.md` | 按题型（预测 / 优化 / 评价 / 机理 / 分类决策）的模型选择与公式规范 |
| `model-selection` | `guides/model-selection.md` | 选型决策树、六类模型防错速查（评价/预测/优化/机理/图论/统计）、高频组合、美赛题型规律 |
| `coding` | `guides/coding.md` | 代码组织、可复现要求、结果登记时机 |
| `figure` | `guides/figure.md` | 图类型选择、坐标轴与图例、caption、公式与表格规范 |
| `result-analysis` | `guides/result-analysis.md` | 灵敏度、误差、约束校验、对比实验 |
| `paper-structure` | `guides/paper-structure.md` | 章节组织、摘要最后写、图表位置 |
| `writing` | `guides/writing.md` | 学术表达、避免列表式写作、润色检查表 |
| `references` | `guides/references.md` | 引用格式与文献核验 |
| `translation` | `guides/translation.md` | 翻译工作流、语义单元、数字/公式/代码/引用保真、中英约定 |
| `literature` | `guides/literature.md` | 文献登记纪律、阅读状态、与 bib 的对应 |
| `review` | `guides/review.md` | 跨模型对抗审稿：rubric、轮次纪律、reviewer≠executor、评分与修改闭环 |
| `experiment` | `guides/experiment.md` | 实验闭环：代码→审查→运行→结果→基线/消融，EXPERIMENT_REPORT 契约 |

`mma_check` 的检查项（论文部分）：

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

翻译检查项（`scope=translate`，源文/译文按章节顺序对齐，判定口径取自 RetainPDF 的质量闸门）：

| code | severity | 判定 |
|---|---|---|
| `TRANSLATE_SEGMENT_MISSING` | error | 译文文件缺失、源文章节没有对应译文节、译文对应节没有正文 |
| `TRANSLATE_TRUNCATED` | error | 源文节散文 ≥200 字符而译文不足其 15%（英译中长度比经验值 0.3–0.6，阈值取下界） |
| `TRANSLATE_NUMBER_CHANGED` | error | 源文节的数值在译文节里找不到；认万/亿/万亿/thousand–trillion 量级归一、百分数两种口径；0–10 裸整数豁免（「第 3 步」译「第三步」是合法行文） |
| `TRANSLATE_MATH_CHANGED` | error | 源文节的公式（排版减号归一、空白折叠后比对）不在译文节的公式集合里；Markdown 的金额写法（`$100 and $200`）由守卫排除 |
| `TRANSLATE_CODE_CHANGED` | error | 源文代码块（含 LaTeX verbatim 类环境）不在译文代码块集合里（trim 与换行归一后比对） |
| `TRANSLATE_CITE_MISSING` | error | 源文引用键（`@key` / `\cite{}` / `[@key]`）不在译文引用键集合里 |
| `TRANSLATE_LABEL_MISSING` | error | 源文定义的标签不在译文定义集合里 |
| `TRANSLATE_TERM_MISSING` | warn | 术语表条目的源词出现在源文某节，规定译法没出现在对应译文节（ASCII 词按词边界匹配） |
| `TRANSLATE_LEFTOVER` | warn | 译英目标下译文节中文占比 >5%；译中目标下源文节是成段文字（字母占比 ≥0.4、≥60 字符）而译文节中文占比 <10% |

文献检查项（`scope=library`；文献库为空时零输出）：

| code | severity | 判定 |
|---|---|---|
| `LIT_FILE_MISSING` | error | 登记的 `file` 路径越界或文件不存在 |
| `LIT_DUPLICATE` | warn | 同 DOI（去前缀归一）或同标题（小写、去标点空白）登记了不同 key |
| `LIT_BIB_UNTRACKED` | warn | 文献表定义的键（bib 条目、`\bibitem`）不在文献库；论文主文件缺失时跳过 |

**翻译对齐规则**：章节切分与论文检查同口径（掩代码块后按最高级标题，导言与 Typst/LaTeX 引入骨架不算章节），源文与译文按「文件配对 → 章节序号」对齐；译文多出的章节不罚，缺的报 `TRANSLATE_SEGMENT_MISSING`。数值扫描在「掩代码块、掩公式、去注释」后的散文上进行——公式里的数归公式检查管，不重复追。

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
  maxReviewRounds: number      // 对抗审稿轮数上限，默认 4（1–10）
  reviewPassScore: number      // 审稿达标评分，默认 80（0–100）
}
```

### 5.4 错误约定

- 参数违反 schema 表达不了的约束 → `ToolArgsError`（`INVALID_ARGS`），一次列出全部违规。
- 预期失败 → `MathModelError`（本包唯一的错误类，继承 `HarnessError`），`code` 取 `MMA_NOT_INITIALIZED`、`MMA_INVALID_PROJECT`、`MMA_UNKNOWN_TOPIC`、`MMA_PAPER_MAIN_MISSING`、`MMA_NO_WORKSPACE`、`MMA_NO_WORKFLOW`、`MMA_FS_IO_ERROR` 之一。
- Node errno 失败转换为 `MMA_FS_IO_ERROR`，原错误留在 `cause`；翻译源文件不存在除外——那是配置错误，报 `MMA_INVALID_PROJECT`。
- 遵守 `exec.signal`；取消时让 `AbortError` 原样传播。

### 5.5 工作流与对抗审稿（0.5.0）

**数据结构**（新增）：

```ts
type WorkflowTemplate = 'contest' | 'research'
type WorkflowStepId = 'modeling' | 'coding' | 'writing' | 'verify'          // contest
                    | 'survey' | 'idea' | 'novelty' | 'experiment' | 'review'  // research（writing 共用）

type WorkflowState = {            // .mma/workflow.json
  version: 1
  template: WorkflowTemplate
  startedAt: string               // ISO 8601
  decisions: {                    // 审批事件，按发生顺序追加
    step: WorkflowStepId
    decision: 'approve' | 'revise'
    comment?: string              // revise 必填
    at: string
  }[]
}

type ReviewRound = {              // .mma/review.json 的 rounds[] 元素
  round: number                   // 1..maxReviewRounds，按 round upsert
  reviewer: string                // 评审者模型名
  executor: string                // 执行者模型名，必须 ≠ reviewer（忽略大小写）
  score: number                   // 0–100 整数
  issues: { severity: 'error' | 'warn'; message: string }[]
  summary?: string
  reviewedAt: string              // ISO 8601
}
type ReviewState = { version: 1; rounds: ReviewRound[] }
```

**模板与步骤**：

| 模板 | 步骤（顺序） | 审批门 |
|---|---|---|
| `contest` | modeling → coding → writing → verify | modeling、verify |
| `research` | survey → idea → novelty → experiment → writing → review | novelty、experiment、review |

步骤产物要求（research）：

| 步骤 | 齐备标志 |
|---|---|
| survey 文献综述 | 文献库 ≥1 条登记，且 `reports/LITERATURE_SURVEY.md` 非空 |
| idea 想法生成 | `reports/IDEA_REPORT.md` 非空 |
| novelty 新颖性验证 | `reports/NOVELTY_REPORT.md` 非空 |
| experiment 实验闭环 | 脚本、登记、图各 ≥1，且 `reports/EXPERIMENT_REPORT.md` 非空（含基线/消融契约，见 guides/experiment.md） |
| writing 论文撰写 | 主文件存在且至少一节有正文 |
| review 对抗审稿 | 论文 error 为 0；审稿 ≥1 轮；最新评分 ≥ `reviewPassScore`；最新评审者 ≠ 执行者；论文未在最后一轮审稿后被改动 |

contest 步骤沿用原四阶段产物要求。**科研模板 → 四阶段映射**（`mma_check` 的 stage 语义不变）：modeling = survey+idea+novelty 合并缺项；coding = experiment；writing = writing；verify = review。未启动工作流（无 workflow.json）时一切照旧，保证旧项目行为不变。

**时间线状态机**：按模板顺序走，第一个产物不齐的步骤为 `active`，其后全部 `pending`；产物齐的步骤若是审批门，看该步骤最近一次审批事件——`approve` 则 `done` 继续，无事件或最近是 `revise` 则 `awaiting-approval` 停住（revise 的 comment 随时间线返回）；非门步骤产物齐即 `done`。全部 done 即 complete。审批事件与步骤绑定：产物回退再补齐后，原 approve 仍有效（事件不因产物变化失效）。

**工具**：

| 工具 | 入参 | 返回 | 副作用 |
|---|---|---|---|
| `mma_workflow` | **projectDir**, action?(`start`\|`status`\|`approve`，默认 status), template?, step?, decision?, comment? | `{ template, started, complete, current?, steps[], next }` | start 写 workflow.json（同模板幂等，换模板拒绝）；approve 追加审批事件 |
| `mma_review` | **projectDir**, action?(`record`\|`status`，默认 status), round?, reviewer?, executor?, score?, issues[]?, summary? | `{ rounds[], passed, passScore, maxRounds, issues[], next }` | record 按 round upsert 审稿轮次 |

约束（schema 表达不了的，工具层以 `ToolArgsError` 拒绝）：

- `start`：template 缺省按 kind 推导（contest→contest，paper→research）；contest 模板要求 kind=contest，research 要求 kind=paper；已启动后不允许换模板。
- `status`：未启动抛 `MMA_NO_WORKFLOW`。
- `approve`：必须存在 `awaiting-approval` 的步骤；传了 step 就必须等于该步骤；`decision="revise"` 必须带非空 comment。**规范明令：agent 只有在用户明确表态后才能调用 approve/revise，comment 原样记录用户的话。**
- `record`：reviewer/executor 非空且忽略大小写不相等；round 为 1..`maxReviewRounds` 的整数；score 为 0..100 整数；issues ≤50 条。

**审稿检查项**（`mma_review` 的 issues；科研模板下论文改动检测也参与 review 步骤判定）：

| code | 级别 | 判定 |
|---|---|---|
| `REVIEW_SCORE_DROP` | warn | 最新一轮评分低于上一轮 |
| `REVIEW_STALE` | warn | 论文源文件的最新修改时间晚于最后一轮 `reviewedAt`（审后改动，需要再review） |

**配置新增**：`maxReviewRounds`（默认 4，1–10）、`reviewPassScore`（默认 80，0–100）。

**面板新增**（仍只读 + 预填 prompt 发起会话）：

- 「流水线」视图：步骤时间线（done/active/awaiting-approval/pending 四态）、拍板条（确认继续 / 提交修改意见 / 启动工作流）、审稿轮次与评分趋势、发起下一轮审稿。
- 「图表库」视图：figures/ 全部图集中一页，缩略图网格，点开放大（25%–400%），每张图带「换画法」（预填 prompt：先诊断当前画法不足 → 给出更合适画法 → 等用户确认再改代码重生成）、「让 AI 处理」、「下载」。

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

任一阶段可单独使用：只要跑分析、只写论文、只校验都已存在的项目都可以。初始化这一步的常规路径是面板的一键初始化（无问答），`mma_init` 只在用户要 AI 代做时调用。

0.5.0 的流水线形态（`mma_workflow` 启动后）：

```
竞赛（contest）：modeling →[拍板]→ coding → writing → verify →[拍板]→ 编译提交
科研（research）：survey → idea → novelty →[拍板]→ experiment →[拍板]→ writing → review →[拍板]→ 编译提交

review 步骤内的对抗审稿循环（最多 maxReviewRounds 轮）：
① 宿主把模型切到与执行者不同的另一路（GPT / GLM / MiniMax / Kimi / DeepSeek…）
② 评审者按 guides/review.md 的 rubric 逐维度打分、列问题
③ mma_review(action="record") 登记本轮（reviewer ≠ executor 强制）
④ 评分未达标：切回执行者，按 issues 补实验 / 改论文，回到 ①
⑤ 评分达标且论文无审后改动：review 步骤齐备，进入提交拍板
```

拍板纪律：审批门处 agent 必须停下来向用户汇报产物并等待表态；用户同意后才调用
`mma_workflow(action="approve")`，要改则 `decision="revise"` 并原样记录用户意见。
面板的拍板条只是把这两句话预填进会话，决定权始终在用户。

附加工作流，与六阶段流水线相互独立：

```
翻译（外文精读或自稿换语）
① mma_init          一个项目可以只是「文献翻译」用途（kind=paper, engine=markdown）
② 模型用 bash 把 PDF 转成 Markdown（pymupdf / MinerU / pdftotext）
③ mma_translate(source, target, targetLang)
                     得到章节与段落计划
④ mma_glossary       登记全文高频术语的固定译法
⑤ 按段落逐段翻译写进译文；每 3–5 节 mma_check(scope="translate") 逐条修
⑥ 全文译完再全量查一次

文献整理
① mma_library        开始读一篇就登记（key/title/authors/year，能确认的补 doi/venue/file）
② PDF 放 library/，路径登记进 file 字段
③ 写作时只引登记过的键；mma_check 的 all/library scope 会核对 bib 覆盖
```

## 7. 目录结构

```
dsh-mathmodel/
├── package.json              # dsh.bundle + dsh.client + engines.dsh + exports./client + files
├── cordis.patch.yml          # 单行 insert，按包名引用
├── tsconfig.json             # 类型检查基准（noEmit）
├── tsconfig.build.json       # 构建：tsc 直接转译 src/ 到 dist/
├── tsconfig.client.json      # 面板：tsc 转译 client/panel.tsx（classic JSX → commonjs）
├── tsconfig.test.json        # 测试：转译 src/ 与 test/ 到 .test-build/
├── scripts/
│   ├── build-all.mjs         # 一条命令跑完三段构建（dist → client tsc → bundle）
│   ├── build-client.mjs      # tsc 产物 → lib/client.js（lazy-CJS factory 包装）+ node --check 自检
│   └── check-built.mjs       # 重构建后比对 git，挡住「改了源码没重建就发布」
├── client/
│   ├── remote.ts             # zod descriptor（36 端点）与 $mount 封装
│   └── panel.tsx             # 浏览器半侧：六视图面板 + askForm 表单
├── dist/                     # 【入库】服务端构建产物 = 包入口，安装期不重建
├── lib/
│   └── client.js             # 【入库】预构建浏览器 bundle，勿手改
├── design.md
├── src/
│   ├── index.ts
│   ├── config.ts             # 17 字段全带默认值 → 零配置可用
│   ├── types.ts
│   ├── errors.ts
│   ├── paths.ts              # 路径越界保护
│   ├── fs.ts                 # 文件读写、errno 转换与原子写
│   ├── parse.ts              # 模型松散字段的收敛器
│   ├── probe.ts              # 工作区探测：推导初始化参数
│   ├── project.ts
│   ├── registry.ts
│   ├── glossary.ts           # 术语表（.mma/glossary.json）
│   ├── library/
│   │   ├── registry.ts       # 文献库（library/papers.json）
│   │   └── checks.ts         # LIT_* 三项检查
│   ├── ideation/
│   │   ├── state.ts          # 想法档案（.mma/ideas.json）与 IDEA_REPORT 渲染
│   │   └── prompts.ts        # 出题/反思/新颖性/实验四组提示词
│   ├── literature/
│   │   └── search.ts         # Semantic Scholar / OpenAlex 检索与解析
│   ├── experiment/
│   │   └── state.ts          # 实验档案（.mma/experiment.json）与 EXPERIMENT_REPORT 渲染
│   ├── research/
│   │   └── checks.ts         # IDEA_* / EXPERIMENT_* / REVIEW_ETHICS 检查
│   ├── workflow/
│   │   ├── state.ts          # 工作流状态（.mma/workflow.json）：启动、审批、时间线
│   │   └── steps.ts          # 两套模板的步骤产物要求与四阶段映射
│   ├── review/
│   │   ├── state.ts          # 审稿轮次（.mma/review.json）：upsert 与校验
│   │   ├── prompts.ts        # NeurIPS 审稿表、评审人设、元审与反思
│   │   ├── ensemble.ts       # 维度夹取/均值、Overall 折算、弱点转 issues
│   │   └── checks.ts         # REVIEW_SCORE_DROP / REVIEW_STALE
│   ├── translate/
│   │   ├── workspace.ts      # 翻译工作区（.mma/translate.json）与源文/译文配对
│   │   ├── segments.ts       # 语义单元切分、公式归一化与掩码
│   │   └── checks.ts         # TRANSLATE_* 九项检查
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
│   ├── remote/
│   │   ├── index.ts          # MathModelRemote：36 端点、owner 检查、错误转换
│   │   ├── files.ts          # 工作区文件安全（原子写、trash、符号链接）
│   │   ├── generation.ts     # 宿主模型生成与 JSON 提取
│   │   ├── translate.ts      # 翻译续写
│   │   ├── review.ts         # ensemble 审稿与转任务
│   │   ├── figure.ts         # 图表重绘与 runnerSource 沙箱壳
│   │   ├── ideation.ts       # 想法生成
│   │   ├── novelty.ts        # 新颖性判定与文献入库
│   │   └── experiment.ts     # 实验闭环编排
│   └── tools/
│       ├── shared.ts         # ToolOptions（新字段可选）+ RESEARCH_DEFAULTS + researchOptions()
│       ├── init.ts           # mma_init：四参数可选，缺省走探测
│       ├── guide.ts
│       ├── record.ts
│       ├── check.ts
│       ├── translate.ts
│       ├── glossary.ts
│       ├── library.ts
│       ├── workflow.ts       # mma_workflow：start / status / approve
│       └── review.ts         # mma_review：record / status
├── guides/                   # 规范知识，随包分发，全部原创（含 ideation.md、novelty.md）
├── examples/                 # 对话示例与最小样例项目
├── test/                     # 133 个用例，不需要启动 dsh
└── README.md
```

`.mma/` 下的运行时文件：`project.json`、`workflow.json`、`review.json`、`ideas.json`（0.7）、`experiment.json`（0.7）、`glossary.json`、`translate.json`，以及 `trash/`、`backups/experiment-*`、`tmp/experiment-*-runner.py`。

`files` 覆盖 `dist`、`lib/client.js`、`guides`、`cordis.patch.yml`、`README.md`、`LICENSE`。`guides/` 在运行时按模块自身位置定位，不依赖 cwd。

## 8. 依赖与构建

| 类别 | 包 | 范围 | 说明 |
|---|---|---|---|
| peer | `@deepseek-ai/cordis` | `~4.1.0` | `ctx` 类型 |
| peer | `@deepseek-ai/dsh-tools` | `>=0.2.2-rc.5 <0.3.0-0` | `defineTool`、`ToolArgsError` |
| peer | `@deepseek-ai/dsh-error` | `>=0.2.2-rc.5 <0.3.0-0` | `HarnessError` 基类 |
| peer | `@deepseek-ai/dsh-typert-protocol` | `>=0.2.2-rc.5 <0.3.0-0` | `TypertRemoteService`、`Remote`、`RemoteError` |
| peer | `@deepseek-ai/schemastery` | `~3.19.0` | `Config` schema |
| dev | 以上五者 + `typescript` + `@types/node` + `react` + `@types/react` + `zod` | — | 类型检查与构建；`react`/`zod` 只在开发期用，运行时由页面基座提供 |
| 运行时第三方 | 无 | — | 不引入 YAML / TeX 解析器；网络检索用宿主 global `fetch` |

**安装期不跑任何构建脚本**。0.7.0 起 `dist/` 与 `lib/client.js` 提交入库，`package.json` 删掉 `prepare`，所以从 GitHub 装是纯下载：不触发 `ERR_PNPM_GIT_DEP_PREPARE_NOT_ALLOWED`，不需要 `allowBuilds`，不要求本机有 tsc。代价是产物成为信任对象——`scripts/check-built.mjs` 重新构建并比对 git，`pnpm run check:built` 不通过就不该发布；`test/client.test.ts` 断言 `prepare`/`postinstall` 不存在且产物未被忽略。

**构建用 `tsc` 而不是 tsdown**。原因：tsdown 依赖的 `rolldown` 带一个 `preinstall` 脚本，pnpm 11 会因此把 `install` 判为失败，用户冷装时除 `dsh-mathmodel` 外还要多处理一项授权。三段构建由 `scripts/build-all.mjs` 串起来，`build`、`test`、`check:built` 共用同一入口。

## 9. 运行与扩展

**运行**：

```sh
dsh plugin --profile __PROFILE__ add ./dsh-mathmodel
dsh --profile __PROFILE__ --dump-config        # 应看到 "# == dsh-mathmodel" 这一层
dsh --profile __PROFILE__
```

**扩展**：

- 加一条检查：论文检查在 `src/checks/` 写一个 `{ code, severity, run }` 加进检查表；翻译检查在 `src/translate/checks.ts` 加一个判定函数进 `runTranslateChecks`；文献检查在 `src/library/checks.ts`。都别忘了在 `IssueCode` 登记 code。
- 加一个规范主题：在 `guides/` 放一个 Markdown，登记进 `GUIDE_TOPICS`。
- 换排版引擎：在 `src/paper/adapters.ts` 实现适配器，回答九问（注释、代码块、图、文献、标签、引入、切节、公式、代码块提取），`adapterFor` 按引擎分派；翻译检查自动复用。
- 自带赛事模板：模板留在用户项目里，插件不感知。

## 10. 相对参考项目的继承与改进

两个参考项目都只继承设计思想，不复制其代码、模板与文本。

**MathModelAgent**（`ZF3373/MathModelAgent`，`main` 分支为纯 SKILLS，README 声明"请勿商业用途"）——建模流水线的来源：

| 维度 | 参考项目 | 本插件 |
|---|---|---|
| 阶段流水线 | 六个技能串联，靠模型按 `plan.md` 自觉推进 | 继承六阶段；阶段由产物推导，`mma_check` 报缺什么 |
| 产物契约 | 每阶段落固定文件 | 继承；`mma_init` 直接生成骨架 |
| 阶段硬规则 | 写在技能正文里 | 继承规则，放进 `guides/` 从零重写 |
| 验收 | bash 脚本 + 模型逐项目检 | 表驱动检查，返回带稳定 `code` 的问题清单 |
| 数值一致性 | 模型对照 `RESULTS_REPORT.md` | JSON 登记表为唯一事实来源，按有效数字比对 |
| 知识加载 | 30KB 规范整篇可读 | 按主题取，十一个文件 |
| 模板 | 内置 17 套 Typst / LaTeX 模板 | 不内置，引擎中立，用户自带 |
| 依赖 | 桌面版或 Python + Node + Redis | 一个 bundle，零运行时第三方依赖 |

**RetainPDF**（`ZF3373/retain-pdf`，PDF 保留排版翻译，MIT）——翻译与文献两块能力的思想来源。它的完整翻译流水线（OCR → document.v1 IR → 翻译 → Typst overlay 渲染）依赖 PyMuPDF/Pikepdf/Ghostscript 等重依赖，不适合插件形态；本插件取的是其中**纯文本规则层**的经验：

| RetainPDF 的机制 | 本插件的对应实现 |
|---|---|
| 语义单元：先恢复完整段落再翻译，绝不逐框翻译 | `mma_translate` 返回段落级计划（章节 → 段），模型按段作业 |
| 数字保真「宁漏勿误」：量级词/百分号/年代全做数值归一后比对 | `TRANSLATE_NUMBER_CHANGED`：万/亿/万亿/thousand–trillion 归一、百分数两口径、0–10 裸整数豁免 |
| 公式 token 化保护 + 集合差校验 | `TRANSLATE_MATH_CHANGED`：源文/译文各自提取公式（先行间后行内、金额守卫），归一化后集合比对 |
| 代码保护四道防线 | `TRANSLATE_CODE_CHANGED`：代码块（含 verbatim 类环境）trim 归一后集合比对；翻译规范明令代码不翻 |
| placeholder inventory 检查（占位符集合差） | 同思路用于引用键与标签：`TRANSLATE_CITE_MISSING` / `TRANSLATE_LABEL_MISSING` |
| 术语表（preserve/canonical 分级 + 词边界匹配） | `mma_glossary` + `TRANSLATE_TERM_MISSING`（ASCII 词按词边界，中文按包含） |
| english_residue / 截断检测（长度比 <0.15 报错） | `TRANSLATE_LEFTOVER`（按文字体系判定，数据表豁免）/ `TRANSLATE_TRUNCATED`（≥200 字符且 <15%） |
| 图书馆：元数据登记、去重、文件管理 | `mma_library` + `LIT_FILE_MISSING` / `LIT_DUPLICATE` / `LIT_BIB_UNTRACKED` |
| 质量兜底与 prompt 预算分离、规则先行 LLM 兜底 | 不适用（插件不调模型）；翻译执行本身仍由宿主模型完成，插件只做计划与核对 |

**边界声明**：本插件不做 PDF 解析、版面分析与保留排版渲染——那是 RetainPDF 的领域，且需要重依赖；PDF → Markdown 的前置转换由模型用 bash 调外部工具完成。规范文本（`guides/translation.md`、`guides/literature.md`）全部原创。

**Modex-MH-Agent**（桌面端 AI 学术自动化平台，闭源商业产品）——0.5.0 流水线形态的思想来源。只继承交互与机制设计，不复制其代码、模板与文案；本插件仍是 dsh 组合包，不是独立桌面应用：

| Modex 的机制 | 本插件的对应实现 | 形态差异 |
|---|---|---|
| 六大工作流，各一条专属 Pipeline | `mma_workflow` 两套模板（contest / research）；research 六步对齐其科研主线 | Modex 内置六条；本插件按 kind 分两套，翻译/文献仍是附加工作区 |
| 步骤时间线，每步看得见 | 时间线四态（done/active/awaiting-approval/pending）+ 面板「流水线」视图 | Modex 有实时运行日志；本插件进度由产物推导，无日志流 |
| 关键处停下来由用户拍板 | 审批门 + approve/revise 事件落盘 + 面板拍板条 | Modex 三动作（确认/修改/单步重跑）；本插件确认/修改两动作，重跑交给会话 |
| 跨模型对抗审稿，最多 4 轮，评分逐轮爬升 | `mma_review` 强制 reviewer≠executor、轮数上限、`REVIEW_SCORE_DROP`/`REVIEW_STALE` | Modex 自动路由多模型；本插件靠宿主切换模型，插件只登记核验身份 |
| 实验闭环（代码→审查→部署→结果→消融） | research 的 experiment 步骤 + `guides/experiment.md` 基线/消融契约 | Modex 有 GPU 部署；本插件不代跑代码，部署由模型用 bash 完成 |
| 图表库 + 换画法 | 面板「图表库」直接生成代码、执行、备份并替换 | Modex 一键换图；本插件把生成与执行放在宿主 Remote 边界内 |
| 53+ 纯 Markdown 技能，零锁定 | `guides/*.md` 按主题取，新增 review / experiment 两主题 | 同构：都是 Markdown 规范，任意 LLM 可读 |
| 一句话启动、对话修改 | 面板直接完成主要操作；AI 仅解释建议 | Modex 是独立客户端；本插件仍是 dsh bundle，但不再寄生在会话流程里 |

**不继承**：Modex 的「≤6h 全自动无人值守」与「醒来收 PDF」——本插件的审批门刻意在关键处停下等人，且编译 PDF、联网检索、模型额度都不在插件范围内。自动化程度让位于可控性与学术诚信（产出须人工复核，定位辅助而非代写代投）。

**The AI Scientist**（`SakanaAI/AI-Scientist`，Apache-2.0）——0.7.0 科研流水线的直接参照。它的 `launch_scientist.py` 是一条挂机流水线（idea → novelty → experiment → writeup → review），本插件把这四段拆成**面板上可单独触发的动作**，每段落盘可见产物。只继承机制与提示结构，不改用它的代码：

| AI-Scientist 的机制 | 本插件的对应实现 | 为什么这样改 |
|---|---|---|
| `generate_ideas.py`：`idea_first_prompt` 出题 + `idea_reflection_prompt` 多轮反思，`I am done` 收敛；`idea_str_archive` 回喂去重；字段 `Name/Title/Experiment/Interestingness/Feasibility/Novelty` | `src/ideation/prompts.ts` 同结构提示词（中文语境），`src/ideation/state.ts` 存 `.mma/ideas.json`；同批次撞名加后缀 | 原版把 `experiment.py` 全文与 `prompt.json` 塞进提示；本插件改为「代码目录摘要 + 文献库标题」，并给每次调用设 `MAX_CODE_FILES`/`MAX_CODE_CHARS` 上限，避免撑爆上下文 |
| `check_idea_novelty`：`novelty_prompt` 给 `Query` → `search_for_papers` → 判 `Decision made: novel./not novel.`，`backoff` 重试 | `src/literature/search.ts` 用宿主 global `fetch` 打 Semantic Scholar / OpenAlex；`src/remote/novelty.ts` 多轮判定 | 原版 `requests` + `backoff`；这里手写指数退避并区分 429/5xx 与 4xx，无 `fetch` 时给 `mathmodel/search-unavailable` 而不是抛栈。命中论文顺手登记进 `library/papers.json`，让新颖性结论可追溯 |
| `perform_experiments.py`：`coder_prompt` 规划 → 改 `experiment.py` → `python experiment.py --out_dir=run_i` → 失败回喂尾 1500 字符 stderr → `MAX_RUNS=5`/`MAX_ITERS=4` → `ALL_COMPLETED` | `src/remote/experiment.ts` 的 `stepExperiment` 一次点一步；`MAX_LOG_CHARS=2000`；`consecutiveFailures` 达上限即停在人工介入点，`force` 才放行 | 两处关键差异：① 原版用 aider 的 SEARCH/REPLACE 编辑块，宿主只有单次流式生成，所以要求返回**完整脚本**，且不含 `out_dir` 就拒绝覆写（防丢输出契约）；覆写前备份到 `.mma/backups/experiment-*`。② 原版直接 `subprocess` 跑任意 LLM 代码；这里套图表重绘那套 `runner.py` 审计钩子，只允许写工作区 |
| `final_info.json` 的 `{metrics: {means, stds}}` | `recordRunResults` 读同一结构，标量/数组/`means` 三种形态都认，自动登记 `runN.metric` 与 `runN.metric_std` 进 `results/registry.json` | 数值进登记表才能被 `VALUE_MISSING` 与 `NUMBER_UNTRACKED` 管住——这是本插件比原版强的地方：AI-Scientist 的结果只留在 run 目录，写论文时无人核对 |
| `perform_review.py`：`neurips_form` 16 字段、`num_reviews_ensemble` 并行多路、`get_meta_review`（Area Chair）、数值维度取均值取整、`reviewer_reflection_prompt` 反思到 `I am done`、few-shot 真会议评审 | `src/review/prompts.ts` + `src/review/ensemble.ts`：同维度同范围、元审覆盖数值均值、反思循环；`opinions` 全量存进 `.mma/review.json` | ① 原版靠 `temperature=0.75` 造多样性，宿主 `llm.stream` 无温度参数 → 改用严/宽两种**评审人设**交替。② 不喂真论文 few-shot（版权与体积都不合适），改为注入 `guides/review.md` 自有 rubric |
| `Overall` 1–10 直接用作会议分 | 折算 `×10` 存进 `score`（0–100），与既有 `reviewPassScore`、`REVIEW_SCORE_DROP` 同量纲 | 保证 0.5/0.6 的审稿状态机与检查项零破坏；`dimensions` 原值也存，面板显示真实会议分 |
| `perform_improvement`：把 review JSON 丢回 coder 改论文 | `reviewFixTasks` 只产出**可勾选的任务清单**写进 `.mma/review-tasks-*.md` | 一键让模型按审稿意见改正文，最容易把论文改崩；本插件选择停在「给清单，人决定改哪几条」 |
| `perform_writeup.py`：逐节写 + `refinement_prompt`/`second_refinement_prompt` 两轮精炼 + `per_section_tips` + `generate_latex` 的 chktex 修复循环与引用/图片核对 | **未实现** | 用户 0.7.0 明确只选想法生成、新颖性、实验闭环三项。写稿环节仍走会话或 `guides/writing.md` |

**与 AI-Scientist 的形态差别**：它是 Python + conda + `texlive-full` + GPU 的独立工程，跑一次烧数十美元 API；本插件是 dsh bundle，零第三方运行时依赖，复用宿主已选的模型与额度，不装任何外部东西。自动化深度换成了「装完即用 + 每步可停」。

## 11. 验证状态

| 门 | 状态 | 证据 |
|---|---|---|
| G2 代码契约 | 通过 | 类型检查 0 错误；33 个单测通过 |
| G3 打包契约 | 通过 | `pnpm pack` 清单含 patch、入口、`guides/` |
| G4 真跑 | 通过（模型调用未做） | 干净 profile 里 `--dump-config` 可见本层；探针在宿主 `ToolsService` 中查到四个 `mma_*` 并逐个调用成功；错误结果保留 `name` / `code`；卸载后包从 bundles 与 `node_modules` 移除 |
| G6 冷装 | 通过 | 从 GitHub 按 commit 安装：首次被 `ERR_PNPM_GIT_DEP_PREPARE_NOT_ALLOWED` 拒绝，写入确切包键后 `prepare` 构建成功；`engines.dsh` 范围通过兼容性检查 |
| G4 二轮（0.1.x 完善） | 通过 | 临时 profile 用 tarball 安装后复跑探针：四个工具注册并调用成功，`--dump-config` 可见本层；行为探针实测负值与百分数不再误报 `VALUE_MISSING`、`CITE_UNUSED` 与 `ABSTRACT_NO_VALUE` 按预期报出、单节列表多不误报 `LIST_HEAVY`、`project.json` 的 `engine` 非法返回 `MathModelError` / `MMA_INVALID_PROJECT`。验证用的 profile 与 tarball 已删除 |
| G4 三轮（0.1.2） | 通过 | 临时 profile 用 tarball 安装 0.1.2，探针在宿主 `ToolsService` 里确认四个 `mma_*` 注册（33 个工具）；行为探针实测：Typst 项目里全角数字 `０．１４７９` 不再报 `VALUE_MISSING`、摘要里的全角数字不再报 `ABSTRACT_NO_VALUE`、被删掉的章节文件报 `INCLUDE_MISSING`；LaTeX 项目里找不到的 `\ref` 报 `LABEL_UNRESOLVED`、已定义的 `\label` 不报；Markdown 项目里带空格的图片路径 `figures/a b.png` 零问题；登记表里放 `null` 条目时返回 `MathModelError` / `MMA_INVALID_PROJECT` 而不是 `TypeError`。验证用的 profile、探针与 tarball 已删除 |
| G2 二轮（0.5.0） | 通过 | `pnpm test` 73 个用例全绿（新增工作流状态机/审批门/科研六步映射、审稿校验/趋势/轮数上限、九工具注册与参数说明）；`pnpm run typecheck` 宿主与客户端两套 tsconfig 均 0 错误；客户端 bundle 契约测试通过 |
| G2 三轮（0.6.0） | 通过 | `pnpm test` 91 个用例全绿：Remote 端点、owner 限制、descriptor/宿主签名一致性、路径安全、原子写、trash、重命名、模型流、翻译写回、审稿登记、图表执行回滚；`pnpm run typecheck` 宿主/客户端/测试三套 tsconfig 均 0 错误 |
| 0.6.0 桌面验收 | 失败 → 0.6.1 修复 | 装进 desktop profile 并重启后，左侧栏没有「数模论文」入口。根因不在 slot 契约：`node --check lib/client.js` 报 `Unexpected token ')'`——打包脚本改双段 wrapper 时 footer 从 `'}});'` 写成 `'});'`，少闭合 `load({` 的对象字面量，宿主按 `<script>` 解析整份产物直接失败，factory 从未登记，`apply` 没跑，全程静默。契约其余部分逐项核对无误：`main`/`sidebar.panellist` 与宿主 slot 目录一致，六个注入服务名均为宿主真实服务，`react`/`zod` 都在基座模块表内，`ctx.remote.$mount` 是 dsh-api-gateway 客户端 API |
| G2 四轮（0.6.1） | 通过 | 产物 `node --check` 通过；用桩 `ctx` 物化 bundle，`apply` 解析成功并登记 `main`(key=mathmodel) 与 `sidebar.panellist`(id=mathmodel, order=20, label=数模论文)；`pnpm test` 91 个用例全绿 |
| 0.6.1 桌面验收 | 待做 | 装进 desktop profile 并重启，确认入口出现后，验证 `$mount`、文件保存、宿主模型生成不创建会话 |
| G2 五轮（0.7.0） | 通过 | `pnpm test` 133 用例全绿（91 → 133）：想法档案与提示解析、两个检索引擎的解析/限流/无 fetch 路径、新颖性判定的提前收敛与撞车落盘、实验闭环的改码/执行/失败回喂/连续失败闸/`ALL_COMPLETED`/脚本备份/指标自动登记、ensemble 的均值与元审与低分转 error、工作区探测与 `mma_init` 零参数初始化、六条新检查项、36 端点的 descriptor↔宿主签名一致性、bundle 契约与产物入库断言 |
| G2 构建新鲜度（0.7.0） | 通过 | `pnpm run check:built` 重新构建后比对 git：`dist/` 与 `lib/client.js` 无差异才算过；测试里另断言 `scripts` 无 `prepare`/`postinstall`、`.gitignore` 不再忽略产物目录 |
| G6 冷装（0.7.0） | 未跑（预期不再需要授权） | 产物已入库且 `prepare` 移除，理论上 `dsh plugin add github:...#v0.7.0` 不再触发 `ERR_PNPM_GIT_DEP_PREPARE_NOT_ALLOWED`。真装未验证 |
| 0.7.0 桌面验收 | **未做** | 面板「研究」「实验」两个新视图、表单弹窗（`mathmodel:form` 事件总线）、ensemble 审稿产生的 `opinions`/`dimensions`、实验脚本在宿主 `shell` 下的真实执行与超时——全部只有代码级与契约级验证，没在真实 dsh 桌面应用里点过。**验收前不要当成可用** |
| G2 六轮（0.8.0） | 通过 | `pnpm test` 134 用例全绿（133 → 134）：新增一条「桩 ctx 物化 bundle 并真跑 apply」的注册级用例——tab 类型 id/kind/引导页胶囊、正文槽 keyed 派发与按会话注入（`explorer.session()` 返回宿主派发的会话）、侧栏按钮点击即 `openTab('mathmodel')`，并断言 `main` / `sidebar.panellist` 不再注册；`node --check lib/client.js` 与三套 tsconfig 均通过 |
| 0.8.0 注册实测 | 通过 | 把 0.8.0 的 `dist/` 与 `lib/client.js` 落进 desktop profile 的 `node_modules/dsh-mathmodel`（GitHub 依赖声明不动），运行中的客户端随即出现两个占用者：`sidebar.right.pane.tab` 的 `key=mathmodel`、`sidebar.footer.action` 的 `id=mathmodel, order=30`，均 `active: true`（`cordis_inspect_query` 读到）。正文槽在有类型注册之后才注册，所以这两条同时成立也证明 `ctx.sidebarRightTabs.register` 没抛错 |
| 0.8.0 交互验收 | **未做** | 本机内置浏览器没有可用 CDP 载体（`dsh-builtin-browser` 报 no controllable DSH sidebar），无法对着真实右栏点一遍。需人工验收：引导页胶囊、侧栏按钮、拖宽拖窄切档、浮窗与全屏、表单弹层是否被裁 |

未做：模型在对话里主动调用工具。测试 profile 没有模型密钥，改为用探针在宿主里直接调用工具，走的是与 agent 循环相同的 `ToolsService.execute`。

### 实测得到的四条事实

1. **`allowBuilds` 的键不是包名**。pnpm 打印的是 `dsh-mathmodel@https://codeload.github.com/<owner>/dsh-mathmodel/tar.gz/<sha>`，必须原样复制；只写包名 pnpm 会提示设置无法识别。换 commit 后键随之变化。
2. **本地目录安装是链接方式**。本包从自己的目录解析 peer，而不是宿主的实例；pnpm 会就此告警。要验证真实安装形态，用 tarball 或 GitHub。
3. **`engines.dsh` 与 DSH peer 范围由兼容性检查按运行中的 dsh 版本核对**，不满足时 `add` 直接被拒（实测：npm `latest` 的旧版 `dsh-web-app` 被拒，本包通过）。
4. **探针要在 `apply` 里同步抓住 `ctx.tools`**。`--patch` 的 overlay 层先于 profile 层应用，此刻工具还没注册（`definitions()` 为空），所以要短暂轮询到 `mma_*` 出现再开跑；工具定义要当场取快照，异步回调里再问 `ctx.tools.executable(name)` 会拿到 `undefined`，因为那时应用已进入退出流程；直接调工具定义上的 `execute` 才稳定。

## 12. 待定项

| 项 | 状态 |
|---|---|
| 模型在对话里主动调用工具的回执 | 未做；需要带模型密钥的 profile |
| dsh 是否允许 bundle 携带 skill | 未核实；方案不依赖它 |
| 0.7.0 面板新视图的桌面实测 | **未做**（见第 11 节）。研究页、实验页、表单弹窗、真实 `shell` 执行都只在代码层验证过 |
| 0.7.0 冷装免授权的实证 | 未跑；产物入库 + `prepare` 移除的推论，需真装确认 |
| 逐节撰写与 LaTeX 编译闭环（`perform_writeup` 对应物） | 未实现。需要 `chktex`/`xelatex` 与宿主 shell 的编译权限，且最容易把正文改崩，暂缓 |
| 图表的视觉质检（AI-Scientist 的 vision wrapper） | 未实现。`figureReplan` 现在只验「图片生成出来且非空」，不判「图是否可读、图例是否压字」；宿主 `llm.stream` 是否支持图片输入未核实 |
| ensemble 审稿的真实模型成本 | 未知。默认 3 路 + 元审 + 反思 ≈ 5 次全文送入，长论文下 token 是 0.6 单审的数倍；面板可按次选 1 路退回旧行为 |
| 文献检索的限流与配额 | 脆弱。无 key 的 Semantic Scholar 公共端点会 429；已做 2 次退避重试，但没有持久缓存，重跑同一查询要重新打网络 |
| `settings` 端点的配置覆盖体验 | 半成。17 个字段在 patch 里仍是整体替换，改一个要写全十七个；面板只回读展示，不提供在线改配置 |

## 13. 版本变更记录

### 0.22.0（当前）

**新增**：对标 [SakanaAI/AI-Scientist](https://github.com/SakanaAI/AI-Scientist)（v1 README + perform_review.py + generate_ideas.py，v2 README）补齐科研线写作与排序缺口。用户的原话是「参考 AI-Scientist 继续完善」。调研结论：0.6/0.7 已逐一移植了它的核心管线（想法生成、S2/OpenAlex 查新、`final_info.json` 实验契约、NeurIPS 表单 ensemble 审稿 + Area Chair 元审），本次按真实差距动刀。

| 变更 | 内容 |
|---|---|
| 引用候选 | 新 `src/remote/writeup.ts` `citationCandidates` 端点：检索词留空时取绑定想法标题 + 项目标题；逐词 `searchPapers` 合并去重，候选（≤20）全部自动入库，报告落 `reports/CITATION_CANDIDATES.md`（含键/作者/年份/被引/摘要头与失败词清单） |
| 导出 references.bib | `exportBib` 端点：纯函数 `bibEntriesFromLibrary` 把文献库合成 BibTeX（有 venue 出 `@article`，否则 `@misc` + `howpublished`；`balanceBraces` 保成对花括号、补齐悬空 `{`），写到论文主文件同目录 `references.bib`，与骨架 `#bibliography("references.bib")` 对齐；markdown 论文返回 skipped |
| 写作素材包 | `writeupBrief` 端点：绑定想法（回退总分最高）、新颖性结论与证据键、登记数值表、图表清单（仅图片/PDF）、实验报告节选（1500 字）、文献库条目（≤12）汇成 `reports/WRITING_BRIEF.md`，附四条写作提醒 |
| 想法对擂 | `rankIdeas` 端点 + `tallyDuels` 纯函数：未撞车候选按 `ideaTotalScore` 预筛前 N（默认 6，上限 8），两两对战（n(n-1)/2 次宿主 LLM 调用，`DUEL_*` 提示词自写，JSON `{winner: A|B|tie}` 解析失败按平局），胜者 +1、平局各 +0.5；`Idea` 加 `duelWins`/`duelBattles`，`renderIdeaReport` 有对擂数据时加「对擂胜率」列并改按胜率优先排序；面板「研究」页加「对擂排序」按钮、想法行加胜率徽标 |
| 写作支撑卡片 | 面板流水线页步骤卡之后新增卡片：生成写作素材包 / 检索引用候选（ask 表单输入检索词，可空走默认）/ 导出 references.bib |
| 审稿 rubric 统一 | `guides/review.md` 评分规范重写为与 `REVIEW_DIMENSION_FORM` 一致的七维度制（原创/质量/清晰/意义/可靠/呈现/贡献 1–4、总评 1–10、信心 1–5、Accept/Reject；score = 总评 × 10 对接 80 分达标线），写清面板 ensemble 与手动跨模型两条路径；`src/remote/review.ts` 注入前缀改「评审维度说明（与下方表单一致）」 |
| AI 披露检查 | 新 `src/checks/disclosure.ts` `AI_DISCLOSURE_MISSING`（warn，仅 `kind=paper`）：正文找不到「AI 使用/辅助/assisted」等声明措辞就提示补声明节；正文讨论大语言模型不算声明。竞赛项目不查（美赛 AI 使用报告 0.19.0 已在 guide 单独交代） |
| guides | `references.md` 加引用闭环四步；`ideation.md` 加对擂排序节（预筛/平局口径/成本提示/不替代查新）；`workflow.md` writing 步骤加面板辅助三步与两个新报告、目录树补 `references.bib`；`paper-structure.md` 科研节加 AI 使用声明写法 |
| 版本 | 0.21.0 → 0.22.0；端点 56 → 60 |

**关键取舍**：

- **AI-Scientist 的代码与提示词原文不搬运**。v1/v2 都是 AI Scientist Source Code License（Responsible AI 衍生），与 MIT 冲突；本次只借鉴方法论（引用收集、writeup 素材、两两对擂、强制披露），提示词全部按本包中文体例自写。它的「强制披露」条款反而吸收成了检查项。
- **素材包不代写正文**。AI-Scientist 的 `perform_writeup` 由宿主逐节生成论文并反思精炼；本包的执行者就是会话里的 AI agent，面板只负责把散落的产物（想法/新颖性/登记/图/报告/文献）汇成一页素材。直改正文会绕过审批门与人的把关——这是与 0.7.0「单步触发、随时可停」一致的选择，不是能力缺口。
- **对擂成本有上限**。两两对战是 O(n²) 次 LLM 调用：参战上限 8（28 场）、默认 6（15 场）；单场解析失败按平局计，不拖垮整场；撞车想法不参赛（省掉注定输的场次）。
- **对擂不改判定语义**。胜率只影响 IDEA_REPORT 的展示排序，不写进 workflow 判定；想法是否推进仍由三条筛子（查新、总分配比、可验证性）说了算——对擂是排序参考，不是准生证。
- **bib 是合成而不是存原文**。文献库不存 S2 的 bibtex 原文（`LibraryEntry` 无此字段），导出时从已核对过的元数据确定性合成——键与库一致，`CITE_UNRESOLVED`/`LIT_BIB_UNTRACKED` 的校验链不受影响。
- **披露检查只认声明式措辞**。研究 LLM 的论文正文必然出现「大语言模型」，若把它算作声明，披露检查就形同虚设；正则只认「AI 使用/辅助/assisted」这类自述式说法，宁可漏报不误报（warn 级，hint 给出措辞与位置）。
- **v2 的树搜索 / VLM 审图不做**。树搜索是 GPU 预算下的多路探索，单人科研场景成本不成比例，且 `experimentMaxIters` 连续失败停机已是 debug-depth 的对应物；VLM 审图依赖宿主图像通路（与温度参数同因，见 0.7.0 取舍），均记为不做。

**验证**：237 用例全绿（新增 8 条：`balanceBraces`/`bibEntriesFromLibrary` 的 article/misc/doi/url 与花括号、`tallyDuels` 的胜负平与不在场记录、`exportBib` 落盘/markdown 跳过/空库报错、`writeupBrief` 汇总与图表过滤、`rankIdeas` 不足 2 条报错、`AI_DISCLOSURE_MISSING` 的竞赛跳过/无声明/讨论 LLM 不算/中英声明措辞）；契约测试自动覆盖 4 个新端点的 descriptor↔host 一致性；`check:built` 一致。

### 0.21.0

**新增**：PDF 阅读体验集中优化（译文库 / RetainPDF 三栏 / 文章页预览共用的自绘阅读器）。用户的原话是「优化查看pdf时的体验」。

| 变更 | 内容 |
|---|---|
| 高清渲染 | canvas 背板按 `devicePixelRatio` 放大（`render.transform`，封顶 2×），CSS 尺寸不变；HiDPI/显示缩放下文字不再发糊。换显示器不触发重画，下一次缩放自然带上新倍率 |
| 缩放锚定 | effectiveScale 变化后按「当前页 + 页内相对位置」（滚动时持续记录的锚点）回位——手动缩放与适应宽度下拖右栏都不再让读到的内容漂走 |
| Ctrl+滚轮缩放 | 非 passive wheel 监听 + preventDefault，与桌面阅读器同习惯 |
| 页码导航 | select 下拉换成「‹ 页码输入框 / 总页数 ›」，回车跳页、越界夹回；两端禁用 |
| 尺寸预取 | 打开文档就分批预取每页 viewport（20 页一批，上限 400 页），占位高度一开始就准，滚动条不跳；超出部分维持渲染时按需上报 |
| 位置记忆 | sessionStorage 按文档名记「整份文档的阅读比例」（防抖 400ms），文档加载且布局齐了之后恢复——存比例不存绝对 scrollTop，回来时宽度/缩放变了也能落对 |
| 键盘与进度 | 滚动区聚焦后 ↑/↓/PageUp/PageDown/Home/End 翻页（输入框内不拦）；解析时显示百分比（loading task 的 onProgress） |
| 布局修复 | 页面居中从 flex `align-items: center` 改为 auto margin：放大超出面板宽度时左侧内容原来被裁进滚不到的区域；滚动区加 `position: relative` 让 offsetTop 相对滚动区（跳页/锚点回位才准） |

**关键取舍**：

- **封顶 2× 而不是全量 DPR**。4K/150% 缩放下 DPR 达 2.25+，乘上去 canvas 背板面积近 5 倍；对照 PDF 本来就内存紧张（48 页 ≈ 1.5GB 的教训），2× 已覆盖主流场景的清晰度收益。
- **锚定当前页而不是按比例缩放 scrollTop**。比例法要等所有页重排完才能算准总高，而页高是逐页异步上报的；锚点法只依赖当前页的布局盒，缩放瞬间就能落位。代价是页内位置按比例近似，误差 ≤ 一个页面高度的残余比例，可接受。
- **尺寸预取上限 400 页**。RetainPDF 的长篇（数百页）getPage 只拿元数据，但上万页的极端文档会拖慢打开；400 页覆盖绝大多数文档，其余页滚到时再补，行为与旧版相同。
- **位置记忆存 sessionStorage 而不是 localStorage**。阅读位置是「这个窗口读到哪」，跨设备/跨窗口同步它反而奇怪；隐私模式下读写失败静默降级，只是没有记忆。
- **跳页下拉换输入框**。48 页的对照 PDF 还能用下拉，300 页的书籍下拉比滚动条还长；输入框 + 上/下页按钮对两种规模都成立。

**验证**：229 用例全绿（新增 1 条：`stepZoom` 的档位步进、档外连续值落紧邻档、端点停住）；`check:built` 一致。渲染手感的其余部分（锚定回位、Ctrl+滚轮、位置恢复）是 DOM 行为，靠类型检查与 bundle 契约守住结构，真机验收见第 11 节惯例。

### 0.20.0

**新增**：「文章」页的文件夹从单选改成清单，并把「翻译好的文章自动进译文库」钉死成显式行为。用户的原话是「文章库改成能加其他文件夹，译文库修改为：将翻译好的文章自动放到译文库中」。

| 变更 | 内容 |
|---|---|
| 文件夹清单 | `paper-translate.json` 新增 `folders: string[]`（上限 `PAPER_FOLDERS_MAX = 12`，`normalizeFolderList` 去重/截断/跳坏行）；`paperConfigWrite` 支持整表替换 patch；面板顶部 chips：点击切换、✕ 移除（不删磁盘文件），移除当前打开的目录时清空列表与 lastFolder；按钮文案「选择文件夹」→「添加文件夹」 |
| 自动入列可见性 | 「文章」页 done 任务的行加提示「已自动存入译文库」；译文库空态文案改为「翻好的文章会自动出现在这里」。入列本身是 0.17.0 的合并行为（本机翻译分段直读任务列表，进页即刷新），本次只补可见性与文案 |
| 版本 | 0.19.0 → 0.20.0 |

**关键取舍**：

- **清单存进 paper-translate.json 而不是译文库的 library.json**。两份清单语义不同：译文库的目录是长期收藏（第三方工具的成品落点），文章页的清单是「最近在用的论文目录」——放一处会让文章页被几十个历史目录淹没。12 个上限也是同一个理由。
- **整表替换而不是 add/remove 端点**。清单增删由面板在当前清单上算好一次写回，宿主不维护两套增量语义；`writeConfig` 里的 `normalizeFolderList` 兜底去重与截断，面板算漏了也不会写坏。
- **自动入列不新做**。译文库的「本机翻译」分段（0.17.0）本来就是直读文章页的任务列表：翻完即出现、进页即刷新、done 的点开就是块级译文。用户看不到它是因为安装的版本停在 0.15.1——GitHub 上直到昨天才推上 0.17.0 之后的提交。本次把行为写进文案与 README，不再让功能靠猜。

**验证**：228 用例全绿（新增 3 条：`normalizeFolderList` 的去重/截断/坏行、folders 写盘读回与旧配置降级、`paperConfigWrite` 的 folders 整表替换与不影响其它字段的 patch）；`check:built` 一致。

### 0.19.0

**新增**：对标 [jihe520/MathModelAgent](https://github.com/jihe520/MathModelAgent)（已蒸馏为 skills 驱动）深挖后补齐竞赛线能力。用户的原话是「深入挖掘此项目功能，继续完善插件数模竞赛部分」。

| 变更 | 内容 |
|---|---|
| 建模选型知识库 | 新 `guides/model-selection.md` + `mma_guide` 主题 `model-selection`：五大题型识别、选型决策树、评价/预测/优化/机理/图论统计六类防错速查、高频组合、美赛题型规律（取材于其 `_references/math_modeling_norms.md`，按本包 guide 体例改写） |
| 编译门禁 | 新 `src/remote/compile.ts` + `compileCheck` 端点（第 56 个）：探测 typst/xelatex → 编译主文件 → 报错解析成清单；面板「总览」加「编译论文」按钮，报错进检查结果区。编译器缺失返回 compiler=null 不抛错；xelatex 的 workdir 是 paper 目录（aux 不脏根） |
| 章节完备性检查 | 新 `src/checks/contest.ts`：`ABSTRACT_MISSING`（error，竞赛缺摘要章节）、`SENSITIVITY_MISSING`（warn，竞赛缺灵敏度/模型检验章节） |
| 验收报告 | `guides/workflow.md` verify 步骤：编译修到通过 + 写 `reports/VERIFY_REPORT.md`（PASS/FAIL + 检查项表），竞赛四步表的 verify 产物列同步 |
| guide 补强 | `coding.md` 加编码防错速查；`figure.md` 加非数据图小节（技术路线图/流程图类型与工具选择）；`paper-structure.md` 加赛事章节差异、官方模板用法与美赛专项（25 页、Summary Sheet、AI 声明、评分维度） |
| 版本 | 0.18.0 → 0.19.0 |

**关键取舍**：

- **赛事模板文件不搬运**。MathModelAgent 仓库没有 LICENSE 文件，README 声明「个人免费使用，请勿商业用途」，把它的 17 套 Typst/LaTeX 模板复制进 MIT 的插件是许可冲突。替代：插件骨架的章节结构本就与 cumcm 对齐；`paper-structure.md` 写清各赛事章节差异与官方模板用法（放进 `paper/`、保留 `sections/` 引入顺序，检查工具不依赖模板内部实现）。
- **编译不进 `mma_check`**。`mma_check` 的契约是只读不 spawn；编译要起进程，所以做成面板端点（走宿主 shell 服务，与图表重绘同一条通路）。AI 侧的编译由它用 bash 完成——verify 步骤的 guide 写明命令与两遍 xelatex 的原因。面板按钮面向用户复核，报错与 `mma_check` 的清单共用同一处展示区。
- **编译器缺失是结果不是异常**。没装 typst/xelatex 时返回 `compiler: null` + 指路环境自检的提示，而不是把端点打成内部错误——「没装编译器」是用户能立刻解决的环境问题，不是插件故障。
- **灵敏度检查是 warn 不是 error**。骨架已生成「模型检验与灵敏度分析」章节，被删或没建才报；个别论文把灵敏度并进结果章节（标题不含关键词）会误报，用 warn + hint 留出解释余地。摘要章节没有这个余地：竞赛评审按摘要给分，缺了是硬伤，报 error。
- **知识库取材不照搬**。`math_modeling_norms.md` 456 行里长期稳定的部分（决策树、防错、组合）按本包 guide 体例改写成 ~170 行；过程性内容（针对其 skills 的分工说明）不搬。

**验证**：225 用例全绿（新增 13 条：Typst/LaTeX 错误解析、markdown 跳过、主文件缺失、编译器缺失、Typst 成功/失败、xelatex workdir 与成功路径、shell 缺失稳定错误、退出码 0 无产物、摘要/灵敏度两检查的竞赛与科研行为）；`check:built` 一致。

### 0.18.0

**新增**：面板一键初始化，取消问答式初始化。用户的原话是「取消现在的需要对话进行初始化的方式，参考 jihe520/MathModelAgent 此项目」——MathModelAgent 的思路是一键启动、中间不问问题，初始化属于确定性操作，不该让用户把探测已经推出来的值再确认一遍。

| 变更 | 内容 |
|---|---|
| 面板一键初始化 | `startInit` 去掉 6 项表单问答：赛道定 kind（没选过赛道才让探测建议说话），`probe` 推标题 / 引擎 / 语言，直接调 `init` 建骨架；结果提示带新建文件数与主文件路径 |
| 探测降级为尽力而为 | probe 失败不再拦截初始化，回退默认值（标题取目录名、Typst、中文）照样建骨架 |
| 项目设置入口 | 总览页新增「项目设置」：预填标题 / 语言 / 赛事标识 / 子问题数，提交重新走 `init` 合并配置（骨架不重建）；引擎与项目类型初始化后固定，不进表单 |
| 空态文案 | 总览 / 流水线 / 研究 / 实验 4 处 no-project 视图改为「一键初始化」说法 |
| 工具描述 | `mma_init` 的 description 标明常规路径是面板一键初始化、本工具供 AI 代做；execute 一行未改（remote `init` 端点复用同一实现） |
| 版本 | 0.17.0 → 0.18.0 |

**关键取舍**：

- **取消问答而不是继续预填**。0.7.0 已把四连 `window.prompt` 压成「探测 → 预填 → 一次确认」，但确认本身仍是摩擦：探测出的值大多数时候就是最终值，弹窗只是让用户把同样的值再点一遍。初始化是确定性操作，探测推导 + 默认值足够，剩下的交给事后编辑。
- **探测降级为尽力而为**。原来 probe 失败就报错返回，初始化被挂起；现在失败也继续建骨架，错误留给 `init` 本身暴露——初始化不该因为一个只读的扫目录调用挂掉。
- **配置编辑挪到初始化之后**。取消表单不能把赛事 / 子问题数的录入能力一起丢掉，所以总览页补了「项目设置」。它走 `init` 的幂等合并（title/kind/language 覆写、contest/subProblems 合并、骨架只在首次生成），引擎与项目类型不进表单——这两项初始化后改了也不会重建骨架，给入口只会让人以为改成功了。
- **`mma_init` 工具保留**。它是 remote `init` 端点的后端，也是「用户让 AI 代为初始化」时的合法路径；删掉它等于删掉面板初始化本身。

**验证**：`pnpm typecheck` 与 `pnpm test` 全绿（客户端改动不新增服务端用例；bundle 契约与产物入库断言随 `pnpm test` 重建复核），`check:built` 一致。

### 0.17.0

**新增**：译文库不再只读 RetainPDF。用户的原话是「译文部分不要仅限于 retainpdf」。

**先说清楚选了哪几路**：需求里给了三个候选来源，用户勾了**本机翻译**与**任意文件夹**，没有勾「RetainPDF 保留」。按「不要仅限于」的字面意思，RetainPDF 这一路没有被删——它降级成三个来源分段里的一个（排在最后），因为摘掉一条已经能用的读取路径属于破坏性改动，而删除比保留更容易在需要时补回来。若确要摘掉，删一个分段即可。

| 变更 | 内容 |
|---|---|
| 数据面 | `src/paper/library.ts`：目录清单落盘、校验后去重、逐目录扫描、单目录失败只记 problems |
| 端点 | `translationLibrary` / `translationLibraryAdd` / `translationLibraryRemove` 三个 Remote，descriptor 同步 |
| 存储 | `~/.dsh/mathmodel/library.json`，只存目录路径与添加时间，不复制文件、不建索引 |
| 列表层 | `client/translate-library.tsx`：三来源合并、按修改时间倒序、来源分段带计数、搜索覆盖标题/原题/路径 |
| 阅读层 | 本机翻译 → 块级阅读器（复用 `ResultView`，返回标签改成「译文库」）；文件夹 → `PdfReader`；RetainPDF → 原三栏（译文/对照/原文）逻辑整体搬迁，未改行为 |
| 未完成态 | 点击「翻译中 / 失败」的本机任务只给提示，不打开空白阅读器 |
| 共用模块 | `client/format.ts`：体积与日期格式化收成一处（0.16.0 修的那个 MB 除数问题就此只有一个来源） |
| 视图标签 | `译文` → `译文库` |
| 版本 | 0.16.0 → 0.17.0 |

**关键取舍**：

- **合并在列表层，不合并在数据层**。三种来源的可读形态分别是「PDF 成品」「块级 JSON」「又一个目录里的 PDF」。把 PDF 字节塞进块级模型或反过来渲染，都会让两侧都变形；统一排序与筛选只需要列表层，阅读器各管各的。
- **只存路径，不建索引**。目录里换了内容，刷新就是最新的；代价是每次刷新重新扫一遍，而 `listFolder` 本来就只 stat 一层。缓存索引会带来「缓存比磁盘新/旧」的整类问题。
- **移除目录不删文件**。这是「从库里移除」而不是「删掉你的译文」，两者的差别必须让用户一眼看出来（按钮标题里写了）。
- **未完成的任务不给阅读器**。块级结果只有在 `stage === 'done'` 时才落盘，提前打开只会得到空白页，不如明确说「还没翻完（翻译中）」。
- **RetainPDF 的阅读逻辑是搬不是重写**。三栏切换、按需排对照、盘上缓存优先，这些细节都是 0.13.0/0.14.0 反复调出来的，搬迁时逐行对照，行为不变。

**验证**：212 用例全绿（新增 10 条：目录校验 2、幂等 1、落盘往返 1、坏 JSON 降级 1、扫描排序与过滤 1、目录失效隔离 1、移除语义 1、端点串联 1、参数校验 1；另加客户端 1 条「三来源都在且不许回退到 `<embed>`」）。

真浏览器验收（headless Chrome + CDP 加载真实 `lib/client.js`，520px 宽）：
五种交互全部走通——列表渲染 5 条（三种来源混排、带计数与徽标）；分段筛选后只剩本机翻译 3 条；
点「翻译中」的行给出「还没翻完（翻译中）」且列表仍在；点「已完成」的行进块级阅读器并显示译文段落与
`$$ E = mc^2 $$`；文件夹来源点开 latin.pdf 渲染出 canvas（9 页，自绘阅读器）；
RetainPDF 来源在没有对照版时直接落单栏译文，同样是 canvas；添加目录（输入框回车）出现 chip 与提示，
点 chip 上的 ✕ 后 chip 清空。体积显示 8.5 MB（8,900,000 字节）也顺带印证了 0.16.0 的除数是修对的。

### 0.16.0

**新增**：「文件」页顶部的**开赛材料收件箱** + **本机环境自检**。用户的原话是「给出上传的接口，不是让你现在做比赛题目，以后有相关比赛再上传能按流程自动出结果」。

**先说清楚为什么没有做「一键出论文」的按钮**：DSH 的 `uiWorkspace.startSession(workspaceId, options)` 只能把提示词**预填进新会话草稿**（`whenDraftExists: 'replace' | 'append' | 'keep'`），没有自动提交的 API。面板能做到「材料备齐 + 参数备齐 + 指令写好」，回车仍要人来按。与其做一个假装自动的按钮，不如把这条边界写在面板与文档里。

| 变更 | 内容 |
|---|---|
| 数据面 | `src/intake/upload.ts`：`saveIntake` / `listIntake` / `deleteIntake` / `sanitizeName`；`src/intake/probe.ts`：`probeEnvironment` |
| 落盘位置 | 赛题 → `problems/`，数据附件 → `data/`（项目根下的两个固定目录，`INTAKE_DIRS` 常量） |
| 校验 | 格式白名单（赛题 PDF/图片/txt/md/tex/docx/doc/压缩包；数据 CSV/TSV/Excel/JSON/txt/mat/sav/dta/压缩包）、单文件 64MB、base64 合法性、0 字节拒收、Windows 保留名拒收、超长名截断保留扩展名 |
| 命名 | 同名不覆盖，自动 `A (2).pdf`；名字只取基名，`..\\..\\x` 之类先削成基名再过路径校验 |
| 删除 | 复用 `deleteWorkspaceFile`：移入 `.mma/trash/`，且只肯删 `problems/` 与 `data/` 下的文件 |
| 端点 | `intakeFiles` / `intakeUpload` / `intakeDelete` / `intakeProbe` 四个 Remote，descriptor 同步 |
| 自检 | 六项并行：xelatex / typst / pandoc / python / pandas / matplotlib；走宿主 `shell` 服务；单项超时 8s；任一命令抛错只把该项标失败，不打整次自检 |
| UI | `IntakeCard`：两个投放框（点击选文件 / 拖拽）、已收材料清单（前 4 条 + 总数）、逐条删除、可折叠的环境自检（默认收起，显示 `n/6 可用`） |
| 工具面 | **没有新增 agent 工具**，仍是 9 个 `mma_*`。收件箱是面板能力，不是流水线步骤 |
| 版本 | 0.15.1 → 0.16.0 |

**关键取舍**：

- **收件箱只收不解析**。解析、建模、出图、成文是流水线的事，由 agent 调 `mma_*`。把「上传」和「开跑」耦合成一个按钮，就得在面板里塞一条完整的 agent 循环——那是把工具层搬进 UI，错的地方。
- **字节走 Remote 的 base64**。右栏是 web 页面，没有本地写盘权限，也没有工作区作用域；`workspaceFiles` 按工作区作用域读盘，而项目目录可能在它之外。所以自己开一个「只写两个收件箱目录」的端点，比放开通用写盘安全。
- **格式用白名单而不是黑名单**。赛题来路杂，一个 `.exe` 混进 `problems/` 没有任何好处；拒掉时把允许列表回给用户，不是静默失败。
- **自检在面板里缓存一分钟**。切视图会重挂组件，六次 `spawn` 每次重跑没有必要；但也不能缓存太久——用户可能刚装上 xelatex 就回来点「重新检测」。
- **自检项只有六项**。lualatex、git、ruamel 这些不探：探得越多越慢，而编排论文真正会卡住的就这几样。

**验证**：202 用例全绿（新增 15 条：名称净化 2、落盘与列表 3、格式与空文件 1、尺寸上限 1、删除与越界 1、空目录 1、端点串联 2、自检 3、contract 1）；`check:built` 干净。

### 0.11.0

**新增能力**：面板加一个「译文」页，直接读 [RetainPDF](https://github.com/wxyhgk/retain-pdf) 翻译好的 PDF（用户要求「直接读磁盘，作为独立页并在打开面板后可以常驻」）。

| 变更 | 内容 |
|---|---|
| 数据面 | `src/retainpdf.ts`：扫 `<数据目录>/jobs/*/rendered/*-translated.pdf`，按 mtime 倒序列出；0 字节半成品跳过；书名从 `-translated.pdf` 反推 |
| 目录探测 | 配置 → `~/.retainpdf/run/backend.json` 的 `data_dir`（剥 `\\?\` 长路径前缀）→ 桌面版 `%APPDATA%/retain-pdf-desktop/data` → `~/.retainpdf`。找不到时把 `searched` 列给用户 |
| 原文找回 | 复用 OCR 的作业自己 `source/` 为空，原文靠 `artifacts/pipeline_summary.json` 的 `source_pdf` 指回另一个作业；这样「原文对照」在那种作业上也可用 |
| 端点 | 新增 `retainPdfLibrary` 与 `retainPdfFile` 两个 Remote（后者回 base64，Remote 线格式不传裸二进制），descriptor 同步登记 |
| 视图 | `ViewId` 加 `retain`；两个赛道的 `VIEWS_BY_TRACK` 都带上它（竞赛读英文赛题、科研读英文文献是同一件事） |
| 渲染 | PDF 由宿主取字节、面板 blob 化后 `<embed>`：右栏是 web 页面，`file://` 与本地 HTTP 都不成立 |
| 路径安全 | 客户端传回的绝对路径在宿主侧重新校验，只放行 `jobs/<id>/(rendered|source)/*.pdf`；越界、穿越、非 PDF 全部拒绝 |
| 版本 | 0.10.0 → 0.11.0 |

**关键取舍**：

- **读磁盘而不是调 HTTP API**。RetainPDF 的 API（`http://127.0.0.1:41000`）能给书名、阅读状态和按需生成的 `side-by-side.pdf`，但它要求后端进程在跑；用户明确要磁盘直读。代价是拿不到书库里「还没翻译」的书——这点写进 README 了。（「生成不了按需产物」这条被 0.13.0 部分推翻：对照 PDF 确实改成按需触发了，见下。）
- **书名只能从文件名反推**。作业目录名是时间戳，数据库（`db/jobs.db`，SQLite）里才有真正的书名。为了不引入 sqlite 依赖、也不依赖进程，选了文件名这条弱信号；后果是书名等于原 PDF 文件名，重名时靠作业编号区分。
- **不做缓存**。每次进页面重扫目录。55 个作业大约几十毫秒，比维护一份可能过期的索引划算；面板打开时扫一次、点刷新再扫一次。
- **blob URL 必须自己回收**。换书、切对照、卸载三处都 `revokeObjectURL`，否则每开一本书就漏一份 PDF（最大的一份 10MB）。

**验证**：152 用例全绿（新增 7 条：目录优先顺序、书名反推、`pipeline_summary` 接回原文、`run/backend.json` 长路径剥离、路径越界的 6 种形态、字节读取、未安装时的 `RETAINPDF_NOT_FOUND`）；另跑渲染级探针 18 条断言（用本机真实的 36 本已翻译书：列出、书名、目录、点开读 PDF、blob 化、embed、返回列表；没装时的空状态；有目录但没译文；没初始化项目也能读），全通过。

### 0.15.1（当前）

**变更**：修掉 0.15.0 里三处「看起来能用、实际是坏的」问题，全部是自查与端到端测试抓出来的。

| 问题 | 后果 | 修法 |
|---|---|---|
| `pickFolder` 调 `callRemote(ctx.remote, 'directoryPicker.pick')` | `callRemote` 从 `gateway.mathmodel[method]` 取方法，那个键永远不存在 → 抛错被 `catch` 吞掉返回 null → **点「选择文件夹」毫无反应** | 改成注入 `ctx.remote.directoryPicker` 命名空间（DSH 的真实位置）；宿主没有它时返回 `canPickFolder() === false`，面板摊开「手填路径」入口 |
| 翻译在 Remote 调用里同步跑完整篇 | 一篇论文 OCR+翻译几分钟，期间既无进度也不返回，用户只能干等，也不知道能不能关面板 | 改成「立刻返回任务记录 + 后台跑」；面板轮询 `paperTasks` 推进度，跑完自动打开译文。加同一文件的并发保护，连点两下不会翻两遍 |
| `push()` 写 `task.json` 的临时文件名固定为 `<path>.<pid>.tmp` | 进度回调里 `void push(...)` 不等待，两次连续回调抢同一个临时名 → 先完成的 rename 把文件拿走，后一次 rename **ENOENT**，整篇任务被标成失败 | 临时名加随机后缀，并把写盘串成一条链（顺带解决旧状态覆盖新状态的可能） |

**第三个问题是端到端测试抓到的**，前两个是自查发现的。记这一笔是因为：单测各段都绿的时候，
链路照样可能是断的——`pickFolder` 就属于「静态检查通过、类型正确、逻辑看似合理，但一按就废」。

**新增一个离线端到端测试**（`test/paper-pipeline.test.ts`）：本地起一个假 Paddle 服务
（照真实 v2 契约实现 submit / poll / result 三个接口），桩模型只返回等长译文数组，
然后调真实的 `runPaperTranslation`。它证明「提交 → 轮询 → 取结果 → 块级翻译 → 落盘 → 读回」
真的串起来了，并逐条断言：三个接口都被调到、任务终态是 done、`stats` 数字正确、
**公式 LaTeX 一字不差**、**公式没有出现在任何提示词里**。这条测试不需要 token 也不连外网。

**验证**：187 用例全绿（新增 5 条：选择文件夹的命名空间、后台翻译不阻塞、任务生命周期与配置重读、
改配置后生效、离线端到端）；真浏览器复核「无原生选择器 → 摊开手填入口 → 手填能打开目录」与
「有原生选择器 → 调 pick → 打开目录」两条路径，以及「点翻译 → 立刻显示翻译中并禁用 →
进度文案可见 → 轮询到终态自动打开译文」。

### 0.15.0

**新增**：「文章」页——面板内选择文件夹 → 浏览该目录下的 PDF → 选中发起翻译 → 直接读译文。
与「译文」页（只读 RetainPDF 成品）并存，互不依赖。

**需求里三处标了「待补充」，先把它们问清楚再动手**：翻译能力到底在哪跑、选项做哪些、配置存哪。
用户的选择是**插件自己实现（不调 RetainPDF 接口）**、核心一组选项、配置存插件目录 JSON 且
「模型直接选 DSH 已有的，不用再填 api_key」、只支持 PDF。

**决定性的技术发现：不能抽 PDF 文本层翻译。**

本来打算把 PDF 文本抽出来送模型。实测一篇真实论文，抽出来是这样：

```
"1: initialize ` ← uniform(− , ) for each ` ∈ L"   下标全丢
"√√"                                             公式碎成符号
"O(nk) 0.75" 与 "6" 各占一行                      上标被拆开
```

这是 PDF 格式本身的性质——文本层只有字形和位置，没有数学结构。拿它去翻译就是重演 0.12.0
的公式乱码。RetainPDF 之所以质量高，是因为它用 OCR/版面分析拿结构化块。所以自建流水线也
必须走 OCR：**PaddleOCR 云服务做版面分析**，公式是独立的 `formula` 块、内容是真 LaTeX
（实测 25 页的论文有 276 个块、其中 14 个公式块，LaTeX 完整可用）。

| 变更 | 内容 |
|---|---|
| 新增 `src/paper/config.ts` | 配置读写（插件目录 JSON）、坏值回退、术语表解析、模型回落 |
| 新增 `src/paper/folder.ts` | 文件夹扫描（只认 PDF）、路径校验、面包屑 |
| 新增 `src/paper/paddle.ts` | PaddleOCR v2 客户端：提交 / 轮询 / 拉结果 / 解析块 |
| 新增 `src/paper/translate.ts` | 块级翻译：**公式不送模型**、有界并发、单批失败不拖垮整篇 |
| 新增 `src/paper/tasks.ts` | 任务编排、进度落盘、结果存储 |
| 新增 `client/paper-panel.tsx` | 文章页 UI：文件夹、列表、设置、结果阅读态 |
| 新增端点 | `paperFolder` / `paperConfigRead` / `paperConfigWrite` / `paperConfigProbe` / `paperTasks` / `paperResult` / `paperDelete` / `paperTranslate` / `paperPdfFile` |
| 视图 | 两个赛道都加 `paper`，排在 `retain` 之后（原有入口位置不变） |
| 版本 | 0.14.0 → 0.15.0 |

**关键取舍**：

- **公式块永不进入提示词**。这是本功能的正确性基石，不是优化。模型「翻译」LaTeX 的典型
  错误是改写下标、拆开 `\mathrm`、把希腊字母换成拼音；而数学本来就不需要翻译。跳过它，
  公式就不可能乱码。测试里专门断言「送进模型的 user prompt 里不得出现 `argmin`」。
- **配置放插件目录 JSON 而不是插件 Config**。`cordis.yml` 那份要重载插件才生效，而翻译选项
  是边试边调的东西。每次发起翻译都重读一次配置，改完立刻生效。写盘用「临时文件 + 改名」。
- **token 不回传明文**。`paperConfigRead` / `paperConfigWrite` 只回 `paddleTokenSet: boolean`。
  面板不需要看到它，省得出现在日志或截图里。
- **翻译模型跟随 DSH 当前模型**（`agentDefaultModel`），所以插件里没有 api_key 字段——
  这是用户明确要求的。
- **单批失败不拖垮整篇**。一批 12 段因一次 429 全废掉、整篇白跑，是最差的体验。失败的批次
  保留原文并记进 `warnings`，其余照常译完。
- **不碰 RetainPDF 的数据与凭据**。用户选了「Paddle token 由我单独配置」，所以即使盘上有
  `ocr_provider_token` 也不读它。存储也完全分开：RetainPDF 在 `%APPDATA%/retain-pdf-desktop`，
  本功能在 `<插件数据目录>/papers/`。

**踩到的问题**：

1. `paperConfigRead(_input)` 与客户端 descriptor 的 `input()` 参数名不一致——被既有的
   「descriptor 与宿主一对一」保护性断言拦住。改成同名。
2. 测试里 `JSON.stringify(['译文'])` 又被包了一层数组，导致断言拿到带引号的字符串。
3. 批大小是「每批多少段」：两段 + 批大小 4 只会调用一次模型，而我一开始假设是两次。
   补了一个真正跨批（6 段 / 批 2 → 3 批，第 2 批失败）的用例。

**验证**：182 用例全绿（新增 20 条：文件夹边界 6 条、配置 6 条、翻译与 OCR 解析 8 条）；
用 headless Chrome + CDP 挂真面板 bundle 走完整流程：选文件夹 → 列出两篇 PDF → 未配置 token 时
翻译按钮禁用 → 进设置 → 填 token 保存 → 按钮解锁 → 点翻译 → 进入译文阅读 → 公式原样显示 →
原文可展开；另单独验了空目录、无权限、翻译失败三种边界的提示与「界面仍可用」。
真实数据核对：真实目录扫出 PDF、真实 Paddle OCR 结果（25 页 / 276 块 / 14 公式）解析正确。

**未做**：版式重排（不生成 Typst 排版的双栏 PDF，译文是按块的阅读视图）、图表内容提取。

### 0.14.0

**变更**：译文页（以及文件总管的 PDF 预览）不再用 `<embed>` 嵌 PDF，改成面板用 pdf.js 自绘页面，
工具条换成自己的。起因是用户贴了张截图：「去掉边缘黑框，完全按照上一张图片的效果」。

**根因：那圈黑框不属于我们。** `<embed type="application/pdf">` 交给浏览器内置查看器渲染，它会在页面上
套一层自己的 UI（深色边框 + 标题栏 + 页码 + 缩放 + 下载/打印）。那是浏览器扩展的 shadow DOM，
我们的 CSS 够不到。`#toolbar=0&navpanes=0&scrollbar=0&statusbar=0` 这类打开参数只有 Adobe 系查看器认，
**Chromium 内置查看器直接忽略**——两种写法都用 headless Chrome 截图验证过，画面里照样是那圈外壳。
所以要「只有页面」，只能不把 PDF 交给它。

| 变更 | 内容 |
|---|---|
| 新增 | `client/pdf-reader.tsx`：canvas 逐页渲染 + 自有工具条（页码 / −%+ / 适应宽度 / 跳页 / 下载） |
| 新增 | `scripts/build-pdfjs.mjs` → `client/pdfjs-asset.ts`：pdf.js 核心 + gzip 后的 worker（base64 内嵌） |
| 打包 | `build-client.mjs` 支持本地模块图（remote / pdfjs-asset / pdf-reader / panel 按序内联） |
| 替换 | 译文页与文件预览的 `<embed>` 都换成 `PdfReader` |
| 依赖 | 新增 devDependency `pdfjs-dist@3.11.174`（结果按 gzip 内嵌，构建期才需要） |
| 版本 | 0.13.0 → 0.14.0 |

**取舍**：

- **体积换样式**。pdf.js 核心 313KB + worker 1.06MB。worker 用 gzip+base64 内嵌、运行时用
  `DecompressionStream` 解压成 Blob 再 `new Worker`，压到 380KB（不压是 1.42MB）。`lib/client.js`
  从 209KB 涨到约 1.1MB，但它是懒加载的：不开译文页就不解析。用户明确要这个效果，这笔账划算。
- **页面按需渲染**。48 页的对照 PDF 全画一遍约 1.5GB 画布内存，会直接崩。用 `IntersectionObserver`
  只画视口附近（rootMargin 150%），滚远了收回成占位但仍撑住高度，滚动条不乱跳。
- **worker 必须跟文档同生命周期**。这是唯一一个真正的坑：`PDFDocumentLoadingTask.destroy()`
  （切视图、换书都会调）会连带销毁它用的 worker。最初做成进程级单例，结果切一次「译文」就报
  「PDFWorker.fromPort - the worker is being destroyed」，页面全白。改成每份文档建自己的 worker、
  销毁时一起 `terminate()`；解压后的源码仍然共享，多出来的只是 `new Worker` 本身。
- **pdf.js 的 Node 分支要显式挡掉**。它的 build 产物里带 `require("fs")` / `require("canvas")` /
  `require("http")` 等 Node 专用路径，浏览器里永远走不到，但原样留着会让客户端产物出现非基座模块的
  `require`（宿主按基座模块表解析会失败）。生成时统一改写成 `__nodeOnlyRequire(id)`——一个明确抛错
  的守卫，走错了会说清楚是「Node 专用路径」，而不是含糊的 ReferenceError。
- **`pdfjs-dist` 的 `canvas` 可选依赖不编译**。它是 Node 端把 PDF 画成位图用的，我们只在浏览器渲染。
  在 `pnpm-workspace.yaml` 里显式 `allowBuilds: canvas: false`，否则 `pnpm install` 会因未批准的构建脚本失败。

**踩到的两个真 bug**（都是先看到「页面全白」才查出来的，测试本身不会报）：

1. **尺寸振荡**。`PdfPage` 把渲染后的尺寸回传给父级，父级又用它算「适应宽度」倍率：
   scale→尺寸→倍率→scale 循环，canvas 被反复清空，永远画不完。改成回传 **scale=1 的自然尺寸**。
2. **worker 提前销毁**，见上。

两个 bug 都被「渲染失败」的静默 `catch` 掩盖过——第一版里 `catch {}` 把异常吞了，只剩下白屏。
现在失败会显示在页面上（`第 N 页渲染失败：…`），只有「渲染被取消」这种正常路径才忽略。

**验证**：161 用例全绿（新增 2 条：bundle 里不得创建 `<embed>` 元素且必须带内嵌 pdf.js 资源、
生成的资源模块版本与 devDependency 对齐）；另用 headless Chrome + CDP 真跑面板 bundle（挂真 React、
喂真 48 页对照 PDF）逐项核验：`embeds=0`、canvas 确实画出内容（不是白页）、
缩放 −/+ 与「适应宽度」生效、页码随滚动更新到第 20 页、译文/原文/对照来回切与换书都不报错、
懒渲染生效（48 页只建 4 个 canvas）。另把 pdf.js 直接渲染的首页与 Chromium 内置查看器对比过，
中文、公式、字体一致。

### 0.13.0

**变更**：把「译文」页的阅读态从单一 PDF 扩成「译文 / 对照 / 原文」三选一，**默认落在「对照」**——
左栏英文原文、右栏中文译文、逐页等高对齐，就是 RetainPDF 自己的阅读器那个效果。

起因：0.12.1 砍掉段落对照后只剩单栏译文，用户贴了 RetainPDF 的对照界面截图，要求「按图片中的效果，
不是去掉对比这个类型」，同时不接受公式乱码。

**关键决定：不自己拼双栏，去读 RetainPDF 排好的那一份。**

盘上原本就躺着 `jobs/<job_id>/artifacts/<job_id>-side-by-side.pdf`——它自己用 Typst 排的双栏 PDF，
每页原文译文等高对齐，公式、图表、分栏全在里面。这条路同时满足两个约束：

- 公式不乱码——它是 PDF，公式是排版结果而不是 LaTeX 源码，0.12.0 的死因消失；
- 不用引数学排版引擎——客户端产物仍然只 require `react` 与 `zod`，没有新增依赖。

**第二层决定：触发用 API，读取用磁盘。**

盘上没有对照时（新翻的书、或没在 RetainPDF 里点过「对照」），面板请后端现排。但
`/api/v1/jobs/<id>/files/output/side-by-side.pdf` 这条路由发的是
`side-by-side.watermarked-v1.pdf`——右下角带它自己水印的版本。而构建过程会先把干净的原件
落进 `artifacts/` 做缓存。所以流程是「打一次 API 触发构建 → 丢掉响应 → 回头读 artifacts 里的原件」，
一次构建拿到无水的那份。实测新排一本 48 页的论文约 4.2 秒、20MB。

| 变更 | 内容 |
|---|---|
| 阅读态 | 三档切换「译文 / 对照 / 原文」；有原文或对照缓存才显示切换条 |
| 新增端点 | `retainPdfSideBySide`（宿主 `ensureRetainPdfSideBySide`）：缓存优先，否则触发后端再读原件 |
| 路径白名单 | 加 `artifacts/*-side-by-side.pdf`；`jobId` 过 `^[0-9A-Za-z_-]{1,64}$` 才拼进 URL |
| 列表结构 | `RetainPdfPage` 加 `sideBySidePath`（0 字节的构建半成品算 null） |
| 读取时机 | 译文改成「切到译文才读」，默认落对照时不再预读十几兆 |
| 版本 | 0.12.1 → 0.13.0 |

**取舍**：

- **后端没在跑就只给单栏**，不当错误。排双栏要它进程里编译 Typst，我们没法代劳；
  面板提示一句、切回译文即可。这条让「不依赖后端」的旧性质变成「读已缓存的对照不依赖后端，
  排新的依赖」——是必要的让步，因为用户要的正是这个产物。
- **只放行 `*-side-by-side.pdf` 这一种 artifacts 文件**，不是放行整个 artifacts 目录。
  那目录里还有 `pipeline_summary.json`、`translation_review.json` 这类内部数据，
  按「路径白名单」的一贯做法只开必须的那一扇门。
- **默认落对照而不是译文**。点开一本书的意图基本都是对照着看；无原文也无对照的书
  单独退回译文（探针抓到过：那种书停在「对照」上只剩一条报错，切换条根本不可见，用户连切回去都做不到）。

**验证**：159 用例全绿（新增 5 条：对照文件被带出且 0 字节不算、白名单放行对照但拒绝同目录其它文件、
缓存命中不打后端、后端没跑返回 null 不抛错、`jobId` 非法被拒）；渲染级探针 17 条断言全通过
（列表→点开→默认对照→embed 指向对照 blob→切译文才读译文→无对照的书不显示切换条且退回译文）；
本机 36 本真书里 3 本已有对照缓存，另挑一本无缓存的现场排了一份，用 `pdftoppm` 渲染首页确认
左英右中、无水印、页数 48 与原书一致；`check:built` 一致。

### 0.12.1

**变更**：把「译文」页的阅读态改成**直接用 PDF 读**，只保留书名改进。

起因：0.12.0 做了一版段落级中英对照（读 `translated/page-NNN-*.json` 里现成的双语块），
文字段落没问题，但**公式块在那些 JSON 里是 LaTeX 源码**（`$$ v_{ij}(t+1)=\omega v_{ij}(t)+... $$`）。
没有数学排版引擎时铺出来满屏反斜杠与大括号，用户直接反馈「公式会变成乱码，直接展示pdf就行」。

| 变更 | 内容 |
|---|---|
| 阅读态 | 只嵌 PDF：`<embed>` 看排版成品，附「译文 / 原文」切换、新窗口、下载 |
| 移除 | 段落级对照视图（`RetainBlockView`、字号三档、两列/单列自适应、`retainTwoColumn`）、
宿主 `readRetainPdfParagraphs()` 与 `retainPdfParagraphs` 端点及其测试 |
| 保留 | 书名改进：文件名只有编号时读第 1 页 JSON 的标题块，中文标题 + 英文原题副行；列表里的页数 |
| 版本 | 0.12.0 → 0.12.1 |

**关键取舍**：

- **不自己渲染文字，而不是「把公式块藏掉」**。藏掉能让对照视图不再乱码，但那样对照里公式位置全是空洞，
  读一篇满是公式的论文等于看筛子；而且图表、分栏、数学符号在纯文本里本来就不成立。PDF 是唯一完整的一层。
- **要真做对照就得引数学排版引擎**（KaTeX/MathJax），并把 LaTeX 子集剥出来单独渲染。那是另一个量级的改动，
  且要新增客户端依赖（本包产物现在只 require `react` 与 `zod`）。用户没要，不做。
- **删干净而不是留着不用**。段落读取器、它的端点、descriptor、两个测试文件一起删掉；留一份没人调的导出，
  下一个人会当成还在用的功能去维护。
- **`useWidth` 的 `attach` 参数一并撤回**。它是为「ref 在两个根元素间移动」加的，
  那个场景随对照视图一起消失了；参数留着就是死代码。注释里留了提醒：真要再这么用，光靠 `[]` 不够。

**验证**：154 用例全绿（移除 18 条对照相关、保留书名与页数 8 条）；渲染级探针 13 条断言全通过
（列表双行书名、根容器 flex 列、不再出现对照/字号控件、阅读态只有 embed 无文字段落、embed 的 flex:1 + minHeight:0、
译文/原文胶囊与默认选中项、切原文高亮与换字节、无原文时不显示切换、未安装时列搜索位置）；
本机 36 本真书核对书名（如「信念空间引导的自适应粒子群优化方法」+ 英文原题）；`check:built` 一致。

### 0.10.0

**新增能力**：参考 [Agentero](https://github.com/poco-ai/Agentero) 的 dsh 插件（`poco-ai/agentero-dsh-plugin`）优化面板的几处基础做法。挑的是它验证过的、我们确实欠缺的部分，没有照搬它的 UI 体系。

| 变更 | 内容 |
|---|---|
| 实例级状态 | 新 `createRuntime()`：一个面板实例（= 一个会话）一份 store，管 `notice` / `form` / `check` / `revision`，经 inject face 的 `hooks` 变成 `useNotice` 等 hook。替掉 `window` 上的 `mathmodel:changed/notice/form/check/error` 五个事件 |
| 提示条 | 面板内的条（失败红、成功绿），3 秒自动消失 + 点击立即关闭。原来是常驻的绿条，不消失也不能关 |
| keepMounted | tab 类型声明 `keepMounted: true`：切 tab、换会话、收起右栏都保留正文（懒挂载，没访问过的不提前渲染） |
| 注册回收 | `keep()` 从「攒 disposer 列表」改成 `ctx.effect()`：注册随插件 fiber 回收，注册失败整组回滚 |
| 刷新命令 | `tab.actions.bindCommands({ refresh })` 接上右栏自带的刷新（快捷键与菜单共用）；动作用 ref 存，绑定只做一次 |
| 依赖选择 | 不引入 Tailwind / Radix / lucide / `tailwind-merge`（Agentero 每个 UI 包都带，并要跑 Tailwind CLI + 按前缀作用域重写 CSS 选择器）。本包产物仍然只 require `react` 与 `zod` |
| 版本 | 0.9.0 → 0.10.0 |

**关键取舍**：

- **不直接用基座的 `createSnapshotStore`**。它确实存在且能做同一件事，但只能从页面模块表 require，模块一加载就要解析到它——测试与任何非浏览器环境会 `ERR_MODULE_NOT_FOUND`（改造过程中真撞上过：`pnpm test` 直接崩在 import 行）。这里需要的只是「不可变快照 + 订阅」，二十行自带，不为一个纯数据结构和基座绑死。
- **不用基座的 `Toast`**。它 portal 到 `document.body` 居中贴底；面板在右栏窄列里时提示会跑出面板边界。Agentero 用它是因为它整屏就是一个工作台，我们的场景不同。
- **keepMounted 的代价是内存**。正文常驻意味着切走的会话仍持有组件树；宿主对「未访问过的正文」不提前挂载，所以只有真正打开过的才会常驻。面板本身无重型对象（不上传大文件、不缓存 PDF），可接受。
- **store 自己做而非用 immer 风格库**。`update(recipe)` 给一份浅拷贝的 draft，改完整体替换；面板的状态都是扁平的几个字段，够用。

**验证**：145 用例全绿（新增：`keepMounted` 声明、inject face 的四个 hook 名、两会话 store 隔离、订阅通知与退订、`dismissNotice` 清空、三条 effect 注册及其倒序 dispose）；另跑渲染级探针 15 条断言（真跑组件树：提示自动消失与手动关闭、会话隔离、api/store 引用稳定、刷新只绑一次、缺 useTabInfo 不抛错、产物无残留 window 事件），全通过；`check:built` 一致。

### 0.9.0

**新增能力**：面板按赛道分成**数模竞赛**与**科研论文**两部分（用户要求「分为数模竞赛和科研论文两部分」，并选定「同一个 tab 内做赛道切换」+「有项目时跟随项目、只读」+「记住上次选择」）。

| 变更 | 内容 |
|---|---|
| 赛道模型 | `Track = 'contest' | 'research'`，标签「数模竞赛」「科研论文」。`trackOfKind(kind)` 正映射（只有 `contest` 是竞赛，其余含缺省都是科研，与宿主 `defaultTemplate` 同口径），`kindOfTrack(track)` 反映射（科研 → 项目 kind 字面量 `paper`） |
| 视图切分 | `VIEWS_BY_TRACK`：竞赛 4 页（文件/流水线/图表库/总览），科研 6 页（多「研究」「实验」）。隐藏页签不再触发取数——竞赛赛道停在文件页不会去读 `.mma/ideas.json` |
| 赛道锁定 | 有 `.mma/project.json` 时赛道由 `project.kind` 决定且胶囊置灰：kind 写在项目文件里，面板开关改不了它，可点只会让人以为改成功了 |
| 赛道记忆 | 没有项目时可切换，选择写进 `localStorage` 的 `mathmodel.track`，下次打开沿用；从没选过则默认竞赛，初始化表单仍让探测的 `kindSuggested` 说话。`startInit` 读同一个键来预选 `kind` |
| 顶部重排 | 第一行：图标 + 「数模论文」+ 右侧赛道胶囊；第二行：当前赛道的等分视图条。阶段条按赛道分化——竞赛给四阶段，科研给「已完成 n/6 步」；面板窄于 420px 时阶段条整行不渲染（总览里有同一份信息） |
| 总览分化 | 竞赛保留「阶段」卡（四阶段 + 产物计数）；科研换成「研究进度」卡，读流水线六步的状态与「哪一步等你拍板」，产物计数行两边都有但科研不显示建模报告项 |
| 切赛道回退 | 当前视图不在新集合里（研究/实验只属科研）时退回文件页；已打开的文件与搜索词在 `FileExplorer` 自己的状态里，不丢 |
| 版本 | 0.8.0 → 0.9.0 |

**关键取舍**：

- **一个 tab、两套页签，而不是两个 tab**。右栏 tab 类型注册是静态声明，多注册一个「科研论文」tab 会让引导页出现两个胶囊、侧栏出现两个按钮，而两者其实共用全部数据面与 Remote 端点；赛道是**同一个面板的展示维度**，不是两个插件。
- **锁定优先于记忆**。项目存在时 `project.kind` 压过 `localStorage`：否则用户在竞赛项目上点了「科研论文」，界面换了页签而项目文件没变，下一步所有读取都会落空。
- **科研不套竞赛四阶段**。`deriveStages` 算的建模报告/脚本/图/论文四项对科研项目没有对应产物，硬套会给科研项目显示四个红点；科研的进度真相在 `workflow.steps`。
- **不新增 Remote 端点**。赛道是纯客户端维度，宿主一行没改——这也意味着赛道选择不跨设备同步（存 `localStorage`）。

**验证**：145 用例全绿（新增一条赛道切分用例：视图集合、双向映射、公共页顺序）；另跑渲染级探针 23 条断言（真跑组件树，覆盖页签分化、总览卡片分化、锁定与记忆行为、隐藏页签不取数），全通过；`check:built` 一致。

### 0.8.0

**新增能力**：面板从「左侧栏入口 + 占满主列」改成**右侧栏 tab**（用户要求「改成右侧栏入口」）。

| 变更 | 内容 |
|---|---|
| 入口 | 去掉 `main`(keyed) 与 `sidebar.panellist`；改为右侧栏两段注册：`ctx.sidebarRightTabs.register({ id:'mathmodel', kind:'mathmodel', priority:'extension', title, guide })` + `slots.register({ name:'sidebar.right.pane.tab', key:'mathmodel', inject })`；数据面一行不改 |
| 打开入口 | 三个：右栏引导页胶囊（`guide[0].order = 30`）、侧栏底部按钮（`sidebar.footer.action`，`order = 30`，点击走 `ctx.sidebarRight.openTab('mathmodel')`）、外部调用 `openTab` |
| 会话绑定 | 正文是会话作用域：`inject(sessionId)` 拿到宿主派发的会话，`createApi(sessionId)` 每个会话一份，`sessionIdOf()` 优先用它——不再靠 `retainedBy.mainView` 猜主列会话（右侧栏里主列常被别的面板占着） |
| 依赖声明 | 客户端 `inject` 增加 `sidebarRightTabs` / `sidebarRight`；`dsh.client.inject` 增加 `@deepseek-ai/dsh-client-ui-sidebar-right`（模块图保证官方右栏 factory 先到，与 `sidebar-browser` 同款边） |
| 布局自适应 | `useWidth()` 用 `ResizeObserver` 量容器：≥520px 文件树与预览并排，窄了切成「列表 / 预览」二选一并在预览顶部给 `‹ 文件列表`；头部由单行改两行（标题+阶段条 / 等分视图切换条） |
| 弹层 | 表单与图表大图从 `position: fixed` 改 `absolute`（根节点建定位上下文）：右栏窄、且停靠面板祖先带 `transform`，`fixed` 会相对面板或被 `overflow: clip` 裁掉 |
| 版本 | 0.7.0 → 0.8.0 |

**关键取舍**：

- **不再有左侧栏入口**。主列面板与右栏 tab 二选一会出现两份状态（同一会话开两个面板，事件总线互相串），所以直接删掉 `main` / `sidebar.panellist`，测试里也断言它们不再出现。
- **右栏是硬依赖**。`inject` 声明 `sidebarRightTabs`，宿主没有右栏时客户端半侧不激活（工具侧不受影响）；面板无处安放就不该假装能用。
- **事件总线仍是 window 级**。`mathmodel:changed/notice/form` 由所有已挂载面板实例共同监听：同一会话开两个分栏时弹窗会在两处出现（提交只会结算一次）。已知限制，未改成 per-instance 通道。

**验证**：134 用例全绿；`check:built` 一致；桌面端未点验（见第 11 节）。

### 0.7.0

**新增能力**：参照 `SakanaAI/AI-Scientist` 把科研主线做成面板可直接操作的四段闭环，并解决「装完不能直接用」与「初始化靠问 AI」两个结构性摩擦（详见第 10 节对照表）。

| 变更 | 内容 |
|---|---|
| 装完即用 | `dist/` 与 `lib/client.js` 提交入库，`.gitignore` 不再忽略；删掉 `prepare`/`prepublish` 脚本 → GitHub 安装不跑构建、不需要 `allowBuilds`。`scripts/build-all.mjs` 统一构建入口，`scripts/check-built.mjs`（`pnpm run check:built`）重构建比对 git，防产物过期 |
| 零摩擦初始化 | 新 `src/probe.ts`：扫工作区推引擎 / 语言 / 标题 / 竞赛线索 / 产物目录。`mma_init` 四参数改可选并走同一推导；新增 `probe` 端点，面板初始化从「四个 `window.prompt`」变成「探测 → 预填 → 一次确认」 |
| 面板录入换表单 | `askForm()` + `FormDialog`（走 `mathmodel:form` 事件总线）替换全部 `window.prompt` 链：初始化、登记数值、术语、文献、翻译工作区、审稿参数、重绘要求、修改意见一律用带校验与下拉的单条表单 |
| 想法生成 | `src/ideation/`（state + prompts）+ `src/remote/ideation.ts`：多轮反思、`I am done` 收敛、档案回喂去重、撞名加后缀；写 `.mma/ideas.json` 与 `reports/IDEA_REPORT.md`；面板新增「研究」页 |
| 新颖性验证 | `src/literature/search.ts`（Semantic Scholar / OpenAlex，倒排摘要还原、bib 键推导、退避重试）+ `src/remote/novelty.ts`（多轮检索判定、命中文献自动入库）；写 `reports/NOVELTY_REPORT.md` |
| 实验闭环 | `src/experiment/state.ts` + `src/remote/experiment.ts`：规划 → 模型改脚本（校验 `out_dir`、覆写前备份）→ 审计钩子沙箱执行 → 读 `final_info.json` 自动登记指标 → 失败回喂 stderr → 连续失败闸与 `force` → `ALL_COMPLETED` / 跑满自动收尾；写 `.mma/experiment.json` 与 `reports/EXPERIMENT_REPORT.md`；面板新增「实验」页含逐轮日志 |
| ensemble 审稿 | `src/review/prompts.ts`（NeurIPS 16 字段审稿表、严/宽人设、Area Chair 元审、反思）+ `src/review/ensemble.ts`（维度夹取、均值、弱点转 issues、分歧）；`ReviewRound` 新增 `dimensions`/`decision`/`opinions`/`strengths`/`weaknesses`/`questions`/`limitations`/`ethicalConcerns`/`reflections`（全可选，旧文件照读）；`reviewEnsemble=1` 退回 0.6 单审形状；面板显示逐轮维度、分歧幅度与 Accept/Reject |
| 审稿转任务 | `reviewFixTasks` 把审稿意见写成 `.mma/review-tasks-*.md` 的勾选清单，不改论文正文 |
| 生成层增强 | `generateConversation` 支持多轮消息（反思与新颖性要用）；`extractJsonObject`/`extractJsonArray`/`extractThought` 从「思考 + 围栏 JSON」混排里取结构；`saysDone` 收敛哨兵；纯转换函数移到新 `src/parse.ts` |
| `runner.py` 修正 | 执行前 `sys.argv = sys.argv[1:]`，被跑脚本才能把 `--out_dir` 当自己的参数（原写法会让脚本把 `runner.py` 当成多余位置参数） |
| 新检查项 | `IDEA_THIN`、`NOVELTY_UNCHECKED`、`IDEA_NOT_NOVEL`、`EXPERIMENT_FAILED`、`EXPERIMENT_UNRECORDED`、`REVIEW_ETHICS`；按 `project.kind === 'paper'` 产出，不看工作流是否启动 |
| 配置 | 新增 11 个字段（`ideaCount`/`ideaReflections`/`literatureEngine`/`noveltyRounds`/`searchLimit`/`experimentMaxRuns`/`experimentMaxIters`/`experimentTimeoutMs`/`reviewEnsemble`/`reviewReflections`/`s2ApiKey`），全部带默认值 → 零配置可用；`ToolOptions` 的新字段可选，`researchOptions()` 兜默认，既有测试与调用点零改动 |
| `settings` 端点 | 面板回读生效配置，不再硬编码审稿达标线（原 `CLIENT_PASS_SCORE = 80`） |
| 端点 | 20 → 36 个；`test/remote.test.ts` 的 descriptor↔宿主 1:1 断言继续把关 |
| 规范 | 新增 `guides/ideation.md`、`guides/novelty.md`（原创）；`guides/experiment.md` 补 `final_info.json` 输出契约并改口「插件代跑」；`GUIDE_TOPICS` 15 项 |

**关键取舍**：

- **产物入库换掉一道安全边界**。换来的是「装完即用」——不要求用户授权在自己机器上执行安装期代码。代价是提交里的 JS 成为信任对象，所以配 `check:built` 挡住「改了源码没重建」。
- **面板不再有任何必经的对话步骤**。凡是能被确定性执行的（建骨架、登记、检索、跑脚本、写报告）都落 Remote；模型只在「生成内容」这一件事上出现，且仍不开会话、不读历史。
- **写操作一律先备份后替换**。实验脚本覆写前进 `.mma/backups/experiment-*`；模型返回缺 `out_dir` 的脚本直接拒绝——丢掉输出契约比丢掉一次生成更贵。
- **自动化止步于「改论文」**。审稿给清单不自动改正文，`perform_writeup` 整段不做：这两处最容易把论文改崩，且需要人来判断取舍。
- **端点增长要成对改**。`src/remote/index.ts` 的 `@Remote` 与 `client/remote.ts` 的 `endpoint()` 必须同名同参，测试直接比对签名源码，漏改即红。

**验证**：133 用例与三套 tsconfig 全绿；`check:built` 通过。**桌面端未实测**（见第 11、12 节）。

### 0.6.1

**修一个静默故障**：0.6.0 的桌面面板入口从未出现过，因为浏览器半侧产物根本没法解析。

| 变更 | 内容 |
|---|---|
| 打包 footer | `scripts/build-client.mjs` 写 `'}});\n'`：`load({id, factory:require=>{` 开了 `(` + 对象 `{` + 函数体 `{` 三层，收尾要两个 `}`。0.6.0 改双段 wrapper 时写成 `'});\n'`，产物末尾少一个 `}`，宿主 `<script>` 解析失败 → factory 不登记 → `apply` 不执行 → 侧栏无入口且无可见报错 |
| 构建自检 | 写出产物后立刻 `node --check lib/client.js`，语法不过直接失败退出，不再产出可安装的空壳 |
| 测试契约 | `test/client.test.ts` 原先把错误的 `'});'` 写进断言，所以 91 用例全绿也照样装不出面板；改为正确尾部并加 `new Script(bundle)` 真实解析断言 |
| 宿主契约核对 | 顺带确认：`dsh.client.inject` 语义是「客户端包行依赖边」而非模块标识符，填 `react`/`zod` 目前被宿主静默忽略（无害但语义错，非基线依赖应写 `dsh.client.external`）；slot 与注入服务名均无问题 |

### 0.6.0

**新增能力**：面板从「只读状态 + AI 提示词入口」改成主要操作界面。用户明确要求各种操作直接在面板完成，AI 只作为辅助；为此新增浏览器到宿主的 owner-only Remote 通道。

| 变更 | 内容 |
|---|---|
| 宿主 Remote | `MathModelRemote extends TypertRemoteService`，namespace `mathmodel`；工具端点复用九个工具的 `execute`，不复制业务逻辑 |
| 客户端直连 | `client/remote.ts` 定义 zod descriptor 并在 `apply` 中 `$mount`；`panel.tsx` 直接调用，不再为必经操作预填 prompt |
| 文件直改 | 文本编辑、新建、重命名、删除；工作区路径与符号链接校验、2MB 上限、原子替换、`.mma/trash/` 删除备份、拒绝覆盖 |
| 面板表单 | 初始化、数值登记、术语、文献、翻译工作区、检查结果、审批与审稿都有面板入口 |
| 宿主生成 | `generateText` 使用 `agentDefaultModel.currentSelection()` + `ctx.llm.stream()`，不读取会话消息 |
| 翻译续写 | 自动找下一未译节，带术语提示生成译文，按章节替换/创建目标文件并写回 |
| 审稿生成 | 读取 rubric 与论文源文件，当前模型输出 JSON，校验 reviewer≠executor 后写入 `.mma/review.json` |
| 图表重绘 | 当前模型生成 Python；`ctx.shell` 在项目目录执行，Python audit hook 拒绝工作区外写入；120s 超时；成功替换，失败回滚；备份在 `.mma/backups/` |
| AI 辅助 | 仅保留「让 AI 解释」，提示词明确不建议修改文件；翻译/审稿/重绘不再开会话 |
| 客户端构建 | `scripts/build-client.mjs` 支持 `panel.tsx` + `remote.ts` 两个本地模块，仍输出单文件 lazy-CJS factory；新增基座依赖 `zod` |
| 依赖 | 新增 peer/dev `@deepseek-ai/dsh-typert-protocol`；客户端 dev `zod` 并声明 `dsh.client.inject` |

**关键取舍**：

- **面板是主体，AI 是辅助**。确定性操作直连宿主，避免把状态、错误与中间产物塞进聊天上下文。
- **Remote 复用工具执行器**。面板与模型看到同一套参数校验、核心函数与返回值，只改调用入口，不改业务契约。
- **生成任务无会话**。只发送任务所需材料，不读取历史；审稿仍保留跨模型身份约束。
- **直改必须可恢复**。原子写、trash、备份与回滚是面板获得写权限后的配套安全边界。

**验证**：91 个用例与三套 tsconfig 全绿；桌面真实加载待安装重启验收。

### 0.5.0

**新增能力**：参考 Modex-MH-Agent 把插件从「七工具 + 文件面板」升级为流水线形态（详见第 5.5、10 节）。用户授权推翻「不存状态 / 不做多模型路由 / 面板两视图」三条旧限制。

| 变更 | 内容 |
|---|---|
| 新工具 `mma_workflow` | 两套模板（contest 四步 / research 六步）；start 启动、status 时间线、approve 记录拍板；审批门在关键处停住等用户表态 |
| 新工具 `mma_review` | 对抗审稿循环：record 登记轮次（强制 reviewer≠executor、轮数上限、评分 0–100）、status 返回趋势与 `REVIEW_SCORE_DROP`/`REVIEW_STALE` |
| 新数据文件 | `.mma/workflow.json`（模板 + 审批事件）、`.mma/review.json`（审稿轮次）——事件落盘，完成度仍由产物推导 |
| `mma_check` 科研映射 | 启动 research 工作流后，四阶段按科研步骤映射（modeling=survey+idea+novelty，coding=experiment，verify=review）；未启动则照旧 |
| 新检查 | `REVIEW_SCORE_DROP`（评分回落）、`REVIEW_STALE`（审后改动）；`INTERNAL_LEAK` 工具名扩到九个、内部文件名补 workflow.json/review.json 与四份科研报告 |
| 新规范 | `guides/review.md`（跨模型审稿 rubric 与轮次纪律）、`guides/experiment.md`（实验闭环与基线/消融契约）；`workflow.md` 重写为双流水线 |
| 配置新增 | `maxReviewRounds`（默认 4）、`reviewPassScore`（默认 80） |
| 错误码 | 新增 `MMA_NO_WORKFLOW`（status/approve 而工作流未启动） |
| 面板新增 | 「流水线」视图（步骤时间线 + 拍板条 + 审稿趋势）、「图表库」视图（缩略图网格 + 放大 + 换画法）；仍只读 + 预填 prompt |

**关键取舍**：

- **审批是事件，必须落盘**。产物推导回答「做没做完」，回答不了「用户同没同意」；approve/revise 追加进 decisions 数组，与步骤绑定，产物回退再补齐后原 approve 仍有效。
- **跨模型靠宿主，插件只核验身份**。插件不调模型 API（不做路由），reviewer≠executor 在 record 时强制（忽略大小写），把 Modex 对抗审稿的机制基础落成确定性契约。
- **科研模板复用四阶段外壳**。`mma_check` 的 stage 枚举与输出契约不变，只是 research 下把六步映射进四阶段，旧项目与现有测试零破坏。
- **面板动作仍是预填 prompt**。拍板条/换画法/发起审稿都不直接改文件，决定权与执行权留在用户与会话里的 agent。

**验证**：见第 11 节（待跑）。

### 0.4.0

**新增能力**：面板从「状态卡片」扩成 agent 工作台式的**项目文件总管**（布局参考用户提供的 agent IDE 截图）。

| 变更 | 内容 |
|---|---|
| 左侧文件树 | 递归扫描项目目录（`paper`/`figures`/`reports`/`results`/`code`/`library`/`translated` + 根目录散件，深度 ≤4、条目 ≤800），按顶层目录分组（论文初稿 / 论文图表 / 分析与管理 / 结果与登记 / 求解代码 / 文献库 / 译文），组可折叠、带计数 |
| 搜索 | 顶部「搜文件」防抖 300ms 走宿主 `workspaceFiles.search`（按名字与路径，含隐藏文件），覆盖扫描根之外的文件；结果按组呈现 |
| 多标签预览 | 点文件开标签页（上限 8 个）：文本按宿主 maxLines 分页 + 「加载更多」；图片 Blob URL + 25%–400% 缩放；PDF `<embed>` 内嵌（宿主 Chromium 加载失败时可用下载兜底）；其余类型给出「下载 / 让 AI 处理」引导 |
| 直接操作 | 每个标签工具条：「让 AI 处理」（按文件类型预填 prompt——图片核对数据来源与规范、PDF 判断作用、文本直接动手修改后 mma_check）、「下载」（readBytes → Blob → anchor download） |
| 总览保留 | 头部「文件 / 总览」切换：原状态卡片视图完整保留；头部加四阶段 mini 推进条 |
| 面板仍只读 | 一切修改仍经会话里的 agent；面板只读文件 + 发起会话 |

**实现要点**：`read` 的 `limit` 缺省 = 宿主 maxLines，显式传更大的 limit 会 `bad-request`——分页步长按实际返回行数推进，不预设页大小；二进制按 512KB 窗口推进有界读取（图片 8MB / PDF 30MB 截断上限）；blob URL 在组件卸载时 revoke。

**验证**：typecheck 0 错误（host + client）；60 用例全绿；bundle 仍只 require `react`（基座表内）。桌面真实加载待用户重启验证。

### 0.3.0

**新增能力**：桌面应用「数模论文」主面板。对 dsh 桌面宿主（0.2.2-rc.5 app.asar）与随包文档（`dsh/docs/subsystems/slots.md`、`client-modules` README、`cookbook/adding-a-settings-card.md`）的实际探测确认：桌面 UI 是 slot 组合系统，`main` 是 root 作用域的 keyed slot（key = 侧边栏入口 id），`sidebar.panellist` 是全局面板图标 list；第三方 bundle 只要声明 `dsh.client`（`platform: "web"`）并随包分发预构建的 `./client` 导出，`client-modules` 就会把它扫进浏览器 roster——无需 patch 行、无签名/白名单门槛。

| 变更 | 内容 |
|---|---|
| `dsh.client` 声明 | 单包方案：bundle 本体直接携带浏览器半侧（官方独立伴生包的做法针对内置命名空间，我们的场景一个包即可；client 半必须挂在裸包名的 Loader 行上，本包 patch 的单行 insert 恰好满足） |
| `client/panel.tsx` | 面板源码：项目卡、四阶段推进条（客户端简化推导：报告/脚本/登记/图/论文存在性，与宿主同口径）、登记数值表、翻译工作区与术语/文献概览、三个一键动作（`uiWorkspace.startSession` 预填 prompt） |
| 数据来源 | `remote.workspaceFiles`（宿主 workspace-files Remote）按当前会话读 `.mma/*`、`registry.json`、`papers.json`——只读；「当前会话」用 sessions store 的 `retainedBy.mainView` 引用计数，找不到时回退任一未归档会话 |
| 构建管线 | `tsconfig.client.json`（classic JSX、commonjs、`noEmitOnError: false`）+ `scripts/build-client.mjs`（把 tsc 产物包成 `window.__ModuleLoader__.load({id, factory})` lazy-CJS factory——官方 `clientBundle` tsdown 预设不随包发布，仓库外手工复刻同一格式）；外部依赖只有 `react`（页面基座模块表键之一），无需 `dsh.client.external` |
| package.json | `exports` 三条（`.`/`./client`/`./cordis.patch.yml`）、`files` 增加 `lib/client.js`（tarball 安装不跑 prepare 的 client 编译，产物必须随包）、`dsh.client` 字段、devDeps 加 `react` + `@types/react`（仅开发期类型检查） |
| prepare | `--allow-missing-types`：冷装环境没有 react 类型时跳过类型检查（`--noCheck`），emit 仍有效 |
| 测试 | 58 → 60：client bundle 格式契约（factory 头尾、自包含 require 白名单）与 package.json 声明 |

**关键取舍**：

- **不做独立 client 包**。官方把 UI 拆成伴生包是为了让页面随宿主行启停；我们的面板与工具同生共死，单包让安装/版本管理只剩一处。
- **面板只读**。阶段推导是客户端简化版（不重跑 mma_check 的正文检查），verify 一律显示「以 mma_check 为准」；完整检查属于 agent，面板提供的是一键发起到会话执行。
- **不引入基座之外的依赖**。不用 `dsh-client-ui-primitives`（避免样式系统耦合），面板用内联样式 + 语义色；`@deepseek-ai/dsh-client-ui-*` 不进 require，也不进 `dsh.client.inject` 的实际解析路径（该字段按 manifest 类型定义仅为信息性声明）。
- **5 秒轮询跟随当前会话**。`retainedBy.mainView` 是引用计数，切到本面板后 conversation 可能释放；轮询 + 找不到主会话时回退未归档会话，保证面板总有数据源。

**验证**：G2 类型检查 0 错误（host + client 两个 tsconfig）；60 用例全绿；`pnpm pack --dry-run` 清单含 `lib/client.js`；`--allow-missing-types` 冷装路径实测通过（react 类型在位与缺席两种形态）。面板在真实桌面应用中的加载待用户装进 desktop profile 重启验证（desktop profile 由应用管理，CLI 无法引导）。

### 0.2.0

**新增能力**：参考 ZF3373/retain-pdf 的论文翻译与论文整理功能，新增翻译工作台与文献库（详见第 10 节）。

| 变更 | 内容 |
|---|---|
| 新工具 `mma_translate` | 翻译工作区（`.mma/translate.json`）：指定源文/译文（文件或目录）/译文语言/引擎；不带参数返回进度与下一个未译章节的段落级计划（附本节命中的术语）。译文未落盘不是错误；目录模式按相对路径逐文件配对 |
| 新工具 `mma_glossary` | 术语表（`.mma/glossary.json`），按 `term` upsert；`mma_translate` 的计划会把本节命中的术语带出来 |
| 新工具 `mma_library` | 文献库（`library/papers.json`），按 `key` upsert；`dirs.library` 为新增目录（旧配置缺省补 `library`） |
| `mma_check` 新 scope | `translate`（九项 `TRANSLATE_*` 检查，不返回 stage）、`library`（三项 `LIT_*` 检查）；`all` 并入文献库检查 |
| 适配器七问 → 九问 | 新增 `mathSpans`（公式分段：Typst `$…$`、LaTeX `$$…$$`/`\[…\]`/公式环境/`$…$`/`\(…\)`，先掩转义 `\$`、先认行间再认行内）与 `codeBlocks`（围栏/verbatim 类环境的定界内容）；LaTeX verbatim 掩码补上 `[opts]` |
| 错误码 | 新增 `MMA_NO_WORKSPACE`（scope=translate 而工作区未建立）；翻译源文件不存在报 `MMA_INVALID_PROJECT` 而非 IO 错误 |
| 规范 | `guides/translation.md`、`guides/literature.md` 两个新主题（原创） |
| `INTERNAL_LEAK` | 工具名模式扩到七个工具；内部文件名补 `papers.json`、`glossary.json` |

**翻译检查的关键取舍**（写实现时定下的口径）：

- 数字比对在「掩代码块、掩公式、去注释」后的散文上做——公式里的数归 `TRANSLATE_MATH_CHANGED` 管；豁免 0–10 裸整数（「第 3 步」译「第三步」是合法行文，追着报全是噪声）。
- Markdown 行内公式的金额守卫：纯数字内容、数字开头跟英文词且不含反斜杠的候选不算公式——宁可漏认（少查一段）不可误认（错报散文）。
- 章节对齐与论文检查同口径：Typst/LaTeX 无标题的引入骨架不算章节（否则只有 `#include` 的主文件会被当成一节要求翻译）。
- 译文未落盘、译文缺少对应文件都只报 `TRANSLATE_SEGMENT_MISSING`，其余检查跳过该配对。

**验证**：G2 类型检查 0 错误；58 个用例全绿（43 → 58），覆盖翻译工作区两种形态、九项翻译检查的正反例、文献三项检查、术语命中注入、错误路径。G4/G6 待跑。

### 0.1.2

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

