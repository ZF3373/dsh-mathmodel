import { defineTool, ToolArgsError } from '@deepseek-ai/dsh-tools';
import { readProject } from '../project.js';
import { KEY_PATTERN, MAX_ENTRIES_PER_CALL, upsertEntries, validateEntryInput } from '../registry.js';
import { requireDir } from './shared.js';
export function recordTool(now = () => new Date().toISOString()) {
    return defineTool({
        name: 'mma_record',
        description: '把求解代码产出的关键数值登记到 results/registry.json，按 key 覆盖写入。' +
            '论文里要写的每个结果数值都应先在这里登记：mma_check 以登记表为准核对论文数值是否一致。',
        parameters: {
            projectDir: { type: 'string', required: true, description: '项目根目录的绝对路径' },
            entries: {
                type: 'array',
                required: true,
                description: '要登记的结果，一次可登记多项',
                items: {
                    type: 'object',
                    additionalProperties: false,
                    properties: {
                        key: { type: 'string', required: true, description: `稳定标识，匹配 ${KEY_PATTERN}，如 p1.rmse` },
                        label: { type: 'string', required: true, description: '论文里的叫法，如「问题一 RMSE」' },
                        value: { type: 'json', required: true, description: '数值；文本型结果（如选中的方案名）也可以' },
                        unit: { type: 'string', description: '单位' },
                        subProblem: { type: 'integer', description: '属于第几个子问题' },
                        source: { type: 'string', required: true, description: '产生该值的脚本，相对项目根' },
                        note: { type: 'string', description: '补充说明，如计算口径' },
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
                    total: { type: 'integer', required: true, description: '登记表总条数' },
                    keys: { type: 'array', required: true, items: { type: 'string' } },
                },
            },
            render: (_args, value) => [
                { type: 'text', text: `已登记 ${value.stored} 项，登记表共 ${value.total} 项：${value.keys.join('、')}` },
            ],
        },
        async execute(args, exec) {
            const violations = requireDir(args.projectDir);
            if (args.entries.length === 0)
                violations.push('entries 不能为空');
            if (args.entries.length > MAX_ENTRIES_PER_CALL)
                violations.push(`一次最多登记 ${MAX_ENTRIES_PER_CALL} 项`);
            const inputs = [];
            args.entries.forEach((raw, index) => {
                const entryViolations = validateEntryInput(raw, `entries[${index}]`);
                violations.push(...entryViolations);
                if (entryViolations.length > 0)
                    return;
                const entry = raw;
                inputs.push({
                    key: entry.key,
                    label: entry.label,
                    value: entry.value,
                    source: entry.source,
                    ...(typeof entry.unit === 'string' ? { unit: entry.unit } : {}),
                    ...(typeof entry.subProblem === 'number' ? { subProblem: entry.subProblem } : {}),
                    ...(typeof entry.note === 'string' ? { note: entry.note } : {}),
                });
            });
            if (violations.length > 0)
                throw new ToolArgsError(violations);
            const project = await readProject(args.projectDir, exec.signal);
            return upsertEntries(args.projectDir, project, inputs, now, exec.signal);
        },
    });
}
