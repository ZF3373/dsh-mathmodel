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
  /**
   * 左右对照 PDF 的绝对路径：`artifacts/<job_id>-side-by-side.pdf`。
   *
   * 这是 RetainPDF 自己排的双栏版——原文一栏、译文一栏、逐页等高对齐，公式和图表都是
   * 排好版的（不是 LaTeX 源码）。盘上没有就是 null，此时面板只给单栏译文。
   * 注意别拿它的下载接口当读取路径：`/files/output/side-by-side.pdf` 给的是加了水印的
   * `side-by-side.watermarked-v1.pdf`，盘上这份才是原样。
   */
  sideBySidePath: string | null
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

/**
 * 左右对照 PDF 在盘上的位置：`artifacts/<job_id>-side-by-side.pdf`。
 *
 * 文件名带 job_id 是 RetainPDF 的缓存命名（见它的 derived_artifacts.rs），不是我们能改的；
 * 这里按「artifacts 下唯一一个 *-side-by-side.pdf」找，不硬编码 job_id 拼串，
 * 免得合并任务的虚拟 id 或以后改名时静默失效。
 */
async function sideBySideFromDisk(jobRoot: string, signal?: AbortSignal): Promise<string | null> {
  try {
    signal?.throwIfAborted()
    const dir = join(jobRoot, 'artifacts')
    const entries = await readdir(dir)
    const name = entries.find((item) => item.toLowerCase().endsWith('-side-by-side.pdf'))
    if (name === undefined) return null
    const path = join(dir, name)
    // 0 字节是构建失败的半成品（RetainPDF 用临时文件换名，正常产物不会是空的）。
    return (await stat(path)).size > 0 ? path : null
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
    sideBySidePath: await sideBySideFromDisk(jobRoot, signal),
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
 * 允许的只有三种，都在 `<dataDir>/jobs/<job_id>/` 之内：
 *   rendered/*.pdf                    译文
 *   source/*.pdf                      原文（允许跨作业，因为复用 OCR 时
 *                                     pipeline_summary 指向另一个作业的 source/）
 *   artifacts/*-side-by-side.pdf      RetainPDF 排好的左右对照
 */
export async function resolveRetainPdfFile(
  options: { dataDir?: string | undefined; home?: string | undefined; defaults?: readonly string[] },
  rawPath: string,
  signal?: AbortSignal,
): Promise<{ path: string; kind: 'translated' | 'source' | 'side-by-side' }> {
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
  // jobs/<job_id>/(rendered|source)/<file>.pdf 或 jobs/<job_id>/artifacts/<file>-side-by-side.pdf
  const lower = parts[3]?.toLowerCase() ?? ''
  const inSideBySideDir = parts[2] === 'artifacts' && lower.endsWith('-side-by-side.pdf')
  const valid = parts.length === 4
    && parts[0] === 'jobs'
    && (parts[2] === 'rendered' || parts[2] === 'source' || inSideBySideDir)
    && lower.endsWith('.pdf')
    && !parts.some((part) => part === '..' || part === '.')
  if (!valid) {
    throw new RemoteError('mathmodel/invalid-args', '只支持 RetainPDF 的译文、原文与对照 PDF', { violations: ['路径不在允许的位置'] })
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
  const kind = parts[2] === 'artifacts' ? 'side-by-side' : parts[2] === 'rendered' ? 'translated' : 'source'
  return { path: target, kind }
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

/**
 * 让 RetainPDF 现场排一份左右对照 PDF，然后**从盘上读回来**。
 *
 * 为什么不直接把它 API 返回的字节交给面板：`/files/output/side-by-side.pdf` 这条路由
 * 发的是 `side-by-side.watermarked-v1.pdf`——右下角带 RetainPDF 水印的版本。而它构建完
 * 会先把无水的原件落在 `artifacts/<job>-side-by-side.pdf` 做缓存，那就顺手读原件：
 * 同样一次构建，拿到的是干净的那份。
 *
 * 构建是懒的、按需的：RetainPDF 那边只在你请求时才编译这个 PDF（实测一本 17 页的论文
 * 约 2 秒）。所以第一次点「对照」会等一下，之后就走缓存。
 *
 * RetainPDF 没在跑就做不到这一步——它得有个进程来编译 Typst。这时返回 null，
 * 面板保持「只有单栏译文」的旧行为，不是错误。
 */
export async function ensureRetainPdfSideBySide(
  options: { dataDir?: string | undefined; home?: string | undefined; defaults?: readonly string[] },
  jobId: string,
  signal?: AbortSignal,
): Promise<{ path: string; bytes: Uint8Array } | null> {
  signal?.throwIfAborted()
  if (!/^[0-9A-Za-z_-]{1,64}$/.test(jobId)) {
    throw new RemoteError('mathmodel/invalid-args', 'jobId 不合法', { violations: ['jobId 只能是字母数字与 -_'] })
  }
  const home = options.home ?? homedir()
  const { dataDir } = await resolveDataDir(options.dataDir, home, options.defaults)
  if (dataDir === null) return null
  const jobRoot = join(dataDir, 'jobs', jobId)
  if (!(await isDirectory(jobRoot))) return null

  // 盘上已有就不打扰后端：多数时候用户点开的是早就缓存好的对照。
  const cached = await sideBySideFromDisk(jobRoot, signal)
  if (cached !== null) {
    const resolved = await resolveRetainPdfFile(options, cached, signal)
    const data = await readFile(resolved.path)
    return { path: resolved.path, bytes: new Uint8Array(data) }
  }

  const endpoint = await runStateEndpoint(home)
  if (endpoint === null) return null
  // 触发生成。请求体它不看，鉴权走 x-api-key；超时按它自己的 BUILD_TIMEOUT(120s) 再放一点。
  let built = false
  try {
    const response = await fetch(
      `${endpoint.apiBase}/api/v1/jobs/${encodeURIComponent(jobId)}/files/output/side-by-side.pdf`,
      { headers: { 'x-api-key': endpoint.apiKey }, signal: signal === undefined ? AbortSignal.timeout(150_000) : AbortSignal.any([signal, AbortSignal.timeout(150_000)]) },
    )
    // 只要它把文件排出来了就算成功：响应本身是水印版，我们不用。
    built = response.ok
    await response.arrayBuffer().catch(() => undefined)
  } catch {
    // 后端没跑、超时、连接被拒——都只是「生成不了」，调用方退回单栏。
    return null
  }
  if (!built) return null
  const fresh = await sideBySideFromDisk(jobRoot, signal)
  if (fresh === null) return null
  const resolved = await resolveRetainPdfFile(options, fresh, signal)
  const data = await readFile(resolved.path)
  return { path: resolved.path, bytes: new Uint8Array(data) }
}

/**
 * 从 `~/.retainpdf/run/backend.json` 取本地 API 的地址与 key。
 * 桌面版每次启动都会重写这个文件；不存在或没在跑就返回 null。
 */
async function runStateEndpoint(home: string): Promise<{ apiBase: string; apiKey: string } | null> {
  try {
    const raw = await readFile(join(home, '.retainpdf', 'run', 'backend.json'), 'utf8')
    const parsed = JSON.parse(raw) as { api_base?: unknown; api_key?: unknown }
    if (typeof parsed?.api_base !== 'string' || parsed.api_base.length === 0) return null
    if (typeof parsed?.api_key !== 'string' || parsed.api_key.length === 0) return null
    return { apiBase: parsed.api_base.replace(/\/+$/, ''), apiKey: parsed.api_key }
  } catch {
    return null
  }
}
