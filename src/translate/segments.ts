import type { MathSpan, PaperAdapter, PaperFile } from '../paper/adapter.js'
import { blankOut } from '../paper/adapter.js'
import { stripComments } from '../checks/types.js'
import type { TranslatePair } from './workspace.js'

/**
 * 对齐用的「节」：与论文检查同一切分口径（掩代码块后按最高级标题），
 * 正文先去注释。prose 里公式还在（定界符完整），由检查按需掩掉或提取。
 */
export type AlignedSection = {
  heading: string
  /** 标题所在行号，1 起始；无标题为 1 */
  line: number
  /** 正文第一行在文件里的行号 */
  bodyStart: number
  /** 去注释后的正文（代码块已掩掉） */
  prose: string
}

/** 一份源文件/译文的章节列表。Typst / LaTeX 的引入骨架（无标题的主文件）不产生章节。 */
export function chaptersOf(file: PaperFile, adapter: PaperAdapter): AlignedSection[] {
  const out: AlignedSection[] = []
  for (const section of adapter.sections(adapter.maskCode(file.text))) {
    if (section.preamble) continue
    // 与论文检查的章节判定同口径：无标题的块只有 Markdown 算章节，
    // Typst / LaTeX 的无标题块是 #include / \input 骨架，没有要翻译的正文。
    if (section.heading.length === 0 && adapter.engine !== 'markdown') continue
    const bodyStart = section.heading.length > 0 ? section.line + 1 : section.line
    out.push({
      heading: section.heading,
      line: section.line,
      bodyStart,
      prose: stripComments(section.body, adapter),
    })
  }
  if (out.length === 0 && adapter.engine === 'markdown' && file.text.trim().length > 0) {
    // Markdown 单文件没有可切的标题：整篇算一节（与论文检查的章节判定一致）。
    out.push({ heading: '', line: 1, bodyStart: 1, prose: stripComments(file.text, adapter) })
  }
  return out
}

/**
 * 语义单元（RetainPDF 的核心经验）：翻译永远以「完整段落」为单位，
 * 不把一句话拆进两个单元，否则模型会把半句挪进前一块、后一块原样交回。
 * 这里把源文切成「节 → 段」，段就是模型一次翻译的作业量。
 */
export type Segment = {
  /** 相对项目根的源文件路径 */
  file: string
  /** 节序号（按该文件内的最高级标题切分，1 起始） */
  sectionIndex: number
  heading: string
  line: number
  /** 节内段落；line 是该段第一行在文件里的行号 */
  paragraphs: Array<{ id: string; line: number; lines: number }>
}

/** 把一节正文按空行切段。返回的 line 换算回文件行号。 */
function paragraphUnits(body: string, bodyStartLine: number): Array<{ id: string; line: number; lines: number }> {
  const lines = body.split('\n')
  const units: Array<{ id: string; line: number; lines: number }> = []
  let start = -1
  const flush = (endExclusive: number) => {
    if (start >= 0) {
      units.push({ id: `p${units.length + 1}`, line: bodyStartLine + start, lines: endExclusive - start })
      start = -1
    }
  }
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].trim().length === 0) {
      flush(i)
    } else if (start < 0) {
      start = i
    }
  }
  flush(lines.length)
  return units
}

/** 源文配对文件切成语义单元。没有章节的 Typst / LaTeX 骨架文件不产生单元。 */
export function segmentsOf(pair: TranslatePair, adapter: PaperAdapter): Segment[] {
  return chaptersOf(pair.source, adapter).map((section, index) => ({
    file: pair.file,
    sectionIndex: index + 1,
    heading: section.heading,
    line: section.line,
    paragraphs: paragraphUnits(section.prose, section.bodyStart),
  }))
}

/** 公式归一化：排版减号归一 + 空白折叠，用于源文/译文的公式等值比较。 */
export function normalizeFormula(content: string): string {
  return content
    .replace(/[\u2212\uFF0D]/g, '-')
    .replace(/\uFF10/g, '0')
    .replace(/\s+/g, ' ')
    .trim()
}

/** 掩掉公式片段（等长，blankOut 保换行），让数字与术语扫描只看散文。 */
export function maskMath(text: string, spans: MathSpan[]): string {
  // 各片段的偏移都相对同一份原文本，blankOut 等长替换，任意顺序应用都成立。
  let masked = text
  for (const span of [...spans].sort((a, b) => b.start - a.start)) {
    masked = blankOut(masked, span.start, span.end)
  }
  return masked
}
