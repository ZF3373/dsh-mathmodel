import type { Issue, IssueCode, ProjectConfig, Registry, Severity } from '../types.js'
import type { PaperAdapter, PaperFile } from '../paper/adapter.js'

export type CheckOptions = {
  /** VALUE_MISSING / NUMBER_UNTRACKED 的有效数字位数 */
  valueMatchDigits: number
  /** 单个文件允许的列表项上限 */
  listLimit: number
}

export type PaperContext = {
  root: string
  project: ProjectConfig
  adapter: PaperAdapter
  main: PaperFile
  /** main 在前，其余按路径排序 */
  files: PaperFile[]
  registry: Registry
  /** figures 目录下的文件，绝对路径 */
  figureFiles: string[]
  options: CheckOptions
}

/** 一条检查 = 一个 code + 一个严重级别 + 一个判定函数。新增检查只加一条记录。 */
export type Check = {
  code: IssueCode
  severity: Severity
  run: (paper: PaperContext) => Promise<Issue[]> | Issue[]
}

/** 去掉全文的行内注释；长度与行号不变。 */
export function stripComments(text: string, adapter: PaperAdapter): string {
  return text
    .split('\n')
    .map((line) => adapter.stripComment(line))
    .join('\n')
}

/** 掩掉代码块与注释后，逐行交给回调；行号与原文件一致。 */
export function eachCleanLine(file: PaperFile, adapter: PaperAdapter, visit: (line: string, lineNo: number) => void): void {
  const masked = adapter.maskCode(file.text)
  const lines = masked.split('\n')
  for (let i = 0; i < lines.length; i += 1) {
    const line = adapter.stripComment(lines[i])
    if (line.trim().length > 0) visit(line, i + 1)
  }
}
