import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { access, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { generateText } from '../src/remote/generation.js'
import { MathModelRemote } from '../src/remote/index.js'
import { runnerSource } from '../src/remote/figure.js'
import { initProject } from '../src/project.js'
import { buildTranslateConfig, writeTranslateConfig } from '../src/translate/workspace.js'
import { withTempDir } from './helpers.js'

const OPTIONS = { valueMatchDigits: 4, listLimit: 6, maxIssues: 200, untrackedMinDigits: 5, maxReviewRounds: 4, reviewPassScore: 80 }
const SINGLE_REVIEW = { ...OPTIONS, reviewEnsemble: 1 }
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

function remote(ctx: Context, options: import('../src/tools/shared.js').ToolOptions = OPTIONS): MathModelRemote {
  return new MathModelRemote(ctx, { tools: {}, options, guidesDir: GUIDES })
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

/** NeurIPS 审稿表形状；Overall=8 折算 score=80。 */
function neurips(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    THOUGHT: '整体扎实，评估略薄。',
    Summary: '一篇关于分层学习率的论文。',
    Strengths: ['动机清楚', '消融充分'],
    Weaknesses: ['只在单一数据集上验证'],
    Originality: 3,
    Quality: 3,
    Clarity: 4,
    Significance: 3,
    Questions: ['对更大模型是否成立？'],
    Limitations: ['未测多语种'],
    'Ethical Concerns': false,
    Soundness: 3,
    Presentation: 3,
    Contribution: 3,
    Overall: 8,
    Confidence: 4,
    Decision: 'Accept',
    ...overrides,
  })
}

test('reviewRun 用当前模型跑 ensemble 审稿并登记轮次', async () => {
  await withTempDir(async (dir) => {
    await initProject(dir, { kind: 'paper', title: '审稿', language: 'zh', engine: 'markdown' }, signal())
    await writeFile(join(dir, 'paper/main.md'), '# Paper\n\nA complete paragraph with enough content.\n')
    const service = remote(fakeContext(`THOUGHT: 记录。\n\nREVIEW JSON:\n\`\`\`json\n${neurips()}\n\`\`\``))
    const result = await service.reviewRun(dir, 1, 'executor-a', 0, signal()) as {
      round: { round: number; reviewer: string; score: number; decision: string; opinions: unknown[]; dimensions: { overall: number } }
      passed: boolean
      reviewers: number
      ensemble: boolean
    }
    assert.equal(result.round.round, 1)
    assert.equal(result.round.reviewer, 'reviewer-a')
    assert.equal(result.round.score, 80)
    assert.equal(result.round.dimensions.overall, 8)
    assert.equal(result.round.decision, 'accept')
    assert.equal(result.ensemble, true)
    assert.equal(result.reviewers, 3)
    assert.equal(result.round.opinions.length, 3)
    // Overall 8 → Accept 且 80 分刚好达到默认达标线。
    assert.equal(result.passed, true)
    const stored = JSON.parse(await readFile(join(dir, '.mma/review.json'), 'utf8')) as { rounds: Array<{ score: number; dimensions: { soundness: number } }> }
    assert.equal(stored.rounds[0].score, 80)
    assert.equal(stored.rounds[0].dimensions.soundness, 3)
  })
})

test('reviewEnsemble=1 时沿用单审的 score/issues 形状', async () => {
  await withTempDir(async (dir) => {
    await initProject(dir, { kind: 'paper', title: '审稿', language: 'zh', engine: 'markdown' }, signal())
    await writeFile(join(dir, 'paper/main.md'), '# Paper\n\nContent.\n')
    const output = JSON.stringify({ score: 86, issues: [{ severity: 'warn', message: '补充敏感性分析' }], summary: '整体扎实' })
    const service = remote(fakeContext(output), SINGLE_REVIEW)
    const result = await service.reviewRun(dir, 1, 'executor-a', 0, signal()) as { round: { score: number; reviewer: string }; passed: boolean; ensemble: boolean }
    assert.equal(result.round.score, 86)
    assert.equal(result.round.reviewer, 'reviewer-a')
    assert.equal(result.passed, true)
    assert.equal(result.ensemble, false)
  })
})

test('ensemble 审稿把弱点转成 issues，低分时报 error', async () => {
  await withTempDir(async (dir) => {
    await initProject(dir, { kind: 'paper', title: '审稿', language: 'zh', engine: 'markdown' }, signal())
    await writeFile(join(dir, 'paper/main.md'), '# Paper\n\nContent long enough to review here.\n')
    const service = remote(fakeContext(`REVIEW JSON:\n\`\`\`json\n${neurips({ Overall: 3, Decision: 'Reject' })}\n\`\`\``))
    const result = await service.reviewRun(dir, 2, 'executor-a', 0, signal()) as { round: { score: number; decision: string; issues: Array<{ severity: string }> }; passed: boolean }
    assert.equal(result.round.score, 30)
    assert.equal(result.round.decision, 'reject')
    assert.ok(result.round.issues.length > 0)
    assert.equal(result.round.issues[0].severity, 'error')
    assert.equal(result.passed, false)
  })
})

test('reviewRun 拒绝评审者与执行者同模型', async () => {
  await withTempDir(async (dir) => {
    await initProject(dir, { kind: 'paper', title: '审稿', language: 'zh', engine: 'markdown' }, signal())
    await writeFile(join(dir, 'paper/main.md'), '# Paper\n\nContent.\n')
    const service = remote(fakeContext(`REVIEW JSON:\n\`\`\`json\n${neurips()}\n\`\`\``, { provider: 'p', model: 'same-model' }))
    await assert.rejects(
      service.reviewRun(dir, 1, 'same-model', 0, signal()),
      (error: unknown) => (error as { code?: string }).code === 'mathmodel/invalid-args',
    )
    await assert.rejects(access(join(dir, '.mma/review.json')))
  })
})

test('ensemble 数值维度取多路均值，不被单一路意见带偏', async () => {
  await withTempDir(async (dir) => {
    await initProject(dir, { kind: 'paper', title: '审稿', language: 'zh', engine: 'markdown' }, signal())
    await writeFile(join(dir, 'paper/main.md'), '# Paper\n\nEnough body text for the reviewer to read.\n')
    const ctx = new Context()
    let call = 0
    const outputs = [neurips({ Overall: 9, Soundness: 4 }), neurips({ Overall: 5, Soundness: 2 }), neurips({ Overall: 7, Soundness: 3 })]
    ctx.reflect.provide('agentDefaultModel', { currentSelection: () => ({ provider: 'p', model: 'meta-a' }) })
    ctx.reflect.provide('llm', {
      async *stream() {
        // 前 3 路审稿各一次，元审再取剩下的输出。
        const text = outputs[Math.min(call, outputs.length - 1)]
        call += 1
        yield { type: 'text-delta', index: 0, text }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    })
    const result = await remote(ctx, { ...OPTIONS, reviewEnsemble: 3, reviewReflections: 1 }).reviewRun(dir, 1, 'executor-a', 0, signal()) as {
      round: { dimensions: { soundness: number; overall: number }; score: number }
    }
    // (4+2+3)/3 = 3，(9+5+7)/3 = 7
    assert.equal(result.round.dimensions.soundness, 3)
    assert.equal(result.round.dimensions.overall, 7)
    assert.equal(result.round.score, 70)
  })
})

test('runner 沙箱拒绝生成代码创建子进程越界写文件', async () => {
  await withTempDir(async (dir) => {
    const root = join(dir, 'workspace')
    await mkdir(root, { recursive: true })
    await writeFile(join(root, 'runner.py'), runnerSource(root), 'utf8')
    await writeFile(join(root, 'evil.py'), [
      'import subprocess, sys',
      'subprocess.run([sys.executable, "-c", "open(\'outside.txt\', \'w\').write(\'x\')"], check=True)',
      '',
    ].join('\n'), 'utf8')
    const child = spawnSync('python', ['runner.py', 'evil.py'], { cwd: root, encoding: 'utf8' })
    assert.notEqual(child.status, 0, '子进程创建应被 audit hook 拒绝')
    assert.equal(existsSync(join(root, 'outside.txt')), false)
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
        const match = /^python '([^']+)' '([^']+)'$/.exec(spec.command)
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
