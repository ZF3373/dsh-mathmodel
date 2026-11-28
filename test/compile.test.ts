import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { initProject } from '../src/project.js'
import { compileCheck, parseLatexErrors, parseTypstErrors } from '../src/remote/compile.js'
import { withTempDir } from './helpers.js'

type ShellSpec = { command: string; workdir: string; timeoutMs: number }

/** 按 compileCheck 会发出的命令顺序回放：探测 → 编译。 */
function shellWith(commands: Record<string, { code: number; out: string; err?: string }>, seen: ShellSpec[] = []) {
  const ctx = new Context()
  ctx.reflect.provide('shell', {
    resolve: (spec: ShellSpec) => spec,
    execute: async (spec: ShellSpec) => ({
      result: async () => {
        seen.push(spec)
        const hit = Object.entries(commands).find(([prefix]) => spec.command.startsWith(prefix))
        if (hit === undefined) return { exitCode: 127, stdout: { text: '' }, stderr: { text: `${spec.command}: command not found` } }
        return { exitCode: hit[1].code, stdout: { text: hit[1].out }, stderr: { text: hit[1].err ?? '' } }
      },
    }),
  })
  return ctx
}

test('Typst 错误解析：error 行 + ┌─ 源位置', () => {
  const output = [
    'error: unknown variable: foo',
    '  ┌─ paper/sections/02_analysis.typ:12:5',
    '  │',
    ' 10 │ 合计',
    '',
    'error: unclosed delimiter',
    '  ┌─ paper/main.typ:3:1',
    '',
  ].join('\n')
  const errors = parseTypstErrors(output)
  assert.deepEqual(errors, [
    { file: 'paper/sections/02_analysis.typ', line: 12, message: 'unknown variable: foo' },
    { file: 'paper/main.typ', line: 3, message: 'unclosed delimiter' },
  ])
  assert.deepEqual(parseTypstErrors(''), [])
  assert.deepEqual(parseTypstErrors('warning: unused variable'), [])
})

test('LaTeX 错误解析：! 行 + l.<n> 行号', () => {
  const output = [
    '! LaTeX Error: File `figures/missing.pdf\' not found.',
    '',
    'See the LaTeX manual or LaTeX Companion for explanation.',
    'Type  H <return>  for immediate help.',
    ' ...',
    '',
    'l.15 \\includegraphics{figures/missing.pdf}',
    '',
    '! Undefined control sequence.',
    'l.42 \\somebadmacro',
  ].join('\n')
  const errors = parseLatexErrors(output)
  assert.deepEqual(errors, [
    { file: null, line: 15, message: "LaTeX Error: File `figures/missing.pdf' not found." },
    { file: null, line: 42, message: 'Undefined control sequence.' },
  ])
  assert.deepEqual(parseLatexErrors('Output written on main.pdf'), [])
})

test('compileCheck：markdown 引擎直接跳过', async () => {
  await withTempDir(async (dir) => {
    await initProject(dir, { kind: 'contest', title: '跳过编译', language: 'zh', engine: 'markdown' })
    const report = await compileCheck(new Context(), dir)
    assert.equal(report.skipped, true)
    assert.equal(report.ok, true)
    assert.equal(report.engine, 'markdown')
  })
})

test('compileCheck：主文件缺失给 detail 而不是内部错误', async () => {
  await withTempDir(async (dir) => {
    await initProject(dir, { kind: 'contest', title: '缺主文件', language: 'zh', engine: 'typst' })
    const { rm } = await import('node:fs/promises')
    await rm(join(dir, 'paper', 'main.typ'))
    // 走不到编译，shell 回放表为空即可，但要存在才能过 shell 检查。
    const report = await compileCheck(shellWith({}), dir)
    assert.equal(report.ok, false)
    assert.equal(report.detail, '论文主文件不存在：paper/main.typ')
  })
})

test('compileCheck：编译器没装返回 compiler=null 与提示', async () => {
  await withTempDir(async (dir) => {
    await initProject(dir, { kind: 'contest', title: '没装 typst', language: 'zh', engine: 'typst' })
    const seen: ShellSpec[] = []
    const ctx = shellWith({ 'typst --version': { code: 127, out: '', err: 'typst: command not found' } }, seen)
    const report = await compileCheck(ctx, dir)
    assert.equal(report.compiler, null)
    assert.equal(report.ok, false)
    assert.match(report.detail ?? '', /未检测到 typst/)
    assert.equal(seen.length, 1)
  })
})

test('compileCheck：Typst 编译成功产出 PDF，命令跑在项目根', async () => {
  await withTempDir(async (dir) => {
    await initProject(dir, { kind: 'contest', title: 'Typst 编译', language: 'zh', engine: 'typst' })
    const seen: ShellSpec[] = []
    const ctx = shellWith({
      'typst --version': { code: 0, out: 'typst 0.13.1\n' },
      'typst compile': { code: 0, out: '' },
    }, seen)
    // 预置编译产物：mock 的 shell 不会真跑 typst，pdfReady 只查盘上有没有这个文件。
    await writeFile(join(dir, 'paper', 'main.pdf'), 'fake pdf bytes')
    const report = await compileCheck(ctx, dir)
    assert.equal(report.ok, true)
    assert.equal(report.compiler, 'typst 0.13.1')
    assert.equal(report.outputPdf, 'paper/main.pdf')
    assert.deepEqual(report.errors, [])
    const compile = seen.find((spec) => spec.command.startsWith('typst compile'))
    assert.ok(compile !== undefined)
    assert.equal(compile.workdir, dir)
    assert.match(compile.command, /typst compile 'paper\/main\.typ' 'paper\/main\.pdf'/)
  })
})

test('compileCheck：Typst 编译失败解析出错误清单', async () => {
  await withTempDir(async (dir) => {
    await initProject(dir, { kind: 'contest', title: 'Typst 失败', language: 'zh', engine: 'typst' })
    const ctx = shellWith({
      'typst --version': { code: 0, out: 'typst 0.13.1\n' },
      'typst compile': {
        code: 1,
        out: '',
        err: 'error: unknown variable: foo\n  ┌─ paper/sections/01_abstract.typ:2:5\n',
      },
    })
    const report = await compileCheck(ctx, dir)
    assert.equal(report.ok, false)
    assert.equal(report.outputPdf, null)
    assert.deepEqual(report.errors, [{ file: 'paper/sections/01_abstract.typ', line: 2, message: 'unknown variable: foo' }])
  })
})

test('compileCheck：xelatex 编译跑在 paper 目录，错误带 l.<n> 行号', async () => {
  await withTempDir(async (dir) => {
    await initProject(dir, { kind: 'contest', title: 'LaTeX 失败', language: 'zh', engine: 'latex' })
    const seen: ShellSpec[] = []
    const ctx = shellWith({
      'xelatex --version': { code: 0, out: 'XeTeX 3.141592653-2.6\n' },
      'xelatex -interaction=nonstopmode': {
        code: 1,
        out: "! LaTeX Error: Environment figure undefined.\nl.3 \\begin{figure}\n",
      },
    }, seen)
    const report = await compileCheck(ctx, dir)
    assert.equal(report.ok, false)
    assert.equal(report.compiler, 'XeTeX 3.141592653-2.6')
    assert.deepEqual(report.errors, [{ file: null, line: 3, message: 'LaTeX Error: Environment figure undefined.' }])
    const compile = seen.find((spec) => spec.command.startsWith('xelatex -interaction'))
    assert.ok(compile !== undefined)
    assert.equal(compile.workdir, join(dir, 'paper'))
    assert.match(compile.command, /'main\.tex'/)
  })
})

test('compileCheck：xelatex 成功路径产出 PDF', async () => {
  await withTempDir(async (dir) => {
    await initProject(dir, { kind: 'contest', title: 'LaTeX 成功', language: 'zh', engine: 'latex' })
    const ctx = shellWith({
      'xelatex --version': { code: 0, out: 'XeTeX 3.141592653-2.6\n' },
      'xelatex -interaction=nonstopmode': { code: 0, out: 'Output written on main.pdf\n' },
    })
    await writeFile(join(dir, 'paper', 'main.pdf'), 'fake pdf bytes')
    const report = await compileCheck(ctx, dir)
    assert.equal(report.ok, true)
    assert.equal(report.outputPdf, 'paper/main.pdf')
    assert.deepEqual(report.errors, [])
  })
})

test('compileCheck：宿主没有 shell 服务时报稳定错误', async () => {
  await withTempDir(async (dir) => {
    await initProject(dir, { kind: 'contest', title: '无 shell', language: 'zh', engine: 'typst' })
    await assert.rejects(
      compileCheck(new Context(), dir),
      (error: unknown) => (error as { code?: string }).code === 'mathmodel/shell-unavailable',
    )
  })
})

test('compileCheck：退出码 0 但没有 PDF 时给出 detail', async () => {
  await withTempDir(async (dir) => {
    await initProject(dir, { kind: 'contest', title: '无产物', language: 'zh', engine: 'typst' })
    const ctx = shellWith({
      'typst --version': { code: 0, out: 'typst 0.13.1\n' },
      'typst compile': { code: 0, out: '' },
    })
    const report = await compileCheck(ctx, dir)
    assert.equal(report.ok, false)
    assert.equal(report.outputPdf, null)
    assert.match(report.detail ?? '', /没有产出 PDF/)
  })
})

test('compileCheck：xelatex 的 workdir 是 paper 目录', async () => {
  await withTempDir(async (dir) => {
    await initProject(dir, { kind: 'contest', title: 'LaTeX workdir', language: 'zh', engine: 'latex' })
    await mkdir(join(dir, 'paper'), { recursive: true })
    const seen: ShellSpec[] = []
    const ctx = shellWith({
      'xelatex --version': { code: 0, out: 'XeTeX 3.141592653-2.6\n' },
      'xelatex -interaction=nonstopmode': { code: 0, out: 'Output written on main.pdf\n' },
    }, seen)
    await writeFile(join(dir, 'paper', 'main.pdf'), 'fake')
    const report = await compileCheck(ctx, dir)
    assert.equal(report.ok, true)
    assert.ok(seen.some((spec) => spec.workdir === join(dir, 'paper')))
  })
})
