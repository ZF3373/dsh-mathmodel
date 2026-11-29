import { dirname, join } from 'node:path'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { Idea, LibraryEntry, ProjectConfig } from '../types.js'
import { readProject } from '../project.js'
import { readRegistry, formatValue } from '../registry.js'
import { readLibrary } from '../library/registry.js'
import { readExperiment, EXPERIMENT_REPORT } from '../experiment/state.js'
import { ideaTotalScore, readIdeas } from '../ideation/state.js'
import { dedupePapers, searchPapers, type FoundPaper } from '../literature/search.js'
import { asStringList, headText } from '../parse.js'
import type { ResearchOptions } from '../tools/shared.js'
import { listFiles, readTextFile } from '../fs.js'
import { resolveInside } from '../paths.js'
import { writeWorkspaceText } from './files.js'
import { registerPapers } from './novelty.js'

export const CITATION_REPORT = 'CITATION_CANDIDATES.md'
export const WRITING_BRIEF = 'WRITING_BRIEF.md'

const MAX_QUERIES = 5
const MAX_CANDIDATES = 20
const MAX_BRIEF_FIGURES = 30
const MAX_BRIEF_LIBRARY = 12
const MAX_REPORT_HEAD = 1500
const ABSTRACT_HEAD = 220

// ── BibTeX 合成 ──────────────────────────────────────────────────────────────

/**
 * 保住成对的花括号（缩写保护如 {NLP}），丢掉不成对的——BibTeX 字段里
 * 不平衡的花括号会让整条 entry 解析失败。
 */
export function balanceBraces(text: string): string {
  let out = ''
  let depth = 0
  for (const char of text.replace(/[\r\n\t]+/g, ' ')) {
    if (char === '{') {
      depth += 1
      out += char
    } else if (char === '}') {
      if (depth > 0) {
        depth -= 1
        out += char
      }
    } else {
      out += char
    }
  }
  // 末尾还悬着未闭合的 {，补齐比丢弃更保守：闭合它。
  out += '}'.repeat(depth)
  return out
}

/** 从一条文献登记合成 BibTeX entry；键与 library/papers.json 一致。 */
export function bibEntry(entry: Pick<LibraryEntry, 'key' | 'title' | 'authors' | 'year' | 'venue' | 'doi' | 'url'>): string {
  const venue = entry.venue?.trim()
  const lines = [`@${venue !== undefined && venue.length > 0 ? 'article' : 'misc'}{${entry.key},`]
  lines.push(`  title = {${balanceBraces(entry.title)}},`)
  if (entry.authors.length > 0) {
    lines.push(`  author = {${entry.authors.map((author) => balanceBraces(author)).join(' and ')}},`)
  }
  lines.push(`  year = {${String(entry.year)}},`)
  if (venue !== undefined && venue.length > 0) {
    lines.push(`  journal = {${balanceBraces(venue)}},`)
  } else if (entry.url !== undefined && entry.url.trim().length > 0) {
    lines.push(`  howpublished = {\\url{${entry.url.trim()}}},`)
  }
  if (entry.doi !== undefined && entry.doi.trim().length > 0) lines.push(`  doi = {${entry.doi.trim()}},`)
  if (venue !== undefined && venue.length > 0 && entry.url !== undefined && entry.url.trim().length > 0) {
    lines.push(`  url = {${entry.url.trim()}},`)
  }
  lines.push('}')
  return lines.join('\n')
}

/** 整个文献库转 .bib 正文；键冲突由库的去重保证。 */
export function bibEntriesFromLibrary(entries: readonly LibraryEntry[]): string {
  if (entries.length === 0) return ''
  return `${entries.map((entry) => bibEntry(entry)).join('\n\n')}\n`
}

// ── 导出 references.bib ─────────────────────────────────────────────────────

/**
 * 把文献库导出成 BibTeX，落到论文主文件同目录的 references.bib——与骨架里的
 * `#bibliography("references.bib")` / `\bibliography{references}` 约定对齐。
 */
export async function exportBib(
  projectDir: string,
  signal?: AbortSignal,
): Promise<{ written: string | null; entries: number; skipped?: boolean; detail?: string }> {
  const project = await readProject(projectDir, signal)
  if (project.engine === 'markdown') {
    return { written: null, entries: 0, skipped: true, detail: 'markdown 论文没有 BibTeX 文献表；把文献列表写在论文末尾的 references 节即可' }
  }
  const library = await readLibrary(projectDir, project.dirs.library, signal)
  if (library.entries.length === 0) {
    throw new RemoteError('mathmodel/invalid-args', '文献库为空：先在面板「检索文献入库」或查新时登记文献，再导出 references.bib', {
      violations: ['文献库为空'],
    })
  }
  const rel = join(dirname(project.paperMain), 'references.bib').split(/[\\/]/).join('/')
  await writeWorkspaceText(projectDir, rel, bibEntriesFromLibrary(library.entries), signal)
  return { written: rel, entries: library.entries.length }
}

// ── 引用候选 ────────────────────────────────────────────────────────────────

function relPath(dir: string, name: string): string {
  return `${dir}/${name}`.split(/[\\/]/).join('/')
}

/** 引用候选报告落 reports/CITATION_CANDIDATES.md；候选全部自动入库，键可直接引用。 */
export async function citationCandidates(
  projectDir: string,
  input: { queries?: unknown; limit?: number },
  options: ResearchOptions,
  signal?: AbortSignal,
): Promise<{
  queries: string[]
  failures: Array<{ query: string; reason: string }>
  candidates: Array<FoundPaper & { registered: boolean }>
  registered: string[]
  report: string
}> {
  const project = await readProject(projectDir, signal)
  const queries = asStringList(input.queries, MAX_QUERIES, 200).filter((query) => query.trim().length > 0)
  const fallback = await defaultQueries(projectDir, project, signal)
  const effective = queries.length > 0 ? queries : fallback
  if (effective.length === 0) {
    throw new RemoteError('mathmodel/invalid-args', '没有可用的检索词：请给出 queries，或先生成想法/填写项目标题', {
      violations: ['queries 不能为空'],
    })
  }

  const seen = new Map<string, FoundPaper>()
  const failures: Array<{ query: string; reason: string }> = []
  for (const query of effective) {
    signal?.throwIfAborted()
    try {
      const papers = dedupePapers(
        await searchPapers(query, { engine: options.literatureEngine, limit: input.limit ?? options.searchLimit, s2ApiKey: options.s2ApiKey, signal }),
      )
      for (const paper of papers) if (!seen.has(paper.key)) seen.set(paper.key, paper)
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      failures.push({ query, reason })
    }
  }
  const allFailed = seen.size === 0 && failures.length > 0
  if (allFailed) {
    throw new RemoteError('mathmodel/search-unavailable', `引用候选检索失败：${failures.map((item) => `${item.query}（${item.reason}）`).join('；')}`, {})
  }

  const candidates = [...seen.values()].slice(0, MAX_CANDIDATES)
  const registered = candidates.length === 0 ? [] : (await registerPapers(projectDir, candidates, signal)).keys
  const registeredSet = new Set(registered)
  const report = await writeCitationReport(projectDir, project, effective, failures, candidates, registeredSet, options.literatureEngine, signal)
  return {
    queries: effective,
    failures,
    candidates: candidates.map((paper) => ({ ...paper, registered: registeredSet.has(paper.key) })),
    registered,
    report,
  }
}

/** 没给检索词时的缺省：绑定想法的标题优先，退回总分最高的想法，最后是项目标题。 */
async function defaultQueries(projectDir: string, project: ProjectConfig, signal?: AbortSignal): Promise<string[]> {
  const queries: string[] = []
  const experiment = await readExperiment(projectDir, signal)
  const archive = await readIdeas(projectDir, signal)
  const bound = experiment?.idea !== undefined ? archive.ideas.find((idea) => idea.name === experiment.idea) : undefined
  const top = [...archive.ideas].filter((idea) => idea.novel !== false).sort((a, b) => ideaTotalScore(b) - ideaTotalScore(a))[0]
  const idea = bound ?? top
  if (idea !== undefined) queries.push(idea.title)
  if (project.title.trim().length > 0) queries.push(project.title.trim())
  return [...new Set(queries)].slice(0, 2)
}

async function writeCitationReport(
  projectDir: string,
  project: ProjectConfig,
  queries: readonly string[],
  failures: ReadonlyArray<{ query: string; reason: string }>,
  papers: readonly FoundPaper[],
  registered: ReadonlySet<string>,
  engine: string,
  signal?: AbortSignal,
): Promise<string> {
  const rel = join(project.dirs.reports, CITATION_REPORT).split(/[\\/]/).join('/')
  const lines = [
    '# 引用候选清单',
    '',
    `项目：${project.title}`,
    `检索引擎：${engine}　检索词 ${queries.length} 个　命中候选 ${papers.length} 条（已全部入库）`,
    `更新时间：${new Date().toISOString()}`,
    '',
    '## 检索词',
    '',
    ...queries.map((query, index) => `${String(index + 1)}. ${query}`),
    '',
  ]
  if (failures.length > 0) {
    lines.push('## 检索失败的词', '', ...failures.map((item) => `- ${item.query}：${item.reason}`), '')
  }
  lines.push(
    '## 候选文献（键可直接引用，references.bib 用面板「导出 references.bib」生成）',
    '',
    ...(papers.length === 0
      ? ['（没有命中候选——换个更具体的检索词重试）']
      : papers.map((paper, index) =>
          [
            `${String(index + 1)}. **${paper.title}**`,
            `   键 \`${paper.key}\`　${paper.authors.slice(0, 3).join(', ')}${paper.authors.length > 3 ? ' 等' : ''}，${String(paper.year)}${paper.venue === undefined ? '' : `，${paper.venue}`}${paper.citationCount === undefined ? '' : `，被引 ${String(paper.citationCount)}`}${registered.has(paper.key) ? '　（已入库）' : ''}`,
            paper.abstract === undefined ? '' : `   摘要：${headText(paper.abstract, ABSTRACT_HEAD)}`,
          ]
            .filter((line) => line.length > 0)
            .join('\n'),
        )),
    '',
  )
  await writeWorkspaceText(projectDir, rel, lines.join('\n'), signal)
  return rel
}

// ── 写作素材包 ──────────────────────────────────────────────────────────────

/**
 * 把散落的产物汇成一页写作素材：想法、新颖性结论、登记数值、图表清单、
 * 实验报告节选、文献库条目。不生成论文正文——执行者是会话里的 AI，按素材写。
 */
export async function writeupBrief(
  projectDir: string,
  signal?: AbortSignal,
): Promise<{ report: string; counts: { registry: number; figures: number; library: number; hasExperimentReport: boolean } }> {
  const project = await readProject(projectDir, signal)
  const archive = await readIdeas(projectDir, signal)
  const experiment = await readExperiment(projectDir, signal)
  const registry = await readRegistry(projectDir, project, signal)
  const library = await readLibrary(projectDir, project.dirs.library, signal)

  const bound = experiment?.idea !== undefined ? archive.ideas.find((idea) => idea.name === experiment.idea) : undefined
  const idea = bound ?? [...archive.ideas].sort((a, b) => ideaTotalScore(b) - ideaTotalScore(a))[0] ?? null

  const figuresDir = resolveInside(projectDir, project.dirs.figures)
  const figureNames = figuresDir === null ? [] : await listFiles(figuresDir, '列出图表目录', signal)
  const figures = figureNames
    .filter((name) => /\.(png|jpe?g|gif|webp|svg|pdf)$/i.test(name))
    .slice(0, MAX_BRIEF_FIGURES)

  const experimentReportPath = resolveInside(projectDir, join(project.dirs.reports, EXPERIMENT_REPORT))
  const experimentReport = experimentReportPath === null ? null : await readTextFile(experimentReportPath, '读取实验报告', signal)

  const rel = join(project.dirs.reports, WRITING_BRIEF).split(/[\\/]/).join('/')
  await writeWorkspaceText(projectDir, rel, renderBrief(project, idea, registry.entries, figures, library.entries.slice(0, MAX_BRIEF_LIBRARY), experimentReport), signal)
  return {
    report: rel,
    counts: {
      registry: registry.entries.length,
      figures: figures.length,
      library: library.entries.length,
      hasExperimentReport: experimentReport !== null,
    },
  }
}

function renderBrief(
  project: ProjectConfig,
  idea: Idea | null,
  registryEntries: ReadonlyArray<{ key: string; label: string; value: number | string; unit?: string }>,
  figures: readonly string[],
  libraryEntries: ReadonlyArray<LibraryEntry>,
  experimentReport: string | null,
): string {
  const lines = [
    '# 写作素材包',
    '',
    `项目：${project.title}（${project.kind === 'paper' ? '科研论文' : '数学建模竞赛'}，${project.language === 'zh' ? '中文' : '英文'}，${project.engine}）`,
    `生成时间：${new Date().toISOString()}`,
    '',
    '## 研究想法',
    '',
    ...(idea === null
      ? ['（还没有生成想法——先在「研究」页出题，或直接按项目标题写）']
      : [
          `**${idea.title}**（\`${idea.name}\`）`,
          `重要性 ${String(idea.interestingness)} / 可行性 ${String(idea.feasibility)} / 新颖性 ${String(idea.novelty)}`,
          '',
          '### 实验方案',
          '',
          idea.experiment.trim(),
          ...(idea.motivation === undefined || idea.motivation.trim().length === 0 ? [] : ['', '### 动机', '', idea.motivation.trim()]),
        ]),
    '',
    '## 新颖性结论',
    '',
    ...(idea === null || idea.novel === undefined
      ? ['（尚未判定——评审会问「与已有工作的差异」，写相关工作前先补新颖性验证）']
      : idea.novel
        ? [
            '新颖（检索后未发现显著重叠）。',
            idea.evidence !== undefined && idea.evidence.length > 0 ? `判定依据的对照文献：${idea.evidence.map((key) => `\`${key}\``).join('、')}——相关工作章节应讨论它们。` : '',
          ]
        : ['**撞车**：这条想法与已有工作显著重叠，论文必须明确说明差异点，否则不要继续写实验结论。']),
    '',
    '## 登记数值（论文里的数只能来自这里）',
    '',
    ...(registryEntries.length === 0
      ? ['（登记表为空）']
      : ['| 键 | 含义 | 值 |', '|---|---|---|', ...registryEntries.map((entry) => `| \`${entry.key}\` | ${entry.label} | ${formatValue(entry)} |`)]),
    '',
    '## 图表清单（正文要逐张讨论）',
    '',
    ...(figures.length === 0 ? ['（figures 目录没有图）'] : figures.map((name) => `- \`${relPath(project.dirs.figures, name)}\``)),
    '',
    '## 实验报告节选',
    '',
    ...(experimentReport === null ? ['（还没有实验报告——先跑完实验闭环）'] : ['```markdown', headText(experimentReport, MAX_REPORT_HEAD), '```']),
    '',
    '## 文献库条目',
    '',
    ...(libraryEntries.length === 0
      ? ['（文献库为空）']
      : libraryEntries.map((entry) => `- \`${entry.key}\`　${entry.title}（${entry.authors[0] ?? '?'} 等，${String(entry.year)}${entry.venue === undefined ? '' : `，${entry.venue}`}）`)),
    '',
    '## 写作提醒',
    '',
    '- 每个数值都要能在登记表找到键；没有登记的数不要写。',
    '- 每张图都要在正文里被引用并解释；没有讨论的图不要放。',
    '- 引用只引文献库登记过的键；写完用面板「导出 references.bib」生成文献表。',
    '- 章节结构与段落写法见 `mma_guide(topic="paper-structure")` 与 `mma_guide(topic="writing")`。',
    '',
  ]
  return `${lines.filter((line, index) => !(line === '' && index > 0 && lines[index - 1] === '')).join('\n')}\n`
}
