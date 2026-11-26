import { extname, join } from 'node:path'
import type { ProjectConfig, StageRequirement, StageStatus } from '../types.js'
import { MODELING_REPORT } from '../project.js'
import { readRegistry } from '../registry.js'
import { isNonEmptyFile, listFiles } from '../fs.js'
import { resolveInside } from '../paths.js'
import { listFigureFiles } from './figures.js'

/** 视为求解代码的扩展名。 */
export const CODE_EXTENSIONS = ['.py', '.r', '.m', '.jl', '.js', '.ts', '.cpp', '.c', '.java', '.ipynb']

/** 阶段推导需要的、只能由总装层提供的事实。 */
export type StageFacts = {
  /** 论文主文件存在且读到了内容 */
  paperLoaded: boolean
  /** 论文检查的 error 数 */
  paperErrors: number
  /** 任一章节已有正文 */
  hasSectionBody: boolean
  /** 论文源文件的最新修改时间（毫秒）；无论文时为 null。供审后改动检测。 */
  paperModifiedAt: number | null
}

function inside(root: string, rel: string): string | null {
  return resolveInside(root, rel)
}

/**
 * 阶段由产物推导，不存状态：每个阶段列出必需产物，缺什么就报什么。
 * 顺序固定为 modeling → coding → writing → verify。
 */
export async function evaluateStages(
  root: string,
  project: ProjectConfig,
  facts: StageFacts,
  signal?: AbortSignal,
): Promise<StageRequirement[]> {
  const report = inside(root, join(project.dirs.reports, MODELING_REPORT))
  const modelingMissing: string[] = []
  if (report === null || !(await isNonEmptyFile(report, '读取建模报告', signal))) {
    modelingMissing.push(`${project.dirs.reports}/${MODELING_REPORT}（赛题分析与建模报告）`)
  }

  const codeDir = inside(root, project.dirs.code)
  const codeFiles = codeDir === null ? [] : await listFiles(codeDir, '列出代码目录', signal)
  const registry = await readRegistry(root, project, signal)
  const figures = await listFigureFiles(root, project, signal)
  const codingMissing: string[] = []
  if (!codeFiles.some((file) => CODE_EXTENSIONS.includes(extname(file).toLowerCase()))) {
    codingMissing.push(`${project.dirs.code}/ 下没有求解脚本`)
  }
  if (registry.entries.length === 0) {
    codingMissing.push(`${project.dirs.results}/registry.json 没有登记任何结果（用 mma_record 登记）`)
  }
  if (figures.length === 0) codingMissing.push(`${project.dirs.figures}/ 下没有图`)

  const writingMissing: string[] = []
  if (!facts.paperLoaded) writingMissing.push(project.paperMain)
  if (!facts.hasSectionBody) writingMissing.push('论文章节还没有正文')

  const verifyMissing: string[] = []
  if (writingMissing.length === 0 && facts.paperErrors > 0) {
    verifyMissing.push(`论文检查还有 ${facts.paperErrors} 个 error`)
  }

  return [
    { stage: 'modeling', passed: modelingMissing.length === 0, missing: modelingMissing },
    { stage: 'coding', passed: codingMissing.length === 0, missing: codingMissing },
    { stage: 'writing', passed: writingMissing.length === 0, missing: writingMissing },
    { stage: 'verify', passed: verifyMissing.length === 0, missing: verifyMissing },
  ]
}

/** 当前阶段 = 第一个未通过的阶段；全部通过时停在 verify。 */
export function currentStage(stages: readonly StageRequirement[]): StageStatus {
  const blocked = stages.find((item) => !item.passed)
  if (blocked) return { current: blocked.stage, passed: false, missing: blocked.missing }
  return { current: 'verify', passed: true, missing: [] }
}
