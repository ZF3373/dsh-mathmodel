import { stat } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { readProject } from '../project.js'
import { shellQuote } from './figure.js'

/**
 * 编译检查：竞赛与科研交稿前的硬门禁（对齐 MathModelAgent 6verity 的 Step 7）。
 * mma_check 保持只读工具，编译要 spawn 进程，所以只作为面板端点存在；
 * AI 侧的编译由它在 bash 里跑（guides/workflow.md 的 verify 步骤写明）。
 *
 * 编译器缺失不抛错：返回 compiler=null 让面板提示「没装」，而不是把端点打成内部错误。
 */

export type CompileError = { file: string | null; line: number | null; message: string }

export type CompileReport = {
  engine: string
  /** 编译器版本行首段；没探测到是 null。 */
  compiler: string | null
  ok: boolean
  /** markdown 引擎没有编译步骤，走这一档。 */
  skipped: boolean
  /** 编译产物相对项目根；没产出是 null。 */
  outputPdf: string | null
  errors: CompileError[]
  /** 编译器可用但没装、主文件缺失这类「不是论文错误」的说明放这里。 */
  detail: string | null
  seconds: number
}

type ShellSpec = { command: string; workdir: string; timeoutMs: number; signal?: AbortSignal }
type ShellService = {
  resolve(request: ShellSpec): ShellSpec
  execute(spec: ShellSpec): Promise<{ result(): Promise<{ exitCode: number | null; stdout?: { text: string }; stderr?: { text: string } }> }>
}

export function parseTypstErrors(text: string): CompileError[] {
  const errors: CompileError[] = []
  const lines = text.split(/\r?\n/)
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? ''
    const match = /^\s*error:\s*(.+)$/.exec(line)
    if (match === null) continue
    // Typst 的错误体是「error: 消息」+「┌─ 文件:行:列」两段；往后几行里找最近一处源位置。
    let file: string | null = null
    let lineNo: number | null = null
    for (let look = index + 1; look < Math.min(index + 6, lines.length); look += 1) {
      const loc = /^\s*┌─\s*(.+):(\d+):(\d+)/.exec(lines[look] ?? '')
      if (loc !== null) {
        file = loc[1] ?? null
        lineNo = Number(loc[2])
        break
      }
    }
    errors.push({ file, line: lineNo, message: match[1] ?? '编译错误' })
  }
  return errors
}

export function parseLatexErrors(text: string): CompileError[] {
  const errors: CompileError[] = []
  const lines = text.split(/\r?\n/)
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? ''
    const match = /^!\s*(.+)$/.exec(line)
    if (match === null) continue
    // `! 错误` 后常见的行号在 `l.<n>` 上；文件归属 LaTeX 的报错流不可靠，不硬凑。
    let lineNo: number | null = null
    for (let look = index + 1; look < Math.min(index + 8, lines.length); look += 1) {
      const loc = /^l\.(\d+)/.exec(lines[look] ?? '')
      if (loc !== null) {
        lineNo = Number(loc[1])
        break
      }
    }
    errors.push({ file: null, line: lineNo, message: match[1] ?? '编译错误' })
  }
  return errors
}

function firstLine(text: string | undefined): string | null {
  const line = (text ?? '').split(/\r?\n/).find((row) => row.trim().length > 0) ?? ''
  return line.trim().length > 0 ? line.trim().slice(0, 80) : null
}

async function probeCompiler(shell: ShellService, command: string, workdir: string, signal?: AbortSignal): Promise<string | null> {
  try {
    const spec = shell.resolve({ command, workdir, timeoutMs: 8000, ...(signal === undefined ? {} : { signal }) })
    const result = await (await shell.execute(spec)).result()
    if (result.exitCode !== 0) return null
    return firstLine(result.stdout?.text) ?? firstLine(result.stderr?.text)
  } catch {
    return null
  }
}

async function runShell(shell: ShellService, command: string, workdir: string, signal?: AbortSignal): Promise<{ code: number | null; output: string }> {
  const spec = shell.resolve({ command, workdir, timeoutMs: 120_000, ...(signal === undefined ? {} : { signal }) })
  const result = await (await shell.execute(spec)).result()
  return {
    code: result.exitCode,
    output: `${result.stdout?.text ?? ''}\n${result.stderr?.text ?? ''}`,
  }
}

export async function compileCheck(ctx: Context, projectDir: string, signal?: AbortSignal): Promise<CompileReport> {
  const started = Date.now()
  const project = await readProject(projectDir, signal)
  const paperMain = project.paperMain
  const base: Omit<CompileReport, 'ok' | 'compiler' | 'outputPdf' | 'errors' | 'seconds'> = { engine: project.engine, skipped: false, detail: null }

  if (project.engine === 'markdown') {
    return { ...base, skipped: true, ok: true, compiler: null, outputPdf: null, errors: [], detail: 'markdown 引擎没有编译步骤', seconds: 0 }
  }

  const shell = ctx.get('shell') as ShellService | undefined
  if (shell === undefined) {
    throw new RemoteError('mathmodel/shell-unavailable', '宿主 shell 服务不可用，无法编译', {})
  }

  const mainTarget = join(projectDir, paperMain)
  const mainInfo = await stat(mainTarget).catch(() => null)
  if (mainInfo === null || !mainInfo.isFile()) {
    return { ...base, ok: false, compiler: null, outputPdf: null, errors: [], detail: `论文主文件不存在：${paperMain}`, seconds: elapsed(started) }
  }

  const outputRel = paperMain.replace(/\.(typ|tex)$/i, '.pdf')
  if (project.engine === 'typst') {
    const compiler = await probeCompiler(shell, 'typst --version', projectDir, signal)
    if (compiler === null) {
      return { ...base, ok: false, compiler: null, outputPdf: null, errors: [], detail: '未检测到 typst：装好后再来编译，或在「文件」页看环境自检', seconds: elapsed(started) }
    }
    const { code, output } = await runShell(shell, `typst compile ${shellQuote(paperMain)} ${shellQuote(outputRel)}`, projectDir, signal)
    const errors = parseTypstErrors(output)
    const produced = await pdfReady(join(projectDir, outputRel))
    return {
      ...base,
      ok: code === 0 && produced && errors.length === 0,
      compiler,
      outputPdf: produced ? outputRel : null,
      errors,
      detail: code === 0 && !produced ? '编译命令退出码为 0，但没有产出 PDF' : null,
      seconds: elapsed(started),
    }
  }

  // LaTeX / xelatex：aux 与输出都落在 paper/ 目录，不脏项目根。
  const compiler = await probeCompiler(shell, 'xelatex --version', projectDir, signal)
  if (compiler === null) {
    return { ...base, ok: false, compiler: null, outputPdf: null, errors: [], detail: '未检测到 xelatex：装好后再来编译，或在「文件」页看环境自检', seconds: elapsed(started) }
  }
  const workdir = join(projectDir, dirname(paperMain))
  const { code, output } = await runShell(shell, `xelatex -interaction=nonstopmode -halt-on-error ${shellQuote(basename(paperMain))}`, workdir, signal)
  const errors = parseLatexErrors(output)
  const produced = await pdfReady(join(projectDir, outputRel))
  return {
    ...base,
    ok: code === 0 && produced && errors.length === 0,
    compiler,
    outputPdf: produced ? outputRel : null,
    errors,
    detail: code === 0 && !produced ? '编译命令退出码为 0，但没有产出 PDF' : null,
    seconds: elapsed(started),
  }
}

function elapsed(started: number): number {
  return Math.round((Date.now() - started) / 100) / 10
}

async function pdfReady(target: string): Promise<boolean> {
  const info = await stat(target).catch(() => null)
  return info !== null && info.isFile() && info.size > 0
}
