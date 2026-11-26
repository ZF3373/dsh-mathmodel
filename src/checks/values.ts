import type { Issue, RegistryEntry } from '../types.js'
import { matchesWithin, scanNumbers } from '../numbers.js'
import { eachCleanLine, type Check, type PaperContext } from './types.js'

/** 原始数据与代码常出现在这些文件里，其中的数不要求登记。 */
const RAW_DATA_FILE = /(appendix|code|data)/i
/** 写法不足这么多位有效数字的数不追踪：年份、题号、小整数太多。 */
const UNTRACKED_MIN_DIGITS = 5

type PaperNumber = ReturnType<typeof scanNumbers>[number] & { file: string }

function collectNumbers(paper: PaperContext): PaperNumber[] {
  const out: PaperNumber[] = []
  for (const file of paper.files) {
    if (RAW_DATA_FILE.test(file.file)) continue
    eachCleanLine(file, paper.adapter, (line, lineNo) => {
      for (const number of scanNumbers(line, lineNo)) out.push({ ...number, file: file.file })
    })
  }
  return out
}

function numericEntries(paper: PaperContext): RegistryEntry[] {
  return paper.registry.entries.filter((entry) => typeof entry.value === 'number')
}

function sameNumber(number: PaperNumber, value: number, digits: number): boolean {
  return matchesWithin(number.percent ? number.value / 100 : number.value, value, digits)
}

function format(entry: RegistryEntry): string {
  return typeof entry.value === 'number' ? String(entry.value) : `"${entry.value}"`
}

export const valueCheck: Check = {
  code: 'VALUE_MISSING',
  severity: 'error',
  run: (paper) => {
    const numbers = collectNumbers(paper)
    return numericEntries(paper)
      .filter((entry) => !numbers.some((number) => sameNumber(number, entry.value as number, paper.options.valueMatchDigits)))
      .map((entry) => ({
        code: 'VALUE_MISSING',
        severity: 'error',
        file: entry.source,
        message: `登记值 ${entry.label}（${entry.key} = ${format(entry)}${entry.unit ? ' ' + entry.unit : ''}）没有出现在论文正文里`,
        hint: '在结果章节写出这个数值；确认不需要进论文就不用管',
      }))
  },
}

export const untrackedNumberCheck: Check = {
  code: 'NUMBER_UNTRACKED',
  severity: 'warn',
  run: (paper) => {
    const entries = numericEntries(paper)
    if (entries.length === 0) return []
    const numbers = collectNumbers(paper)
    const seen = new Set<string>()
    return numbers.flatMap((number) => {
      if (number.digits < UNTRACKED_MIN_DIGITS) return []
      const key = `${number.file}:${number.text}`
      if (seen.has(key)) return []
      seen.add(key)
      const matched = entries.some((entry) => sameNumber(number, entry.value as number, paper.options.valueMatchDigits))
      return matched
        ? []
        : [{
            code: 'NUMBER_UNTRACKED',
            severity: 'warn',
            file: number.file,
            line: number.line,
            message: `正文里的 ${number.text}${number.percent ? '%' : ''} 没有对应的登记记录`,
            hint: '用 mma_record 登记它的来源脚本；题目给定的数据可以忽略',
          }]
    })
  },
}

export const valueChecks: Check[] = [valueCheck, untrackedNumberCheck]
