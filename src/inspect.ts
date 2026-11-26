import { dirname, extname, resolve } from 'node:path'
import type { Issue, ProjectConfig, StageStatus } from './types.js'
import { MMA_ERROR_CODES, MathModelError } from './errors.js'
import { listFiles, readTextFile } from './fs.js'
import { relFromRoot, resolveInside } from './paths.js'
import { readRegistry } from './registry.js'
import { adapterFor } from './paper/adapters.js'
import type { PaperAdapter, PaperFile } from './paper/adapter.js'
import { runPaperChecks } from './checks/index.js'
import { listFigureFiles } from './checks/figures.js'
import { currentStage, evaluateStages, type StageFacts } from './checks/stage.js'
import type { CheckOptions, PaperContext } from './checks/types.js'

/** all=阶段与正文；stage=只返回阶段缺项；paper=只返回正文问题。 */
export type CheckScope = 'all' | 'stage' | 'paper'

export type CheckResult = {
  stage: StageStatus
  issues: Issue[]
  summary: {
    errors: number
    warnings: number
    truncated: boolean
  }
}

export type InspectOptions = CheckOptions & {
  scope: CheckScope
  maxIssues: number
}

type LoadedPaper = {
  adapter: PaperAdapter
  main: PaperFile
  files: PaperFile[]
}

/** 读入论文主文件与主文件所在目录树下的全部源文件；主文件不存在返回 null。 */
export async function loadPaper(root: string, project: ProjectConfig, signal?: AbortSignal): Promise<LoadedPaper | null> {
  const mainAbs = resolveInside(root, project.paperMain)
  if (mainAbs === null) {
    throw new MathModelError(MMA_ERROR_CODES.INVALID_PROJECT, `paperMain 超出项目目录：${project.paperMain}`)
  }
  const adapter = adapterFor(project.engine)
  const mainText = await readTextFile(mainAbs, '读取论文主文件', signal)
  if (mainText === null) return null
  const main: PaperFile = { file: relFromRoot(root, mainAbs), abs: mainAbs, text: mainText }
  const others: PaperFile[] = []
  for (const abs of (await listFiles(dirname(mainAbs), '列出论文源文件', signal)).sort()) {
    if (!adapter.sourceExtensions.includes(extname(abs).toLowerCase())) continue
    if (resolve(abs) === resolve(mainAbs)) continue
    const text = await readTextFile(abs, '读取论文源文件', signal)
    if (text !== null) others.push({ file: relFromRoot(root, abs), abs, text })
  }
  return { adapter, main, files: [main, ...others] }
}

/** 是否至少有一节写出了正文。 */
export function hasSectionBody(paper: LoadedPaper): boolean {
  const { adapter, main, files } = paper
  for (const file of files) {
    if (!adapter.isSectionFile(file.file, main.file)) continue
    if (adapter.sectionBody(adapter.maskCode(file.text)).trim().length >= 10) return true
  }
  return adapter.engine === 'markdown' && main.text.split(/^#{1,6}\s+.*$/m).slice(1).some((part) => part.trim().length >= 10)
}

function countBy(issues: Issue[], severity: Issue['severity']): number {
  return issues.filter((issue) => issue.severity === severity).length
}

/**
 * 总装。阶段事实永远按完整产物计算，scope 只决定返回哪些条目：
 * 阶段是否齐备不应取决于调用者想看多细。
 * scope=paper 而主文件不存在时抛 PAPER_MAIN_MISSING；其余 scope 下主文件缺失由阶段推导报告。
 */
export async function inspectProject(
  root: string,
  project: ProjectConfig,
  options: InspectOptions,
  signal?: AbortSignal,
): Promise<CheckResult> {
  const paper = await loadPaper(root, project, signal)
  if (paper === null && options.scope === 'paper') {
    throw new MathModelError(MMA_ERROR_CODES.PAPER_MAIN_MISSING, `论文主文件不存在：${project.paperMain}`)
  }

  let paperIssues: Issue[] = []
  if (paper !== null) {
    const check: PaperContext = {
      root,
      project,
      adapter: paper.adapter,
      main: paper.main,
      files: paper.files,
      registry: await readRegistry(root, project, signal),
      figureFiles: await listFigureFiles(root, project, signal),
      options: { valueMatchDigits: options.valueMatchDigits, listLimit: options.listLimit },
    }
    paperIssues = await runPaperChecks(check)
  }
  const facts: StageFacts = {
    paperLoaded: paper !== null,
    hasSectionBody: paper !== null && hasSectionBody(paper),
    paperErrors: countBy(paperIssues, 'error'),
  }
  const stage = currentStage(await evaluateStages(root, project, facts, signal))
  const stageIssues: Issue[] =
    stage.passed || options.scope === 'paper'
      ? []
      : stage.missing.map((item) => ({
          code: 'STAGE_INCOMPLETE',
          severity: 'error',
          message: `阶段 ${stage.current} 缺少产物：${item}`,
          hint: '补齐后再进入下一阶段；流程见 mma_guide(topic="workflow")',
        }))

  const all = options.scope === 'stage' ? stageIssues : options.scope === 'paper' ? paperIssues : [...paperIssues, ...stageIssues]
  const truncated = all.length > options.maxIssues
  return {
    stage,
    issues: truncated ? all.slice(0, options.maxIssues) : all,
    summary: { errors: countBy(all, 'error'), warnings: countBy(all, 'warn'), truncated },
  }
}
