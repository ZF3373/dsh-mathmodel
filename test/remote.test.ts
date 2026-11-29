import assert from 'node:assert/strict'
import { test } from 'node:test'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import { ToolArgsError, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import { remoteMethods } from '@deepseek-ai/dsh-typert-protocol'
import { MATHMODEL_REMOTE } from '../client/remote.js'
import { MathModelRemote } from '../src/remote/index.js'
import { checkTool } from '../src/tools/check.js'
import { glossaryTool } from '../src/tools/glossary.js'
import { guideTool } from '../src/tools/guide.js'
import { initTool } from '../src/tools/init.js'
import { libraryTool } from '../src/tools/library.js'
import { recordTool } from '../src/tools/record.js'
import { reviewTool } from '../src/tools/review.js'
import { translateTool } from '../src/tools/translate.js'
import { workflowTool } from '../src/tools/workflow.js'
import { withTempDir } from './helpers.js'

const OPTIONS = { valueMatchDigits: 4, listLimit: 6, maxIssues: 200, untrackedMinDigits: 5, maxReviewRounds: 4, reviewPassScore: 80 }
const GUIDES = fileURLToPath(new URL('../../guides/', import.meta.url))

function tools(): Record<string, ToolDefinition> {
  return {
    mma_init: initTool(OPTIONS),
    mma_guide: guideTool(GUIDES),
    mma_record: recordTool(),
    mma_check: checkTool(OPTIONS),
    mma_translate: translateTool(),
    mma_glossary: glossaryTool(),
    mma_library: libraryTool(),
    mma_workflow: workflowTool(OPTIONS),
    mma_review: reviewTool(OPTIONS),
  }
}

function service(ctx = new Context()): MathModelRemote {
  return new MathModelRemote(ctx, { tools: tools(), options: OPTIONS })
}

test('Remote init 端点直接创建项目，不经过会话', async () => {
  await withTempDir(async (dir) => {
    const remote = service()
    const result = await remote.init(dir, { kind: 'contest', title: '面板直连', language: 'zh', engine: 'typst', subProblems: 1 }, new AbortController().signal) as { created: string[]; paperMain: string }
    assert.ok(result.created.includes('paper/main.typ'))
    assert.equal(result.paperMain, 'paper/main.typ')
  })
})

test('Remote 端点把工具参数错误映射为稳定 RemoteError', async () => {
  await withTempDir(async (dir) => {
    const remote = service()
    await assert.rejects(
      remote.init(dir, { kind: 'contest', title: 'x', language: 'zh', engine: 'typst', subProblems: 0 }, new AbortController().signal),
      (error: unknown) => {
        const value = error as { code?: string; details?: { violations?: string[] } }
        assert.equal(value.code, 'mathmodel/invalid-args')
        assert.ok(value.details?.violations?.includes('subProblems 必须在 1 到 20 之间'))
        return true
      },
    )
  })
})

test('Remote 端点拒绝非 owner 调用', async () => {
  const ctx = new Context().extend({ invocation: { peer: { principal: { kind: 'guest' } } } })
  const remote = service(ctx)
  await assert.rejects(
    remote.guide('workflow', new AbortController().signal),
    (error: unknown) => (error as { code?: string }).code === 'mathmodel/owner-only',
  )
})

test('客户端 descriptor 与宿主 Remote 方法保持一对一且参数名一致', () => {
  const remote = service()
  const host = remoteMethods(remote).map((marker) => marker.method).sort()
  const client = MATHMODEL_REMOTE.descriptors.map((descriptor) => descriptor.method).sort()
  assert.deepEqual(client, host)

  for (const descriptor of MATHMODEL_REMOTE.descriptors) {
    const method = (remote as unknown as Record<string, (...args: unknown[]) => unknown>)[descriptor.method]
    const source = Function.prototype.toString.call(method)
    const open = source.indexOf('(')
    const close = source.indexOf(')', open + 1)
    const names = source.slice(open + 1, close).split(',').map((part) => part.trim()).filter(Boolean)
    if (names.at(-1) === 'signal') names.pop()
    assert.deepEqual(descriptor.parameters.map((parameter) => parameter.wire), names, `${descriptor.method} 的客户端参数名与宿主不一致`)
  }
})

test('Remote guide 与 check 端点复用现有工具结果', async () => {
  await withTempDir(async (dir) => {
    const remote = service()
    await remote.init(dir, { kind: 'contest', title: '检查', language: 'zh', engine: 'typst', subProblems: 1 }, new AbortController().signal)
    const guide = await remote.guide('workflow', new AbortController().signal) as { topic: string; content: string }
    assert.equal(guide.topic, 'workflow')
    assert.ok(guide.content.includes('工作流'))

    const checked = await remote.check(dir, 'stage', new AbortController().signal) as { issues: Array<{ code: string }> }
    assert.ok(checked.issues.some((issue) => issue.code === 'STAGE_INCOMPLETE'))
  })
})

test('Remote 参数错误保留 ToolArgsError 的违规清单', async () => {
  await withTempDir(async (dir) => {
    const remote = service()
    await assert.rejects(
      remote.record(dir, [{ key: 'Bad Key', label: '斜率', value: 2, source: 'code/problem1.py' }], new AbortController().signal),
      (error: unknown) => {
        assert.ok(error instanceof ToolArgsError === false)
        const value = error as { code?: string; details?: { violations?: string[] } }
        assert.equal(value.code, 'mathmodel/invalid-args')
        assert.equal(value.details?.violations?.length, 1)
        return true
      },
    )
  })
})

test('Remote paperConfigWrite 支持整表替换 folders 清单，读回一致', async () => {
  await withTempDir(async (dir) => {
    // paperConfigWrite 走默认 home/env 读插件数据目录：测试里用 DSH_MATHMODEL_DATA_DIR 隔离。
    const previous = process.env.DSH_MATHMODEL_DATA_DIR
    process.env.DSH_MATHMODEL_DATA_DIR = join(dir, 'data')
    try {
      const remote = service()
      const saved = await remote.paperConfigWrite(
        { folders: ['D:\papers', '', 'D:\papers'], lastFolder: 'D:\papers' },
        new AbortController().signal,
      ) as { folders?: string[]; lastFolder?: string }
      assert.deepEqual(saved.folders, ['D:\papers'])
      assert.equal(saved.lastFolder, 'D:\papers')
      const reread = await remote.paperConfigRead({}, new AbortController().signal) as { folders?: string[] }
      assert.deepEqual(reread.folders, ['D:\papers'])
      // 不传 folders 的 patch 不动清单。
      const untouched = await remote.paperConfigWrite({ instructions: '语气正式' }, new AbortController().signal) as { folders?: string[]; instructions?: string }
      assert.deepEqual(untouched.folders, ['D:\papers'])
      assert.equal(untouched.instructions, '语气正式')
    } finally {
      if (previous === undefined) delete process.env.DSH_MATHMODEL_DATA_DIR
      else process.env.DSH_MATHMODEL_DATA_DIR = previous
    }
  })
})
