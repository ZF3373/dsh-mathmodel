import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import { copyFile, mkdir, rm, stat } from 'node:fs/promises'
import type { Context } from '@deepseek-ai/cordis'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { ExperimentRun, ExperimentState, ProjectConfig, RegistryEntryInput } from '../types.js'
import { readProject } from '../project.js'
import { readRegistry, upsertEntries } from '../registry.js'
import { readIdeas } from '../ideation/state.js'
import { listFiles, readTextFile } from '../fs.js'
import { resolveInside } from '../paths.js'
import { headText } from '../parse.js'
import {
  emptyExperiment,
  experimentReportPath,
  experimentSummary,
  makeRun,
  readExperiment,
  renderExperimentReport,
  sanitizePlan,
  writeExperiment,
} from '../experiment/state.js'
import { EXPERIMENT_CODER_PROMPT, EXPERIMENT_NOTES_PROMPT, EXPERIMENT_PLAN_PROMPT } from '../ideation/prompts.js'
import { researchOptions, type ResearchOptions, type ToolOptions } from '../tools/shared.js'
import { extractJsonArray, extractJsonObject, extractThought, generateConversation, saysDone, stripCodeFence } from './generation.js'
import { runnerSource, shellQuote } from './figure.js'
import { writeWorkspaceText } from './files.js'

type ShellService = {
  resolve(request: Record<string, unknown>): Record<string, unknown>
  execute(spec: Record<string, unknown>): Promise<{
    result(): Promise<{ exitCode: number | null; stdout?: { text?: string }; stderr?: { text?: string } }>
  }>
}

const SCRIPT_HINTS = [/experiment/i, /main/i, /solve/i, /model/i]
const MAX_SCRIPT_CHARS = 60_000
const BASELINE_CHARS = 1500
const ALL_COMPLETED = 'ALL_COMPLETED'

function shellOf(ctx: Context): ShellService {
  const shell = ctx.get('shell') as ShellService | undefined
  if (shell === undefined) throw new RemoteError('mathmodel/shell-unavailable', '宿主 shell 服务不可用，无法执行实验脚本', {})
  return shell
}

function relative(root: string, target: string): string {
  return target.slice(root.length + 1).split(/[\\/]/).join('/')
}

/** 猜主实验脚本：名字最像的优先，其次第一个源文件。 */
async function guessScript(root: string, codeDir: string, signal?: AbortSignal): Promise<string> {
  const files = (await listFiles(codeDir, '列出代码文件', signal))
    .map((file) => relative(codeDir, file))
    .filter((file) => /\.(py|jl|m|R|r)$/i.test(file) && !file.includes('/figures/'))
    .sort()
  if (files.length === 0) return ''
  const codeRel = relative(root, codeDir)
  for (const hint of SCRIPT_HINTS) {
    const hit = files.find((file) => hint.test(file))
    if (hit !== undefined) return `${codeRel}/${hit}`
  }
  return `${codeRel}/${files[0]}`
}

async function ensureState(projectDir: string, input: { idea?: string; script?: string }, signal?: AbortSignal): Promise<ExperimentState> {
  const existing = await readExperiment(projectDir, signal)
  if (existing !== null) return existing
  const project = await readProject(projectDir, signal)
  const codeDir = resolveInside(projectDir, project.dirs.code)
  const explicit = input.script?.trim() ?? ''
  const script = explicit.length > 0 ? explicit : codeDir === null ? '' : await guessScript(projectDir, codeDir, signal)
  return writeExperiment(projectDir, emptyExperiment({ ...(input.idea?.trim() === undefined || input.idea.trim().length === 0 ? {} : { idea: input.idea.trim() }), script }), signal)
}

/** 绑定想法 / 指定脚本 / 直接给定实验计划。 */
export async function bindExperiment(projectDir: string, input: { idea?: string; script?: string; plan?: string[] }, signal?: AbortSignal): Promise<ExperimentState> {
  const state = await ensureState(projectDir, input, signal)
  const plan = input.plan === undefined ? state.plan : sanitizePlan(input.plan)
  return writeExperiment(
    projectDir,
    {
      ...state,
      ...(input.idea?.trim() === undefined || input.idea.trim().length === 0 ? {} : { idea: input.idea.trim() }),
      ...(input.script?.trim() === undefined || input.script.trim().length === 0 ? {} : { script: input.script.trim() }),
      plan,
    },
    signal,
  )
}

export async function experimentBoard(projectDir: string, options: ToolOptions, signal?: AbortSignal) {
  const project = await readProject(projectDir, signal)
  const state = await readExperiment(projectDir, signal)
  const registry = await readRegistry(projectDir, project, signal)
  const archive = await readIdeas(projectDir, signal)
  const research = researchOptions(options)
  return {
    project: { title: project.title, code: project.dirs.code, reports: project.dirs.reports, results: project.dirs.results },
    state,
    summary: state === null ? null : experimentSummary(state),
    limits: { maxRuns: research.experimentMaxRuns, maxIters: research.experimentMaxIters, timeoutMs: research.experimentTimeoutMs },
    ideas: archive.ideas.map((idea) => ({ name: idea.name, title: idea.title, novel: idea.novel })),
    registryTotal: registry.entries.length,
  }
}

/** 只让模型规划实验清单，不改代码。 */
export async function planExperiments(
  ctx: Context,
  projectDir: string,
  input: { idea?: string; script?: string },
  options: ToolOptions,
  signal?: AbortSignal,
): Promise<{ plan: string[]; state: ExperimentState }> {
  const research = researchOptions(options)
  const project = await readProject(projectDir, signal)
  const state = await ensureState(projectDir, input, signal)
  const idea = await ideaTarget(projectDir, state.idea, input.idea, signal)
  const registry = await readRegistry(projectDir, project, signal)
  const baseline =
    registry.entries.length === 0
      ? '（还没有登记任何基线结果）'
      : headText(JSON.stringify(registry.entries.map((entry) => ({ [entry.key]: entry.value }))), BASELINE_CHARS)
  const codeDir = resolveInside(projectDir, project.dirs.code)
  const files = codeDir === null ? [] : (await listFiles(codeDir, '列出代码文件', signal)).map((file) => relative(projectDir, file))
  const prompt = EXPERIMENT_PLAN_PROMPT.replace('{title}', idea.title)
    .replace('{experiment}', idea.experiment)
    .replace('{code_files}', files.length === 0 ? '（代码目录为空）' : files.map((file) => `- ${file}`).join('\n'))
    .replace('{script}', state.script)
    .replace('{baseline}', baseline)
    .replaceAll('{max_runs}', String(research.experimentMaxRuns))
  const outcome = await generateConversation(ctx, '你是实验规划助手。只输出规定格式的 JSON，不要解释。', [{ role: 'user', text: prompt }], signal)
  const plan = parsePlan(outcome.text)
  const next = await writeExperiment(projectDir, { ...state, plan: (plan.length === 0 ? state.plan : plan).slice(0, research.experimentMaxRuns) }, signal)
  return { plan: next.plan, state: next }
}

/** 兼容裸数组与 {"plan": [...]} 两种形状，元素可以是字符串或带描述字段的对象。 */
function parsePlan(text: string): string[] {
  const direct = sanitizePlan(safeArray(text))
  if (direct.length > 0) return direct
  try {
    const object = extractJsonObject(text)
    return sanitizePlan(object.plan ?? object.Plan ?? object.experiments)
  } catch {
    return []
  }
}

function safeArray(text: string): unknown[] {
  try {
    return extractJsonArray(text)
  } catch {
    return []
  }
}

async function ideaTarget(
  projectDir: string,
  boundIdea: string | undefined,
  override: string | undefined,
  signal?: AbortSignal,
): Promise<{ title: string; experiment: string }> {
  const name = override?.trim().length ? override.trim() : boundIdea
  if (name === undefined || name.trim().length === 0) {
    return { title: '按现有代码继续推进实验', experiment: '在现有脚本上补齐对照实验与消融，把关键指标登记进结果表。' }
  }
  const archive = await readIdeas(projectDir, signal)
  const idea = archive.ideas.find((item) => item.name === name)
  if (idea === undefined) return { title: name, experiment: '（想法档案里没有这条记录，按标题推进实验）' }
  return { title: idea.title, experiment: idea.experiment }
}

function lastResultBlock(state: ExperimentState): string {
  const last = state.runs[state.runs.length - 1]
  if (last === undefined) return '还没有运行记录。'
  const verdict =
    last.status === 'passed'
      ? `第 ${last.run} 次运行完成，登记 ${last.recordedKeys.length} 个指标`
      : `第 ${last.run} 次运行${last.status === 'timeout' ? '超时' : '失败'}`
  return `${verdict}。\n命令：${last.command}\nstderr 末尾：${last.stderrTail || '（无）'}\nstdout 末尾：${last.stdoutTail || '（无）'}`
}

export type ExperimentStepResult = {
  run: ExperimentRun | null
  state: ExperimentState
  completed: boolean
  report: string
  /** 本轮停在什么原因上，面板直接显示 */
  note: string
}

/**
 * 一次点击推进一步：模型改脚本 → 沙箱跑一次 → 收 final_info.json 登记 → 记档案。
 * 失败时把 stderr 尾部带进下一轮提示让模型自修；连续失败到上限就停在人工介入点。
 */
export async function stepExperiment(
  ctx: Context,
  projectDir: string,
  input: { note?: string; skipCodeChange?: boolean; force?: boolean },
  options: ToolOptions,
  signal?: AbortSignal,
): Promise<ExperimentStepResult> {
  const research = researchOptions(options)
  const project = await readProject(projectDir, signal)
  const state = await ensureState(projectDir, {}, signal)
  if (state.script.trim().length === 0) {
    throw new RemoteError('mathmodel/invalid-args', `${project.dirs.code}/ 下没有可运行的实验脚本，请先在面板指定 script`, { violations: ['script 为空'] })
  }
  if (state.completed) throw new RemoteError('mathmodel/invalid-args', '实验闭环已标记完成；要继续跑请先点「重新开启」', { violations: ['已标记完成'] })
  if (state.consecutiveFailures >= research.experimentMaxIters && input.force !== true) {
    throw new RemoteError(
      'mathmodel/invalid-args',
      `已连续失败 ${state.consecutiveFailures} 次，停在人工介入点：查看最后一次 stderr，改脚本或调大 experimentMaxIters 后再跑`,
      { violations: ['连续失败达到上限'] },
    )
  }
  const nextRun = state.runs.length + 1
  if (nextRun > research.experimentMaxRuns) {
    return close(state, projectDir, `已跑满 ${research.experimentMaxRuns} 次运行上限`, signal)
  }

  const scriptPath = resolveInside(projectDir, state.script)
  const currentScript = scriptPath === null ? null : await readTextFile(scriptPath, '读取实验脚本', signal)
  if (currentScript === null) {
    throw new RemoteError('mathmodel/invalid-args', `实验脚本不存在：${state.script}`, { violations: [`脚本不存在：${state.script}`] })
  }
  const idea = await ideaTarget(projectDir, state.idea, undefined, signal)
  const outDirRel = join(project.dirs.results, `run_${String(nextRun)}`).split(/[\\/]/).join('/')

  let coderText = ''
  if (input.skipCodeChange !== true) {
    const prompt = EXPERIMENT_CODER_PROMPT.replace('{title}', idea.title)
      .replace('{experiment}', idea.experiment)
      .replace('{plan}', state.plan.length === 0 ? '（未规划，自行决定下一个最有信息量的运行）' : state.plan.map((item, index) => `${String(index + 1)}. ${item}`).join('\n'))
      .replaceAll('{done_runs}', String(state.runs.length))
      .replaceAll('{max_runs}', String(research.experimentMaxRuns))
      .replace('{last_result}', lastResultBlock(state))
      .replace('{script}', state.script)
      .replace('{current_script}', headText(currentScript, MAX_SCRIPT_CHARS))
      .replace('{extra}', input.note?.trim().length ? `用户的额外要求：${input.note.trim()}\n` : '')
    const outcome = await generateConversation(
      ctx,
      '你是实验代码工程师。只改主实验脚本，遵守输出契约，返回完整替换内容。',
      [{ role: 'user', text: prompt }],
      signal,
    )
    coderText = outcome.text
    const candidate = stripCodeFence(coderText)
    if (candidate.toUpperCase().includes(ALL_COMPLETED) && candidate.length < 80) {
      return close(state, projectDir, '模型判定 ALL_COMPLETED，实验闭环结束', signal)
    }
    if (candidate.trim().length === 0) throw new RemoteError('mathmodel/invalid-response', '模型没有返回脚本内容', {})
    // 丢掉 --out_dir 会让结果无处可写，进而覆盖掉一个能跑通的脚本，所以拒绝。
    if (!candidate.includes('out_dir')) {
      throw new RemoteError('mathmodel/invalid-response', '模型返回的脚本没有处理 out_dir 参数，已保留原脚本不覆盖', {})
    }
    await backupScript(projectDir, state.script, signal)
    await writeWorkspaceText(projectDir, state.script, `${candidate}\n`, signal)
  }

  const startedAt = new Date().toISOString()
  const started = Date.now()
  const executed = await executeExperiment(ctx, projectDir, state.script, outDirRel, research, signal)
  const recorded = await recordRunResults(projectDir, project, state.script, outDirRel, nextRun, signal)
  const changeNote = extractThought(coderText)
  const entry = makeRun({
    run: nextRun,
    script: state.script,
    command: executed.command,
    outDir: outDirRel,
    status: executed.status,
    exitCode: executed.exitCode,
    startedAt,
    durationMs: Date.now() - started,
    stdout: executed.stdout,
    stderr: executed.stderr,
    recordedKeys: recorded.keys,
    ...(input.note?.trim().length ? { change: input.note.trim() } : changeNote.length === 0 ? {} : { change: changeNote }),
  })
  const next: ExperimentState = {
    ...state,
    runs: [...state.runs, entry],
    consecutiveFailures: executed.status === 'passed' ? 0 : state.consecutiveFailures + 1,
    completed: executed.status === 'passed' && nextRun >= research.experimentMaxRuns,
  }
  const saved = await writeExperiment(projectDir, next, signal)
  const report = await writeExperimentReport(projectDir, saved, signal)
  return {
    run: entry,
    state: saved,
    completed: saved.completed,
    report,
    note:
      executed.status === 'passed'
        ? `第 ${nextRun} 次运行通过，登记 ${recorded.keys.length} 个指标`
        : `第 ${nextRun} 次运行${executed.status === 'timeout' ? '超时' : '失败'}，已连续失败 ${saved.consecutiveFailures} 次`,
  }
}

async function close(state: ExperimentState, projectDir: string, note: string, signal?: AbortSignal): Promise<ExperimentStepResult> {
  const closed = await writeExperiment(projectDir, { ...state, completed: true }, signal)
  const report = await writeExperimentReport(projectDir, closed, signal)
  return { run: null, state: closed, completed: true, report, note }
}

async function executeExperiment(
  ctx: Context,
  projectDir: string,
  scriptRel: string,
  outDirRel: string,
  research: ResearchOptions,
  signal?: AbortSignal,
): Promise<{ status: ExperimentRun['status']; exitCode: number | null; stdout: string; stderr: string; command: string }> {
  const runnerRel = `.mma/tmp/experiment-${randomUUID()}-runner.py`
  const command = `python ${shellQuote(runnerRel)} ${shellQuote(scriptRel)} ${shellQuote(`--out_dir=${outDirRel}`)}`
  const shell = shellOf(ctx)
  try {
    await writeWorkspaceText(projectDir, runnerRel, runnerSource(projectDir), signal)
    const spec = shell.resolve({ command, workdir: projectDir, timeoutMs: research.experimentTimeoutMs, ...(signal === undefined ? {} : { signal }) })
    const result = await (await shell.execute(spec)).result()
    const stdout = result.stdout?.text ?? ''
    const stderr = result.stderr?.text ?? ''
    const timedOut = result.exitCode !== 0 && /timed out|timeout/i.test(stderr)
    return {
      status: result.exitCode === 0 ? 'passed' : timedOut ? 'timeout' : 'failed',
      exitCode: result.exitCode,
      stdout,
      stderr,
      command,
    }
  } catch (error) {
    if (signal?.aborted === true) throw error
    if (error instanceof RemoteError) throw error
    return { status: 'failed', exitCode: null, stdout: '', stderr: error instanceof Error ? error.message : String(error), command }
  } finally {
    await removeQuiet(projectDir, runnerRel)
  }
}

async function removeQuiet(root: string, rel: string): Promise<void> {
  const target = resolveInside(root, rel)
  if (target === null) return
  await rm(target, { force: true }).catch(() => undefined)
}

async function backupScript(projectDir: string, scriptRel: string, signal?: AbortSignal): Promise<string> {
  const source = resolveInside(projectDir, scriptRel)
  if (source === null) return ''
  const info = await stat(source).catch(() => null)
  if (info === null || !info.isFile()) return ''
  const backupRel = `.mma/backups/experiment-${Date.now()}-${randomUUID()}/${scriptRel}`
  const target = resolveInside(projectDir, backupRel)
  if (target === null) return ''
  // 首次备份时 backups/ 还不存在，copyFile 不会自己建父目录。
  await mkdir(dirname(target), { recursive: true })
  await copyFile(source, target).catch(() => undefined)
  return backupRel
}

/** 读 <out_dir>/final_info.json，把标量与 means/stds 形态的指标登记进 results/registry.json。 */
async function recordRunResults(
  projectDir: string,
  project: ProjectConfig,
  scriptRel: string,
  outDirRel: string,
  runNumber: number,
  signal?: AbortSignal,
): Promise<{ keys: string[]; total: number }> {
  const infoPath = resolveInside(projectDir, join(outDirRel, 'final_info.json'))
  const raw = infoPath === null ? null : await readTextFile(infoPath, '读取运行结果', signal)
  if (raw === null) return { keys: [], total: 0 }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return { keys: [], total: 0 }
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return { keys: [], total: 0 }
  const inputs: RegistryEntryInput[] = []
  for (const [metric, value] of Object.entries(parsed as Record<string, unknown>)) {
    const mean = numberFrom(value)
    if (mean === null) continue
    const label = metric.replace(/[^\S\n]+/g, ' ').trim().slice(0, 80) || metric
    inputs.push({ key: `run${runNumber}.${slug(metric)}`.slice(0, 64), label: `${label}（第 ${runNumber} 次运行）`, value: mean, source: scriptRel })
    const spread = typeof value === 'object' && value !== null ? numberFrom((value as Record<string, unknown>).stds) : null
    if (spread !== null) {
      inputs.push({ key: `run${runNumber}.${slug(metric)}_std`.slice(0, 64), label: `${label} 标准差（第 ${runNumber} 次运行）`, value: spread, source: scriptRel })
    }
  }
  if (inputs.length === 0) return { keys: [], total: 0 }
  const result = await upsertEntries(projectDir, project, inputs.slice(0, 100), () => new Date().toISOString(), signal)
  return { keys: result.keys, total: result.total }
}

function numberFrom(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string') {
    const numeric = Number(value)
    return Number.isFinite(numeric) ? numeric : null
  }
  if (Array.isArray(value)) {
    const numbers = value.filter((item): item is number => typeof item === 'number' && Number.isFinite(item))
    if (numbers.length === 0) return null
    return numbers.reduce((sum, item) => sum + item, 0) / numbers.length
  }
  if (typeof value === 'object' && value !== null) return numberFrom((value as Record<string, unknown>).means ?? (value as Record<string, unknown>).mean)
  return null
}

function slug(value: string): string {
  const cleaned = value.toLowerCase().replace(/[^a-z0-9.]+/g, '_').replace(/^_+|_+$/g, '')
  return cleaned.length > 0 ? cleaned : 'metric'
}

export async function writeExperimentReport(projectDir: string, state: ExperimentState, signal?: AbortSignal): Promise<string> {
  const project = await readProject(projectDir, signal)
  const rel = experimentReportPath(project.dirs.reports)
  await writeWorkspaceText(projectDir, rel, renderExperimentReport(state, project.title), signal)
  return rel
}

/** 让模型把运行记录整理成论文素材笔记，追加到实验报告末尾。 */
export async function experimentNotes(ctx: Context, projectDir: string, signal?: AbortSignal): Promise<{ notes: string; report: string }> {
  const project = await readProject(projectDir, signal)
  const state = await readExperiment(projectDir, signal)
  if (state === null || state.runs.length === 0) throw new RemoteError('mathmodel/invalid-args', '还没有运行记录，先跑至少一次实验', { violations: ['没有运行记录'] })
  const registry = await readRegistry(projectDir, project, signal)
  const prompt = EXPERIMENT_NOTES_PROMPT.replace('{done_runs}', String(state.runs.length)).replace(
    '{keys}',
    registry.entries.map((entry) => `${entry.key}=${String(entry.value)}`).join(', ') || '（无）',
  )
  const runs = state.runs.map((run) => ({ run: run.run, status: run.status, keys: run.recordedKeys, change: run.change ?? '' }))
  const outcome = await generateConversation(
    ctx,
    '你是实验记录整理助手。只输出笔记正文，不得引用登记结果之外的数值。',
    [{ role: 'user', text: `${prompt}\n\n运行记录：\n${JSON.stringify(runs, null, 2)}` }],
    signal,
  )
  const notes = extractThought(outcome.text) || outcome.text
  const rel = experimentReportPath(project.dirs.reports)
  const path = resolveInside(projectDir, rel)
  const existing = path === null ? null : await readTextFile(path, '读取实验报告', signal)
  const body = existing ?? renderExperimentReport(state, project.title)
  const stripped = body.replace(/\n## 论文素材笔记\n[\s\S]*$/, '')
  await writeWorkspaceText(projectDir, rel, `${stripped.trimEnd()}\n\n## 论文素材笔记\n\n${notes.trim()}\n`, signal)
  return { notes, report: rel }
}

/** 解除完成状态，允许继续加跑。 */
export async function reopenExperiment(projectDir: string, signal?: AbortSignal): Promise<ExperimentState> {
  const state = await readExperiment(projectDir, signal)
  if (state === null) throw new RemoteError('mathmodel/invalid-args', '还没有实验档案，先跑一次实验或启动计划', { violations: ['没有实验档案'] })
  return writeExperiment(projectDir, { ...state, completed: false, consecutiveFailures: 0 }, signal)
}
