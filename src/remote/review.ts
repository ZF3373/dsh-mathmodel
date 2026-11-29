import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { MMA_ERROR_CODES, MathModelError } from '../errors.js'
import { defaultGuidesDir, readGuide } from '../guides.js'
import { loadPaper } from '../inspect.js'
import { readProject } from '../project.js'
import { latestRound, readReview, upsertRound, validateRoundInput, type RoundInput } from '../review/state.js'
import { averageDimensions, issuesFromOpinion, mergeLists, opinionFrom, scoreFromOverall } from '../review/ensemble.js'
import {
  META_REVIEW_PROMPT,
  META_REVIEWER_SYSTEM,
  REVIEW_DIMENSION_FORM,
  REVIEWER_SYSTEM_LENIENT,
  REVIEWER_SYSTEM_STRICT,
  REVIEW_FIX_PROMPT,
  REVIEW_REFLECTION_PROMPT,
} from '../review/prompts.js'
import { asString, headText } from '../parse.js'
import type { ReviewOpinion, ReviewRound } from '../types.js'
import type { ToolOptions } from '../tools/shared.js'
import { researchOptions } from '../tools/shared.js'
import { extractJsonObject, generateConversation, saysDone, type GenerationMessage } from './generation.js'
import { writeWorkspaceText } from './files.js'

const MAX_PAPER_CHARS = 120_000
const MAX_REVIEW_CHARS = 4000

function paperText(files: Array<{ file: string; text: string }>): string {
  return files.map((entry) => `\n===== ${entry.file} =====\n${entry.text}`).join('\n').slice(0, MAX_PAPER_CHARS)
}

function reviewPrompt(rubric: string, paper: string): string {
  return [
    rubric.trim().length === 0 ? '' : `项目自带的评审规范（维度定义与下方的表单一致）：\n${rubric}`,
    REVIEW_DIMENSION_FORM,
    `待审论文：\n\n${paper}`,
  ]
    .filter((block) => block.length > 0)
    .join('\n\n')
}

/**
 * 一路独立审稿。
 * 人设分严/宽两档制造立场分歧——宿主的流式接口不暴露温度，靠人设代替 AI-Scientist 的 temperature 多样性。
 */
async function oneOpinion(ctx: Context, rubric: string, paper: string, strict: boolean, signal?: AbortSignal): Promise<ReviewOpinion> {
  const outcome = await generateConversation(
    ctx,
    strict ? REVIEWER_SYSTEM_STRICT : REVIEWER_SYSTEM_LENIENT,
    [{ role: 'user', text: reviewPrompt(rubric, paper) }],
    signal,
  )
  return opinionFrom(extractJsonObject(outcome.text), outcome.model)
}

function personaStrict(index: number): boolean {
  return index % 2 === 0
}

/**
 * Area Chair 元审：先合并 N 份意见（数值维度取均值），再按 AI-Scientist 的反思循环精炼，
 * 模型写 "I am done" 即提前收敛。
 */
async function metaReview(
  ctx: Context,
  rubric: string,
  paper: string,
  opinions: ReviewOpinion[],
  reflections: number,
  signal?: AbortSignal,
): Promise<{ meta: ReviewOpinion; rounds: number }> {
  const system = META_REVIEWER_SYSTEM.replace('{reviewer_count}', String(opinions.length))
  const reviewBlock = opinions
    .map((opinion, index) => `审稿 ${index + 1}/${String(opinions.length)}:\n${JSON.stringify(reviewShape(opinion), null, 2)}`)
    .join('\n\n')
  const messages: GenerationMessage[] = [
    { role: 'user', text: [rubric.trim().length === 0 ? '' : `评审规范：\n${rubric}`, META_REVIEW_PROMPT.replace('{reviewer_count}', String(opinions.length)).replace('{reviews}', reviewBlock)].filter(Boolean).join('\n\n') },
  ]
  const first = await generateConversation(ctx, system, messages, signal)
  let meta = { ...opinionFrom(extractJsonObject(first.text), first.model), dimensions: averageDimensions(opinions) }
  let rounds = 1
  let lastText = first.text
  for (let round = 2; round <= Math.max(1, reflections); round += 1) {
    messages.push({ role: 'assistant', text: lastText })
    messages.push({ role: 'user', text: REVIEW_REFLECTION_PROMPT.replace('{current_round}', String(round)).replaceAll('{num_reflections}', String(reflections)) })
    const refined = await generateConversation(ctx, system, messages, signal)
    lastText = refined.text
    meta = { ...opinionFrom(extractJsonObject(refined.text), refined.model), dimensions: averageDimensions(opinions), reflections: round }
    rounds = round
    if (saysDone(refined.text)) break
  }
  return { meta: { ...meta, reflections: rounds }, rounds }
}

function reviewShape(opinion: ReviewOpinion): Record<string, unknown> {
  return {
    Summary: opinion.summary ?? '',
    Strengths: opinion.strengths,
    Weaknesses: opinion.weaknesses,
    Originality: opinion.dimensions.originality,
    Quality: opinion.dimensions.quality,
    Clarity: opinion.dimensions.clarity,
    Significance: opinion.dimensions.significance,
    Questions: opinion.questions,
    Limitations: opinion.limitations,
    'Ethical Concerns': opinion.ethicalConcerns,
    Soundness: opinion.dimensions.soundness,
    Presentation: opinion.dimensions.presentation,
    Contribution: opinion.dimensions.contribution,
    Overall: opinion.dimensions.overall,
    Confidence: opinion.dimensions.confidence,
    Decision: opinion.decision === 'accept' ? 'Accept' : 'Reject',
  }
}

/**
 * 面板「发起一轮审稿」的实现。
 * reviewEnsemble=1 时走单路直出（沿用 0.6 的 score/issues 形状），大于 1 时走 ensemble + 元审 + 反思。
 */
export async function runReview(
  ctx: Context,
  projectDir: string,
  round: number,
  executor: string,
  options: ToolOptions,
  guidesDir: string | undefined,
  signal?: AbortSignal,
) {
  if (!Number.isInteger(round) || round > options.maxReviewRounds || round < 1) {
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
  const text = paperText(paper.files)
  const research = researchOptions(options)
  if (research.reviewEnsemble <= 1) return { ...(await singleReview(ctx, projectDir, rubric, text, round, executor, options, signal)), ensemble: false }

  const settled = await Promise.allSettled(
    Array.from({ length: research.reviewEnsemble }, (_, index) => oneOpinion(ctx, rubric, text, personaStrict(index), signal)),
  )
  const opinions = settled.filter((result): result is PromiseFulfilledResult<ReviewOpinion> => result.status === 'fulfilled').map((result) => result.value)
  if (opinions.length === 0) {
    const failure = settled.find((result): result is PromiseRejectedResult => result.status === 'rejected')
    throw new RemoteError('mathmodel/invalid-response', `没有一路审稿解析成功：${failure === undefined ? '未知原因' : errorMessage(failure.reason)}`, {})
  }
  const { meta, rounds } = await metaReview(ctx, rubric, text, opinions, research.reviewReflections, signal)
  const reviewer = meta.reviewer
  if (reviewer.trim().toLowerCase() === executor.trim().toLowerCase()) {
    throw new RemoteError('mathmodel/invalid-args', '评审者与执行者是同一个模型，换一路模型再审', { violations: ['reviewer 与 executor 同名'] })
  }
  const summary = headText(meta.summary ?? `ensemble ${opinions.length} 路审稿：${mergeLists(opinions, (opinion) => opinion.weaknesses, 3).join('；')}`, 2000)
  const reviewRound: ReviewRound = {
    round,
    reviewer,
    executor: executor.trim(),
    score: scoreFromOverall(meta.dimensions.overall),
    issues: issuesFromOpinion(meta),
    reviewedAt: new Date().toISOString(),
    ...(summary.length === 0 ? {} : { summary }),
    dimensions: meta.dimensions,
    decision: meta.decision,
    strengths: mergeLists(opinions, (opinion) => opinion.strengths, 12),
    weaknesses: mergeLists(opinions, (opinion) => opinion.weaknesses, 12),
    questions: mergeLists(opinions, (opinion) => opinion.questions, 12),
    limitations: mergeLists(opinions, (opinion) => opinion.limitations, 8),
    ethicalConcerns: opinions.some((opinion) => opinion.ethicalConcerns),
    opinions,
    reflections: rounds,
  }
  const state = await upsertRound(projectDir, reviewRound, signal)
  return { round: reviewRound, state, passed: reviewRound.score >= options.reviewPassScore, passScore: options.reviewPassScore, ensemble: true, reviewers: opinions.length }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** 单路审稿：模型直接给 0–100 的 score 与 issues，保持 0.6 的行为。 */
async function singleReview(
  ctx: Context,
  projectDir: string,
  rubric: string,
  paper: string,
  round: number,
  executor: string,
  options: ToolOptions,
  signal?: AbortSignal,
) {
  const system =
    '你是严格的跨模型学术审稿人。只输出一个 JSON 对象，字段为 score(0-100 整数)、issues(数组，元素含 severity=error|warn 与 message)、summary(字符串)。' +
    '不要 Markdown 围栏，不要评论。必须按给定 rubric 评分，问题要具体到章节或论证。'
  const user = `评审者模型：当前宿主模型\n执行者模型：${executor}\n\nRubric：\n${rubric}\n\n论文：\n${paper}`
  const generated = await generateConversation(ctx, system, [{ role: 'user', text: user }], signal)
  const value = extractJsonObject(generated.text)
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

/**
 * 把审稿意见翻成可勾选的修改任务清单。只出清单、不动论文——
 * 改哪几条由用户在面板上拍板，避免一键把正文改坏。
 */
export async function reviewFixTasks(ctx: Context, projectDir: string, input: { round?: number; maxTasks?: number }, signal?: AbortSignal) {
  const state = await readReview(projectDir, signal)
  const rounds = [...(state?.rounds ?? [])].sort((a, b) => a.round - b.round)
  const target = input.round === undefined ? rounds[rounds.length - 1] : rounds.find((round) => round.round === input.round)
  if (target === undefined) throw new RemoteError('mathmodel/invalid-args', '还没有审稿轮次，先发起一轮审稿', { violations: ['没有审稿记录'] })
  const review = JSON.stringify(
    {
      score: target.score,
      decision: target.decision === undefined ? '未判定' : target.decision === 'accept' ? 'Accept' : 'Reject',
      weaknesses: target.weaknesses ?? target.issues.map((issue) => issue.message),
      questions: target.questions ?? [],
      limitations: target.limitations ?? [],
      summary: target.summary ?? '',
    },
    null,
    2,
  ).slice(0, MAX_REVIEW_CHARS)
  const maxTasks = Math.min(Math.max(input.maxTasks ?? 8, 1), 20)
  const outcome = await generateConversation(
    ctx,
    '你把审稿意见转成可执行任务清单，不修改论文本身。只输出规定的 JSON。',
    [{ role: 'user', text: REVIEW_FIX_PROMPT.replace('{review}', review).replace('{max_tasks}', String(maxTasks)) }],
    signal,
  )
  const parsed = extractJsonObject(outcome.text)
  const raw = Array.isArray(parsed.tasks) ? parsed.tasks : []
  const tasks = raw
    .slice(0, maxTasks)
    .map((item) => {
      const record = (typeof item === 'object' && item !== null ? item : {}) as Record<string, unknown>
      return {
        section: asString(record.section) || '未定章节',
        problem: asString(record.problem) || asString(record.message),
        action: asString(record.action) || asString(record.hint),
        severity: asString(record.severity).toLowerCase() === 'error' ? ('error' as const) : ('warn' as const),
      }
    })
    .filter((task) => task.problem.length > 0 || task.action.length > 0)
  const rel = `.mma/review-tasks-${target.round}-${randomUUID().slice(0, 8)}.md`
  const lines = [
    `# 审稿修改清单（第 ${target.round} 轮）`,
    '',
    `评分 ${target.score}，结论 ${target.decision === undefined ? '未判定' : target.decision === 'accept' ? 'Accept' : 'Reject'}`,
    '',
    '| # | 章节 | 问题 | 怎么改 | 级别 |',
    '|---|---|---|---|---|',
    ...tasks.map((task, index) => `| ${index + 1} | ${cell(task.section)} | ${cell(task.problem)} | ${cell(task.action)} | ${task.severity} |`),
    '',
    '这些任务不会自动写进论文。逐条确认后再改，改完重跑一轮审稿。',
  ]
  await writeWorkspaceText(projectDir, rel, lines.join('\n'), signal)
  return { tasks, file: rel, round: target.round }
}

function cell(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\n/g, ' ')
}
