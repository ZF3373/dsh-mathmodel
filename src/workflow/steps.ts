import { extname, join } from 'node:path'
import type {
  ProjectConfig,
  ReviewState,
  StageRequirement,
  StepRequirement,
  WorkflowStepId,
  WorkflowTemplate,
} from '../types.js'
import { readRegistry } from '../registry.js'
import { readLibrary } from '../library/registry.js'
import { isNonEmptyFile, listFiles } from '../fs.js'
import { resolveInside } from '../paths.js'
import { listFigureFiles } from '../checks/figures.js'
import { CODE_EXTENSIONS, evaluateStages, type StageFacts } from '../checks/stage.js'

export const SURVEY_REPORT = 'LITERATURE_SURVEY.md'
export const IDEA_REPORT = 'IDEA_REPORT.md'
export const NOVELTY_REPORT = 'NOVELTY_REPORT.md'
export const EXPERIMENT_REPORT = 'EXPERIMENT_REPORT.md'

export const TEMPLATE_STEPS: Record<WorkflowTemplate, readonly WorkflowStepId[]> = {
  contest: ['modeling', 'coding', 'writing', 'verify'],
  research: ['survey', 'idea', 'novelty', 'experiment', 'writing', 'review'],
}

export const TEMPLATE_GATES: Record<WorkflowTemplate, readonly WorkflowStepId[]> = {
  contest: ['modeling', 'verify'],
  research: ['novelty', 'experiment', 'review'],
}

export const STEP_TITLES: Record<WorkflowStepId, string> = {
  modeling: '赛题分析与建模',
  coding: '编码与图表',
  writing: '论文撰写',
  verify: '校验',
  survey: '文献综述',
  idea: '想法生成',
  novelty: '新颖性验证',
  experiment: '实验闭环',
  review: '对抗审稿',
}

function inside(root: string, rel: string): string | null {
  return resolveInside(root, rel)
}

async function reportMissing(
  root: string,
  project: ProjectConfig,
  name: string,
  label: string,
  signal?: AbortSignal,
): Promise<string[]> {
  const rel = join(project.dirs.reports, name)
  const abs = inside(root, rel)
  if (abs === null || !(await isNonEmptyFile(abs, '读取报告', signal))) {
    return [`${rel}（${label}）`]
  }
  return []
}

/** 科研模板的 review 步骤：论文零 error + 审稿达标 + 无审后改动。 */
function reviewMissing(
  facts: StageFacts,
  writingPassed: boolean,
  review: ReviewState | null,
  passScore: number,
): string[] {
  const missing: string[] = []
  if (!writingPassed) {
    missing.push('先完成论文撰写')
    return missing
  }
  if (facts.paperErrors > 0) missing.push(`论文检查还有 ${facts.paperErrors} 个 error`)
  const rounds = [...(review?.rounds ?? [])].sort((a, b) => a.round - b.round)
  const latest = rounds[rounds.length - 1]
  if (latest === undefined) {
    missing.push('还没有审稿轮次（用 mma_review(action="record") 登记）')
    return missing
  }
  if (latest.score < passScore) missing.push(`最新审稿评分 ${latest.score} 低于达标线 ${passScore}`)
  if (latest.reviewer.trim().toLowerCase() === latest.executor.trim().toLowerCase()) {
    missing.push('评审者与执行者是同一个模型，换一路模型再审')
  }
  if (facts.paperModifiedAt !== null && facts.paperModifiedAt > Date.parse(latest.reviewedAt)) {
    missing.push('论文在最后一轮审稿后被改动，需要再 review 一轮')
  }
  return missing
}

/**
 * 步骤完成度由产物推导。contest 沿用四阶段要求；research 按六步各自判定。
 * review 步骤的「审后改动」检测依赖 facts.paperModifiedAt（论文源文件最新 mtime）。
 */
export async function evaluateSteps(
  root: string,
  project: ProjectConfig,
  facts: StageFacts,
  template: WorkflowTemplate,
  review: ReviewState | null,
  passScore: number,
  signal?: AbortSignal,
): Promise<StepRequirement[]> {
  if (template === 'contest') {
    const stages = await evaluateStages(root, project, facts, signal)
    return stages.map((stage) => ({ step: stage.stage, passed: stage.passed, missing: stage.missing }))
  }

  const library = await readLibrary(root, project.dirs.library, signal)
  const surveyMissing = await reportMissing(root, project, SURVEY_REPORT, '结构化文献综述', signal)
  if (library.entries.length === 0) {
    surveyMissing.push(`${project.dirs.library}/papers.json 没有登记任何文献（用 mma_library 登记）`)
  }
  const ideaMissing = await reportMissing(root, project, IDEA_REPORT, '研究想法与贡献点', signal)
  const noveltyMissing = await reportMissing(root, project, NOVELTY_REPORT, '新颖性验证报告', signal)

  const codeDir = inside(root, project.dirs.code)
  const codeFiles = codeDir === null ? [] : await listFiles(codeDir, '列出代码目录', signal)
  const registry = await readRegistry(root, project, signal)
  const figures = await listFigureFiles(root, project, signal)
  const experimentMissing = await reportMissing(root, project, EXPERIMENT_REPORT, '实验报告（含基线与消融）', signal)
  if (!codeFiles.some((file) => CODE_EXTENSIONS.includes(extname(file).toLowerCase()))) {
    experimentMissing.push(`${project.dirs.code}/ 下没有实验脚本`)
  }
  if (registry.entries.length === 0) {
    experimentMissing.push(`${project.dirs.results}/registry.json 没有登记任何结果（用 mma_record 登记）`)
  }
  if (figures.length === 0) experimentMissing.push(`${project.dirs.figures}/ 下没有图`)

  const writingMissing: string[] = []
  if (!facts.paperLoaded) writingMissing.push(project.paperMain)
  if (!facts.hasSectionBody) writingMissing.push('论文章节还没有正文')

  const reviewReqs = reviewMissing(facts, writingMissing.length === 0, review, passScore)

  return [
    { step: 'survey', passed: surveyMissing.length === 0, missing: surveyMissing },
    { step: 'idea', passed: ideaMissing.length === 0, missing: ideaMissing },
    { step: 'novelty', passed: noveltyMissing.length === 0, missing: noveltyMissing },
    { step: 'experiment', passed: experimentMissing.length === 0, missing: experimentMissing },
    { step: 'writing', passed: writingMissing.length === 0, missing: writingMissing },
    { step: 'review', passed: reviewReqs.length === 0, missing: reviewReqs },
  ]
}

/** 科研六步 → 四阶段映射：mma_check 的 stage 枚举与输出契约保持不变。 */
export function stagesFromSteps(
  steps: readonly StepRequirement[],
  template: WorkflowTemplate,
): StageRequirement[] {
  const byStep = new Map(steps.map((req) => [req.step, req]))
  const merge = (ids: readonly WorkflowStepId[]): { passed: boolean; missing: string[] } => {
    const reqs = ids.map((id) => byStep.get(id)).filter((req): req is StepRequirement => req !== undefined)
    return { passed: reqs.every((req) => req.passed), missing: reqs.flatMap((req) => req.missing) }
  }
  if (template === 'contest') {
    return (['modeling', 'coding', 'writing', 'verify'] as const).map((stage) => {
      const req = byStep.get(stage)
      return { stage, passed: req?.passed ?? false, missing: req?.missing ?? [] }
    })
  }
  const modeling = merge(['survey', 'idea', 'novelty'])
  const coding = merge(['experiment'])
  const writing = merge(['writing'])
  const verify = merge(['review'])
  return [
    { stage: 'modeling', ...modeling },
    { stage: 'coding', ...coding },
    { stage: 'writing', ...writing },
    { stage: 'verify', ...verify },
  ]
}