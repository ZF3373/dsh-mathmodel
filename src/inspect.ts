import { dirname, extname, resolve } from 'node:path'
import type { Issue, ProjectConfig, StageStatus } from './types.js'
import { MMA_ERROR_CODES, MathModelError } from './errors.js'
import { listFiles, modifiedTime, readTextFile } from './fs.js'
import { relFromRoot, resolveInside } from './paths.js'
import { readRegistry } from './registry.js'
import { readGlossary } from './glossary.js'
import { readLibrary } from './library/registry.js'
import { adapterFor } from './paper/adapters.js'
import type { PaperAdapter, PaperFile } from './paper/adapter.js'
import { runPaperChecks } from './checks/index.js'
import { listFigureFiles } from './checks/figures.js'
import { hasAnyBody } from './checks/text.js'
import { currentStage, type StageFacts } from './checks/stage.js'
import { runLibraryChecks } from './library/checks.js'
import { readTranslateConfig } from './translate/workspace.js'
import { runTranslateChecks, type TranslateCheckOptions } from './translate/checks.js'
import type { CheckOptions, PaperContext } from './checks/types.js'
import { readWorkflow } from './workflow/state.js'
import { evaluateSteps, stagesFromSteps } from './workflow/steps.js'
import { readReview } from './review/state.js'
import { runResearchChecks } from './research/checks.js'
import { RESEARCH_DEFAULTS, type ResearchOptions } from './tools/shared.js'

/**
 * all=阶段+正文+文献库；stage=只返回阶段缺项；paper=只返回正文问题；
 * library=只返回文献库问题；translate=只返回翻译一致性问题。
 * 阶段事实永远按完整产物计算，scope 只决定返回哪些条目。
 */
export type CheckScope = 'all' | 'stage' | 'paper' | 'library' | 'translate'

export type CheckResult = {
  /** scope=translate 时不返回阶段：翻译进度与建模流水线无关 */
  stage?: StageStatus
  issues: Issue[]
  summary: {
    errors: number
    warnings: number
    truncated: boolean
  }
}

export type InspectOptions = CheckOptions & TranslateCheckOptions & {
  scope: CheckScope
  maxIssues: number
  /** 科研模板 review 步骤的达标评分；缺省 80 */
  reviewPassScore?: number
  /** 研究流程相关阈值；缺省用 RESEARCH_DEFAULTS */
  research?: ResearchOptions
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

function countBy(issues: Issue[], severity: Issue['severity']): number {
  return issues.filter((issue) => issue.severity === severity).length
}

/** 组装检查上下文。阶段推导与阶段缺项共用同一份，避免重复跑检查。 */
async function buildContext(
  root: string,
  project: ProjectConfig,
  paper: LoadedPaper,
  options: CheckOptions,
  signal?: AbortSignal,
): Promise<PaperContext> {
  return {
    root,
    project,
    adapter: paper.adapter,
    main: paper.main,
    files: paper.files,
    registry: await readRegistry(root, project, signal),
    figureFiles: await listFigureFiles(root, project, signal),
    options,
  }
}

export type PaperInspection = {
  paper: LoadedPaper | null
  context: PaperContext | null
  paperIssues: Issue[]
  facts: StageFacts
}

/**
 * 读论文、跑正文检查、汇总阶段事实（含论文源文件最新修改时间）。
 * mma_check 与 mma_workflow / mma_review 共用，保证三处口径一致。
 */
export async function inspectPaper(
  root: string,
  project: ProjectConfig,
  options: CheckOptions,
  signal?: AbortSignal,
): Promise<PaperInspection> {
  const paper = await loadPaper(root, project, signal)
  const context = paper === null ? null : await buildContext(root, project, paper, options, signal)
  const paperIssues: Issue[] = context === null ? [] : await runPaperChecks(context)
  let paperModifiedAt: number | null = null
  if (paper !== null) {
    for (const file of paper.files) {
      const mtime = await modifiedTime(file.abs, '读取论文修改时间', signal)
      if (mtime !== null && (paperModifiedAt === null || mtime > paperModifiedAt)) paperModifiedAt = mtime
    }
  }
  return {
    paper,
    context,
    paperIssues,
    facts: {
      paperLoaded: paper !== null,
      hasSectionBody: context !== null && hasAnyBody(context),
      paperErrors: countBy(paperIssues, 'error'),
      paperModifiedAt,
    },
  }
}

/** 翻译检查；工作区未建立时抛 NO_WORKSPACE（与 paper scope 的主文件缺失同理）。 */
async function translateIssues(
  root: string,
  options: InspectOptions,
  signal?: AbortSignal,
): Promise<Issue[]> {
  const config = await readTranslateConfig(root, signal)
  if (config === null) {
    throw new MathModelError(
      MMA_ERROR_CODES.NO_WORKSPACE,
      '翻译工作区未建立：先用 mma_translate 指定源文与译文，再用 mma_check(scope="translate") 检查',
    )
  }
  const glossary = await readGlossary(root, signal)
  return runTranslateChecks(root, config, glossary.entries, options, signal)
}

/** 文献库检查；文献库为空时零输出，不视为错误。 */
async function libraryIssues(
  root: string,
  project: ProjectConfig,
  paper: LoadedPaper | null,
  signal?: AbortSignal,
): Promise<Issue[]> {
  const library = await readLibrary(root, project.dirs.library, signal)
  if (library.entries.length === 0) return []
  return runLibraryChecks({
    root,
    project,
    entries: library.entries,
    files: paper?.files ?? null,
    main: paper?.main ?? null,
    adapter: paper?.adapter ?? null,
  })
}

/**
 * 总装。阶段事实永远按完整产物计算，scope 只决定返回哪些条目：
 * 阶段是否齐备不应取决于调用者想看多细。
 * scope=paper 而主文件不存在时抛 PAPER_MAIN_MISSING；其余 scope 下主文件缺失由阶段推导报告。
 * scope=translate 不碰论文与阶段，只查翻译工作区；工作区未建立抛 NO_WORKSPACE。
 */
export async function inspectProject(
  root: string,
  project: ProjectConfig,
  options: InspectOptions,
  signal?: AbortSignal,
): Promise<CheckResult> {
  if (options.scope === 'translate') {
    const issues = await translateIssues(root, options, signal)
    const truncated = issues.length > options.maxIssues
    return {
      issues: truncated ? issues.slice(0, options.maxIssues) : issues,
      summary: { errors: countBy(issues, 'error'), warnings: countBy(issues, 'warn'), truncated },
    }
  }

  const checkOptions: CheckOptions = {
    valueMatchDigits: options.valueMatchDigits,
    listLimit: options.listLimit,
    untrackedMinDigits: options.untrackedMinDigits,
  }
  const inspected = await inspectPaper(root, project, checkOptions, signal)
  const paper = inspected.paper
  if (paper === null && options.scope === 'paper') {
    throw new MathModelError(MMA_ERROR_CODES.PAPER_MAIN_MISSING, `论文主文件不存在：${project.paperMain}`)
  }
  const paperIssues = inspected.paperIssues
  // 工作流模板决定阶段产物要求：未启动时照旧（contest 口径），科研模板按六步映射四阶段。
  const workflow = await readWorkflow(root, signal)
  const template = workflow?.template ?? 'contest'
  // 审稿轮次：research 模板要拿它推 review 步骤；科研项目还要读它做伦理标记检查。
  const review = template === 'research' || project.kind === 'paper' ? await readReview(root, signal) : null
  const steps = await evaluateSteps(root, project, inspected.facts, template, review, options.reviewPassScore ?? 80, signal)
  const stage = currentStage(stagesFromSteps(steps, template))
  const stageIssues: Issue[] =
    stage.passed || options.scope === 'paper' || options.scope === 'library'
      ? []
      : stage.missing.map((item) => ({
          code: 'STAGE_INCOMPLETE',
          severity: 'error',
          message: `阶段 ${stage.current} 缺少产物：${item}`,
          hint: '补齐后再进入下一阶段；流程见 mma_guide(topic="workflow")',
        }))

  const litIssues: Issue[] =
    options.scope === 'stage' || options.scope === 'paper'
      ? []
      : await libraryIssues(root, project, paper, signal)

  // 想法档案、实验闭环、审稿伦理标记只适用于科研项目。按 kind 而不是工作流模板判定：
  // 产物就在项目里，不该因为没点「启动工作流」就不被查。contest 项目没有这些环节，不受打扰。
  const researchIssues: Issue[] =
    project.kind !== 'paper' || options.scope === 'paper' || options.scope === 'library'
      ? []
      : await runResearchChecks(root, project, review, options.research ?? RESEARCH_DEFAULTS, signal)

  const all =
    options.scope === 'stage'
      ? [...stageIssues, ...researchIssues]
      : options.scope === 'paper'
        ? paperIssues
        : options.scope === 'library'
          ? litIssues
          : [...paperIssues, ...litIssues, ...researchIssues, ...stageIssues]
  const truncated = all.length > options.maxIssues
  return {
    stage,
    issues: truncated ? all.slice(0, options.maxIssues) : all,
    summary: { errors: countBy(all, 'error'), warnings: countBy(all, 'warn'), truncated },
  }
}
