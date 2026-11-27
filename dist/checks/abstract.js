import { normalizeTypographic } from '../numbers.js';
import { sectionSlices } from './types.js';
/** 摘要章节的标题识别：中文「摘要」/ 英文 Abstract。 */
const ABSTRACT_HEADING = /^(?:摘\s*要|abstract)$/i;
/** 摘要里出现这些写法就说明给了具体结果，而不是「取得良好效果」。 */
const ABSTRACT_NUMBER = /\d+\.\d+|\d+(?:,\d{3})+|\d+\s*%/;
/**
 * 竞赛摘要必须带具体数值：这是评分里最直接的失分点，而模型最容易写成
 * 「精度较高、效果良好」。只在竞赛论文、且能定位摘要章节时检查。
 */
export const abstractValueCheck = {
    code: 'ABSTRACT_NO_VALUE',
    severity: 'warn',
    run: (paper) => {
        if (paper.project.kind !== 'contest')
            return [];
        const abstract = sectionSlices(paper).find((slice) => ABSTRACT_HEADING.test(slice.heading.trim()));
        if (abstract === undefined)
            return [];
        const hasNumber = abstract.body
            .split('\n')
            .map((line) => paper.adapter.stripComment(line))
            // 全角数字同样要算「摘要里有具体数值」。
            .some((line) => ABSTRACT_NUMBER.test(normalizeTypographic(line)));
        if (hasNumber)
            return [];
        const issues = [
            {
                code: 'ABSTRACT_NO_VALUE',
                severity: 'warn',
                file: abstract.file.file,
                line: abstract.bodyStart,
                message: '摘要里没有具体数值',
                hint: '在摘要写出关键结果的具体数值（误差、目标值、排名、权重），评审按摘要给分',
            },
        ];
        return issues;
    },
};
