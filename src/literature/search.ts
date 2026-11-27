import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { asString, headText } from '../parse.js'
import { normalizeTitle } from '../library/registry.js'

/** 检索命中的文献；字段与 library/papers.json 对齐，可直接入库。 */
export type FoundPaper = {
  key: string
  title: string
  authors: string[]
  year: number
  venue?: string
  doi?: string
  url?: string
  abstract?: string
  citationCount?: number
  bibtex?: string
}

export type SearchOptions = {
  engine: 'semanticscholar' | 'openalex'
  limit: number
  s2ApiKey?: string
  signal?: AbortSignal
}

export type SearchFailure = { query: string; reason: string }

const S2_FIELDS = 'title,authors,venue,year,abstract,citationStyles,citationCount,externalIds'
const OPENALEX_MAIL = 'dsh-mathmodel@example.com'
const MAX_ABSTRACT = 1200
const TIMEOUT_MS = 20_000
const RETRIES = 2

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    'mathmodel/search-unavailable': Record<string, never>
  }
}

function fetchImpl(): typeof fetch | null {
  const candidate = (globalThis as { fetch?: unknown }).fetch
  return typeof candidate === 'function' ? (candidate as typeof fetch) : null
}

async function getJson(url: string, headers: Record<string, string>, signal?: AbortSignal): Promise<unknown> {
  const fetch = fetchImpl()
  if (fetch === null) throw new RemoteError('mathmodel/search-unavailable', '宿主没有 fetch，无法检索文献', {})
  let lastError = ''
  for (let attempt = 0; attempt <= RETRIES; attempt += 1) {
    signal?.throwIfAborted()
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
    const onAbort = () => controller.abort()
    signal?.addEventListener('abort', onAbort)
    try {
      const response = await fetch(url, { headers, signal: controller.signal })
      if (response.status === 429 || response.status >= 500) {
        lastError = `HTTP ${String(response.status)}`
        if (attempt < RETRIES) {
          await sleep(400 * 2 ** attempt)
          continue
        }
        throw new RemoteError('mathmodel/search-unavailable', `文献检索被限流（${lastError}），稍后重试或换引擎`, {})
      }
      if (!response.ok) throw new RemoteError('mathmodel/search-unavailable', `文献检索失败：HTTP ${String(response.status)}`, {})
      return await response.json()
    } catch (error) {
      if (error instanceof RemoteError) throw error
      lastError = error instanceof Error ? error.message : String(error)
      if (attempt < RETRIES) {
        await sleep(400 * 2 ** attempt)
        continue
      }
      throw new RemoteError('mathmodel/search-unavailable', `文献检索不可用：${lastError}`, {})
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }
  }
  throw new RemoteError('mathmodel/search-unavailable', `文献检索不可用：${lastError}`, {})
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** OpenAlex 只给倒排摘要，按词位置还原成正文。 */
export function reconstructAbstract(inverted: unknown, maxChars = MAX_ABSTRACT): string | undefined {
  if (typeof inverted !== 'object' || inverted === null || Array.isArray(inverted)) return undefined
  const positions: Array<{ word: string; index: number }> = []
  for (const [word, indexes] of Object.entries(inverted as Record<string, unknown>)) {
    if (!Array.isArray(indexes)) continue
    for (const index of indexes) {
      if (typeof index === 'number') positions.push({ word, index })
    }
  }
  if (positions.length === 0) return undefined
  positions.sort((a, b) => a.index - b.index)
  return headText(positions.map((item) => item.word).join(' '), maxChars)
}

const STOPWORDS = new Set([
  'on', 'of', 'and', 'the', 'a', 'an', 'for', 'to', 'in', 'with', 'from', 'via', 'towards', 'using', 'via',
])

/** 生成稳定的 bib 键：一作姓 + 年份 + 标题首个实词。 */
export function deriveCiteKey(title: string, authors: readonly string[], year: number): string {
  const surname = (authors[0] ?? 'anon').split(/\s+/).filter(Boolean).pop() ?? 'anon'
  const first = title
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .find((word) => word.length > 2 && !STOPWORDS.has(word))
  return `${slug(surname)}${String(Number.isInteger(year) ? year : '')}${first === undefined ? '' : slug(first).slice(0, 12)}`.slice(0, 64)
}

function slug(value: string): string {
  return value.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]/g, '')
}

function toYear(value: unknown): number {
  const numeric = typeof value === 'number' ? value : Number(asString(value))
  return Number.isInteger(numeric) && numeric >= 1500 && numeric <= 2100 ? numeric : new Date().getFullYear()
}

function normalizeAuthors(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const names = value
    .map((author) => {
      if (typeof author === 'string') return author.trim()
      if (typeof author === 'object' && author !== null) {
        const record = author as Record<string, unknown>
        const name = record.name ?? record.display_name
        return typeof name === 'string' ? name.trim() : ''
      }
      return ''
    })
    .filter((name) => name.length > 0)
  return names.slice(0, 50)
}

function parseSemanticScholar(payload: unknown): FoundPaper[] {
  const data = (payload as { data?: unknown })?.data
  if (!Array.isArray(data)) return []
  const papers: FoundPaper[] = []
  for (const item of data) {
    if (typeof item !== 'object' || item === null) continue
    const record = item as Record<string, unknown>
    const title = asString(record.title).trim()
    if (title.length === 0) continue
    const authors = normalizeAuthors(record.authors)
    const year = toYear(record.year)
    const external = (record.externalIds ?? {}) as Record<string, unknown>
    const doi = asString(external.DOI).trim()
    const styles = (record.citationStyles ?? {}) as Record<string, unknown>
    papers.push({
      key: deriveCiteKey(title, authors, year),
      title,
      authors: authors.length > 0 ? authors : ['Unknown'],
      year,
      venue: trimOrUndefined(asString(record.venue)),
      ...(doi.length > 0 && doi.startsWith('10.') ? { doi } : {}),
      abstract: trimOrUndefined(headText(asString(record.abstract), MAX_ABSTRACT)),
      citationCount: typeof record.citationCount === 'number' ? record.citationCount : undefined,
      bibtex: trimOrUndefined(asString(styles.bibtex)),
    })
  }
  return papers
}

function parseOpenAlex(payload: unknown): FoundPaper[] {
  const results = (payload as { results?: unknown })?.results
  if (!Array.isArray(results)) return []
  const papers: FoundPaper[] = []
  for (const item of results) {
    if (typeof item !== 'object' || item === null) continue
    const record = item as Record<string, unknown>
    const title = asString(record.display_name ?? record.title).trim()
    if (title.length === 0) continue
    const authors = normalizeAuthors(
      Array.isArray(record.authorships)
        ? (record.authorships as unknown[]).map((entry) => (entry as { author?: { display_name?: unknown } })?.author?.display_name)
        : [],
    )
    const year = toYear(record.publication_year)
    const locations = Array.isArray(record.locations) ? (record.locations as Record<string, unknown>[]) : []
    let venue = ''
    for (const location of locations) {
      const source = (location.source ?? {}) as Record<string, unknown>
      const name = asString(source.display_name).trim()
      if (name.length > 0) {
        venue = name
        break
      }
    }
    const primary = (record.primary_location ?? {}) as Record<string, unknown>
    const landingUrl = asString(primary.url).trim()
    papers.push({
      key: deriveCiteKey(title, authors, year),
      title,
      authors: authors.length > 0 ? authors : ['Unknown'],
      year,
      venue: trimOrUndefined(venue),
      doi: openalexDoi(record),
      url: /^https?:\/\//.test(landingUrl) ? landingUrl : undefined,
      abstract: reconstructAbstract(record.abstract_inverted_index),
      citationCount: typeof record.cited_by_count === 'number' ? record.cited_by_count : undefined,
    })
  }
  return papers
}

function openalexDoi(record: Record<string, unknown>): string | undefined {
  const raw = asString(record.doi).trim()
  const stripped = raw.replace(/^https?:\/\/(?:dx\.)?doi\.org\//, '')
  return stripped.startsWith('10.') ? stripped : undefined
}

function trimOrUndefined(value: string): string | undefined {
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

/** 按检索词取回文献；引擎不可用时抛 mathmodel/search-unavailable，无结果返回空数组。 */
export async function searchPapers(query: string, options: SearchOptions): Promise<FoundPaper[]> {
  const trimmed = query.trim()
  if (trimmed.length === 0) return []
  const limit = Math.min(Math.max(options.limit, 1), 50)
  if (options.engine === 'openalex') {
    const url =
      'https://api.openalex.org/works?per-page=' +
      String(limit) +
      '&mailto=' +
      encodeURIComponent(OPENALEX_MAIL) +
      '&select=id,display_name,title,authorships,publication_year,cited_by_count,locations,primary_location,abstract_inverted_index,doi' +
      '&search=' +
      encodeURIComponent(trimmed)
    return parseOpenAlex(await getJson(url, { Accept: 'application/json' }, options.signal))
  }
  const url =
    'https://api.semanticscholar.org/graph/v1/paper/search?limit=' +
    String(limit) +
    '&fields=' +
    S2_FIELDS +
    '&query=' +
    encodeURIComponent(trimmed)
  const headers: Record<string, string> = { Accept: 'application/json' }
  const apiKey = options.s2ApiKey?.trim()
  if (apiKey !== undefined && apiKey.length > 0) headers['x-api-key'] = apiKey
  return parseSemanticScholar(await getJson(url, headers, options.signal))
}

/** 组内去重：同题（归一化后）只留第一条，避免一次检索灌进重复条目。 */
export function dedupePapers(papers: readonly FoundPaper[]): FoundPaper[] {
  const seen = new Set<string>()
  const unique: FoundPaper[] = []
  for (const paper of papers) {
    const titleKey = normalizeTitle(paper.title)
    if (seen.has(titleKey)) continue
    seen.add(titleKey)
    unique.push(paper)
  }
  return unique
}

/** 检索结果转 library/papers.json 的输入项。 */
export function toLibraryInput(paper: FoundPaper) {
  return {
    key: paper.key,
    title: paper.title,
    authors: paper.authors,
    year: paper.year,
    ...(paper.venue === undefined ? {} : { venue: paper.venue }),
    ...(paper.doi === undefined ? {} : { doi: paper.doi }),
    ...(paper.url === undefined ? {} : { url: paper.url }),
    ...(paper.abstract === undefined ? {} : { note: headText(paper.abstract, 400) }),
    status: 'unread' as const,
  }
}
