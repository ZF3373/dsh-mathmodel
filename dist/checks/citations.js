import { readableText } from './types.js';
/**
 * 正文引用的键必须在文献表或标签里定义。Typst 的 `@key` 既可能指向文献，
 * 也可能指向图表的 `<label>`，所以两者都算数；LaTeX 的 \cite 只对文献。
 */
export const citationCheck = {
    code: 'CITE_UNRESOLVED',
    severity: 'error',
    run: async (paper) => {
        const defined = new Set([
            ...(await paper.adapter.definedCitationKeys(paper.files, paper.main)),
            ...paper.adapter.definedLabelKeys(paper.files),
        ]);
        const issues = [];
        const reported = new Set();
        for (const file of paper.files) {
            for (const ref of paper.adapter.citations(readableText(file, paper.adapter))) {
                for (const key of ref.keys) {
                    if (defined.has(key) || reported.has(`${file.file}:${key}`))
                        continue;
                    reported.add(`${file.file}:${key}`);
                    issues.push({
                        code: 'CITE_UNRESOLVED',
                        severity: 'error',
                        file: file.file,
                        line: ref.line,
                        message: `引用的键没有定义：${key}（既不在文献表里，也不是文档里的标签）`,
                        hint: '补上这条文献或标签，或把引用改成已有的键；不要引用没读过的文献',
                    });
                }
            }
        }
        return issues;
    },
};
/** 文献表里定义了、正文一次都没引用的键。标签不算文献，不在这里判。 */
export const unusedCitationCheck = {
    code: 'CITE_UNUSED',
    severity: 'warn',
    run: async (paper) => {
        const defined = await paper.adapter.definedCitationKeys(paper.files, paper.main);
        if (defined.size === 0)
            return [];
        const used = new Set();
        for (const file of paper.files) {
            for (const ref of paper.adapter.citations(readableText(file, paper.adapter))) {
                for (const key of ref.keys)
                    used.add(key);
            }
        }
        const issues = [];
        for (const key of [...defined].sort()) {
            if (used.has(key))
                continue;
            issues.push({
                code: 'CITE_UNUSED',
                severity: 'warn',
                file: paper.main.file,
                message: `文献表里的 ${key} 没有被正文引用`,
                hint: '在正文相应位置引用它，或从文献表删掉；列了不引的文献会被视为凑数',
            });
        }
        return issues;
    },
};
