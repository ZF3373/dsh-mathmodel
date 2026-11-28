import { sectionSlices } from './types.js';
/** 摘要章节的标题识别：中文「摘要」/ 英文 Abstract / 美赛 Summary Sheet。 */
const ABSTRACT_HEADING = /(?:摘\s*要|abstract|summary\s*sheet)/i;
/** 灵敏度/检验章节：骨架默认生成「模型检验与灵敏度分析」，被删或没建才落空。 */
const SENSITIVITY_HEADING = /(?:灵敏度|敏感性|模型检验|sensitivity)/i;
/**
 * 竞赛论文的章节完备性：摘要与灵敏度分析是评审的直接给分点（MathModelAgent 6verity
 * 把「章节结构完整性」列为一等检查项）。只在竞赛项目下产出；论文主文件都没加载时
 * 由 writing 阶段的缺失项负责，这里不重复报。
 */
function missingRequiredSection(paper, pattern) {
    const slices = sectionSlices(paper);
    return !slices.some((slice) => slice.heading.length > 0 && pattern.test(slice.heading));
}
export const abstractMissingCheck = {
    code: 'ABSTRACT_MISSING',
    severity: 'error',
    run: (paper) => {
        if (paper.project.kind !== 'contest')
            return [];
        if (!missingRequiredSection(paper, ABSTRACT_HEADING))
            return [];
        return [
            {
                code: 'ABSTRACT_MISSING',
                severity: 'error',
                file: paper.main.file,
                message: '竞赛论文没有摘要章节',
                hint: '摘要按「问题-方法-关键结果数值」写，评审主要按摘要给分；补一个「摘要」章节并从主文件引入',
            },
        ];
    },
};
export const sensitivityMissingCheck = {
    code: 'SENSITIVITY_MISSING',
    severity: 'warn',
    run: (paper) => {
        if (paper.project.kind !== 'contest')
            return [];
        if (!missingRequiredSection(paper, SENSITIVITY_HEADING))
            return [];
        return [
            {
                code: 'SENSITIVITY_MISSING',
                severity: 'warn',
                file: paper.main.file,
                message: '论文里没有灵敏度分析或模型检验章节',
                hint: '灵敏度分析是竞赛论文的必要内容：对关键参数做扰动（如 ±10%）报告结果变化；见 result-analysis 规范',
            },
        ];
    },
};
export const contestChecks = [abstractMissingCheck, sensitivityMissingCheck];
