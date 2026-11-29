import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { listExports, packageProject } from '../src/remote/package.js'
import { copySample, withTempDir } from './helpers.js'

/** 顺本地头读包内文件名集合。 */
function zipNames(bytes: Uint8Array): Set<string> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const names = new Set<string>()
  const decoder = new TextDecoder()
  let at = 0
  while (at + 4 <= bytes.length && view.getUint32(at, true) === 0x04034b50) {
    const size = view.getUint32(at + 18, true)
    const nameLen = view.getUint16(at + 26, true)
    const extraLen = view.getUint16(at + 28, true)
    names.add(decoder.decode(bytes.slice(at + 30, at + 30 + nameLen)))
    at += 30 + nameLen + extraLen + size
  }
  return names
}

test('submission 打包：只装交稿产物，落 exports/', async () => {
  await withTempDir(async (dir) => {
    const project = await copySample(dir)
    const result = await packageProject(project, 'submission')
    assert.equal(result.mode, 'submission')
    assert.ok(result.path.startsWith('exports/'))
    assert.ok(result.path.endsWith('.zip'))
    assert.ok(result.fileCount > 0)
    const bytes = await readFile(join(project, result.path))
    assert.equal(bytes.byteLength, result.bytes)
    const names = zipNames(bytes)
    assert.ok(names.has('paper/main.typ'), '论文源要在包里')
    assert.ok(names.has('figures/fig_fit.pdf'), '图要在包里')
    assert.ok(names.has('code/problem1.py'), '代码要在包里')
    assert.ok(!names.has('.mma/project.json'), '内部状态不进交稿包')
  })
})

test('backup 打包：剪掉 node_modules / 回收站 / exports 自身', async () => {
  await withTempDir(async (dir) => {
    const project = await copySample(dir)
    await mkdir(join(project, 'node_modules', 'pkg'), { recursive: true })
    await writeFile(join(project, 'node_modules', 'pkg', 'index.js'), 'x')
    await mkdir(join(project, '.mma', 'trash', 'old'), { recursive: true })
    await writeFile(join(project, '.mma', 'trash', 'old', 'gone.txt'), 'x')
    const first = await packageProject(project, 'submission')
    const result = await packageProject(project, 'backup')
    const names = zipNames(await readFile(join(project, result.path)))
    assert.ok(names.has('.mma/project.json'), '项目状态要进备份')
    assert.ok(!names.has('node_modules/pkg/index.js'), 'node_modules 不进备份')
    assert.ok(!names.has('.mma/trash/old/gone.txt'), '回收站不进备份')
    assert.ok(!names.has(first.path), 'exports 自身不进备份')
    assert.ok(result.skipped.includes('node_modules'))
  })
})

test('listExports：新到旧列出压缩包', async () => {
  await withTempDir(async (dir) => {
    const project = await copySample(dir)
    assert.deepEqual(await listExports(project), [])
    const a = await packageProject(project, 'submission')
    const b = await packageProject(project, 'backup')
    const list = await listExports(project)
    assert.equal(list.length, 2)
    assert.equal(list[0]?.path, b.path)
    assert.equal(list[1]?.path, a.path)
  })
})

test('空项目拒绝打包', async () => {
  await withTempDir(async (dir) => {
    const project = await copySample(dir)
    // 删掉全部产物目录内容：用空目录覆盖样例不现实，直接造一个只有 project.json 的项目。
    const empty = join(dir, 'empty')
    await mkdir(join(empty, '.mma'), { recursive: true })
    await writeFile(join(empty, '.mma', 'project.json'), await readFile(join(project, '.mma', 'project.json')))
    await assert.rejects(packageProject(empty, 'submission'), /没有可打包的文件/)
  })
})