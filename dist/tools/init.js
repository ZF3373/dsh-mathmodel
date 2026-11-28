import { defineTool, ToolArgsError } from '@deepseek-ai/dsh-tools';
import { initProject, paperMainName, readProject, validateInitInput } from '../project.js';
import { inspectProject } from '../inspect.js';
import { initFromProbe, probeWorkspace } from '../probe.js';
import { requireDir } from './shared.js';
/**
 * kind/title/language/engine 全部可选：缺省时由工作区探测推导。
 * 面板已提供一键初始化（点按钮直接建骨架，无问答），本工具是它的后端，
 * 供 AI 在用户要求代为初始化时使用；remote 的 init 端点复用同一 execute。
 */
export function initTool(options) {
    return defineTool({
        name: 'mma_init',
        description: '初始化一个数学建模竞赛或科研论文项目：创建目录骨架与论文章节文件，并写入 .mma/project.json。' +
            '常规路径是面板的一键初始化，不用对话；用户要 AI 代为初始化时才调用本工具。' +
            '重复调用是安全的，不覆盖已有文件，只更新配置。' +
            '四个描述参数都可省略，省略时按目录里已有的正文与文件推断。',
        parameters: {
            projectDir: { type: 'string', required: true, description: '项目根目录的绝对路径' },
            kind: {
                type: 'string',
                enum: ['contest', 'paper'],
                description: 'contest=数学建模竞赛，paper=科研论文；省略时按正文线索推断（默认 paper）',
            },
            title: { type: 'string', description: '赛题或论文标题；省略时取正文第一个标题，其次目录名' },
            language: { type: 'string', enum: ['zh', 'en'], description: '论文语言；省略时按正文字符判定' },
            engine: {
                type: 'string',
                enum: ['typst', 'latex', 'markdown'],
                description: '排版引擎。latex 指 xelatex；省略时按已有源文件判定，没有源文件时用 typst',
            },
            contest: { type: 'string', description: '赛事标识，如 cumcm、mcm-icm；kind=paper 时省略' },
            subProblems: { type: 'integer', description: '赛题的子问题数；还没分析出来就先省略' },
        },
        output: {
            schema: {
                type: 'object',
                additionalProperties: false,
                properties: {
                    projectDir: { type: 'string', required: true },
                    stage: { type: 'string', required: true, description: '当前阶段，由已有产物推导' },
                    created: { type: 'array', required: true, items: { type: 'string' }, description: '本次新建的文件，相对项目根' },
                    paperMain: { type: 'string', required: true },
                    derived: { type: 'boolean', required: true, description: 'true=有参数是探测推导出来的，不是调用方显式给的' },
                    next: { type: 'string', required: true },
                },
            },
            render: (_args, value) => [
                {
                    type: 'text',
                    text: `已在 ${value.projectDir} 初始化项目，当前阶段 ${value.stage}。${value.derived ? '（部分参数由工作区探测推导）' : ''}\n` +
                        `本次新建 ${value.created.length} 个文件：\n${value.created.map((file) => `- ${file}`).join('\n')}\n` +
                        `下一步：${value.next}`,
                },
            ],
        },
        async execute(args, exec) {
            const violations = requireDir(args.projectDir);
            const provided = {
                ...(args.kind === undefined ? {} : { kind: args.kind }),
                ...(args.title === undefined ? {} : { title: args.title }),
                ...(args.language === undefined ? {} : { language: args.language }),
                ...(args.engine === undefined ? {} : { engine: args.engine }),
                ...(args.contest === undefined ? {} : { contest: args.contest }),
                ...(args.subProblems === undefined ? {} : { subProblems: args.subProblems }),
            };
            const probe = await probeWorkspace(args.projectDir, exec.signal);
            const input = initFromProbe(probe, provided);
            const derived = Object.keys(provided).length < 4;
            violations.push(...validateInitInput(input));
            if (violations.length > 0)
                throw new ToolArgsError(violations);
            const result = await initProject(args.projectDir, input, exec.signal);
            const project = await readProject(args.projectDir, exec.signal);
            const inspected = await inspectProject(args.projectDir, project, {
                scope: 'stage',
                valueMatchDigits: options.valueMatchDigits,
                listLimit: options.listLimit,
                maxIssues: 1,
                untrackedMinDigits: options.untrackedMinDigits,
            }, exec.signal);
            return {
                projectDir: args.projectDir,
                // scope=stage 恒返回阶段；?? 只为类型收窄。
                stage: inspected.stage?.current ?? 'modeling',
                created: result.created,
                paperMain: result.config.paperMain,
                derived,
                next: initializedNextStep(project.paperMain || paperMainName(project.engine), project.kind),
            };
        },
    });
}
function initializedNextStep(paperMain, kind) {
    if (kind === 'paper') {
        return '在面板「研究」页点「生成想法」出 idea 清单，再逐条做新颖性验证；需要规范时调 mma_guide(topic="workflow")';
    }
    return `先补 ${paperMain} 的赛题分析与假设，再调 mma_guide 取 workflow、problem-analysis、modeling 三个主题的规范`;
}
