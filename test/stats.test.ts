import assert from 'node:assert/strict'
import test from 'node:test'
import { countChars, paperStats, pdfPageCount } from '../src/stats.js'
import { readProject } from '../src/project.js'
import { copySample, withTempDir } from './helpers.js'

test('countChars：中文按字、西文按词', () => {
  const counted = countChars('你好世界 hello world 2024')
  assert.equal(counted.cjkChars, 4)
  assert.equal(counted.latinWords, 3)
  assert.equal(counted.chars, 7)
})

test('pdfPageCount：页树 /Count 优先，读不到返回 null', () => {
  const fake = Buffer.from('%PDF-1.7\n1 0 obj\n<< /Type /Pages /Count 12 /Kids [2 0 R] >>\nendobj\n%%EOF', 'latin1')
  assert.equal(pdfPageCount(fake), 12)
  const reversed = Buffer.from('<< /Count 9 /Type /Pages >>', 'latin1')
  assert.equal(pdfPageCount(reversed), 9)
  assert.equal(pdfPageCount(Buffer.from('not a pdf at all')), null)
})

test('paperStats：样例项目有字数、没编译则页数为 null', async () => {
  await withTempDir(async (dir) => {
    const project = await copySample(dir)
    const config = await readProject(project)
    const stats = await paperStats(project, config, 20)
    assert.equal(stats.loaded, true)
    assert.ok(stats.chars > 0)
    assert.ok(stats.files.length > 0)
    assert.equal(stats.pdfPages, null)
    assert.equal(stats.pdfPath, null)
    assert.equal(stats.overLimit, false)
    assert.equal(stats.pageLimit, 20)
  })
})

test('paperStats：竞赛超页仅提醒', async () => {
  await withTempDir(async (dir) => {
    const project = await copySample(dir)
    const config = await readProject(project)
    // 造一个 30 页的假编译产物，验证 overLimit 判定。
    const { writeFile } = await import('node:fs/promises')
    const { join } = await import('node:path')
    await writeFile(join(project, 'paper', 'main.pdf'), Buffer.from('<< /Type /Pages /Count 30 >>', 'latin1'))
    const stats = await paperStats(project, config, 20)
    assert.equal(stats.pdfPages, 30)
    assert.equal(stats.overLimit, true)
    const research = await paperStats(project, { ...config, kind: 'paper' }, 20)
    assert.equal(research.overLimit, false, '科研侧不受竞赛页数上限约束')
  })
})