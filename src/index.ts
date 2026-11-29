import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import type { Context } from '@deepseek-ai/cordis'
import { Config } from './config.js'
import { defaultGuidesDir } from './guides.js'
import { checkTool } from './tools/check.js'
import { guideTool } from './tools/guide.js'
import { initTool } from './tools/init.js'
import { recordTool } from './tools/record.js'
import { translateTool } from './tools/translate.js'
import { glossaryTool } from './tools/glossary.js'
import { libraryTool } from './tools/library.js'
import { workflowTool } from './tools/workflow.js'
import { reviewTool } from './tools/review.js'
import { MathModelRemote } from './remote/index.js'
import type { ToolOptions } from './tools/shared.js'

export const name = 'mathmodel'
export const inject = ['tools']

export { Config }

export function apply(ctx: Context, config: Config) {
  // inject 保证 ctx.tools 在 apply 执行时已就绪；
  // 注册是副作用，插件卸载时自动注销，无需手动清理。
  const options: ToolOptions = {
    valueMatchDigits: config.valueMatchDigits,
    listLimit: config.listLimit,
    maxIssues: config.maxIssues,
    untrackedMinDigits: config.untrackedMinDigits,
    maxReviewRounds: config.maxReviewRounds,
    reviewPassScore: config.reviewPassScore,
    ideaCount: config.ideaCount,
    ideaReflections: config.ideaReflections,
    literatureEngine: config.literatureEngine,
    noveltyRounds: config.noveltyRounds,
    searchLimit: config.searchLimit,
    experimentMaxRuns: config.experimentMaxRuns,
    experimentMaxIters: config.experimentMaxIters,
    experimentTimeoutMs: config.experimentTimeoutMs,
    reviewEnsemble: config.reviewEnsemble,
    reviewReflections: config.reviewReflections,
    s2ApiKey: config.s2ApiKey,
    contestPageLimit: config.contestPageLimit,
  }
  const tools: ToolDefinition[] = [
    initTool(options),
    guideTool(defaultGuidesDir()),
    recordTool(),
    checkTool(options),
    translateTool(),
    glossaryTool(),
    libraryTool(),
    workflowTool(options),
    reviewTool(options),
  ]
  for (const tool of tools) ctx.tools.register(tool)
  ctx.plugin(MathModelRemote, { tools: Object.fromEntries(tools.map((tool) => [tool.name, tool])), options, guidesDir: defaultGuidesDir() })
}
