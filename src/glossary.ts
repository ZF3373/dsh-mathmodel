import { writeFile } from 'node:fs/promises'
import type { Glossary, GlossaryEntry, GlossaryEntryInput } from './types.js'
import { MMA_ERROR_CODES, MathModelError, toIoError } from './errors.js'
import { readTextFile } from './fs.js'
import { resolveInside } from './paths.js'

export const GLOSSARY_FILE = '.mma/glossary.json'
export const MAX_TERMS_PER_CALL = 200
const MAX_TERM_LENGTH = 100
const MAX_TRANSLATION_LENGTH = 200

function glossaryPath(root: string): string {
  const target = resolveInside(root, GLOSSARY_FILE)
  if (target === null) {
    throw new MathModelError(MMA_ERROR_CODES.INVALID_PROJECT, `术语表路径超出项目目录：${GLOSSARY_FILE}`)
  }
  return target
}

/** 校验一条术语输入；返回违规描述，空数组表示合法。 */
export function validateTermInput(entry: unknown, where: string): string[] {
  const violations: string[] = []
  if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
    return [`${where} 不是对象`]
  }
  const record = entry as Record<string, unknown>
  if (typeof record.term !== 'string' || record.term.trim().length === 0) {
    violations.push(`${where}.term 不能为空`)
  } else if (record.term.length > MAX_TERM_LENGTH) {
    violations.push(`${where}.term 不能超过 ${MAX_TERM_LENGTH} 个字符`)
  }
  if (typeof record.translation !== 'string' || record.translation.trim().length === 0) {
    violations.push(`${where}.translation 不能为空`)
  } else if (record.translation.length > MAX_TRANSLATION_LENGTH) {
    violations.push(`${where}.translation 不能超过 ${MAX_TRANSLATION_LENGTH} 个字符`)
  }
  if (record.note !== undefined && typeof record.note !== 'string') {
    violations.push(`${where}.note 必须是字符串`)
  }
  return violations
}

function parseGlossary(raw: string, path: string): Glossary {
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch (error) {
    throw new MathModelError(MMA_ERROR_CODES.INVALID_PROJECT, `术语表不是合法 JSON：${path}`, { cause: error })
  }
  if (typeof data !== 'object' || data === null || !Array.isArray((data as Glossary).entries)) {
    throw new MathModelError(MMA_ERROR_CODES.INVALID_PROJECT, `术语表缺少 entries 数组：${path}`)
  }
  // 术语表可能被手工编辑；坏条目在读取时就变成带 code 的领域错误，
  // 否则检查项会在用到它时抛 TypeError。
  const entries = (data as Glossary).entries
  entries.forEach((entry, index) => {
    const violations = validateTermInput(entry, `entries[${index}]`)
    if (violations.length > 0) {
      throw new MathModelError(MMA_ERROR_CODES.INVALID_PROJECT, `术语表条目不合法（${path}）：${violations.join('；')}`)
    }
  })
  return data as Glossary
}

/** 读术语表；尚未登记过返回空表。 */
export async function readGlossary(root: string, signal?: AbortSignal): Promise<Glossary> {
  const path = glossaryPath(root)
  let raw: string | null
  try {
    raw = await readTextFile(path, '读取术语表', signal)
  } catch (error) {
    throw toIoError(error, '读取术语表', path)
  }
  if (raw === null) return { version: 1, entries: [] }
  return parseGlossary(raw, path)
}

/**
 * 术语在译文里的命中判定：ASCII 词按词边界（MCM 不能命中 MCMC），
 * 含非 ASCII 字符的术语（中文术语）按包含判定。
 */
export function termRegex(term: string): RegExp | null {
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  if (/^[\x20-\x7e]+$/.test(term)) {
    return new RegExp(`(?<![A-Za-z0-9])${escaped}(?![A-Za-z0-9])`, 'i')
  }
  return null
}

export function textHasTerm(text: string, term: string): boolean {
  const regex = termRegex(term)
  return regex === null ? text.includes(term) : regex.test(text)
}

/** 按 term 覆盖写入；返回本次写入的条数、术语表总数与写入的 term。 */
export async function upsertTerms(
  root: string,
  inputs: GlossaryEntryInput[],
  now: () => string,
  signal?: AbortSignal,
): Promise<{ stored: number; total: number; terms: string[] }> {
  signal?.throwIfAborted()
  const glossary = await readGlossary(root, signal)
  const byTerm = new Map(glossary.entries.map((entry) => [entry.term, entry]))
  const terms: string[] = []
  for (const input of inputs) {
    const entry: GlossaryEntry = { ...input, term: input.term.trim(), recordedAt: now() }
    byTerm.set(entry.term, entry)
    terms.push(entry.term)
  }
  const next: Glossary = {
    version: 1,
    entries: [...byTerm.values()].sort((a, b) => (a.term < b.term ? -1 : a.term > b.term ? 1 : 0)),
  }
  const path = glossaryPath(root)
  try {
    await writeFile(path, `${JSON.stringify(next, null, 2)}\n`, { encoding: 'utf8', signal })
  } catch (error) {
    throw toIoError(error, '写入术语表', path)
  }
  return { stored: inputs.length, total: next.entries.length, terms }
}

/** 列出与一段文本命中的术语（按登记顺序去重）。供翻译计划注入「本节要用的术语」。 */
export function matchedTerms(entries: GlossaryEntry[], text: string): GlossaryEntry[] {
  return entries.filter((entry) => textHasTerm(text, entry.term))
}
