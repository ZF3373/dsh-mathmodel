import { extname, join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { Idea, IdeaArchive, ProjectConfig } from '../types.js'
import { listFiles, readTextFile } from '../fs.js'
import { resolveInside } from '../paths.js'
import { readProject } from '../project.js'
import { readLibrary } from '../library/registry.js'
import { ideasToPromptBlock, readIdeas, renderIdeaReport, toIdea, upsertIdeas, writeIdeas } from '../ideation/state.js'
import { IDEA_FIRST_PROMPT, IDEA_REFLECTION_PROMPT, IDEA_SYSTEM_PROMPT } from '../ideation/prompts.js'
import { asString } from '../parse.js'
import type { ResearchOptions } from '../tools/shared.js'
import { extractJsonObject, extractThought, generateConversation, saysDone, type GenerationMessage } from './generation.js'
import { writeWorkspaceText } from './files.js'

const CODE_EXTENSIONS = ['.py', '.jl', '.m', '.R', '.r', '.ipynb', '.ts', '.js', '.typ', '.tex', '.md']
const MAX_CODE_FILES = 6
const MAX_CODE_CHARS = 6000
const MAX_LIBRARY_TITLES = 40
/** 一个想法最多重跑几次；连续解析不出来就跳过它，不拖垮整批。 */
const MAX_ATTEMPTS = 3

export const IDEA_REPORT = 'IDEA_REPORT.md'

function taskDescription(project: ProjectConfig, direction: string): string {
  const lines = [
    `项目类型：${project.kind === 'paper' ? '科研论文' : '数学建模竞赛'}`,
    `题目/标题：${project.title}`,
    project.contest === undefined ? '' : `赛事：${project.contest}`,
    `论文语言：${project.language === 'zh' ? '中文' : '英文'}`,
    `排版引擎：${project.engine}`,
    project.subProblems === undefined ? '' : `子问题数：${project.subProblems}`,
    direction.trim().length === 0 ? '' : `本轮研究方向：${direction.trim()}`,
  ]
  return lines.filter((line) => line.length > 0).join('\n')
}

function snippet(rel: string, text: string): string {
  return `----- ${rel} -----\n${text.length > MAX_CODE_CHARS ? `${text.slice(0, MAX_CODE_CHARS)}\n…（截断）` : text}`
}

/** 代码摘要：主实验脚本优先，其余按路径排序取前几个源文件。 */
async function codeDigest(root: string, project: ProjectConfig, signal?: AbortSignal): Promise<{ text: string; files: string[] }> {
  const codeDir = resolveInside(root, project.dirs.code)
  if (codeDir === null) return { text: '(代码目录路径非法)', files: [] }
  const absolute = await listFiles(codeDir, '列出代码文件', signal)
  const relative = absolute
    .map((file) => file.slice(codeDir.length + 1).split(/[\\/]/).join('/'))
    .filter((file) => CODE_EXTENSIONS.includes(extname(file).toLowerCase()))
    .sort((a, b) => {
      const rank = (value: string) => (/experiment|main|model|solve/i.test(value) ? 0 : 1)
      return rank(a) - rank(b) || a.localeCompare(b)
    })
  const chosen = relative.slice(0, MAX_CODE_FILES)
  const parts: string[] = []
  for (const file of chosen) {
    const text = await readTextFile(join(codeDir, file), '读取代码文件', signal)
    if (text !== null) parts.push(snippet(`${project.dirs.code}/${file}`, text))
  }
  return {
    text: parts.length === 0 ? '(代码目录为空，或没有可读取的源文件)' : parts.join('\n\n'),
    files: relative,
  }
}

async function libraryDigest(root: string, project: ProjectConfig, signal?: AbortSignal): Promise<string> {
  const library = await readLibrary(root, project.dirs.library, signal)
  if (library.entries.length === 0) return '(文献库为空)'
  return library.entries
    .slice(0, MAX_LIBRARY_TITLES)
    .map((entry) => `- ${entry.title}（${entry.authors[0] ?? '?'} ${String(entry.year)}）`)
    .join('\n')
}

/** 跑完一个想法的「出题 + 多轮反思」，返回收敛后的想法；三轮重跑仍失败返回 null。 */
async function oneIdea(
  ctx: Context,
  firstPrompt: string,
  reflections: number,
  signal?: AbortSignal,
): Promise<{ idea: Idea; model: string } | { error: string }> {
  let lastError = '模型未返回内容'
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    signal?.throwIfAborted()
    try {
      const messages: GenerationMessage[] = [
        { role: 'user', text: attempt === 0 ? firstPrompt : `${firstPrompt}\n\n（上一次输出无法解析为规定 JSON，请严格按格式重来。）` },
      ]
      let parsed: Record<string, unknown> = {}
      let thought = ''
      let model = ''
      let rounds = 0
      for (let round = 1; round <= reflections; round += 1) {
        const outcome = await generateConversation(ctx, IDEA_SYSTEM_PROMPT, messages, signal)
        model = outcome.model
        thought = outcome.text
        parsed = extractJsonObject(outcome.text)
        rounds = round
        messages.push({ role: 'assistant', text: outcome.text })
        if (saysDone(outcome.text) || round === reflections) break
        messages.push({
          role: 'user',
          text: IDEA_REFLECTION_PROMPT.replace('{current_round}', String(round + 1)).replaceAll('{num_reflections}', String(reflections)),
        })
      }
      const idea = toIdea(parsed, new Date().toISOString(), extractThought(thought))
      if (idea !== null) return { idea: { ...idea, reflections: rounds }, model }
      lastError = '模型没有给出 Name/Title/Experiment 齐全的 JSON'
    } catch (error) {
      if (error instanceof RemoteError && error.code === 'mathmodel/model-unavailable') throw error
      if (signal?.aborted === true) throw error
      lastError = error instanceof Error ? error.message : String(error)
    }
  }
  return { error: lastError }
}

export type IdeaGenerationResult = {
  ideas: Idea[]
  added: number
  updated: number
  report: string
  reviewer: string
  skipped: string[]
}

function uniqueIdeaName(base: string, running: readonly Idea[], start: number): string {
  for (let suffix = start; ; suffix += 1) {
    const tail = `-${suffix}`
    const candidate = `${base.slice(0, 64 - tail.length)}${tail}`
    if (!running.some((item) => item.name === candidate)) return candidate
  }
}

/**
 * 生成一批新想法，写入 .mma/ideas.json 并重渲染 reports/IDEA_REPORT.md。
 * 档案整体回喂给模型，所以重复点「再想几个」不会出重复想法。
 */
export async function generateIdeas(
  ctx: Context,
  projectDir: string,
  input: { direction?: string; count?: number; reflections?: number },
  options: ResearchOptions,
  signal?: AbortSignal,
): Promise<IdeaGenerationResult> {
  const project = await readProject(projectDir, signal)
  const direction = asString(input.direction)
  const count = Math.min(Math.max(input.count ?? options.ideaCount, 1), 20)
  const reflections = Math.min(Math.max(input.reflections ?? options.ideaReflections, 1), 6)
  const archive = await readIdeas(projectDir, signal)
  const code = await codeDigest(projectDir, project, signal)
  const library = await libraryDigest(projectDir, project, signal)

  const firstPrompt = IDEA_FIRST_PROMPT.replace('{task_description}', taskDescription(project, direction))
    .replace('{code}', code.text)
    .replace('{library}', library)
    .replace('{direction}', direction.trim().length === 0 ? '' : `本轮必须围绕：${direction.trim()}`)
    .replaceAll('{num_reflections}', String(reflections))

  const generated: Idea[] = []
  const running = [...archive.ideas]
  const skipped: string[] = []
  let modelUsed = ''
  for (let index = 0; index < count; index += 1) {
    const prompt = firstPrompt.replace('{prev_ideas_string}', ideasToPromptBlock(running))
    const outcome = await oneIdea(ctx, prompt, reflections, signal)
    if ('error' in outcome) {
      skipped.push(`第 ${index + 1} 个：${outcome.error}`)
      continue
    }
    modelUsed = outcome.model
    let idea = outcome.idea
    // 同批次内也可能撞名，加序号后缀保住两条；后缀不能把 64 字符上限撑爆。
    if (running.some((item) => item.name === idea.name)) {
      idea = { ...idea, name: uniqueIdeaName(idea.name, running, generated.length + 1) }
    }
    running.push(idea)
    generated.push(idea)
  }

  if (generated.length === 0) {
    throw new RemoteError('mathmodel/invalid-response', `没有生成出可用想法：${skipped.join('；') || '模型未返回内容'}`, {})
  }
  const result = await upsertIdeas(projectDir, generated, direction, signal)
  const report = await writeIdeaReport(projectDir, project, result.archive, signal)
  return { ideas: result.archive.ideas, added: result.added, updated: result.updated, report, reviewer: modelUsed, skipped }
}

/** 针对单个想法再打磨一轮；已得出的新颖性结论与证据保留。 */
export async function refineIdea(
  ctx: Context,
  projectDir: string,
  input: { name: string; instruction?: string },
  signal?: AbortSignal,
): Promise<{ idea: Idea; report: string }> {
  const project = await readProject(projectDir, signal)
  const archive = await readIdeas(projectDir, signal)
  const target = archive.ideas.find((idea) => idea.name === input.name)
  if (target === undefined) {
    throw new RemoteError('mathmodel/invalid-args', `想法不存在：${input.name}`, { violations: [`想法不存在：${input.name}`] })
  }
  const instruction = asString(input.instruction).trim()
  const prompt = [
    taskDescription(project, archive.direction ?? ''),
    `当前想法：\n${JSON.stringify(
      { Name: target.name, Title: target.title, Experiment: target.experiment, Interestingness: target.interestingness, Feasibility: target.feasibility, Novelty: target.novelty },
      null,
      2,
    )}`,
    instruction.length === 0
      ? '请把它改得更聚焦、更可验证，并复核三项评分。'
      : `用户的修改要求：${instruction}`,
    IDEA_REFLECTION_PROMPT.replace('{current_round}', '1').replaceAll('{num_reflections}', '1'),
  ].join('\n\n')
  const outcome = await oneIdea(ctx, prompt, 1, signal)
  if ('error' in outcome) throw new RemoteError('mathmodel/invalid-response', `想法精炼失败：${outcome.error}`, {})
  const previous = target
  const next: Idea = {
    ...outcome.idea,
    name: previous.name,
    ...(previous.novel === undefined ? {} : { novel: previous.novel }),
    ...(previous.evidence === undefined ? {} : { evidence: previous.evidence }),
    ...(previous.score === undefined ? {} : { score: previous.score }),
    reflections: (previous.reflections ?? 0) + 1,
  }
  await upsertIdeas(projectDir, [next], undefined, signal)
  const refreshed = await readIdeas(projectDir, signal)
  const report = await writeIdeaReport(projectDir, project, refreshed, signal)
  return { idea: next, report }
}

/** 删除一个想法（面板清理动作），同时重渲染报告。 */
export async function removeIdea(projectDir: string, name: string, signal?: AbortSignal): Promise<{ removed: boolean; report: string }> {
  const project = await readProject(projectDir, signal)
  const archive = await readIdeas(projectDir, signal)
  const kept = archive.ideas.filter((idea) => idea.name !== name)
  await writeIdeas(projectDir, { ...archive, ideas: kept }, signal)
  const report = await writeIdeaReport(projectDir, project, { ...archive, ideas: kept }, signal)
  return { removed: kept.length !== archive.ideas.length, report }
}

/** 读想法档案 + 报告路径，给面板一次性拿全。 */
export async function readIdeaBoard(projectDir: string, signal?: AbortSignal): Promise<{ archive: IdeaArchive; report: string; hasReport: boolean }> {
  const project = await readProject(projectDir, signal)
  const archive = await readIdeas(projectDir, signal)
  const report = join(project.dirs.reports, IDEA_REPORT).split(/[\\/]/).join('/')
  const hasReport = (await readTextFile(resolveInside(projectDir, report) ?? report, '读取想法报告', signal)) !== null
  return { archive, report, hasReport }
}

export async function writeIdeaReport(projectDir: string, project: ProjectConfig, archive: IdeaArchive, signal?: AbortSignal): Promise<string> {
  const rel = join(project.dirs.reports, IDEA_REPORT).split(/[\\/]/).join('/')
  await writeWorkspaceText(projectDir, rel, renderIdeaReport(archive, project.title), signal)
  return rel
}
