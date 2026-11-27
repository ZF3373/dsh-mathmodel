import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ToolArgsError, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import { MMA_ERROR_CODES, MathModelError } from '../src/errors.js'
import { initTool } from '../src/tools/init.js'
import { checkTool } from '../src/tools/check.js'
import { translateTool } from '../src/tools/translate.js'
import { glossaryTool } from '../src/tools/glossary.js'
import { libraryTool } from '../src/tools/library.js'
import { chaptersOf } from '../src/translate/segments.js'
import { readTranslateConfig } from '../src/translate/workspace.js'
import { adapterFor } from '../src/paper/adapters.js'
import { normalizeTitle } from '../src/library/registry.js'
import { withTempDir } from './helpers.js'

const OPTIONS = { valueMatchDigits: 4, listLimit: 6, maxIssues: 200, untrackedMinDigits: 5, maxReviewRounds: 4, reviewPassScore: 80 }
const exec = () => ({ signal: new AbortController().signal })

function run<A, R>(tool: ToolDefinition): (args: A, exec: { signal: AbortSignal }) => Promise<R> {
  return tool.execute as unknown as (args: A, exec: { signal: AbortSignal }) => Promise<R>
}

/** 初始化一个 markdown 项目并写入翻译工作区的源文。 */
async function setupProject(dir: string, sourceText: string): Promise<string> {
  await run<Record<string, unknown>, unknown>(initTool(OPTIONS))(
    { projectDir: dir, kind: 'contest', title: '示例', language: 'zh', engine: 'markdown' },
    exec(),
  )
  await mkdir(join(dir, 'translated'), { recursive: true })
  await writeFile(join(dir, 'translated', 'src.md'), sourceText, 'utf8')
  return 'translated/src.md'
}

const SOURCE = `# Sample Paper

## Introduction

This method achieves a RMSE of 0.1479 on the test set, as shown in [smith2024deep].
The improvement is 12.3% over the baseline.

## Method

We model the process with 3.2 billion parameters.
The code below reproduces the result.

\`\`\`python
print("hello")
\`\`\`

The formula $x^2 + y^2 = z^2$ holds.
`

test('mma_translate 建立工作区并返回段落级计划；不带参数时查看进度', async () => {
  await withTempDir(async (dir) => {
    const source = await setupProject(dir, SOURCE)
    const tool = translateTool()
    type Plan = {
      source: string
      targetLang: string
      engine: string
      configured: boolean
      totalSections: number
      doneSections: number
      next: { file: string; index: number; heading: string; paragraphs: { id: string; line: number }[] }
    }
    const first = await run<Record<string, unknown>, Plan>(tool)(
      { projectDir: dir, source, target: 'translated/dst.md', targetLang: 'zh' },
      exec(),
    )
    assert.equal(first.configured, true)
    assert.equal(first.targetLang, 'zh')
    assert.equal(first.engine, 'markdown')
    assert.equal(first.totalSections, 2)
    assert.equal(first.doneSections, 0)
    assert.equal(first.next.file, source)
    assert.equal(first.next.index, 1)
    assert.equal(first.next.heading, 'Introduction')
    assert.ok(first.next.paragraphs.length >= 1)

    const second = await run<Record<string, unknown>, Plan>(tool)({ projectDir: dir }, exec())
    assert.equal(second.configured, false)
    assert.equal(second.totalSections, 2)
    assert.equal(second.doneSections, 0)
  })
})

test('翻译 source 与 target 同路径或目录互相包含时拒绝配置', async () => {
  await withTempDir(async (dir) => {
    const source = await setupProject(dir, SOURCE)
    await assert.rejects(
      run<Record<string, unknown>, unknown>(translateTool())(
        { projectDir: dir, source, target: source, targetLang: 'zh' },
        exec(),
      ),
      (error: unknown) => error instanceof MathModelError && error.code === MMA_ERROR_CODES.INVALID_PROJECT,
    )

    await mkdir(join(dir, 'translated/source'), { recursive: true })
    await writeFile(join(dir, 'translated/source/a.md'), SOURCE, 'utf8')
    await assert.rejects(
      run<Record<string, unknown>, unknown>(translateTool())(
        { projectDir: dir, source: 'translated/source', target: 'translated/source/out', targetLang: 'zh' },
        exec(),
      ),
      (error: unknown) => error instanceof MathModelError && error.code === MMA_ERROR_CODES.INVALID_PROJECT,
    )
  })
})

test('损坏的 translate.json 报 INVALID_PROJECT，而不是内部错误', async () => {
  await withTempDir(async (dir) => {
    await setupProject(dir, SOURCE)
    await writeFile(join(dir, '.mma/translate.json'), '{bad', 'utf8')
    await assert.rejects(readTranslateConfig(dir), (error: unknown) => {
      assert.ok(error instanceof MathModelError)
      assert.equal(error.code, MMA_ERROR_CODES.INVALID_PROJECT)
      return true
    })
  })
})

test('译完一节后进度推进，next 指向下一节并带出命中的术语', async () => {
  await withTempDir(async (dir) => {
    const source = await setupProject(dir, SOURCE)
    const translate = translateTool()
    await run<Record<string, unknown>, unknown>(translate)(
      { projectDir: dir, source, target: 'translated/dst.md', targetLang: 'zh' },
      exec(),
    )
    await run<Record<string, unknown>, unknown>(glossaryTool())(
      { projectDir: dir, entries: [{ term: 'billion', translation: '十亿' }] },
      exec(),
    )
    await writeFile(
      join(dir, 'translated', 'dst.md'),
      '# 样例论文\n\n## Introduction\n\n该方法在测试集上取得了 0.1479 的均方根误差，见 [smith2024deep]。\n相比基线提升了 12.3%。\n',
      'utf8',
    )
    type Plan = { doneSections: number; totalSections: number; next?: { index: number; terms: { term: string; translation: string }[] } }
    const status = await run<Record<string, unknown>, Plan>(translate)({ projectDir: dir }, exec())
    assert.equal(status.doneSections, 1)
    assert.equal(status.next?.index, 2)
    assert.ok(status.next?.terms.some((item) => item.term === 'billion'))
  })
})

test('漏译一节与没写正文的节报 TRANSLATE_SEGMENT_MISSING', async () => {
  await withTempDir(async (dir) => {
    const source = await setupProject(dir, SOURCE)
    await run<Record<string, unknown>, unknown>(translateTool())(
      { projectDir: dir, source, target: 'translated/dst.md', targetLang: 'zh' },
      exec(),
    )
    // 译文只译了第一节，第二节空着正文。
    await writeFile(
      join(dir, 'translated', 'dst.md'),
      '# 样例论文\n\n## Introduction\n\n该方法在测试集上取得了 0.1479 的均方根误差，见 [smith2024deep]。相比基线提升了 12.3%。\n\n## Method\n\n',
      'utf8',
    )
    const result = await run<Record<string, unknown>, { issues: { code: string; line?: number }[] }>(checkTool(OPTIONS))(
      { projectDir: dir, scope: 'translate' },
      exec(),
    )
    const codes = result.issues.map((issue) => issue.code)
    assert.ok(codes.includes('TRANSLATE_SEGMENT_MISSING'))
    assert.ok(result.issues.every((issue) => issue.code.startsWith('TRANSLATE_')))
  })
})

test('数值保真：数字改动报错，万/亿/billion 等值换算与百分数两种口径都通过', async () => {
  await withTempDir(async (dir) => {
    const source = await setupProject(dir, SOURCE)
    await run<Record<string, unknown>, unknown>(translateTool())(
      { projectDir: dir, source, target: 'translated/dst.md', targetLang: 'zh' },
      exec(),
    )
    await writeFile(
      join(dir, 'translated', 'dst.md'),
      '# 样例论文\n\n## Introduction\n\n该方法在测试集上取得了 0.148 的均方根误差。\n\n## Method\n\n我们用 32 亿个参数建模该过程。\n',
      'utf8',
    )
    const result = await run<Record<string, unknown>, { issues: { code: string; message: string }[] }>(checkTool(OPTIONS))(
      { projectDir: dir, scope: 'translate' },
      exec(),
    )
    const numbers = result.issues.filter((issue) => issue.code === 'TRANSLATE_NUMBER_CHANGED')
    // 0.1479 → 0.148（4 位有效数字内一致，不报）；12.3% 丢了要报；3.2 billion → 32 亿等值，不报。
    assert.equal(numbers.length, 1)
    assert.ok(numbers[0].message.includes('12.3%'))
  })
})

test('0–10 的裸整数豁免；公式保真认空白差异，金额不算公式', async () => {
  await withTempDir(async (dir) => {
    const source = await setupProject(dir, `# Sample\n\n## Data\n\nCosts rose from $100 and $200 to $300.\nStep 3 shows the trend.\n\n## Model\n\nThe formula $x^2 + y^2$ holds.\n`)
    await run<Record<string, unknown>, unknown>(translateTool())(
      { projectDir: dir, source, target: 'translated/dst.md', targetLang: 'zh' },
      exec(),
    )
    await writeFile(
      join(dir, 'translated', 'dst.md'),
      '# 样例\n\n## 数据\n\n成本从 100 美元和 200 美元涨到 300 美元。\n第三步展示了趋势。\n\n## 模型\n\n公式 $x^2 + y^2$ 成立。\n',
      'utf8',
    )
    const result = await run<Record<string, unknown>, { issues: { code: string; message: string }[] }>(checkTool(OPTIONS))(
      { projectDir: dir, scope: 'translate' },
      exec(),
    )
    assert.deepEqual(result.issues.filter((issue) => issue.code === 'TRANSLATE_NUMBER_CHANGED').map((issue) => issue.message), [])
    assert.deepEqual(result.issues.filter((issue) => issue.code === 'TRANSLATE_MATH_CHANGED').map((issue) => issue.message), [])
  })
})

test('公式被改报 MATH_CHANGED；代码被改报 CODE_CHANGED', async () => {
  await withTempDir(async (dir) => {
    const source = await setupProject(dir, SOURCE)
    await run<Record<string, unknown>, unknown>(translateTool())(
      { projectDir: dir, source, target: 'translated/dst.md', targetLang: 'zh' },
      exec(),
    )
    await writeFile(
      join(dir, 'translated', 'dst.md'),
      '# 样例论文\n\n## Introduction\n\n该方法在测试集上取得了 0.1479 的均方根误差，见 [smith2024deep]。相比基线提升了 12.3%。\n\n## Method\n\n我们用 32 亿个参数建模该过程。\n代码如下。\n\n```python\nprint("hello world")\n```\n\n公式 $x^2 - y^2$ 成立。\n',
      'utf8',
    )
    const result = await run<Record<string, unknown>, { issues: { code: string; message: string }[] }>(checkTool(OPTIONS))(
      { projectDir: dir, scope: 'translate' },
      exec(),
    )
    const math = result.issues.find((issue) => issue.code === 'TRANSLATE_MATH_CHANGED')
    assert.ok(math !== undefined && math.message.includes('x^2 + y^2'))
    // 报错信息引用源文代码块的内容，指引模型去核对原文。
    const code = result.issues.find((issue) => issue.code === 'TRANSLATE_CODE_CHANGED')
    assert.ok(code !== undefined && code.message.includes('print("hello")'))
  })
})

test('引用键丢失报 TRANSLATE_CITE_MISSING；LaTeX 标签丢失报 TRANSLATE_LABEL_MISSING', async () => {
  await withTempDir(async (dir) => {
    // LaTeX：源文定义 \label{fig:error}，译文丢了。
    await run<Record<string, unknown>, unknown>(initTool(OPTIONS))(
      { projectDir: dir, kind: 'paper', title: 'L', language: 'en', engine: 'latex' },
      exec(),
    )
    await mkdir(join(dir, 'translated'), { recursive: true })
    await writeFile(
      join(dir, 'translated', 'src.tex'),
      '\\section{Intro}\nAs shown in \\cite{smith2024deep} and Figure~\\ref{fig:error}, the RMSE is 0.1479.\n\\label{fig:error}\n',
      'utf8',
    )
    await run<Record<string, unknown>, unknown>(translateTool())(
      { projectDir: dir, source: 'translated/src.tex', target: 'translated/dst.tex', targetLang: 'zh', engine: 'latex' },
      exec(),
    )
    await writeFile(
      join(dir, 'translated', 'dst.tex'),
      '\\section{引言}\n如 \\cite{smith2024deep} 与图所示，均方根误差为 0.1479。\n',
      'utf8',
    )
    const result = await run<Record<string, unknown>, { issues: { code: string }[] }>(checkTool(OPTIONS))(
      { projectDir: dir, scope: 'translate' },
      exec(),
    )
    const codes = result.issues.map((issue) => issue.code)
    assert.ok(codes.includes('TRANSLATE_LABEL_MISSING'))
    assert.equal(codes.includes('TRANSLATE_CITE_MISSING'), false)
  })
})

test('术语没用规定译法报 TRANSLATE_TERM_MISSING；残留检测按译文语言', async () => {
  await withTempDir(async (dir) => {
    // 源文两节，译文第二节整段照抄英文，残留检测才有对齐的节可比。
    const source = await setupProject(dir, `# Sample\n\n## Intro\n\nThe Markov chain converges quickly.\n\n## Method\n\nThe gradient descent method converges to a local minimum with probability one under standard assumptions.\n`)
    await run<Record<string, unknown>, unknown>(translateTool())(
      { projectDir: dir, source, target: 'translated/dst.md', targetLang: 'zh' },
      exec(),
    )
    await run<Record<string, unknown>, unknown>(glossaryTool())(
      { projectDir: dir, entries: [{ term: 'Markov chain', translation: '马尔可夫链' }] },
      exec(),
    )
    await writeFile(
      join(dir, 'translated', 'dst.md'),
      '# 样例\n\n## 引言\n\n马尔可夫过程收敛很快。\n\n## 方法\n\nThe gradient descent method converges to a local minimum with probability one under standard assumptions.\n',
      'utf8',
    )
    const result = await run<Record<string, unknown>, { issues: { code: string; message: string }[] }>(checkTool(OPTIONS))(
      { projectDir: dir, scope: 'translate' },
      exec(),
    )
    const term = result.issues.find((issue) => issue.code === 'TRANSLATE_TERM_MISSING')
    assert.ok(term !== undefined && term.message.includes('马尔可夫链'))
    assert.ok(result.issues.some((issue) => issue.code === 'TRANSLATE_LEFTOVER'))
  })
})

test('译英残留中文报 TRANSLATE_LEFTOVER；截断报 TRANSLATE_TRUNCATED', async () => {
  await withTempDir(async (dir) => {
    const long = `# Sample\n\n## Intro\n\n${'The proposed method improves the accuracy significantly under multiple scenarios and the experiments confirm the effectiveness of every component in the pipeline. '.repeat(3)}\n`
    const source = await setupProject(dir, long)
    await run<Record<string, unknown>, unknown>(translateTool())(
      { projectDir: dir, source, target: 'translated/dst.md', targetLang: 'en' },
      exec(),
    )
    await writeFile(
      join(dir, 'translated', 'dst.md'),
      `# Sample\n\n## Intro\n\nThe proposed method improves the accuracy significantly. 该方法效果很好。\n`,
      'utf8',
    )
    const result = await run<Record<string, unknown>, { issues: { code: string; message: string }[] }>(checkTool(OPTIONS))(
      { projectDir: dir, scope: 'translate' },
      exec(),
    )
    assert.ok(result.issues.some((issue) => issue.code === 'TRANSLATE_LEFTOVER'))
    assert.ok(result.issues.some((issue) => issue.code === 'TRANSLATE_TRUNCATED'))
  })
})

test('目录模式按相对路径配对，缺文件报 TRANSLATE_SEGMENT_MISSING', async () => {
  await withTempDir(async (dir) => {
    await setupProject(dir, SOURCE)
    await mkdir(join(dir, 'src'), { recursive: true })
    await mkdir(join(dir, 'dst'), { recursive: true })
    await writeFile(join(dir, 'src', 'a.md'), '# A\n\n## One\n\nAlpha has 0.1479 accuracy and costs 3.2 billion dollars.\n', 'utf8')
    await writeFile(join(dir, 'src', 'b.md'), '# B\n\n## One\n\nBeta has 12.3% gain.\n', 'utf8')
    await writeFile(join(dir, 'dst', 'a.md'), '# 甲\n\n## 一\n\n甲的精度为 0.1479，花费 32 亿美元。\n', 'utf8')
    await run<Record<string, unknown>, unknown>(translateTool())(
      { projectDir: dir, source: 'src', target: 'dst', targetLang: 'zh' },
      exec(),
    )
    const result = await run<Record<string, unknown>, { issues: { code: string; message: string }[] }>(checkTool(OPTIONS))(
      { projectDir: dir, scope: 'translate' },
      exec(),
    )
    const missing = result.issues.filter((issue) => issue.code === 'TRANSLATE_SEGMENT_MISSING')
    assert.equal(missing.length, 1)
    assert.ok(missing[0].message.includes('b.md'))
    assert.equal(result.issues.some((issue) => issue.code === 'TRANSLATE_NUMBER_CHANGED'), false)
  })
})

test('错误路径：无工作区抛 NO_WORKSPACE；source 不存在与形态不匹配被拒绝', async () => {
  await withTempDir(async (dir) => {
    await run<Record<string, unknown>, unknown>(initTool(OPTIONS))(
      { projectDir: dir, kind: 'contest', title: '示例', language: 'zh', engine: 'markdown' },
      exec(),
    )
    await assert.rejects(
      run<Record<string, unknown>, unknown>(checkTool(OPTIONS))({ projectDir: dir, scope: 'translate' }, exec()),
      (error: unknown) => {
        assert.ok(error instanceof MathModelError)
        assert.equal(error.code, MMA_ERROR_CODES.NO_WORKSPACE)
        return true
      },
    )
    const tool = translateTool()
    await assert.rejects(
      run<Record<string, unknown>, unknown>(tool)({ projectDir: dir, source: 'translated/none.md', target: 'd.md', targetLang: 'zh' }, exec()),
      (error: unknown) => {
        assert.ok(error instanceof MathModelError)
        assert.equal(error.code, MMA_ERROR_CODES.INVALID_PROJECT)
        return true
      },
    )
    // 只有 source 没有 target：参数手查拒绝。
    await assert.rejects(
      run<Record<string, unknown>, unknown>(tool)({ projectDir: dir, source: 'a.md' }, exec()),
      (error: unknown) => {
        assert.ok(error instanceof ToolArgsError)
        assert.deepEqual(error.violations, ['source、target、targetLang 必须同时提供（或不提供以查询进度）'])
        return true
      },
    )
    // 一个是文件一个是目录：领域错误。
    await mkdir(join(dir, 'srcdir'), { recursive: true })
    await writeFile(join(dir, 'a.md'), '# T\n\n## S\n\nText with 0.1479.\n', 'utf8')
    await assert.rejects(
      run<Record<string, unknown>, unknown>(tool)({ projectDir: dir, source: 'a.md', target: 'srcdir', targetLang: 'zh' }, exec()),
      (error: unknown) => {
        assert.ok(error instanceof MathModelError)
        assert.equal(error.code, MMA_ERROR_CODES.INVALID_PROJECT)
        return true
      },
    )
  })
})

test('mma_glossary 按 term 覆盖写入；坏输入整批拒绝（与 mma_record 同契约）', async () => {
  await withTempDir(async (dir) => {
    await run<Record<string, unknown>, unknown>(initTool(OPTIONS))(
      { projectDir: dir, kind: 'contest', title: '示例', language: 'zh', engine: 'markdown' },
      exec(),
    )
    const tool = glossaryTool()
    type Result = { stored: number; total: number; terms: string[] }
    const first = await run<Record<string, unknown>, Result>(tool)(
      { projectDir: dir, entries: [{ term: 'RMSE', translation: '均方根误差' }] },
      exec(),
    )
    assert.deepEqual(first, { stored: 1, total: 1, terms: ['RMSE'] })
    const second = await run<Record<string, unknown>, Result>(tool)(
      { projectDir: dir, entries: [{ term: 'RMSE', translation: '根均方误差' }] },
      exec(),
    )
    assert.equal(second.total, 1)
    await assert.rejects(
      run<Record<string, unknown>, unknown>(tool)(
        { projectDir: dir, entries: [{ term: 'RMSE', translation: '再改一次' }, { term: '', translation: 'x' }] },
        exec(),
      ),
      (error: unknown) => {
        assert.ok(error instanceof ToolArgsError)
        assert.ok(error.violations.some((item: string) => item.includes('entries[1].term')))
        return true
      },
    )
  })
})

test('章节切分：Markdown 文档标题不算章节，Typst 引入骨架不产生单元', () => {
  const markdown = chaptersOf(
    { file: 'a.md', abs: '/a.md', text: '# Doc\n\n## One\n\nAlpha.\n\n## Two\n\nBeta.\n' },
    adapterFor('markdown'),
  )
  assert.deepEqual(markdown.map((section) => section.heading), ['One', 'Two'])
  const skeleton = chaptersOf(
    { file: 'main.typ', abs: '/main.typ', text: '#set page("a4")\n#include "sections/01.typ"\n' },
    adapterFor('typst'),
  )
  assert.deepEqual(skeleton, [])
})

test('mma_library 登记、查重与文件存在性；mma_check(scope="library") 输出对应 code', async () => {
  await withTempDir(async (dir) => {
    await run<Record<string, unknown>, unknown>(initTool(OPTIONS))(
      { projectDir: dir, kind: 'paper', title: 'L', language: 'zh', engine: 'markdown' },
      exec(),
    )
    const tool = libraryTool()
    type LibResult = { stored: number; total: number; keys: string[] }
    const first = await run<Record<string, unknown>, LibResult>(tool)(
      {
        projectDir: dir,
        entries: [
          { key: 'smith2024deep', title: 'Deep Learning', authors: ['Alice Smith'], year: 2024, file: 'library/smith2024deep.pdf', doi: '10.1234/deep' },
          { key: 'dup', title: 'deep learning', authors: ['Bob Lee'], year: 2023, doi: '10.1234/deep' },
          { key: 'ghost', title: 'Ghost Paper', authors: ['Carol Wang'], year: 2025, file: 'library/ghost.pdf' },
        ],
      },
      exec(),
    )
    assert.equal(first.stored, 3)
    const result = await run<Record<string, unknown>, { issues: { code: string; message: string }[] }>(checkTool(OPTIONS))(
      { projectDir: dir, scope: 'library' },
      exec(),
    )
    assert.ok(result.issues.some((issue) => issue.code === 'LIT_DUPLICATE' && issue.message.includes('smith2024deep')))
    assert.ok(result.issues.some((issue) => issue.code === 'LIT_FILE_MISSING' && issue.message.includes('ghost.pdf')))
    // 文件补上后 smith 的 LIT_FILE_MISSING 消失；ghost.pdf 仍未创建，继续报。
    await mkdir(join(dir, 'library'), { recursive: true })
    await writeFile(join(dir, 'library', 'smith2024deep.pdf'), 'pdf', 'utf8')
    const again = await run<Record<string, unknown>, { issues: { code: string; message: string }[] }>(checkTool(OPTIONS))(
      { projectDir: dir, scope: 'library' },
      exec(),
    )
    assert.equal(again.issues.some((issue) => issue.message.includes('smith2024deep.pdf')), false)
    assert.ok(again.issues.some((issue) => issue.message.includes('ghost.pdf')))
    // bib 里定义了、库里没登记的键：元数据无从核对，报 LIT_BIB_UNTRACKED。
    await writeFile(join(dir, 'paper', 'refs.bib'), '@article{untracked2024fake, title={Fake}, year={2024}}\n', 'utf8')
    const withBib = await run<Record<string, unknown>, { issues: { code: string; message: string }[] }>(checkTool(OPTIONS))(
      { projectDir: dir, scope: 'library' },
      exec(),
    )
    assert.ok(withBib.issues.some((issue) => issue.code === 'LIT_BIB_UNTRACKED' && issue.message.includes('untracked2024fake')))
    // 坏输入：DOI 格式错误被整批拒绝。
    await assert.rejects(
      run<Record<string, unknown>, unknown>(tool)(
        { projectDir: dir, entries: [{ key: 'bad.doi', title: 'T', authors: ['A'], year: 2024, doi: 'doi:10.1/xx' }] },
        exec(),
      ),
      (error: unknown) => {
        assert.ok(error instanceof ToolArgsError)
        assert.ok(error.violations.some((item: string) => item.includes('entries[0].doi')))
        return true
      },
    )
  })
})

test('文献库标题归一化用于查重', () => {
  assert.equal(normalizeTitle('Deep Learning for  O.R.: A Survey!'), normalizeTitle('deep learning for or a survey'))
  assert.notEqual(normalizeTitle('A Survey'), normalizeTitle('A Survey of'))
})
