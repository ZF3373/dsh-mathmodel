import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { initProject } from '../src/project.js'
import { bibEntriesFromLibrary, balanceBraces, exportBib, writeupBrief } from '../src/remote/writeup.js'
import { rankIdeas, tallyDuels } from '../src/remote/ideation.js'
import { withTempDir } from './helpers.js'
import type { LibraryEntry } from '../src/types.js'

const signal = () => new AbortController().signal
/** writeup 端点不调模型，但 rankIdeas 要一个能报 model-unavailable 的假宿主。 */
const emptyCtx = {} as never

const ENTRY_A: LibraryEntry = {
  key: 'smith2024deep',
  title: 'Deep {NLP} Models for tabular data',
  authors: ['Alice Smith', 'Bob Lee'],
  year: 2024,
  venue: 'NeurIPS 2024',
  doi: '10.1234/foo',
  url: 'https://example.org/a',
  registeredAt: '2026-01-01T00:00:00.000Z',
}

const ENTRY_B: LibraryEntry = {
  key: 'lee2023notes',
  title: 'Course notes: optimization',
  authors: ['Bob Lee'],
  year: 2023,
  url: 'https://example.org/b',
  registeredAt: '2026-01-02T00:00:00.000Z',
}

test('balanceBraces 保住成对花括号、补齐悬空的 {、丢掉多余的 }', () => {
  assert.equal(balanceBraces('Deep {NLP} Models'), 'Deep {NLP} Models')
  // 悬空的 { 补齐成闭合的组，比丢弃更保守：不影响 BibTeX 解析。
  assert.equal(balanceBraces('unbalanced {title'), 'unbalanced {title}')
  assert.equal(balanceBraces('stray } here'), 'stray  here')
  assert.equal(balanceBraces('open { never closed'), 'open { never closed}')
  assert.equal(balanceBraces('line1\n\tline2'), 'line1 line2')
})

test('bibEntriesFromLibrary：有 venue 出 @article，没 venue 出 @misc；键与库一致', () => {
  const bib = bibEntriesFromLibrary([ENTRY_A, ENTRY_B])
  assert.match(bib, /@article\{smith2024deep,\n  title = \{Deep \{NLP\} Models for tabular data\},\n  author = \{Alice Smith and Bob Lee\},\n  year = \{2024\},\n  journal = \{NeurIPS 2024\},\n  doi = \{10\.1234\/foo\},\n  url = \{https:\/\/example\.org\/a\},\n\}/)
  assert.match(bib, /@misc\{lee2023notes,/)
  assert.match(bib, /howpublished = \{\\url\{https:\/\/example\.org\/b\}\}/)
  assert.doesNotMatch(bib, /journal = \{Course notes/)
  // 空库返回空串，调用方据此报错而不是写空文件。
  assert.equal(bibEntriesFromLibrary([]), '')
})

test('tallyDuels：胜方加一、平局各半、不认识的键不计', () => {
  const wins = tallyDuels(['alpha', 'beta', 'gamma'], [
    { a: 'alpha', b: 'beta', winner: 'a' }, // alpha 胜 beta
    { a: 'beta', b: 'gamma', winner: 'b' }, // gamma 胜 beta
    { a: 'alpha', b: 'gamma', winner: 'tie' }, // 平局各记半胜
    // 已删除想法留下的旧对擂记录：一场里有一方不在场就不计。
    { a: 'ghost', b: 'alpha', winner: 'b' },
  ])
  assert.equal(wins.get('alpha'), 1.5)
  assert.equal(wins.get('beta'), 0)
  assert.equal(wins.get('gamma'), 1.5)
})

test('exportBib 写到论文主文件同目录的 references.bib；markdown 论文跳过', async () => {
  await withTempDir(async (dir) => {
    await initProject(dir, { kind: 'paper', title: '导出文献', language: 'zh', engine: 'typst' }, signal())
    await mkdir(join(dir, 'library'), { recursive: true })
    await writeFile(
      join(dir, 'library/papers.json'),
      JSON.stringify({ version: 1, entries: [ENTRY_A] }, null, 2),
      'utf8',
    )
    const result = await exportBib(dir, signal())
    assert.equal(result.written, 'paper/references.bib')
    assert.equal(result.entries, 1)
    const bib = await readFile(join(dir, 'paper/references.bib'), 'utf8')
    assert.match(bib, /@article\{smith2024deep/)

    // markdown 论文没有 bib 文献表：单独起一个项目测 skip 分支（initProject 幂等，engine 事后不可改）。
    await withTempDir(async (mdDir) => {
      await initProject(mdDir, { kind: 'paper', title: '导出文献', language: 'zh', engine: 'markdown' }, signal())
      await mkdir(join(mdDir, 'library'), { recursive: true })
      await writeFile(join(mdDir, 'library/papers.json'), JSON.stringify({ version: 1, entries: [ENTRY_A] }, null, 2), 'utf8')
      const skipped = await exportBib(mdDir, signal())
      assert.equal(skipped.skipped, true)
      assert.equal(skipped.written, null)
    })
  })
})

test('exportBib 在文献库为空时报 invalid-args', async () => {
  await withTempDir(async (dir) => {
    await initProject(dir, { kind: 'paper', title: '空库', language: 'zh', engine: 'typst' }, signal())
    await assert.rejects(
      exportBib(dir, signal()),
      (error: unknown) => error instanceof RemoteError && error.code === 'mathmodel/invalid-args',
    )
  })
})

test('writeupBrief 汇总想法、登记、图表、文献库与实验报告', async () => {
  await withTempDir(async (dir) => {
    await initProject(dir, { kind: 'paper', title: '素材包', language: 'zh', engine: 'typst' }, signal())
    await mkdir(join(dir, 'figures'), { recursive: true })
    await writeFile(join(dir, 'figures/acc.pdf'), '%', 'utf8')
    await mkdir(join(dir, 'results'), { recursive: true })
    await writeFile(
      join(dir, 'results/registry.json'),
      JSON.stringify(
        {
          version: 1,
          entries: [{ key: 'run1.acc', label: '准确率', value: 0.83, unit: '', source: 'code/experiment.py', recordedAt: '2026-01-03T00:00:00.000Z' }],
        },
        null,
        2,
      ),
      'utf8',
    )
    await mkdir(join(dir, 'reports'), { recursive: true })
    await writeFile(join(dir, 'reports/EXPERIMENT_REPORT.md'), '# 实验闭环报告\n\n主结果：run1.acc 0.83\n', 'utf8')
    await mkdir(join(dir, 'library'), { recursive: true })
    await writeFile(join(dir, 'library/papers.json'), JSON.stringify({ version: 1, entries: [ENTRY_A] }, null, 2), 'utf8')

    const brief = await writeupBrief(dir, signal())
    assert.equal(brief.report, 'reports/WRITING_BRIEF.md')
    assert.deepEqual(brief.counts, { registry: 1, figures: 1, library: 1, hasExperimentReport: true })
    const text = await readFile(join(dir, 'reports/WRITING_BRIEF.md'), 'utf8')
    assert.match(text, /# 写作素材包/)
    assert.match(text, /`run1\.acc`/)
    assert.match(text, /figures\/acc\.pdf/)
    assert.match(text, /`smith2024deep`/)
    assert.match(text, /实验报告节选/)
    assert.match(text, /还没有生成想法/)
    // 图表清单只列图片/PDF，其他扩展名不进素材包。
    await writeFile(join(dir, 'figures/notes.txt'), 'x', 'utf8')
    const again = await writeupBrief(dir, signal())
    assert.equal(again.counts.figures, 1)
  })
})

test('rankIdeas 在能参战的想法不足 2 条时报 invalid-args', async () => {
  await withTempDir(async (dir) => {
    await initProject(dir, { kind: 'paper', title: '对擂', language: 'zh', engine: 'typst' }, signal())
    await assert.rejects(
      rankIdeas(emptyCtx, dir, {}, signal()),
      (error: unknown) => error instanceof RemoteError && error.code === 'mathmodel/invalid-args',
    )
  })
})
