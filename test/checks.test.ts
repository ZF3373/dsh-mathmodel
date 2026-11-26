import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { PaperAdapter, PaperFile } from '../src/paper/adapter.js'
import { latexAdapter, typstAdapter } from '../src/paper/adapters.js'
import { citationCheck } from '../src/checks/citations.js'
import { figureCheck } from '../src/checks/figures.js'
import { listHeavyCheck, placeholderCheck, sectionEmptyCheck } from '../src/checks/text.js'
import { untrackedNumberCheck, valueCheck } from '../src/checks/values.js'
import type { PaperContext } from '../src/checks/types.js'
import type { ProjectConfig, Registry, RegistryEntry } from '../src/types.js'
import { withTempDir } from './helpers.js'

const DIRS = { reports: 'reports', code: 'code', figures: 'figures', results: 'results', paper: 'paper' }
const PROJECT: ProjectConfig = { version: 1, title: 'T', kind: 'contest', language: 'zh', engine: 'typst', dirs: DIRS, paperMain: 'paper/main.typ' }
const OPTIONS = { valueMatchDigits: 4, listLimit: 6 }

function file(text: string, name = 'paper/main.typ', abs = `/repo/${name}`): PaperFile {
  return { file: name, abs, text }
}

function context(adapter: PaperAdapter, files: PaperFile[], extra: Partial<PaperContext> = {}): PaperContext {
  const main = files[0]
  return {
    root: '/repo',
    project: { ...PROJECT, engine: adapter.engine },
    adapter,
    main,
    files,
    registry: { version: 1, entries: [] } satisfies Registry,
    figureFiles: [],
    options: OPTIONS,
    ...extra,
  }
}

test('Typst：caption、label 引用与注释的处理', async () => {
  const text = [
    '#figure(image("../../figures/a.pdf"), caption: [拟合]) <fig-a>',
    '= 结果',
    '见 @fig-a 与 @coder1994。',
    '#image("b.png")',
    '// 注释里的 @fake 与 #image("no.png") 不算',
  ].join('\n')
  const refs = typstAdapter.imageRefs(text.split('\n').slice(0, 4).join('\n'))
  assert.deepEqual(refs.map((ref) => [ref.target, ref.hasCaption, ref.line]), [
    ['../../figures/a.pdf', true, 1],
    ['b.png', false, 4],
  ])
  const clean = text.split('\n').map((line) => typstAdapter.stripComment(line)).join('\n')
  const cites = typstAdapter.citations(clean)
  assert.deepEqual(cites.map((cite) => cite.keys), [['fig-a'], ['coder1994']])
  const defined = await typstAdapter.definedCitationKeys([file(text)], file(text))
  assert.deepEqual([...defined].sort(), ['fig-a'])
})

test('LaTeX：figure 环境里的 caption、注释、cite 与 bibitem', async () => {
  const text = [
    '\\begin{figure}[htbp]',
    '  \\centering',
    '  \\includegraphics[width=0.8\\textwidth]{figures/a} % 60% 是注释',
    '  \\caption{拟合结果}',
    '\\end{figure}',
    '\\includegraphics{figures/b}',
    '结论见 \\citep[p.~3]{coder1994,box1976}。',
    '\\begin{thebibliography}{9}\\bibitem{coder1994} W. N. Venables. \\end{thebibliography}',
  ].join('\n')
  const refs = latexAdapter.imageRefs(text)
  assert.deepEqual(refs.map((ref) => [ref.target, ref.hasCaption]), [['figures/a', true], ['figures/b', false]])
  assert.equal(latexAdapter.stripComment(text.split('\n')[2]).trim().endsWith('{figures/a}'), true)
  assert.deepEqual(latexAdapter.citations(text).map((cite) => cite.keys), [['coder1994', 'box1976']])
  assert.deepEqual([...(await latexAdapter.definedCitationKeys([file(text)], file(text)))], ['coder1994'])
  assert.equal(latexAdapter.listItems('\\item a \\item b'), 2)
})

test('maskCode 抹掉代码块但保持行号', () => {
  const typst = 'a\n```python\nTODO = 1\n```\nb\n'
  assert.equal(typstAdapter.maskCode(typst).split('\n').length, typst.split('\n').length)
  assert.equal(typstAdapter.maskCode(typst).includes('TODO'), false)
  const latex = 'a\n\\begin{verbatim}\nTODO\n\\end{verbatim}\nb'
  assert.equal(latexAdapter.maskCode(latex).split('\n').length, latex.split('\n').length)
  assert.equal(latexAdapter.maskCode(latex).includes('TODO'), false)
})

test('文本检查：占位符是 error，列表过多与空章节是 warn，注释与代码块不参与', async () => {
  const files = [
    file('= 结果\n\n结果待补充。\n\n```python\nTODO = 1\n```\n', 'paper/sections/06_model.typ'),
    file('= 假设\n- 一\n- 二\n- 三\n- 四\n- 五\n- 六\n- 七\n', 'paper/sections/04_assumptions.typ'),
    file('= 符号\n\n// 只有注释\n', 'paper/sections/05_notation.typ'),
  ]
  const paper = context(typstAdapter, files)
  assert.deepEqual((await placeholderCheck.run(paper)).map((issue) => [issue.file, issue.line]), [['paper/sections/06_model.typ', 3]])
  assert.deepEqual((await sectionEmptyCheck.run(paper)).map((issue) => issue.code), ['SECTION_EMPTY'])
  assert.deepEqual((await listHeavyCheck.run(paper)).map((issue) => issue.code), ['LIST_HEAVY'])
})

test('数值检查：登记值必须出现在正文里，正文里未登记的高精度数值给出 warn', async () => {
  const entry = (key: string, value: number): RegistryEntry => ({ key, label: key, value, source: 'code/problem1.py', recordedAt: '' })
  const paper = context(typstAdapter, [file('斜率为 2.001，RMSE 为 0.1479，另一个量是 3.14159。')], {
    registry: { version: 1, entries: [entry('p1.slope', 2.001048951), entry('p1.rmse', 0.14785766), entry('p2.cost', 999)] },
  })
  assert.deepEqual((await valueCheck.run(paper)).map((issue) => issue.message.includes('p2.cost')), [true])
  assert.deepEqual((await untrackedNumberCheck.run(paper)).map((issue) => [issue.code, issue.line, issue.message.includes('3.14159')]), [['NUMBER_UNTRACKED', 1, true]])
})

test('引用检查：没有定义的键报 error，已定义的不报', async () => {
  const paper = context(typstAdapter, [file('见 @known。另见 @unknown。\n<known>')])
  assert.deepEqual((await citationCheck.run(paper)).map((issue) => [issue.code, issue.line]), [['CITE_UNRESOLVED', 1]])
})

test('图表检查：缺图是 error，缺 caption 与未引用是 warn', async () => {
  await withTempDir(async (dir) => {
    await mkdir(join(dir, 'figures'), { recursive: true })
    await writeFile(join(dir, 'figures/a.pdf'), '%PDF-1.4')
    await writeFile(join(dir, 'figures/orphan.png'), 'png')
    await mkdir(join(dir, 'paper'), { recursive: true })
    const text = [
      '#figure(image("../figures/a.pdf"), caption: [有标题])',
      '#image("../figures/a.pdf")',
      '#image("../figures/nope.pdf")',
    ].join('\n')
    const paper = context(typstAdapter, [file(text, 'paper/main.typ', join(dir, 'paper/main.typ'))], { root: dir, figureFiles: [join(dir, 'figures/orphan.png')] })
    const issues = await figureCheck.run(paper)
    assert.deepEqual(
      issues.map((issue) => [issue.code, issue.line, issue.severity]),
      [
        ['CAPTION_MISSING', 2, 'warn'],
        ['FIG_MISSING', 3, 'error'],
        ['FIG_UNREFERENCED', undefined, 'warn'],
      ],
    )
  })
})
