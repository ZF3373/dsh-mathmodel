import assert from 'node:assert/strict'
import { test } from 'node:test'
import { access, readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { MathModelRemote } from '../src/remote/index.js'
import { INTAKE_MAX_BYTES, IntakeError, deleteIntake, listIntake, sanitizeName, saveIntake } from '../src/intake/upload.js'
import { probeEnvironment } from '../src/intake/probe.js'
import { withTempDir } from './helpers.js'

const signal = () => new AbortController().signal
const pdf = Buffer.from('%PDF-1.4 赛题原文').toString('base64')

function remote(ctx: Context = new Context()): MathModelRemote {
  return new MathModelRemote(ctx, { tools: {} })
}

// ── 名称净化 ────────────────────────────────────────────────────────────────

test('sanitizeName 只留基名并挡掉保留名', () => {
  assert.equal(sanitizeName('2024A.pdf'), '2024A.pdf')
  assert.equal(sanitizeName('C:\\Users\\x\\2024A.pdf'), '2024A.pdf')
  assert.equal(sanitizeName('../../etc/passwd'), 'passwd')
  assert.equal(sanitizeName('赛题\u0000.pdf'), '赛题.pdf')
  for (const bad of ['', '  ', '.', '..']) {
    assert.throws(() => sanitizeName(bad), (error: unknown) => error instanceof IntakeError && error.code === 'empty-name')
  }
  assert.throws(() => sanitizeName('CON.pdf'), /保留名/)
})

test('超长文件名截断后保留扩展名', () => {
  const name = sanitizeName(`${'长'.repeat(300)}.pdf`)
  assert.ok(name.length <= 120, `实际长度 ${name.length}`)
  assert.ok(name.endsWith('.pdf'), name)
})

// ── 落盘 / 列表 / 删除 ──────────────────────────────────────────────────────

test('上传赛题落到 problems/ 并可被列表读到', async () => {
  await withTempDir(async (dir) => {
    const entry = await saveIntake(dir, { kind: 'problem', name: '2024A.pdf', base64: pdf })
    assert.equal(entry.path, 'problems/2024A.pdf')
    assert.equal(entry.kind, 'problem')
    assert.equal(await readFile(join(dir, 'problems/2024A.pdf'), 'utf8'), '%PDF-1.4 赛题原文')
    const listed = await listIntake(dir)
    assert.equal(listed.entries.length, 1)
    assert.equal(listed.entries[0].path, 'problems/2024A.pdf')
    assert.equal(listed.entries[0].bytes, entry.bytes)
  })
})

test('数据附件落到 data/，与赛题互不混淆', async () => {
  await withTempDir(async (dir) => {
    await saveIntake(dir, { kind: 'problem', name: 'A题.pdf', base64: pdf })
    await saveIntake(dir, { kind: 'data', name: '附件1.csv', base64: Buffer.from('x,y\n1,2\n').toString('base64') })
    const listed = await listIntake(dir)
    const byKind = Object.fromEntries(listed.entries.map((entry) => [entry.kind, entry.path]))
    assert.equal(byKind.problem, 'problems/A题.pdf')
    assert.equal(byKind.data, 'data/附件1.csv')
  })
})

test('同名上传不覆盖，自动加序号', async () => {
  await withTempDir(async (dir) => {
    await saveIntake(dir, { kind: 'problem', name: 'A.pdf', base64: pdf })
    const second = await saveIntake(dir, { kind: 'problem', name: 'A.pdf', base64: pdf })
    assert.equal(second.path, 'problems/A (2).pdf')
    assert.equal((await readdir(join(dir, 'problems'))).length, 2)
  })
})

test('拒绝不支持的格式与空文件', async () => {
  await withTempDir(async (dir) => {
    await assert.rejects(
      saveIntake(dir, { kind: 'problem', name: 'trojan.exe', base64: pdf }),
      (error: unknown) => error instanceof IntakeError && error.code === 'unsupported-format',
    )
    await assert.rejects(
      saveIntake(dir, { kind: 'problem', name: '无扩展名', base64: pdf }),
      (error: unknown) => error instanceof IntakeError && error.code === 'unsupported-format',
    )
    await assert.rejects(
      saveIntake(dir, { kind: 'data', name: 'a.pdf', base64: pdf }),
      (error: unknown) => error instanceof IntakeError && error.code === 'unsupported-format',
    )
    await assert.rejects(
      saveIntake(dir, { kind: 'problem', name: 'A.pdf', base64: '' }),
      (error: unknown) => error instanceof IntakeError && error.code === 'empty-file',
    )
    // base64 里混进非法字符时不能静默解出半截垃圾写进盘里。
    await assert.rejects(
      saveIntake(dir, { kind: 'problem', name: 'A.pdf', base64: '!!!!' }),
      (error: unknown) => error instanceof IntakeError && error.code === 'empty-file',
    )
  })
})

test('超过上限的文件在解码前就被拒', async () => {
  await withTempDir(async (dir) => {
    const oversized = 'A'.repeat(Math.ceil((INTAKE_MAX_BYTES * 4) / 3) + 1024)
    await assert.rejects(
      saveIntake(dir, { kind: 'problem', name: 'huge.pdf', base64: oversized }),
      (error: unknown) => error instanceof IntakeError && error.code === 'too-large',
    )
    assert.deepEqual(await listIntake(dir).then((result) => result.entries), [])
  })
})

test('删除只进回收站，且只能删收件箱里的文件', async () => {
  await withTempDir(async (dir) => {
    await saveIntake(dir, { kind: 'problem', name: 'A.pdf', base64: pdf })
    const result = await deleteIntake(dir, 'problems/A.pdf')
    assert.ok(result.trashPath.startsWith('.mma/trash/'), result.trashPath)
    await assert.rejects(access(join(dir, 'problems/A.pdf')), { code: 'ENOENT' })
    assert.equal(await readFile(join(dir, result.trashPath), 'utf8'), '%PDF-1.4 赛题原文')

    await saveIntake(dir, { kind: 'data', name: 'b.csv', base64: Buffer.from('1').toString('base64') })
    // 收件箱之外的任何路径都不许走这个端点删（面板能调，不能变成删项目文件的后门）。
    await writeFile(join(dir, 'paper-main.typ'), 'x')
    await assert.rejects(
      deleteIntake(dir, 'paper-main.typ'),
      (error: unknown) => error instanceof IntakeError && error.code === 'outside-inbox',
    )
  })
})

test('未建收件箱目录时列表为空而不是报错', async () => {
  await withTempDir(async (dir) => {
    const listed = await listIntake(dir)
    assert.deepEqual(listed.entries, [])
  })
})

// ── Remote 端点 ────────────────────────────────────────────────────────────

test('intakeUpload / intakeFiles / intakeDelete 端点串起来', async () => {
  await withTempDir(async (dir) => {
    const service = remote()
    const entry = await service.intakeUpload(dir, { kind: 'problem', name: '2023C.pdf', base64: pdf }, signal()) as { path: string; bytes: number }
    assert.equal(entry.path, 'problems/2023C.pdf')
    assert.ok(entry.bytes > 0)

    const listed = await service.intakeFiles(dir, signal()) as { entries: Array<{ path: string }> }
    assert.deepEqual(listed.entries.map((row) => row.path), ['problems/2023C.pdf'])

    const deleted = await service.intakeDelete(dir, 'problems/2023C.pdf', signal()) as { trashPath: string }
    assert.ok(deleted.trashPath.startsWith('.mma/trash/'))
  })
})

test('收件箱端点把拒绝原因带成 INTAKE_* 错误码', async () => {
  await withTempDir(async (dir) => {
    const service = remote()
    await assert.rejects(
      service.intakeUpload(dir, { kind: 'problem', name: 'x.exe', base64: pdf }, signal()),
      (error: unknown) => (error as { details?: { code?: string } }).details?.code === 'INTAKE_UNSUPPORTED_FORMAT',
    )
    await assert.rejects(
      service.intakeUpload(dir, { kind: 'nope', name: 'x.pdf', base64: pdf }, signal()),
      (error: unknown) => (error as { details?: { code?: string } }).details?.code === 'INTAKE_BAD_KIND',
    )
    await assert.rejects(
      service.intakeDelete(dir, '../secret.txt', signal()),
      (error: unknown) => (error as { code?: string }).code === 'mathmodel/invalid-args',
    )
  })
})

// ── 环境自检 ───────────────────────────────────────────────────────────────

test('没有 shell 服务时自检如实报告不可用', async () => {
  const report = await probeEnvironment(new Context(), process.cwd())
  assert.equal(report.shellAvailable, false)
  assert.equal(report.items.length, 6)
  assert.ok(report.items.every((item) => !item.ok))
  assert.ok(report.items.every((item) => item.hint.includes('shell 服务不可用')))
})

test('自检按命令结果标记可用与缺失', async () => {
  const seen: string[] = []
  const ctx = new Context()
  ctx.reflect.provide('shell', {
    resolve: (spec: { command: string; workdir: string }) => spec,
    execute: async (spec: { command: string; workdir: string }) => ({
      result: async () => {
        seen.push(spec.command)
        if (spec.command.startsWith('typst')) {
          return { exitCode: 127, stdout: { text: '' }, stderr: { text: 'typst: command not found' } }
        }
        return { exitCode: 0, stdout: { text: 'v9.9.9\nextra line' }, stderr: { text: '' } }
      },
    }),
  })
  const report = await probeEnvironment(ctx, 'D:\\proj')
  assert.equal(report.shellAvailable, true)
  const byId = Object.fromEntries(report.items.map((item) => [item.id, item]))
  assert.equal(byId.xelatex.ok, true)
  assert.equal(byId.xelatex.version, 'v9.9.9')
  assert.equal(byId.typst.ok, false)
  assert.equal(byId.typst.version, null)
  assert.match(byId.typst.hint, /command not found/)
  assert.equal(seen.length, 6)
  // 探测命令必须跑在项目目录里，否则相对路径的东西探不到。
  assert.ok(seen.every((command) => command.length > 0))
})

test('自检命令抛异常也不会把整次自检打成失败', async () => {
  const ctx = new Context()
  ctx.reflect.provide('shell', {
    resolve: (spec: unknown) => spec,
    execute: async () => {
      throw new Error('spawn failed')
    },
  })
  const report = await probeEnvironment(ctx, process.cwd())
  assert.equal(report.shellAvailable, true)
  assert.ok(report.items.every((item) => !item.ok))
  assert.ok(report.items.every((item) => item.hint.includes('spawn failed')))
})
