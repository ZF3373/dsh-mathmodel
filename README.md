# dsh-mathmodel

面向数学建模竞赛与科研论文写作的 DeepSeek Harness（dsh）组合包：九个工具加一个桌面面板，管流程、管数值、管校验，也管翻译、文献、工作流与对抗审稿。

> 面板是操作主体：项目初始化、文件编辑、数值/术语/文献登记、检查、工作流审批、翻译续写、审稿与图表重绘都直接在面板完成。
> AI 只负责生成内容与解释建议，不再承载必经操作流程；生成任务由宿主当前模型独立执行，不读取或写入聊天上下文。
>
> 本包是 dsh 组合包（bundle），被 profile 列出时才激活。GitHub 仓库话题请带 `dsh-plugin`，这是官方唯一的发现机制。

## 桌面面板

本包声明了 `dsh.client`（浏览器半侧）：装进 profile 后，桌面应用的左侧栏会出现「数模论文」面板入口。面板是项目总管，也是主要操作界面——

- **文件**（默认视图）：分组文件树、全工作区搜索、多标签预览；文本可直接编辑，支持新建、重命名、删除。删除进入 `.mma/trash/`，写入采用原子替换
- **总览**：项目卡、四阶段推进条、登记数值表、翻译工作区、文献库状态；初始化、登记数值、添加术语、登记文献、建立翻译工作区都有面板入口
- **流水线**：步骤时间线（完成 / 进行中 / 等待拍板 / 未开始）；「确认继续」「提交修改意见」直接写入审批记录，科研模板可直接发起下一轮对抗审稿
- **图表库**：`figures/` 缩略图画廊、25%–400% 缩放；「换画法」由宿主当前模型生成 Python 代码并执行，成功后才替换图片，原图与原代码保留备份
- **翻译**：面板直接调用宿主当前模型续写下一节，保留公式、代码、数字、引用与术语；完成后直接写回译文
- **检查**：`mma_check` 的结果在面板内展开，显示错误/警告、文件位置与修复建议
- **AI 辅助**：仅保留「让 AI 解释」等可选建议入口，不承担初始化、登记、审批、翻译或重绘的必经步骤

面板通过 owner-only 的 `mathmodel` Remote 命名空间直连宿主；文件预览仍走宿主 `workspace-files`，文件修改走插件 Remote。浏览器半侧是预构建的 `lib/client.js`（lazy-CJS factory，React 与 zod 由页面基座提供），随包分发，安装后重启 dsh 即生效。

## 验证过的内容

在 dsh `0.2.2-rc.5` 上实测：从 GitHub 按 commit 冷装，经 `allowBuilds` 授权后构建成功；工具在宿主工具表中注册并可调用；参数错误与未初始化错误在工具结果里保留了 `name` 与 `code`。0.1.x 的三轮实测记录见 [design.md](design.md) 第 11 节。

0.2.0 新增翻译与文献；0.3.0 新增桌面面板；0.4.0 扩成文件总管；0.5.0 参考 Modex 增加工作流流水线、审批门与对抗审稿循环。0.6.0 把面板改造成操作主体：新增 owner-only Remote 端点、文件直改与安全备份、宿主当前模型独立生成，翻译/审稿/重绘不再打开会话；0.6.1 修 0.6.0 打包脚本少写一个 `}` 导致 `lib/client.js` 语法不合法、面板入口不出现的问题。91 个用例覆盖 Remote 端点、descriptor 一致性、路径安全、原子写、删除备份、重命名、模型流式调用、翻译写回、审稿登记、图表执行回滚、既有九工具与客户端 bundle 契约（含产物语法自检），`pnpm test` 全绿。

桌面端验收项：安装 0.6.1 并重启 dsh，验证左侧栏出现「数模论文」入口、面板 Remote 挂载、文件保存、宿主模型生成不创建会话。

## 九个工具

| 工具 | 做什么 | 何时调用 |
|---|---|---|
| `mma_init` | 建项目骨架与论文章节，写 `.mma/project.json`；重复调用只合并配置 | 开始一个新题目 |
| `mma_guide` | 按主题返回规范：流程、赛题解读、选模型、编码、图表、结果分析、章节、表达、引用、翻译、文献、审稿、实验 | 进入每个阶段之前 |
| `mma_workflow` | 工作流流水线：start 启动（竞赛四步 / 科研六步），status 看步骤时间线，approve 记录用户拍板 | 项目初始化后启动；每完成一步、每次拍板后查 status |
| `mma_record` | 把关键数值登记到 `results/registry.json`，按 `key` 覆盖 | 每跑出一个要写进论文的数 |
| `mma_check` | 推导当前阶段，并逐条返回论文/翻译/文献问题（带 `code` 与修法） | 每写完一节、每译完一批、交稿前 |
| `mma_review` | 跨模型对抗审稿：record 登记一轮（评审者必须与执行者不同模型），status 看评分趋势与问题 | 论文成型后发起审稿；每轮修改后再审 |
| `mma_translate` | 建立或查看翻译工作区：源文/译文/译文语言，返回段落级翻译计划与进度 | 开始翻译前；每译完一批查询下一节 |
| `mma_glossary` | 登记术语表（源文术语 → 规定译法），按 `term` 覆盖 | 动笔翻译之前 |
| `mma_library` | 登记文献元数据到 `library/papers.json`，按 `key` 覆盖 | 开始读一篇文献时 |

面板直连使用同一套核心逻辑，但不经过模型工具调用。`mathmodel` Remote 命名空间提供：

- 项目与登记：`init`、`guide`、`record`、`check`、`translateWorkspace`、`glossary`、`library`
- 工作流与审稿：`workflowStart`、`workflowStatus`、`workflowApprove`、`reviewStatus`、`reviewRecord`、`reviewRun`
- 文件直改：`readText`、`writeText`、`createFile`、`deleteFile`、`renameFile`
- 宿主生成：`translateContinue`、`figureReplan`

所有端点只允许 owner 页面调用；项目路径限制在当前工作区内，文本写入原子化，删除进入 `.mma/trash/`。生成任务使用 `agentDefaultModel.currentSelection()` 选择的当前模型，不读取会话消息。

工作流模板：竞赛（kind=contest）走 建模 → 编码 → 撰写 → 校验，建模与校验是审批门；科研（kind=paper）走 文献综述 → 想法生成 → 新颖性验证 → 实验闭环 → 论文撰写 → 对抗审稿，新颖性、实验与审稿是审批门。步骤完成度由产物推导，审批决定持久化在 `.mma/workflow.json`，审稿轮次在 `.mma/review.json`；不启动工作流时 `mma_check` 行为与旧版完全一致。审批门处面板必须等待用户明确点击「确认继续」或提交修改意见，未取得明确同意不得记录 approve。

`mma_check` 的 scope：

| scope | 查什么 |
|---|---|
| `all`（默认） | 论文正文 + 阶段产物 + 文献库 |
| `stage` | 只看阶段产物是否齐备 |
| `paper` | 只查论文正文（主文件不存在会报错） |
| `library` | 只查文献库 |
| `translate` | 只查翻译一致性（需先用 `mma_translate` 建立工作区） |

论文检查项：

| code | 级别 | 含义 |
|---|---|---|
| `STAGE_INCOMPLETE` | error | 当前阶段缺产物 |
| `PLACEHOLDER` | error | 正文有 TODO、待补充等占位表述 |
| `INTERNAL_LEAK` | error | 正文出现内部文件名或工具名 |
| `FIG_MISSING` | error | 引用的图不存在 |
| `INCLUDE_MISSING` | error | `#include` / `\input` 指向的源文件不存在 |
| `VALUE_MISSING` | error | 登记的数值没出现在论文里 |
| `CITE_UNRESOLVED` | error | 引用的键既不在文献表里也不是文档标签 |
| `LABEL_UNRESOLVED` | error | LaTeX 的 `\ref` 找不到对应 `\label` |
| `CAPTION_MISSING` | warn | 图没有 caption |
| `FIG_UNREFERENCED` | warn | `figures/` 下的图没被引用 |
| `CITE_UNUSED` | warn | 文献表里定义了、正文一次没引 |
| `ABSTRACT_NO_VALUE` | warn | 竞赛论文摘要里没有具体数值 |
| `NUMBER_UNTRACKED` | warn | 正文的高精度数值没有登记 |
| `SECTION_EMPTY` | warn | 章节只有标题 |
| `LIST_HEAVY` | warn | 单节列表项超过 `listLimit` |

翻译检查项（`scope="translate"`，源文与译文按章节顺序对齐）：

| code | 级别 | 含义 |
|---|---|---|
| `TRANSLATE_SEGMENT_MISSING` | error | 源文的文件或章节在译文中没有对应物（含没写正文的空节） |
| `TRANSLATE_TRUNCATED` | error | 源文章节很长而译文只剩零头，疑似截断或漏译 |
| `TRANSLATE_NUMBER_CHANGED` | error | 源文的数值在译文里找不到（万/亿/billion 等值换算与百分数两种口径都认可；0–10 裸整数豁免） |
| `TRANSLATE_MATH_CHANGED` | error | 源文的行内/行间公式在译文中被改动或丢失（空白差异不算改动） |
| `TRANSLATE_CODE_CHANGED` | error | 源文的代码块被翻译或改写（代码不翻译，逐字保留） |
| `TRANSLATE_CITE_MISSING` | error | 源文的引用键在译文中丢失 |
| `TRANSLATE_LABEL_MISSING` | error | 源文定义的标签在译文中丢失 |
| `TRANSLATE_TERM_MISSING` | warn | 术语表里的词出现在源文，但规定的译法没出现在对应译文 |
| `TRANSLATE_LEFTOVER` | warn | 译文残留未翻译的原文（译英看中文占比，译中看中文是否缺席；数据表段落豁免） |

文献检查项（`scope="library"`）：

| code | 级别 | 含义 |
|---|---|---|
| `LIT_FILE_MISSING` | error | 登记的文献文件不存在 |
| `LIT_DUPLICATE` | warn | 同 DOI 或同题（归一化后）登记了多条 |
| `LIT_BIB_UNTRACKED` | warn | 文献表里的键没有登记到文献库，元数据无从核对 |

审稿检查项（`mma_review(action="status")` 返回）：

| code | 级别 | 含义 |
|---|---|---|
| `REVIEW_SCORE_DROP` | warn | 最新一轮评分低于上一轮，修改可能改坏了 |
| `REVIEW_STALE` | warn | 论文在最后一轮审稿后被改动，审稿结论过期 |

数值比对认负号（含排版的 `−`、全角 `－`）与全角数字标点，百分数「95%」对登记成 `95` 或 `0.95` 都算一致；翻译里的数值比对同口径，另认量级词换算。

支持 Typst、LaTeX（xelatex）与 Markdown 三种论文源文件；翻译工作区的源文与译文也按这三种引擎解析（PDF 转出的文本用 markdown）。典型用法见 [examples/README.md](examples/README.md)。

## 安装

```sh
dsh plugin --profile __PROFILE__ add github:__OWNER__/dsh-mathmodel#v0.6.1
```

从 GitHub 安装拉的是源码。首次 `add` 会因为 pnpm 不允许运行构建脚本而失败，`dsh` 会指出修法：
把 pnpm 打印的**确切包键**原样写进该 profile 的 `pnpm-workspace.yaml`，再重新 `add`。这个键不是包名，而是"包名@下载地址"整串，地址末尾是你锁定的 commit：

```yaml
allowBuilds:
  "dsh-mathmodel@https://codeload.github.com/__OWNER__/dsh-mathmodel/tar.gz/<sha>": true
```

> 只写 `dsh-mathmodel: true` 不生效，pnpm 会提示该设置无法识别。换 commit 后键也会变，要重新复制。
>
> 这个授权等于允许本包的代码在安装时于你的机器上执行，且不在 agent 的沙箱内。
> 只对源码可信的包授权，并锁 commit（`github:__OWNER__/dsh-mathmodel#<sha>`）。

本地安装有三种方式，行为不同：

| 方式 | 命令 | 说明 |
|---|---|---|
| tarball | `pnpm pack`，再 `dsh plugin --profile __PROFILE__ add ./dsh-mathmodel-0.6.1.tgz` | 不需要授权构建，与 GitHub 安装的形态一致 |
| 本地目录 | `dsh plugin --profile __PROFILE__ add ./dsh-mathmodel` | 链接方式，本包会从自己目录解析依赖而不是宿主的，只适合开发调试 |
| GitHub | 见上 | 需要授权构建，发布后的正式安装方式 |

## 配置

在 profile 的 patch 里按 `id` 覆盖本层的行即可：

```yaml
- insert:
    - id: mathmodel
      name: dsh-mathmodel
      config:
        valueMatchDigits: 4
        listLimit: 6
        maxIssues: 200
        untrackedMinDigits: 5
        maxReviewRounds: 4
        reviewPassScore: 80
```

| 字段 | 类型 | 默认 | 说明 |
|---|---|---|---|
| `valueMatchDigits` | number | `4` | 数值比对的有效数字位数（论文与翻译共用） |
| `listLimit` | number | `6` | 单节允许的列表项上限 |
| `maxIssues` | number | `200` | `mma_check` 一次最多返回的问题数 |
| `untrackedMinDigits` | number | `5` | `NUMBER_UNTRACKED` 的最低有效数字位数；调大能减少年份、题号带来的噪声 |
| `maxReviewRounds` | number | `4` | 对抗审稿的轮数上限（1–10） |
| `reviewPassScore` | number | `80` | 审稿达标的最低评分（0–100） |

后层 patch 会替换目标行的整个 `config`，所以要改就六个都写。

## 验证

```sh
dsh --profile __PROFILE__ --dump-config   # 应能看到 "# == dsh-mathmodel" 这一层
dsh --profile __PROFILE__
```

启动后让模型调用一次 `mma_guide(topic="workflow")`，能看到规范正文即正常。

只验代码不装 dsh：

```sh
pnpm install
pnpm test          # 91 个用例，不需要启动 dsh
```

## 扩展

- 加一条检查：在 `src/checks/`（论文）、`src/translate/checks.ts`（翻译）或 `src/library/checks.ts`（文献）写一个判定函数，登记进对应检查表，并在 `src/types.ts` 的 `IssueCode` 里登记 code。
- 加一个规范主题：在 `guides/` 放一个 Markdown，登记进 `src/guides.ts` 的 `GUIDE_TOPICS`。
- 加一种排版引擎：在 `src/paper/adapters.ts` 实现适配器，回答九个问题（注释、代码块、图引用、文献引用、标签、引入、切节、公式、代码块提取）。
- 加一种翻译源格式：同上，翻译复用同一批适配器。
- 改面板：源码在 `client/panel.tsx`（React，外部依赖只允许页面基座模块表的键），`node scripts/build-client.mjs` 重新生成 `lib/client.js`；契约由 `test/client.test.ts` 把关。

## 卸载

```sh
dsh plugin --profile __PROFILE__ remove dsh-mathmodel
```

卸载只移除本层，不动项目目录里的任何文件。

## 兼容性

| 插件版本 | dsh 版本 |
|---|---|
| 0.6.x、0.5.x、0.4.x、0.3.x、0.2.x、0.1.x | `>=0.2.2-rc.5 <0.3.0-0` |

运行时依赖均为 dsh 自带的包，没有第三方业务运行时依赖：`@deepseek-ai/cordis ~4.1.0`、`@deepseek-ai/dsh-tools`、`@deepseek-ai/dsh-error`、`@deepseek-ai/dsh-typert-protocol`、`@deepseek-ai/schemastery ~3.19.0`。客户端 descriptor 使用页面基座提供的 `zod`；宿主生成与脚本执行复用 `ctx.llm` 与 `ctx.shell`。

## 致谢

翻译与文献两块能力的设计参考了同作者的开源项目 [RetainPDF](https://github.com/ZF3373/retain-pdf)（PDF 保留排版翻译）：语义单元翻译、数字保真、公式/代码保护、术语表与图书馆式文献管理的思想都来自它的实践，实现为插件形态的纯文本规则层，未复制其代码。

## 许可

MIT。规范文本全部原创，不包含任何赛事模板。
