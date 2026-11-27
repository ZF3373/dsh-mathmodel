import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { MathModelRemote } from '../src/remote/index.js'
import { initProject, readProject } from '../src/project.js'
import { normalizeIdeaName, readIdeas, renderIdeaReport, toIdea, upsertIdeas } from '../src/ideation/state.js'
import { inspectProject } from '../src/inspect.js'
import { withTempDir } from './helpers.js'

const OPTIONS = {
  valueMatchDigits: 4, listLimit: 6, maxIssues: 200, untrackedMinDigits: 5, maxReviewRounds: 4, reviewPassScore: 80,
  ideaCount: 2, ideaReflections: 1, noveltyRounds: 2, searchLimit: 5, reviewEnsemble: 1, reviewReflections: 1,
}
const signal = () => new AbortController().signal

/** 每次调用都回同一串文本的假宿主模型。 */
function fakeContext(output: string, model = 'ideator-a'): Context {
  const ctx = new Context()
  ctx.reflect.provide('agentDefaultModel', { currentSelection: () => ({ provider: 'provider-a', model }) })
  ctx.reflect.provide('llm', {
    async *stream(options: { messages: unknown[] }) {
      assert.ok(Array.isArray(options.messages) && options.messages.length >= 1)
      yield { type: 'text-delta', index: 0, text: output }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  })
  return ctx
}

function remote(ctx: Context): MathModelRemote {
  return new MathModelRemote(ctx, { tools: {}, options: OPTIONS, guidesDir: fileURLToPath(new URL('../../guides/', import.meta.url)) })
}

function ideaJson(name: string, overrides: Record<string, unknown> = {}): string {
  return `THOUGHT: 这个想法能在现有脚本上验证，改动集中在优化器构造。

NEW IDEA JSON:
\`\`\`json
${JSON.stringify({ Name: name, Title: `分层学习率让 transformer 更快收敛（${name}）`, Experiment: '按层深分配 lr，扫 3 组倍率并与统一 lr 对照，记录收敛步数与验证损失。', Interestingness: 8, Feasibility: 7, Novelty: 6, ...overrides }, null, 2)}
\`\`\``
}

test('toIdea 收敛模型的松散输出：名称规范、越界夹回、缺字段整条丢弃', () => {
  const ok = toIdea({ Name: '  Layer Wise LR ', Title: 'T', Experiment: 'E', Interestingness: 99, Feasibility: -3, Novelty: 6.4 }, '2026-01-01T00:00:00.000Z', '动机说明')
  assert.ok(ok)
  assert.equal(ok.name, 'layer_wise_lr')
  assert.equal(ok.interestingness, 10)
  assert.equal(ok.feasibility, 1)
  assert.equal(ok.novelty, 6)
  assert.equal(ok.motivation, '动机说明')
  assert.equal(toIdea({ Name: 'x', Title: '', Experiment: 'E' }, '2026-01-01T00:00:00.000Z'), null)
  assert.equal(toIdea('not an object', '2026-01-01T00:00:00.000Z'), null)
})

test('normalizeIdeaName 处理符号与非 ASCII 名，落到不会为空的标识', () => {
  assert.equal(normalizeIdeaName('Dual-Scale  Denoise!'), 'dual-scale_denoise')
  // 非 ASCII 会被清成空串，此时补时间戳兜底，只断言形状不锁死时刻。
  assert.match(normalizeIdeaName('中文想法'), /^idea-[a-z0-9]+$/)
  assert.match(normalizeIdeaName('???'), /^idea-[a-z0-9]+$/)
})

test('upsertIdeas 按 name 覆盖，且不清掉已得出的新颖性结论', async () => {
  await withTempDir(async (dir) => {
    const createdAt = '2026-01-01T00:00:00.000Z'
    await upsertIdeas(dir, [{ name: 'a', title: 'A', experiment: 'E', interestingness: 6, feasibility: 6, novelty: 6, novel: true, evidence: ['smith2024'], createdAt }], '方向一', signal())
    const first = await readIdeas(dir, signal())
    assert.equal(first.direction, '方向一')
    assert.equal(first.ideas.length, 1)
    const { added, updated } = await upsertIdeas(dir, [{ name: 'a', title: 'A2', experiment: 'E2', interestingness: 9, feasibility: 9, novelty: 9, createdAt }], undefined, signal())
    assert.deepEqual({ added, updated }, { added: 0, updated: 1 })
    const after = await readIdeas(dir, signal())
    assert.equal(after.ideas[0].title, 'A2')
    assert.equal(after.ideas[0].novel, true)
    assert.deepEqual(after.ideas[0].evidence, ['smith2024'])
    // 没给新方向时保留原来的
    assert.equal(after.direction, '方向一')
  })
})

test('renderIdeaReport 按总分排序并给出可判定的表格', () => {
  const archive = {
    version: 1 as const,
    ideas: [
      { name: 'low', title: '低分想法', experiment: 'E', interestingness: 2, feasibility: 2, novelty: 2, createdAt: '2026-01-01T00:00:00.000Z' },
      { name: 'high', title: '高分想法', experiment: 'E', interestingness: 9, feasibility: 9, novelty: 9, novel: false, evidence: ['k1'], createdAt: '2026-01-01T00:00:00.000Z' },
    ],
    updatedAt: '2026-01-01T00:00:00.000Z',
  }
  const text = renderIdeaReport(archive, '某项目')
  assert.ok(text.indexOf('高分想法') < text.indexOf('低分想法'))
  assert.match(text, /撞车/)
  assert.match(text, /`k1`/)
  assert.match(text, /共 2 个想法/)
})

test('面板 generateIdeas 一次生成想法档案与 IDEA_REPORT，并让 idea 步骤判定为完成', async () => {
  await withTempDir(async (dir) => {
    await initProject(dir, { kind: 'paper', title: '想法生成', language: 'zh', engine: 'markdown' }, signal())
    await mkdir(join(dir, 'code'), { recursive: true })
    await writeFile(join(dir, 'code/experiment.py'), 'import argparse\nparser = argparse.ArgumentParser()\n')
    const service = remote(fakeContext(ideaJson('layer_wise_lr')))
    const result = await service.generateIdeas(dir, { direction: '小样本泛化', count: 2 }, signal()) as {
      added: number
      report: string
      ideas: Array<{ name: string }>
      skipped: string[]
    }
    assert.equal(result.added, 2)
    assert.equal(result.report, 'reports/IDEA_REPORT.md')
    assert.equal(result.skipped.length, 0)
    const names = result.ideas.map((idea) => idea.name)
    assert.deepEqual(new Set(names).size, 2, `两条想法标识不能撞车：${names.join(', ')}`)
    const report = await readFile(join(dir, 'reports/IDEA_REPORT.md'), 'utf8')
    assert.match(report, /研究想法清单/)
    const archive = JSON.parse(await readFile(join(dir, '.mma/ideas.json'), 'utf8')) as { direction: string; ideas: unknown[] }
    assert.equal(archive.direction, '小样本泛化')
    assert.equal(archive.ideas.length, 2)

    const project = await readProject(dir, signal())
    const checked = await inspectProject(dir, project, { scope: 'all', valueMatchDigits: 4, listLimit: 6, untrackedMinDigits: 5, maxIssues: 200 }, signal())
    assert.ok(!checked.issues.some((issue) => issue.code === 'IDEA_THIN'))
  })
})

test('generateIdeas 反复调用不重复出题：档案会回喂并撞名加后缀', async () => {
  await withTempDir(async (dir) => {
    await initProject(dir, { kind: 'paper', title: '去重', language: 'zh', engine: 'markdown' }, signal())
    const service = remote(fakeContext(ideaJson('same_name')))
    await service.generateIdeas(dir, { count: 1 }, signal())
    const second = await service.generateIdeas(dir, { count: 1 }, signal()) as { ideas: Array<{ name: string }> }
    const names = second.ideas.map((idea) => idea.name)
    assert.equal(new Set(names).size, names.length)
  })
})

test('长想法名撞车加后缀时仍符合 64 字符上限，档案可读', async () => {
  await withTempDir(async (dir) => {
    await initProject(dir, { kind: 'paper', title: '长名去重', language: 'zh', engine: 'markdown' }, signal())
    const service = remote(fakeContext(ideaJson('a'.repeat(64))))
    const result = await service.generateIdeas(dir, { count: 2 }, signal()) as { ideas: Array<{ name: string }> }
    const names = result.ideas.map((idea) => idea.name)
    assert.equal(new Set(names).size, 2)
    assert.ok(names.every((name) => name.length <= 64), names.join(','))
    assert.equal((await readIdeas(dir, signal())).ideas.length, 2)
  })
})

test('generateIdeas 模型输出不可解析时报 invalid-response，且不落半成品档案', async () => {
  await withTempDir(async (dir) => {
    await initProject(dir, { kind: 'paper', title: '坏输出', language: 'zh', engine: 'markdown' }, signal())
    const service = remote(fakeContext('我需要想一想，但没有 JSON。'))
    await assert.rejects(service.generateIdeas(dir, { count: 1 }, signal()), (error: unknown) => (error as { code?: string }).code === 'mathmodel/invalid-response')
    await assert.rejects(readFile(join(dir, '.mma/ideas.json'), 'utf8'))
  })
})

test('refineIdea 保留标识与新颖性结论，removeIdea 同步重渲染报告', async () => {
  await withTempDir(async (dir) => {
    await initProject(dir, { kind: 'paper', title: '精炼', language: 'zh', engine: 'markdown' }, signal())
    const created = await remote(fakeContext(ideaJson('keep_me'))).generateIdeas(dir, { count: 1 }, signal()) as { ideas: Array<{ name: string }> }
    const name = created.ideas[0].name
    await upsertIdeas(dir, [{ ...(await readIdeas(dir, signal())).ideas[0], novel: true, evidence: ['x2024'] }], undefined, signal())

    const refined = await remote(fakeContext(ideaJson('ignored_name', { Title: '改过标题', Interestingness: 10 }))).refineIdea(dir, { name, instruction: '再收紧' }, signal()) as { idea: { name: string; novel?: boolean; reflections?: number; title: string } }
    assert.equal(refined.idea.name, name)
    assert.equal(refined.idea.novel, true)
    assert.equal(refined.idea.title, '改过标题')
    assert.ok((refined.idea.reflections ?? 0) >= 1)

    await assert.rejects(remote(fakeContext(ideaJson('x'))).refineIdea(dir, { name: 'nope' }, signal()), (error: unknown) => (error as { code?: string }).code === 'mathmodel/invalid-args')

    const removed = await remote(fakeContext('unused')).removeIdea(dir, name, signal()) as { removed: boolean }
    assert.equal(removed.removed, true)
    assert.equal((await readIdeas(dir, signal())).ideas.length, 0)
    assert.match(await readFile(join(dir, 'reports/IDEA_REPORT.md'), 'utf8'), /共 0 个想法/)
  })
})
