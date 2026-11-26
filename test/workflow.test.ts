import assert from 'node:assert/strict'
import { test } from 'node:test'
import { join } from 'node:path'
import { ToolArgsError } from '@deepseek-ai/dsh-tools'
import { MMA_ERROR_CODES, MathModelError } from '../src/errors.js'
import { initProject } from '../src/project.js'
import { inspectProject } from '../src/inspect.js'
import { workflowTool } from '../src/tools/workflow.js'
import { buildTimeline, defaultTemplate, readWorkflow, startWorkflow } from '../src/workflow/state.js'
import { evaluateSteps, stagesFromSteps } from '../src/workflow/steps.js'
import type { StepRequirement } from '../src/types.js'
import { withTempDir, writeFile } from './helpers.js'

const OPTIONS = { valueMatchDigits: 4, listLimit: 6, maxIssues: 200, untrackedMinDigits: 5, maxReviewRounds: 4, reviewPassScore: 80 }
const exec = () => ({ signal: new AbortController().signal })
const now = () => new Date().toISOString()

function run<A, R>(tool: ReturnType<typeof workflowTool>): (args: A, exec: { signal: AbortSignal }) => Promise<R> {
  return tool.execute as unknown as (args: A, exec: { signal: AbortSignal }) => Promise<R>
}

type Timeline = {
  template: string
  started: boolean
  complete: boolean
  current?: string
  steps: { step: string; title: string; status: string; gate: boolean; missing: string[]; decision?: { comment?: string } }[]
  next: string
}

const req = (step: StepRequirement['step'], passed: boolean, missing: string[] = []): StepRequirement => ({ step, passed, missing })

test('defaultTemplate 按 kind 推导；startWorkflow 幂等', async () => {
  assert.equal(defaultTemplate('contest'), 'contest')
  assert.equal(defaultTemplate('paper'), 'research')
  await withTempDir(async (dir) => {
    assert.equal(await readWorkflow(dir), null)
    const first = await startWorkflow(dir, 'contest', now)
    const again = await startWorkflow(dir, 'contest', now)
    assert.equal(again.startedAt, first.startedAt)
    assert.deepEqual(again.decisions, [])
  })
})

test('时间线状态机：active 停住后续 pending；审批门无 approve 即 awaiting-approval', () => {
  const steps = [req('modeling', true), req('coding', false, ['缺脚本']), req('writing', false), req('verify', false)]
  const preview = buildTimeline('contest', steps, null)
  assert.equal(preview.steps[0].status, 'done')
  assert.equal(preview.steps[1].status, 'active')
  assert.equal(preview.steps[2].status, 'pending')
  assert.equal(preview.current, 'coding')

  const state = { version: 1 as const, template: 'contest' as const, startedAt: now(), decisions: [] }
  const gated = buildTimeline('contest', [req('modeling', true), req('coding', true), req('writing', true), req('verify', true)], state)
  assert.equal(gated.steps[0].status, 'awaiting-approval')
  assert.equal(gated.steps[1].status, 'pending')
  assert.ok(gated.next.includes('拍板'))

  const approved = {
    ...state,
    decisions: [{ step: 'modeling' as const, decision: 'approve' as const, at: now() }],
  }
  const after = buildTimeline('contest', [req('modeling', true), req('coding', true), req('writing', true), req('verify', true)], approved)
  assert.equal(after.steps[0].status, 'done')
  assert.equal(after.steps[3].status, 'awaiting-approval')

  const allApproved = {
    ...state,
    decisions: [
      { step: 'modeling' as const, decision: 'approve' as const, at: now() },
      { step: 'verify' as const, decision: 'approve' as const, at: now() },
    ],
  }
  const complete = buildTimeline('contest', [req('modeling', true), req('coding', true), req('writing', true), req('verify', true)], allApproved)
  assert.equal(complete.complete, true)
  assert.equal(complete.current, undefined)
})

test('revise 事件让门继续停住并带出用户意见；产物回退再补齐后原 approve 仍有效', () => {
  const state = {
    version: 1 as const,
    template: 'contest' as const,
    startedAt: now(),
    decisions: [{ step: 'modeling' as const, decision: 'revise' as const, comment: '假设要交代数据来源', at: now() }],
  }
  const timeline = buildTimeline('contest', [req('modeling', true), req('coding', false), req('writing', false), req('verify', false)], state)
  assert.equal(timeline.steps[0].status, 'awaiting-approval')
  assert.equal(timeline.steps[0].decision?.comment, '假设要交代数据来源')

  const approvedThenRegressed = {
    ...state,
    decisions: [...state.decisions, { step: 'modeling' as const, decision: 'approve' as const, at: now() }],
  }
  const regressed = buildTimeline('contest', [req('modeling', false, ['报告被删']), req('coding', false), req('writing', false), req('verify', false)], approvedThenRegressed)
  assert.equal(regressed.steps[0].status, 'active')
  const restored = buildTimeline('contest', [req('modeling', true), req('coding', false), req('writing', false), req('verify', false)], approvedThenRegressed)
  assert.equal(restored.steps[0].status, 'done')
})

test('mma_workflow：未启动 status 抛 NO_WORKFLOW；start 校验 kind 与换模板', async () => {
  await withTempDir(async (dir) => {
    await initProject(dir, { kind: 'paper', title: '科研', language: 'zh', engine: 'markdown' })
    const tool = workflowTool(OPTIONS)
    await assert.rejects(run<Record<string, unknown>, Timeline>(tool)({ projectDir: dir }, exec()), (error: unknown) => {
      assert.ok(error instanceof MathModelError)
      assert.equal(error.code, MMA_ERROR_CODES.NO_WORKFLOW)
      return true
    })
    await assert.rejects(
      run<Record<string, unknown>, Timeline>(tool)({ projectDir: dir, action: 'start', template: 'contest' }, exec()),
      (error: unknown) => {
        assert.ok(error instanceof ToolArgsError)
        assert.ok(error.violations[0].includes('kind=contest'))
        return true
      },
    )
    const started = await run<Record<string, unknown>, Timeline>(tool)({ projectDir: dir, action: 'start' }, exec())
    assert.equal(started.template, 'research')
    assert.equal(started.started, true)
    assert.equal(started.current, 'survey')
    await assert.rejects(
      run<Record<string, unknown>, Timeline>(tool)({ projectDir: dir, action: 'start', template: 'contest' }, exec()),
      (error: unknown) => {
        assert.ok(error instanceof ToolArgsError)
        assert.ok(error.violations.some((item) => item.includes('不能换')))
        return true
      },
    )
  })
})

test('mma_workflow 竞赛拍板全流程：产物齐 → 门停住 → approve 放行 → 无门可拍时拒绝', async () => {
  await withTempDir(async (dir) => {
    await initProject(dir, { kind: 'contest', title: '竞赛', language: 'zh', engine: 'markdown' })
    const tool = workflowTool(OPTIONS)
    await run<Record<string, unknown>, Timeline>(tool)({ projectDir: dir, action: 'start' }, exec())
    await assert.rejects(
      run<Record<string, unknown>, Timeline>(tool)({ projectDir: dir, action: 'approve' }, exec()),
      (error: unknown) => {
        assert.ok(error instanceof ToolArgsError)
        assert.ok(error.violations[0].includes('没有等待拍板'))
        return true
      },
    )
    await writeFile(join(dir, 'reports', 'ANALYSIS_MODELING_REPORT.md'), '# 建模报告\n\n模型与假设。\n')
    const gated = await run<Record<string, unknown>, Timeline>(tool)({ projectDir: dir }, exec())
    assert.equal(gated.steps[0].status, 'awaiting-approval')
    await assert.rejects(
      run<Record<string, unknown>, Timeline>(tool)({ projectDir: dir, action: 'approve', decision: 'revise' }, exec()),
      (error: unknown) => {
        assert.ok(error instanceof ToolArgsError)
        assert.ok(error.violations[0].includes('comment'))
        return true
      },
    )
    await assert.rejects(
      run<Record<string, unknown>, Timeline>(tool)({ projectDir: dir, action: 'approve', step: 'verify' }, exec()),
      (error: unknown) => {
        assert.ok(error instanceof ToolArgsError)
        assert.ok(error.violations[0].includes('modeling'))
        return true
      },
    )
    const revised = await run<Record<string, unknown>, Timeline>(tool)(
      { projectDir: dir, action: 'approve', decision: 'revise', comment: '补充符号说明' },
      exec(),
    )
    assert.equal(revised.steps[0].status, 'awaiting-approval')
    assert.equal(revised.steps[0].decision?.comment, '补充符号说明')
    const approved = await run<Record<string, unknown>, Timeline>(tool)({ projectDir: dir, action: 'approve' }, exec())
    assert.equal(approved.steps[0].status, 'done')
    assert.equal(approved.current, 'coding')
    const state = await readWorkflow(dir)
    assert.equal(state?.decisions.length, 2)
  })
})

test('科研模板：mma_check 四阶段映射到六步；review 步骤要求审稿达标', async () => {
  await withTempDir(async (dir) => {
    const { config } = await initProject(dir, { kind: 'paper', title: '科研', language: 'zh', engine: 'markdown' })
    await startWorkflow(dir, 'research', now)
    const early = await inspectProject(dir, config, { ...OPTIONS, scope: 'stage' })
    assert.equal(early.stage?.current, 'modeling')
    assert.ok(early.stage?.missing.some((item) => item.includes('LITERATURE_SURVEY.md')))

    // 补齐 survey/idea/novelty/experiment/writing 的产物。
    await writeFile(join(dir, 'library', 'papers.json'), JSON.stringify({ version: 1, entries: [{ key: 'smith2024deep', title: 'A Paper', authors: ['Smith'], year: 2024, registeredAt: now() }] }))
    for (const name of ['LITERATURE_SURVEY.md', 'IDEA_REPORT.md', 'NOVELTY_REPORT.md', 'EXPERIMENT_REPORT.md']) {
      await writeFile(join(dir, 'reports', name), `# ${name}\n\n内容。\n`)
    }
    await writeFile(join(dir, 'code', 'run.py'), 'print(1)\n')
    await writeFile(join(dir, 'results', 'registry.json'), JSON.stringify({ version: 1, entries: [{ key: 'p1.acc', label: '准确率', value: 0.9, source: 'code/run.py', recordedAt: now() }] }))
    await writeFile(join(dir, 'figures', 'fig.png'), 'png')
    await writeFile(join(dir, config.paperMain), '# 标题\n\n## 方法\n\n这是一段足够长的正文内容，用于通过章节判定。\n')

    const facts = { paperLoaded: true, paperErrors: 0, hasSectionBody: true, paperModifiedAt: null }
    const steps = await evaluateSteps(dir, config, facts, 'research', null, 80)
    const review = steps.find((step) => step.step === 'review')
    assert.equal(review?.passed, false)
    assert.ok(review?.missing.some((item) => item.includes('mma_review')))

    const stages = stagesFromSteps(steps, 'research')
    assert.equal(stages[0].passed, true)
    assert.equal(stages[1].passed, true)
    assert.equal(stages[2].passed, true)
    assert.equal(stages[3].passed, false)

    const reviewState = {
      version: 1 as const,
      rounds: [{ round: 1, reviewer: 'glm-4', executor: 'deepseek-chat', score: 85, issues: [], reviewedAt: new Date(Date.now() + 60_000).toISOString() }],
    }
    const passedSteps = await evaluateSteps(dir, config, facts, 'research', reviewState, 80)
    assert.equal(passedSteps.find((step) => step.step === 'review')?.passed, true)
    const mapped = stagesFromSteps(passedSteps, 'research')
    assert.equal(mapped[3].passed, true)
  })
})

test('损坏的 workflow.json 报 INVALID_PROJECT；渲染输出含步骤标题', async () => {
  await withTempDir(async (dir) => {
    await initProject(dir, { kind: 'contest', title: '竞赛', language: 'zh', engine: 'markdown' })
    await writeFile(join(dir, '.mma', 'workflow.json'), '{bad json')
    await assert.rejects(readWorkflow(dir), (error: unknown) => {
      assert.ok(error instanceof MathModelError)
      assert.equal(error.code, MMA_ERROR_CODES.INVALID_PROJECT)
      return true
    })
    await writeFile(join(dir, '.mma', 'workflow.json'), JSON.stringify({ version: 1, template: 'unknown', startedAt: now(), decisions: [] }))
    await assert.rejects(readWorkflow(dir), (error: unknown) => {
      assert.ok(error instanceof MathModelError)
      assert.equal(error.code, MMA_ERROR_CODES.INVALID_PROJECT)
      return true
    })
  })
  const timeline = buildTimeline('contest', [req('modeling', false, ['缺报告']), req('coding', false), req('writing', false), req('verify', false)], null)
  const tool = workflowTool(OPTIONS)
  const render = tool.output.render as unknown as (args: unknown, value: typeof timeline) => Array<{ type: string; text: string }>
  const text = render({}, timeline)[0].text
  assert.ok(text.includes('赛题分析与建模'))
  assert.ok(text.includes('下一步'))
})