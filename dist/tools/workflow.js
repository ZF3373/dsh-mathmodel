import { defineTool, ToolArgsError } from '@deepseek-ai/dsh-tools';
import { MMA_ERROR_CODES, MathModelError } from '../errors.js';
import { readProject } from '../project.js';
import { inspectPaper } from '../inspect.js';
import { readReview } from '../review/state.js';
import { evaluateSteps } from '../workflow/steps.js';
import { appendDecision, buildTimeline, defaultTemplate, readWorkflow, startWorkflow } from '../workflow/state.js';
import { requireDir } from './shared.js';
const ACTIONS = ['start', 'status', 'approve'];
const TEMPLATES = ['contest', 'research'];
const DECISION_SCHEMA = {
    type: 'object',
    additionalProperties: false,
    properties: {
        step: { type: 'string', required: true },
        decision: { type: 'string', enum: ['approve', 'revise'], required: true },
        comment: { type: 'string', description: 'revise 时用户的修改意见' },
        at: { type: 'string', required: true, description: 'ISO 8601' },
    },
};
const STEP_SCHEMA = {
    type: 'object',
    additionalProperties: false,
    properties: {
        step: { type: 'string', required: true },
        title: { type: 'string', required: true },
        status: {
            type: 'string',
            enum: ['done', 'active', 'awaiting-approval', 'pending'],
            required: true,
            description: 'done=完成；active=正在补齐产物；awaiting-approval=等用户拍板；pending=未开始',
        },
        gate: { type: 'boolean', required: true, description: '是否审批门（关键处停下来等用户确认）' },
        missing: { type: 'array', required: true, items: { type: 'string' }, description: '缺少的产物' },
        decision: DECISION_SCHEMA,
    },
};
async function timelineFor(root, project, state, options, signal) {
    const inspected = await inspectPaper(root, project, { valueMatchDigits: options.valueMatchDigits, listLimit: options.listLimit, untrackedMinDigits: options.untrackedMinDigits }, signal);
    const review = state.template === 'research' ? await readReview(root, signal) : null;
    const steps = await evaluateSteps(root, project, inspected.facts, state.template, review, options.reviewPassScore, signal);
    return buildTimeline(state.template, steps, state);
}
export function workflowTool(options) {
    return defineTool({
        name: 'mma_workflow',
        description: '工作流流水线：start 启动（contest 竞赛四步 / research 科研六步），status 查看步骤时间线，approve 记录用户拍板。' +
            '审批门处必须停下来向用户汇报并等表态：用户明确同意后才调用 approve(decision="approve")；要改则 decision="revise" 并把用户意见原样写进 comment。' +
            '每完成一个步骤、每次拍板后都调用 status 看下一步。',
        parameters: {
            projectDir: { type: 'string', required: true, description: '项目根目录的绝对路径' },
            action: {
                type: 'string',
                enum: ACTIONS,
                description: 'start=启动工作流（幂等）；status=查看时间线（默认）；approve=记录用户对当前审批门的决定',
            },
            template: {
                type: 'string',
                enum: TEMPLATES,
                description: '仅 start 用：contest=竞赛（要求 kind=contest），research=科研主线（要求 kind=paper）；缺省按项目 kind 推导',
            },
            step: { type: 'string', description: '仅 approve 用：要拍板的步骤 id；缺省为当前等待拍板的步骤，传错会被拒绝' },
            decision: {
                type: 'string',
                enum: ['approve', 'revise'],
                description: '仅 approve 用：approve=用户同意通过（默认）；revise=用户要求修改，必须带 comment',
            },
            comment: { type: 'string', description: '仅 decision="revise" 用：用户的修改意见，原样记录，不要转述或概括' },
        },
        output: {
            schema: {
                type: 'object',
                additionalProperties: false,
                properties: {
                    template: { type: 'string', enum: TEMPLATES, required: true },
                    started: { type: 'boolean', required: true },
                    complete: { type: 'boolean', required: true, description: '全部步骤完成' },
                    current: { type: 'string', description: '第一个未完成的步骤；complete 时不返回' },
                    steps: { type: 'array', required: true, items: STEP_SCHEMA },
                    next: { type: 'string', required: true, description: '下一步做什么' },
                },
            },
            render: (_args, value) => {
                const mark = { done: '✓', active: '▶', 'awaiting-approval': '⏸', pending: '·' };
                const lines = value.steps.map((step) => {
                    const gate = step.gate ? '〔门〕' : '';
                    const missing = step.missing.length > 0 ? ` 缺：${step.missing.join('；')}` : '';
                    const comment = step.decision?.comment ? ` 用户意见：${step.decision.comment}` : '';
                    return `${mark[step.status]} ${step.title}${gate}（${step.status}）${missing}${comment}`;
                });
                return [
                    {
                        type: 'text',
                        text: [`工作流 ${value.template}${value.complete ? '：已完成' : ''}`, ...lines, `下一步：${value.next}`].join('\n'),
                    },
                ];
            },
        },
        async execute(args, exec) {
            const violations = requireDir(args.projectDir);
            if (violations.length > 0)
                throw new ToolArgsError(violations);
            const project = await readProject(args.projectDir, exec.signal);
            const action = args.action ?? 'status';
            let state = await readWorkflow(args.projectDir, exec.signal);
            if (action === 'start') {
                const template = args.template ?? defaultTemplate(project.kind);
                const mismatch = [];
                if (template === 'contest' && project.kind !== 'contest')
                    mismatch.push('contest 模板要求项目 kind=contest');
                if (template === 'research' && project.kind !== 'paper')
                    mismatch.push('research 模板要求项目 kind=paper');
                if (state !== null && state.template !== template) {
                    mismatch.push(`工作流已以 ${state.template} 模板启动，不能换成 ${template}；如需换模板请另起项目`);
                }
                if (mismatch.length > 0)
                    throw new ToolArgsError(mismatch);
                state = await startWorkflow(args.projectDir, template, () => new Date().toISOString(), exec.signal);
            }
            else {
                if (state === null) {
                    throw new MathModelError(MMA_ERROR_CODES.NO_WORKFLOW, '工作流未启动：先调用 mma_workflow(action="start") 选择模板');
                }
                if (action === 'approve') {
                    const timeline = await timelineFor(args.projectDir, project, state, options, exec.signal);
                    const awaiting = timeline.steps.find((step) => step.status === 'awaiting-approval');
                    if (awaiting === undefined) {
                        throw new ToolArgsError(['当前没有等待拍板的步骤：先把当前步骤的产物补齐，产物齐了审批门才会停住']);
                    }
                    const approveViolations = [];
                    if (args.step !== undefined && args.step !== awaiting.step) {
                        approveViolations.push(`step 必须是当前等待拍板的步骤 ${awaiting.step}（${awaiting.title}）`);
                    }
                    const decision = args.decision ?? 'approve';
                    if (decision === 'revise' && (args.comment === undefined || args.comment.trim().length === 0)) {
                        approveViolations.push('decision="revise" 必须带 comment，原样记录用户的修改意见');
                    }
                    if (approveViolations.length > 0)
                        throw new ToolArgsError(approveViolations);
                    const entry = { step: awaiting.step, decision, at: new Date().toISOString() };
                    if (decision === 'revise' && args.comment !== undefined)
                        entry.comment = args.comment.trim();
                    state = await appendDecision(args.projectDir, state, entry, exec.signal);
                }
            }
            return timelineFor(args.projectDir, project, state, options, exec.signal);
        },
    });
}
