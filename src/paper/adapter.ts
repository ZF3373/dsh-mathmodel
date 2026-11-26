/** 论文源文件之一。file 是相对项目根的正斜杠路径。 */
export type PaperFile = {
  file: string
  abs: string
  text: string
}

export type ImageRef = {
  target: string
  line: number
  hasCaption: boolean
}

export type CiteRef = {
  keys: string[]
  line: number
}

/**
 * 排版引擎适配器。每种引擎只回答五个问题：注释在哪、代码块在哪、
 * 图在哪引用、文献怎么引、标题后的正文是什么。检查项本身与引擎无关。
 */
export type PaperAdapter = {
  engine: 'typst' | 'latex' | 'markdown'
  /** 论文源文件的扩展名，用于收集全部源文件 */
  sourceExtensions: string[]
  /** 是否是独立章节文件（决定要不要查空章节） */
  isSectionFile: (file: string, main: string) => boolean
  /** 去掉行内注释；返回等长字符串，保持列位置 */
  stripComment: (line: string) => string
  /** 把代码块替换成等长空白，保持行号 */
  maskCode: (text: string) => string
  imageRefs: (text: string) => ImageRef[]
  listItems: (text: string) => number
  citations: (text: string) => CiteRef[]
  /** 已定义的文献键（label、bib 条目等） */
  definedCitationKeys: (files: PaperFile[], main: PaperFile) => Promise<Set<string>>
  /** 找图时依次查找的目录 */
  imageSearchDirs: (file: PaperFile, main: PaperFile) => string[]
  /** 去掉标题行后的正文 */
  sectionBody: (text: string) => string
}

/** 把 [start, end) 换成等长空白，只保留换行。 */
export function blankOut(text: string, start: number, end: number = text.length): string {
  return text.slice(0, start) + text.slice(start, end).replace(/[^\n]/g, ' ') + text.slice(end)
}

/** 用 pattern 匹配到的片段整体抹白，保持长度与行号。 */
export function maskWith(text: string, pattern: RegExp): string {
  return text.replace(pattern, (matched) => matched.replace(/[^\n]/g, ' '))
}

export function lineOf(text: string, index: number): number {
  let line = 1
  for (let i = 0; i < index && i < text.length; i += 1) if (text.charCodeAt(i) === 10) line += 1
  return line
}

/** 找到 openIdx（指向开括号）对应的闭括号之后的位置；括号不配对返回 -1。 */
export function matchParen(text: string, openIdx: number): number {
  const pairs: Record<string, string> = { '(': ')', '[': ']', '{': '}' }
  const stack: string[] = []
  let quote: string | null = null
  for (let i = openIdx; i < text.length; i += 1) {
    const char = text[i]
    if (quote) {
      if (char === '\\') i += 1
      else if (char === quote) quote = null
      continue
    }
    if (char === '"' || char === "'") quote = char
    else if (pairs[char]) stack.push(pairs[char])
    else if (char === ')' || char === ']' || char === '}') {
      if (stack.pop() !== char) return -1
      if (stack.length === 0) return i + 1
    }
  }
  return -1
}
