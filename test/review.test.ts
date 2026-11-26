import assert from 'node:assert/strict'
import { test } from 'node:test'
import { utimes } from 'node:fs/promises'
import { join } from 'node:path'
import { ToolArgsError } from '@deepseek-ai/dsh-tools'
import { MMA_ERROR_CODES, MathModelError } from '../src/errors.js'
import { initProject } from '../src/project.js'
import { reviewTool } from '../src/tools/review.js'
import { latestRound, readReview, sortedRounds, upsertRound, validateRoundInput } from '../src/review/state.js'
import { reviewPassed, runReviewChecks } from '../src/review/checks.js'
import type { ReviewRound, ReviewState } from '../src/types.js'
import { withTempDir, writeFile } from './helpers.js'

const OPTIONS = { valueMatchDigits: 4, listLimit: 6, maxIssues: 200, untrackedMinDigits: 5, maxReviewRounds: 4, reviewPassScore: 80 }
const exec = () => ({ signal: new AbortController().signal })

function run<A, R>(tool: ReturnType<typeof reviewTool>): (args: A, exec: { signal: AbortSignal }) => Promise<R> {
  return tool.execute as unknown as (args: A, exec: { signal: AbortSignal }) => Promise<R>
}

type ReviewResult = {
  rounds: ReviewRound[]
  passed: boolean
  passScore: number
  maxRounds: number
  issues: { code: string; severity: string }[]
  next: string
}

const round = (n: number, score: number, reviewedAt = new Date().toISOString()): ReviewRound => ({
  round: n,
  reviewer: 'glm-4',
  executor: 'deepseek-chat',
  score,
  issues: [],
  reviewedAt,
})

test('validateRoundInput：自审、越界轮次与评分、坏 issues 全部拒绝', () => {
  assert.deepEqual(validateRoundInput(round(1, 85), 4, 'round'), [])
  const selfReview = validateRoundInput({ ...round(1, 85), reviewer: 'GLM-4', executor: ' glm-4 ' }, 4, 'round')
  assert.ok(selfReview.some((item) => item.includes('同一个模型')))
  assert.ok(validateRoundInput(round(0, 85), 4, 'round').some((item) => item.includes('round 必须是 1 到 4')))
  assert.ok(validateRoundInput(round(5, 85), 4, 'round').some((item) => item.includes('round 必须是 1 到 4')))
  assert.ok(validateRoundInput(round(1, 80.5), 4, 'round').some((item) => item.includes('score 必须是 0 到 100')))
  assert.ok(validateRoundInput(round(1, 101), 4, 'round').some((item) => item.includes('score 必须是 0 到 100')))
  const badIssues = validateRoundInput(
    { ...round(1, 85), issues: [{ severity: 'fatal', message: 'x' }, { severity: 'warn', message: ' ' }] },
    4,
    'round',
  )
  assert.ok(badIssues.some((item) => item.includes('severity 只能是 error 或 warn')))
  assert.ok(badIssues.some((item) => item.includes('message 必须是 1–500')))
  assert.ok(validateRoundInput({ ...round(1, 85), summary: 'x'.repeat(2001) }, 4, 'round').some((item) => item.includes('summary')))
})

test('upsertRound 按轮次覆盖并排序；readReview 未登记返回 null', async () => {
  await withTempDir(async (dir) => {
    assert.equal(await readReview(dir), null)
    assert.deepEqual(sortedRounds(null), [])
    assert.equal(latestRound(null), undefined)
    await upsertRound(dir, round(2, 70))
    await upsertRound(dir, round(1, 60))
    const state = await readReview(dir)
    assert.deepEqual(sortedRounds(state).map((item) => item.round), [1, 2])
    assert.equal(latestRound(state)?.score, 70)
    await upsertRound(dir, round(2, 88))
    const updated = await readReview(dir)
    assert.equal(updated?.rounds.length, 2)
    assert.equal(latestRound(updated)?.score, 88)
  })
})

test('runReviewChecks：评分倒退与审后改动各报 warn；reviewPassed 看最新轮', () => {
  const past = new Date(Date.now() - 60_000).toISOString()
  const state: ReviewState = { version: 1, rounds: [round(1, 85, past), round(2, 70, past)] }
  const issues = runReviewChecks(state, null)
  assert.deepEqual(issues.map((issue) => issue.code), ['REVIEW_SCORE_DROP'])
  assert.equal(issues[0].severity, 'warn')
  const stale = runReviewChecks({ version: 1, rounds: [round(1, 90, past)] }, Date.now())
  assert.deepEqual(stale.map((issue) => issue.code), ['REVIEW_STALE'])
  assert.deepEqual(runReviewChecks(null, Date.now()), [])
  assert.deepEqual(runReviewChecks({ version: 1, rounds: [round(1, 90, past)] }, null), [])
  assert.equal(reviewPassed(state, 80), false)
  assert.equal(reviewPassed({ version: 1, rounds: [round(1, 80, past)] }, 80), true)
  assert.equal(reviewPassed(null, 80), false)
})

test('mma_review：record 缺参拒绝；两轮登记后达标；审后改动报 REVIEW_STALE', async () => {
  await withTempDir(async (dir) => {
    const { config } = await initProject(dir, { kind: 'paper', title: '科研', language: 'zh', engine: 'markdown' })
    const tool = reviewTool(OPTIONS)
    const empty = await run<Record<string, unknown>, ReviewResult>(tool)({ projectDir: dir }, exec())
    assert.equal(empty.rounds.length, 0)
    assert.equal(empty.passed, false)
    assert.ok(empty.next.includes('第一轮'))

    await assert.rejects(
      run<Record<string, unknown>, ReviewResult>(tool)({ projectDir: dir, action: 'record', round: 1 }, exec()),
      (error: unknown) => {
        assert.ok(error instanceof ToolArgsError)
        assert.ok(error.violations[0].includes('四个参数'))
        return true
      },
    )
    await assert.rejects(
      run<Record<string, unknown>, ReviewResult>(tool)(
        { projectDir: dir, action: 'record', round: 1, reviewer: 'glm-4', executor: 'GLM-4', score: 90 },
        exec(),
      ),
      (error: unknown) => {
        assert.ok(error instanceof ToolArgsError)
        assert.ok(error.violations.some((item) => item.includes('同一个模型')))
        return true
      },
    )

    const first = await run<Record<string, unknown>, ReviewResult>(tool)(
      {
        projectDir: dir,
        action: 'record',
        round: 1,
        reviewer: 'glm-4',
        executor: 'deepseek-chat',
        score: 70,
        issues: [{ severity: 'error', message: '缺基线对比' }],
        summary: '实验不足',
      },
      exec(),
    )
    assert.equal(first.passed, false)
    assert.equal(first.rounds[0].issues.length, 1)
    assert.ok(first.next.includes('未达标'))

    const second = await run<Record<string, unknown>, ReviewResult>(tool)(
      { projectDir: dir, action: 'record', round: 2, reviewer: 'glm-4', executor: 'deepseek-chat', score: 90 },
      exec(),
    )
    assert.equal(second.passed, true)
    assert.equal(second.rounds.length, 2)
    assert.ok(second.next.includes('审稿通过'))

    // 论文在审稿后被改动：把主文件 mtime 拨到未来。
    const future = new Date(Date.now() + 60_000)
    await utimes(join(dir, config.paperMain), future, future)
    const stale = await run<Record<string, unknown>, ReviewResult>(tool)({ projectDir: dir }, exec())
    assert.ok(stale.issues.some((issue) => issue.code === 'REVIEW_STALE'))
    assert.ok(stale.next.includes('再发起一轮'))
  })
})

test('mma_review：达到轮数上限仍未达标时提示调配置', async () => {
  await withTempDir(async (dir) => {
    await initProject(dir, { kind: 'paper', title: '科研', language: 'zh', engine: 'markdown' })
    const tool = reviewTool(OPTIONS)
    for (let n = 1; n <= 4; n += 1) {
      await run<Record<string, unknown>, ReviewResult>(tool)(
        { projectDir: dir, action: 'record', round: n, reviewer: 'glm-4', executor: 'deepseek-chat', score: 70 },
        exec(),
      )
    }
    const result = await run<Record<string, unknown>, ReviewResult>(tool)({ projectDir: dir }, exec())
    assert.equal(result.passed, false)
    assert.ok(result.next.includes('轮数上限'))
    await assert.rejects(
      run<Record<string, unknown>, ReviewResult>(tool)(
        { projectDir: dir, action: 'record', round: 5, reviewer: 'glm-4', executor: 'deepseek-chat', score: 90 },
        exec(),
      ),
      (error: unknown) => {
        assert.ok(error instanceof ToolArgsError)
        assert.ok(error.violations.some((item) => item.includes('1 到 4')))
        return true
      },
    )
  })
})

test('损坏的 review.json 报 INVALID_PROJECT；渲染输出含轮次与评分', async () => {
  await withTempDir(async (dir) => {
    await initProject(dir, { kind: 'paper', title: '科研', language: 'zh', engine: 'markdown' })
    await writeFile(join(dir, '.mma', 'review.json'), '{bad json')
    await assert.rejects(readReview(dir), (error: unknown) => {
      assert.ok(error instanceof MathModelError)
      assert.equal(error.code, MMA_ERROR_CODES.INVALID_PROJECT)
      return true
    })
    await writeFile(join(dir, '.mma', 'review.json'), JSON.stringify({ version: 1, rounds: [{ round: 1 }] }))
    await assert.rejects(readReview(dir), (error: unknown) => {
      assert.ok(error instanceof MathModelError)
      assert.equal(error.code, MMA_ERROR_CODES.INVALID_PROJECT)
      return true
    })
  })
  const tool = reviewTool(OPTIONS)
  const render = tool.output.render as unknown as (args: unknown, value: ReviewResult) => Array<{ type: string; text: string }>
  const text = render({}, {
    rounds: [round(1, 70), round(2, 90)],
    passed: true,
    passScore: 80,
    maxRounds: 4,
    issues: [],
    next: '审稿通过',
  })[0].text
  assert.ok(text.includes('审稿 2/4 轮'))
  assert.ok(text.includes('第 2 轮：90 分'))
})