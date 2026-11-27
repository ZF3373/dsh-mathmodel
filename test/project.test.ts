import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { MathModelError, MMA_ERROR_CODES } from '../src/errors.js'
import { buildSkeleton, initProject, readProject, validateInitInput } from '../src/project.js'
import { upsertEntries, validateEntryInput } from '../src/registry.js'
import { readRegistry } from '../src/registry.js'
import { copySample, withTempDir } from './helpers.js'

const input = { kind: 'contest' as const, title: '示例赛题', language: 'zh' as const, engine: 'typst' as const }

test('mma_init 首次调用创建配置与骨架，重复调用不覆盖已有文件', async () => {
  await withTempDir(async (dir) => {
    const first = await initProject(dir, input)
    assert.equal(first.config.paperMain, 'paper/main.typ')
    assert.equal(first.config.kind, 'contest')
    assert.ok(first.created.includes('.mma/project.json') === false, 'project.json 不算骨架文件')
    assert.ok(first.created.includes('paper/main.typ'))
    assert.ok(first.created.includes('paper/sections/01_abstract.typ'))

    await writeFile(join(dir, 'paper/sections/01_abstract.typ'), '= 摘要\n\n已经写好的摘要。\n')
    const second = await initProject(dir, { ...input, subProblems: 3, contest: 'cumcm' })
    assert.deepEqual(second.created, [])
    assert.equal(await readFile(join(dir, 'paper/sections/01_abstract.typ'), 'utf8'), '= 摘要\n\n已经写好的摘要。\n')
    const config = await readProject(dir)
    assert.equal(config.subProblems, 3)
    assert.equal(config.contest, 'cumcm')
  })
})

test('未初始化的项目抛 NOT_INITIALIZED，错误带稳定的 name 与 code', async () => {
  await withTempDir(async (dir) => {
    await assert.rejects(readProject(dir), (error: unknown) => {
      assert.ok(error instanceof MathModelError)
      assert.equal(error.name, 'MathModelError')
      assert.equal(error.code, 'MMA_NOT_INITIALIZED')
      return true
    })
  })
})

test('project.json 里的 language / engine 取值非法时报 INVALID_PROJECT', async () => {
  await withTempDir(async (dir) => {
    const project = await copySample(dir)
    const read = async () => readProject(project)
    const original = JSON.parse(await readFile(join(project, '.mma/project.json'), 'utf8')) as Record<string, unknown>

    await writeFile(join(project, '.mma/project.json'), JSON.stringify({ ...original, language: 'zh-Hans' }))
    await assert.rejects(read(), (error: unknown) => {
      assert.ok(error instanceof MathModelError)
      assert.equal(error.code, 'MMA_INVALID_PROJECT')
      assert.ok(error.message.includes('language'), error.message)
      return true
    })

    await writeFile(join(project, '.mma/project.json'), JSON.stringify({ ...original, engine: 'word' }))
    await assert.rejects(read(), (error: unknown) => {
      assert.ok(error instanceof MathModelError)
      assert.equal(error.code, 'MMA_INVALID_PROJECT')
      assert.ok(error.message.includes('engine'), error.message)
      return true
    })
  })
})

test('init 输入的约束检查覆盖 schema 表达不了的规则', () => {
  assert.deepEqual(validateInitInput({ ...input, title: '  ' }), ['title 不能为空'])
  assert.deepEqual(validateInitInput({ ...input, contest: ' ' }), ['contest 不能是空字符串，不填就省略'])
  assert.deepEqual(validateInitInput({ ...input, subProblems: 0 }), ['subProblems 必须在 1 到 20 之间'])
  assert.deepEqual(validateInitInput({ ...input, subProblems: 2.5 }), ['subProblems 必须是整数'])
  assert.deepEqual(validateInitInput({ ...input, title: '合法', subProblems: 4 }), [])
})

test('骨架按引擎与子问题数生成，引入顺序与章节文件一致', () => {
  const typst = buildSkeleton({ version: 1, title: 'T', kind: 'contest', language: 'zh', engine: 'typst', subProblems: 2, dirs: { reports: 'reports', code: 'code', figures: 'figures', results: 'results', paper: 'paper', library: 'library' }, paperMain: 'paper/main.typ' })
  const sections = typst.filter((file) => file.file.startsWith('paper/sections/'))
  assert.equal(sections.length, 11)
  assert.ok(sections.some((file) => file.file.endsWith('06_model_p1.typ')))
  assert.ok(sections.some((file) => file.file.endsWith('07_model_p2.typ')))
  const main = typst.find((file) => file.file === 'paper/main.typ')
  assert.equal(main?.content.match(/#include/g)?.length, sections.length)
  assert.ok(main?.content.includes('#include "sections/06_model_p1.typ"'))

  const latex = buildSkeleton({ version: 1, title: 'A_B', kind: 'paper', language: 'en', engine: 'latex', dirs: { reports: 'reports', code: 'code', figures: 'figures', results: 'results', paper: 'paper', library: 'library' }, paperMain: 'paper/main.tex' })
  const tex = latex.find((file) => file.file === 'paper/main.tex')
  assert.ok(tex?.content.includes('\\input{sections/01_abstract.tex}'))
  assert.equal(tex?.content.includes('ctex'), false)
  const markdown = buildSkeleton({ version: 1, title: 'T', kind: 'paper', language: 'zh', engine: 'markdown', dirs: { reports: 'reports', code: 'code', figures: 'figures', results: 'results', paper: 'paper', library: 'library' }, paperMain: 'paper/paper.md' })
  assert.equal(markdown.length, 1)
  assert.ok(markdown[0].content.includes('## 摘要'))
})

test('登记表按 key 覆盖写入并保持有序；非法条目被拒绝', async () => {
  await withTempDir(async (dir) => {
    const project = await copySample(dir)
    const config = await readProject(project)
    const violations = validateEntryInput({ key: 'Bad Key', label: '', value: NaN, source: '' }, 'entries[0]')
    assert.equal(violations.length, 4)
    assert.deepEqual(validateEntryInput({ key: 'p2.cost', label: '总成本', value: 12.5, source: 'code/problem2.py' }, 'entries[0]'), [])

    const first = await upsertEntries(project, config, [{ key: 'p2.cost', label: '总成本', value: 12.5, source: 'code/problem2.py' }], () => '2026-01-01T00:00:00.000Z')
    assert.equal(first.total, 5)
    const second = await upsertEntries(project, config, [{ key: 'p2.cost', label: '总成本', value: 11.25, source: 'code/problem2.py' }], () => '2026-01-02T00:00:00.000Z')
    assert.equal(second.stored, 1)
    assert.equal(second.total, 5)
    const registry = await readRegistry(project, config)
    assert.equal(registry.entries.find((entry) => entry.key === 'p2.cost')?.value, 11.25)
    assert.deepEqual(registry.entries.map((entry) => entry.key), [...registry.entries.map((entry) => entry.key)].sort())
  })
})

test('并发登记不会丢数据：每个路径的读改写串行化', async () => {
  await withTempDir(async (dir) => {
    const project = await copySample(dir)
    const config = await readProject(project)
    const before = (await readRegistry(project, config)).entries.length
    await Promise.all(
      Array.from({ length: 10 }, (_, batch) =>
        upsertEntries(
          project,
          config,
          [
            { key: `p1.batch${batch}.a`, label: `A${batch}`, value: batch, source: 'code/main.py' },
            { key: `p1.batch${batch}.b`, label: `B${batch}`, value: batch + 0.5, source: 'code/main.py' },
          ],
          () => '2026-01-01T00:00:00.000Z',
        ),
      ),
    )
    const registry = await readRegistry(project, config)
    assert.equal(registry.entries.length, before + 20)
  })
})

test('重复初始化保留用户改过的 paperMain，不回退成默认文件名', async () => {
  await withTempDir(async (dir) => {
    await initProject(dir, input)
    const file = join(dir, '.mma/project.json')
    await writeFile(file, JSON.stringify({ ...JSON.parse(await readFile(file, 'utf8')), paperMain: 'paper/thesis.typ' }), 'utf8')
    const second = await initProject(dir, { ...input, subProblems: 2 })
    assert.equal(second.config.paperMain, 'paper/thesis.typ')
  })
})

test('登记表里的坏条目在读取时报 INVALID_PROJECT，不让检查项崩掉', async () => {
  await withTempDir(async (dir) => {
    const project = await copySample(dir)
    const config = await readProject(project)
    await writeFile(join(project, 'results/registry.json'), JSON.stringify({ version: 1, entries: [null] }), 'utf8')
    await assert.rejects(readRegistry(project, config), (error: unknown) => {
      assert.ok(error instanceof MathModelError)
      assert.equal(error.code, MMA_ERROR_CODES.INVALID_PROJECT)
      assert.ok(error.message.includes('entries[0]'), error.message)
      return true
    })
  })
})
