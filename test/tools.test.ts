import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { ToolArgsError, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import { MMA_ERROR_CODES, MathModelError } from '../src/errors.js'
import { initTool } from '../src/tools/init.js'
import { guideTool } from '../src/tools/guide.js'
import { recordTool } from '../src/tools/record.js'
import { checkTool } from '../src/tools/check.js'
import { translateTool } from '../src/tools/translate.js'
import { glossaryTool } from '../src/tools/glossary.js'
import { libraryTool } from '../src/tools/library.js'
import { workflowTool } from '../src/tools/workflow.js'
import { reviewTool } from '../src/tools/review.js'
import { SAMPLE_PROJECT, withTempDir } from './helpers.js'

const OPTIONS = { valueMatchDigits: 4, listLimit: 6, maxIssues: 200, untrackedMinDigits: 5, maxReviewRounds: 4, reviewPassScore: 80 }
/** 测试编译产物的位置与 dist/ 不同，这里显式指向仓库里的规范目录。 */
const GUIDES = fileURLToPath(new URL('../../guides/', import.meta.url))
const exec = () => ({ signal: new AbortController().signal })

/** ToolDefinition 是注册表用的非类型化定义；测试里按已知的具体形状调用。 */
function run<A, R>(tool: ToolDefinition): (args: A, exec: { signal: AbortSignal }) => Promise<R> {
  return tool.execute as unknown as (args: A, exec: { signal: AbortSignal }) => Promise<R>
}

function render<V>(tool: ToolDefinition): (args: unknown, value: V) => Array<{ type: string; text: string }> {
  return tool.output.render as unknown as (args: unknown, value: V) => Array<{ type: string; text: string }>
}

test('九个工具的名字面向模型，每个参数都带说明', () => {
  const tools = [
    initTool(OPTIONS),
    guideTool(GUIDES),
    recordTool(),
    checkTool(OPTIONS),
    translateTool(),
    glossaryTool(),
    libraryTool(),
    workflowTool(OPTIONS),
    reviewTool(OPTIONS),
  ]
  assert.deepEqual(
    tools.map((tool) => tool.name),
    ['mma_init', 'mma_guide', 'mma_record', 'mma_check', 'mma_translate', 'mma_glossary', 'mma_library', 'mma_workflow', 'mma_review'],
  )
  for (const tool of tools) {
    assert.ok(tool.description.length > 20)
    const properties = tool.parameters.properties as Record<string, { description?: unknown }>
    for (const [key, parameter] of Object.entries(properties)) {
      assert.ok(typeof parameter.description === 'string' && parameter.description.length > 0, `${tool.name}.${key} 缺少 description`)
    }
  }
})

test('参数不合法时抛 ToolArgsError 并列出全部违规', async () => {
  await assert.rejects(
    run(initTool(OPTIONS))({ projectDir: ' ', kind: 'contest', title: 'x', language: 'zh', engine: 'typst', subProblems: 0 }, exec()),
    (error: unknown) => {
      assert.ok(error instanceof ToolArgsError)
      assert.equal(error.code, 'INVALID_ARGS')
      assert.deepEqual(error.violations, ['projectDir 不能为空', 'subProblems 必须在 1 到 20 之间'])
      return true
    },
  )
  await withTempDir(async (dir) => {
    await assert.rejects(
      run(recordTool())({
        projectDir: dir,
        entries: [{ key: 'Bad Key', label: '斜率', value: 2, source: 'code/problem1.py' }],
      }, exec()),
      (error: unknown) => {
        assert.ok(error instanceof ToolArgsError)
        assert.deepEqual(error.violations, ['entries[0].key 必须匹配 /^[a-z0-9][a-z0-9_.-]{0,63}$/（小写字母、数字、_ . -，如 p1.rmse）'])
        return true
      },
    )
  })
})

test('工具链跑通：初始化 → 查阶段 → 登记 → 取规范', async () => {
  await withTempDir(async (dir) => {
    type Init = { stage: string; paperMain: string }
    const init = await run<Record<string, unknown>, Init>(initTool(OPTIONS))({ projectDir: dir, kind: 'contest', title: '示例', language: 'zh', engine: 'typst' }, exec())
    assert.equal(init.stage, 'modeling')
    assert.equal(init.paperMain, 'paper/main.typ')

    type Stage = { stage: { current: string }; issues: { code: string }[] }
    const stageOnly = await run<Record<string, unknown>, Stage>(checkTool(OPTIONS))({ projectDir: dir, scope: 'stage' }, exec())
    assert.equal(stageOnly.stage.current, 'modeling')
    assert.ok(stageOnly.issues.length > 0 && stageOnly.issues.every((issue) => issue.code === 'STAGE_INCOMPLETE'))

    type RecordResult = { stored: number; total: number; keys: string[] }
    const recorded = await run<Record<string, unknown>, RecordResult>(recordTool(() => '2026-01-01T00:00:00.000Z'))({
      projectDir: dir,
      entries: [{ key: 'p1.rmse', label: '问题一 RMSE', value: 0.1479, unit: '', source: 'code/problem1.py', subProblem: 1 }],
    }, exec())
    assert.deepEqual(recorded, { stored: 1, total: 1, keys: ['p1.rmse'] })

    type Guide = { topic: string; content: string }
    const guide = await run<Record<string, unknown>, Guide>(guideTool(GUIDES))({ topic: 'workflow' }, exec())
    assert.equal(guide.topic, 'workflow')
    assert.ok(guide.content.includes('mma_record'))
  })
})

test('项目未初始化时抛带 code 的 MathModelError；mma_check 渲染出可读清单', async () => {
  await withTempDir(async (dir) => {
    await assert.rejects(run(checkTool(OPTIONS))({ projectDir: dir }, exec()), (error: unknown) => {
      assert.ok(error instanceof MathModelError)
      assert.equal(error.code, MMA_ERROR_CODES.NOT_INITIALIZED)
      return true
    })
  })
  type Result = { stage: { current: string; passed: boolean }; summary: { errors: number; warnings: number } }
  const tool = checkTool(OPTIONS)
  const result = await run<Record<string, unknown>, Result>(tool)({ projectDir: SAMPLE_PROJECT }, exec())
  const text = render<Result>(tool)({ projectDir: SAMPLE_PROJECT }, result)[0].text
  assert.ok(text.includes('阶段：verify（产物齐备）'), text)
  assert.ok(text.includes('[W] SECTION_EMPTY'), text)
  assert.ok(text.includes('error 0 项，warn 1 项'), text)
})
