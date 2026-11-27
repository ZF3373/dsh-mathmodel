import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  RETAIN_FONT_FACTOR,
  RETAIN_MODE_LABEL,
  RETAIN_TWO_COLUMN_MIN,
  RetainBlockView,
  retainBlockStyle,
  retainTwoColumn,
  type RetainBlock,
  type RetainBlockRole,
} from '../client/panel.js'

/*
 * 译文页的阅读态渲染：段落级双语对照。
 *
 * 这些断言锁的是「右栏里读得下去」的几件事——两列/单列的切换、公式只显示一份、
 * 角色分档、以及对应 RetainPDF 自己那三颗胶囊的视图命名。
 * 组件本身不挂 hooks，可以直接拿 React 元素断言，不需要 DOM 渲染器。
 */

function block(input: Partial<RetainBlock> & Pick<RetainBlock, 'source'>): RetainBlock {
  return { role: 'paragraph', translated: '', kept: false, ...input }
}

/** 把 React 元素树摊平成文本，用来断言「显示了什么」。 */
function textOf(node: unknown): string {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  const element = node as { props?: { children?: unknown } }
  return textOf(element.props?.children)
}

/** 收集树里所有带样式的节点，按出现顺序。 */
function styledNodes(node: unknown): Array<{ style: Record<string, unknown>; children: unknown }> {
  if (node === null || node === undefined || typeof node !== 'object') return []
  if (Array.isArray(node)) return node.flatMap(styledNodes)
  const element = node as { props?: { style?: Record<string, unknown>; children?: unknown } }
  const props = element.props ?? {}
  const self = props.style === undefined ? [] : [{ style: props.style, children: props.children }]
  return [...self, ...styledNodes(props.children)]
}

function render(block: RetainBlock, twoColumn: boolean, factor = 1): unknown {
  return RetainBlockView({ block, factor, twoColumn })
}

test('视图命名对齐 RetainPDF 的三颗胶囊：对照 / 译文 / 原文', () => {
  assert.deepEqual(RETAIN_MODE_LABEL, { bilingual: '对照', translated: '译文', source: '原文' })
})

test('两列模式：原文在左、译文在右，同一段并排', () => {
  const tree = render(block({ source: 'Belief space', translated: '信念空间' }), true)
  const nodes = styledNodes(tree)
  const grid = nodes.find((node) => typeof node.style.gridTemplateColumns === 'string')
  assert.ok(grid !== undefined, '两列模式应当用 grid 布局')
  assert.equal(grid.style.gridTemplateColumns, '1fr 1fr')
  const text = textOf(tree)
  assert.ok(text.includes('Belief space') && text.includes('信念空间'), '两边都要出现')
  // 原文列先出现，与「英文左、中文右」一致。
  assert.ok(text.indexOf('Belief space') < text.indexOf('信念空间'), '原文应当排在译文左边')
})

test('单列模式：译文在上、原文在下，右栏窄时不挤成两半', () => {
  const tree = render(block({ source: 'Vector search', translated: '向量检索' }), false)
  const nodes = styledNodes(tree)
  assert.ok(!nodes.some((node) => typeof node.style.gridTemplateColumns === 'string'), '单列模式不该出现两列布局')
  const text = textOf(tree)
  assert.ok(text.indexOf('向量检索') < text.indexOf('Vector search'), '窄栏里译文是主语，英文垫在下面')
  // 英文必须是压暗的那份，否则读起来分不清主次。
  const sourceNode = nodes.find((node) => String(node.children ?? '').includes('Vector search'))
  assert.ok(sourceNode !== undefined, '应当能定位到原文节点')
  assert.ok(Number(sourceNode.style.opacity ?? 1) < 0.6, '原文要压暗')
})

test('kept 块只渲染一份：公式不重复显示空译文', () => {
  const formula = block({ role: 'formula', source: '$$v=w v$$', translated: '', kept: true })
  const tree = render(formula, true)
  const text = textOf(tree)
  assert.equal(text.split('$$v=w v$$').length - 1, 1, '公式只出现一次')
  // kept 不走两列，否则右侧会留一片空白把版面撑高。
  assert.ok(!styledNodes(tree).some((node) => typeof node.style.gridTemplateColumns === 'string'), 'kept 块不套两列网格')
})

test('译文为空的块自动只显示原文，不依赖宿主是否标了 kept', () => {
  const tree = render(block({ source: 'only source', translated: '   ', kept: false }), true)
  assert.equal(textOf(tree).trim(), 'only source')
})

test('角色分档：标题比正文大，脚注比正文小，公式等宽', () => {
  const paragraph = retainBlockStyle('paragraph', 1)
  const title = retainBlockStyle('title', 1)
  const heading = retainBlockStyle('heading', 1)
  const footnote = retainBlockStyle('footnote', 1)
  const formula = retainBlockStyle('formula', 1)
  assert.ok(Number(title.fontSize) > Number(heading.fontSize), '标题要大于小节标题')
  assert.ok(Number(heading.fontSize) > Number(paragraph.fontSize), '小节标题要大于正文')
  assert.ok(Number(footnote.fontSize) < Number(paragraph.fontSize), '脚注要小于正文')
  assert.match(String(formula.fontFamily), /monospace/, '公式用等宽字体')
  assert.equal(formula.whiteSpace, 'pre-wrap', 'LaTeX 里的换行要保留')
})

test('字号档位按 1 : 1.16 缩放正文，且三档单调递增', () => {
  assert.ok(RETAIN_FONT_FACTOR.s < RETAIN_FONT_FACTOR.m)
  assert.ok(RETAIN_FONT_FACTOR.m < RETAIN_FONT_FACTOR.l)
  const base = Number(retainBlockStyle('paragraph', RETAIN_FONT_FACTOR.m).fontSize)
  const large = Number(retainBlockStyle('paragraph', RETAIN_FONT_FACTOR.l).fontSize)
  assert.ok(large > base, '放大档必须真的更大')
})

test('每个角色都给出可用的基础样式，不会有 undefined 掉到 DOM 里', () => {
  const roles: RetainBlockRole[] = ['title', 'heading', 'paragraph', 'caption', 'formula', 'footnote', 'other']
  for (const role of roles) {
    const style = retainBlockStyle(role, 1)
    assert.ok(Number.isFinite(Number(style.fontSize)), `${role} 缺 fontSize`)
    assert.ok(Number.isFinite(Number(style.lineHeight)), `${role} 缺 lineHeight`)
    assert.equal(style.wordBreak, 'break-word', `${role} 长公式/URL 要能断行`)
  }
})

test('两列阈值：620px 起两列，之下单列（含边界）', () => {
  assert.equal(RETAIN_TWO_COLUMN_MIN, 620)
  assert.equal(retainTwoColumn(619), false)
  assert.equal(retainTwoColumn(620), true, '边界值本身算两列')
  assert.equal(retainTwoColumn(900), true)
  // 没量到宽（0）时必须走单列：右栏刚开始布局时 width 是 0，
  // 若把 0 当两列会先闪一下两列布局再跳回单列。
  assert.equal(retainTwoColumn(0), false, '宽度未知时应当按单列，别闪一下两列')
  assert.equal(retainTwoColumn(-1), false)
})

test('两列阈值比文件页的并排阈值更宽：两处用途不同，不能混用同一个数', () => {
  // 文件页 520 就并排（左边是窄文件树），译文页每列都要放正文，需要更宽。
  assert.ok(RETAIN_TWO_COLUMN_MIN > 520, '译文页的并排门槛应当高于文件页')
})
