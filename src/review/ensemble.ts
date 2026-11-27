import type { ReviewDecision, ReviewDimensions, ReviewIssue, ReviewOpinion } from '../types.js'
import { REVIEW_DIMENSION_LIMITS } from '../types.js'
import { asBoolean, asInteger, asString, asStringList, headText } from '../parse.js'

const MAX_LIST_ITEMS = 12
const MAX_ITEM_CHARS = 500
const MAX_ISSUES = 50
const BLOCKING_OVERALL = 4

export const DIMENSION_IDS = Object.keys(REVIEW_DIMENSION_LIMITS) as Array<keyof ReviewDimensions>

/** 读一个维度分；缺字段或越界时取该维度的下界，避免一个数字毁掉整份审稿。 */
export function parseDimensions(value: Record<string, unknown>): ReviewDimensions {
  const picked = {} as ReviewDimensions
  for (const id of DIMENSION_IDS) {
    const [min, max] = REVIEW_DIMENSION_LIMITS[id]
    const raw = value[capitalized(id)] ?? value[id]
    picked[id] = asInteger(raw, min, max, min)
  }
  return picked
}

function capitalized(id: string): string {
  return `${id[0].toUpperCase()}${id.slice(1)}`
}

export function parseDecision(value: Record<string, unknown>, overall: number): ReviewDecision {
  const raw = asString(value.Decision ?? value.decision).trim().toLowerCase()
  if (raw.startsWith('accept')) return 'accept'
  if (raw.startsWith('reject')) return 'reject'
  return overall >= 6 ? 'accept' : 'reject'
}

/** Overall(1–10) 折算成本包的 0–100 分：8/10 → 80，与 reviewPassScore 同量纲。 */
export function scoreFromOverall(overall: number): number {
  return Math.min(100, Math.max(0, overall * 10))
}

export function opinionFrom(value: Record<string, unknown>, reviewer: string): ReviewOpinion {
  const dimensions = parseDimensions(value)
  const weaknesses = asStringList(value.Weaknesses ?? value.weaknesses, MAX_LIST_ITEMS, MAX_ITEM_CHARS)
  return {
    reviewer,
    dimensions,
    decision: parseDecision(value, dimensions.overall),
    summary: headText(asString(value.Summary ?? value.summary), 2000) || undefined,
    strengths: asStringList(value.Strengths ?? value.strengths, MAX_LIST_ITEMS, MAX_ITEM_CHARS),
    weaknesses,
    questions: asStringList(value.Questions ?? value.questions, MAX_LIST_ITEMS, MAX_ITEM_CHARS),
    limitations: asStringList(value.Limitations ?? value.limitations, MAX_LIST_ITEMS, MAX_ITEM_CHARS),
    ethicalConcerns: asBoolean(value['Ethical Concerns'] ?? value.ethicalConcerns ?? value.EthicalConcerns) ?? false,
  }
}

/** ensemble 的数值维度取均值后四舍五入，并夹回各自范围。 */
export function averageDimensions(opinions: readonly ReviewOpinion[]): ReviewDimensions {
  const merged = {} as ReviewDimensions
  for (const id of DIMENSION_IDS) {
    const [min, max] = REVIEW_DIMENSION_LIMITS[id]
    const values = opinions.map((opinion) => opinion.dimensions[id]).filter((value) => value >= min && value <= max)
    const mean = values.length === 0 ? min : values.reduce((sum, value) => sum + value, 0) / values.length
    merged[id] = Math.min(max, Math.max(min, Math.round(mean)))
  }
  return merged
}

/** 文字性内容取并集：按出现次数排序，元审没给时用 ensemble 的合并结果兜底。 */
export function mergeLists(opinions: readonly ReviewOpinion[], pick: (opinion: ReviewOpinion) => string[], max: number): string[] {
  const counts = new Map<string, number>()
  for (const opinion of opinions) {
    for (const item of pick(opinion)) {
      const key = item.trim().toLowerCase()
      if (key.length === 0) continue
      counts.set(item, (counts.get(item) ?? 0) + 1)
    }
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([item]) => item)
    .slice(0, max)
}

/**
 * 审稿意见 → mma_check 能吃的 issues。
 * Overall 低于阻塞线时弱点算 error（论文不该带着这些进下一步），否则算 warn。
 */
export function issuesFromOpinion(opinion: ReviewOpinion): ReviewIssue[] {
  const blocking = opinion.dimensions.overall <= BLOCKING_OVERALL || opinion.ethicalConcerns
  const issues: ReviewIssue[] = opinion.weaknesses.map((message) => ({ severity: blocking ? 'error' : 'warn', message: headText(message, MAX_ITEM_CHARS) }))
  for (const question of opinion.questions) issues.push({ severity: 'warn', message: `待澄清：${headText(question, MAX_ITEM_CHARS)}` })
  if (opinion.ethicalConcerns) issues.push({ severity: 'error', message: '审稿人标记了伦理问题，需在正文中正面处理' })
  return issues.slice(0, MAX_ISSUES)
}
