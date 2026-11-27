import { defineTool, ToolArgsError } from '@deepseek-ai/dsh-tools';
import { readProject } from '../project.js';
import { inspectPaper } from '../inspect.js';
import { readReview, sortedRounds, upsertRound, validateRoundInput } from '../review/state.js';
import { runReviewChecks } from '../review/checks.js';
import { ISSUE_SCHEMA, requireDir } from './shared.js';
const ACTIONS = ['record', 'status'];
const ROUND_SCHEMA = {
    type: 'object',
    additionalProperties: false,
    properties: {
        round: { type: 'integer', required: true },
        reviewer: { type: 'string', required: true, description: '评审者模型名' },
        executor: { type: 'string', required: true, description: '执行者模型名' },
        score: { type: 'integer', required: true, description: '0–100' },
        issues: {
            type: 'array',
            required: true,
            items: {
                type: 'object',
                additionalProperties: false,
                properties: {
                    severity: { type: 'string', enum: ['error', 'warn'], required: true },
                    message: { type: 'string', required: true },
                },
            },
        },
        summary: { type: 'string' },
        reviewedAt: { type: 'string', required: true, description: 'ISO 8601' },
    },
};
export function reviewTool(options) {
    return defineTool({
        name: 'mma_review',
        description: '跨模型对抗审稿循环：record 登记一轮审稿（评审者必须与执行者是不同模型），status 查看轮次、评分趋势与问题。' +
            '审稿前先取 mma_guide(topic="review") 的 rubric；评审者在宿主里切换到另一路模型担任。' +
            `最多 ${options.maxReviewRounds} 轮，最新评分达到 ${options.reviewPassScore} 才算通过。评分未达标就按 issues 修改后再审。`,
        parameters: {
            projectDir: { type: 'string', required: true, description: '项目根目录的绝对路径' },
            action: {
                type: 'string',
                enum: ACTIONS,
                description: 'record=登记一轮审稿（默认 status 只查看）；status=查看轮次与趋势',
            },
            round: { type: 'integer', description: '仅 record 用：轮次序号，1 起；同一轮重复登记按覆盖处理' },
            reviewer: { type: 'string', description: '仅 record 用：担任评审者的模型名，必须与 executor 不同' },
            executor: { type: 'string', description: '仅 record 用：写论文/跑实验的执行者模型名' },
            score: { type: 'integer', description: '仅 record 用：本轮总评分，0–100 整数，按 rubric 各维度加总' },
            issues: {
                type: 'array',
                description: '仅 record 用：评审者列出的问题清单',
                items: {
                    type: 'object',
                    additionalProperties: false,
                    properties: {
                        severity: { type: 'string', enum: ['error', 'warn'], required: true, description: 'error 必须修；warn 建议处理' },
                        message: { type: 'string', required: true, description: '问题描述与位置' },
                    },
                },
            },
            summary: { type: 'string', description: '仅 record 用：评审者总评（可选）' },
        },
        output: {
            schema: {
                type: 'object',
                additionalProperties: false,
                properties: {
                    rounds: { type: 'array', required: true, items: ROUND_SCHEMA },
                    passed: { type: 'boolean', required: true, description: '最新一轮评分是否达标' },
                    passScore: { type: 'integer', required: true },
                    maxRounds: { type: 'integer', required: true },
                    issues: { type: 'array', required: true, items: ISSUE_SCHEMA, description: 'REVIEW_SCORE_DROP / REVIEW_STALE' },
                    next: { type: 'string', required: true },
                },
            },
            render: (_args, value) => {
                const lines = value.rounds.map((round) => `第 ${round.round} 轮：${round.score} 分（评审 ${round.reviewer} / 执行 ${round.executor}，${round.reviewedAt}）`);
                const problems = value.issues.map((issue) => `[${issue.severity === 'error' ? 'E' : 'W'}] ${issue.code} ${issue.message} → ${issue.hint}`);
                const head = value.rounds.length === 0
                    ? '还没有审稿轮次'
                    : `审稿 ${value.rounds.length}/${value.maxRounds} 轮，${value.passed ? `已达标（≥${value.passScore}）` : `未达标（需 ≥${value.passScore}）`}`;
                return [{ type: 'text', text: [head, ...lines, ...problems, `下一步：${value.next}`].join('\n') }];
            },
        },
        async execute(args, exec) {
            const violations = requireDir(args.projectDir);
            if (violations.length > 0)
                throw new ToolArgsError(violations);
            const project = await readProject(args.projectDir, exec.signal);
            const action = args.action ?? 'status';
            let state = await readReview(args.projectDir, exec.signal);
            if (action === 'record') {
                if (typeof args.round !== 'number' ||
                    typeof args.reviewer !== 'string' ||
                    typeof args.executor !== 'string' ||
                    typeof args.score !== 'number') {
                    throw new ToolArgsError(['record 需要 round、reviewer、executor、score 四个参数']);
                }
                const input = {
                    round: args.round,
                    reviewer: args.reviewer,
                    executor: args.executor,
                    score: args.score,
                    ...(args.issues !== undefined ? { issues: args.issues } : {}),
                    ...(args.summary !== undefined ? { summary: args.summary } : {}),
                };
                const roundViolations = validateRoundInput(input, options.maxReviewRounds, 'round');
                if (roundViolations.length > 0)
                    throw new ToolArgsError(roundViolations);
                const round = {
                    round: args.round,
                    reviewer: args.reviewer.trim(),
                    executor: args.executor.trim(),
                    score: args.score,
                    issues: args.issues ?? [],
                    reviewedAt: new Date().toISOString(),
                };
                if (args.summary !== undefined)
                    round.summary = args.summary;
                state = await upsertRound(args.projectDir, round, exec.signal);
            }
            const inspected = await inspectPaper(args.projectDir, project, { valueMatchDigits: options.valueMatchDigits, listLimit: options.listLimit, untrackedMinDigits: options.untrackedMinDigits }, exec.signal);
            const issues = runReviewChecks(state, inspected.facts.paperModifiedAt);
            const rounds = sortedRounds(state);
            const latest = rounds[rounds.length - 1];
            const passed = latest !== undefined && latest.score >= options.reviewPassScore;
            const stale = issues.some((issue) => issue.code === 'REVIEW_STALE');
            let next;
            if (latest === undefined) {
                next =
                    '发起第一轮对抗审稿：取 mma_guide(topic="review") 的 rubric，在宿主里切换到与执行者不同的模型担任评审者，' +
                        '逐维度打分并列问题，然后 mma_review(action="record") 登记';
            }
            else if (!passed && rounds.length >= options.maxReviewRounds) {
                next =
                    `已达轮数上限（${options.maxReviewRounds}）仍未达标：按最新 issues 全面修改论文并用 mma_check 复核；` +
                        '确需继续审稿时在 profile 配置里调大 maxReviewRounds';
            }
            else if (!passed) {
                next = '评分未达标：切回执行者模型，按本轮 issues 逐条补实验/改论文，再发起下一轮跨模型审稿';
            }
            else if (stale) {
                next = '评分已达标但论文在审稿后被改动：再发起一轮审稿确认，登记后工作流的 review 步骤才齐备';
            }
            else {
                next = '审稿通过：回到 mma_workflow 完成提交拍板，然后编译 PDF、整理提交材料';
            }
            return { rounds, passed, passScore: options.reviewPassScore, maxRounds: options.maxReviewRounds, issues, next };
        },
    });
}
