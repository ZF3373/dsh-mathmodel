import { readdir, stat, access, constants } from 'node:fs/promises'
import { basename, extname, join, resolve, win32 } from 'node:path'

/**
 * 「本机文章」的文件夹扫描。
 *
 * 只认 PDF：RetainPDF 的上传接口也只收 PDF，而这是唯一有把握把版面完整交给 OCR
 * 的格式。其它文件在列表里不显示（不是灰掉——列表本来就只该有能被处理的文章）。
 *
 * 扫描是浅层的：只看这一层。论文目录里常有 supplement/、figures/ 之类子目录，
 * 递归下去会把图表和附录混进文章列表；需要更深就再选一次子文件夹。
 */

/** 一篇可翻译的文章。 */
export type PaperFile = {
  /** 绝对路径，面板用它发起翻译。 */
  path: string
  /** 文件名（含后缀），列表显示用。 */
  name: string
  /** 字节数。 */
  bytes: number
  /** 修改时间（ISO）。列表按它倒序，最近改的排前面。 */
  modifiedAt: string
}

export type FolderListing = {
  /** 实际扫描的目录（已规范化）。 */
  path: string
  /** 目录里可翻译的 PDF。 */
  files: PaperFile[]
  /** 目录里的文件总数（含非 PDF），用来区分「空目录」与「没有 PDF」。 */
  totalFiles: number
  /** 有子目录时面板提示一句，免得用户以为扫描漏了。 */
  subdirectories: number
}

/** 面板要能区分这几种失败并给出不同提示，所以用带 code 的错误而不是字符串。 */
export type FolderErrorCode = 'not-found' | 'not-a-directory' | 'no-permission' | 'unreadable'

export class FolderError extends Error {
  constructor(readonly code: FolderErrorCode, message: string) {
    super(message)
    this.name = 'FolderError'
  }
}

function errorCode(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null && 'code' in error
    ? String((error as { code?: unknown }).code)
    : undefined
}

/** 把系统错误翻成用户能看懂的那句话。 */
function describe(error: unknown, path: string): FolderError {
  const code = errorCode(error)
  if (code === 'ENOENT') return new FolderError('not-found', `文件夹不存在：${path}`)
  if (code === 'EACCES' || code === 'EPERM') return new FolderError('no-permission', `没有权限读取：${path}`)
  if (code === 'ENOTDIR') return new FolderError('not-a-directory', `这不是一个文件夹：${path}`)
  return new FolderError('unreadable', `读取文件夹失败：${path}`)
}

/**
 * 列出一个文件夹里的 PDF。
 *
 * 递归由调用方决定（当前不递归）；这里只保证：
 *   - 路径规范化后再用，避免 `..` 混进返回给面板的路径里；
 *   - 单个文件 stat 失败（正在被删、无权限）时跳过它而不是整个列表失败；
 *   - 空目录返回空数组而不是报错——空不是错误。
 */
export async function listFolder(rawPath: string): Promise<FolderListing> {
  if (typeof rawPath !== 'string' || rawPath.trim().length === 0) {
    throw new FolderError('not-found', '文件夹路径不能为空')
  }
  const path = resolve(rawPath.trim())
  let info
  try {
    info = await stat(path)
  } catch (error) {
    throw describe(error, path)
  }
  if (!info.isDirectory()) throw new FolderError('not-a-directory', `这不是一个文件夹：${path}`)

  let entries
  try {
    // 先显式探一次可读性：Windows 上 readdir 对某些目录会成功但子项全丢，
    // access 能更早地把「没权限」暴露出来。
    await access(path, constants.R_OK)
    entries = await readdir(path, { withFileTypes: true })
  } catch (error) {
    throw describe(error, path)
  }

  const files: PaperFile[] = []
  let totalFiles = 0
  let subdirectories = 0
  for (const entry of entries) {
    if (entry.isDirectory()) {
      subdirectories += 1
      continue
    }
    if (!entry.isFile()) continue
    totalFiles += 1
    if (extname(entry.name).toLowerCase() !== '.pdf') continue
    const full = join(path, entry.name)
    try {
      const stat2 = await stat(full)
      // 0 字节多半是拷贝中断的残留，列出来点开只会失败。
      if (stat2.size === 0) continue
      files.push({ path: full, name: entry.name, bytes: stat2.size, modifiedAt: stat2.mtime.toISOString() })
    } catch {
      // 边扫描边被删/没权限的单个文件跳过，不影响整个列表。
      continue
    }
  }
  files.sort((a, b) => (a.modifiedAt < b.modifiedAt ? 1 : a.modifiedAt > b.modifiedAt ? -1 : 0))
  return { path, files, totalFiles, subdirectories }
}

/**
 * 校验一个待翻译文件的路径。
 *
 * 面板会把绝对路径传回来，所以这里自己再验一遍：必须是存在的、非空的 .pdf。
 * 和 RetainPDF 那条路径白名单不同，这里允许任意位置——用户自己选的文件夹本来就在
 * 工作区之外，限制成「必须是某个根目录之下」反而做不到需求。真正的边界是
 * 「只读、只认 PDF」。
 */
export async function resolvePaperFile(rawPath: string): Promise<PaperFile> {
  if (typeof rawPath !== 'string' || rawPath.trim().length === 0) {
    throw new FolderError('not-found', '文件路径不能为空')
  }
  const path = resolve(rawPath.trim())
  if (extname(path).toLowerCase() !== '.pdf') {
    throw new FolderError('unreadable', '只支持 PDF 文件')
  }
  let info
  try {
    info = await stat(path)
  } catch (error) {
    throw describe(error, path)
  }
  if (!info.isFile()) throw new FolderError('unreadable', `不是一个文件：${path}`)
  if (info.size === 0) throw new FolderError('unreadable', `文件是空的：${path}`)
  return { path, name: basename(path), bytes: info.size, modifiedAt: info.mtime.toISOString() }
}

/** 面板标题里显示文件夹名用（Windows 与 POSIX 都要正确）。 */
export function folderName(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, '')
  if (trimmed.length === 0) return path
  const cut = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
  return cut === -1 ? trimmed : trimmed.slice(cut + 1)
}

/** 把路径拆成可点击的层级（面包屑）。 */
export function crumbs(path: string): Array<{ name: string; path: string }> {
  const useWindows = /^[A-Za-z]:/.test(path) || path.includes('\\')
  const parse = useWindows ? win32.parse : undefined
  const normalized = useWindows ? path.replace(/\//g, '\\') : path
  if (parse === undefined) {
    const parts = normalized.split('/').filter((part) => part.length > 0)
    const out: Array<{ name: string; path: string }> = [{ name: '/', path: '/' }]
    let current = ''
    for (const part of parts) {
      current += `/${part}`
      out.push({ name: part, path: current })
    }
    return out
  }
  const root = parse(normalized).root
  const rest = normalized.slice(root.length).split(/[\\/]/).filter((part) => part.length > 0)
  const out: Array<{ name: string; path: string }> = [{ name: root, path: root }]
  let current = root
  for (const part of rest) {
    current = current.endsWith('\\') ? `${current}${part}` : `${current}\\${part}`
    out.push({ name: part, path: current })
  }
  return out
}
