import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { PaperAdapter, PaperFile } from '../src/paper/adapter.js'
import { latexAdapter, markdownAdapter, typstAdapter } from '../src/paper/adapters.js'
import { unusedCitationCheck, citationCheck } from '../src/checks/citations.js'
import { labelRefCheck } from '../src/checks/labels.js'
import { includeCheck } from '../src/checks/includes.js'
import { abstractValueCheck } from '../src/checks/abstract.js'
import { abstractMissingCheck, sensitivityMissingCheck } from '../src/checks/contest.js'
import { disclosureCheck } from '../src/checks/disclosure.js'
import { figureCheck } from '../src/checks/figures.js'
import { listHeavyCheck, placeholderCheck, sectionEmptyCheck } from '../src/checks/text.js'
import { untrackedNumberCheck, valueCheck } from '../src/checks/values.js'
import type { PaperContext } from '../src/checks/types.js'
import type { ProjectConfig, Registry, RegistryEntry } from '../src/types.js'
import { withTempDir } from './helpers.js'

const DIRS = { reports: 'reports', code: 'code', figures: 'figures', results: 'results', paper: 'paper', library: 'library' }
const PROJECT: ProjectConfig = { version: 1, title: 'T', kind: 'contest', language: 'zh', engine: 'typst', dirs: DIRS, paperMain: 'paper/main.typ' }
const OPTIONS = { valueMatchDigits: 4, listLimit: 6, untrackedMinDigits: 5 }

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
  // 标签与文献键分开：`<fig-a>` 是标签，不进文献键集合。
  const bibKeys = await typstAdapter.definedCitationKeys([file(text)], file(text))
  assert.deepEqual([...bibKeys], [])
  assert.deepEqual([...typstAdapter.definedLabelKeys([file(text)])].sort(), ['fig-a'])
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

test('sections：只按最高级标题切分，子标题留在正文里', () => {
  const typst = ['= 摘要', '正文 A', '== 子标题', '正文 B', '= 结论', '正文 C'].join('\n')
  const typstSections = typstAdapter.sections(typst)
  assert.deepEqual(typstSections.map((section) => [section.heading, section.line]), [
    ['摘要', 1],
    ['结论', 5],
  ])
  assert.ok(typstSections[0].body.includes('子标题'))

  const latex = ['\\section{方法}', '方法正文', '\\subsection{细节}', '细节正文'].join('\n')
  assert.deepEqual(latexAdapter.sections(latex).map((section) => section.heading), ['方法'])

  // Markdown 单文件论文：首行的大标题是文档标题，其下每个二级标题才是章节。
  const markdown = ['# 标题', '## 摘要', '摘要正文', '## 结论', ''].join('\n')
  const markdownSections = markdownAdapter.sections(markdown)
  assert.deepEqual(markdownSections.map((section) => section.heading), ['摘要', '结论'])

  // 章节文件里第一个标题之前的内容单独成块，标记为导言，不参与空章节判定。
  const withPreamble = ['% 导言片段', '\\section{方法}', '正文'].join('\n')
  const preambleSections = latexAdapter.sections(withPreamble)
  assert.equal(preambleSections.length, 2)
  assert.equal(preambleSections[0].preamble, true)
  assert.equal(preambleSections[0].line, 1)
})

test('文本检查：占位符是 error，列表过多与空章节是 warn，注释与代码块不参与', async () => {
  // 主文件只是引入骨架，不带标题；章节都在 sections/ 下。
  const main = file('#include "sections/06_model.typ"\n', 'paper/main.typ')
  const files = [
    main,
    file('= 结果\n\n结果待补充。\n\n```python\nTODO = 1\n```\n', 'paper/sections/06_model.typ'),
    file('= 假设\n- 一\n- 二\n- 三\n- 四\n- 五\n- 六\n- 七\n', 'paper/sections/04_assumptions.typ'),
    file('= 符号\n\n// 只有注释\n', 'paper/sections/05_notation.typ'),
  ]
  const paper = context(typstAdapter, files)
  assert.deepEqual((await placeholderCheck.run(paper)).map((issue) => [issue.file, issue.line]), [['paper/sections/06_model.typ', 3]])
  // 06 只有一句占位（不足 10 字），05 只有注释，两者都算空章节；主文件与假设节不算。
  assert.deepEqual(
    (await sectionEmptyCheck.run(paper)).map((issue) => issue.file).sort(),
    ['paper/sections/05_notation.typ', 'paper/sections/06_model.typ'],
  )
  assert.deepEqual((await listHeavyCheck.run(paper)).map((issue) => [issue.code, issue.file]), [
    ['LIST_HEAVY', 'paper/sections/04_assumptions.typ'],
  ])
})

test('列表上限按节计算，不按整份文件累加', async () => {
  // 四节各 2 项，合计 8 项超过上限 6，但没有一节超过。
  const paper = context(typstAdapter, [
    file(['= A', '- 1', '- 2', '= B', '- 3', '- 4', '= C', '- 5', '- 6', '= D', '- 7', '- 8'].join('\n'), 'paper/main.typ'),
  ])
  assert.deepEqual(await listHeavyCheck.run(paper), [])
})

test('Markdown 单文件论文的空章节也能查出来', async () => {
  const paper = context(markdownAdapter, [
    file(['# 标题', '## 摘要', '本文建立线性回归模型，得到 RMSE 为 0.1479。', '## 结论', ''].join('\n'), 'paper/paper.md'),
  ])
  const issues = await sectionEmptyCheck.run(paper)
  assert.deepEqual(issues.map((issue) => [issue.code, issue.message.includes('结论')]), [['SECTION_EMPTY', true]])
})

test('数值检查：登记值必须出现在正文里，正文里未登记的高精度数值给出 warn', async () => {
  const entry = (key: string, value: number): RegistryEntry => ({ key, label: key, value, source: 'code/problem1.py', recordedAt: '' })
  const paper = context(typstAdapter, [file('斜率为 2.001，RMSE 为 0.1479，另一个量是 3.14159。')], {
    registry: {
      version: 1,
      entries: [entry('p1.slope', 2.001048951), entry('p1.rmse', 0.14785766), entry('p2.cost', 999)],
    },
  })
  assert.deepEqual((await valueCheck.run(paper)).map((issue) => issue.message.includes('p2.cost')), [true])
  assert.deepEqual(
    (await untrackedNumberCheck.run(paper)).map((issue) => [issue.code, issue.line, issue.message.includes('3.14159')]),
    [['NUMBER_UNTRACKED', 1, true]],
  )
})

test('负值、排版减号与百分数都能与登记值对上', async () => {
  const entry = (key: string, value: number): RegistryEntry => ({ key, label: key, value, source: 'code/problem1.py', recordedAt: '' })
  const paper = context(markdownAdapter, [file('# 结果\n\n相关系数为 -0.8721，相对误差为 3.25%，覆盖率为 95%。')], {
    registry: {
      version: 1,
      entries: [entry('p1.corr', -0.87213), entry('p1.rel', 0.0325), entry('p1.cover', 0.95)],
    },
  })
  // 排版用的 U+2212 减号与全角减号同样要认。
  const typographic = context(markdownAdapter, [file('# 结果\n\n相关系数为 \u22120.8721，另一处写作 \uff0d0.8721。')], {
    registry: { version: 1, entries: [entry('p1.corr', -0.87213)] },
  })
  assert.deepEqual(await valueCheck.run(paper), [])
  assert.deepEqual(await valueCheck.run(typographic), [])
})

test('引用检查：文献键与标签分开判定，文献键没定义报 error、列了不引报 warn', async () => {
  await withTempDir(async (dir) => {
    const paperDir = join(dir, 'paper')
    await mkdir(paperDir, { recursive: true })
    await writeFile(
      join(paperDir, 'refs.bib'),
      ['@article{known, title={A}.},', '@article{orphan, title={B}.},'].join('\n'),
    )
    const main = file(['= 结果', '#bibliography("refs.bib")', '见 @known。另见 @unknown。', '<fig-a>'].join('\n'), 'paper/main.typ', join(paperDir, 'main.typ'))
    const paper = context(typstAdapter, [main], { root: dir })

    assert.deepEqual((await citationCheck.run(paper)).map((issue) => [issue.code, issue.line]), [['CITE_UNRESOLVED', 3]])
    const unused = await unusedCitationCheck.run(paper)
    assert.deepEqual(unused.map((issue) => [issue.code, issue.message.includes('orphan')]), [['CITE_UNUSED', true]])
    // 标签不是文献：未被引用的 <fig-a> 不报 CITE_UNUSED。
    assert.ok(!unused.some((issue) => issue.message.includes('fig-a')))

    // `@fig-a` 是标签引用，只要标签存在就不算未定义。
    const labelled = context(
      typstAdapter,
      [file(['= 结果', '#bibliography("refs.bib")', '见 @fig-a 与 @unknown。', '<fig-a>'].join('\n'), 'paper/main.typ', join(paperDir, 'main.typ'))],
      { root: dir },
    )
    assert.deepEqual((await citationCheck.run(labelled)).map((issue) => [issue.code, issue.line]), [['CITE_UNRESOLVED', 3]])
  })
})

test('标签引用检查：LaTeX 的 \\ref 找不到 \\label 时报 error', async () => {
  const text = ['\\section{方法}', '结果见表~\\ref{tab:cost} 与图~\\ref{fig:none}。', '\\begin{table}\\caption{成本}\\label{tab:cost}\\end{table}'].join('\n')
  const paper = context(latexAdapter, [file(text, 'paper/main.tex')])
  assert.deepEqual((await labelRefCheck.run(paper)).map((issue) => [issue.code, issue.line, issue.message]), [
    ['LABEL_UNRESOLVED', 2, '引用的标签没有定义：fig:none'],
  ])
  // 注释里与代码块里的 \ref 不算。
  const quiet = context(latexAdapter, [file(['\\section{方法}', '% 见~\\ref{nope}', '\\begin{verbatim}\\ref{also}\\end{verbatim}', '结果见表~\\ref{tab:cost}。', '\\begin{table}\\label{tab:cost}\\end{table}'].join('\n'), 'paper/main.tex')])
  assert.deepEqual(await labelRefCheck.run(quiet), [])
})

test('引入检查：#include 与 \\input 指向不存在的文件时报 error', async () => {
  await withTempDir(async (dir) => {
    const paperDir = join(dir, 'paper')
    await mkdir(join(paperDir, 'sections'), { recursive: true })
    await writeFile(join(paperDir, 'sections/01_abstract.typ'), '= 摘要\n\n正文。\n')
    const typstMain = join(paperDir, 'main.typ')
    await writeFile(typstMain, '#include "sections/01_abstract.typ"\n#include "sections/nope.typ"\n')
    const typst = context(
      typstAdapter,
      [file('#include "sections/01_abstract.typ"\n#include "sections/nope.typ"\n', 'paper/main.typ', typstMain)],
      { root: dir },
    )
    assert.deepEqual((await includeCheck.run(typst)).map((issue) => [issue.code, issue.line]), [['INCLUDE_MISSING', 2]])

    // LaTeX 的 \input 相对主文件所在目录，扩展名可以省略。
    await writeFile(join(paperDir, 'sections/02_intro.tex'), '\\section{引言}\n正文\n')
    const latexMain = join(paperDir, 'main.tex')
    await writeFile(latexMain, '\\input{sections/02_intro}\n\\input{sections/nope}\n')
    const latex = context(
      latexAdapter,
      [file('\\input{sections/02_intro}\n\\input{sections/nope}\n', 'paper/main.tex', latexMain)],
      { root: dir },
    )
    assert.deepEqual((await includeCheck.run(latex)).map((issue) => [issue.code, issue.line]), [['INCLUDE_MISSING', 2]])
  })
})

test('代码块里的图引用、文献引用与标签引用都不算正文引用', async () => {
  const text = ['```', '#image("no.png")', '见 @ghost。', '```', '正文见 @fig-a。', '<fig-a>'].join('\n')
  const paper = context(typstAdapter, [file(text)])
  assert.deepEqual(await figureCheck.run(paper), [])
  assert.deepEqual(await citationCheck.run(paper), [])

  const latex = [
    '\\begin{verbatim}',
    '\\includegraphics{no.png}',
    '见~\\ref{nope}。',
    '\\end{verbatim}',
    '正文见表~\\ref{tab:a}。',
    '\\begin{table}\\label{tab:a}\\end{table}',
  ].join('\n')
  const latexPaper = context(latexAdapter, [file(latex, 'paper/main.tex')])
  assert.deepEqual(await figureCheck.run(latexPaper), [])
  assert.deepEqual(await labelRefCheck.run(latexPaper), [])
})

test('Markdown 图片路径里的空格与尖括号都能解析，不会被空白截断', () => {
  assert.deepEqual(markdownAdapter.imageRefs('![](figures/a b.png)').map((ref) => ref.target), ['figures/a b.png'])
  assert.deepEqual(markdownAdapter.imageRefs('![](<figures/a b.png>)').map((ref) => ref.target), ['figures/a b.png'])
  assert.deepEqual(markdownAdapter.imageRefs('![](a.png "标题")').map((ref) => ref.target), ['a.png'])
  assert.deepEqual(markdownAdapter.imageRefs('![]( )'), [])
})

test('数值检查：附录与数据文件里的数不追踪，名字里含 data 整词的才算', async () => {
  const entry = (key: string, value: number): RegistryEntry => ({ key, label: key, value, source: 'code/problem1.py', recordedAt: '' })
  const paper = context(
    typstAdapter,
    [
      file('主文件里的 3.14159。', 'paper/main.typ'),
      file('数据部分 1.23456。', 'paper/sections/10_appendix.typ'),
      file('另一处 6.78901。', 'paper/sections/05_metadata.typ'),
    ],
    { registry: { version: 1, entries: [entry('p1.pi', 3.14159)] } },
  )
  // 附录里的数不追踪；metadata 里不是 data 整词，照常追踪。
  assert.deepEqual(
    (await untrackedNumberCheck.run(paper)).map((issue) => [issue.file, issue.line, issue.message]),
    [['paper/sections/05_metadata.typ', 1, '正文里的 6.78901 没有对应的登记记录']],
  )
})

test('VALUE_MISSING 定位到论文主文件，脚本出处写进说明', async () => {
  const entry = (key: string, value: number): RegistryEntry => ({ key, label: key, value, source: 'code/problem2.py', recordedAt: '' })
  const paper = context(typstAdapter, [file('正文里没有写这个数。', 'paper/main.typ')], {
    registry: { version: 1, entries: [entry('p2.cost', 999)] },
  })
  const issues = await valueCheck.run(paper)
  assert.deepEqual(issues.map((issue) => [issue.file, issue.message.includes('来源：code/problem2.py')]), [
    ['paper/main.typ', true],
  ])
})

test('摘要没有数值时给出 warn，只有竞赛论文才查', async () => {
  const body = ['= 摘要', '本文建立模型并取得了良好的效果。', '= 问题重述', '题面给出了数据。'].join('\n')
  const contest = context(typstAdapter, [file(body)])
  assert.deepEqual((await abstractValueCheck.run(contest)).map((issue) => issue.code), ['ABSTRACT_NO_VALUE'])

  const withNumber = context(typstAdapter, [file(body.replace('良好的效果', 'RMSE 为 0.1479 的效果'))])
  assert.deepEqual(await abstractValueCheck.run(withNumber), [])

  // 全角数字与全角小数点同样算「摘要里有具体数值」。
  const fullWidth = context(typstAdapter, [file(body.replace('良好的效果', 'RMSE 为 ０．１４７９ 的效果'))])
  assert.deepEqual(await abstractValueCheck.run(fullWidth), [])

  const research = context(typstAdapter, [file(body)], { project: { ...PROJECT, kind: 'paper' } })
  assert.deepEqual(await abstractValueCheck.run(research), [])
})

test('竞赛论文缺摘要或灵敏度章节时提示，科研项目不查', async () => {
  const noAbstract = file('= 问题重述\n\n题面给出了数据。\n\n= 模型检验与灵敏度分析\n\n参数扰动 0.1。\n')
  const missing = await abstractMissingCheck.run(context(typstAdapter, [noAbstract]))
  assert.deepEqual(missing.map((issue) => issue.code), ['ABSTRACT_MISSING'])
  assert.equal(missing[0]?.severity, 'error')

  const withAbstract = file('= 摘要\n\nRMSE 为 0.1479。\n\n= 灵敏度分析\n\n扰动 0.1。\n')
  assert.deepEqual(await abstractMissingCheck.run(context(typstAdapter, [withAbstract])), [])
  assert.deepEqual(await sensitivityMissingCheck.run(context(typstAdapter, [withAbstract])), [])

  const noSensitivity = file('= 摘要\n\nRMSE 为 0.1479。\n\n= 模型评价\n\n优点明显。\n')
  const sens = await sensitivityMissingCheck.run(context(typstAdapter, [noSensitivity]))
  assert.deepEqual(sens.map((issue) => issue.code), ['SENSITIVITY_MISSING'])
  assert.equal(sens[0]?.severity, 'warn')

  // Summary Sheet 算摘要；科研项目两种检查都不产出。
  const summary = file('= Summary Sheet\n\nOur model achieves RMSE 0.15.\n')
  assert.deepEqual(await abstractMissingCheck.run(context(typstAdapter, [summary])), [])
  const paperProject = context(typstAdapter, [noAbstract], { project: { ...PROJECT, kind: 'paper' } })
  assert.deepEqual(await abstractMissingCheck.run(paperProject), [])
  assert.deepEqual(await sensitivityMissingCheck.run(paperProject), [])
})

test('科研论文缺 AI 使用声明时提示；有声明措辞或竞赛项目不报', async () => {
  const plain = file('= 结论\n\nRMSE 为 0.1479。\n')
  const contest = context(typstAdapter, [plain])
  assert.deepEqual(await disclosureCheck.run(contest), [])

  const paperPlain = context(typstAdapter, [plain], { project: { ...PROJECT, kind: 'paper' } })
  const issues = await disclosureCheck.run(paperPlain)
  assert.deepEqual(issues.map((issue) => issue.code), ['AI_DISCLOSURE_MISSING'])
  assert.equal(issues[0]?.severity, 'warn')

  // 正文讨论 LLM 不算声明；声明式措辞才算。
  const discussesLlm = context(typstAdapter, [file('= 方法\n\n我们对比了若干大语言模型。\n')], { project: { ...PROJECT, kind: 'paper' } })
  assert.deepEqual((await disclosureCheck.run(discussesLlm)).map((row) => row.code), ['AI_DISCLOSURE_MISSING'])

  const declared = context(typstAdapter, [file('= AI 使用声明\n\n论文写作使用了 AI 辅助，作者对全部内容负责。\n')], { project: { ...PROJECT, kind: 'paper' } })
  assert.deepEqual(await disclosureCheck.run(declared), [])

  const english = context(markdownAdapter, [file('# Acknowledgements\n\nThis manuscript was prepared with AI-assisted drafting.\n')], { project: { ...PROJECT, kind: 'paper' } })
  assert.deepEqual(await disclosureCheck.run(english), [])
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
    const paper = context(typstAdapter, [file(text, 'paper/main.typ', join(dir, 'paper/main.typ'))], {
      root: dir,
      figureFiles: [join(dir, 'figures/orphan.png')],
    })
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
