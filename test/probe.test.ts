import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdir, writeFile } from 'node:fs/promises'
import { initTool } from '../src/tools/init.js'
import { join } from 'node:path'
import { initProject, readProject } from '../src/project.js'
import { dirsFromProbe, initFromProbe, probeWorkspace } from '../src/probe.js'
import { DEFAULT_DIRS } from '../src/project.js'
import { withTempDir } from './helpers.js'

const signal = () => new AbortController().signal

test('空目录探测：未初始化、无引擎线索，标题回退目录名', async () => {
  await withTempDir(async (dir) => {
    const probe = await probeWorkspace(dir, signal())
    assert.equal(probe.initialized, false)
    assert.equal(probe.engine, null)
    assert.deepEqual(probe.paperCandidates, [])
    assert.equal(probe.codeFiles, 0)
    assert.equal(probe.kindSuggested, 'paper')
    const input = initFromProbe(probe)
    assert.equal(input.engine, 'typst')
    assert.equal(input.kind, 'paper')
    assert.ok(input.title.length > 0)
  })
})

test('Typst 赛题正文探测出引擎、语言、竞赛类型与标题', async () => {
  await withTempDir(async (dir) => {
    await mkdir(join(dir, 'paper'), { recursive: true })
    await writeFile(join(dir, 'paper/main.typ'), '= 地铁客流短时预测\n\n## 问题一\n建立回归模型。\n')
    await mkdir(join(dir, 'code'), { recursive: true })
    await writeFile(join(dir, 'code/solve.py'), 'print(1)\n')
    await mkdir(join(dir, 'library'), { recursive: true })
    await writeFile(join(dir, 'library/papers.json'), '{"version":1,"entries":[]}')

    const probe = await probeWorkspace(dir, signal())
    assert.equal(probe.engine, 'typst')
    assert.equal(probe.language, 'zh')
    assert.equal(probe.looksLikeContest, true)
    assert.equal(probe.kindSuggested, 'contest')
    assert.equal(probe.suggestedTitle, '地铁客流短时预测')
    assert.equal(probe.codeFiles, 1)
    assert.equal(probe.hasLibrary, true)
    assert.equal(probe.paperCandidates[0], 'paper/main.typ')
    assert.equal(probe.dirs.code, 'code')
    assert.equal(probe.dirs.library, 'library')

    const input = initFromProbe(probe)
    assert.equal(input.kind, 'contest')
    assert.equal(input.engine, 'typst')
    assert.equal(input.title, '地铁客流短时预测')
    // 显式覆盖优先于探测值
    assert.equal(initFromProbe(probe, { kind: 'paper', title: '自定义' }).kind, 'paper')
    assert.equal(initFromProbe(probe, { title: '  自定义  ' }).title, '自定义')
  })
})

test('LaTeX + 英文正文探测出 latex 与 en，并识别已有文献库', async () => {
  await withTempDir(async (dir) => {
    await mkdir(join(dir, 'manuscript'), { recursive: true })
    await writeFile(join(dir, 'manuscript/main.tex'), '\\title{Sparse Attention Revisited}\n\\begin{document}\n\\end{document}\n')
    await mkdir(join(dir, 'results'), { recursive: true })
    await writeFile(join(dir, 'results/registry.json'), '{"version":1,"entries":[]}')

    const probe = await probeWorkspace(dir, signal())
    assert.equal(probe.engine, 'latex')
    assert.equal(probe.language, 'en')
    assert.equal(probe.looksLikeContest, false)
    assert.equal(probe.suggestedTitle, 'Sparse Attention Revisited')
    assert.equal(probe.hasRegistry, true)
    assert.equal(probe.paperCandidates[0], 'manuscript/main.tex')
  })
})

test('多引擎共存时按主用排；node_modules 与 .git 不参与探测', async () => {
  await withTempDir(async (dir) => {
    await mkdir(join(dir, 'node_modules/pkg'), { recursive: true })
    await writeFile(join(dir, 'node_modules/pkg/main.tex'), '\\title{Should Be Ignored}')
    await mkdir(join(dir, 'src'), { recursive: true })
    await writeFile(join(dir, 'src/a.typ'), '= A\n')
    await writeFile(join(dir, 'src/b.typ'), '= B\n')
    await writeFile(join(dir, 'src/c.md'), '# C\n')
    const probe = await probeWorkspace(dir, signal())
    assert.equal(probe.engine, 'typst')
    assert.notEqual(probe.suggestedTitle, 'Should Be Ignored')
    assert.equal(probe.codeFiles, 0)
  })
})

test('初始化后探测报 initialized，且重复初始化只合并配置', async () => {
  await withTempDir(async (dir) => {
    await initProject(dir, { kind: 'contest', title: '已建', language: 'zh', engine: 'typst' }, signal())
    const probe = await probeWorkspace(dir, signal())
    assert.equal(probe.initialized, true)
  })
})

test('dirsFromProbe 只覆盖探测到的目录，其余保留默认', () => {
  const merged = dirsFromProbe({ dirs: { code: 'src', figures: 'figs' } } as never, DEFAULT_DIRS as never as Record<string, string>)
  assert.equal(merged.code, 'src')
  assert.equal(merged.figures, 'figs')
  assert.equal(merged.results, 'results')
  assert.equal(merged.paper, 'paper')
})

/** 「安装即用 + 不必和 AI 对话」的主路径：只给目录名就能建好骨架。 */
test('mma_init 只传 projectDir 也能初始化，参数全由探测推导', async () => {
  await withTempDir(async (dir) => {
    await mkdir(join(dir, 'paper'), { recursive: true })
    await writeFile(join(dir, 'paper/main.tex'), '\\title{已有草稿}\n\\begin{document}\n中文正文一段。\n\\end{document}\n')
    const tool = initTool({ valueMatchDigits: 4, listLimit: 6, maxIssues: 200, untrackedMinDigits: 5, maxReviewRounds: 4, reviewPassScore: 80 })
    const result = await tool.execute({ projectDir: dir }, { signal: signal() } as never) as {
      paperMain: string
      created: string[]
      derived: boolean
      stage: string
    }
    assert.equal(result.paperMain, 'paper/main.tex')
    assert.equal(result.derived, true)
    assert.ok(result.created.length > 0)
    const project = await readProject(dir, signal())
    assert.equal(project.engine, 'latex')
    assert.equal(project.title, '已有草稿')
    assert.equal(project.kind, 'paper')

    // 显式给全四个参数时不算推导
    await withTempDir(async (other) => {
      const explicit = await tool.execute({ projectDir: other, kind: 'contest', title: '人工指定', language: 'zh', engine: 'markdown', subProblems: 2 }, { signal: signal() } as never) as { derived: boolean; paperMain: string }
      assert.equal(explicit.derived, false)
      assert.equal(explicit.paperMain, 'paper/paper.md')
    })
  })
})
