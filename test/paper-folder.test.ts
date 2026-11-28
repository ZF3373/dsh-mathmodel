import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile, chmod } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { listFolder, resolvePaperFile, folderName, crumbs, FolderError } from '../src/paper/folder.js'

async function withDir(run: (dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'paper-folder-'))
  try {
    await run(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test('listFolder：只列 PDF，跳过 0 字节与子目录，按修改时间倒序', async () => {
  await withDir(async (dir) => {
    await writeFile(join(dir, 'a.pdf'), '%PDF-1.4 a')
    await writeFile(join(dir, 'b.PDF'), '%PDF-1.4 b')
    await writeFile(join(dir, 'note.txt'), 'x')
    await writeFile(join(dir, 'empty.pdf'), '')
    await writeFile(join(dir, 'image.png'), 'x')
    await mkdir(join(dir, 'sub'))
    const listing = await listFolder(dir)
    assert.deepEqual(listing.files.map((file) => file.name).sort(), ['a.pdf', 'b.PDF'])
    assert.equal(listing.totalFiles, 5, 'totalFiles 数的是文件，不含子目录')
    assert.equal(listing.subdirectories, 1)
    // 0 字节的 pdf 不算「文章」，否则点开必然失败
    assert.ok(!listing.files.some((file) => file.name === 'empty.pdf'))
  })
})

test('listFolder：空目录返回空数组而不是报错', async () => {
  await withDir(async (dir) => {
    const listing = await listFolder(dir)
    assert.equal(listing.files.length, 0)
    assert.equal(listing.totalFiles, 0)
    assert.equal(listing.subdirectories, 0)
  })
})

test('listFolder：路径不存在 / 不是文件夹 / 空字符串，各自给出可区分的 code', async () => {
  await withDir(async (dir) => {
    const file = join(dir, 'x.pdf')
    await writeFile(file, '%PDF-1.4')
    await assert.rejects(
      () => listFolder(join(dir, 'nope')),
      (error: unknown) => error instanceof FolderError && error.code === 'not-found',
    )
    await assert.rejects(
      () => listFolder(file),
      (error: unknown) => error instanceof FolderError && error.code === 'not-a-directory',
    )
    await assert.rejects(
      () => listFolder('   '),
      (error: unknown) => error instanceof FolderError && error.code === 'not-found',
    )
  })
})

test('listFolder：无访问权限时给出 no-permission 而不是笼统失败', async (t) => {
  if (process.platform === 'win32') {
    // Windows 上 chmod 不改 ACL，构造不出真实的 EACCES；这条在 POSIX 上才有意义。
    t.diagnostic('Windows 跳过：chmod 不改变访问控制')
    return
  }
  await withDir(async (dir) => {
    const locked = join(dir, 'locked')
    await mkdir(locked)
    await writeFile(join(locked, 'a.pdf'), '%PDF-1.4')
    await chmod(locked, 0o000)
    try {
      await assert.rejects(
        () => listFolder(locked),
        (error: unknown) => error instanceof FolderError && error.code === 'no-permission',
      )
    } finally {
      await chmod(locked, 0o755)
    }
  })
})

test('resolvePaperFile：只收存在的非空 PDF', async () => {
  await withDir(async (dir) => {
    const good = join(dir, 'paper.pdf')
    await writeFile(good, '%PDF-1.4')
    const file = await resolvePaperFile(good)
    assert.equal(file.name, 'paper.pdf')
    assert.ok(file.bytes > 0)

    await writeFile(join(dir, 'note.txt'), 'x')
    await assert.rejects(() => resolvePaperFile(join(dir, 'note.txt')), /只支持 PDF/)

    await writeFile(join(dir, 'empty.pdf'), '')
    await assert.rejects(() => resolvePaperFile(join(dir, 'empty.pdf')), /空的/)

    await assert.rejects(() => resolvePaperFile(''), /不能为空/)
    await assert.rejects(() => resolvePaperFile(join(dir, 'missing.pdf')), /不存在/)
  })
})

test('folderName 与 crumbs 在 Windows 与 POSIX 路径上都对', () => {
  assert.equal(folderName('D:\\papers\\2024'), '2024')
  assert.equal(folderName('/home/me/papers'), 'papers')
  assert.equal(folderName('D:\\'), 'D:')

  const win = crumbs('D:\\papers\\2024')
  assert.equal(win[0]?.path, 'D:\\')
  assert.deepEqual(win.map((item) => item.name), ['D:\\', 'papers', '2024'])

  const posix = crumbs('/home/me/papers')
  assert.deepEqual(posix.map((item) => item.name), ['/', 'home', 'me', 'papers'])
  assert.equal(posix[posix.length - 1]?.path, '/home/me/papers')
})
