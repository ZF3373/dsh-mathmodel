import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { MathModelRemote } from '../src/remote/index.js'
import { MathModelError, MMA_ERROR_CODES } from '../src/errors.js'
import { initProject, readProject } from '../src/project.js'
import { readExperiment, experimentSummary, renderExperimentReport } from '../src/experiment/state.js'
import { readRegistry } from '../src/registry.js'
import { inspectProject } from '../src/inspect.js'
import { withTempDir } from './helpers.js'

const OPTIONS = {
  valueMatchDigits: 4, listLimit: 6, maxIssues: 200, untrackedMinDigits: 5, maxReviewRounds: 4, reviewPassScore: 80,
  experimentMaxRuns: 3, experimentMaxIters: 2, experimentTimeoutMs: 30_000, reviewEnsemble: 1, reviewReflections: 1,
}
const signal = () => new AbortController().signal

const PATCHED_SCRIPT = [
  'import argparse, json, os',
  'parser = argparse.ArgumentParser()',
  'parser.add_argument("--out_dir", required=True)',
  'args = parser.parse_args()',
  'os.makedirs(args.out_dir, exist_ok=True)',
  'json.dump({"accuracy": {"means": 0.91, "stds": 0.02}, "loss": 0.13}, open(os.path.join(args.out_dir, "final_info.json"), "w"))',
].join('\n')

type FakeRun = { exitCode: number; stdout?: string; stderr?: string }

/** 假宿主：llm 回脚本，shell 真在临时目录里建 out_dir 并写 final_info.json。 */
function fakeContext(script: string, run: (index: number) => FakeRun, model = 'coder-a', writeResults = true): Context {
  const calls: number[] = []
  const ctx = new Context()
  ctx.reflect.provide('agentDefaultModel', { currentSelection: () => ({ provider: 'provider-a', model }) })
  ctx.reflect.provide('llm', {
    async *stream() {
      yield { type: 'text-delta', index: 0, text: script }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  })
  ctx.reflect.provide('shell', {
    resolve: (request: Record<string, unknown>) => request,
    execute: async (spec: { command: string; workdir: string }) => {
      calls.push(calls.length + 1)
      const args = [...spec.command.matchAll(/'([^']*)'/g)].map((match) => match[1])
      const outArg = args.find((arg) => arg.startsWith('--out_dir=')) ?? ''
      const outcome = run(calls[calls.length - 1])
      if (outArg.length > 0 && outcome.exitCode === 0 && writeResults) {
        const outDir = join(spec.workdir, outArg.slice('--out_dir='.length))
        await mkdir(outDir, { recursive: true })
        await writeFile(join(outDir, 'final_info.json'), JSON.stringify({ accuracy: { means: 0.91, stds: 0.02 }, loss: 0.13, skipped: 'n/a' }))
      }
      return { result: async () => ({ exitCode: outcome.exitCode, stdout: { text: outcome.stdout ?? '' }, stderr: { text: outcome.stderr ?? '' } }) }
    },
  })
  return ctx
}

function remote(ctx: Context): MathModelRemote {
  return new MathModelRemote(ctx, { tools: {}, options: OPTIONS, guidesDir: fileURLToPath(new URL('../../guides/', import.meta.url)) })
}

async function scaffold(dir: string, script = PATCHED_SCRIPT): Promise<void> {
  await initProject(dir, { kind: 'paper', title: '实验闭环', language: 'zh', engine: 'markdown' }, signal())
  await mkdir(join(dir, 'code'), { recursive: true })
  await writeFile(join(dir, 'code/experiment.py'), script)
}

test('stepExperiment 改码后运行，把 final_info.json 自动登记进 registry', async () => {
  await withTempDir(async (dir) => {
    await scaffold(dir)
    const ctx = fakeContext(`这是本轮改动说明。\n\`\`\`python\n${PATCHED_SCRIPT}\n\`\`\``, () => ({ exitCode: 0, stdout: 'done' }))
    const result = await remote(ctx).stepExperiment(dir, {}, signal()) as { run: { run: number; status: string; recordedKeys: string[] }; completed: boolean; report: string; note: string }
    assert.equal(result.run.run, 1)
    assert.equal(result.run.status, 'passed')
    assert.equal(result.completed, false)
    assert.equal(result.report, 'reports/EXPERIMENT_REPORT.md')

    const project = await readProject(dir, signal())
    const registry = await readRegistry(dir, project, signal())
    const keys = registry.entries.map((entry) => entry.key)
    assert.ok(keys.includes('run1.accuracy'), keys.join(','))
    assert.ok(keys.includes('run1.accuracy_std'), keys.join(','))
    assert.ok(keys.includes('run1.loss'), keys.join(','))
    // 字符串指标不登记，避免把 "n/a" 当成结果写进论文
    assert.ok(!keys.some((key) => key.includes('skipped')))

    const report = await readFile(join(dir, 'reports/EXPERIMENT_REPORT.md'), 'utf8')
    assert.match(report, /实验闭环报告/)
    assert.match(report, /通过/)
    const state = await readExperiment(dir, signal())
    assert.ok(state !== null)
    assert.equal(experimentSummary(state).recordedKeys.length, 3)
  })
})

test('实验脚本路径中的 shell 元字符按字面传递，不执行命令替换', async () => {
  await withTempDir(async (dir) => {
    await scaffold(dir)
    const scriptRel = 'code/$(touch PWNED).py'
    await writeFile(join(dir, scriptRel), PATCHED_SCRIPT, 'utf8')
    const ctx = new Context()
    ctx.reflect.provide('agentDefaultModel', { currentSelection: () => ({ provider: 'p', model: 'coder-shell' }) })
    ctx.reflect.provide('llm', { async *stream() { yield { type: 'text-delta', index: 0, text: 'unused' } } })
    ctx.reflect.provide('shell', {
      resolve: (request: Record<string, unknown>) => request,
      execute: async (spec: { command: string; workdir: string }) => {
        const child = spawnSync('bash', ['-c', spec.command], { cwd: spec.workdir, encoding: 'utf8' })
        return { result: async () => ({ exitCode: child.status, stdout: { text: child.stdout }, stderr: { text: child.stderr } }) }
      },
    })
    const service = remote(ctx)
    await service.bindExperiment(dir, { script: scriptRel }, signal())
    const result = await service.stepExperiment(dir, { skipCodeChange: true }, signal()) as { run: { status: string } }
    assert.equal(result.run.status, 'passed')
    assert.equal(existsSync(join(dir, 'PWNED')), false, '脚本路径中的 $(...) 不该被 shell 执行')
  })
})

test('实验记录缺日志字段时读档报 INVALID_PROJECT，不让阶段检查崩溃', async () => {
  await withTempDir(async (dir) => {
    await scaffold(dir)
    await writeFile(join(dir, '.mma/experiment.json'), JSON.stringify({
      version: 1,
      script: 'code/experiment.py',
      plan: [],
      runs: [{
        run: 1,
        script: 'code/experiment.py',
        command: 'python code/experiment.py',
        outDir: 'results/run_1',
        status: 'failed',
        exitCode: 1,
        startedAt: new Date().toISOString(),
        durationMs: 10,
        stdoutTail: '',
        recordedKeys: [],
      }],
      consecutiveFailures: 1,
      completed: false,
      updatedAt: new Date().toISOString(),
    }), 'utf8')
    await assert.rejects(readExperiment(dir, signal()), (error: unknown) => {
      assert.ok(error instanceof MathModelError)
      assert.equal(error.code, MMA_ERROR_CODES.INVALID_PROJECT)
      assert.match(error.message, /stderrTail/)
      return true
    })
  })
})

test('运行失败时记 stderr 现场、累计连续失败，并把它带进下一轮提示', async () => {
  await withTempDir(async (dir) => {
    await scaffold(dir)
    const prompts: string[] = []
    const ctx = new Context()
    ctx.reflect.provide('agentDefaultModel', { currentSelection: () => ({ provider: 'p', model: 'coder-b' }) })
    ctx.reflect.provide('llm', {
      async *stream(options: { messages: Array<{ content: Array<{ text: string }> }> }) {
        prompts.push(options.messages[0].content[0].text)
        yield { type: 'text-delta', index: 0, text: `\`\`\`python\n${PATCHED_SCRIPT}\n\`\`\`` }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    })
    ctx.reflect.provide('shell', {
      resolve: (request: Record<string, unknown>) => request,
      execute: async () => ({ result: async () => ({ exitCode: 2, stdout: { text: '' }, stderr: { text: 'RuntimeError: shape mismatch at line 42' } }) }),
    })
    const service = remote(ctx)
    const first = await service.stepExperiment(dir, {}, signal()) as { run: { status: string; stderrTail: string } }
    assert.equal(first.run.status, 'failed')
    assert.match(first.run.stderrTail, /shape mismatch/)
    const afterFirst = await readExperiment(dir, signal())
    assert.ok(afterFirst !== null)
    assert.equal(afterFirst.consecutiveFailures, 1)
    assert.match(prompts[prompts.length - 1], /还没有运行记录/, '第一轮无历史可带')
    // 第二轮的提示里必须带上上一轮的失败现场，模型才知道要修什么
    await service.stepExperiment(dir, {}, signal())
    assert.match(prompts[prompts.length - 1], /第 1 次运行失败/)
    assert.match(prompts[prompts.length - 1], /shape mismatch/)
    const afterSecond = await readExperiment(dir, signal())
    assert.equal(afterSecond?.consecutiveFailures, 2)
  })
})

test('连续失败到上限后停在人工介入点，force 才放行', async () => {
  await withTempDir(async (dir) => {
    await scaffold(dir)
    const ctx = fakeContext(`说明\n\`\`\`python\n${PATCHED_SCRIPT}\n\`\`\``, () => ({ exitCode: 1, stderr: 'boom' }))
    const service = remote(ctx)
    await service.stepExperiment(dir, {}, signal())
    await service.stepExperiment(dir, {}, signal())
    await assert.rejects(service.stepExperiment(dir, {}, signal()), (error: unknown) => (error as { code?: string }).code === 'mathmodel/invalid-args')
    const forced = await service.stepExperiment(dir, { force: true }, signal()) as { run: { run: number } }
    assert.equal(forced.run.run, 3)
  })
})

test('跑满 experimentMaxRuns 后自动收尾，reopenExperiment 可再开', async () => {
  await withTempDir(async (dir) => {
    await scaffold(dir)
    const ctx = fakeContext(`说明\n\`\`\`python\n${PATCHED_SCRIPT}\n\`\`\``, () => ({ exitCode: 0 }))
    const service = remote(ctx)
    for (let index = 0; index < 3; index += 1) {
      const step = await service.stepExperiment(dir, {}, signal()) as { completed: boolean }
      assert.equal(step.completed, index === 2)
    }
    await assert.rejects(service.stepExperiment(dir, {}, signal()), (error: unknown) => (error as { code?: string }).code === 'mathmodel/invalid-args')
    const reopened = await service.reopenExperiment(dir, signal()) as { completed: boolean }
    assert.equal(reopened.completed, false)
  })
})

test('模型回 ALL_COMPLETED 时结束闭环，不动脚本也不跑', async () => {
  await withTempDir(async (dir) => {
    let executed = 0
    await scaffold(dir)
    const ctx = fakeContext('ALL_COMPLETED', () => { executed += 1; return { exitCode: 0 } })
    const result = await remote(ctx).stepExperiment(dir, {}, signal()) as { run: unknown; completed: boolean }
    assert.equal(result.completed, true)
    assert.equal(result.run, null)
    assert.equal(executed, 0)
    assert.equal((await readFile(join(dir, 'code/experiment.py'), 'utf8')).includes('argparse'), true)
  })
})

test('模型返回不带 out_dir 的脚本时拒绝覆盖，保住能跑通的版本', async () => {
  await withTempDir(async (dir) => {
    await scaffold(dir)
    const original = await readFile(join(dir, 'code/experiment.py'), 'utf8')
    const ctx = fakeContext('说明\n```python\nprint("只会打印，不会写结果目录")\n```', () => ({ exitCode: 0 }))
    await assert.rejects(remote(ctx).stepExperiment(dir, {}, signal()), (error: unknown) => (error as { code?: string }).code === 'mathmodel/invalid-response')
    assert.equal(await readFile(join(dir, 'code/experiment.py'), 'utf8'), original)
  })
})

test('脚本改动落盘前会备份到 .mma/backups/experiment-*', async () => {
  await withTempDir(async (dir) => {
    await scaffold(dir, 'print("baseline v0")\n')
    const ctx = fakeContext(`说明\n\`\`\`python\n${PATCHED_SCRIPT}\n\`\`\``, () => ({ exitCode: 0 }))
    await remote(ctx).stepExperiment(dir, {}, signal())
    assert.equal((await readFile(join(dir, 'code/experiment.py'), 'utf8')).includes('out_dir'), true)
    const { readdir } = await import('node:fs/promises')
    const backups = await readdir(join(dir, '.mma/backups'), { recursive: true })
    assert.ok(backups.some((entry) => String(entry).endsWith('experiment.py')), JSON.stringify(backups))
  })
})

test('skipCodeChange 只重跑不改脚本；planExperiments 写入计划', async () => {
  await withTempDir(async (dir) => {
    await scaffold(dir)
    let llmCalls = 0
    const fake = fakeContext(`说明\n\`\`\`python\nprint("x")\n\`\`\``, () => ({ exitCode: 0 }))
    const ctx = new Context()
    ctx.reflect.provide('agentDefaultModel', { currentSelection: () => ({ provider: 'p', model: 'coder-c' }) })
    ctx.reflect.provide('llm', {
      async *stream(options: { messages: unknown[] }) {
        llmCalls += 1
        const first = options.messages[0] as { content: Array<{ text: string }> }
        const isPlan = first.content[0].text.includes('请规划')
        const text = isPlan ? 'RESPONSE:\n```json\n{"plan": ["扫 lr 倍率 0.5", "去掉 warmup", "换 AdamW"]}\n```' : '不该再问模型'
        yield { type: 'text-delta', index: 0, text }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    })
    ctx.reflect.provide('shell', fake.get('shell') as never)
    const service = remote(ctx)
    const planned = await service.planExperiments(dir, {}, signal()) as { plan: string[] }
    assert.deepEqual(planned.plan, ['扫 lr 倍率 0.5', '去掉 warmup', '换 AdamW'])
    const before = llmCalls
    const stepped = await service.stepExperiment(dir, { skipCodeChange: true }, signal()) as { run: { run: number; status: string } }
    assert.equal(llmCalls, before, 'skipCodeChange 不该再问模型')
    assert.equal(stepped.run.run, 1)
    assert.equal(stepped.run.status, 'passed')
  })
})

test('bindExperiment 指定脚本与想法；缺脚本时按名字猜', async () => {
  await withTempDir(async (dir) => {
    await initProject(dir, { kind: 'paper', title: '猜脚本', language: 'zh', engine: 'markdown' }, signal())
    await mkdir(join(dir, 'code'), { recursive: true })
    await writeFile(join(dir, 'code/utils.py'), 'PASS\n')
    await writeFile(join(dir, 'code/experiment.py'), PATCHED_SCRIPT)
    const bound = await remote(fakeContext('unused', () => ({ exitCode: 0 }))).bindExperiment(dir, { idea: 'layer_wise_lr' }, signal()) as { script: string; idea: string }
    assert.equal(bound.script, 'code/experiment.py')
    assert.equal(bound.idea, 'layer_wise_lr')
  })
})

test('experimentNotes 把运行记录追加进报告；无记录时报错', async () => {
  await withTempDir(async (dir) => {
    await scaffold(dir)
    const service = remote(fakeContext('NOTES:\n第 1 次运行准确率 0.91，比基线高 3 个点。', () => ({ exitCode: 0 }), 'noter-a'))
    await assert.rejects(service.experimentNotes(dir, signal()), (error: unknown) => (error as { code?: string }).code === 'mathmodel/invalid-args')
    await service.stepExperiment(dir, { skipCodeChange: true }, signal())
    const result = await service.experimentNotes(dir, signal()) as { notes: string; report: string }
    assert.equal(result.report, 'reports/EXPERIMENT_REPORT.md')
    assert.match(await readFile(join(dir, 'reports/EXPERIMENT_REPORT.md'), 'utf8'), /论文素材笔记/)
  })
})

test('research 检查：成功运行没登记指标时报 EXPERIMENT_UNRECORDED', async () => {
  await withTempDir(async (dir) => {
    await scaffold(dir)
    // exit 0 但不产出 final_info.json：运行「成功」却没有一个数进登记表
    const ctx = fakeContext(`说明\n\`\`\`python\n${PATCHED_SCRIPT}\n\`\`\``, () => ({ exitCode: 0, stdout: 'ok' }), 'coder-d', false)
    await remote(ctx).stepExperiment(dir, {}, signal())
    const project = await readProject(dir, signal())
    const checked = await inspectProject(
      dir,
      project,
      { scope: 'stage', valueMatchDigits: 4, listLimit: 6, untrackedMinDigits: 5, maxIssues: 200, research: { ...OPTIONS, experimentMaxRuns: 3, experimentMaxIters: 2, experimentTimeoutMs: 30_000, ideaCount: 2, ideaReflections: 1, literatureEngine: 'semanticscholar', noveltyRounds: 2, searchLimit: 5, reviewEnsemble: 1, reviewReflections: 1, s2ApiKey: '' } },
      signal(),
    )
    assert.ok(checked.issues.some((issue) => issue.code === 'EXPERIMENT_FAILED' || issue.code === 'EXPERIMENT_UNRECORDED'), JSON.stringify(checked.issues))
  })
})

test('renderExperimentReport 含计划、状态表与日志块', () => {
  const state = {
    version: 1 as const,
    idea: 'a',
    script: 'code/experiment.py',
    plan: ['扫 lr'],
    runs: [{
      run: 1, script: 'code/experiment.py', command: 'python x.py --out_dir=results/run_1', outDir: 'results/run_1',
      status: 'failed' as const, exitCode: 1, startedAt: '2026-01-01T00:00:00.000Z', durationMs: 1500,
      stdoutTail: 'start', stderrTail: 'Traceback...', recordedKeys: [], change: '改 batch',
    }],
    consecutiveFailures: 1,
    completed: false,
    updatedAt: '2026-01-01T00:00:00.000Z',
  }
  const text = renderExperimentReport(state, '某项目')
  assert.match(text, /1 次成功、1 次失败|0 次成功/)
  assert.match(text, /Traceback/)
  assert.match(text, /改 batch/)
  assert.match(text, /未结束|闭环未结束/)
})
