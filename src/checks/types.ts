import type { Issue, IssueCode, ProjectConfig, Registry, Severity } from '../types.js'
import type { PaperAdapter, PaperFile, PaperSection } from '../paper/adapter.js'

export type CheckOptions = {
  /** VALUE_MISSING / NUMBER_UNTRACKED 的有效数字位数 */
  valueMatchDigits: number
  /** 单个文件允许的列表项上限 */
  listLimit: number
  /** NUMBER_UNTRACKED 的最低有效数字位数，低于它的数不追踪 */
  untrackedMinDigits: number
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

/**
 * 引用、标签、图这些「正文里写出来的引用」只看这份文本：
 * 代码块先掩成空白，再去注释。照抄在代码块里的 `\cite{}` 或 `image()` 不算引用。
 */
export function readableText(file: PaperFile, adapter: PaperAdapter): string {
  return stripComments(adapter.maskCode(file.text), adapter)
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

/** 一个文件里的一块正文，附带它在文件中的起始行号，用于把节内行号换算回文件行号。 */
export type SectionSlice = {
  file: PaperFile
  heading: string
  /** 正文第一行在文件里的行号 */
  bodyStart: number
  /** 正文原文（未去注释、未掩代码） */
  body: string
  /** 第一个标题之前的导言片段：不是章节 */
  preamble?: boolean
}

/**
 * 把每个源文件切成节。独立章节文件整体算一节（标题行去掉），
 * 单文件论文（Markdown、或把章节写进主文件的 Typst / LaTeX）按标题切。
 */
export function sectionSlices(paper: PaperContext): SectionSlice[] {
  const slices: SectionSlice[] = []
  for (const file of paper.files) {
    const sections: PaperSection[] = paper.adapter.sections(paper.adapter.maskCode(file.text))
    for (const section of sections) {
      // 标题占一行，正文从标题行的下一行开始；无标题时从第 1 行开始。
      const bodyStart = section.heading.length > 0 ? section.line + 1 : section.line
      slices.push({
        file,
        heading: section.heading,
        bodyStart,
        body: section.body,
        ...(section.preamble ? { preamble: true } : {}),
      })
    }
  }
  return slices
}

/**
 * 是否是「章节」：有标题的块都算，Markdown 单文件论文里没有标题的块也算。
 * Typst / LaTeX 主文件里没有标题的块只是 `#include` / `\input` 骨架，不要求正文。
 */
export function isChapterSlice(slice: SectionSlice, paper: PaperContext): boolean {
  if (slice.preamble) return false
  if (slice.heading.length > 0) return true
  return paper.adapter.engine === 'markdown'
}
