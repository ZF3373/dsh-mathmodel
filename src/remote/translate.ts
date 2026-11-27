import { posix } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { MMA_ERROR_CODES, MathModelError } from '../errors.js'
import { readGlossary, matchedTerms } from '../glossary.js'
import type { PaperAdapter, PaperFile } from '../paper/adapter.js'
import { readProject } from '../project.js'
import { chaptersOf, segmentsOf } from '../translate/segments.js'
import { loadPairs, pathKind, readTranslateConfig } from '../translate/workspace.js'
import { generateText, stripCodeFence } from './generation.js'
import { writeWorkspaceText } from './files.js'

function rawSections(file: PaperFile, adapter: PaperAdapter) {
  return adapter.sections(file.text).filter((section) => !section.preamble && (section.heading.length > 0 || adapter.engine === 'markdown'))
}

function lineStart(text: string, line: number): number {
  if (line <= 1) return 0
  let start = 0
  for (let current = 1; current < line; current += 1) {
    const next = text.indexOf('\n', start)
    if (next < 0) return text.length
    start = next + 1
  }
  return start
}

function sectionText(file: PaperFile, adapter: PaperAdapter, index: number): string {
  const sections = rawSections(file, adapter)
  const section = sections[index]
  if (section === undefined) throw new MathModelError(MMA_ERROR_CODES.INVALID_PROJECT, `找不到第 ${index} 节：${file.file}`)
  const start = lineStart(file.text, section.line)
  const next = sections[index + 1]
  const end = next === undefined ? file.text.length : lineStart(file.text, next.line)
  return file.text.slice(start, end).trim()
}

function replaceSection(file: PaperFile, adapter: PaperAdapter, index: number, translated: string): string {
  const sections = rawSections(file, adapter)
  const section = sections[index]
  if (section === undefined) return `${file.text.trimEnd()}\n\n${translated}\n`
  const start = lineStart(file.text, section.line)
  const next = sections[index + 1]
  const end = next === undefined ? file.text.length : lineStart(file.text, next.line)
  const before = file.text.slice(0, start)
  const after = file.text.slice(end)
  return `${before}${translated}${translated.endsWith('\n') ? '' : '\n'}${after}`
}

export async function continueTranslation(ctx: Context, projectDir: string, signal?: AbortSignal) {
  const project = await readProject(projectDir, signal)
  const config = await readTranslateConfig(projectDir, signal)
  if (config === null) {
    throw new MathModelError(MMA_ERROR_CODES.NO_WORKSPACE, '翻译工作区未建立：请先在面板中设置源文与译文')
  }
  const { adapter, pairs } = await loadPairs(projectDir, config, signal)
  const glossary = (await readGlossary(projectDir, signal)).entries
  const segments = pairs.flatMap((pair) => segmentsOf(pair, adapter))
  let pending: { pair: (typeof pairs)[number]; segment: (typeof segments)[number] } | undefined
  for (const segment of segments) {
    const pair = pairs.find((item) => item.file === segment.file)
    if (pair === undefined) continue
    const target = pair.target === null ? null : chaptersOf(pair.target, adapter)[segment.sectionIndex - 1]
    const length = target?.prose.replace(/\s+/g, '').length ?? 0
    if (length < 10) {
      pending = { pair, segment }
      break
    }
  }
  if (pending === undefined) return { done: true, written: null as string | null, file: null as string | null, sectionIndex: null as number | null }

  const sourceSection = sectionText(pending.pair.source, adapter, pending.segment.sectionIndex - 1)
  const terms = matchedTerms(glossary, sourceSection)
  const targetLang = config.targetLang === 'zh' ? '简体中文' : 'English'
  const system =
    '你是学术论文翻译器。只输出翻译后的完整章节，不要解释，不要代码围栏。' +
    '必须保留排版标记、标题层级、公式、代码块、数字、引用键、标签与图表路径；术语表优先。'
  const user = [
    `目标语言：${targetLang}`,
    `排版引擎：${config.engine}`,
    terms.length > 0 ? `术语表：\n${terms.map((entry) => `${entry.term} → ${entry.translation}`).join('\n')}` : '术语表：无',
    `项目语言：${project.language}`,
    '待翻译章节：',
    sourceSection,
  ].join('\n\n')
  const generated = await generateText(ctx, system, user, signal)
  const translated = stripCodeFence(generated.text)
  if (translated.trim().length === 0) throw new MathModelError(MMA_ERROR_CODES.INVALID_PROJECT, '模型返回了空译文')

  const sourceKind = await pathKind(projectDir, config.source)
  const targetRel = sourceKind === 'file' ? config.target : posix.join(config.target, pending.pair.file)
  const nextText = pending.pair.target === null ? `${translated}\n` : replaceSection(pending.pair.target, adapter, pending.segment.sectionIndex - 1, translated)
  await writeWorkspaceText(projectDir, targetRel, nextText, signal)
  return { done: false, written: targetRel, file: targetRel, sourceFile: pending.pair.file, sectionIndex: pending.segment.sectionIndex, heading: pending.segment.heading, provider: generated.provider, model: generated.model }
}
