import { dirname } from 'node:path'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Library, LibraryEntry, LibraryEntryInput, LibraryStatus } from '../types.js'
import { MMA_ERROR_CODES, MathModelError, toIoError } from '../errors.js'
import { ensureDir, readTextFile } from '../fs.js'
import { resolveInside } from '../paths.js'
import { KEY_PATTERN } from '../registry.js'

export const LIBRARY_FILE = 'papers.json'
export const MAX_ENTRIES_PER_CALL = 100
export const LIBRARY_STATUSES = ['unread', 'reading', 'read'] as const satisfies readonly LibraryStatus[]
const MIN_YEAR = 1500
const MAX_YEAR = 2100
/** DOI 的稳定前缀：全部注册 DOI 都是 10.xxxx/… 形态。 */
export const DOI_PATTERN = /^10\.\d{4,9}\//
const MAX_TITLE_LENGTH = 300
const MAX_AUTHORS = 50

function libraryPath(root: string, libraryDir: string): string {
  const target = resolveInside(root, join(libraryDir, LIBRARY_FILE))
  if (target === null) {
    throw new MathModelError(MMA_ERROR_CODES.INVALID_PROJECT, `文献库路径超出项目目录：${libraryDir}`)
  }
  return target
}

/** 校验一条文献输入；返回违规描述，空数组表示合法。 */
export function validateLibraryInput(entry: unknown, where: string): string[] {
  const violations: string[] = []
  if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
    return [`${where} 不是对象`]
  }
  const record = entry as Record<string, unknown>
  if (typeof record.key !== 'string' || !KEY_PATTERN.test(record.key)) {
    violations.push(`${where}.key 必须匹配 ${KEY_PATTERN}（小写字母、数字、_ . -，如 smith2024deep）`)
  }
  if (typeof record.title !== 'string' || record.title.trim().length === 0) {
    violations.push(`${where}.title 不能为空`)
  } else if (record.title.length > MAX_TITLE_LENGTH) {
    violations.push(`${where}.title 不能超过 ${MAX_TITLE_LENGTH} 个字符`)
  }
  if (!Array.isArray(record.authors) || record.authors.length === 0) {
    violations.push(`${where}.authors 不能为空，每位作者一项`)
  } else if (record.authors.length > MAX_AUTHORS) {
    violations.push(`${where}.authors 不能超过 ${MAX_AUTHORS} 位`)
  } else if (!record.authors.every((author: unknown) => typeof author === 'string' && author.trim().length > 0)) {
    violations.push(`${where}.authors 的每项都必须是非空字符串`)
  }
  if (typeof record.year !== 'number' || !Number.isInteger(record.year) || record.year < MIN_YEAR || record.year > MAX_YEAR) {
    violations.push(`${where}.year 必须是 ${MIN_YEAR} 到 ${MAX_YEAR} 之间的整数`)
  }
  if (record.venue !== undefined && (typeof record.venue !== 'string' || record.venue.trim().length === 0)) {
    violations.push(`${where}.venue 不能是空字符串，不填就省略`)
  }
  if (record.doi !== undefined) {
    if (typeof record.doi !== 'string' || !DOI_PATTERN.test(record.doi)) {
      violations.push(`${where}.doi 必须以 10.xxxx/ 开头，如 10.1234/abcd.5678`)
    }
  }
  if (record.url !== undefined && (typeof record.url !== 'string' || !/^https?:\/\//.test(record.url))) {
    violations.push(`${where}.url 必须以 http:// 或 https:// 开头`)
  }
  if (record.file !== undefined) {
    if (typeof record.file !== 'string' || record.file.trim().length === 0) {
      violations.push(`${where}.file 不能是空字符串，不填就省略`)
    } else if (record.file.startsWith('/') || /^[a-zA-Z]:/.test(record.file) || record.file.split(/[\\/]/).includes('..')) {
      violations.push(`${where}.file 必须是项目内的相对路径，如 library/smith2024deep.pdf`)
    }
  }
  if (record.tags !== undefined) {
    if (!Array.isArray(record.tags) || !record.tags.every((tag: unknown) => typeof tag === 'string' && tag.trim().length > 0)) {
      violations.push(`${where}.tags 必须是非空字符串数组`)
    }
  }
  if (record.status !== undefined && !LIBRARY_STATUSES.includes(record.status as LibraryStatus)) {
    violations.push(`${where}.status 只能是 ${LIBRARY_STATUSES.join('、')}`)
  }
  if (record.note !== undefined && typeof record.note !== 'string') {
    violations.push(`${where}.note 必须是字符串`)
  }
  return violations
}

function parseLibrary(raw: string, path: string): Library {
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch (error) {
    throw new MathModelError(MMA_ERROR_CODES.INVALID_PROJECT, `文献库不是合法 JSON：${path}`, { cause: error })
  }
  if (typeof data !== 'object' || data === null || !Array.isArray((data as Library).entries)) {
    throw new MathModelError(MMA_ERROR_CODES.INVALID_PROJECT, `文献库缺少 entries 数组：${path}`)
  }
  // 与登记表同理：坏条目要在读取时变成带 code 的领域错误，检查项才能稳定报问题。
  const entries = (data as Library).entries
  entries.forEach((entry, index) => {
    const violations = validateLibraryInput(entry, `entries[${index}]`)
    if (violations.length > 0) {
      throw new MathModelError(MMA_ERROR_CODES.INVALID_PROJECT, `文献库条目不合法（${path}）：${violations.join('；')}`)
    }
  })
  return data as Library
}

/** 读文献库；尚未登记过返回空表。 */
export async function readLibrary(root: string, libraryDir: string, signal?: AbortSignal): Promise<Library> {
  const path = libraryPath(root, libraryDir)
  let raw: string | null
  try {
    raw = await readTextFile(path, '读取文献库', signal)
  } catch (error) {
    throw toIoError(error, '读取文献库', path)
  }
  if (raw === null) return { version: 1, entries: [] }
  return parseLibrary(raw, path)
}

/** 标题归一化：小写、去标点与空白，用于查重。 */
export function normalizeTitle(title: string): string {
  return title.toLowerCase().replace(/[\s\p{P}]+/gu, '')
}

/** DOI 归一化：去常见前缀与小写，用于查重。 */
export function normalizeDoi(doi: string): string {
  return doi.toLowerCase().replace(/^https?:\/\/(?:dx\.)?doi\.org\//, '')
}

/** 按 key 覆盖写入；返回本次写入的条数、文献库总数与写入的 key。 */
export async function upsertLibraryEntries(
  root: string,
  libraryDir: string,
  inputs: LibraryEntryInput[],
  now: () => string,
  signal?: AbortSignal,
): Promise<{ stored: number; total: number; keys: string[] }> {
  signal?.throwIfAborted()
  const library = await readLibrary(root, libraryDir, signal)
  const byKey = new Map(library.entries.map((entry) => [entry.key, entry]))
  const keys: string[] = []
  for (const input of inputs) {
    const entry: LibraryEntry = {
      ...input,
      title: input.title.trim(),
      authors: input.authors.map((author) => author.trim()),
      registeredAt: now(),
    }
    byKey.set(entry.key, entry)
    keys.push(entry.key)
  }
  const next: Library = {
    version: 1,
    entries: [...byKey.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)),
  }
  const path = libraryPath(root, libraryDir)
  try {
    // library/ 可能被手工删掉；缺目录时 writeFile 会以 ENOENT 失败，先补上。
    await ensureDir(dirname(path))
    await writeFile(path, `${JSON.stringify(next, null, 2)}\n`, { encoding: 'utf8', signal })
  } catch (error) {
    throw toIoError(error, '写入文献库', path)
  }
  return { stored: inputs.length, total: next.entries.length, keys }
}
