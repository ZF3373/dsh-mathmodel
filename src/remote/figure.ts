import { randomUUID } from 'node:crypto'
import { copyFile, mkdir, rm, stat } from 'node:fs/promises'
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
