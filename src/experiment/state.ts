import { join } from 'node:path'
import type { ExperimentRun, ExperimentState } from '../types.js'
import { MMA_ERROR_CODES, MathModelError, toIoError } from '../errors.js'
import { readTextFile, writeTextAtomic } from '../fs.js'
import { resolveInside } from '../paths.js'
import { asInteger, asString, headText, tailText } from '../parse.js'

export const EXPERIMENT_FILE = '.mma/experiment.json'
export const EXPERIMENT_REPORT = 'EXPERIMENT_REPORT.md'
export const MAX_PLAN_ITEMS = 20
export const MAX_LOG_CHARS = 2000
const HARD_MAX_RUNS = 20

export type ExperimentInput = {
  idea?: string
  script?: string
  plan?: string[]
}

function experimentPath(root: string): string | null {
  return resolveInside(root, EXPERIMENT_FILE)
}

export function emptyExperiment(input: ExperimentInput): ExperimentState {
  const now = new Date().toISOString()
  return {
    version: 1,
    ...(input.idea === undefined || input.idea.trim().length === 0 ? {} : { idea: input.idea.trim() }),
    script: input.script ?? '',
    plan: sanitizePlan(input.plan),
    runs: [],
    consecutiveFailures: 0,
    completed: false,
    updatedAt: now,
  }
}

export function sanitizePlan(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value
    .map((item) => asString(item).trim())
    .filter((item) => item.length > 0)
    .map((item) => headText(item, 300))
    .slice(0, MAX_PLAN_ITEMS)
}

/** 校验落盘的运行记录；只查关键字段，日志串长则截断容忍。 */
function validateRun(run: unknown, where: string): string[] {
  const violations: string[] = []
  if (typeof run !== 'object' || run === null || Array.isArray(run)) return [`${where} 不是对象`]
  const record = run as Record<string, unknown>
  if (typeof record.run !== 'number' || !Number.isInteger(record.run) || record.run < 1 || record.run > HARD_MAX_RUNS) {
    violations.push(`${where}.run 必须是 1 到 ${HARD_MAX_RUNS} 的整数`)
  }
  for (const field of ['script', 'command', 'outDir', 'startedAt'] as const) {
    if (typeof record[field] !== 'string' || record[field] === '') violations.push(`${where}.${field} 必须是非空字符串`)
  }
  if (record.status !== 'passed' && record.status !== 'failed' && record.status !== 'timeout') {
    violations.push(`${where}.status 只能是 passed、failed、timeout`)
  }
  if (record.exitCode !== null && typeof record.exitCode !== 'number') violations.push(`${where}.exitCode 必须是整数或 null`)
  if (typeof record.durationMs !== 'number' || !Number.isFinite(record.durationMs) || record.durationMs < 0) {
    violations.push(`${where}.durationMs 必须是非负有限数值`)
  }
  if (typeof record.stdoutTail !== 'string') violations.push(`${where}.stdoutTail 必须是字符串`)
  if (typeof record.stderrTail !== 'string') violations.push(`${where}.stderrTail 必须是字符串`)
  if (record.change !== undefined && typeof record.change !== 'string') violations.push(`${where}.change 必须是字符串`)
  if (!Array.isArray(record.recordedKeys) || !record.recordedKeys.every((key) => typeof key === 'string')) {
    violations.push(`${where}.recordedKeys 必须是字符串数组`)
  }
  return violations
}

function parseState(raw: string, path: string): ExperimentState {
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch (error) {
    throw new MathModelError(MMA_ERROR_CODES.INVALID_PROJECT, `${EXPERIMENT_FILE} 不是合法 JSON：${path}`, { cause: error })
  }
  const record = data as ExperimentState
  if (typeof data !== 'object' || data === null || !Array.isArray(record.runs)) {
    throw new MathModelError(MMA_ERROR_CODES.INVALID_PROJECT, `${EXPERIMENT_FILE} 缺少 runs 数组：${path}`)
  }
  record.runs.forEach((run, index) => {
    const violations = validateRun(run, `runs[${index}]`)
    if (violations.length > 0) {
      throw new MathModelError(MMA_ERROR_CODES.INVALID_PROJECT, `实验记录不合法（${path}）：${violations.join('；')}`)
    }
  })
  return {
    version: 1,
    ...(typeof record.idea === 'string' && record.idea.length > 0 ? { idea: record.idea } : {}),
    script: typeof record.script === 'string' ? record.script : '',
    plan: sanitizePlan(record.plan),
    runs: record.runs,
    consecutiveFailures: asInteger(record.consecutiveFailures, 0, HARD_MAX_RUNS, 0),
    completed: record.completed === true,
    updatedAt: typeof record.updatedAt === 'string' ? record.updatedAt : '',
  }
}

/** 读实验档案；还没跑过返回 null，由调用方决定是初始化还是报错。 */
export async function readExperiment(root: string, signal?: AbortSignal): Promise<ExperimentState | null> {
  const path = experimentPath(root)
  if (path === null) throw new MathModelError(MMA_ERROR_CODES.INVALID_PROJECT, `实验档案路径超出项目目录：${EXPERIMENT_FILE}`)
  const raw = await readTextFile(path, '读取实验档案', signal)
  if (raw === null) return null
  return parseState(raw, path)
}

export async function writeExperiment(root: string, state: ExperimentState, signal?: AbortSignal): Promise<ExperimentState> {
  signal?.throwIfAborted()
  const path = experimentPath(root)
  if (path === null) throw new MathModelError(MMA_ERROR_CODES.INVALID_PROJECT, `实验档案路径超出项目目录：${EXPERIMENT_FILE}`)
  const next: ExperimentState = { ...state, runs: state.runs.slice(0, HARD_MAX_RUNS), updatedAt: new Date().toISOString() }
  try {
    await writeTextAtomic(path, `${JSON.stringify(next, null, 2)}\n`, signal)
  } catch (error) {
    throw toIoError(error, '写入实验档案', path)
  }
  return next
}

export function makeRun(input: {
  run: number
  script: string
  command: string
  outDir: string
  status: ExperimentRun['status']
  exitCode: number | null
  startedAt: string
  durationMs: number
  stdout: string
  stderr: string
  recordedKeys: string[]
  change?: string
}): ExperimentRun {
  return {
    run: input.run,
    script: input.script,
    command: input.command,
    outDir: input.outDir,
    status: input.status,
    exitCode: input.exitCode,
    startedAt: input.startedAt,
    durationMs: input.durationMs,
    stdoutTail: tailText(input.stdout, MAX_LOG_CHARS),
    stderrTail: tailText(input.stderr, MAX_LOG_CHARS),
    recordedKeys: input.recordedKeys,
    ...(input.change === undefined || input.change.trim().length === 0 ? {} : { change: headText(input.change.trim(), 300) }),
  }
}

/** 把「计划 vs 已完成 vs 结果」摊平成给面板与报告用的视图。 */
export function experimentSummary(state: ExperimentState) {
  const passed = state.runs.filter((run) => run.status === 'passed')
  const failed = state.runs.filter((run) => run.status !== 'passed')
  const keys = [...new Set(state.runs.flatMap((run) => run.recordedKeys))]
  return {
    doneRuns: state.runs.length,
    passedRuns: passed.length,
    failedRuns: failed.length,
    plannedSteps: state.plan.length,
    recordedKeys: keys,
    lastRun: state.runs[state.runs.length - 1] ?? null,
    lastFailure: [...failed].reverse()[0] ?? null,
  }
}

/** 渲染 reports/EXPERIMENT_REPORT.md：步骤完成度由这个文件是否存在推导。 */
export function renderExperimentReport(state: ExperimentState, projectTitle: string): string {
  const summary = experimentSummary(state)
  const lines = [
    '# 实验闭环报告',
    '',
    `项目：${projectTitle}`,
    state.idea === undefined ? '' : `绑定想法：\`${state.idea}\``,
    `主实验脚本：\`${state.script}\``,
    `更新时间：${state.updatedAt}`,
    '',
    `共 ${state.runs.length} 次运行：${summary.passedRuns} 次成功、${summary.failedRuns} 次失败；登记 ${summary.recordedKeys.length} 个指标。`,
    state.completed ? '' : '（实验闭环未结束）',
    '',
    '## 实验计划',
    '',
    ...(state.plan.length === 0 ? ['（还没有规划实验）'] : state.plan.map((item, index) => `${String(index + 1)}. ${item}`)),
    '',
    '## 运行记录',
    '',
    '| # | 状态 | 退出码 | 耗时 | 登记指标 |',
    '|---|---|---|---|---|',
  ]
  for (const run of state.runs) {
    const label = run.status === 'passed' ? '通过' : run.status === 'timeout' ? '超时' : '失败'
    lines.push(
      `| ${String(run.run)} | ${label} | ${String(run.exitCode)} | ${(run.durationMs / 1000).toFixed(1)}s | ${run.recordedKeys.length === 0 ? '—' : run.recordedKeys.map((key) => `\`${key}\``).join('、')} |`,
    )
  }
  for (const run of state.runs) {
    lines.push('', `## 第 ${String(run.run)} 次运行（${run.status === 'passed' ? '通过' : run.status === 'timeout' ? '超时' : '失败'}）`, '', `命令：\`${run.command}\``, `输出目录：\`${run.outDir}\``)
    if (run.change !== undefined) lines.push('', `本轮改动：${run.change}`)
    if (run.stdoutTail.trim().length > 0) lines.push('', '```text', run.stdoutTail, '```')
    if (run.stderrTail.trim().length > 0) lines.push('', 'stderr：', '```text', run.stderrTail, '```')
  }
  return `${lines.filter((line, index) => !(line === '' && index > 0 && lines[index - 1] === '')).join('\n')}\n`
}

export function experimentReportPath(reportsDir: string): string {
  return join(reportsDir, EXPERIMENT_REPORT).split(/[\\/]/).join('/')
}
