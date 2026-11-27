import { defineTool, ToolArgsError } from '@deepseek-ai/dsh-tools';
import { GLOSSARY_FILE, MAX_TERMS_PER_CALL, upsertTerms, validateTermInput } from '../glossary.js';
import { requireDir } from './shared.js';
export function glossaryTool(now = () => new Date().toISOString()) {
    return defineTool({
        name: 'mma_glossary',
        description: '登记翻译术语表（源文术语 → 规定译法），按 term 覆盖写入，存放在 ' + GLOSSARY_FILE + '。' +
            '开始翻译前先把全文高频术语登记齐；mma_check(scope="translate") 会核对译文是否用了规定译法，' +
            'mma_translate 的翻译计划也会把本节命中的术语带出来。',
        parameters: {
            projectDir: { type: 'string', required: true, description: '项目根目录的绝对路径' },
            entries: {
                type: 'array',
                required: true,
                description: '要登记的术语，一次可登记多项',
                items: {
                    type: 'object',
                    additionalProperties: false,
                    properties: {
                        term: { type: 'string', required: true, description: '源文里的术语，如「马尔可夫链」或 Markov chain' },
                        translation: { type: 'string', required: true, description: '译文里必须使用的译法' },
                        note: { type: 'string', description: '补充说明，如适用语境' },
                    },
                },
            },
        },
        output: {
            schema: {
                type: 'object',
                additionalProperties: false,
                properties: {
                    stored: { type: 'integer', required: true, description: '本次登记的条数' },
                    total: { type: 'integer', required: true, description: '术语表总条数' },
                    terms: { type: 'array', required: true, items: { type: 'string' } },
                },
            },
            render: (_args, value) => [
                { type: 'text', text: `已登记 ${value.stored} 条术语，术语表共 ${value.total} 条：${value.terms.join('、')}` },
            ],
        },
        async execute(args, exec) {
            const violations = requireDir(args.projectDir);
            if (args.entries.length === 0)
                violations.push('entries 不能为空');
            if (args.entries.length > MAX_TERMS_PER_CALL)
                violations.push(`一次最多登记 ${MAX_TERMS_PER_CALL} 条`);
            const inputs = [];
            args.entries.forEach((raw, index) => {
                const entryViolations = validateTermInput(raw, `entries[${index}]`);
                violations.push(...entryViolations);
                if (entryViolations.length > 0)
                    return;
                const entry = raw;
                inputs.push({
                    term: entry.term,
                    translation: entry.translation,
                    ...(typeof entry.note === 'string' ? { note: entry.note } : {}),
                });
            });
            if (violations.length > 0)
                throw new ToolArgsError(violations);
            return upsertTerms(args.projectDir, inputs, now, exec.signal);
        },
    });
}
