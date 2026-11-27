import { readableText } from './types.js';
/**
 * 正文引用的标签必须存在：LaTeX 里 `\ref` 找不到 `\label` 会印出「??」。
 * 只查引擎用独立语法引用标签的情况（LaTeX 的 \ref 系列）；Typst 的 `@key`
 * 与文献引用同形，由 CITE_UNRESOLVED 按「文献键 ∪ 标签」判定。
 */
export const labelRefCheck = {
    code: 'LABEL_UNRESOLVED',
    severity: 'error',
    run: (paper) => {
        const defined = paper.adapter.definedLabelKeys(paper.files);
        const issues = [];
        const reported = new Set();
        for (const file of paper.files) {
            for (const ref of paper.adapter.labelRefs(readableText(file, paper.adapter))) {
                for (const key of ref.keys) {
                    if (defined.has(key) || reported.has(`${file.file}:${key}`))
                        continue;
                    reported.add(`${file.file}:${key}`);
                    issues.push({
                        code: 'LABEL_UNRESOLVED',
                        severity: 'error',
                        file: file.file,
                        line: ref.line,
                        message: `引用的标签没有定义：${key}`,
                        hint: '给对应的图、表或公式补上 \\label{...}，或把引用改成已有的标签',
                    });
                }
            }
        }
        return issues;
    },
};
