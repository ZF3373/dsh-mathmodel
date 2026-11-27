import assert from 'node:assert/strict'
import { test } from 'node:test'
import { access, readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { MathModelRemote } from '../src/remote/index.js'
import { withTempDir } from './helpers.js'

const signal = () => new AbortController().signal

function service(ctx = new Context()): MathModelRemote {
  return new MathModelRemote(ctx, { tools: {} })
}

test('文件端点原子写入并可读回完整文本', async () => {
  await withTempDir(async (dir) => {
    const remote = service()
    await remote.writeText(dir, 'paper/main.typ', '第一版\n第二版\n', signal())
    const result = await remote.readText(dir, 'paper/main.typ', signal()) as { path: string; content: string }
    assert.equal(result.path, 'paper/main.typ')
    assert.equal(result.content, '第一版\n第二版\n')
    assert.equal(await readFile(join(dir, 'paper/main.typ'), 'utf8'), '第一版\n第二版\n')
  })
})

test('文件端点拒绝工作区外路径与绝对路径', async () => {
  await withTempDir(async (dir) => {
    const remote = service()
    for (const path of ['../outside.txt', '/etc/passwd', 'C:\\Windows\\win.ini']) {
      await assert.rejects(
        remote.writeText(dir, path, 'x', signal()),
        (error: unknown) => (error as { code?: string }).code === 'mathmodel/invalid-args',
      )
    }
  })
})

test('createFile 不覆盖已有文件', async () => {
  await withTempDir(async (dir) => {
    const remote = service()
    await writeFile(join(dir, 'existing.txt'), 'keep')
    const result = await remote.createFile(dir, 'existing.txt', 'replace', signal()) as { created: boolean }
    assert.equal(result.created, false)
    assert.equal(await readFile(join(dir, 'existing.txt'), 'utf8'), 'keep')
  })
})

test('deleteFile 把文件移入 .mma/trash 而不是物理删除', async () => {
  await withTempDir(async (dir) => {
    const remote = service()
    await writeFile(join(dir, 'paper.txt'), 'delete me')
    const result = await remote.deleteFile(dir, 'paper.txt', signal()) as { trashPath: string }
    await assert.rejects(access(join(dir, 'paper.txt')), { code: 'ENOENT' })
    assert.ok(result.trashPath.startsWith('.mma/trash/'))
    assert.equal(await readFile(join(dir, result.trashPath), 'utf8'), 'delete me')
    assert.ok((await readdir(join(dir, '.mma/trash'), { recursive: true })).some((path) => path.endsWith('paper.txt')))
  })
})

test('renameFile 拒绝覆盖目标，但允许正常重命名', async () => {
  await withTempDir(async (dir) => {
    const remote = service()
    await writeFile(join(dir, 'a.txt'), 'a')
    await writeFile(join(dir, 'b.txt'), 'b')
    await assert.rejects(
      remote.renameFile(dir, 'a.txt', 'b.txt', signal()),
      (error: unknown) => (error as { code?: string }).code === 'mathmodel/invalid-args',
    )
    await remote.renameFile(dir, 'a.txt', 'notes/a.txt', signal())
    await assert.rejects(access(join(dir, 'a.txt')), { code: 'ENOENT' })
    assert.equal(await readFile(join(dir, 'notes/a.txt'), 'utf8'), 'a')
    assert.equal(await readFile(join(dir, 'b.txt'), 'utf8'), 'b')
  })
})

test('文件写端点同样拒绝非 owner', async () => {
  await withTempDir(async (dir) => {
    const ctx = new Context().extend({ invocation: { peer: { principal: { kind: 'guest' } } } })
    await assert.rejects(
      service(ctx).writeText(dir, 'a.txt', 'x', signal()),
      (error: unknown) => (error as { code?: string }).code === 'mathmodel/owner-only',
    )
    await assert.rejects(access(join(dir, 'a.txt')))
  })
})
