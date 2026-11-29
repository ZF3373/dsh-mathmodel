import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { listFigureVersions, restoreFigureVersion } from '../src/remote/figure.js'
import { copySample, withTempDir } from './helpers.js'

const FIG = 'figures/fig_fit.pdf'

test('历史版本：列出备份、恢复留档、非法编号拒绝', async () => {
  await withTempDir(async (dir) => {
    const project = await copySample(dir)
    assert.deepEqual(await listFigureVersions(project, FIG), [])

    const original = await readFile(join(project, FIG))
    const oldBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x01, 0x02, 0x03])
    const versionId = `figure-${Date.now()}-test-version`
    await mkdir(join(project, '.mma', 'backups', versionId, 'figures'), { recursive: true })
    await writeFile(join(project, '.mma', 'backups', versionId, FIG), oldBytes)

    const versions = await listFigureVersions(project, FIG)
    assert.equal(versions.length, 1)
    assert.equal(versions[0]?.id, versionId)
    assert.equal(versions[0]?.bytes, oldBytes.byteLength)
    assert.equal(versions[0]?.hasCode, false)

    const restored = await restoreFigureVersion(project, FIG, versionId)
    assert.equal(restored.restored, FIG)
    assert.deepEqual(new Uint8Array(await readFile(join(project, FIG))), oldBytes, '当前图应被备份覆盖')
    // 恢复前的当前状态也留了一份新备份，内容等于原图。
    const after = await listFigureVersions(project, FIG)
    assert.equal(after.length, 2)
    const rollback = after.find((version) => restored.backup.endsWith(version.id))
    assert.ok(rollback, '恢复动作自身要留档')
    assert.deepEqual(await readFile(join(project, restored.backup, FIG)), original)

    await assert.rejects(restoreFigureVersion(project, FIG, '../../etc'), /非法的版本编号/)
    await assert.rejects(restoreFigureVersion(project, FIG, 'figure-1-missing'), /没有这张图/)
  })
})

test('历史版本：备份含代码时一并恢复', async () => {
  await withTempDir(async (dir) => {
    const project = await copySample(dir)
    const codeRel = 'code/figures/fig_fit.py'
    const versionId = `figure-${Date.now()}-with-code`
    await mkdir(join(project, '.mma', 'backups', versionId, 'figures'), { recursive: true })
    await mkdir(join(project, '.mma', 'backups', versionId, 'code', 'figures'), { recursive: true })
    await writeFile(join(project, '.mma', 'backups', versionId, FIG), new Uint8Array([1]))
    await writeFile(join(project, '.mma', 'backups', versionId, codeRel), '# old plot code\n')
    await mkdir(join(project, 'code', 'figures'), { recursive: true })
    await writeFile(join(project, codeRel), '# current plot code\n')

    const versions = await listFigureVersions(project, FIG)
    assert.equal(versions[0]?.hasCode, true)
    const restored = await restoreFigureVersion(project, FIG, versionId)
    assert.equal(restored.code, codeRel)
    assert.equal(await readFile(join(project, codeRel), 'utf8'), '# old plot code\n')
  })
})