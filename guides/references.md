# 引用规范

`mma_check` 会核对两个方向：正文引用的键是否都有定义（`CITE_UNRESOLVED`），文献表里的键是否都被引用过（`CITE_UNUSED`）。引用的底线是：只引用读过的文献。

## 键名

- 统一小写，用 `作者-年份-关键词` 的形式，如 `coder1994regression`。
- 正文与参考文献文件使用同一个键。`mma_check` 报 `CITE_UNRESOLVED` 时，是正文有键而文献文件里没有。

## Typst

```typst
// references.bib 里每条以 @article{key, 开头
正文引用 @coder1994regression。
#bibliography("references.bib")
```

## LaTeX

```latex
正文引用 \cite{coder1994regression}。
\bibliographystyle{plainnat}
\bibliography{references}   % 对应 references.bib
```

也可以直接用 `thebibliography` 环境与 `\bibitem{key}`。

## 引用闭环（面板一键）

写作阶段的引用按四步走，全程只碰真实文献：

1. **检索候选**：面板「检索引用候选」（流水线页「写作支撑」卡片）按检索词检索 Semantic Scholar/OpenAlex——留空时默认用绑定想法标题与项目标题。命中的文献自动登记进文献库，候选清单落 `reports/CITATION_CANDIDATES.md`（含键、作者、年份、被引数与摘要头）。
2. **只引库内键**：写作时引用候选清单里的键（`@key` / `\cite{key}`）。文献表里出现文献库里没有的键会报 `LIT_BIB_UNTRACKED`——先入库再引用。
3. **导出文献表**：面板「导出 references.bib」把文献库整表合成 BibTeX，写到论文主文件同目录的 `references.bib`，与骨架的 `#bibliography("references.bib")` / `\bibliography{references}` 直接对接；markdown 论文没有 bib 文件表，把文献列表写在末尾即可。
4. **核对**：`mma_check` 校验三个方向——正文引用的键有定义（`CITE_UNRESOLVED`）、文献表条目都被引用过（`CITE_UNUSED`）、文献表与登记一致（`LIT_BIB_UNTRACKED`）。

## 文献质量

- 优先期刊论文、正规出版的书籍与官方文档。
- 网页来源写明访问日期；预印本注明版本。
- 每条文献的作者、年份、标题、出处要与原文一致，不要凭记忆补全。
- 不为了凑数量列文献。竞赛论文通常十到二十条足够。

## 数据与代码来源

- 使用了公开数据集，在数据说明处给出名称、版本与获取方式。
- 使用或改编了他人代码，在附录注明来源与许可证。
