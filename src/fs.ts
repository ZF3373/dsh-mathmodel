import { dirname, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { toIoError } from './errors.js'

/** 读文本文件；不存在返回 null，其余失败转为本包的 IO 错误。 */
export async function readTextFile(path: string, what: string, signal?: AbortSignal): Promise<string | null> {
  try {
    return await readFile(path, { encoding: 'utf8', signal })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw toIoError(error, what, path)
  }
}

/** 写文件；已存在则不动并返回 false。 */
export async function writeIfAbsent(path: string, content: string): Promise<boolean> {
  try {
    await writeFile(path, content, { encoding: 'utf8', flag: 'wx' })
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false
    throw error
  }
}

export async function ensureDir(path: string): Promise<void> {
  await mkdir(path, { recursive: true })
}

/** 原子写文本：先写同目录临时文件再 rename，避免半截文件。自动补父目录。 */
export async function writeTextAtomic(path: string, content: string, signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted()
  await ensureDir(dirname(path))
  const temp = `${path}.${process.pid}.${randomUUID()}.tmp`
  try {
    await writeFile(temp, content, { encoding: 'utf8', flag: 'wx', ...(signal === undefined ? {} : { signal }) })
    await rename(temp, path)
  } catch (error) {
    await rm(temp, { force: true }).catch(() => undefined)
    throw error
  }
}

/** 文件存在且非空。 */
export async function isNonEmptyFile(path: string, what: string, signal?: AbortSignal): Promise<boolean> {
  try {
    const text = await readFile(path, { encoding: 'utf8', signal })
    return text.trim().length > 0
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT') return false
    if (code === 'EISDIR') return false
    throw toIoError(error, what, path)
  }
}

/** 文件最新修改时间（毫秒）；不存在返回 null。stat 不接受 signal，只在入口处响应取消。 */
export async function modifiedTime(path: string, what: string, signal?: AbortSignal): Promise<number | null> {
  signal?.throwIfAborted()
  try {
    const info = await stat(path)
    return info.mtimeMs
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw toIoError(error, what, path)
  }
}

/**
 * 递归列出 dir 下的文件（绝对路径）；目录不存在返回空数组。
 * readdir 的递归重载不接受 signal，所以只在入口处响应取消。
 */
export async function listFiles(dir: string, what: string, signal?: AbortSignal): Promise<string[]> {
  signal?.throwIfAborted()
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true, recursive: true })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw toIoError(error, what, dir)
  }
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => resolve(entry.parentPath, entry.name))
}
