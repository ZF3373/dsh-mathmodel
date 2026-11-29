import { readableText } from './types.js';
/**
 * AI 使用声明的自查口径：只要正文出现声明措辞就算有。只认「声明式」的说法，
 * 不认正文里恰好讨论到大语言模型——研究 LLM 的论文没有披露 AI 使用同样该报。
 */
const AI_DISCLOSURE = /(?:AI[-\s]?(?:使用|辅助|声明|assisted|assistance|usage)|(?:人工智能|生成式人工智能)\s*(?:辅助|使用)|generative\s+AI|AI[-\s]?disclosure)/i;
/**
 * 科研论文的 AI 使用披露（AI-Scientist 的许可条款把「强制披露」写进责任使用）；
 * 竞赛项目不查——美赛的 AI 使用报告 0.19.0 已在 paper-structure 规范里单独交代。
 */
export const disclosureCheck = {
    code: 'AI_DISCLOSURE_MISSING',
    severity: 'warn',
    run: (paper) => {
        if (paper.project.kind !== 'paper')
            return [];
        for (const file of paper.files) {
            if (AI_DISCLOSURE.test(readableText(file, paper.adapter)))
                return [];
        }
        return [
            {
                code: 'AI_DISCLOSURE_MISSING',
                severity: 'warn',
                file: paper.main.file,
                message: '论文没有 AI 使用声明',
                hint: '期刊与会议普遍要求披露 AI 参与度：加一节「AI 使用声明」（或写进致谢），写明用了哪些 AI 工具、用在哪些环节（润色/编码/检索），并声明作者对全部内容负责',
            },
        ];
    },
};
