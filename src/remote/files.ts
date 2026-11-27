import { randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, realpath, rename, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { toIoError } from '../errors.js'

const MAX_TEXT_BYTES = 2 * 1024 * 1024

type WorkspaceFile = { root: string; target: string; relative: string }

function invalid(message: string): RemoteError {
  return new RemoteError('mathmodel/invalid-args', message, { violations: [message] })
}

function assertInside(root: string, target: string): void {
  const rel = relative(root, target)
  if (rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw invalid('文件路径必须位于当前工作区内')
  }
}

async function assertSymlinkSafe(root: string, target: string, signal?: AbortSignal): Promise<void> {
  const rel = relative(root, target)
  let current = root
  for (const segment of rel.split(sep)) {
    signal?.throwIfAborted()
    current = join(current, segment)
    try {
      const info = await lstat(current)
      if (info.isSymbolicLink()) {
        const actual = await realpath(current)
        assertInside(root, actual)
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
      throw error
    }
  }
}

export async function resolveWorkspaceFile(projectDir: string, path: string, signal?: AbortSignal): Promise<WorkspaceFile> {
  signal?.throwIfAborted()
  if (typeof projectDir !== 'string' || projectDir.trim().length === 0) throw invalid('projectDir 不能为空')
  if (typeof path !== 'string' || path.trim().length === 0 || path.includes('\0')) throw invalid('文件路径不能为空且不能包含 NUL')
  const root = await realpath(resolve(projectDir))
  const target = resolve(root, path)
  assertInside(root, target)
  await assertSymlinkSafe(root, target, signal)
  return { root, target, relative: relative(root, target).split(sep).join('/') }
}

function checkTextSize(content: string): void {
  if (Buffer.byteLength(content, 'utf8') > MAX_TEXT_BYTES) throw invalid(`文本文件不能超过 ${MAX_TEXT_BYTES} 字节`)
}

export async function readWorkspaceText(projectDir: string, path: string, signal?: AbortSignal): Promise<{ path: string; content: string }> {
  const file = await resolveWorkspaceFile(projectDir, path, signal)
  let content: string
  try {
    content = await readFile(file.target, 'utf8')
  } catch (error) {
    throw toIoError(error, '读取文件', file.target)
  }
  checkTextSize(content)
  return { path: file.relative, content }
}

export async function writeWorkspaceText(projectDir: string, path: string, content: string, signal?: AbortSignal): Promise<{ path: string; bytes: number }> {
  const file = await resolveWorkspaceFile(projectDir, path, signal)
  checkTextSize(content)
  await mkdir(dirname(file.target), { recursive: true })
  await assertSymlinkSafe(file.root, file.target, signal)
  const temp = join(dirname(file.target), `.${basename(file.target)}.${process.pid}.${randomUUID()}.tmp`)
  try {
    await writeFile(temp, content, { encoding: 'utf8', flag: 'wx' })
    await rename(temp, file.target)
  } catch (error) {
    await unlink(temp).catch(() => undefined)
    throw toIoError(error, '写入文件', file.target)
  }
  return { path: file.relative, bytes: Buffer.byteLength(content, 'utf8') }
}

export async function createWorkspaceFile(projectDir: string, path: string, content: string, signal?: AbortSignal): Promise<{ path: string; created: boolean }> {
  const file = await resolveWorkspaceFile(projectDir, path, signal)
  checkTextSize(content)
  await mkdir(dirname(file.target), { recursive: true })
  await assertSymlinkSafe(file.root, file.target, signal)
  try {
    await writeFile(file.target, content, { encoding: 'utf8', flag: 'wx' })
    return { path: file.relative, created: true }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return { path: file.relative, created: false }
    throw toIoError(error, '创建文件', file.target)
  }
}

export async function deleteWorkspaceFile(projectDir: string, path: string, signal?: AbortSignal): Promise<{ path: string; trashPath: string }> {
  const file = await resolveWorkspaceFile(projectDir, path, signal)
  const trashRoot = join(file.root, '.mma', 'trash', `${Date.now()}-${randomUUID()}`)
  const trashTarget = join(trashRoot, file.relative)
  await mkdir(dirname(trashTarget), { recursive: true })
  try {
    await rename(file.target, trashTarget)
  } catch (error) {
    throw toIoError(error, '删除文件', file.target)
  }
  return { path: file.relative, trashPath: relative(file.root, trashTarget).split(sep).join('/') }
}

export async function renameWorkspaceFile(projectDir: string, from: string, to: string, signal?: AbortSignal): Promise<{ from: string; to: string }> {
  const source = await resolveWorkspaceFile(projectDir, from, signal)
  const target = await resolveWorkspaceFile(projectDir, to, signal)
  try {
    await lstat(target.target)
    throw invalid(`目标已存在：${target.relative}`)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  await mkdir(dirname(target.target), { recursive: true })
  await assertSymlinkSafe(source.root, target.target, signal)
  try {
    await rename(source.target, target.target)
  } catch (error) {
    throw toIoError(error, '重命名文件', source.target)
  }
  return { from: source.relative, to: target.relative }
}
