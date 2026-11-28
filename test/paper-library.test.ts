import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { MathModelRemote } from '../src/remote/index.js'
import { addFolder, libraryPath, readFolders, readLibrary, removeFolder } from '../src/paper/library.js'
import { FolderError } from '../src/paper/folder.js'
import { withTempDir } from './helpers.js'

const signal = () => new AbortController().signal

/** 每次测试用自己的数据目录，绝不碰真实的 ~/.dsh/mathmodel。 */
async function sandbox(base: string): Promise<NodeJS.ProcessEnv> {
  const dir = join(base, 'data-home')
  await mkdir(dir, { recursive: true })
  return { DSH_MATHMODEL_DATA_DIR: dir }
}

test('添加目录：不存在与不是目录都给出可分辨的错误码', async () => {
  await withTempDir(async (base) => {
    const env = await sandbox(base)
    await assert.rejects(
      addFolder(join(base, 'missing'), base, env),
      (error: unknown) => error instanceof FolderError && error.code === 'not-found',
    )
    const file = join(base, 'a.pdf')
    await writeFile(file, 'x')
    await assert.rejects(
      addFolder(file, base, env),
      (error: unknown) => error instanceof FolderError && error.code === 'not-a-directory',
    )
  })
})

test('添加目录幂等：同一路径加两次只有一条', async () => {
  await withTempDir(async (base) => {
    const env = await sandbox(base)
    const dir = join(base, 'papers')
    await mkdir(dir, { recursive: true })
    await addFolder(dir, base, env)
    const twice = await addFolder(dir, base, env)
    assert.equal(twice.length, 1)
    assert.equal(twice[0].path, dir)
    assert.ok(twice[0].addedAt.length > 0)
  })
})

test('目录清单落盘在插件数据目录，读回来一致', async () => {
  await withTempDir(async (base) => {
    const env = await sandbox(base)
    const dir = join(base, 'papers')
    await mkdir(dir, { recursive: true })
    await addFolder(dir, base, env)
    const path = libraryPath(base, env)
    assert.ok(path.startsWith(env.DSH_MATHMODEL_DATA_DIR as string), path)
    const reread = await readFolders(base, env)
    assert.deepEqual(reread.map((row) => row.path), [dir])
  })
})

test('library.json 损坏时退化成空清单，不让译文库整个打不开', async () => {
  await withTempDir(async (base) => {
    const env = await sandbox(base)
    await writeFile(libraryPath(base, env), '{ 这不是 json')
    assert.deepEqual(await readFolders(base, env), [])
    assert.deepEqual((await readLibrary(base, env)).files, [])
  })
})

test('扫目录：只列 PDF、按修改时间倒序、带所属 root', async () => {
  await withTempDir(async (base) => {
    const env = await sandbox(base)
    const dir = join(base, 'papers')
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'old.pdf'), '%PDF-1.4 old')
    await writeFile(join(dir, 'notes.txt'), '不是 PDF')
    await writeFile(join(dir, 'empty.pdf'), '')
    await new Promise((resolve) => setTimeout(resolve, 20))
    await writeFile(join(dir, 'new.pdf'), '%PDF-1.4 new')
    await addFolder(dir, base, env)

    const listing = await readLibrary(base, env)
    assert.deepEqual(listing.problems, [])
    assert.deepEqual(listing.files.map((file) => file.name), ['new.pdf', 'old.pdf'])
    assert.ok(listing.files.every((file) => file.root === dir))
    assert.ok(listing.files.every((file) => file.path.startsWith(dir)))
  })
})

test('目录被删掉只记进 problems，其它来源照常返回', async () => {
  await withTempDir(async (base) => {
    const env = await sandbox(base)
    const good = join(base, 'good')
    const gone = join(base, 'gone')
    await mkdir(good, { recursive: true })
    await mkdir(gone, { recursive: true })
    await writeFile(join(good, 'a.pdf'), '%PDF-1.4 a')
    await addFolder(good, base, env)
    await addFolder(gone, base, env)
    await rm(gone, { recursive: true, force: true })

    const listing = await readLibrary(base, env)
    assert.equal(listing.files.length, 1)
    assert.equal(listing.files[0].name, 'a.pdf')
    assert.equal(listing.problems.length, 1)
    assert.equal(listing.problems[0].folder, gone)
    assert.match(listing.problems[0].message, /不存在/)
  })
})

test('移除目录后不再出现在清单里，磁盘文件不受影响', async () => {
  await withTempDir(async (base) => {
    const env = await sandbox(base)
    const dir = join(base, 'papers')
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'a.pdf'), '%PDF-1.4 a')
    await addFolder(dir, base, env)
    await removeFolder(dir, base, env)
    const listing = await readLibrary(base, env)
    assert.deepEqual(listing.folders, [])
    assert.deepEqual(listing.files, [])
    // 移除只是忘掉这个目录，不删用户的文件。
    assert.equal(await readFolders(base, env).then((rows) => rows.length), 0)
    const { readFile } = await import('node:fs/promises')
    assert.equal(await readFile(join(dir, 'a.pdf'), 'utf8'), '%PDF-1.4 a')
  })
})

test('译文库端点：加目录 → 列出 PDF → 移除', async () => {
  await withTempDir(async (base) => {
    const dir = join(base, 'papers')
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'translated.pdf'), '%PDF-1.4 zh')
    const previous = process.env.DSH_MATHMODEL_DATA_DIR
    process.env.DSH_MATHMODEL_DATA_DIR = join(base, 'data-home')
    try {
      const remote = new MathModelRemote(new Context(), { tools: {} })
      const listed = await remote.translationLibrary({}, signal()) as { files: Array<{ name: string }> }
      assert.deepEqual(listed.files, [])

      const added = await remote.translationLibraryAdd({ path: dir }, signal()) as { folders: Array<{ path: string }>; files: Array<{ name: string }> }
      assert.deepEqual(added.folders.map((row) => row.path), [dir])
      assert.deepEqual(added.files.map((file) => file.name), ['translated.pdf'])

      const removed = await remote.translationLibraryRemove({ path: dir }, signal()) as { folders: unknown[]; files: unknown[] }
      assert.deepEqual(removed.folders, [])
      assert.deepEqual(removed.files, [])
    } finally {
      if (previous === undefined) delete process.env.DSH_MATHMODEL_DATA_DIR
      else process.env.DSH_MATHMODEL_DATA_DIR = previous
    }
  })
})

test('译文库端点拒绝非字符串路径', () => {
  const remote = new MathModelRemote(new Context(), { tools: {} })
  // 参数校验是同步抛的（在 fileOperation 之前），所以用 assert.throws 而不是 rejects。
  assert.throws(
    () => remote.translationLibraryAdd({ path: 42 }, signal()),
    (error: unknown) => (error as { code?: string }).code === 'mathmodel/invalid-args',
  )
})
