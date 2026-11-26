import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { defineTool, ToolArgsError } from '@deepseek-ai/dsh-tools'
import { initProject, readProject, validateInitInput, type InitInput } from '../project.js'
import { inspectProject } from '../inspect.js'
import { requireDir, type ToolOptions } from './shared.js'

export function initTool(options: ToolOptions): ToolDefinition {
  return defineTool({
    name: 'mma_init',
    description:
      '初始化一个数学建模竞赛或科研论文项目：创建目录骨架与论文章节文件，并写入 .mma/project.json。' +
      '开始一个新题目时调用；重复调用是安全的，不覆盖已有文件，只更新配置。',
    parameters: {
      projectDir: { type: 'string', required: true, description: '项目根目录的绝对路径' },
      kind: {
        type: 'string',
        enum: ['contest', 'paper'],
        required: true,
        description: 'contest=数学建模竞赛，paper=科研论文',
      },
      title: { type: 'string', required: true, description: '赛题或论文标题' },
      language: { type: 'string', enum: ['zh', 'en'], required: true, description: '论文语言' },
      engine: {
        type: 'string',
        enum: ['typst', 'latex', 'markdown'],
        required: true,
        description: '排版引擎。latex 指 xelatex；只是草稿或没有排版要求时用 markdown',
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
          next: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [
        {
          type: 'text',
          text:
            `已在 ${value.projectDir} 初始化项目，当前阶段 ${value.stage}。\n` +
            `本次新建 ${value.created.length} 个文件：\n${value.created.map((file) => `- ${file}`).join('\n')}\n` +
            `下一步：${value.next}`,
        },
      ],
    },
    async execute(args, exec) {
      const input: InitInput = {
        kind: args.kind,
        title: args.title,
        language: args.language,
        engine: args.engine,
        ...(args.contest !== undefined ? { contest: args.contest } : {}),
        ...(args.subProblems !== undefined ? { subProblems: args.subProblems } : {}),
      }
      const violations = [...requireDir(args.projectDir), ...validateInitInput(input)]
      if (violations.length > 0) throw new ToolArgsError(violations)

      const result = await initProject(args.projectDir, input, exec.signal)
      const project = await readProject(args.projectDir, exec.signal)
      const inspected = await inspectProject(
        args.projectDir,
        project,
        {
          scope: 'stage',
          valueMatchDigits: options.valueMatchDigits,
          listLimit: options.listLimit,
          maxIssues: 1,
          untrackedMinDigits: options.untrackedMinDigits,
        },
        exec.signal,
      )
      return {
        projectDir: args.projectDir,
        // scope=stage 恒返回阶段；?? 只为类型收窄。
        stage: inspected.stage?.current ?? 'modeling',
        created: result.created,
        paperMain: result.config.paperMain,
        next: '用 mma_guide 取 workflow、problem-analysis、modeling 三个主题的规范，然后开始分析赛题',
      }
    },
  })
}
