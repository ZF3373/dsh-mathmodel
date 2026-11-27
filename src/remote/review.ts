import type { Context } from '@deepseek-ai/cordis'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { MMA_ERROR_CODES, MathModelError } from '../errors.js'
import { defaultGuidesDir, readGuide } from '../guides.js'
import { loadPaper } from '../inspect.js'
import { readProject } from '../project.js'
import { latestRound, readReview, upsertRound, validateRoundInput, type RoundInput } from '../review/state.js'
import type { ReviewRound } from '../types.js'
import type { ToolOptions } from '../tools/shared.js'
import { generateText, parseJsonObject } from './generation.js'

export async function runReview(
  ctx: Context,
  projectDir: string,
  round: number,
  executor: string,
  options: ToolOptions,
  guidesDir: string | undefined,
  signal?: AbortSignal,
) {
  if (!Number.isInteger(round) || round < 1 || round > options.maxReviewRounds) {
    throw new RemoteError('mathmodel/invalid-args', `round 必须是 1 到 ${options.maxReviewRounds} 的整数`, {
      violations: [`round 必须是 1 到 ${options.maxReviewRounds} 的整数`],
    })
  }
  const project = await readProject(projectDir, signal)
  const paper = await loadPaper(projectDir, project, signal)
  if (paper === null) throw new MathModelError(MMA_ERROR_CODES.PAPER_MAIN_MISSING, '论文主文件不存在，无法审稿')
  const existing = await readReview(projectDir, signal)
  const latest = latestRound(existing)
  if (latest !== undefined && round <= latest.round) {
    throw new RemoteError('mathmodel/invalid-args', `新一轮审稿必须大于当前第 ${latest.round} 轮`, {
      violations: [`round 必须大于 ${latest.round}`],
    })
  }

  const rubric = await readGuide('review', guidesDir ?? defaultGuidesDir(), signal)
  const paperText = paper.files.map((file) => `\n===== ${file.file} =====\n${file.text}`).join('\n').slice(0, 120_000)
  const system =
    '你是严格的跨模型学术审稿人。只输出一个 JSON 对象，字段为 score(0-100 整数)、issues(数组，元素含 severity=error|warn 与 message)、summary(字符串)。' +
    '不要 Markdown 围栏，不要评论。必须按给定 rubric 评分，问题要具体到章节或论证。'
  const user = `评审者模型：当前宿主模型\n执行者模型：${executor}\n\nRubric：\n${rubric}\n\n论文：\n${paperText}`
  const generated = await generateText(ctx, system, user, signal)
  const value = parseJsonObject(generated.text)
  const input: RoundInput = {
    round,
    reviewer: generated.model,
    executor,
    score: value.score as number,
    ...(value.issues === undefined ? {} : { issues: value.issues as RoundInput['issues'] }),
    ...(value.summary === undefined ? {} : { summary: value.summary as string }),
  }
  const violations = validateRoundInput(input, options.maxReviewRounds, 'round')
  if (violations.length > 0) {
    throw new RemoteError('mathmodel/invalid-args', `模型审稿结果不合法：${violations.join('；')}`, { violations })
  }
  const reviewRound: ReviewRound = {
    round,
    reviewer: generated.model,
    executor: executor.trim(),
    score: input.score,
    issues: input.issues ?? [],
    reviewedAt: new Date().toISOString(),
    ...(input.summary === undefined ? {} : { summary: input.summary }),
  }
  const state = await upsertRound(projectDir, reviewRound, signal)
  return { round: reviewRound, state, passed: reviewRound.score >= options.reviewPassScore, passScore: options.reviewPassScore }
}
