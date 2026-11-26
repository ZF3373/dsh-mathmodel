import type { Issue, RegistryEntry } from '../types.js'
import type { PaperFile } from '../paper/adapter.js'
import { matchesNumber, scanNumbers } from '../numbers.js'
import { eachCleanLine, type Check, type PaperContext } from './types.js'

/** 原始数据与附录里照抄的数不要求登记。判定看目录名与文件名的词边界，不看子串。 */
const RAW_DIR = /^(?:appendix|data)$/i
const RAW_FILE_STEM = /(?:^|[_\-. ])(?:appendix|data)(?:$|[_\-. ])/i

/**
 * 是不是「原始数据文件」：代码目录、结果目录下的文件，以及附录/数据目录或
 * 名字里带 appendix / data 整词的章节文件。早先按路径子串判定，`metadata.typ`
 * 这种名字也会被整篇跳过。
 */
function isRawDataFile(paper: PaperContext, file: PaperFile): boolean {
  const segments = file.file.split('/')
  const stem = (segments[segments.length - 1] ?? '').replace(/\.[^.]+$/, '')
  const isUnder = (dir: string): boolean => {
    const trimmed = dir.replace(/\/+$/, '')
    return trimmed.length > 0 && (file.file === trimmed || file.file.startsWith(`${trimmed}/`))
  }
  if (isUnder(paper.project.dirs.code) || isUnder(paper.project.dirs.results)) return true
  return segments.slice(0, -1).some((segment) => RAW_DIR.test(segment)) || RAW_FILE_STEM.test(stem)
}

type PaperNumber = ReturnType<typeof scanNumbers>[number] & { file: string }

function collectNumbers(paper: PaperContext): PaperNumber[] {
  const out: PaperNumber[] = []
  for (const file of paper.files) {
    if (isRawDataFile(paper, file)) continue
    eachCleanLine(file, paper.adapter, (line, lineNo) => {
      for (const number of scanNumbers(line, lineNo)) out.push({ ...number, file: file.file })
    })
  }
  return out
}

function numericEntries(paper: PaperContext): RegistryEntry[] {
  return paper.registry.entries.filter((entry) => typeof entry.value === 'number')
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
      .filter((entry) => !numbers.some((number) => matchesNumber(number, entry.value as number, paper.options.valueMatchDigits)))
      .map((entry) => ({
        code: 'VALUE_MISSING',
        severity: 'error',
        // 要修的是论文，不是产生该值的脚本；脚本出处写进说明里。
        file: paper.main.file,
        message:
          `登记值 ${entry.label}（${entry.key} = ${format(entry)}${entry.unit ? ' ' + entry.unit : ''}）` +
          `没有出现在论文正文里（来源：${entry.source}）`,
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
    const limit = paper.options.untrackedMinDigits
    return numbers.flatMap((number) => {
      if (number.digits < limit) return []
      const key = `${number.file}:${number.text}`
      if (seen.has(key)) return []
      seen.add(key)
      const matched = entries.some((entry) => matchesNumber(number, entry.value as number, paper.options.valueMatchDigits))
      return matched
        ? []
        : [
            {
              code: 'NUMBER_UNTRACKED' as const,
              severity: 'warn' as const,
              file: number.file,
              line: number.line,
              message: `正文里的 ${number.text}${number.percent ? '%' : ''} 没有对应的登记记录`,
              hint: '用 mma_record 登记它的来源脚本；题目给定的数据可以忽略',
            },
          ]
    })
  },
}

export const valueChecks: Check[] = [valueCheck, untrackedNumberCheck]
