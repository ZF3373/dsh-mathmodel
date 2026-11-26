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

/** 指向文档内标签的引用：LaTeX `\ref{fig:a,tab:b}`。 */
export type LabelRef = {
  keys: string[]
  line: number
}

/** 论文里的一段数学：content 是定界符之间的内容（不含定界符）。 */
export type MathSpan = {
  content: string
  /** 定界符所在行号，1 起始 */
  line: number
  /** 行间公式（$$…$$、\[…\]、公式环境、Typst 的 `$ x $`） */
  display: boolean
  /** 整个定界片段在输入文本里的起点（含定界符），供掩码复用 */
  start: number
  /** 片段终点（不含） */
  end: number
}

/** 论文里的一个代码块：content 是定界符之间的内容（不含定界符）。 */
export type CodeBlock = {
  content: string
  /** 定界符所在行号，1 起始 */
  line: number
}

/** 引入的源文件：Typst `#include "x.typ"`、LaTeX `\input{x}`。 */
export type IncludeRef = {
  /** 原样写出的目标路径 */
  target: string
  line: number
}

/** 论文里的一节：标题行、标题行号、标题与下一个同级标题之间的正文。 */
export type PaperSection = {
  /** 标题文字（去掉标记），无标题的文件为空串 */
  heading: string
  /** 标题所在行号，1 起始；无标题为 1 */
  line: number
  body: string
  /** 第一个标题之前的导言片段：不是章节，不参与空章节判定 */
  preamble?: boolean
}

/**
 * 排版引擎适配器。每种引擎只回答九个问题：注释在哪、代码块在哪、
 * 图在哪引用、文献怎么引、标签怎么定义与引用、源文件怎么引入、怎样切成节、
 * 公式在哪、代码块的定界内容是什么。检查项本身与引擎无关。
 */
export type PaperAdapter = {
  engine: 'typst' | 'latex' | 'markdown'
  /** 论文源文件的扩展名，用于收集全部源文件 */
  sourceExtensions: string[]
  /** 去掉行内注释；返回等长字符串，保持列位置 */
  stripComment: (line: string) => string
  /** 把代码块替换成等长空白，保持行号 */
  maskCode: (text: string) => string
  imageRefs: (text: string) => ImageRef[]
  listItems: (text: string) => number
  citations: (text: string) => CiteRef[]
  /** 已定义的文献键（bib 条目、内联条目、\bibitem） */
  definedCitationKeys: (files: PaperFile[], main: PaperFile) => Promise<Set<string>>
  /**
   * 指向标签的引用。Typst 的 `@key` 与文献引用同形，由 citations 给出，
   * 判定时按「文献键 ∪ 标签」解析，所以 Typst 这里返回空数组。
   */
  labelRefs: (text: string) => LabelRef[]
  /** 已定义的标签：Typst `<key>`、LaTeX `\label{key}`、Markdown `{#id}`。 */
  definedLabelKeys: (files: PaperFile[]) => Set<string>
  /** 引入的源文件；Markdown 没有引入机制，返回空数组。 */
  includeRefs: (text: string) => IncludeRef[]
  /** 找图时依次查找的目录 */
  imageSearchDirs: (file: PaperFile, main: PaperFile) => string[]
  /**
   * 按节切分。只切该文件里出现的最高级标题，子标题留在 body 里，
   * 否则一个 `== 小节` 就会被当成一个空章节。没有标题时整篇算一节。
   */
  sections: (text: string) => PaperSection[]
  /**
   * 数学分段。调用方保证已掩掉代码块；实现先认行间公式（掩掉）再认行内，
   * 避免把 `$$a$$` 拆成两个行内公式。内容不含定界符。
   */
  mathSpans: (text: string) => MathSpan[]
  /** 代码块的定界内容（不含 ``` 或环境名）。调用方保证输入是原文本。 */
  codeBlocks: (text: string) => CodeBlock[]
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

/**
 * 通用的按标题行切分：pattern 必须带一个「级别」捕获组，级别只用于取最高级，
 * 标题文字取 group 2。没有标题的文件整篇算一节，heading 为空串。
 */
export function splitByHeadings(
  text: string,
  pattern: RegExp,
  levelOf: (groups: string[]) => number,
  titleOf: (groups: string[]) => string,
): PaperSection[] {
  const heads: Array<{ index: number; level: number; heading: string }> = []
  for (const match of text.matchAll(pattern)) {
    heads.push({ index: match.index, level: levelOf(match.slice(1)), heading: titleOf(match.slice(1)) })
  }
  if (heads.length === 0) return text.trim().length === 0 ? [] : [{ heading: '', line: 1, body: text }]
  const topLevel = Math.min(...heads.map((head) => head.level))
  const chosen = heads.filter((head) => head.level === topLevel)
  const sections: PaperSection[] = []
  // 第一个标题之前的内容也要扫到：LaTeX 章节文件常有前置注释或导言片段。
  const preamble = text.slice(0, chosen[0].index)
  if (preamble.trim().length > 0) sections.push({ heading: '', line: 1, body: preamble, preamble: true })
  chosen.forEach((head, order) => {
    const nextIndex = order + 1 < chosen.length ? chosen[order + 1].index : text.length
    const newline = text.indexOf('\n', head.index)
    const startOfBody = newline === -1 ? text.length : newline + 1
    sections.push({
      heading: head.heading,
      line: lineOf(text, head.index),
      body: text.slice(startOfBody, Math.max(startOfBody, nextIndex)),
    })
  })
  return sections
}
