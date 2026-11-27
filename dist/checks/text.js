import { eachCleanLine, isChapterSlice, sectionSlices } from './types.js';
const PLACEHOLDER = /\bTODO\b|\bTBD\b|\bFIXME\b|PLACEHOLDER|待补充|待续写|待填写|待完善|待确定|示例数据|占位符|lorem ipsum|X{3,}|x{3,}/i;
const INTERNAL_LEAK = /\.mma\b|registry\.json|papers\.json|glossary\.json|workflow\.json|review\.json|ANALYSIS_MODELING_REPORT|RESULTS_REPORT|DRAWIO_REPORT|VERIFY_REPORT|LITERATURE_SURVEY|IDEA_REPORT|NOVELTY_REPORT|EXPERIMENT_REPORT|\bplan\.md|\btodo\.md|mma_(?:init|guide|record|check|translate|glossary|library|workflow|review)\b|dsh-mathmodel/i;
/** 空章节判定时忽略的行：引用、标签、include、input。 */
const STRUCTURAL_ONLY = /^\s*(?:#include|\\input\b|\\label\b|<[^>]+>\s*$)/;
/** 一节的正文长度：去掉注释、结构行与空白后的字符数。 */
function sectionBodyLength(body, paper) {
    return body
        .split('\n')
        .map((line) => paper.adapter.stripComment(line))
        .filter((line) => !STRUCTURAL_ONLY.test(line))
        .join('')
        .replace(/\s+/g, '').length;
}
function textIssues(paper, code, pattern, hint) {
    const issues = [];
    for (const file of paper.files) {
        eachCleanLine(file, paper.adapter, (line, lineNo) => {
            const match = pattern.exec(line);
            if (!match)
                return;
            issues.push({
                code,
                severity: 'error',
                file: file.file,
                line: lineNo,
                message: `正文出现「${match[0]}」`,
                hint,
            });
        });
    }
    return issues;
}
export const placeholderCheck = {
    code: 'PLACEHOLDER',
    severity: 'error',
    run: (paper) => textIssues(paper, 'PLACEHOLDER', PLACEHOLDER, '补上真实内容，或删掉这条占位表述'),
};
export const internalLeakCheck = {
    code: 'INTERNAL_LEAK',
    severity: 'error',
    run: (paper) => textIssues(paper, 'INTERNAL_LEAK', INTERNAL_LEAK, '论文读者不应看到工作流内部文件与工具名，改成正式表述'),
};
export const listHeavyCheck = {
    code: 'LIST_HEAVY',
    severity: 'warn',
    run: (paper) => sectionSlices(paper).flatMap((slice) => {
        if (!isChapterSlice(slice, paper))
            return [];
        const count = paper.adapter.listItems(paper.adapter.maskCode(slice.body));
        const limit = paper.options.listLimit;
        if (count <= limit)
            return [];
        const where = slice.heading ? `「${slice.heading}」` : slice.file.file;
        return [
            {
                code: 'LIST_HEAVY',
                severity: 'warn',
                file: slice.file.file,
                line: slice.bodyStart,
                message: `${where}有 ${count} 个列表项，超过单节上限 ${limit}`,
                hint: '竞赛与科研论文以段落论述为主，把列表改写成连贯的段落',
            },
        ];
    }),
};
export const sectionEmptyCheck = {
    code: 'SECTION_EMPTY',
    severity: 'warn',
    run: (paper) => sectionSlices(paper).flatMap((slice) => {
        if (!isChapterSlice(slice, paper))
            return [];
        if (sectionBodyLength(slice.body, paper) >= 10)
            return [];
        return [
            {
                code: 'SECTION_EMPTY',
                severity: 'warn',
                file: slice.file.file,
                line: slice.heading ? Math.max(1, slice.bodyStart - 1) : slice.bodyStart,
                message: slice.heading ? `章节「${slice.heading}」只有标题，没有正文` : '这一块只有标题，没有正文',
                hint: '写出这一节的内容；确实不需要就删掉该文件并从主文件移除引用',
            },
        ];
    }),
};
export const textChecks = [placeholderCheck, internalLeakCheck, listHeavyCheck, sectionEmptyCheck];
/** 供 hasSectionBody 复用的判定：至少有一节写出了正文。 */
export function hasAnyBody(paper) {
    return sectionSlices(paper).some((slice) => isChapterSlice(slice, paper) && sectionBodyLength(slice.body, paper) >= 10);
}
