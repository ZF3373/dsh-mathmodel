# 典型使用示例

示例项目在 `sample-project/`：一个 Typst 竞赛论文的最小完整样例，四个阶段全部通过，可以直接用来试工具。

```sh
# 复现示例里的全部数值
python sample-project/code/problem1.py
```

## 对话示例一：完整流程

在项目目录下启动 dsh，然后：

> 帮我做这道国赛题，题面在 `题目.pdf`，三个小问，中文，Typst 排版。

模型应当依次：

1. 调 `mma_init`：`kind="contest"`、`contest="cumcm"`、`language="zh"`、`engine="typst"`、`subProblems=3`。得到骨架，当前阶段 `modeling`。
2. 调 `mma_guide`，依次取 `workflow`、`problem-analysis`、`modeling`。
3. 写 `reports/ANALYSIS_MODELING_REPORT.md`：子问题拆解、歧义预检、模型与公式。
4. 用内置 bash 写并运行 `code/problem1.py` 等；每跑出一个关键数值就调 `mma_record`：
   ```json
   { "key": "p1.rmse", "label": "问题一 RMSE", "value": 0.1479, "source": "code/problem1.py", "subProblem": 1 }
   ```
5. 调 `mma_guide` 取 `figure`、`paper-structure`、`writing`，逐节写 `paper/sections/*.typ`。
6. 调 `mma_check`，按返回的清单先修 error、再处理 warn。
7. 用内置 bash 编译，自查版式。

## 对话示例二：只检查一篇写好的论文

> 这篇论文已经写完了，帮我查一下有没有低级错误。项目在 `__PROJECT_DIR__`，先别改任何东西。

模型应当调 `mma_init`（已有文件不会被覆盖），再调 `mma_check`。返回值形如：

```json
{
  "stage": { "current": "verify", "passed": false, "missing": ["论文检查还有 3 个 error"] },
  "issues": [
    { "code": "PLACEHOLDER", "severity": "error", "file": "paper/sections/07_validation.typ", "line": 12, "message": "正文出现「待补充」", "hint": "补上真实内容，或删掉这条占位表述" },
    { "code": "INCLUDE_MISSING", "severity": "error", "file": "paper/main.typ", "line": 3, "message": "引入的源文件不存在：sections/07_validation.typ", "hint": "路径相对当前源文件所在目录；补上这个章节文件，或从主文件里删掉这行引入" },
    { "code": "VALUE_MISSING", "severity": "error", "file": "paper/main.typ", "message": "登记值 问题一 RMSE（p1.rmse = 0.1479）没有出现在论文正文里（来源：code/problem1.py）", "hint": "在结果章节写出这个数值；确认不需要进论文就不用管" },
    { "code": "CITE_UNRESOLVED", "severity": "error", "file": "paper/sections/02_restatement.typ", "line": 4, "message": "引用的键没有定义：zhang2020（既不在文献表里，也不是文档里的标签）", "hint": "补上这条文献或标签，或把引用改成已有的键；不要引用没读过的文献" }
  ],
  "summary": { "errors": 4, "warnings": 0, "truncated": false }
}
```

`summary.errors` 比列出的多 1，是因为阶段缺项本身也计为一条 error。

## 对话示例三：只用规范

> 我要用熵权法做综合评价，帮我看看权重该怎么算、论文里怎么写。

模型调 `mma_guide(topic="modeling")` 与 `mma_guide(topic="figure")`，按返回的规范作答。

## 对话示例四：翻译一篇英文文献

> 把 `papers/attention.pdf` 翻译成中文精读版，项目在 `__PROJECT_DIR__`。先转文本再翻。

模型应当依次：

1. 用内置 bash 把 PDF 转成 Markdown（pymupdf 或 MinerU），存到 `translated/attention-src.md`；公式转成 `$...$`。
2. 调 `mma_init`（若项目未初始化；已有文件不会被覆盖）。
3. 调 `mma_translate`：`source="translated/attention-src.md"`、`target="translated/attention-zh.md"`、`targetLang="zh"`、`engine="markdown"`。返回值里有章节与段落划分。
4. 通读源文，调 `mma_glossary` 登记术语，如 `{ "term": "attention", "translation": "注意力机制" }`。
5. 按返回的段落计划逐段翻译，写进译文文件；公式、数字、引用键原样保留。
6. 每译完几节调 `mma_check(scope="translate")`，按 code 逐条修；译完再全量查一次。

典型的返回问题：

```json
{ "code": "TRANSLATE_NUMBER_CHANGED", "severity": "error", "file": "translated/attention-src.md", "line": 42, "message": "源文的数值 12.3% 没有出现在对应译文里", "hint": "翻译必须保真数值：逐字保留，或做等值换算（万/亿/billion 等）；确认译文包含这个数" }
```

## 对话示例五：整理文献库

> 把我下载的这几篇文献登记一下，之后写论文要用：`library/` 下有 5 个 PDF。

模型对每个 PDF：读首页拿题名、作者、年份、DOI，然后调 `mma_library` 登记：

```json
{ "key": "smith2024deep", "title": "Deep Learning for O.R.", "authors": ["Alice Smith", "Bob Lee"], "year": 2024, "doi": "10.1234/deep", "file": "library/smith2024deep.pdf", "status": "unread", "tags": ["优化"] }
```

读不到的元数据不编造：`doi` 确认过才填。之后写作引用一律用这里的 key；`mma_check` 会报出文献表里有、文献库里没有的键（`LIT_BIB_UNTRACKED`）。

## 常见问题的对应 code

| 现象 | 报出的 code | 怎么修 |
|---|---|---|
| 摘要只写「效果良好」，没有数字 | `ABSTRACT_NO_VALUE` | 把 RMSE、目标值、权重等具体结果写进摘要 |
| 参考文献列了十几条，正文只引了两条 | `CITE_UNUSED` | 在正文相应位置引用，或从文献表删掉没用的 |
| 某一节写了七个要点 | `LIST_HEAVY` | 改写成段落；别的节的列表不影响这一条 |
| `## 结论` 下面空着 | `SECTION_EMPTY` | 补正文，或删掉这节 |
| 章节文件被删了，主文件还在 `#include` 它 | `INCLUDE_MISSING` | 补回该章节文件，或删掉这行引入 |
| LaTeX 的 `\ref` 印出「??」 | `LABEL_UNRESOLVED` | 给图、表或公式补 `\label{...}`，或改引用键 |
| 文献库里登记的 PDF 路径不存在 | `LIT_FILE_MISSING` | 把文件放进 `library/` 或改路径 |
| bib 里的键没在文献库登记过 | `LIT_BIB_UNTRACKED` | 用 `mma_library` 登记，或删掉没核实过的引用 |
| 译文把 0.1479 写成 0.15 | `TRANSLATE_NUMBER_CHANGED` | 逐字保留数值；万/亿/billion 等值换算可以通过 |
| 译文丢了公式或代码被翻译 | `TRANSLATE_MATH_CHANGED` / `TRANSLATE_CODE_CHANGED` | 公式与代码原样粘贴，只翻周围文字 |
| 译英后还留着一整段中文 | `TRANSLATE_LEFTOVER` | 补译该段 |
| 相关系数写了 `-0.87`，登记的也是负数 | 不报（负号参与比对，`−` 与 `－` 同样识别） | — |
| 正文里写的是全角数字 `１２３．４５` | 不报（全角数字与标点先归一化成半角再扫） | — |
| 摘要写「覆盖率 95%」，登记的是 `0.95` | 不报（百分数两种口径都认） | — |
| 源文「3.2 billion」译文写「32 亿」 | 不报（量级词做数值归一后比对） | — |

## 自己试

```sh
pnpm install && pnpm test     # 含对示例项目的端到端检查
```
