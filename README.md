# dsh-mathmodel

面向数学建模竞赛与科研论文写作的 DeepSeek Harness（dsh）组合包：四个工具，管流程、管数值、管校验。

> 它不替模型建模、写代码、写论文——这些 dsh 内置的 bash / 文件 / web 加模型本身已经能做。
> 它只补模型做不稳的部分：阶段产物是否齐备、论文数值是否有据、图表引用是否成立。
>
> 本包是 dsh 组合包（bundle），被 profile 列出时才激活。GitHub 仓库话题请带 `dsh-plugin`，这是官方唯一的发现机制。

## 验证过的内容

在 dsh `0.2.2-rc.5` 上实测：从 GitHub 按 commit 冷装，经 `allowBuilds` 授权后构建成功；四个工具在宿主工具表中注册并可调用；参数错误与未初始化错误在工具结果里保留了 `name` 与 `code`。

第二轮（0.1.x 完善版）另外实测：临时 profile 里用 tarball 安装，探针在宿主 `ToolsService` 中逐个调用四个工具全部成功；`project.json` 里 `engine` 写成非法值时返回 `MathModelError` / `MMA_INVALID_PROJECT`；负值与百分数不再误报 `VALUE_MISSING`；`CITE_UNRESOLVED` / `CITE_UNUSED` / `ABSTRACT_NO_VALUE` 按预期报出；单节列表多的场景不误报 `LIST_HEAVY`。

第三轮（0.1.2）修的是代码审查发现的漏扫与误定位：全角数字与全角标点此前扫不出数（摘要里的全角数字还会被误判成「摘要没有数值」），Markdown 图片路径带空格时整张图被漏掉，代码块里照抄的引用会被当成正文引用，登记表里的坏条目会让整个 `mma_check` 崩成 `TypeError`。新增 `INCLUDE_MISSING` 与 `LABEL_UNRESOLVED` 两项检查，适配器从五问扩到七问（标签、引入）。本轮同样在临时 profile 里用 tarball 装 0.1.2 跑过探针：四个工具正常注册，全角数字不再误报 `VALUE_MISSING`，缺失的 `#include` 与 `\ref` 各自报出，带空格的 Markdown 图片路径零问题，坏登记表返回 `MathModelError` / `MMA_INVALID_PROJECT`。详见 [design.md](design.md) 第 13 节。

未实测：模型在对话里主动调用工具（验证用的测试 profile 没有模型密钥，改为在宿主里直接调用工具）。

## 四个工具

| 工具 | 做什么 | 何时调用 |
|---|---|---|
| `mma_init` | 建项目骨架与论文章节，写 `.mma/project.json`；重复调用只合并配置 | 开始一个新题目 |
| `mma_guide` | 按主题返回建模与写作规范：流程、赛题解读、选模型、编码、图表、结果分析、章节、表达、引用 | 进入每个阶段之前 |
| `mma_record` | 把关键数值登记到 `results/registry.json`，按 `key` 覆盖 | 每跑出一个要写进论文的数 |
| `mma_check` | 推导当前阶段，并逐条返回论文问题（带 `code` 与修法） | 每写完一节、交稿前 |

`mma_check` 的检查项：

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

`INCLUDE_MISSING` 与 `LABEL_UNRESOLVED` 都针对「正文看不出来、只有编译器会报」的引用错误：前者是引入的章节文件被删了，后者是 LaTeX 标签被改掉或删掉后 `\ref` 印出「??」。`CITE_UNRESOLVED` 判定时把文献键与文档标签放在一起看——Typst 的 `@key` 两种都可能指；`CITE_UNUSED` 只统计文献表，标签不算文献。

`SECTION_EMPTY` 与 `LIST_HEAVY` 都是**按节**判定的：`paper/sections/*.typ` 每个文件算一节，Markdown 单文件论文按二级标题切节，主文件只是引入骨架时不当作章节。所以一节里的列表多、别的节不多，不会被误报；Markdown 里空着的 `## 结论` 也能查出来。

数值比对认负号（含排版的 `−`、全角 `－`）与全角数字标点（`１２３．４５`、`９５％` 先归一化成半角再扫），百分数「95%」对登记成 `95` 或 `0.95` 都算一致。

支持 Typst、LaTeX（xelatex）与 Markdown 三种论文源文件。典型用法见 [examples/README.md](examples/README.md)。

## 安装

```sh
dsh plugin --profile __PROFILE__ add github:__OWNER__/dsh-mathmodel#v0.1.2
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
| tarball | `pnpm pack`，再 `dsh plugin --profile __PROFILE__ add ./dsh-mathmodel-0.1.2.tgz` | 不需要授权构建，与 GitHub 安装的形态一致 |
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
```

| 字段 | 类型 | 默认 | 说明 |
|---|---|---|---|
| `valueMatchDigits` | number | `4` | 论文数值与登记值比对的有效数字位数 |
| `listLimit` | number | `6` | 单节允许的列表项上限 |
| `maxIssues` | number | `200` | `mma_check` 一次最多返回的问题数 |
| `untrackedMinDigits` | number | `5` | `NUMBER_UNTRACKED` 的最低有效数字位数；调大能减少年份、题号带来的噪声 |

后层 patch 会替换目标行的整个 `config`，所以要改就四个都写。

## 验证

```sh
dsh --profile __PROFILE__ --dump-config   # 应能看到 "# == dsh-mathmodel" 这一层
dsh --profile __PROFILE__
```

启动后让模型调用一次 `mma_guide(topic="workflow")`，能看到规范正文即正常。

只验代码不装 dsh：

```sh
pnpm install
pnpm test          # 43 个用例，不需要启动 dsh
```

## 扩展

- 加一条检查：在 `src/checks/` 写一个 `{ code, severity, run }`，加进 `src/checks/index.ts` 的检查表，并在 `src/types.ts` 的 `IssueCode` 里登记 code。
- 加一个规范主题：在 `guides/` 放一个 Markdown，登记进 `src/guides.ts` 的 `GUIDE_TOPICS`。
- 加一种排版引擎：在 `src/paper/adapters.ts` 实现适配器，回答注释、代码块、图引用、文献引用、标签、引入、切节七个问题。

## 卸载

```sh
dsh plugin --profile __PROFILE__ remove dsh-mathmodel
```

卸载只移除本层，不动项目目录里的任何文件。

## 兼容性

| 插件版本 | dsh 版本 |
|---|---|
| 0.1.x | `>=0.2.2-rc.5 <0.3.0-0` |

运行时依赖均为 dsh 自带的包，没有第三方依赖：`@deepseek-ai/cordis ~4.1.0`、`@deepseek-ai/dsh-tools`、`@deepseek-ai/dsh-error`、`@deepseek-ai/schemastery ~3.19.0`。

## 许可

MIT。规范文本全部原创，不包含任何赛事模板。
