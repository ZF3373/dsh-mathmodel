import { dirname, resolve } from 'node:path'
import { readTextFile } from '../fs.js'
import type { CiteRef, ImageRef, PaperAdapter, PaperFile, PaperSection } from './adapter.js'
import { blankOut, lineOf, maskWith, matchParen, splitByHeadings } from './adapter.js'

/** 从 .bib 文本里取条目键。 */
export function bibKeys(text: string): string[] {
  return [...text.matchAll(/@\w+\s*\{\s*([^,\s]+)\s*,/g)].map((match) => match[1])
}

/** 从 Typst / CSL-JSON 之外最常见的 YAML 参考文献里取顶层键。 */
export function yamlKeys(text: string): string[] {
  return [...text.matchAll(/^([A-Za-z][\w:.-]*)\s*:/gm)].map((match) => match[1])
}

async function readOrEmpty(path: string): Promise<string> {
  return (await readTextFile(path, '读取参考文献文件')) ?? ''
}

/** Typst 标题：`= 标题`，等号个数即层级。 */
const TYPST_HEADING = /^[ \t]*(=+)[ \t]+(.+?)[ \t]*$/gm
/** LaTeX 标题：\section / \subsection / \chapter。 */
const LATEX_HEADING = /^[ \t]*\\(chapter|section|subsection|subsubsection)\*?[ \t]*\{([^}]*)\}/gm
const LATEX_LEVEL: Record<string, number> = { chapter: 1, section: 2, subsection: 3, subsubsection: 4 }
/** Markdown 标题：`# 标题`。 */
const MARKDOWN_HEADING = /^[ \t]*(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$/gm
/** Markdown 单文件论文的首行大标题是文档标题，不是章节。 */
const MARKDOWN_TITLE = /^[ \t]*#[ \t]+[^\n]*\n?/

function markdownSections(text: string): PaperSection[] {
  const title = MARKDOWN_TITLE.exec(text)
  if (title === null || title.index !== 0) {
    return splitByHeadings(
      text,
      MARKDOWN_HEADING,
      (groups) => groups[0].length,
      (groups) => groups[1],
    )
  }
  const rest = text.slice(title[0].length)
  const lineOffset = title[0].split('\n').length - 1
  return splitByHeadings(
    rest,
    MARKDOWN_HEADING,
    (groups) => groups[0].length,
    (groups) => groups[1],
  ).map((section) => ({ ...section, line: section.line + lineOffset }))
}

export const typstAdapter: PaperAdapter = {
  engine: 'typst',
  sourceExtensions: ['.typ'],
  stripComment: (line) => {
    const match = /(^|[^:])\/\/.*$/.exec(line)
    if (!match) return line
    return blankOut(line, match.index + match[1].length)
  },
  maskCode: (text) => maskWith(maskWith(text, /```[\s\S]*?```/g), /`[^`\n]*`/g),
  imageRefs: (text) => {
    const spans: Array<[number, number]> = []
    for (const match of text.matchAll(/#figure\s*\(/g)) {
      const end = matchParen(text, match.index + match[0].length - 1)
      if (end > 0) spans.push([match.index, end])
    }
    const refs: ImageRef[] = []
    for (const match of text.matchAll(/(?<![\w.])image\s*\(\s*(["'])([^"'\n]+)\1/g)) {
      const span = spans.find(([start, end]) => match.index >= start && match.index < end)
      refs.push({
        target: match[2],
        line: lineOf(text, match.index),
        hasCaption: span !== undefined && /caption\s*:/.test(text.slice(span[0], span[1])),
      })
    }
    return refs
  },
  listItems: (text) => [...text.matchAll(/^\s*-\s+/gm)].length,
  citations: (text) => {
    const refs: CiteRef[] = []
    for (const match of text.matchAll(/(^|[^\w@\\/"'])@([A-Za-z][\w:.-]*)/gm)) {
      refs.push({ keys: [match[2]], line: lineOf(text, match.index) })
    }
    for (const match of text.matchAll(/\bcite\s*\(([^)]*)\)/g)) {
      const keys = [...match[1].matchAll(/<([^>]+)>/g)].map((item) => item[1])
      if (keys.length > 0) refs.push({ keys, line: lineOf(text, match.index) })
    }
    return refs
  },
  definedCitationKeys: async (files) => {
    const keys = new Set<string>()
    for (const file of files) {
      const noCiteCalls = file.text.replace(/\bcite\s*\([^)]*\)/g, (matched) => matched.replace(/[^\n]/g, ' '))
      for (const match of noCiteCalls.matchAll(/<([A-Za-z][\w:.-]*)>/g)) keys.add(match[1])
      for (const match of file.text.matchAll(/#bibliography\s*\(([^)]*)\)/g)) {
        const args = match[1]
        const sources = [...args.matchAll(/(["'])([^"'\n]+)\1/g)].map((item) => item[2])
        const inline = /\(\s*\[([^\]]+)\]/.exec(args)
        if (inline) for (const key of inline[1].split(',').map((item) => item.trim())) if (key) keys.add(key)
        for (const source of sources) {
          const text = await readOrEmpty(resolve(dirname(file.abs), source))
          for (const key of /\.ya?ml$/i.test(source) ? yamlKeys(text) : bibKeys(text)) keys.add(key)
        }
      }
    }
    return keys
  },
  imageSearchDirs: (file) => [dirname(file.abs)],
  sections: (text) =>
    splitByHeadings(
      text,
      TYPST_HEADING,
      (groups) => groups[0].length,
      (groups) => groups[1],
    ),
}

export const latexAdapter: PaperAdapter = {
  engine: 'latex',
  sourceExtensions: ['.tex'],
  stripComment: (line) => {
    const match = /(^|[^\\])%.*$/.exec(line)
    if (!match) return line
    return blankOut(line, match.index + match[1].length)
  },
  maskCode: (text) => maskWith(text, /\\begin\{(verbatim|lstlisting|minted)\*?\}[\s\S]*?\\end\{\1\*?\}/g),
  imageRefs: (text) => {
    const spans: Array<[number, number]> = []
    let open = -1
    for (const match of text.matchAll(/\\(begin|end)\{figure\*?\}/g)) {
      if (match[1] === 'begin') {
        if (open < 0) open = match.index
      } else if (open >= 0) {
        spans.push([open, match.index + match[0].length])
        open = -1
      }
    }
    const refs: ImageRef[] = []
    for (const match of text.matchAll(/\\includegraphics(?:\[[^\]]*\])?\{([^}]+)\}/g)) {
      const span = spans.find(([start, end]) => match.index >= start && match.index < end)
      refs.push({
        target: match[1].trim(),
        line: lineOf(text, match.index),
        hasCaption: span !== undefined && /\\(?:caption|captionof|subcaption)/.test(text.slice(span[0], span[1])),
      })
    }
    return refs
  },
  listItems: (text) => [...text.matchAll(/\\item\b/g)].length,
  citations: (text) =>
    [...text.matchAll(/\\[A-Za-z]*cite[A-Za-z]*\*?(?:\[[^\]]*\])*\{([^}]+)\}/g)].map((match) => ({
      keys: match[1].split(',').map((key) => key.trim()).filter(Boolean),
      line: lineOf(text, match.index),
    })),
  definedCitationKeys: async (files, main) => {
    const keys = new Set<string>()
    for (const file of files) {
      for (const match of file.text.matchAll(/\\bibitem(?:\[[^\]]*\])?\{([^}]+)\}/g)) keys.add(match[1].trim())
    }
    for (const file of files) {
      const resources: string[] = []
      for (const match of file.text.matchAll(/\\bibliography\{([^}]+)\}/g)) {
        resources.push(...match[1].split(',').map((name) => `${name.trim()}.bib`))
      }
      for (const match of file.text.matchAll(/\\addbibresource(?:\[[^\]]*\])?\{([^}]+)\}/g)) {
        resources.push(match[1].trim())
      }
      for (const resource of resources) {
        const text = await readOrEmpty(resolve(dirname(main.abs), resource))
        for (const key of bibKeys(text)) keys.add(key)
      }
    }
    return keys
  },
  imageSearchDirs: (_file, main) => {
    const dirs = [dirname(main.abs)]
    for (const match of main.text.matchAll(/\\graphicspath\{((?:\{[^}]*\})+)\}/g)) {
      for (const dir of match[1].matchAll(/\{([^}]*)\}/g)) dirs.push(resolve(dirname(main.abs), dir[1]))
    }
    return dirs
  },
  sections: (text) =>
    splitByHeadings(
      text,
      LATEX_HEADING,
      (groups) => LATEX_LEVEL[groups[0]] ?? 9,
      (groups) => groups[1],
    ),
}

export const markdownAdapter: PaperAdapter = {
  engine: 'markdown',
  sourceExtensions: ['.md'],
  stripComment: (line) => line,
  maskCode: (text) => maskWith(maskWith(text, /```[\s\S]*?```/g), /`[^`\n]*`/g),
  imageRefs: (text) =>
    [...text.matchAll(/!\[[^\]]*\]\(\s*([^)\s]+)(?:\s+"[^"]*")?\s*\)/g)].map((match) => ({
      target: match[1],
      line: lineOf(text, match.index),
      hasCaption: true,
    })),
  listItems: (text) => [...text.matchAll(/^\s*(?:[-*+]|\d+[.)])\s+/gm)].length,
  citations: (text) => {
    const refs: CiteRef[] = []
    for (const match of text.matchAll(/\[([^\]]*@[^\]]*)\]/g)) {
      const keys = [...match[1].matchAll(/@([A-Za-z][\w:.-]*)/g)].map((item) => item[1])
      if (keys.length > 0) refs.push({ keys, line: lineOf(text, match.index) })
    }
    return refs
  },
  definedCitationKeys: async (_files, main) => {
    const keys = new Set<string>()
    const dir = dirname(main.abs)
    for (const ext of ['.bib', '.yaml', '.yml']) {
      const name = ext === '.bib' ? 'refs.bib' : ext === '.yaml' ? 'refs.yaml' : 'refs.yml'
      const text = await readOrEmpty(resolve(dir, name))
      for (const key of ext === '.bib' ? bibKeys(text) : yamlKeys(text)) keys.add(key)
    }
    return keys
  },
  imageSearchDirs: (file) => [dirname(file.abs)],
  sections: markdownSections,
}

export function adapterFor(engine: PaperAdapter['engine']): PaperAdapter {
  if (engine === 'typst') return typstAdapter
  if (engine === 'latex') return latexAdapter
  return markdownAdapter
}
