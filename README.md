# dsh-mathmodel

面向数学建模竞赛与科研论文写作的 DeepSeek Harness（dsh）组合包：九个工具加一个**右侧栏 tab**，管流程、管数值、管校验，也管选题、新颖性、实验闭环、翻译、文献与对抗审稿。

> **装完即用**：`dist/` 与 `lib/client.js` 是提交进仓库的构建产物，安装期不跑任何构建脚本，不需要 pnpm 的 `allowBuilds` 授权，也不需要本机有 tsc。
> **面板是操作主体**：初始化、生成想法、新颖性检索、实验闭环、审稿、翻译、文件编辑、数值与文献登记全部在面板点按钮完成。录入用面板内表单，不是 `window.prompt` 弹窗链，更不是把需求写给 AI 让它代做。
> **面板在右侧栏**：不再占用主列（对话区），而是右侧栏里的一个 tab——和文件预览、终端、浏览器同一个位置，可以拖成浮窗、可以分栏、可以全屏。
> AI 只承担两件事：生成内容（想法、译稿、审稿意见、脚本改法）与解释建议。流程编排、状态记录、产物落盘都在面板与工具里。
>
> 本包是 dsh 组合包（bundle），被 profile 列出时才激活。GitHub 仓库话题请带 `dsh-plugin`，这是官方唯一的发现机制。

## 0.24.0：内置 draw.io 可视化编辑器

面板新增「流程图」页（两个赛道都有），对标 ModexAgent 的流程图模块：

- **标准 drawio 格式**：读写 `.drawio`（mxfile / mxGraphModel / mxCell），与桌面版 draw.io 互通；解析兼容它的 HTML value、自闭合 geometry 与折点 Array。
- **模板库**：全文技术路线 / 模型框架 / 算法流程 / 系统结构四套模板一键新建（与 `mma_guide(topic="flowchart")` 同源）。
- **画布编辑**：六种节点形状（矩形 / 圆角 / 判定 / 起止 / 椭圆 / 平行四边形）、拖拽移动 10px 吸附、双击改文字、拉手柄连线、双击连线加标签、Shift 多选、六向对齐、撤销/重做（50 步）、Ctrl+滚轮缩放、适应窗口、Delete 删除、Ctrl+S 保存。
- **保存即导出**：写 `.drawio` 的同时导出同名白底 `.svg` 到 `figures/`，论文 `#figure(image(...))` / `\includegraphics` 直接引用；「让 AI 改图」把文件交给宿主模型。

实现：`client/flow-model.ts`（纯 TS 的解析/序列化/SVG 导出，Node 可测）+ `client/flow-editor.tsx`（React + SVG 画布），不引第三方依赖，安装期仍零构建。

## 0.23.0：交稿打包、图表历史、篇幅统计、流程图模板

对标 ModexAgent 演示里最实用的四件交付能力，全部落在面板与工具里，AI 不参与编排：

- **交稿与备份（总览页新卡片）**：「打包参赛材料 (.zip)」只装论文源与 PDF、图、代码、结果、报告与赛题数据收件箱；「备份整个项目 (.zip)」装全部但剪掉 `.git` / `node_modules` / 回收站 / 临时目录 / 历史备份 / `exports` 自身。产物落项目内 `exports/`，文件树可见可下载，卡片列出最近 5 个包。ZIP 由内置零依赖写入器生成（STORE），安装期仍然零构建。
- **篇幅统计与页数提醒**：总览页显示「全文 X 字 · PDF N 页 · 参考上限 M 页」。字数按论文源（中文按字、西文按词，去注释），页数读编译产物的页树；竞赛项目超出 `contestPageLimit`（默认 20，可在 profile 覆盖）**仅提醒**，不当错误。没编译过显示「未编译」，先点「编译论文」。
- **图表历史版本**：「换画法」留下的 `.mma/backups/figure-*` 备份变成图表库灯箱里的「历史版本」列表——按时间倒序、可预览旧图、一键恢复；恢复前当前状态再留一份档，恢复本身也能反悔。备份含绘图代码时代码一并恢复。
- **流程图与技术路线图模板**：新规范 `mma_guide(topic="flowchart")` 给四套可直接改用的模板（全文技术路线 / 模型框架 / 算法流程 / 系统结构，mermaid 与 graphviz），以及 `flow_` 命名、源码与产物同目录、先改源码再重渲染的落盘规矩。

新增面板端点：`packageProject` / `exportsList` / `figureVersions` / `figureRestore` / `paperStats`。

## 右侧栏面板

装进 profile 并重启 dsh 后，「数模论文」是**右侧栏的一个 tab**，不是主列面板。三个入口：

1. 右栏首屏（引导页）里的「数模论文」胶囊；
2. 左侧栏底部、设置按钮旁的那个小图标按钮；
3. 任何脚本/插件调用 `ctx.sidebarRight.openTab('mathmodel')`。

开在右栏里的好处很直接：对话区留在原位（不切走主列），tab 可以被拖成浮窗、和文件/终端并排分栏、按右栏的展开按钮切成全屏；tab 是按会话各一份的，切会话不会串项目数据。

### 两种赛道：数模竞赛 / 科研论文

面板顶部第一行右侧是**赛道切换**。两条链的产物、工具与页签都不一样，所以分开给：

| 赛道 | 视图 | 前进依据 |
|---|---|---|
| **数模竞赛**（4） | 文件 · 流水线 · 图表库 · 总览 | 四阶段产物链：建模 → 编码 → 写作 → 校验 |
| **科研论文**（6） | 文件 · 流水线 · 研究 · 实验 · 图表库 · 总览 | 六步流水线：文献综述 → 想法生成 → 新颖性验证 → 实验闭环 → 论文撰写 → 对抗审稿 |

「研究」与「实验」只出现在科研侧：它们背后的 `mma_generateIdeas` / `mma_planExperiments` 依赖 `.mma/ideas.json`，竞赛项目里给这两个入口只会在页面上报未初始化。

赛道怎么定：

- **有项目时跟随项目、锁死**。`.mma/project.json` 的 `kind` 说了算（`contest` → 竞赛，`paper` → 科研）；胶囊置灰不可点——面板上改不了项目类型，让按钮可点只会让人以为改成功了。
- **没有项目时可切换、会记住**。选哪条链就按它预选初始化的项目类型，选择存进 `localStorage` 的 `mathmodel.track`，下次打开还停在那条链上。从没选过则默认竞赛，此时初始化表单仍让探测出的 `kindSuggested` 说话。

总览也随赛道分化：竞赛给四阶段推进条；科研给「研究进度」卡，直接读流水线的六个步骤状态（已完成 2/6 步、哪一步等你拍板）。顶部的阶段条同理——科研没有这四阶段，硬套只会显示四个红点，所以只给步数计数；面板窄于 420px 时阶段条整行不渲染，总览里有同一份信息。

视图（竞赛侧 4 个、科研侧 6 个）：

| 视图 | 干什么 | 面板内直接操作 |
|---|---|---|
| **文件**（默认） | 分组文件树、全工作区搜索、多标签预览 | 赛题/数据上传（→ `problems/`、`data/`）、本机环境自检、文本编辑、新建、重命名、删除（进 `.mma/trash/`）、原子写 |
| **流水线** | 竞赛四步 / 科研六步的时间线与审批门 | 启动工作流、「确认继续」、「提交修改意见」、发起 ensemble 审稿、生成修改清单 |
| **研究**（仅科研） | 想法清单与新颖性 | 一键生成 N 个想法（带多轮反思）、逐条精炼 / 删除、逐条新颖性判定、文献检索入库、看 IDEA_REPORT |
| **实验**（仅科研） | 实验闭环档案与日志 | 规划实验、跑下一步（改码→沙箱执行→自动登记指标）、只重跑、强制续跑、生成论文素材、展开每轮 stdout/stderr |
| **图表库** | `figures/` 缩略图画廊、25%–400% 缩放 | 「换画法」由宿主当前模型生成 Python 并执行，成功才替换，原图原代码留备份 |
| **译文库** | RetainPDF 成品 + 本机翻译结果 + 你添加的任意目录，一个列表三种来源 | 来源分段筛选、添加/移除目录、按需向 RetainPDF 要左右对照 |

隐藏赛道的视图不再触发取数：停在文件页不会去读 `.mma/ideas.json`。

### 译文库：三处来源，一个列表（0.11.0 起只读 RetainPDF，0.17.0 起合并三类来源）

「译文」页现在叫**译文库**：不再只认 RetainPDF。三类来源合在同一张列表里，按修改时间倒序，顶部一排来源分段（`全部 / 本机翻译 / 文件夹 / RetainPDF`）带计数，每条带来源徽标。

| 来源 | 内容 | 点开之后 |
|---|---|---|
| **本机翻译** | 本插件自己翻的结果（`~/.dsh/mathmodel/papers/<id>/result.json`）——「文章」页翻完的文章**自动**出现在这里，无需手动添加 | 块级阅读器：公式是 LaTeX、段落是译文，无版面重排（与「文章」页同一份渲染） |
| **文件夹** | 你添加的任意目录里的 PDF——给 PDFMathTranslate、沉浸式翻译等第三方工具的成品留的口子 | 自绘 PDF 阅读器（pdf.js，无浏览器黑框） |
| **RetainPDF** | RetainPDF 的磁盘产物 | 译文 / 对照 / 原文三栏，对照按需向它的后端要 |

为什么合并在**列表层**而不是数据层：三种来源的可读形态根本不同（PDF 成品 / 块级 JSON / 又一个 PDF 目录）。把 PDF 字节硬塞进块级模型、或把块级结构渲染成 PDF，都只会让两侧都变形。所以列表统一排序筛选，点开各走各的阅读器。

**文件夹来源的规矩**：只存目录路径（`~/.dsh/mathmodel/library.json`），不复制文件、不建索引——目录里换了内容，点刷新就是最新的。只扫一层（论文目录里的 `supplement/` 不该混进列表），只认 PDF。**移除目录只是忘掉它，不删磁盘文件**。某个目录被删掉或权限变了，只在列表里给一条红字，其它来源照常列出。

**未完成的本机任务点不开**：点击「翻译中 / 失败」的行只会提示「还没翻完」，不会给一个空白阅读器。

### PDF 阅读体验（0.21.0）

自绘阅读器（译文库、RetainPDF 三栏、文章页预览共用一份）在这一版集中补齐了六件阅读手感的事：

- **高清渲染**：canvas 背板按 `devicePixelRatio` 放大（封顶 2×），CSS 尺寸不变——Windows 125–150% 显示缩放的屏幕上文字不再发糊。
- **缩放不丢位置**：放大/缩小/拖右栏宽度后，按「当前页 + 页内相对位置」把视口拉回原处；适应宽度模式下拖宽右栏不再让读到的内容漂走。
- **Ctrl + 滚轮缩放**：与桌面阅读器同一习惯。
- **页码输入 + 上/下页**：‹ ›步进，页码框直接输入回车跳页，替换了原来上百页很难选的下拉框。
- **占位准了 + 位置记忆**：打开文档就预取每页尺寸（上限 400 页，超出仍按需上报），滚动条不再乱跳；同一份文档切走再回来，从上次读到的比例继续（sessionStorage）。
- **键盘翻页**：点进阅读区后 ↑/↓、PageUp/PageDown、Home/End 可用；解析时显示百分比进度。

另修一处布局暗病：放大到超出面板宽度时原来用 flex 居中，左侧内容会被裁进滚不到的区域，改 auto margin 后正确可滚。

下面是 RetainPDF 这一路的细节（0.11.0 – 0.14.0）。

[RetainPDF](https://github.com/wxyhgk/retain-pdf)（保留排版的 PDF 翻译工具）把译文 PDF 写在它自己的数据目录里。面板多了一个「译文」页，**直接读那份产物**，不需要 RetainPDF 的后端进程在跑，也不经过它的 HTTP API。

- **数据目录按这个顺序找**：插件配置的 `retainpdfDataDir` → `~/.retainpdf/run/backend.json` 的 `data_dir`（桌面版启动时写在那，带 Windows 长路径前缀，读的时候剥掉）→ 桌面版默认位置（`%APPDATA%/retain-pdf-desktop/data`）→ `~/.retainpdf`。找不到时页面会把**找过的每个位置**列出来，省得你猜。
- **只列真正翻完的**：扫 `<数据目录>/jobs/*/rendered/*-translated.pdf`，0 字节的（渲染失败留下的半成品）跳过。书名从文件名反推（去掉 `-translated` 后缀），拿不到就用作业编号。
- **原文靠 `pipeline_summary.json` 接回**：复用 OCR 的作业自己 `source/` 是空的，原文在另一个作业里；面板读 `artifacts/pipeline_summary.json` 的 `source_pdf` 找回来，所以「原文对照」在那种作业上也能用。
- **不依赖项目**：这个页与 `.mma/project.json` 无关，没初始化项目、没绑工作区时照样能读英文文献。

**0.12.1 起书名不再只有编号。** RetainPDF 的作业目录名是时间戳，译文文件名常常是
`05-translated.pdf` / `main-translated.pdf`，单看文件名等于没名字。现在文件名只有编号时，
面板读第 1 页 JSON 里的标题块，用**中文标题当书名、英文原题作副行**；文件名本身有意义的
（`Bergstra 等 - Random Search...`）就照用，不多读一次文件。

**0.13.0：左右对照。** 点开一本书默认落在「对照」上，左边原文一栏、右边译文一栏，逐页等高对齐：

这一份**不是面板自己拼的双栏**，而是 RetainPDF 自己排好的
`artifacts/<job_id>-side-by-side.pdf`。读它而不是自己排版的原因：0.12.0 试过按段拼中英对照，
读 `translated/page-NNN-*.json` 的双语块——文字段落没问题，但**公式块在那些 JSON 里是 LaTeX 源码**
（`$$ v_{ij}(t+1)=\omega v_{ij}(t)+... $$`），没有数学排版引擎时铺出来就是一堆反斜杠和大括号，
比不看还糟。RetainPDF 的对照 PDF 里公式、图表、分栏全是排好版的，直接用就没有这个问题。

盘上还没有这份对照时，面板请 RetainPDF 现排一版（它的本地 API 是懒构建的，实测 48 页约 4 秒），
排完**再从盘上读原件**：因为 `<它的地址>/files/output/side-by-side.pdf` 这条路由发的是
`side-by-side.watermarked-v1.pdf`——右下角带水印的版本。构建过程会先把干净的原件落进
`artifacts/` 做缓存，读那里就拿到了无水的那份。所以：

- **RetainPDF 在跑** → 第一次点「对照」等一下，之后走缓存；
- **RetainPDF 没在跑** → 排不了，只给单栏译文（顶部提示一句，不是报错）；
- 没有原文、也没有对照缓存的书不显示这条切换条，直接落在「译文」上。

**0.14.0：不再用 `<embed>`，改成面板自己画。** 之前用 `<embed type="application/pdf">` 看 PDF，页面外面
总有一圈深色边框——那是 **Chromium 内置 PDF 查看器的外壳**（顶部标题栏、页码、缩放、下载打印）。它不在我们的
DOM 里，CSS 选不到；`#toolbar=0&navpanes=0&scrollbar=0` 这类打开参数只有 Adobe 系查看器认，**Chromium 直接忽略**
（两种都实测过）。所以换了做法：用 pdf.js 把每页画到 canvas 上，工具条换成我们自己的（页码 / 缩放 / 适应宽度 /
跳页 / 下载），和面板其余部分同一套样式。

- **体积**：pdf.js 核心 313KB + worker 1.06MB。worker 用 gzip+base64 内嵌、运行时经 `DecompressionStream`
  解压成 Blob 再建 Worker，压到 380KB。整个 `lib/client.js` 约 1.1MB，随面板懒加载（不开译文页不解析）。
- **性能**：一本 48 页的对照 PDF 解析约 100ms；页面按需渲染（`IntersectionObserver`，只画视口附近的页），
  全画一遍要 1.5GB 画布内存、会把浏览器拖垮。
- **worker 生命周期跟文档走**：`PDFDocumentLoadingTask.destroy()` 会连带销毁它用的 worker，全进程共用一个
  单例时，切一次「译文/对照/原文」就会报「PDFWorker.fromPort - the worker is being destroyed」。所以每份文档
  建自己的 worker，销毁时一起回收。
- **文件预览里也用同一个**：文件总管打开 PDF 时原本也是 `<embed>`，黑框一样，一并换掉。

PDF 从宿主取字节（`retainPdfFile` / `retainPdfSideBySide` 端点，base64 走线）后交给自绘阅读器——右栏是 web 页面，直接嵌 `file://` 或本地 HTTP 都不成立。

路径安全上，面板传回来的绝对路径会在宿主侧重新校验：只放行 `<数据目录>/jobs/<job_id>/(rendered|source)/*.pdf` 与 `artifacts/*-side-by-side.pdf`，其余（数据目录外的文件、目录穿越、artifacts 里的其它文件、非 PDF）一律拒绝；`jobId` 另外过一层 `^[0-9A-Za-z_-]{1,64}$`，免得它被拼进 API 地址。`test/retainpdf.test.ts` 逐条钉着这些边界。

### 文章页：自己选文件夹、自己翻译（0.15.0；0.20.0 起文件夹可加多个）

「译文」页读的是 RetainPDF **已经翻好的成品**；「文章」页是**你自己翻的**——添加放论文的文件夹，
里面的 PDF 列出来，点一下就翻，翻完直接在面板里读。两页数据源、存储位置、代码路径完全分开，
原有译文查看路径一个字节都没动。

**0.20.0 的两处变化**：

- **文件夹清单**：加过的目录以 chips 留在页面顶部，点一下切换、✕ 从清单移除（不删磁盘文件），
  不再是「每次选一个顶掉上一个」；清单存进 paper-translate.json，上限 12 个。
- **翻完自动进译文库**：「文章」页翻完的文章自动出现在「译文库」页的**本机翻译**分段里
  （0.17.0 起的合并行为），翻完的行会提示「已自动存入译文库」；未完成的任务在译文库里置灰显示进度，
  点开会给「还没翻完」的提示而不是空页。

**为什么不复用 RetainPDF 的接口。** 一开始的版本是调它的 HTTP API 发起任务。这次按需求改成
插件自己跑流水线，代价是要自己实现 OCR 与块级翻译，好处是不依赖那个进程。

**为什么必须走 OCR，而不是抽 PDF 文本。** PDF 的文本层只存字形和位置，不存数学结构。
从一篇真实论文里抽出来长这样：

```
"1: initialize ` ← uniform(− , ) for each ` ∈ L"   ← 下标全丢
"√√"                                             ← 公式碎成符号
"O(nk) 0.75" 与 "6" 各占一行                      ← 上标被拆开
```

拿这个去翻译，公式必然是一堆反斜杠（0.12.0 就是这么翻车的）。PaddleOCR 的版面分析会把公式
识别成独立的 `formula` 块、内容是真正的 LaTeX：

```
$$ \lambda^{(*)} = \underset{\lambda\in\Lambda}{argmin} \; \mathbb{E}_{x\sim\mathcal{G}}[\mathcal{L}] $$
```

所以流程是：**PaddleOCR 云服务做版面分析 → 公式块原样保留 → 只有文字块送翻译 → 结果落盘**。

**公式永远不送模型。** 这不是省 token，是正确性：一旦让模型「翻译」LaTeX，常见的坏结果是
改写下标、把 `\mathrm` 拆开、希腊字母换成拼音。数学在任何语言里都是同一串符号，跳过它，
公式就不可能乱码。翻译后每条公式带 `untranslated: true`，面板用等宽字体 + 底纹单独显示，
和译文段落一眼能区分开。

**配置存在插件数据目录，改完立刻生效。**

- 位置：`~/.dsh/mathmodel/paper-translate.json`（可用 `DSH_MATHMODEL_DATA_DIR` 覆盖）
- 内容是翻译选项：OCR 服务地址与模型、目标语言、翻译模型、术语表、额外要求、批量大小、并发数
- **每次发起翻译都重新读一次**，所以保存后下一次翻译就用新设置，不需要重载插件
- 写盘是「临时文件 + 改名」，连续改几个选项时写到一半崩掉不会留下半个 JSON

**PaddleOCR token 单独配置，不碰 DSH 的模型密钥。** 翻译模型默认跟随 DSH 当前模型
（`agentDefaultModel`），所以不用在插件里再填一份 api_key。唯一要单独配的是 Paddle 的 token，
在面板「设置 → PaddleOCR token」里填，保存后只回传「已配置/未配置」，**不回传明文**。

**翻译选项**（面板「设置」里都能改）：

| 选项 | 说明 |
|---|---|
| OCR 服务地址 / 模型 | 默认官方 aistudio 端点 + `PaddleOCR-VL-1.6`（能识别公式） |
| 译成 | 中文 / 英文 |
| 翻译模型 | provider + model，**留空跟随 DSH 当前模型** |
| 每批翻多少段 | 4–40，默认 12（批太小丢上下文，太大超窗口） |
| 并行批次 | 1–4，默认 2 |
| 术语表 | 一行一条 `原文=译法`，`#` 开头是注释，坏行跳过不报错 |
| 额外要求 | 拼进提示词的口吻/格式要求 |

**边界与异常**都在面板里给出明确提示，界面保持可用：

- 空文件夹 → 「这个文件夹是空的」；有文件但没 PDF → 「有 N 个文件，但没有 PDF」
- 没权限 → 「没有权限读取：<路径>」（`listFolder` 用 `access` 先探，Windows 上 `readdir` 有时会静默成功）
- 不是文件夹 / 路径不存在 → 各自的提示，不会含糊成「失败」
- 单个 PDF 崩了（被删、0 字节）→ 跳过它，列表照常
- 翻译失败 → 记录里标红显示原因（如 token 无效），可以改完设置重试
- 部分批次失败 → 那几段保留原文、其余照常译，结果页顶部列出警告清单

**任务存储**在 `<插件数据目录>/papers/<taskId>/`：`task.json` 存状态与进度、`result.json` 存块级译文。
`taskId` 是「路径+大小+mtime」的短哈希，同一份 PDF 重翻覆盖同一条记录，不会堆一串同名任务。

**已知限制**：不做版式重排（不会像 RetainPDF 那样生成 Typst 排版的双栏 PDF），译文是按块排的
纯阅读视图；图表块只保留位置占位，不提取图片内容。

### 开赛材料收件箱与环境自检（0.16.0）

「文件」页顶部多了一条**开赛材料**：两个投放框分别收赛题（`problems/`）和数据附件（`data/`），点一下选文件、或直接把文件拖进去。它只负责收，不解析——解析、建模、出图、成文仍然是 agent 调 `mma_*` 工具按流水线跑，所以面板里没有「一键出论文」这种假的按钮。

收文件时的规矩：

- **格式白名单**。赛题允许 PDF / 图片 / txt / md / tex / docx / doc / zip / rar / 7z，数据允许 CSV / TSV / Excel / JSON / txt / mat / sav / dta / 压缩包。其它扩展名当场拒，并在卡片里给出允许列表——不是静默失败。
- **单文件 64MB**。超了在解码前就拒，不写盘。
- **同名不覆盖**，自动存成 `A (2).pdf`。
- **删除进 `.mma/trash/`**，可恢复；而且这个端点只肯删 `problems/` 与 `data/` 下的文件，不会变成「删项目任意文件」的后门。
- 字节走宿主 Remote（base64 上线），客户端不碰文件系统、也不受浏览器 `File` 权限限制。

同一张卡片下面还有**本机环境**自检，六项并行探：`xelatex` / `typst` / `pandoc` / `python` / `pandas` / `matplotlib`。意义很实际——数模流水线最容易翻车的地方不是建模，而是跑了几个小时之后发现编不出 PDF。缺什么当场标红，探测走宿主 `shell` 服务，结果在面板里缓存一分钟，不会每次切页都 spawn 六个进程。

这四件事都是面板端点（`intakeFiles` / `intakeUpload` / `intakeDelete` / `intakeProbe`），**没有新增 agent 工具**：工具数仍然是 9 个 `mma_*`。

需要说清楚的一条边界：DSH 的 `uiWorkspace.startSession` 只能把指令**预填进新会话的草稿**，没有自动提交的 API。所以面板能做到「材料备齐 + 参数备齐 + 指令写好」，最后那一下回车仍然得人来按。

### 面板内部状态（0.10.0）

面板的提示、表单、检查结果与数据版本都存在**每个会话一份**的 store 里，通过 slot 的 `inject` face 以 `hooks` 交给组件（`useNotice` / `useForm` / `useCheck` / `useRevision`）。这替掉了原来挂在 `window` 上的 `mathmodel:changed/notice/form/check/error` 事件总线——总线是全局的，同一会话开两个分栏（或浮窗）时，发一条提示两处都弹、一个表单在两处各渲染一份而只有先点的那个能结算。实例 store 从根上去掉了这种串台，顺带让「别的会话的操作不该刷新你这份面板」自然成立。

另外三处跟右栏契约对齐的行为：

- **`keepMounted: true`**：切到别的 tab、换会话、收起右栏都保留正文。文件树展开状态、搜索词、已打开的多标签、滚动位置不会丢，也不会切回来就重新拉一遍数据。
- **注册走 `ctx.effect`**：tab 类型、正文槽、侧栏按钮三个注册随插件 fiber 回收，插件卸载时自动 dispose，不再自己攒 disposer 列表。
- **刷新命令**：通过 `tab.actions.bindCommands({ refresh })` 接上右栏自带的刷新（快捷键与菜单共用），刷新当前可见的几页。

提示条本身是面板内的条（失败红、成功绿），3 秒自动消失，点一下也能立刻关掉。没有用基座的 `Toast`：它 portal 到 `document.body` 居中贴底，在右栏里会跑出面板边界。

右栏宽度可拖。面板按容器宽度自适应：宽时文件树与预览并排；窄到 520px 以下自动切成「列表 / 预览」二选一，预览顶部给出 `‹ 文件列表` 的回头路。弹层（表单、图表大图）覆盖在面板自身之上，不会跑出右栏。

### 一键初始化：不再有任何问答（0.18.0）

空态页点「一键初始化」按钮就建好骨架，**没有表单、没有弹窗、不需要跟 AI 说话**：项目类型由面板顶部的赛道决定（没选过赛道时让探测建议说话）；其余交给 `probe`——扫一遍工作区，从已有正文推出排版引擎（`.typ`/`.tex`/`.md` 计数）、论文语言（正文是否含中日韩字符）、项目标题（第一个标题，其次目录名），以及 `code/ figures/ results/ library/` 的实际目录名。探测失败也不拦路，回退默认值（Typst、中文、目录名）照样建骨架。

初始化后要改标题、语言、赛事标识、子问题数，去「总览」页右上角的「项目设置」，改动重新走 `init` 合并配置（骨架不重建）。排版引擎与项目类型在初始化后固定——`mma_init` 的幂等语义是骨架只在首次生成，引擎或类型变了就另起一套骨架会与已写的正文并存成两份。

`mma_init` 的 `kind`/`title`/`language`/`engine` 全部可选，缺省走同一套推导——模型侧同样可以只给 `projectDir`；常规路径是面板一键初始化，这个工具只在用户要 AI 代为初始化时才用。

### 数模竞赛增强：选型知识库、编译门禁与验收（0.19.0）

参照 [jihe520/MathModelAgent](https://github.com/jihe520/MathModelAgent) 的 skills 工作流补齐竞赛线的四块能力：

- **建模选型知识库**：新规范主题 `model-selection`——五大题型识别、选型决策树（预测/评价/优化/分类/机理五路）、六类模型的关键防错速查（AHP 一致性、熵权方向、TOPSIS 量纲、scipy 取负、整数取整、时序划分、刚性 ODE 求解器……）、高频组合与美赛题型规律。`mma_guide(topic="model-selection")` 随取随用。
- **编译门禁**：面板「总览」新增「编译论文」按钮（`compileCheck` 端点，走宿主 shell 服务）：探测 typst/xelatex → 编译主文件 → 报错解析成清单进检查结果区。编译器没装返回友好提示而不是报错。AI 侧的编译在 verify 步骤由它用 bash 完成（Typst 一遍、xelatex 两遍），`mma_check` 保持只读。
- **章节完备性检查**：`ABSTRACT_MISSING`（error，竞赛缺摘要章节）、`SENSITIVITY_MISSING`（warn，竞赛缺灵敏度/模型检验章节——骨架默认生成该节，被删才报）。
- **验收报告**：verify 步骤要求写 `reports/VERIFY_REPORT.md`（结论 PASS/FAIL + 检查项表）；编码防错速查、非数据图（技术路线图）规范与美赛专项（25 页上限、Summary Sheet、AI 使用声明、评分维度）补进对应 guide。

赛事官方模板不随包分发（上游仓库声明个人免费使用、商用受限，与 MIT 许可冲突）；用赛事模板时把模板放进 `paper/` 并保留 `sections/` 引入顺序，检查工具不依赖模板内部实现。

### 直连与权限

面板通过 owner-only 的 `mathmodel` Remote 命名空间直连宿主，共 60 个端点：

- 项目与登记：`probe`、`settings`、`init`、`guide`、`record`、`check`、`translateWorkspace`、`glossary`、`library`
- 工作流与审稿：`workflowStart`、`workflowStatus`、`workflowApprove`、`reviewStatus`、`reviewRecord`、`reviewRun`、`reviewFixTasks`
- 研究与实验：`ideaBoard`、`generateIdeas`、`refineIdea`、`removeIdea`、`searchLiterature`、`registerPapers`、`checkNovelty`、`experimentBoard`、`planExperiments`、`bindExperiment`、`stepExperiment`、`experimentNotes`、`reopenExperiment`、`writeupBrief`、`citationCandidates`、`exportBib`、`rankIdeas`
- 文件直改与生成：`readText`、`writeText`、`createFile`、`deleteFile`、`renameFile`、`translateContinue`、`figureReplan`
- RetainPDF 译文：`retainPdfLibrary`、`retainPdfFile`、`retainPdfSideBySide`
- 本机文章翻译：`paperFolder`、`paperConfigRead`、`paperConfigWrite`、`paperConfigProbe`、`paperTasks`、`paperResult`、`paperDelete`、`paperTranslate`、`paperPdfFile`
- 收件箱与环境自检：`intakeFiles`、`intakeUpload`、`intakeDelete`、`intakeProbe`
- 译文库与编译：`translationLibrary`、`translationLibraryAdd`、`translationLibraryRemove`、`compileCheck`

所有端点只允许 owner 页面调用；项目路径限制在当前工作区内，文本写入原子化，删除进入 `.mma/trash/`。生成任务用 `agentDefaultModel.currentSelection()` 选中的宿主当前模型，**不读取也不写入聊天上下文，不创建会话**。浏览器半侧是预构建的 `lib/client.js`（lazy-CJS factory，React 与 zod 由页面基座提供），随包分发；它向宿主声明 `sidebarRightTabs` / `sidebarRight` 两个客户端服务，再走官方两段注册（类型 + 正文槽）把自己装进右栏。


## 科研流水线：参考 AI-Scientist 的四段闭环

0.7.0 把 [SakanaAI/AI-Scientist](https://github.com/SakanaAI/AI-Scientist) 的四段自动驾驶科研流程搬进面板，做成**可单步触发、随时可停**的形态——不是让你挂机跑一整晚，而是每一步一个按钮，产物看得见。

| 段 | AI-Scientist 的做法 | 本包的面板动作 | 落盘产物 |
|---|---|---|---|
| 想法生成 | `idea_first_prompt` 出题 → `idea_reflection_prompt` 多轮反思，`I am done` 收敛；档案回喂防重复 | 「研究」页 → 生成想法（可给方向、数量、反思轮数） | `.mma/ideas.json`、`reports/IDEA_REPORT.md` |
| 新颖性验证 | `check_idea_novelty` 多轮：模型给 Query → Semantic Scholar/OpenAlex 检索 → 判 `Decision made: novel.` | 「研究」页每条想法的「新颖性验证」 | `.mma/ideas.json` 的 `novel`/`evidence`、`reports/NOVELTY_REPORT.md`、自动入库的文献 |
| 实验闭环 | `perform_experiments`：改 `experiment.py` → `python experiment.py --out_dir=run_i` → 失败回喂 stderr → 重试，`ALL_COMPLETED` 结束 | 「实验」页 → 跑下一步 / 只重跑 / 强制续跑 / 生成论文素材 | `.mma/experiment.json`、`results/run_i/final_info.json`、`results/registry.json`、`reports/EXPERIMENT_REPORT.md` |
| 审稿评估 | NeurIPS 审稿表 16 字段 + N 路 ensemble + Area Chair 元审 + 数值取均值 + 多轮反思 | 「流水线」页 → 发起下一轮审稿（可选 1/3/5 路）、生成修改清单 | `.mma/review.json`、`.mma/review-tasks-*.md` |

**没照搬的部分**，以及为什么：

- AI-Scientist 用 `aider` 的 SEARCH/REPLACE 编辑块改代码；本包宿主只暴露单次流式生成，所以要求模型返回**完整替换脚本**，并在校验通过（含 `out_dir` 处理）后才原子覆写，覆写前备份到 `.mma/backups/experiment-*`。
- 它靠 `temperature=0.75` 制造 ensemble 多样性；宿主 `llm.stream` 没有温度参数，改用**严/宽两种评审人设**交替，分歧照样出得来。
- 它跑真 GPU 训练、`timeout=7200`；本包默认 `experimentTimeoutMs=600000` 且脚本在**审计钩子沙箱**内执行——只允许写工作区，越界写入与目录变更直接抛 `PermissionError`（复用图表重绘那套 `runner.py`）。
- 它 `num_fs_examples` 喂真会议论文原文做 few-shot；本包不内置他人论文正文，改为把 `guides/review.md` 的评审规范塞进提示词。
- **逐节撰写 + 两轮精炼（`perform_writeup`）没有整段照搬**：论文正文仍由你或会话里的 AI 写——但 0.22.0 起面板补上了它的「弹药库」（见下），写作不再两手空空。

### 写作支撑与想法对擂（0.22.0）

0.22.0 参照 AI-Scientist 的 writeup 与 `rank_ideas`，把科研线写作阶段与想法排序的缺口补上：

- **写作支撑**（流水线页「写作支撑」卡片）：「生成写作素材包」把想法、新颖性结论、登记数值、图表清单、实验报告节选、文献库条目汇成一页 `reports/WRITING_BRIEF.md`；「检索引用候选」（`citationCandidates`）按检索词（留空默认绑定想法标题）检索 Semantic Scholar/OpenAlex，命中文献自动入库，清单落 `reports/CITATION_CANDIDATES.md`；「导出 references.bib」（`exportBib`）把文献库整表合成 BibTeX 写到论文主文件同目录，与骨架的 `#bibliography("references.bib")` 直接对接。
- **想法对擂**（研究页「对擂排序」，`rankIdeas`）：未撞车的候选按总分预筛出前 6 条（上限 8），两两对战由评审模型裁决，胜率写回档案，IDEA_REPORT 增加「对擂胜率」列并改按胜率排序。对擂不替代新颖性判定——撞车的想法不参赛。
- **审稿 rubric 统一**：`guides/review.md` 的评分规范改成与 ensemble 表单一致的七维度制（原创/质量/清晰/意义/可靠/呈现/贡献 1–4 + 总评 1–10 + 信心 1–5 + Accept/Reject），手动跨模型登记的 score = 总评 × 10；整篇规范仍作为「评审维度说明」注入 ensemble 提示词，不再出现两套 rubric 打架。
- **AI 使用披露检查**：`AI_DISCLOSURE_MISSING`（warn，仅科研论文）——正文里找不到「AI 使用声明」式措辞就提示补一节；竞赛项目不查（美赛的 AI 使用报告属附录要求）。

仍然不做的：AI-Scientist v2 的 agentic 树搜索、VLM 审图，以及无监督改稿 agent（修改清单 + 审批门已经构成闭环，直改论文会绕过人的把关）。

`mma_check` 会顺带盯住这条流水线：科研项目下新增 `IDEA_THIN`、`NOVELTY_UNCHECKED`、`IDEA_NOT_NOVEL`、`EXPERIMENT_FAILED`、`EXPERIMENT_UNRECORDED`、`REVIEW_ETHICS` 六条判定（见下表）。

## 验证过的内容

在 dsh `0.2.2-rc.5` 上实测过 0.1.x–0.6.x 的安装与工具注册（0.1.x 三轮实测记录见 [design.md](design.md) 第 11 节）；0.7.0、0.8.0 与 0.9.0 用「桩 ctx 物化 bundle 跑 apply」的方式做了注册级验收，0.9.0 另外加了一个真跑组件树的渲染级探针（见下）。

版本脉络：0.2.0 翻译与文献；0.3.0 桌面面板；0.4.0 文件总管；0.5.0 参考 Modex 加工作流流水线、审批门与对抗审稿循环；0.6.0 面板改成操作主体（owner-only Remote、文件直改、宿主模型独立生成）；0.6.1 修打包脚本少写 `}` 导致面板入口静默消失；0.7.0 参考 AI-Scientist 加想法生成 / 新颖性检索 / 实验闭环 / ensemble 审稿，面板录入换成表单，并把构建产物入库做到装完即用；0.8.0 面板从「左侧栏入口 + 占满主列」改成右侧栏 tab（两段注册 + 引导页胶囊 + 侧栏按钮），并按右栏宽度自适应；0.9.0 面板按赛道分成「数模竞赛」与「科研论文」两部分：视图集合、顶部阶段条与总览卡片各自分化，有项目时跟随 `kind` 锁死、没项目时记住你上次选的赛道；0.11.0 新增「译文」页：直读 RetainPDF 的译文产物（数据目录自动探测、原文靠 pipeline_summary 接回、路径在宿主侧重校验），不依赖它的后端进程；0.12.1 译文页改成直接用 PDF 读、书名取第 1 页标题块里真正的中文题（原先只能显示 05 / main 这类编号）；0.13.0 译文页加「对照」：读 RetainPDF 自己排的 `side-by-side.pdf`（左原文右译文、公式图表都在 PDF 里），盘上没有时请它现排一次再读回**无水印原件**；0.14.0 把 `<embed>` 换成自绘阅读器（内嵌 pdf.js，gzip 后的 worker 解压成 Blob Worker），去掉 Chromium 内置查看器那圈改不掉的黑框，工具条换成面板自己的；0.15.1 修「文章」页三处暗病（选择文件夹接错命名空间导致点了没反应、翻译同步阻塞无进度、进度写盘临时名冲突）；0.15.0 新增「文章」页：面板内选文件夹 → 浏览 PDF → 发起翻译 → 读译文，走自建流水线（PaddleOCR 云服务做块级版面分析拿真 LaTeX 公式 + DSH 已有模型做块级翻译，公式块永不送模型），配置存插件数据目录且改完即时生效，与原有「译文」页完全并存；0.20.0 文章页文件夹改成可加多个（chips 切换/移除），并明确「翻完的文章自动进译文库」；0.21.0 PDF 阅读体验集中补齐：devicePixelRatio 高清渲染、缩放/拖宽后锚定阅读位置、Ctrl+滚轮缩放、页码输入与上/下页、页面尺寸预取与位置记忆、键盘翻页与解析进度；0.22.0 参考 AI-Scientist 补齐科研写作线：写作素材包 / 引用候选 / 导出 references.bib（写作支撑卡片）、想法两两对擂排序、审稿 rubric 与 ensemble 表单统一成七维度制、科研论文 AI 使用声明检查；0.18.0 面板初始化改成一键完成（赛道定类型、探测推标题/引擎/语言、无问答弹窗），配置改去「总览」的「项目设置」；0.19.0 对标 MathModelAgent 补齐竞赛线：建模选型知识库 guide、编译检查（面板「编译论文」按钮 + 端点）、摘要与灵敏度章节检查、验收报告要求；0.10.0 把面板内部状态从 window 事件总线换成实例级 store（修掉同一会话开两个分栏时弹窗两处同时出现），提示条改成会自动消失、`keepMounted` 保住切走的面板状态、注册改由 `ctx.effect` 回收，并接上右栏的刷新命令。

`pnpm test` 237 个用例全绿，覆盖：四个引擎（想法档案、检索解析与两个引擎、实验闭环的改码/执行/回喂/重试/备份、ensemble 的均值与元审）、工作区探测与 `mma_init` 零参数初始化、六条新检查项、Remote 端点与 descriptor 的 1:1 契约、路径安全、原子写、模型流式调用、客户端 bundle 的格式与基座模块白名单，**0.8.0 的右栏注册契约**——用桩 `ctx` 物化 `lib/client.js` 并真跑一遍 `apply`，核对 tab 类型（id/kind/引导页胶囊）、正文槽 keyed 派发与按会话注入、侧栏按钮点击即 `openTab('mathmodel')`，并断言 `main` / `sidebar.panellist` 两个左侧栏入口已经消失——以及 **0.9.0 的赛道切分**：竞赛四页 / 科研六页、`trackOfKind` 与 `kindOfTrack` 的双向映射、公共页顺序一致。

> **0.10.0 的渲染级探针**：另跑了 15 条断言，覆盖提示的出现→3 秒自动消失、`dismissNotice` 立刻关闭、两个会话的 store 互不影响、同一会话重复取 inject face 拿到同一份 api/store、`keepMounted` 已声明、刷新命令只绑定一次且注册了 cleanup、缺 `useTabInfo` 时不抛错，以及产物里不再有任何 `mathmodel:` 的 window 事件监听或派发。
>
> **0.9.0 的渲染级探针**：`pnpm test` 只管注册契约，管不了「点开是不是空的」。所以另写了一个探针，用微型 React 递归展开真实组件树（含 effect 与 setState），跑 23 条断言：竞赛/科研项目各给对应页签且**不被 localStorage 里的相反选择影响**、总览卡片按赛道分化（竞赛四阶段 vs 科研六步进度）、没有项目时点赛道胶囊会写进 `localStorage` 并立刻换页签与初始化按钮文案、有项目时胶囊点了不生效、隐藏赛道的视图不触发取数。全部通过，全部通过后才发包。
>
> **桌面端验收进度（0.8.0 起）**：右栏**注册**已在运行中的 desktop profile 里实测——`sidebar.right.pane.tab` 出现 `mathmodel` 占用者、`sidebar.footer.action` 出现 `id=mathmodel, order=30` 的按钮（都用 `cordis_inspect_query` 读到，`active: true`）。**没做**的是鼠标级交互验收：本机内置浏览器没有可用 CDP 载体，无法对着真实右栏点一遍。装好后请重点验收：右栏引导页出现「数模论文」胶囊、侧栏底部按钮能打开/聚焦该 tab、右栏拖宽拖窄时文件页在「并排 / 二选一」之间切档、拖成浮窗与全屏后布局仍然可用、初始化表单预填是否正确、生成想法是否真的写出 `reports/IDEA_REPORT.md`、实验一步是否跑脚本并登记指标、审稿是否产生 `.mma/review.json` 的 `opinions` 与 `dimensions`，以及这些操作全程**没有新建聊天会话**。


## 九个工具

| 工具 | 做什么 | 何时调用 |
|---|---|---|
| `mma_init` | 建项目骨架与论文章节，写 `.mma/project.json`；`kind`/`title`/`language`/`engine` 都可省略，由工作区探测推导；重复调用只合并配置 | 开始一个新题目 |
| `mma_guide` | 按主题返回规范：流程、赛题解读、选型原则、选型决策树与逐类防错、选题、新颖性、编码、图表、结果分析、章节、表达、引用、翻译、文献、审稿、实验 | 进入每个阶段之前 |
| `mma_workflow` | 工作流流水线：start 启动（竞赛四步 / 科研六步），status 看步骤时间线，approve 记录用户拍板 | 项目初始化后启动；每完成一步、每次拍板后查 status |
| `mma_record` | 把关键数值登记到 `results/registry.json`，按 `key` 覆盖 | 每跑出一个要写进论文的数 |
| `mma_check` | 推导当前阶段，并逐条返回论文/翻译/文献问题（带 `code` 与修法） | 每写完一节、每译完一批、交稿前 |
| `mma_review` | 跨模型对抗审稿：record 登记一轮（评审者必须与执行者不同模型），status 看评分趋势与问题 | 论文成型后发起审稿；每轮修改后再审 |
| `mma_translate` | 建立或查看翻译工作区：源文/译文/译文语言，返回段落级翻译计划与进度 | 开始翻译前；每译完一批查询下一节 |
| `mma_glossary` | 登记术语表（源文术语 → 规定译法），按 `term` 覆盖 | 动笔翻译之前 |
| `mma_library` | 登记文献元数据到 `library/papers.json`，按 `key` 覆盖 | 开始读一篇文献时 |

面板直连复用上面这些工具的核心逻辑，但不经过模型工具调用；端点清单见前文「直连与权限」。

工作流模板：竞赛（kind=contest）走 建模 → 编码 → 撰写 → 校验，建模与校验是审批门；科研（kind=paper）走 文献综述 → 想法生成 → 新颖性验证 → 实验闭环 → 论文撰写 → 对抗审稿，新颖性、实验与审稿是审批门。步骤完成度由产物推导——面板生成的 `IDEA_REPORT.md`、`NOVELTY_REPORT.md`、`EXPERIMENT_REPORT.md` 与 `.mma/ideas.json`、`.mma/experiment.json` 就是推导依据，产物齐了步骤自动翻绿，不需要手工打卡。审批决定持久化在 `.mma/workflow.json`，审稿轮次在 `.mma/review.json`。不启动工作流时，阶段推导口径与旧版一致；科研项目的流程检查项（`IDEA_*`、`EXPERIMENT_*`）按 `kind` 产出，与是否启动无关。审批门处面板必须等待用户明确点击「确认继续」或提交修改意见，未取得明确同意不得记录 approve。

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
| `ABSTRACT_MISSING` | error | 竞赛论文没有摘要章节 |
| `SENSITIVITY_MISSING` | warn | 竞赛论文没有灵敏度分析/模型检验章节 |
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
| `REVIEW_ETHICS` | error | 任一路审稿人标记了伦理问题 |

科研流程检查项（`project.kind="paper"` 时才产，不需要启动工作流）：

| code | 级别 | 含义 |
|---|---|---|
| `IDEA_THIN` | warn | 想法档案是空的 |
| `NOVELTY_UNCHECKED` | warn | 有想法但没有一条做过新颖性判定 |
| `IDEA_NOT_NOVEL` | error | 正在实验的想法已被判与已有工作显著重叠 |
| `EXPERIMENT_FAILED` | error / warn | 最后一次运行失败或超时（error）；中间轮失败但最后一次通过（warn） |
| `EXPERIMENT_UNRECORDED` | warn | 运行成功却没登记任何指标；或跑满上限仍未收尾 |

数值比对认负号（含排版的 `−`、全角 `－`）与全角数字标点，百分数「95%」对登记成 `95` 或 `0.95` 都算一致；翻译里的数值比对同口径，另认量级词换算。

支持 Typst、LaTeX（xelatex）与 Markdown 三种论文源文件；翻译工作区的源文与译文也按这三种引擎解析（PDF 转出的文本用 markdown）。典型用法见 [examples/README.md](examples/README.md)。

## 安装

```sh
dsh plugin --profile __PROFILE__ add github:__OWNER__/dsh-mathmodel#v0.7.0
```

**装完即用，不需要构建授权。** `dist/`（服务端）与 `lib/client.js`（面板）都是提交进仓库的构建产物，`package.json` 里没有 `prepare` / `postinstall`，所以 pnpm 安装时不会执行本包的任何代码——不再需要往 `pnpm-workspace.yaml` 写 `allowBuilds`，也不要求本机装了 tsc。装完重启 dsh 就能用。

```yaml
# 0.6.x 及更早需要的这段，现在可以删掉了：
# allowBuilds:
#   "dsh-mathmodel@https://codeload.github.com/...": true
```

> 产物入库换掉了一道安全边界：以前安装期会重新编译源码，现在你信任的是**仓库里提交的 JS**。它们由 `pnpm build` 从 `src/` 与 `client/` 生成，`pnpm run check:built` 会重新构建并对比 git，挡住「改了源码忘了重建就发布」。发布前请跑它。

本地开发用链接方式装，改一处就要重新生成产物：

| 方式 | 命令 | 说明 |
|---|---|---|
| 开发链接 | `dsh plugin --profile __PROFILE__ add ./dsh-mathmodel` | 依赖从本包目录解析，只适合本机调试；改完记得 `pnpm build` |
| tarball | `pnpm pack`，再 `dsh plugin --profile __PROFILE__ add ./dsh-mathmodel-0.7.0.tgz` | 与正式安装同形态，验证产物是否自足 |
| GitHub | 见上 | 拉 tag 里已含的产物，无需授权 |


## 配置

**默认零配置即可用**：17 个字段都在 schema 里带默认值，面板通过 `settings` 端点回读生效值显示，不会再硬编码达标线。要调才写 patch：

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
        ideaCount: 6
        ideaReflections: 3
        literatureEngine: semanticscholar
        noveltyRounds: 6
        searchLimit: 10
        experimentMaxRuns: 5
        experimentMaxIters: 4
        experimentTimeoutMs: 600000
        reviewEnsemble: 3
        reviewReflections: 2
        s2ApiKey: ""
```

| 字段 | 类型 | 默认 | 说明 |
|---|---|---|---|
| `valueMatchDigits` | number | `4` | 数值比对的有效数字位数（论文与翻译共用） |
| `listLimit` | number | `6` | 单节允许的列表项上限 |
| `maxIssues` | number | `200` | `mma_check` 一次最多返回的问题数 |
| `untrackedMinDigits` | number | `5` | `NUMBER_UNTRACKED` 的最低有效数字位数；调大能减少年份、题号带来的噪声 |
| `maxReviewRounds` | number | `4` | 对抗审稿的轮数上限（1–10） |
| `reviewPassScore` | number | `80` | 审稿达标的最低评分（0–100）；ensemble 下 `Overall 8/10` 即 80 分 |
| `ideaCount` | number | `6` | 面板「生成想法」一次出几个想法（1–20） |
| `ideaReflections` | number | `3` | 每个想法的反思精炼轮数上限（1–6），模型可提前收敛 |
| `literatureEngine` | string | `semanticscholar` | 新颖性检索引擎，可选 `openalex`；非法值回落默认 |
| `noveltyRounds` | number | `6` | 单个想法最多检索几轮（1–10）；用尽仍无结论按「不新颖」处理 |
| `searchLimit` | number | `10` | 每轮检索取回多少篇（1–50） |
| `experimentMaxRuns` | number | `5` | 实验闭环最多跑几次（1–10） |
| `experimentMaxIters` | number | `4` | 连续失败几次后停在人工介入点（1–10） |
| `experimentTimeoutMs` | number | `600000` | 单次实验执行超时（5 秒 – 1 小时） |
| `reviewEnsemble` | number | `3` | 一轮审稿跑几路 reviewer（1–5）；`1` 即退回单审的 `score`/`issues` 形状 |
| `reviewReflections` | number | `2` | 元审之后额外反思几轮（1–5） |
| `s2ApiKey` | string | `""` | Semantic Scholar API key；不填也能用，只是限流更严 |

> 后层 patch 会替换目标行的**整个 `config`**，所以要改就得把这 17 个都写全。嫌麻烦就干脆别写 config——默认值覆盖了常见场景，面板上的表单也允许每次调用单独指定数量、轮数与引擎。

审稿达标判定：ensemble 下 `Overall(1–10) × 10` 折算成 0–100，与 `reviewPassScore` 同量纲；四个定性维度、`Soundness/Presentation/Contribution` 与 `Decision(Accept/Reject)` 一并存在 `.mma/review.json` 的 `dimensions` 里，面板展示分歧幅度（多路 `Overall` 的 max−min）。

## 验证

```sh
dsh --profile __PROFILE__ --dump-config   # 应能看到 "# == dsh-mathmodel" 这一层
dsh --profile __PROFILE__
```

启动后在面板「总览」点初始化 → 「研究」点生成想法 → 「实验」点跑下一步，全程不用跟 AI 说话。想在模型侧验一次工具链，让模型调 `mma_guide(topic="ideation")`，能看到规范正文即正常。

只验代码不装 dsh：

```sh
pnpm install
pnpm test          # 133 个用例，不需要启动 dsh
pnpm run check:built   # 发布前跑：确认 dist/ 与 lib/client.js 跟源码一致
```


## 扩展

- 加一条检查：在 `src/checks/`（论文）、`src/translate/checks.ts`（翻译）、`src/library/checks.ts`（文献）或 `src/research/checks.ts`（科研流程）写一个判定函数，登记进对应检查表，并在 `src/types.ts` 的 `IssueCode` 里登记 code。
- 加一个规范主题：在 `guides/` 放一个 Markdown，登记进 `src/guides.ts` 的 `GUIDE_TOPICS`。
- 加一种排版引擎：在 `src/paper/adapters.ts` 实现适配器，回答九个问题（注释、代码块、图引用、文献引用、标签、引入、切节、公式、代码块提取）。
- 加一种翻译源格式：同上，翻译复用同一批适配器。
- 加一个文献检索引擎：在 `src/literature/search.ts` 写 `parseXxx` 与 URL 拼装，扩 `LiteratureEngine` 联合类型（`src/config.ts`）与 `resolveEngine`（`src/remote/novelty.ts`）。
- 改面板：源码在 `client/panel.tsx`（React，外部依赖只允许页面基座模块表的键），`node scripts/build-client.mjs` 重新生成 `lib/client.js`；加视图就扩 `ViewId` / `VIEW_LABEL`、把页签挂进 `VIEWS_BY_TRACK`（决定属于哪个赛道）与 `MathModelPanel` 的分支，录入一律走 `askForm` 而不是 `window.prompt`；加赛道则扩 `Track` / `TRACK_LABEL` / `VIEWS_BY_TRACK` 并同步 `trackOfKind` 与 `kindOfTrack` 两个映射，`test/client.test.ts` 会核对视图集合与映射是否成对。契约由 `test/client.test.ts` 把关。
- **加一个面板直连动作要改三处**：`src/remote/index.ts` 的 `@Remote` 方法、`client/remote.ts` 的 `endpoint(...)`、以及面板里调用它的 `PanelApi` 方法。`test/remote.test.ts` 会断言前两者的端点名与参数名逐一对应，漏一处就红。
- 发布前：`pnpm run check:built`，产物与源码不一致会挡住。

## 卸载

```sh
dsh plugin --profile __PROFILE__ remove dsh-mathmodel
```

卸载只移除本层，不动项目目录里的任何文件。`.mma/`、`results/`、`library/`、`reports/` 都留在原地。

## 兼容性

| 插件版本 | dsh 版本 | 说明 |
|---|---|---|
| 0.7.x | `>=0.2.2-rc.5 <0.3.0-0` | 产物入库，安装不需要构建授权；`.mma/ideas.json`、`.mma/experiment.json` 是新文件，旧版会忽略 |
| 0.6.x、0.5.x、0.4.x、0.3.x、0.2.x、0.1.x | `>=0.2.2-rc.5 <0.3.0-0` | 安装需要 `allowBuilds` 授权构建 |

0.7.0 向后兼容：`.mma/review.json` 的轮次新增 `dimensions`/`decision`/`opinions` 等可选字段，旧文件读得出来；`reviewEnsemble=1` 可退回 0.6 的单审行为；`mma_check` 在没启动工作流时仍按旧口径推阶段。

运行时依赖均为 dsh 自带的包，没有第三方业务运行时依赖：`@deepseek-ai/cordis ~4.1.0`、`@deepseek-ai/dsh-tools`、`@deepseek-ai/dsh-error`、`@deepseek-ai/dsh-typert-protocol`、`@deepseek-ai/schemastery ~3.19.0`。客户端 descriptor 使用页面基座提供的 `zod`；宿主生成复用 `ctx.llm`，实验与图表执行复用 `ctx.shell`，文献检索用宿主的 global `fetch`（没有时给 `mathmodel/search-unavailable`，不崩）。

## 致谢

- 科研流水线的四段闭环（想法生成 → 新颖性检索 → 实验迭代 → 审稿评估）、NeurIPS 审稿表维度与 ensemble + Area Chair 元审的思路，参考 [SakanaAI/AI-Scientist](https://github.com/SakanaAI/AI-Scientist)（Apache-2.0，其 `ai_scientist/generate_ideas.py`、`perform_experiments.py`、`perform_review.py`）。本包重写为 dsh 插件形态的 TypeScript 实现，提示词按中文与建模/科研语境改写，**未复制其代码**，也不含它的 `perform_writeup` 逐节撰写环节。
- 翻译与文献两块能力的设计参考了同作者的开源项目 [RetainPDF](https://github.com/ZF3373/retain-pdf)（PDF 保留排版翻译）：语义单元翻译、数字保真、公式/代码保护、术语表与图书馆式文献管理的思想都来自它的实践，实现为插件形态的纯文本规则层，未复制其代码。

## 许可

MIT。规范文本全部原创，不包含任何赛事模板；提示词文本为本包原创改写，不含 AI-Scientist 源码。

