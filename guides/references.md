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

## 文献质量

- 优先期刊论文、正规出版的书籍与官方文档。
- 网页来源写明访问日期；预印本注明版本。
- 每条文献的作者、年份、标题、出处要与原文一致，不要凭记忆补全。
- 不为了凑数量列文献。竞赛论文通常十到二十条足够。

## 数据与代码来源

- 使用了公开数据集，在数据说明处给出名称、版本与获取方式。
- 使用或改编了他人代码，在附录注明来源与许可证。
