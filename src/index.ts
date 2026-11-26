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
  }
  ctx.tools.register(initTool(options))
  ctx.tools.register(guideTool(defaultGuidesDir()))
  ctx.tools.register(recordTool())
  ctx.tools.register(checkTool(options))
  ctx.tools.register(translateTool())
  ctx.tools.register(glossaryTool())
  ctx.tools.register(libraryTool())
  ctx.tools.register(workflowTool(options))
  ctx.tools.register(reviewTool(options))
}
