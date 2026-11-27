import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { access, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { generateText } from '../src/remote/generation.js'
import { MathModelRemote } from '../src/remote/index.js'
import { initProject } from '../src/project.js'
import { buildTranslateConfig, writeTranslateConfig } from '../src/translate/workspace.js'
import { withTempDir } from './helpers.js'

const OPTIONS = { valueMatchDigits: 4, listLimit: 6, maxIssues: 200, untrackedMinDigits: 5, maxReviewRounds: 4, reviewPassScore: 80 }
const GUIDES = fileURLToPath(new URL('../../guides/', import.meta.url))
const signal = () => new AbortController().signal

function fakeContext(output: string, selection = { provider: 'provider-a', model: 'reviewer-a' }): Context {
  const ctx = new Context()
  ctx.reflect.provide('agentDefaultModel', { currentSelection: () => selection })
  ctx.reflect.provide('llm', {
    async *stream(options: { provider: string; model: string; system?: string; messages: unknown[] }) {
      assert.equal(options.provider, selection.provider)
      assert.equal(options.model, selection.model)
      yield { type: 'text-delta', index: 0, text: output.slice(0, 3) }
      yield { type: 'text-delta', index: 0, text: output.slice(3) }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  })
  return ctx
}

function remote(ctx: Context): MathModelRemote {
  return new MathModelRemote(ctx, { tools: {}, options: OPTIONS, guidesDir: GUIDES })
}

test('generateText 使用宿主当前模型并拼接文本流', async () => {
  const ctx = fakeContext('abcdef')
  const result = await generateText(ctx, 'system', 'user', signal())
  assert.equal(result.text, 'abcdef')
  assert.equal(result.provider, 'provider-a')
  assert.equal(result.model, 'reviewer-a')
})

test('translateContinue 直接生成并写回下一节译文', async () => {
  await withTempDir(async (dir) => {
    await initProject(dir, { kind: 'contest', title: '翻译', language: 'zh', engine: 'markdown', subProblems: 1 }, signal())
    await writeFile(join(dir, 'source.md'), '# Title\n\nHello 42.\n')
    await writeTranslateConfig(dir, buildTranslateConfig({ source: 'source.md', target: 'target.md', targetLang: 'zh', engine: 'markdown' }), signal())
    const service = remote(fakeContext('# 标题\n\n你好 42。\n'))
    const result = await service.translateContinue(dir, signal()) as { file: string; sectionIndex: number; written: string }
    assert.equal(result.file, 'target.md')
    assert.equal(result.sectionIndex, 1)
    assert.equal(result.written, 'target.md')
    assert.equal(await readFile(join(dir, 'target.md'), 'utf8'), '# 标题\n\n你好 42。\n')
  })
})

test('reviewRun 用当前模型生成评审并登记轮次', async () => {
  await withTempDir(async (dir) => {
    await initProject(dir, { kind: 'paper', title: '审稿', language: 'zh', engine: 'markdown' }, signal())
    await writeFile(join(dir, 'paper/main.md'), '# Paper\n\nA complete paragraph with enough content.\n')
    const output = JSON.stringify({ score: 86, issues: [{ severity: 'warn', message: '补充敏感性分析' }], summary: '整体扎实' })
    const service = remote(fakeContext(output))
    const result = await service.reviewRun(dir, 1, 'executor-a', signal()) as { round: { round: number; reviewer: string; score: number }; passed: boolean }
    assert.equal(result.round.round, 1)
    assert.equal(result.round.reviewer, 'reviewer-a')
    assert.equal(result.round.score, 86)
    assert.equal(result.passed, true)
    const stored = JSON.parse(await readFile(join(dir, '.mma/review.json'), 'utf8')) as { rounds: Array<{ score: number }> }
    assert.equal(stored.rounds[0].score, 86)
  })
})

test('reviewRun 拒绝评审者与执行者同模型', async () => {
  await withTempDir(async (dir) => {
    await initProject(dir, { kind: 'paper', title: '审稿', language: 'zh', engine: 'markdown' }, signal())
    await writeFile(join(dir, 'paper/main.md'), '# Paper\n\nContent.\n')
    const service = remote(fakeContext('{"score":90,"issues":[]}', { provider: 'p', model: 'same-model' }))
    await assert.rejects(
      service.reviewRun(dir, 1, 'same-model', signal()),
      (error: unknown) => (error as { code?: string }).code === 'mathmodel/invalid-args',
    )
    await assert.rejects(access(join(dir, '.mma/review.json')))
  })
})

test('figureReplan 执行生成代码后替换图片并备份原文件', async () => {
  await withTempDir(async (dir) => {
    await initProject(dir, { kind: 'paper', title: '图表', language: 'zh', engine: 'markdown' }, signal())
    await writeFile(join(dir, 'figures/fig.png'), 'old-image')
    await mkdir(join(dir, 'code/figures'), { recursive: true })
    await writeFile(join(dir, 'code/figures/fig.py'), 'old-code')
    const script = "from pathlib import Path\nPath('OUTPUT_PATH').write_bytes(b'new-image')\n"
    const ctx = fakeContext(script)
    ctx.reflect.provide('shell', {
      resolve: (request: { command: string; workdir: string; timeoutMs: number }) => ({ ...request, onExpiry: 'kill', stdoutMaxBytes: 65536, sandboxPolicy: undefined }),
      execute: async (spec: { command: string; workdir: string }) => {
        const match = /^python "([^"]+)" "([^"]+)"$/.exec(spec.command)
        assert.ok(match)
        const code = await readFile(join(spec.workdir, match[2]), 'utf8')
        const output = /Path\('([^']+)'\)\.write_bytes/.exec(code)
        assert.ok(output)
        await writeFile(join(spec.workdir, output[1]), 'new-image')
        return { result: async () => ({ exitCode: 0, stderr: { text: '' } }) }
      },
    })
    const result = await remote(ctx).figureReplan(dir, 'figures/fig.png', '改成柱状图', signal()) as { figure: string; code: string; backup: string }
    assert.equal(result.figure, 'figures/fig.png')
    assert.equal(result.code, 'code/figures/fig.py')
    assert.equal(await readFile(join(dir, 'figures/fig.png'), 'utf8'), 'new-image')
    assert.ok((await readFile(join(dir, 'code/figures/fig.py'), 'utf8')).includes('OUTPUT_PATH') === false)
    const backupFiles = await readdir(join(dir, '.mma/backups'), { recursive: true })
    assert.ok(backupFiles.some((path) => path.endsWith('fig.png')))
    assert.ok(backupFiles.some((path) => path.endsWith('fig.py')))
  })
})

test('figureReplan 执行失败时保留原图与原代码', async () => {
  await withTempDir(async (dir) => {
    await initProject(dir, { kind: 'paper', title: '图表', language: 'zh', engine: 'markdown' }, signal())
    await writeFile(join(dir, 'figures/fig.png'), 'old-image')
    await mkdir(join(dir, 'code/figures'), { recursive: true })
    await writeFile(join(dir, 'code/figures/fig.py'), 'old-code')
    const ctx = fakeContext('print("no output")')
    ctx.reflect.provide('shell', {
      resolve: (request: { command: string; workdir: string; timeoutMs: number }) => ({ ...request, onExpiry: 'kill', stdoutMaxBytes: 65536, sandboxPolicy: undefined }),
      execute: async () => ({ result: async () => ({ exitCode: 1, stderr: { text: 'boom' } }) }),
    })
    await assert.rejects(
      remote(ctx).figureReplan(dir, 'figures/fig.png', '改成柱状图', signal()),
      (error: unknown) => (error as { code?: string }).code === 'mathmodel/generation-failed',
    )
    assert.equal(await readFile(join(dir, 'figures/fig.png'), 'utf8'), 'old-image')
    assert.equal(await readFile(join(dir, 'code/figures/fig.py'), 'utf8'), 'old-code')
  })
})
