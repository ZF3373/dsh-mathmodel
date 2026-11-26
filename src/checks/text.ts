import type { Issue } from '../types.js'
import type { PaperFile } from '../paper/adapter.js'
import { eachCleanLine, type Check, type PaperContext } from './types.js'

const PLACEHOLDER =
  /\bTODO\b|\bTBD\b|\bFIXME\b|PLACEHOLDER|待补充|待续写|待填写|待完善|待确定|示例数据|占位符|lorem ipsum|X{3,}|x{3,}/i
const INTERNAL_LEAK =
  /\.mma\b|registry\.json|ANALYSIS_MODELING_REPORT|RESULTS_REPORT|DRAWIO_REPORT|VERIFY_REPORT|\bplan\.md|\btodo\.md|mma_(?:init|guide|record|check)\b|dsh-mathmodel/i
/** 空章节判定时忽略的行：引用、标签、include、input。 */
const STRUCTURAL_ONLY = /^\s*(?:#include|\\input\b|\\label\b|<[^>]+>\s*$)/

function textIssues(paper: PaperContext, code: 'PLACEHOLDER' | 'INTERNAL_LEAK', pattern: RegExp, hint: string): Issue[] {
  const issues: Issue[] = []
  for (const file of paper.files) {
    eachCleanLine(file, paper.adapter, (line, lineNo) => {
      const match = pattern.exec(line)
      if (!match) return
      issues.push({
        code,
        severity: 'error',
        file: file.file,
        line: lineNo,
        message: `正文出现「${match[0]}」`,
        hint,
      })
    })
  }
  return issues
}

function sectionBodyLength(file: PaperFile, paper: PaperContext): number {
  const body = paper.adapter.sectionBody(paper.adapter.maskCode(file.text))
  return body
    .split('\n')
    .map((line) => paper.adapter.stripComment(line))
    .filter((line) => !STRUCTURAL_ONLY.test(line))
    .join('')
    .replace(/\s+/g, '').length
}

export const placeholderCheck: Check = {
  code: 'PLACEHOLDER',
  severity: 'error',
  run: (paper) =>
    textIssues(paper, 'PLACEHOLDER', PLACEHOLDER, '补上真实内容，或删掉这条占位表述'),
}

export const internalLeakCheck: Check = {
  code: 'INTERNAL_LEAK',
  severity: 'error',
  run: (paper) =>
    textIssues(paper, 'INTERNAL_LEAK', INTERNAL_LEAK, '论文读者不应看到工作流内部文件与工具名，改成正式表述'),
}

export const listHeavyCheck: Check = {
  code: 'LIST_HEAVY',
  severity: 'warn',
  run: (paper) =>
    paper.files.flatMap((file) => {
      const count = paper.adapter.listItems(paper.adapter.maskCode(file.text))
      return count > paper.options.listLimit
        ? [{
            code: 'LIST_HEAVY',
            severity: 'warn',
            file: file.file,
            message: `有 ${count} 个列表项，超过上限 ${paper.options.listLimit}`,
            hint: '竞赛与科研论文以段落论述为主，把列表改写成连贯的段落',
          }]
        : []
    }),
}

export const sectionEmptyCheck: Check = {
  code: 'SECTION_EMPTY',
  severity: 'warn',
  run: (paper) =>
    paper.files.flatMap((file) => {
      if (!paper.adapter.isSectionFile(file.file, paper.main.file)) return []
      return sectionBodyLength(file, paper) < 10
        ? [{
            code: 'SECTION_EMPTY',
            severity: 'warn',
            file: file.file,
            message: '章节只有标题，没有正文',
            hint: '写出这一节的内容；确实不需要就删掉该文件并从主文件移除引用',
          }]
        : []
    }),
}

export const textChecks: Check[] = [placeholderCheck, internalLeakCheck, listHeavyCheck, sectionEmptyCheck]
