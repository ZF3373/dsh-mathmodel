import type { Issue } from '../types.js'
import type { Check, PaperContext } from './types.js'
import { textChecks } from './text.js'
import { figureCheck } from './figures.js'
import { valueChecks } from './values.js'
import { citationCheck, unusedCitationCheck } from './citations.js'
import { labelRefCheck } from './labels.js'
import { includeCheck } from './includes.js'
import { abstractValueCheck } from './abstract.js'
import { contestChecks } from './contest.js'
import { disclosureCheck } from './disclosure.js'

/** 论文正文检查表。顺序不代表执行顺序，结果统一排序。 */
export const PAPER_CHECKS: Check[] = [
  ...textChecks,
  figureCheck,
  includeCheck,
  ...valueChecks,
  citationCheck,
  unusedCitationCheck,
  labelRefCheck,
  abstractValueCheck,
  ...contestChecks,
  disclosureCheck,
]

/** 跑全部正文检查，按文件、行号、code 排序。 */
export async function runPaperChecks(paper: PaperContext): Promise<Issue[]> {
  const groups = await Promise.all(PAPER_CHECKS.map((check) => check.run(paper)))
  return groups.flat().sort((a, b) => {
    const byFile = a.file ?? ''
    const otherFile = b.file ?? ''
    if (byFile !== otherFile) return byFile < otherFile ? -1 : 1
    if ((a.line ?? 0) !== (b.line ?? 0)) return (a.line ?? 0) - (b.line ?? 0)
    return a.code < b.code ? -1 : a.code > b.code ? 1 : 0
  })
}
