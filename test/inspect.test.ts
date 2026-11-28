import assert from 'node:assert/strict'
import { test } from 'node:test'
import { rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { GUIDE_TOPICS, isGuideTopic, listGuides, readGuide } from '../src/guides.js'
import { inspectProject } from '../src/inspect.js'
import { readProject } from '../src/project.js'
import { MMA_ERROR_CODES, MathModelError } from '../src/errors.js'
import { SAMPLE_PROJECT, copySample, withTempDir } from './helpers.js'

const OPTIONS = { scope: 'all', valueMatchDigits: 4, listLimit: 6, maxIssues: 200, untrackedMinDigits: 5 } as const

/** 仓库里的规范目录。测试编译产物的位置与 dist/ 不同，所以要显式给出。 */
const GUIDES = fileURLToPath(new URL('../../guides/', import.meta.url))

test('每个规范主题都有对应的 Markdown 文件', async () => {
  assert.deepEqual((await listGuides(GUIDES)).sort(), GUIDE_TOPICS.map((topic) => `${topic}.md`).sort())
  for (const topic of GUIDE_TOPICS) {
    assert.ok((await readGuide(topic, GUIDES)).trim().length > 200, `${topic}.md 内容过短`)
  }
  assert.equal(isGuideTopic('workflow'), true)
  assert.equal(isGuideTopic('nope'), false)
})

test('构建产物按自身位置找到规范目录，不依赖 cwd', async () => {
  // 这里加载的是 dist/ 里的真实产物，而不是测试编译出来的一份。
  const built = (await import(new URL('../../dist/guides.js', import.meta.url).href)) as { defaultGuidesDir: () => string }
  assert.equal(built.defaultGuidesDir(), GUIDES)
})

test('规范文件缺失时抛 UNKNOWN_TOPIC', async () => {
  await assert.rejects(readGuide('workflow', join(SAMPLE_PROJECT, 'nope')), (error: unknown) => {
    assert.ok(error instanceof MathModelError)
    assert.equal(error.code, MMA_ERROR_CODES.UNKNOWN_TOPIC)
    return true
  })
})

test('示例项目四个阶段全部通过，正文没有 error', async () => {
  const result = await inspectProject(SAMPLE_PROJECT, await readProject(SAMPLE_PROJECT), OPTIONS)
  assert.deepEqual(result.stage, { current: 'verify', passed: true, missing: [] })
  assert.deepEqual(result.summary, { errors: 0, warnings: 1, truncated: false })
  assert.deepEqual(result.issues.map((issue) => issue.code), ['SECTION_EMPTY'])
})

test('阶段由产物推导：缺什么报什么，当前阶段取第一个未通过的', async () => {
  await withTempDir(async (dir) => {
    const project = await copySample(dir)
    const config = await readProject(project)
    assert.deepEqual((await inspectProject(project, config, { ...OPTIONS, scope: 'stage' })).issues, [])

    await rm(join(project, 'reports'), { recursive: true, force: true })
    const blocked = await inspectProject(project, config, OPTIONS)
    assert.equal(blocked.stage?.current, 'modeling')
    assert.deepEqual(
      blocked.issues.filter((issue) => issue.code === 'STAGE_INCOMPLETE').map((issue) => issue.message),
      ['阶段 modeling 缺少产物：reports/ANALYSIS_MODELING_REPORT.md（赛题分析与建模报告）'],
    )
  })
})

test('删掉被引入的章节文件后报 INCLUDE_MISSING，阶段停在 verify 未过', async () => {
  await withTempDir(async (dir) => {
    const project = await copySample(dir)
    const config = await readProject(project)
    await rm(join(project, 'paper/sections/07_validation.typ'), { force: true })
    const result = await inspectProject(project, config, OPTIONS)
    // 校验章节（模型检验与灵敏度分析）被删后 SENSITIVITY_MISSING 一并落位：它是竞赛论文的必要内容。
    assert.deepEqual(result.issues.map((issue) => issue.code), ['SENSITIVITY_MISSING', 'INCLUDE_MISSING', 'SECTION_EMPTY', 'STAGE_INCOMPLETE'])
    assert.deepEqual(result.stage, { current: 'verify', passed: false, missing: ['论文检查还有 1 个 error'] })
    assert.deepEqual(result.summary, { errors: 2, warnings: 2, truncated: false })
  })
})

test('scope=paper 且主文件不存在时抛 PAPER_MAIN_MISSING；其余 scope 下由阶段推导报告', async () => {
  await withTempDir(async (dir) => {
    const project = await copySample(dir)
    const config = await readProject(project)
    await rm(join(project, 'paper/main.typ'))
    await assert.rejects(inspectProject(project, config, { ...OPTIONS, scope: 'paper' }), (error: unknown) => {
      assert.ok(error instanceof MathModelError)
      assert.equal(error.code, MMA_ERROR_CODES.PAPER_MAIN_MISSING)
      return true
    })
    assert.equal((await inspectProject(project, config, OPTIONS)).stage?.current, 'writing')
  })
})

test('注入常见问题后，检查给出对应的 code；截断只影响条数', async () => {
  await withTempDir(async (dir) => {
    const project = await copySample(dir)
    const config = await readProject(project)
    const sections = join(project, 'paper/sections')
    await writeFile(join(sections, '01_abstract.typ'), '= 摘要\n\n本文建立了线性回归模型并评价了拟合效果。\n')
    await writeFile(
      join(sections, '07_validation.typ'),
      [
        '= 模型检验与灵敏度分析',
        '',
        'RMSE 为 0.99991，结论待补充。数据来自 RESULTS_REPORT。',
        '',
        '#figure(image("../../figures/missing.pdf"), caption: [缺图])',
        '',
        '参照 @ghost2020 的方法。',
      ].join('\n'),
    )
    const result = await inspectProject(project, config, OPTIONS)
    const codes: string[] = result.issues.map((issue) => issue.code)
    for (const code of ['PLACEHOLDER', 'INTERNAL_LEAK', 'FIG_MISSING', 'VALUE_MISSING', 'NUMBER_UNTRACKED', 'CITE_UNRESOLVED']) {
      assert.ok(codes.includes(code), `应当报出 ${code}，实际：${codes.join(', ')}`)
    }
    // 摘要重写后不再出现 RMSE 与决定系数，两个登记值都查不到。
    assert.deepEqual(result.stage, { current: 'verify', passed: false, missing: ['论文检查还有 6 个 error'] })
    assert.equal(result.summary.errors, 7, '正文 6 个 error 加 1 条阶段 error')

    const capped = await inspectProject(project, config, { ...OPTIONS, maxIssues: 1 })
    assert.equal(capped.issues.length, 1)
    assert.equal(capped.summary.truncated, true)
    assert.equal(capped.summary.errors, 7, '汇总按全量统计')
  })
})
