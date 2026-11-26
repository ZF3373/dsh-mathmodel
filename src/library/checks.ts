import { existsSync } from 'node:fs'
import type { Issue, LibraryEntry, ProjectConfig } from '../types.js'
import { normalizeDoi, normalizeTitle } from './registry.js'
import { resolveInside } from '../paths.js'
import type { PaperAdapter, PaperFile } from '../paper/adapter.js'

export type LibraryContext = {
  root: string
  project: Pick<ProjectConfig, 'dirs'>
  entries: LibraryEntry[]
  /** 论文文件（用于 bib 键核对）；主文件缺失时为 null，跳过该项 */
  files: PaperFile[] | null
  main: PaperFile | null
  adapter: PaperAdapter | null
}

/** 登记的文献文件必须真实存在：路径是模型最容易随手编造的字段。 */
function fileIssues(ctx: LibraryContext): Issue[] {
  const issues: Issue[] = []
  for (const entry of ctx.entries) {
    if (entry.file === undefined) continue
    const abs = resolveInside(ctx.root, entry.file)
    if (abs === null || !existsSync(abs)) {
      issues.push({
        code: 'LIT_FILE_MISSING',
        severity: 'error',
        file: entry.file,
        message: `文献 ${entry.key} 登记的文件不存在：${entry.file}`,
        hint: `把文件放进 ${ctx.project.dirs.library}/ 并用相对路径登记，或删掉这个字段`,
      })
    }
  }
  return issues
}

/** 同 DOI 或同题（归一化后）登记两次，多半是同一篇的不同 key，写作时会引出两份重复文献。 */
function duplicateIssues(ctx: LibraryContext): Issue[] {
  const issues: Issue[] = []
  const byDoi = new Map<string, LibraryEntry>()
  const byTitle = new Map<string, LibraryEntry>()
  for (const entry of ctx.entries) {
    const doi = entry.doi !== undefined ? normalizeDoi(entry.doi) : null
    const title = normalizeTitle(entry.title)
    const doiTwin = doi !== null ? byDoi.get(doi) : undefined
    const titleTwin = byTitle.get(title)
    const twin = doiTwin ?? titleTwin
    if (twin !== undefined && twin.key !== entry.key) {
      issues.push({
        code: 'LIT_DUPLICATE',
        severity: 'warn',
        message: `文献 ${entry.key} 与 ${twin.key} 的${doiTwin !== undefined ? ' DOI' : '标题'}相同，疑似重复登记`,
        hint: `保留一个 key（正文与 bib 里用同一个），删掉另一个；确属两篇就补全区分字段`,
      })
      continue
    }
    if (doi !== null) byDoi.set(doi, entry)
    byTitle.set(title, entry)
  }
  return issues
}

/**
 * bib 里定义了、文献库里没有的键：这条引用的元数据从未被核对过，
 * 是「编造文献」最常钻的空子。文献库是元数据的事实来源。
 */
async function bibIssues(ctx: LibraryContext): Promise<Issue[]> {
  if (ctx.adapter === null || ctx.files === null || ctx.main === null) return []
  const defined = await ctx.adapter.definedCitationKeys(ctx.files, ctx.main)
  if (defined.size === 0) return []
  const registered = new Set(ctx.entries.map((entry) => entry.key))
  const issues: Issue[] = []
  for (const key of [...defined].sort()) {
    if (registered.has(key)) continue
    issues.push({
      code: 'LIT_BIB_UNTRACKED',
      severity: 'warn',
      file: ctx.main.file,
      message: `文献表里的 ${key} 没有登记到文献库，元数据无从核对`,
      hint: '用 mma_library 登记这篇文献的 title/authors/year/venue/doi；确认不了出处的引用要删掉',
    })
  }
  return issues
}

/** 文献库检查：文件存在性、查重、bib 覆盖。 */
export async function runLibraryChecks(ctx: LibraryContext): Promise<Issue[]> {
  const groups = await Promise.all([fileIssues(ctx), duplicateIssues(ctx), bibIssues(ctx)])
  return groups.flat().sort((a, b) => {
    if (a.code !== b.code) return a.code < b.code ? -1 : 1
    return a.message < b.message ? -1 : a.message > b.message ? 1 : 0
  })
}
