import { randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, rename, stat, writeFile } from 'node:fs/promises'
import { join, relative, resolve, sep } from 'node:path'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { toIoError } from '../errors.js'
import { listFiles } from '../fs.js'
import { readProject } from '../project.js'
import { createZip, type ZipEntry } from '../zip.js'

/**
 * 交稿打包与项目备份（对标 ModexAgent 的「打包参赛材料 (.zip) / 备份整个项目 (.zip)」）。
 *
 * - submission：只装交稿要用的——论文源与 PDF、图、代码、结果、报告，外加赛题与数据收件箱。
 * - backup：整个项目，但剪掉 .git / node_modules / 回收站 / 临时目录 / 历史备份 / exports 自身。
 *
 * 产物落在项目内 exports/，文件树里可见可下载；不往工作区外写一个字节。
 */

export type PackageMode = 'submission' | 'backup'

export type PackageResult = {
  mode: PackageMode
  /** 相对项目根，如 exports/xxx-submission-20261129-153000.zip */
  path: string
  bytes: number
  fileCount: number
  /** 被整体剪掉的目录（backup 模式给面板说明用）。 */
  skipped: string[]
}

export type ExportEntry = { path: string; bytes: number; modifiedAt: string }

const MAX_FILES = 20_000
const MAX_TOTAL_BYTES = 256 * 1024 * 1024
const EXPORTS_DIR = 'exports'

/** backup 模式剪掉的前缀：体积大头与可再生内容，不进备份包。 */
const BACKUP_EXCLUDES = ['.git/', 'node_modules/', '.mma/trash/', '.mma/tmp/', '.mma/backups/', 'exports/', '.test-build/']

function invalid(message: string): RemoteError {
  return new RemoteError('mathmodel/invalid-args', message, { violations: [message] })
}

function relOf(root: string, abs: string): string {
  return relative(root, abs).split(sep).join('/')
}

/** submission 的收件目录：ProjectDirs 五件套 + 收件箱的 problems/ 与 data/。 */
function submissionDirs(dirs: Record<string, string>): string[] {
  return [dirs.paper, dirs.figures, dirs.code, dirs.results, dirs.reports, 'problems', 'data']
}

async function collectSubmission(root: string, dirs: Record<string, string>, signal?: AbortSignal): Promise<string[]> {
  const out: string[] = []
  for (const dir of submissionDirs(dirs)) {
    signal?.throwIfAborted()
    for (const abs of await listFiles(join(root, dir), '列出打包目录', signal)) {
      out.push(abs)
    }
  }
  return out
}

/** backup 逐层走，遇到排除前缀整棵剪掉，避免递归进 node_modules / .git。 */
async function collectBackup(root: string, signal?: AbortSignal): Promise<string[]> {
  const out: string[] = []
  const walk = async (dir: string): Promise<void> => {
    signal?.throwIfAborted()
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
      throw toIoError(error, '列出备份目录', dir)
    }
    for (const entry of entries) {
      const abs = join(dir, entry.name)
      const rel = relOf(root, abs)
      if (entry.isDirectory()) {
        if (BACKUP_EXCLUDES.some((prefix) => `${rel}/`.startsWith(prefix))) continue
        await walk(abs)
      } else if (entry.isFile()) {
        if (entry.name.endsWith('.tmp')) continue
        out.push(abs)
      }
    }
  }
  await walk(root)
  return out
}

function slugOf(title: string): string {
  const slug = title.trim().replace(/[^\w\u4e00-\u9fff-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)
  return slug.length > 0 ? slug : 'project'
}

function stamp(now: Date): string {
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
}

export async function packageProject(projectDir: string, mode: PackageMode, signal?: AbortSignal): Promise<PackageResult> {
  signal?.throwIfAborted()
  const project = await readProject(projectDir, signal)
  const root = resolve(projectDir)
  const absFiles = mode === 'submission' ? await collectSubmission(root, project.dirs, signal) : await collectBackup(root, signal)
  const unique = [...new Set(absFiles)].sort()
  if (unique.length === 0) throw invalid('没有可打包的文件：项目里还没有产物')
  if (unique.length > MAX_FILES) throw invalid(`文件数 ${unique.length} 超过打包上限 ${MAX_FILES}`)

  const entries: ZipEntry[] = []
  let total = 0
  for (const abs of unique) {
    signal?.throwIfAborted()
    let data: Uint8Array
    try {
      data = await readFile(abs)
    } catch (error) {
      throw toIoError(error, '读取打包文件', abs)
    }
    total += data.byteLength
    if (total > MAX_TOTAL_BYTES) throw invalid(`打包总体积超过 ${Math.round(MAX_TOTAL_BYTES / 1048576)} MB，请改用备份模式或清理数据文件`)
    entries.push({ name: relOf(root, abs), data })
  }

  const zip = createZip(entries)
  const name = `${slugOf(project.title)}-${mode}-${stamp(new Date())}.zip`
  const rel = `${EXPORTS_DIR}/${name}`
  const target = join(root, rel)
  await mkdir(join(root, EXPORTS_DIR), { recursive: true })
  const temp = join(root, EXPORTS_DIR, `.${name}.${process.pid}.${randomUUID()}.tmp`)
  try {
    await writeFile(temp, zip, { flag: 'wx' })
    await rename(temp, target)
  } catch (error) {
    await rename(temp, `${temp}.failed`).catch(() => undefined)
    throw toIoError(error, '写入压缩包', target)
  }
  return {
    mode,
    path: rel,
    bytes: zip.byteLength,
    fileCount: entries.length,
    skipped: mode === 'backup' ? BACKUP_EXCLUDES.map((prefix) => prefix.replace(/\/$/, '')) : [],
  }
}

/** 列出 exports/ 里已有的压缩包，新到旧，供面板展示打包历史。 */
export async function listExports(projectDir: string, signal?: AbortSignal): Promise<ExportEntry[]> {
  signal?.throwIfAborted()
  const root = resolve(projectDir)
  const dir = join(root, EXPORTS_DIR)
  let names: string[]
  try {
    names = await readdir(dir)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw toIoError(error, '列出压缩包', dir)
  }
  const out: ExportEntry[] = []
  for (const name of names) {
    if (!name.toLowerCase().endsWith('.zip')) continue
    const info = await stat(join(dir, name)).catch(() => null)
    if (info === null || !info.isFile()) continue
    out.push({ path: `${EXPORTS_DIR}/${name}`, bytes: info.size, modifiedAt: new Date(info.mtimeMs).toISOString() })
  }
  out.sort((a, b) => (a.modifiedAt < b.modifiedAt ? 1 : a.modifiedAt > b.modifiedAt ? -1 : 0))
  return out.slice(0, 50)
}