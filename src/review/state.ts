import { dirname } from 'node:path'
import { writeFile } from 'node:fs/promises'
import type { ReviewRound, ReviewState } from '../types.js'
import { MMA_ERROR_CODES, MathModelError, toIoError } from '../errors.js'
import { ensureDir, readTextFile } from '../fs.js'
import { resolveInside } from '../paths.js'

export const REVIEW_FILE = '.mma/review.json'
export const MAX_REVIEW_ISSUES = 50
/** 落盘数据的硬上限：配置调小 maxReviewRounds 后，旧轮次仍要能读出来。 */
export const HARD_MAX_ROUNDS = 10

export type RoundInput = {
  round: number
  reviewer: string
  executor: string
  score: number
  issues?: { severity: 'error' | 'warn'; message: string }[]
  summary?: string
}

/** 校验一轮审稿输入；返回违规描述，空数组表示合法。 */
export function validateRoundInput(input: unknown, maxRounds: number, where: string): string[] {
  const violations: string[] = []
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return [`${where} 不是对象`]
  }
  const record = input as Record<string, unknown>
  if (typeof record.round !== 'number' || !Number.isInteger(record.round) || record.round < 1 || record.round > maxRounds) {
    violations.push(`${where}.round 必须是 1 到 ${maxRounds} 的整数`)
  }
  const reviewer = typeof record.reviewer === 'string' ? record.reviewer.trim() : ''
  const executor = typeof record.executor === 'string' ? record.executor.trim() : ''
  if (reviewer.length === 0 || reviewer.length > 100) violations.push(`${where}.reviewer 必须是 1–100 字符的模型名`)
  if (executor.length === 0 || executor.length > 100) violations.push(`${where}.executor 必须是 1–100 字符的模型名`)
  if (reviewer.length > 0 && executor.length > 0 && reviewer.toLowerCase() === executor.toLowerCase()) {
    violations.push(`${where} 评审者与执行者不能是同一个模型（对抗审稿要求跨模型）`)
  }
  if (typeof record.score !== 'number' || !Number.isInteger(record.score) || record.score < 0 || record.score > 100) {
    violations.push(`${where}.score 必须是 0 到 100 的整数`)
  }
  if (record.issues !== undefined) {
    if (!Array.isArray(record.issues)) {
      violations.push(`${where}.issues 必须是数组`)
    } else {
      if (record.issues.length > MAX_REVIEW_ISSUES) violations.push(`${where}.issues 一次最多 ${MAX_REVIEW_ISSUES} 条`)
      record.issues.forEach((item, index) => {
        if (typeof item !== 'object' || item === null) {
          violations.push(`${where}.issues[${index}] 不是对象`)
          return
        }
        const issue = item as Record<string, unknown>
        if (issue.severity !== 'error' && issue.severity !== 'warn') {
          violations.push(`${where}.issues[${index}].severity 只能是 error 或 warn`)
        }
        if (typeof issue.message !== 'string' || issue.message.trim().length === 0 || issue.message.length > 500) {
          violations.push(`${where}.issues[${index}].message 必须是 1–500 字符的非空字符串`)
        }
      })
    }
  }
  if (record.summary !== undefined && (typeof record.summary !== 'string' || record.summary.length > 2000)) {
    violations.push(`${where}.summary 必须是不超过 2000 字符的字符串`)
  }
  // 0.7.0 的 ensemble 附加字段：只校验形状，维度取值本身由 ensemble.ts 负责夹到范围内。
  if (record.dimensions !== undefined && (typeof record.dimensions !== 'object' || record.dimensions === null || Array.isArray(record.dimensions))) {
    violations.push(`${where}.dimensions 必须是对象`)
  }
  if (record.decision !== undefined && record.decision !== 'accept' && record.decision !== 'reject') {
    violations.push(`${where}.decision 只能是 accept 或 reject`)
  }
  if (record.opinions !== undefined && !Array.isArray(record.opinions)) violations.push(`${where}.opinions 必须是数组`)
  for (const field of ['strengths', 'weaknesses', 'questions', 'limitations'] as const) {
    if (record[field] !== undefined && (!Array.isArray(record[field]) || !record[field].every((item: unknown) => typeof item === 'string'))) {
      violations.push(`${where}.${field} 必须是字符串数组`)
    }
  }
  if (record.ethicalConcerns !== undefined && typeof record.ethicalConcerns !== 'boolean') violations.push(`${where}.ethicalConcerns 必须是布尔值`)
  if (record.reflections !== undefined && (typeof record.reflections !== 'number' || !Number.isInteger(record.reflections) || record.reflections < 1)) {
    violations.push(`${where}.reflections 必须是正整数`)
  }
  return violations
}

function reviewPath(root: string): string {
  const target = resolveInside(root, REVIEW_FILE)
  if (target === null) {
    throw new MathModelError(MMA_ERROR_CODES.INVALID_PROJECT, `审稿状态路径超出项目目录：${REVIEW_FILE}`)
  }
  return target
}

function parseReview(raw: string, path: string): ReviewState {
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch (error) {
    throw new MathModelError(MMA_ERROR_CODES.INVALID_PROJECT, `${REVIEW_FILE} 不是合法 JSON：${path}`, { cause: error })
  }
  if (typeof data !== 'object' || data === null || !Array.isArray((data as ReviewState).rounds)) {
    throw new MathModelError(MMA_ERROR_CODES.INVALID_PROJECT, `${REVIEW_FILE} 缺少 rounds 数组：${path}`)
  }
  const rounds = (data as ReviewState).rounds
  rounds.forEach((round, index) => {
    const violations = validateRoundInput(round, HARD_MAX_ROUNDS, `rounds[${index}]`)
    if (violations.length > 0) {
      throw new MathModelError(MMA_ERROR_CODES.INVALID_PROJECT, `审稿轮次不合法（${path}）：${violations.join('；')}`)
    }
  })
  return { version: 1, rounds }
}

/** 读审稿状态；还没有轮次返回 null。 */
export async function readReview(root: string, signal?: AbortSignal): Promise<ReviewState | null> {
  const path = reviewPath(root)
  let raw: string | null
  try {
    raw = await readTextFile(path, '读取审稿状态', signal)
  } catch (error) {
    throw toIoError(error, '读取审稿状态', path)
  }
  if (raw === null) return null
  return parseReview(raw, path)
}

export function sortedRounds(state: ReviewState | null): ReviewRound[] {
  return [...(state?.rounds ?? [])].sort((a, b) => a.round - b.round)
}

export function latestRound(state: ReviewState | null): ReviewRound | undefined {
  const rounds = sortedRounds(state)
  return rounds[rounds.length - 1]
}

/** 按 round 覆盖写入；返回写入后的完整状态。 */
export async function upsertRound(
  root: string,
  round: ReviewRound,
  signal?: AbortSignal,
): Promise<ReviewState> {
  signal?.throwIfAborted()
  const existing = await readReview(root, signal)
  const byRound = new Map((existing?.rounds ?? []).map((item) => [item.round, item]))
  byRound.set(round.round, round)
  const next: ReviewState = { version: 1, rounds: [...byRound.values()].sort((a, b) => a.round - b.round) }
  const path = reviewPath(root)
  try {
    await ensureDir(dirname(path))
    await writeFile(path, `${JSON.stringify(next, null, 2)}\n`, { encoding: 'utf8', signal })
  } catch (error) {
    throw toIoError(error, '写入审稿状态', path)
  }
  return next
}