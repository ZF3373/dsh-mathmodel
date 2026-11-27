import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { Idea, LibraryEntryInput, ProjectConfig } from '../types.js'
import { readProject } from '../project.js'
import { readLibrary, upsertLibraryEntries } from '../library/registry.js'
import { dedupePapers, searchPapers, toLibraryInput, type FoundPaper } from '../literature/search.js'
import { NOVELTY_ROUND_PROMPT, NOVELTY_SYSTEM_PROMPT } from '../ideation/prompts.js'
import { readIdeas, upsertIdeas } from '../ideation/state.js'
import { asString, headText } from '../parse.js'
import type { ResearchOptions } from '../tools/shared.js'
import { extractJsonObject, generateConversation, type GenerationMessage } from './generation.js'
import { writeWorkspaceText } from './files.js'

export const NOVELTY_REPORT = 'NOVELTY_REPORT.md'

export type NoveltyVerdict = {
  idea: string
  title: string
  novel: boolean
  rounds: number
  queries: string[]
  /** 判定过程中命中的相关文献键（已写入文献库） */
  evidence: string[]
  /** 模型最后一轮的推理，用于报告 */
  rationale: string
  engine: string
  model: string
  decidedAt: string
}

function papersToBlock(papers: readonly FoundPaper[]): string {
  if (papers.length === 0) return '（没有检索结果）'
  return papers
    .map(
      (paper, index) =>
        `${String(index)}: ${paper.title}. ${paper.authors.join(', ')}. ${paper.venue ?? '未知 venue'}, ${String(paper.year)}. 引用数 ${String(paper.citationCount ?? 0)}.\n摘要: ${paper.abstract ?? '(无摘要)'}`,
    )
    .join('\n\n')
}

function ideaBlock(idea: Idea): string {
  return JSON.stringify({ Name: idea.name, Title: idea.title, Experiment: idea.experiment, Novelty: idea.novelty })
}

/** 面板检索：按关键词取回文献，顺带标出哪些键已在库里，避免重复入库。 */
export async function searchLiterature(
  projectDir: string,
  input: { query: string; engine?: string; limit?: number },
  options: ResearchOptions,
  signal?: AbortSignal,
): Promise<{ papers: Array<FoundPaper & { registered: boolean }>; engine: string }> {
  const project = await readProject(projectDir, signal)
  const engine = resolveEngine(input.engine, options.literatureEngine)
  const query = asString(input.query)
  if (query.trim().length === 0) throw new RemoteError('mathmodel/invalid-args', 'query 不能为空', { violations: ['query 不能为空'] })
  const papers = dedupePapers(await searchPapers(query, { engine, limit: input.limit ?? options.searchLimit, s2ApiKey: options.s2ApiKey, signal }))
  const library = await readLibrary(projectDir, project.dirs.library, signal)
  const known = new Set(library.entries.map((entry) => entry.key))
  return { papers: papers.map((paper) => ({ ...paper, registered: known.has(paper.key) })), engine }
}

/** 面板勾选入库；按 key 覆盖，已有条目会被刷新元数据。 */
export async function registerPapers(
  projectDir: string,
  papers: readonly FoundPaper[],
  signal?: AbortSignal,
): Promise<{ stored: number; total: number; keys: string[] }> {
  const project = await readProject(projectDir, signal)
  if (papers.length === 0) throw new RemoteError('mathmodel/invalid-args', '没有要登记的文献', { violations: ['papers 不能为空'] })
  const inputs: LibraryEntryInput[] = papers.slice(0, 100).map(toLibraryInput)
  return upsertLibraryEntries(projectDir, project.dirs.library, inputs, () => new Date().toISOString(), signal)
}

function resolveEngine(value: string | undefined, fallback: ResearchOptions['literatureEngine']): ResearchOptions['literatureEngine'] {
  return value === 'openalex' || value === 'semanticscholar' ? value : fallback
}

/**
 * 多轮检索 + 判定，直到模型写下 "Decision made: novel./not novel." 或用尽轮数。
 * 命中的文献顺手登记进文献库，判定依据的键写回想法，报告落 reports/NOVELTY_REPORT.md。
 */
export async function checkNovelty(
  ctx: Context,
  projectDir: string,
  input: { name: string; rounds?: number; engine?: string },
  options: ResearchOptions,
  signal?: AbortSignal,
): Promise<{ verdict: NoveltyVerdict; report: string; registered: string[] }> {
  const project = await readProject(projectDir, signal)
  const archive = await readIdeas(projectDir, signal)
  const idea = archive.ideas.find((item) => item.name === input.name)
  if (idea === undefined) {
    throw new RemoteError('mathmodel/invalid-args', `想法不存在：${input.name}；请先生成想法`, {
      violations: [`想法不存在：${input.name}`],
    })
  }
  const engine = resolveEngine(input.engine ?? options.literatureEngine, options.literatureEngine)
  const rounds = Math.min(Math.max(input.rounds ?? options.noveltyRounds, 1), 10)
  const system = NOVELTY_SYSTEM_PROMPT.replace('{search_limit}', String(options.searchLimit))
    .replaceAll('{num_rounds}', String(rounds))
    .replace('{task_description}', `项目：${project.kind === 'paper' ? '科研论文' : '数学建模竞赛'} — ${project.title}`)

  const messages: GenerationMessage[] = []
  const queries: string[] = []
  const seen = new Map<string, FoundPaper>()
  let lastResults = ''
  let novel = false
  let decided = false
  let rationale = ''
  let model = ''

  for (let round = 1; round <= rounds; round += 1) {
    signal?.throwIfAborted()
    const prompt = NOVELTY_ROUND_PROMPT.replace('{current_round}', String(round))
      .replaceAll('{num_rounds}', String(rounds))
      .replace('{idea}', ideaBlock(idea))
      .replace('{last_query_results}', lastResults)
    messages.push({ role: 'user', text: round === 1 ? `${system}\n\n${prompt}` : prompt })
    const outcome = await generateConversation(ctx, system, messages, signal)
    model = outcome.model
    messages.push({ role: 'assistant', text: outcome.text })
    rationale = outcome.text
    const lowered = outcome.text.toLowerCase()
    const hit = /decision made:\s*not\s*novel/.test(lowered)
    const pass = !hit && /decision made:\s*novel/.test(lowered)
    if (hit || pass) {
      novel = pass
      decided = true
      break
    }
    let query = ''
    try {
      const parsed = extractJsonObject(outcome.text)
      query = asString(parsed.Query ?? parsed.query)
    } catch {
      query = ''
    }
    if (query.trim().length === 0) {
      lastResults = '（模型本轮没有给出检索词，请给出 Query 或直接下结论）'
      continue
    }
    queries.push(query.trim())
    let papers: FoundPaper[] = []
    try {
      papers = dedupePapers(await searchPapers(query, { engine, limit: options.searchLimit, s2ApiKey: options.s2ApiKey, signal }))
    } catch (error) {
      if (error instanceof RemoteError && error.code === 'mathmodel/search-unavailable') {
        throw new RemoteError('mathmodel/search-unavailable', `第 ${round} 轮检索失败：${error.message}`, {})
      }
      throw error
    }
    for (const paper of papers) seen.set(paper.key, paper)
    lastResults = papersToBlock(papers)
    if (round === rounds) novel = false
  }

  if (!decided) {
    // 用尽轮数仍没结论：按 AI-Scientist 的保守口径判不新颖，并在报告里说明。
    rationale = `${rationale}\n\n（用尽 ${rounds} 轮仍未给出结论，按保守口径判为不新颖。）`
  }

  const fresh = [...seen.values()].filter((paper) => paper.abstract !== undefined || paper.citationCount !== undefined)
  const registered = fresh.length === 0 ? [] : (await registerPapers(projectDir, fresh.slice(0, 30), signal)).keys
  await upsertIdeas(
    projectDir,
    [{ ...idea, novel, evidence: registered.length > 0 ? registered : [...seen.keys()].slice(0, 30), createdAt: idea.createdAt }],
    undefined,
    signal,
  )
  const verdict: NoveltyVerdict = {
    idea: idea.name,
    title: idea.title,
    novel,
    rounds: queries.length === 0 ? 1 : queries.length,
    queries,
    evidence: registered.length > 0 ? registered : [...seen.keys()],
    rationale: headText(rationale, 6000),
    engine,
    model,
    decidedAt: new Date().toISOString(),
  }
  const report = await writeNoveltyReport(projectDir, project, verdict, [...seen.values()], signal)
  return { verdict, report, registered }
}

async function writeNoveltyReport(
  projectDir: string,
  project: ProjectConfig,
  verdict: NoveltyVerdict,
  papers: readonly FoundPaper[],
  signal?: AbortSignal,
): Promise<string> {
  const byKey = new Map(papers.map((paper) => [paper.key, paper]))
  const rel = join(project.dirs.reports, NOVELTY_REPORT).split(/[\\/]/).join('/')
  const lines = [
    '# 新颖性验证报告',
    '',
    `想法：${verdict.title}（\`${verdict.idea}\`）`,
    `结论：**${verdict.novel ? '新颖' : '与已有工作显著重叠'}**`,
    `检索引擎：${verdict.engine}　实际检索轮数：${verdict.rounds}　判定时间：${verdict.decidedAt}`,
    '',
    '## 检索记录',
    '',
    ...(verdict.queries.length === 0 ? ['（没有产生检索词）'] : verdict.queries.map((query, index) => `${String(index + 1)}. ${query}`)),
    '',
    '## 命中的相关文献',
    '',
    ...(verdict.evidence.length === 0
      ? ['（没有命中可登记的文献）']
      : verdict.evidence.slice(0, 30).map((key) => {
          const paper = byKey.get(key)
          return paper === undefined ? `- \`${key}\`` : `- **${paper.title}**（${paper.authors[0] ?? '?'} 等, ${String(paper.year)}, ${paper.venue ?? '未知'}）— 键 \`${key}\`${paper.citationCount === undefined ? '' : `，被引 ${String(paper.citationCount)}`}`
        })),
    '',
    '## 评审推理',
    '',
    verdict.rationale.trim().length === 0 ? '（模型没有给出推理）' : verdict.rationale.trim(),
    '',
  ]
  await writeWorkspaceText(projectDir, rel, lines.join('\n'), signal)
  return rel
}
