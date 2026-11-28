import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { dataDir } from './config.js'
import { FolderError, listFolder } from './folder.js'

/**
 * 译文库的「文件夹」来源。
 *
 * 译文库不只放 RetainPDF 的产物、也不只放本插件自己翻的结果：用别的工具
 * （PDFMathTranslate、沉浸式翻译之类）翻好的 PDF 往往就落在某个目录里。
 * 这里记住用户添加的目录，扫出里面的 PDF 供译文库直接读。
 *
 * 只存目录路径，不复制文件、不建索引、不缓存字节：目录里换了内容，
 * 下次刷新就是最新的。代价是每次刷新要重新扫一遍，那条路本来就有快路径
 * （listFolder 只 stat 一层）。
 */

export type LibraryFolder = {
  path: string
  addedAt: string
}

/** 一条可读的 PDF：root 是它所属的已添加目录，path 是绝对路径。 */
export type LibraryFile = {
  root: string
  path: string
  name: string
  bytes: number
  modifiedAt: string
}

/** 某个目录扫不动了：保留其余来源，把这一条报给面板。 */
export type LibraryProblem = {
  folder: string
  message: string
}

export type LibraryListing = {
  folders: LibraryFolder[]
  files: LibraryFile[]
  problems: LibraryProblem[]
}

export function libraryPath(home: string = homedir(), env: NodeJS.ProcessEnv = process.env): string {
  return join(dataDir(home, env), 'library.json')
}

function normalize(folder: string): string {
  return resolve(folder.trim())
}

/** Windows 上路径大小写不敏感，去重要按同名处理，否则同一个目录能被加两遍。 */
function samePath(left: string, right: string): boolean {
  return process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right
}

export async function readFolders(home: string = homedir(), env: NodeJS.ProcessEnv = process.env): Promise<LibraryFolder[]> {
  let raw: string
  try {
    raw = await readFile(libraryPath(home, env), 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    // 配置文件坏了不该让译文库整个打不开：退化成「还没添加过目录」。
    return []
  }
  const folders = (data as { folders?: unknown }).folders
  if (!Array.isArray(folders)) return []
  const out: LibraryFolder[] = []
  for (const row of folders) {
    if (typeof row !== 'object' || row === null) continue
    const path = (row as { path?: unknown }).path
    const addedAt = (row as { addedAt?: unknown }).addedAt
    if (typeof path !== 'string' || path.trim().length === 0) continue
    out.push({ path, addedAt: typeof addedAt === 'string' ? addedAt : new Date(0).toISOString() })
  }
  return out
}

async function writeFolders(folders: LibraryFolder[], home: string, env: NodeJS.ProcessEnv): Promise<LibraryFolder[]> {
  const target = libraryPath(home, env)
  await mkdir(dirname(target), { recursive: true })
  const temp = `${target}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`
  try {
    await writeFile(temp, `${JSON.stringify({ folders }, null, 2)}\n`, 'utf8')
    await rename(temp, target)
  } catch (error) {
    await unlink(temp).catch(() => undefined)
    throw error
  }
  return folders
}

/** 加目录：先确认它真的存在且是目录，再按路径去重（重复添加是幂等的，不报错）。 */
export async function addFolder(
  folder: string,
  home: string = homedir(),
  env: NodeJS.ProcessEnv = process.env,
): Promise<LibraryFolder[]> {
  if (typeof folder !== 'string' || folder.trim().length === 0) {
    throw new FolderError('not-found', '文件夹路径不能为空')
  }
  const path = normalize(folder)
  let info: Awaited<ReturnType<typeof stat>>
  try {
    info = await stat(path)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT') throw new FolderError('not-found', `文件夹不存在：${path}`)
    if (code === 'EACCES' || code === 'EPERM') throw new FolderError('no-permission', `没有权限读取：${path}`)
    throw new FolderError('unreadable', `读取文件夹失败：${path}`)
  }
  if (!info.isDirectory()) throw new FolderError('not-a-directory', `这不是一个文件夹：${path}`)

  const folders = await readFolders(home, env)
  if (folders.some((row) => samePath(row.path, path))) return folders
  folders.push({ path, addedAt: new Date().toISOString() })
  return await writeFolders(folders, home, env)
}

export async function removeFolder(
  folder: string,
  home: string = homedir(),
  env: NodeJS.ProcessEnv = process.env,
): Promise<LibraryFolder[]> {
  const path = normalize(folder)
  const folders = await readFolders(home, env)
  const next = folders.filter((row) => !samePath(row.path, path))
  if (next.length === folders.length) return folders
  return await writeFolders(next, home, env)
}

/**
 * 读整个文件夹来源：已添加的目录 + 扫出来的 PDF。
 * 单个目录扫失败（被删掉、权限变了）只记进 problems，不影响其它目录。
 */
export async function readLibrary(
  home: string = homedir(),
  env: NodeJS.ProcessEnv = process.env,
): Promise<LibraryListing> {
  const folders = await readFolders(home, env)
  const files: LibraryFile[] = []
  const problems: LibraryProblem[] = []
  for (const folder of folders) {
    try {
      const listing = await listFolder(folder.path)
      for (const file of listing.files) {
        files.push({ root: folder.path, path: file.path, name: file.name, bytes: file.bytes, modifiedAt: file.modifiedAt })
      }
    } catch (error) {
      problems.push({
        folder: folder.path,
        message: error instanceof FolderError ? error.message : error instanceof Error ? error.message : String(error),
      })
    }
  }
  files.sort((left, right) => right.modifiedAt.localeCompare(left.modifiedAt))
  return { folders, files, problems }
}
