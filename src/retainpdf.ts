import { readdir, readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { toIoError } from './errors.js'

/**
 * RetainPDF（https://github.com/wxyhgk/retain-pdf）的译文直读。
 *
 * 为什么读磁盘而不是调它的 HTTP API：用户明确要「直接读磁盘」，而且这样做不依赖
 * RetainPDF 后端进程是否在跑——它的产物本来就在盘上，API 只是另一条读取路径。
 *
 * 数据目录按这个顺序找：
 *   1. 显式配置（panel.retainpdfDataDir）；
 *   2. <home>/.retainpdf/run/backend.json 里的 data_dir —— 桌面版启动时写在那，
 *      而且带 \\?\ 前缀（Windows 长路径），要剥掉；
 *   3. 桌面版默认位置（AppData/Roaming/retain-pdf-desktop/data）；
 *   4. <home>/.retainpdf（Docker/命令行部署的默认位置）。
 *
 * 作业目录形如 jobs/<job_id>/，每个作业里有：
 *   source/<原名>.pdf                     原文（复用 OCR 时这里可能是空的）
 *   rendered/<原名>-translated.pdf        译文 —— 我们要的就是它
 *   artifacts/pipeline_summary.json       里面有 source_pdf / output_pdf 的绝对路径，
 *                                         能把复用 OCR 的作业接回真正存放原文的作业
 *   rendered/typst/                       排版中间产物（不展示）
 *
 * 目录名是时间戳（20261028122811-6a925d），不含书名；书名从译文文件名里取，
 * 去掉 `-translated` 后缀。拿不到就退回作业编号。
 */

/** RetainPDF 的默认 API/数据位置；只用于在没有配置文件时兜底。 */
const DEFAULT_DATA_DIRS = [
  join(homedir(), '.retainpdf'),
  // Windows 桌面版：Electron 的 userData 目录。
  ...(process.platform === 'win32' && process.env.APPDATA !== undefined
    ? [join(process.env.APPDATA, 'retain-pdf-desktop', 'data')]
    : []),
]

const TRANSLATED_SUFFIX = '-translated.pdf'
/** 一个作业目录里最多列这么多文件，防止异常目录把面板拖住。 */
const MAX_PAGES = 400

export type RetainPdfPage = {
  /** 作业编号，同时是面板里的稳定标识。 */
  jobId: string
  /** 书名：优先用第 1 页 JSON 里的标题块，其次从译文文件名推，最后退回作业编号。 */
  title: string
  /** 英文原题；只有书名来自标题块时才有，列在中文名下面做区分。 */
  sourceTitle: string | null
  /** 译文 PDF 的绝对路径（已剥离 Windows 长路径前缀）。 */
  translatedPath: string
  /** 原文 PDF 的绝对路径；复用 OCR 的作业靠 pipeline_summary 找回来，找不到就是 null。 */
  sourcePath: string | null
  /** 译文 PDF 的字节数与修改时间（ISO），用于排序与「多久以前翻的」。 */
  bytes: number
  modifiedAt: string
  /** 译文 Markdown 是否存在（translated/*.md 或 md/full.md），有就在面板里可以直接看文字版。 */
  hasMarkdown: boolean
  /**
   * 逐页译文 JSON 的页数（translated/page-NNN-*.json）。
   * 0 表示这次作业没留下逐段数据，面板只能退化成「看 PDF」，没有双语对照。
   */
  pageCount: number
}

export type RetainPdfLibrary = {
  /** 实际使用的数据目录；null 表示没找到任何 RetainPDF 数据。 */
  dataDir: string | null
  /** 找过的候选目录，面板在「没检测到」时把它们列出来，省得用户猜。 */
  searched: string[]
  pages: RetainPdfPage[]
  /** 目录里有作业但一个译文都没有时，面板要能说清是「没装」还是「还没翻」。 */
  jobCount: number
}

/** Windows 的长路径前缀 \\?\ 或 //?/ 会让部分 Node API 与面板展示都不好看，统一剥掉。 */
function stripLongPathPrefix(path: string): string {
  return path.startsWith('\\\\?\\') ? path.slice(4) : path.startsWith('//?/') ? path.slice(4) : path
}

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory()
  } catch {
    return false
  }
}

/**
 * 从 ~/.retainpdf/run/backend.json 读桌面版的数据目录。
 * 那个文件是 RetainPDF 桌面版启动时写的运行态信息，含 data_dir；不存在或损坏都只是「没找到」。
 */
async function dataDirFromRunState(home: string): Promise<string | null> {
  const runState = join(home, '.retainpdf', 'run', 'backend.json')
  try {
    const raw = await readFile(runState, 'utf8')
    const parsed = JSON.parse(raw) as { data_dir?: unknown }
    if (typeof parsed?.data_dir !== 'string' || parsed.data_dir.length === 0) return null
    return stripLongPathPrefix(parsed.data_dir)
  } catch {
    return null
  }
}

async function resolveDataDir(
  configured: string | undefined,
  home: string,
  defaults: readonly string[] = DEFAULT_DATA_DIRS,
): Promise<{ dataDir: string | null; searched: string[] }> {
  const searched: string[] = []
  const candidates: string[] = []
  if (typeof configured === 'string' && configured.trim().length > 0) candidates.push(resolve(configured.trim()))
  const fromRunState = await dataDirFromRunState(home)
  if (fromRunState !== null) candidates.push(fromRunState)
  candidates.push(...defaults)

  for (const candidate of candidates) {
    searched.push(candidate)
    // 认的是「有 jobs 子目录」而不是「目录存在」：~/.retainpdf 可能只有配置没有数据。
    if (await isDirectory(join(candidate, 'jobs'))) return { dataDir: candidate, searched }
  }
  return { dataDir: null, searched }
}

/** 读 pipeline_summary.json 里的 source_pdf；复用 OCR 的作业靠自己没有 source/ 才需要它。 */
async function sourceFromPipelineSummary(jobRoot: string, signal?: AbortSignal): Promise<string | null> {
  try {
    signal?.throwIfAborted()
    const raw = await readFile(join(jobRoot, 'artifacts', 'pipeline_summary.json'), 'utf8')
    const parsed = JSON.parse(raw) as { source_pdf?: unknown }
    if (typeof parsed?.source_pdf !== 'string' || parsed.source_pdf.length === 0) return null
    return stripLongPathPrefix(parsed.source_pdf)
  } catch {
    return null
  }
}

/** 作业自己的 source/ 目录里的那个 PDF（复用 OCR 时为空）。 */
async function sourceFromOwnDir(jobRoot: string, signal?: AbortSignal): Promise<string | null> {
  try {
    signal?.throwIfAborted()
    const dir = join(jobRoot, 'source')
    const entries = await readdir(dir)
    const pdf = entries.find((name) => name.toLowerCase().endsWith('.pdf'))
    return pdf === undefined ? null : join(dir, pdf)
  } catch {
    return null
  }
}

async function hasMarkdown(jobRoot: string, signal?: AbortSignal): Promise<boolean> {
  try {
    signal?.throwIfAborted()
    // 译文 Markdown 有两处可能：结构化 OCR 的 md/full.md，以及逐页译文。
    if (await isDirectory(join(jobRoot, 'md'))) {
      const entries = await readdir(join(jobRoot, 'md'))
      if (entries.some((name) => name.toLowerCase().endsWith('.md'))) return true
    }
    return false
  } catch {
    return false
  }
}

/**
 * 逐页译文 JSON：`translated/page-001-deepseek.json`。
 *
 * 这些文件是 RetainPDF 送翻译时留下的中间产物，每页一份，每份是一个 block 数组，
 * 每个 block 同时带着 `source_text` 与 `translated_text`——段落级的中英对照本来
 * 就现成地躺在盘上，不需要重新对齐。
 *
 * 文件名里的 provider 段不固定（deepseek / 别的），所以只按 `page-<数字>` 前缀认，
 * 按数字排序；排序必须用数字，字符串序会把 page-10 排到 page-2 前面。
 */
async function translatedPageFiles(jobRoot: string, signal?: AbortSignal): Promise<Array<{ index: number; path: string }>> {
  try {
    signal?.throwIfAborted()
    const dir = join(jobRoot, 'translated')
    const entries = await readdir(dir)
    return entries
      .map((name) => ({ name, match: /^page-(\d+).*\.json$/i.exec(name) }))
      .filter((item) => item.match !== null)
      .map((item) => ({ path: join(dir, item.name), index: Number(item.match?.[1] ?? 0) }))
      .sort((a, b) => a.index - b.index)
  } catch {
    return []
  }
}

/** 从 `xxx-translated.pdf` 取书名；不是这个后缀就返回 null。 */
function titleOfTranslated(name: string): string | null {
  if (!name.toLowerCase().endsWith(TRANSLATED_SUFFIX)) return null
  const title = name.slice(0, name.length - TRANSLATED_SUFFIX.length).trim()
  return title.length === 0 ? null : title
}

/**
 * 文件名当书名够不够用。`05-translated.pdf`、`main-translated.pdf` 这种只有编号或
 * 短代号，列在面板里等于没名字，这时值得再花一次读 JSON 的代价去换真标题。
 */
function weakTitle(title: string): boolean {
  return /^[0-9A-Za-z_-]{0,12}$/.test(title)
}

/** 第 1 页 JSON 里的标题块。RetainPDF 把文档标题单独标成 title，中英都有。 */
async function titleFromFirstPage(jobRoot: string, signal?: AbortSignal): Promise<{ zh: string; en: string } | null> {
  const first = (await translatedPageFiles(jobRoot, signal))[0]
  if (first === undefined) return null
  try {
    signal?.throwIfAborted()
    const parsed: unknown = JSON.parse(await readFile(first.path, 'utf8'))
    if (!Array.isArray(parsed)) return null
    const block = (parsed as Record<string, unknown>[]).find(
      (item) => item !== null && typeof item === 'object'
        && (item.block_class === 'title' || item.layout_role === 'title' || item.block_type === 'title'),
    )
    if (block === undefined) return null
    const zh = typeof block.translated_text === 'string' ? block.translated_text.trim() : ''
    const en = typeof block.source_text === 'string' ? block.source_text.trim() : ''
    if (zh.length === 0 && en.length === 0) return null
    return { zh, en }
  } catch {
    return null
  }
}

async function readJob(jobId: string, dataDir: string, signal?: AbortSignal): Promise<RetainPdfPage | null> {
  const jobRoot = join(dataDir, 'jobs', jobId)
  let entries: string[]
  try {
    signal?.throwIfAborted()
    entries = await readdir(join(jobRoot, 'rendered'))
  } catch {
    return null
  }
  const translated = entries.find((name) => titleOfTranslated(name) !== null)
  if (translated === undefined) return null
  const translatedPath = join(jobRoot, 'rendered', translated)
  let info: { size: number; mtime: Date }
  try {
    const stat = await import('node:fs/promises').then((fs) => fs.stat(translatedPath))
    info = { size: stat.size, mtime: stat.mtime }
  } catch {
    return null
  }
  // 0 字节的译文是渲染失败留下的半成品，列出来只会让人点开一个空文件。
  if (info.size === 0) return null

  const source = (await sourceFromOwnDir(jobRoot, signal)) ?? (await sourceFromPipelineSummary(jobRoot, signal))
  const fileTitle = titleOfTranslated(translated) ?? jobId
  const pageFiles = await translatedPageFiles(jobRoot, signal)
  // 文件名只有编号（05 / main）时，第 1 页 JSON 里的标题块才是真正的书名。
  const better = weakTitle(fileTitle) ? await titleFromFirstPage(jobRoot, signal) : null
  return {
    jobId,
    title: better?.zh !== undefined && better.zh.length > 0 ? better.zh : fileTitle,
    /** 英文原题；面板在中文名下面用灰色小字标出来，省得两份文件叫同名的中文搞混。 */
    sourceTitle: better?.en !== undefined && better.en.length > 0 ? better.en : null,
    translatedPath,
    sourcePath: source,
    bytes: info.size,
    modifiedAt: info.mtime.toISOString(),
    hasMarkdown: await hasMarkdown(jobRoot, signal),
    pageCount: pageFiles.length,
  }
}

/**
 * 列出 RetainPDF 里所有已翻译的书，按修改时间倒序（最近翻的排前面）。
 * @param options - retainpdfDataDir：显式数据目录；home：覆盖 home 目录（测试用）。
 */
export async function listRetainPdfLibrary(
  options: { dataDir?: string | undefined; home?: string | undefined; defaults?: readonly string[] } = {},
  signal?: AbortSignal,
): Promise<RetainPdfLibrary> {
  signal?.throwIfAborted()
  const home = options.home ?? homedir()
  const { dataDir, searched } = await resolveDataDir(options.dataDir, home, options.defaults)
  if (dataDir === null) return { dataDir: null, searched, pages: [], jobCount: 0 }

  let jobIds: string[]
  try {
    jobIds = await readdir(join(dataDir, 'jobs'))
  } catch (error) {
    throw toIoError(error, '列出 RetainPDF 作业', join(dataDir, 'jobs'))
  }
  const usable = jobIds.filter((name) => !name.startsWith('.')).slice(0, MAX_PAGES)
  const pages: RetainPdfPage[] = []
  for (const jobId of usable) {
    signal?.throwIfAborted()
    const page = await readJob(jobId, dataDir, signal)
    if (page !== null) pages.push(page)
  }
  pages.sort((a, b) => (a.modifiedAt < b.modifiedAt ? 1 : a.modifiedAt > b.modifiedAt ? -1 : 0))
  return { dataDir, searched, pages, jobCount: usable.length }
}

/**
 * 解析一个要读的译文/原文文件，并把它钉在 RetainPDF 数据目录之内。
 *
 * 面板会把绝对路径传回来，这里必须自己验一遍：路径来自客户端，不能直接信。
 * 允许的只有 `<dataDir>/jobs/<job_id>/rendered/*.pdf` 与
 * `<dataDir>/jobs/<job_id>/source/*.pdf` 两种（source 允许跨作业，因为复用 OCR 时
 * pipeline_summary 指向另一个作业的 source/）。
 */
export async function resolveRetainPdfFile(
  options: { dataDir?: string | undefined; home?: string | undefined; defaults?: readonly string[] },
  rawPath: string,
  signal?: AbortSignal,
): Promise<{ path: string; kind: 'translated' | 'source' }> {
  signal?.throwIfAborted()
  if (typeof rawPath !== 'string' || rawPath.trim().length === 0 || rawPath.includes('\0')) {
    throw new RemoteError('mathmodel/invalid-args', '文件路径不能为空且不能包含 NUL', { violations: ['文件路径不能为空'] })
  }
  const home = options.home ?? homedir()
  const { dataDir } = await resolveDataDir(options.dataDir, home, options.defaults)
  if (dataDir === null) {
    throw new RemoteError('mathmodel/failed', '没有找到 RetainPDF 数据目录', { code: 'RETAINPDF_NOT_FOUND' })
  }
  const target = resolve(stripLongPathPrefix(rawPath.trim()))
  const root = resolve(dataDir)
  const relative = target.slice(root.length)
  if (!target.startsWith(root) || relative.length === 0) {
    throw new RemoteError('mathmodel/invalid-args', '只能读取 RetainPDF 数据目录里的文件', { violations: ['路径越界'] })
  }
  const parts = relative.split(/[\\/]/).filter((part) => part.length > 0)
  // jobs/<job_id>/(rendered|source)/<file>.pdf
  const valid = parts.length === 4
    && parts[0] === 'jobs'
    && (parts[2] === 'rendered' || parts[2] === 'source')
    && parts[3].toLowerCase().endsWith('.pdf')
    && !parts.some((part) => part === '..' || part === '.')
  if (!valid) {
    throw new RemoteError('mathmodel/invalid-args', '只支持 RetainPDF 的译文与原文 PDF', { violations: ['路径不在允许的位置'] })
  }
  let info
  try {
    info = await stat(target)
  } catch (error) {
    throw toIoError(error, '读取 RetainPDF 文件', target)
  }
  if (!info.isFile()) {
    throw new RemoteError('mathmodel/invalid-args', '目标不是一个文件', { violations: ['不是文件'] })
  }
  return { path: target, kind: parts[2] === 'rendered' ? 'translated' : 'source' }
}

/** 读整个 PDF 的字节；面板自己渲染，不经过浏览器的 HTTP 路径。 */
export async function readRetainPdfFile(
  options: { dataDir?: string | undefined; home?: string | undefined; defaults?: readonly string[] },
  rawPath: string,
  signal?: AbortSignal,
): Promise<{ path: string; name: string; bytes: Uint8Array }> {
  const resolved = await resolveRetainPdfFile(options, rawPath, signal)
  try {
    const data = await readFile(resolved.path)
    // name 用 <job_id>/<文件名>：作业目录名是时间戳，带上它才看得出是哪一次翻译。
    const jobId = basename(dirname(dirname(resolved.path)))
    return { path: resolved.path, name: `${jobId}/${basename(resolved.path)}`, bytes: new Uint8Array(data) }
  } catch (error) {
    throw toIoError(error, '读取 RetainPDF 文件', resolved.path)
  }
}
// ── 段落级双语对照 ──────────────────────────────────────────────────────────

/** 一个段的角色，决定面板里用什么字号与样式。 */
export type RetainPdfBlockRole = 'title' | 'heading' | 'paragraph' | 'caption' | 'formula' | 'footnote' | 'other'

export type RetainPdfBlock = {
  role: RetainPdfBlockRole
  /** 英文原文；公式块里是 LaTeX。 */
  source: string
  /** 中文译文；`kept` 为 true 表示这一块本来就不翻译（公式、编号），看 source。 */
  translated: string
  /** RetainPDF 判定这一块保留原文（公式等），面板据此只显示一份。 */
  kept: boolean
}

export type RetainPdfPageBlocks = {
  /** 1 起的页码，与 PDF 的页序一致，用来跳转。 */
  page: number
  blocks: RetainPdfBlock[]
}

export type RetainPdfParagraphs = {
  jobId: string
  title: string
  pages: RetainPdfPageBlocks[]
  /** 总段落数，面板显示「共 N 段」。 */
  blockCount: number
  /** 有排版内容但被截断时置位（超大书），面板提示只读了前若干页。 */
  truncated: boolean
}

/** 面板里一次最多渲染这么多段：再多浏览器排版会卡，且用户也不会一次读完一本书。 */
const MAX_BLOCKS = 4000
/** 单块文本上限，防止某一页的 OCR 结果异常巨大把面板拖住。 */
const MAX_BLOCK_CHARS = 6000

function roleOfBlock(block: Record<string, unknown>): RetainPdfBlockRole {
  const type = typeof block.block_type === 'string' ? block.block_type : ''
  const layout = typeof block.layout_role === 'string' ? block.layout_role : ''
  const klass = typeof block.block_class === 'string' ? block.block_class : ''
  if (type === 'formula') return 'formula'
  if (layout === 'title' || klass === 'title') return 'title'
  if (layout === 'heading' || klass === 'heading') return 'heading'
  if (layout === 'caption' || klass === 'caption') return 'caption'
  if (layout === 'footnote' || klass === 'footnote') return 'footnote'
  if (layout === 'paragraph' || klass === 'body' || klass === 'paragraph') return 'paragraph'
  return 'other'
}

function trimBlock(value: unknown): string {
  if (typeof value !== 'string') return ''
  const text = value.trim()
  return text.length > MAX_BLOCK_CHARS ? `${text.slice(0, MAX_BLOCK_CHARS)}…` : text
}

/**
 * 读出整本书的段落级双语对照。
 *
 * 用 `translated/page-*.json` 而不是 `md/full.md`：前者每一块都同时带原文与译文，
 * 后者只有原文的 Markdown（图片引用也指向 md/images，右栏里还得转成 data URL）。
 *
 * 调用方把译文 PDF 的绝对路径传进来，这里先走和读 PDF 完全相同的白名单校验，
 * 再从「同一作业」的 translated/ 目录取 JSON——路径依然钉在数据目录里。
 */
export async function readRetainPdfParagraphs(
  options: { dataDir?: string | undefined; home?: string | undefined; defaults?: readonly string[] },
  rawPath: string,
  signal?: AbortSignal,
): Promise<RetainPdfParagraphs> {
  const resolved = await resolveRetainPdfFile(options, rawPath, signal)
  const jobRoot = dirname(dirname(resolved.path))
  const jobId = basename(jobRoot)
  const files = await translatedPageFiles(jobRoot, signal)
  if (files.length === 0) {
    throw new RemoteError('mathmodel/failed', '这本书没有逐页译文，只能看 PDF', { code: 'RETAINPDF_NO_BLOCKS' })
  }
  const pages: RetainPdfPageBlocks[] = []
  let blockCount = 0
  let truncated = false
  for (const file of files) {
    signal?.throwIfAborted()
    if (blockCount >= MAX_BLOCKS) {
      truncated = true
      break
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(await readFile(file.path, 'utf8'))
    } catch {
      // 单页 JSON 坏掉不该让整本书打不开：跳过这一页继续。
      continue
    }
    if (!Array.isArray(parsed)) continue
    const ordered = (parsed as Record<string, unknown>[])
      .filter((block) => typeof block === 'object' && block !== null)
      .sort((a, b) => Number(a.reading_order ?? 0) - Number(b.reading_order ?? 0))
    const blocks: RetainPdfBlock[] = []
    for (const block of ordered) {
      const source = trimBlock(block.source_text)
      const translated = trimBlock(block.translated_text)
      if (source.length === 0 && translated.length === 0) continue
      const status = typeof block.final_status === 'string' ? block.final_status : ''
      blocks.push({ role: roleOfBlock(block), source, translated, kept: translated.length === 0 || status === 'kept_origin' })
      blockCount += 1
      if (blockCount >= MAX_BLOCKS) {
        truncated = true
        break
      }
    }
    if (blocks.length > 0) pages.push({ page: file.index, blocks })
  }
  if (pages.length === 0) {
    throw new RemoteError('mathmodel/failed', '这本书的逐页译文是空的，只能看 PDF', { code: 'RETAINPDF_NO_BLOCKS' })
  }
  return {
    jobId,
    title: basename(resolved.path).replace(TRANSLATED_SUFFIX, ''),
    pages,
    blockCount,
    truncated,
  }
}
