import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ProjectConfig } from './types.js'
import { loadPaper } from './inspect.js'

/**
 * 论文篇幅统计（对标 ModexAgent 的「全文 X 字 · PDF 共 N 页 · 高于参考仅提醒」）。
 * 只读不写：字数按源文件算，页数按编译产物算；没编译过就报 null，面板显示「未编译」。
 */

export type PaperStats = {
  loaded: boolean
  /** 中文字符 + 西文词元，约等于排版后的「字数」。 */
  chars: number
  cjkChars: number
  latinWords: number
  /** 各源文件字数，按论文主文件在前。 */
  files: { file: string; chars: number }[]
  /** 编译产物相对项目根；没产出是 null。 */
  pdfPath: string | null
  pdfPages: number | null
  /** 竞赛参考页数上限（配置项）；仅提醒，不当错误。 */
  pageLimit: number
  overLimit: boolean
}

/** 去掉注释行再数：LaTeX 的 % 与 Typst 的 // 注释不该计入字数。 */
function stripComments(text: string, engine: ProjectConfig['engine']): string {
  if (engine === 'latex') return text.replace(/(^|[^\\])%[^\n]*/g, '$1')
  if (engine === 'typst') return text.replace(/(^|[^:])\/\/[^\n]*/g, '$1')
  return text
}

export function countChars(text: string): { chars: number; cjkChars: number; latinWords: number } {
  const cjk = (text.match(/[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g) ?? []).length
  const latin = (text.match(/[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/g) ?? []).length
  return { chars: cjk + latin, cjkChars: cjk, latinWords: latin }
}

/**
 * 从 PDF 字节里读页数：优先页树根对象的 /Count（typst / xelatex 产物都有），
 * 读不到再数 /Type /Page 对象；两者都失败返回 null，不硬猜。
 */
export function pdfPageCount(bytes: Uint8Array): number | null {
  const text = Buffer.from(bytes).toString('latin1')
  let best = 0
  const patterns = [/\/Type\s*\/Pages\b[^>]{0,200}?\/Count\s+(\d+)/g, /\/Count\s+(\d+)[^>]{0,200}?\/Type\s*\/Pages\b/g]
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      const count = Number(match[1])
      if (Number.isFinite(count) && count > best) best = count
    }
  }
  if (best > 0) return best
  const pages = (text.match(/\/Type\s*\/Page\b/g) ?? []).length
  return pages > 0 ? pages : null
}

export async function paperStats(root: string, project: ProjectConfig, pageLimit: number, signal?: AbortSignal): Promise<PaperStats> {
  const base: PaperStats = {
    loaded: false,
    chars: 0,
    cjkChars: 0,
    latinWords: 0,
    files: [],
    pdfPath: null,
    pdfPages: null,
    pageLimit,
    overLimit: false,
  }
  const paper = await loadPaper(root, project, signal)
  if (paper === null) return base

  const files: PaperStats['files'] = []
  let chars = 0
  let cjkChars = 0
  let latinWords = 0
  for (const file of paper.files) {
    const counted = countChars(stripComments(file.text, project.engine))
    files.push({ file: file.file, chars: counted.chars })
    chars += counted.chars
    cjkChars += counted.cjkChars
    latinWords += counted.latinWords
  }

  const pdfRel = project.paperMain.replace(/\.(typ|tex|md)$/i, '.pdf')
  let pdfPages: number | null = null
  let pdfPath: string | null = null
  try {
    const bytes = await readFile(join(root, pdfRel), { signal })
    if (bytes.byteLength > 0) {
      pdfPath = pdfRel
      pdfPages = pdfPageCount(bytes)
    }
  } catch {
    // 没编译过 / 读不了：页数留 null，面板提示先编译。
  }

  return {
    loaded: true,
    chars,
    cjkChars,
    latinWords,
    files,
    pdfPath,
    pdfPages,
    pageLimit,
    overLimit: project.kind === 'contest' && pdfPages !== null && pdfPages > pageLimit,
  }
}