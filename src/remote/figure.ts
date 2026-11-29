import { randomUUID } from 'node:crypto'
import { copyFile, mkdir, readdir, rm, stat } from 'node:fs/promises'
import { basename, dirname, extname, join, posix } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { readTextFile } from '../fs.js'
import { readProject } from '../project.js'
import { resolveWorkspaceFile, writeWorkspaceText } from './files.js'
import { generateText, stripCodeFence } from './generation.js'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    'mathmodel/shell-unavailable': Record<string, never>
  }
}

type ShellSpec = { command: string; workdir: string; timeoutMs: number; signal?: AbortSignal }
type ShellService = {
  resolve(request: ShellSpec): ShellSpec
  execute(spec: ShellSpec): Promise<{ result(): Promise<{ exitCode: number | null; stderr: { text: string } }> }>
}

/** 沙箱壳：只允许在工作区内写，越界的写入与目录变更直接抛错。实验闭环共用同一份。 */
export function runnerSource(root: string): string {
  return [
    'import os, runpy, sys',
    `ROOT = os.path.realpath(${JSON.stringify(root)})`,
    'def inside(path):',
    '    try: return os.path.commonpath([ROOT, os.path.realpath(os.fsdecode(path))]) == ROOT',
    '    except (ValueError, OSError): return False',
    'def audit(event, args):',
    "    if event == 'open':",
    '        path, mode, flags = args[0], args[1], args[2]',
    "        write = (isinstance(mode, str) and any(ch in mode for ch in 'wax+')) or (isinstance(flags, int) and bool(flags & (os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_TRUNC | os.O_APPEND)))",
    '        if write and not inside(path): raise PermissionError("write outside workspace")',
    "    elif event in {'subprocess.Popen', 'os.system', 'os.exec', 'os.posix_spawn', 'os.spawn', 'os.fork', 'os.forkpty', 'pty.spawn', 'ctypes.dlopen', 'ctypes.dlsym'}:",
    '        raise PermissionError("process creation is not allowed")',
    "    elif event in {'os.remove', 'os.rmdir', 'os.rename', 'os.replace', 'os.mkdir', 'os.link', 'os.symlink', 'os.chmod', 'os.truncate'}:",
    '        for value in args:',
    '            if isinstance(value, (str, bytes, os.PathLike)) and not inside(value): raise PermissionError("mutation outside workspace")',
    'sys.addaudithook(audit)',
    "# 去掉 runner.py 这一层，被跑脚本才能把 argv[0] 当成自己、argv[1:] 当成参数。",
    'sys.argv = sys.argv[1:]',
    'runpy.run_path(sys.argv[0], run_name="__main__")',
    '',
  ].join('\n')
}

export function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`
}

export async function replanFigure(ctx: Context, projectDir: string, figurePath: string, instruction: string, signal?: AbortSignal) {
  const project = await readProject(projectDir, signal)
  const figure = await resolveWorkspaceFile(projectDir, figurePath, signal)
  const info = await stat(figure.target)
  if (!info.isFile()) throw new RemoteError('mathmodel/invalid-args', '图表路径不是文件', { violations: ['图表路径不是文件'] })
  const codeRel = posix.join(project.dirs.code, 'figures', `${basename(figure.target, extname(figure.target))}.py`)
  const code = await resolveWorkspaceFile(projectDir, codeRel, signal)
  const existingCode = await readTextFile(code.target, '读取绘图代码', signal)

  const id = randomUUID()
  const tempRoot = `.mma/tmp/figure-${id}`
  const scriptRel = posix.join(tempRoot, 'plot.py')
  const runnerRel = posix.join(tempRoot, 'runner.py')
  const outputRel = posix.join(tempRoot, `output${extname(figure.target)}`)
  const backupRoot = `.mma/backups/figure-${Date.now()}-${id}`
  const backupFigure = posix.join(backupRoot, figure.relative)
  const backupCode = posix.join(backupRoot, code.relative)

  await mkdir(dirname(figure.target), { recursive: true })
  await mkdir(dirname(code.target), { recursive: true })
  await mkdir(join(figure.root, dirname(backupFigure)), { recursive: true })
  await copyFile(figure.target, join(figure.root, backupFigure))
  if (existingCode !== null) {
    await mkdir(join(figure.root, dirname(backupCode)), { recursive: true })
    await copyFile(code.target, join(figure.root, backupCode))
  }

  const system =
    '你是科研图表重绘助手。只输出可直接运行的 Python 代码，不要 Markdown 围栏，不要解释。' +
    '代码必须把结果写到 OUTPUT_PATH，使用 matplotlib/seaborn/numpy/pandas 等已安装库；不得读取或写入工作区外文件。'
  const user = [
    `图表路径：${figure.relative}`,
    `输出路径：${outputRel}`,
    `重绘要求：${instruction}`,
    existingCode === null ? '现有绘图代码：无' : `现有绘图代码：\n${existingCode}`,
    '请给出完整替换代码，并保留数据读取逻辑；若原代码引用数据文件，继续使用相同相对路径。',
  ].join('\n\n')
  const generated = await generateText(ctx, system, user, signal)
  const generatedCode = stripCodeFence(generated.text).replaceAll('OUTPUT_PATH', outputRel)
  if (generatedCode.trim().length === 0) throw new RemoteError('mathmodel/invalid-response', '模型返回了空绘图代码', {})

  let figureReplaced = false
  try {
    await writeWorkspaceText(projectDir, scriptRel, generatedCode, signal)
    await writeWorkspaceText(projectDir, runnerRel, runnerSource(figure.root), signal)
    const shell = ctx.get('shell') as ShellService | undefined
    if (shell === undefined) throw new RemoteError('mathmodel/shell-unavailable', '宿主 shell 服务不可用，无法执行绘图代码', {})
    const spec = shell.resolve({
      command: `python ${shellQuote(runnerRel)} ${shellQuote(scriptRel)}`,
      workdir: figure.root,
      timeoutMs: 120_000,
      ...(signal === undefined ? {} : { signal }),
    })
    const result = await (await shell.execute(spec)).result()
    if (result.exitCode !== 0) {
      throw new RemoteError('mathmodel/generation-failed', `绘图代码执行失败：${result.stderr.text.trim() || `exit ${String(result.exitCode)}`}`, {})
    }
    const output = await stat(join(figure.root, outputRel))
    if (!output.isFile() || output.size === 0) throw new RemoteError('mathmodel/generation-failed', '绘图代码没有生成有效图片', {})
    await copyFile(join(figure.root, outputRel), figure.target)
    figureReplaced = true
    await writeWorkspaceText(projectDir, codeRel, generatedCode, signal)
  } catch (error) {
    if (figureReplaced) await copyFile(join(figure.root, backupFigure), figure.target).catch(() => undefined)
    throw error
  } finally {
    await rm(join(figure.root, tempRoot), { recursive: true, force: true })
  }

  return { figure: figure.relative, code: code.relative, backup: backupRoot, provider: generated.provider, model: generated.model }
}

// ── 历史版本（0.23.0）─────────────────────────────────────────────────────
// 「换画法」每次都会把原图原代码留进 .mma/backups/figure-<时间戳>-<id>/，
// 这里把那份备份变成面板可见、可预览、可恢复的版本链（对标 ModexAgent 的版本比对）。

export type FigureVersion = {
  /** 备份目录名，恢复时原样传回。 */
  id: string
  /** 备份目录名里的时间戳（毫秒）。 */
  createdAt: number
  bytes: number
  hasCode: boolean
}

const BACKUP_ID = /^figure-(\d+)-[A-Za-z0-9-]+$/

function figureCodeRel(project: { dirs: { code: string } }, figureTarget: string): string {
  return posix.join(project.dirs.code, 'figures', `${basename(figureTarget, extname(figureTarget))}.py`)
}

/** 列出某张图的全部历史备份，新到旧；没有备份返回空数组。 */
export async function listFigureVersions(projectDir: string, figurePath: string, signal?: AbortSignal): Promise<FigureVersion[]> {
  const project = await readProject(projectDir, signal)
  const figure = await resolveWorkspaceFile(projectDir, figurePath, signal)
  const codeRel = figureCodeRel(project, figure.target)
  const backupsRoot = join(figure.root, '.mma', 'backups')
  let entries
  try {
    entries = await readdir(backupsRoot, { withFileTypes: true })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
  const out: FigureVersion[] = []
  for (const entry of entries) {
    signal?.throwIfAborted()
    if (!entry.isDirectory() || !BACKUP_ID.test(entry.name)) continue
    const info = await stat(join(backupsRoot, entry.name, figure.relative)).catch(() => null)
    if (info === null || !info.isFile()) continue
    const codeInfo = await stat(join(backupsRoot, entry.name, codeRel)).catch(() => null)
    out.push({
      id: entry.name,
      createdAt: Number(BACKUP_ID.exec(entry.name)?.[1] ?? 0),
      bytes: info.size,
      hasCode: codeInfo !== null && codeInfo.isFile(),
    })
  }
  out.sort((a, b) => b.createdAt - a.createdAt)
  return out.slice(0, 50)
}

/**
 * 恢复到某个历史版本：先把当前图与代码再备份一份（恢复本身也可反悔），
 * 再用备份覆盖当前。备份里有代码才动代码，不凭空创建。
 */
export async function restoreFigureVersion(
  projectDir: string,
  figurePath: string,
  versionId: string,
  signal?: AbortSignal,
): Promise<{ restored: string; code: string | null; backup: string }> {
  if (!BACKUP_ID.test(versionId)) {
    throw new RemoteError('mathmodel/invalid-args', '非法的版本编号', { violations: ['版本编号必须是 figure-<时间戳>-<id>'] })
  }
  const project = await readProject(projectDir, signal)
  const figure = await resolveWorkspaceFile(projectDir, figurePath, signal)
  const backupFig = join(figure.root, '.mma', 'backups', versionId, figure.relative)
  const backupInfo = await stat(backupFig).catch(() => null)
  if (backupInfo === null || !backupInfo.isFile()) {
    throw new RemoteError('mathmodel/invalid-args', '该历史版本里没有这张图', { violations: [`备份缺失：${versionId}`] })
  }
  const codeRel = figureCodeRel(project, figure.target)
  const backupCode = join(figure.root, '.mma', 'backups', versionId, codeRel)
  const hasCode = (await stat(backupCode).catch(() => null))?.isFile() === true

  const newRoot = `.mma/backups/figure-${Date.now()}-${randomUUID()}`
  const currentInfo = await stat(figure.target).catch(() => null)
  if (currentInfo !== null && currentInfo.isFile()) {
    await mkdir(join(figure.root, dirname(posix.join(newRoot, figure.relative))), { recursive: true })
    await copyFile(figure.target, join(figure.root, newRoot, figure.relative))
    const currentCode = join(figure.root, codeRel)
    if ((await stat(currentCode).catch(() => null))?.isFile() === true) {
      await mkdir(join(figure.root, dirname(posix.join(newRoot, codeRel))), { recursive: true })
      await copyFile(currentCode, join(figure.root, newRoot, codeRel))
    }
  }

  await mkdir(dirname(figure.target), { recursive: true })
  await copyFile(backupFig, figure.target)
  if (hasCode) {
    await mkdir(dirname(join(figure.root, codeRel)), { recursive: true })
    await copyFile(backupCode, join(figure.root, codeRel))
  }
  return { restored: figure.relative, code: hasCode ? codeRel : null, backup: newRoot }
}
