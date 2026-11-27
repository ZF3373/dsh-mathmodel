import { defineTool, ToolArgsError } from '@deepseek-ai/dsh-tools';
import { readProject } from '../project.js';
import { inspectProject } from '../inspect.js';
import { ISSUE_SCHEMA, STAGE_PROPERTIES, researchOptions, requireDir } from './shared.js';
const SCOPES = ['all', 'stage', 'paper', 'library', 'translate'];
export function checkTool(options) {
    return defineTool({
        name: 'mma_check',
        description: '检查数学建模或论文项目的进度与论文质量，返回带 code 的问题清单。' +
            '每写完一节、交稿前都要调用：先修 severity=error 的项，再处理 warn。只读文件，不修改任何内容。' +
            '翻译一致性用 scope="translate"，文献库核对用 scope="library"。',
        parameters: {
            projectDir: { type: 'string', required: true, description: '项目根目录的绝对路径' },
            scope: {
                type: 'string',
                enum: SCOPES,
                description: 'all=阶段产物+论文正文+文献库（默认）；stage=只看阶段产物是否齐备；paper=只查论文正文，主文件不存在会报错；' +
                    'library=只查文献库；translate=只查翻译一致性（需要先用 mma_translate 建立工作区）',
            },
        },
        output: {
            schema: {
                type: 'object',
                additionalProperties: false,
                properties: {
                    stage: {
                        type: 'object',
                        additionalProperties: false,
                        description: '当前阶段；scope=translate 时不返回',
                        properties: STAGE_PROPERTIES,
                    },
                    issues: { type: 'array', required: true, items: ISSUE_SCHEMA },
                    summary: {
                        type: 'object',
                        additionalProperties: false,
                        required: true,
                        properties: {
                            errors: { type: 'integer', required: true },
                            warnings: { type: 'integer', required: true },
                            truncated: { type: 'boolean', required: true, description: '问题数超过上限时被截断' },
                        },
                    },
                },
            },
            render: (args, value) => {
                const count = `error ${value.summary.errors} 项，warn ${value.summary.warnings} 项${value.summary.truncated ? '（已截断）' : ''}`;
                const lines = value.issues.map((issue) => {
                    const where = [issue.file, issue.line].filter((part) => part !== undefined).join(':');
                    return `[${issue.severity === 'error' ? 'E' : 'W'}] ${issue.code}${where ? ` ${where}` : ''} ${issue.message} → ${issue.hint}`;
                });
                const stage = value.stage;
                const head = args.scope === 'translate'
                    ? `翻译检查：${count}`
                    : `阶段：${stage === undefined ? '（未推导）' : stage.passed ? `${stage.current}（产物齐备）` : `${stage.current}，缺：${stage.missing.join('；')}`}\n${count}`;
                return [{ type: 'text', text: [head, ...lines].join('\n') }];
            },
        },
        async execute(args, exec) {
            const violations = requireDir(args.projectDir);
            if (violations.length > 0)
                throw new ToolArgsError(violations);
            const project = await readProject(args.projectDir, exec.signal);
            return inspectProject(args.projectDir, project, {
                scope: args.scope ?? 'all',
                valueMatchDigits: options.valueMatchDigits,
                listLimit: options.listLimit,
                maxIssues: options.maxIssues,
                untrackedMinDigits: options.untrackedMinDigits,
                reviewPassScore: options.reviewPassScore,
                research: researchOptions(options),
            }, exec.signal);
        },
    });
}
