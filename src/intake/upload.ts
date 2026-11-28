import { readdir, stat } from 'node:fs/promises'
import { extname, join, posix } from 'node:path'
import { deleteWorkspaceFile, resolveWorkspaceFile, writeWorkspaceBinary } from '../remote/files.js'

/**
 * 赛题与数据的收件箱。
 *
 * 面板的「文件」页把用户拖进来/选中的赛题与数据附件存到项目里的两个固定目录：
 * `problems/`（赛题原文）与 `data/`（数据附件）。落盘之后**不在这里解析**——
 * 解析、建模、出图、成文仍然由 agent 调 mma_* 工具按流水线做。
 * 这一层只负责三件事：校验、唯一命名、可回收地删除。
 */

export const INTAKE_KINDS = ['problem', 'data'] as const
export type IntakeKind = (typeof INTAKE_KINDS)[number]

/** 两个收件箱目录名（相对项目根）。写成常量是因为面板与测试都要引用同一份。 */
export const INTAKE_DIRS: Record<IntakeKind, string> = { problem: 'problems', data: 'data' }

export const INTAKE_MAX_BYTES = 64 * 1024 * 1024
const MAX_NAME_CHARS = 120

/**
 * 允许的扩展名。故意做成白名单而不是黑名单：数模赛题来路杂，
 * 一个 `.exe` 混进 problems/ 没有任何好处，早拒早提示。
 */
const ALLOWED: Record<IntakeKind, readonly string[]> = {
  problem: ['.pdf', '.png', '.jpg', '.jpeg', '.webp', '.bmp', '.txt', '.md', '.tex', '.docx', '.doc', '.zip', '.rar', '.7z'],
  data: ['.csv', '.tsv', '.xlsx', '.xls', '.json', '.txt', '.mat', '.sav', '.dta', '.zip', '.rar', '.7z'],
}

export type IntakeErrorCode = 'bad-kind' | 'empty-name' | 'unsupported-format' | 'too-large' | 'empty-file' | 'outside-inbox'

export class IntakeError extends Error {
  constructor(readonly code: IntakeErrorCode, message: string) {
    super(message)
    this.name = 'IntakeError'
  }
}

export type IntakeEntry = {
  kind: IntakeKind
  /** 相对项目根的路径，例如 problems/2024A.pdf。 */
  path: string
  name: string
  bytes: number
  modifiedAt: string
}

/** Windows 保留设备名：写进去会变成设备而不是文件，直接拒。 */
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i

export function asKind(raw: unknown): IntakeKind {
  const found = typeof raw === 'string' ? INTAKE_KINDS.find((kind) => kind === raw) : undefined
  if (found === undefined) {
    throw new IntakeError('bad-kind', `kind 只能是 ${INTAKE_KINDS.join(' / ')}，实际是「${String(raw)}」`)
  }
  return found
}

/**
 * 只取文件名本身，不接受任何目录成分。
 * 浏览器给的 name 可能是 `赛题.pdf`，也可能是被某些系统拼上路径的串——一律削成基名。
 */
export function sanitizeName(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? ''
  // 控制字符和 NUL 在 Windows 文件系统里非法，直接去掉而不是留着等写盘失败。
  const cleaned = base.replace(/[\u0000-\u001f\u007f]/g, '').trim()
  if (cleaned.length === 0 || cleaned === '.' || cleaned === '..') {
    throw new IntakeError('empty-name', '文件名不能为空，也不能是 . 或 ..')
  }
  if (RESERVED.test(cleaned)) {
    throw new IntakeError('empty-name', `「${cleaned}」是 Windows 保留名，换个文件名再传`)
  }
  if (cleaned.length <= MAX_NAME_CHARS) return cleaned
  // 截断保留扩展名，否则存成 `很长的名字前半段` 会丢掉 .pdf 后缀、面板就不认它了。
  const ext = extname(cleaned)
  const stem = cleaned.slice(0, Math.max(1, MAX_NAME_CHARS - ext.length))
  return `${stem}${ext}`
}

function checkFormat(kind: IntakeKind, name: string): void {
  const ext = extname(name).toLowerCase()
  if (ext.length === 0) {
    throw new IntakeError('unsupported-format', `「${name}」没有扩展名，认不出格式；允许：${ALLOWED[kind].join('、')}`)
  }
  if (!ALLOWED[kind].includes(ext)) {
    const box = kind === 'problem' ? '赛题材料' : '数据附件'
    throw new IntakeError('unsupported-format', `${box}不支持 ${ext}；允许：${ALLOWED[kind].join('、')}`)
  }
}

/** 严格一点的 base64：Node 的 Buffer 会静默跳过非法字符，那样会把垃圾写进盘里。 */
function decodeBase64(raw: string): Buffer {
  const text = raw.replace(/\s+/g, '')
  if (text.length === 0) throw new IntakeError('empty-file', '文件内容是空的')
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(text)) {
    throw new IntakeError('empty-file', '上传数据不是合法的 base64')
  }
  // 先按长度估算再解码：64MB 的上限不该靠解码后才发现。
  if (Math.floor((text.length * 3) / 4) > INTAKE_MAX_BYTES) {
    throw new IntakeError('too-large', `单个文件不能超过 ${Math.round(INTAKE_MAX_BYTES / 1048576)}MB`)
  }
  const bytes = Buffer.from(text, 'base64')
  if (bytes.byteLength === 0) throw new IntakeError('empty-file', '文件内容是空的')
  return bytes
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

/** 同名不覆盖：`2024A.pdf` 已存在就存成 `2024A (2).pdf`。 */
async function uniquePath(projectDir: string, kind: IntakeKind, name: string): Promise<string> {
  const dir = posix.join(INTAKE_DIRS[kind], name)
  const target = await resolveWorkspaceFile(projectDir, dir)
  if (!(await exists(target.target))) return dir
  const ext = extname(name)
  const stem = name.slice(0, name.length - ext.length)
  for (let index = 2; index < 1000; index += 1) {
    const candidate = posix.join(INTAKE_DIRS[kind], `${stem} (${index})${ext}`)
    const resolved = await resolveWorkspaceFile(projectDir, candidate)
    if (!(await exists(resolved.target))) return candidate
  }
  throw new IntakeError('empty-name', `同名文件太多，先把 problems/ 里没用的清一清再传「${name}」`)
}

export type SaveIntakeInput = { kind: unknown; name: unknown; base64: unknown }

export async function saveIntake(
  projectDir: string,
  input: SaveIntakeInput,
  signal?: AbortSignal,
): Promise<IntakeEntry> {
  const kind = asKind(input.kind)
  if (typeof input.name !== 'string') throw new IntakeError('empty-name', 'name 必须是字符串')
  const name = sanitizeName(input.name)
  checkFormat(kind, name)
  if (typeof input.base64 !== 'string') throw new IntakeError('empty-file', 'base64 必须是字符串')
  const bytes = decodeBase64(input.base64)
  signal?.throwIfAborted()
  const path = await uniquePath(projectDir, kind, name)
  await writeWorkspaceBinary(projectDir, path, bytes, signal)
  const saved = await resolveWorkspaceFile(projectDir, path, signal)
  const info = await stat(saved.target)
  return { kind, path, name: posix.basename(path), bytes: info.size, modifiedAt: info.mtime.toISOString() }
}

/** 列两个收件箱。目录不存在就当空——新建的项目还没传过东西是常态，不是错误。 */
export async function listIntake(projectDir: string, signal?: AbortSignal): Promise<{ entries: IntakeEntry[] }> {
  const entries: IntakeEntry[] = []
  for (const kind of INTAKE_KINDS) {
    signal?.throwIfAborted()
    const dir = INTAKE_DIRS[kind]
    let names: string[]
    try {
      names = await readdir(join(projectDir, dir))
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'ENOENT' || code === 'ENOTDIR') continue
      throw error
    }
    for (const name of names) {
      signal?.throwIfAborted()
      const target = await resolveWorkspaceFile(projectDir, posix.join(dir, name), signal)
      const info = await stat(target.target)
      if (!info.isFile()) continue
      entries.push({ kind, path: target.relative, name, bytes: info.size, modifiedAt: info.mtime.toISOString() })
    }
  }
  entries.sort((left, right) => right.modifiedAt.localeCompare(left.modifiedAt))
  return { entries }
}

/**
 * 删收件箱里的文件。只能删 problems/ 与 data/ 下的东西：
 * 这个端点由面板调用，不能变成「删任意项目文件」的后门。
 */
export async function deleteIntake(
  projectDir: string,
  path: string,
  signal?: AbortSignal,
): Promise<{ path: string; trashPath: string }> {
  const file = await resolveWorkspaceFile(projectDir, path, signal)
  const inside = INTAKE_KINDS.some((kind) => file.relative.startsWith(`${INTAKE_DIRS[kind]}/`))
  if (!inside) {
    throw new IntakeError('outside-inbox', `只能删除 problems/ 与 data/ 下的文件，${file.relative} 不在收件箱里`)
  }
  return await deleteWorkspaceFile(projectDir, file.relative, signal)
}
