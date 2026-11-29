import assert from 'node:assert/strict'
import test from 'node:test'
import {
  FLOW_TEMPLATES,
  docBounds,
  edgeGeometry,
  emptyDoc,
  exportSvg,
  freshId,
  parseDrawio,
  serializeDrawio,
  shapeOfStyle,
  type FlowDoc,
} from '../client/flow-model.js'

const SAMPLE: FlowDoc = {
  nodes: [
    { id: 'a', value: '开始 & <测试>\n第二行', x: 100, y: 20, w: 150, h: 50, style: 'stadium' },
    { id: 'b', value: '判定?', x: 110, y: 140, w: 130, h: 70, style: 'diamond' },
    { id: 'c', value: '结束', x: 100, y: 280, w: 150, h: 50, style: 'rounded' },
  ],
  edges: [
    { id: 'e1', value: '', source: 'a', target: 'b', dashed: false, points: [] },
    { id: 'e2', value: '是', source: 'b', target: 'c', dashed: true, points: [{ x: 400, y: 200 }] },
  ],
}

test('drawio roundtrip：节点、连线、折点、实体、多行文本', () => {
  const xml = serializeDrawio(SAMPLE, 'roundtrip')
  const back = parseDrawio(xml)
  assert.equal(back.nodes.length, 3)
  assert.equal(back.edges.length, 2)
  const a = back.nodes.find((node) => node.id === 'a')
  assert.equal(a?.value, '开始 & <测试>\n第二行')
  assert.equal(a?.style, 'stadium')
  assert.equal(a?.x, 100)
  const b = back.nodes.find((node) => node.id === 'b')
  assert.equal(b?.style, 'diamond')
  const e2 = back.edges.find((edge) => edge.id === 'e2')
  assert.equal(e2?.dashed, true)
  assert.equal(e2?.value, '是')
  assert.deepEqual(e2?.points, [{ x: 400, y: 200 }])
})

test('parseDrawio 读桌面版 drawio 常见写法（HTML value / 自闭合 geometry）', () => {
  const xml = `<mxfile><diagram id="d" name="n"><mxGraphModel><root>
    <mxCell id="0"/><mxCell id="1" parent="0"/>
    <mxCell id="2" value="数据&lt;br&gt;清洗" style="rounded=1;whiteSpace=wrap;html=1;" vertex="1" parent="1"><mxGeometry x="10" y="20" width="120" height="40" as="geometry"/></mxCell>
    <mxCell id="3" value="判定" style="rhombus;whiteSpace=wrap;html=1;" vertex="1" parent="1"><mxGeometry x="10" y="120" width="100" height="60" as="geometry"/></mxCell>
    <mxCell id="4" style="edgeStyle=orthogonalEdgeStyle;html=1;" edge="1" parent="1" source="2" target="3"><mxGeometry relative="1" as="geometry"/></mxCell>
  </root></mxGraphModel></diagram></mxfile>`
  const doc = parseDrawio(xml)
  assert.equal(doc.nodes.length, 2)
  assert.equal(doc.nodes[0]?.value, '数据\n清洗')
  assert.equal(doc.nodes[0]?.style, 'rounded')
  assert.equal(doc.nodes[1]?.style, 'diamond')
  assert.equal(doc.edges.length, 1)
  assert.equal(doc.edges[0]?.source, '2')
})

test('shapeOfStyle 形状归类', () => {
  assert.equal(shapeOfStyle('rhombus;whiteSpace=wrap;'), 'diamond')
  assert.equal(shapeOfStyle('ellipse;'), 'ellipse')
  assert.equal(shapeOfStyle('shape=parallelogram;'), 'parallelogram')
  assert.equal(shapeOfStyle('rounded=1;arcSize=50;'), 'stadium')
  assert.equal(shapeOfStyle('rounded=1;arcSize=12;'), 'rounded')
  assert.equal(shapeOfStyle('rounded=0;'), 'rect')
})

test('exportSvg：白底、箭头、节点文字与连线标签都在', () => {
  const svg = exportSvg(SAMPLE)
  assert.ok(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"'))
  assert.ok(svg.includes('fill="#ffffff"'))
  assert.ok(svg.includes('marker-end="url(#arrow)"'))
  assert.ok(svg.includes('开始 &amp; &lt;测试&gt;'))
  assert.ok(svg.includes('第二行'))
  assert.ok(svg.includes('>是</text>'))
  assert.ok(svg.includes('stroke-dasharray="5 4"'))
  assert.ok(svg.includes('<polygon'), '菱形节点应是 polygon')
})

test('edgeGeometry：上下主方向走正交三段，水平对齐走直线', () => {
  const top = { id: 't', value: '', x: 100, y: 0, w: 100, h: 50, style: 'rect' as const }
  const below = { id: 'b', value: '', x: 100, y: 150, w: 100, h: 50, style: 'rect' as const }
  const straight = edgeGeometry(top, below, [])
  assert.equal(straight.path, 'M 150 50 L 150 150')
  const offset = { ...below, x: 300 }
  const bent = edgeGeometry(top, offset, [])
  assert.ok(bent.path.split('L').length >= 4, '错位时应走折线')
})

test('模板库：四套模板都能序列化再解析，节点连线不丢', () => {
  assert.equal(FLOW_TEMPLATES.length, 4)
  for (const template of FLOW_TEMPLATES) {
    const xml = serializeDrawio(template.doc, template.id)
    const back = parseDrawio(xml)
    assert.equal(back.nodes.length, template.doc.nodes.length, template.id)
    assert.equal(back.edges.length, template.doc.edges.length, template.id)
    const ids = new Set(back.nodes.map((node) => node.id))
    for (const edge of back.edges) {
      assert.ok(ids.has(edge.source) && ids.has(edge.target), `${template.id} 连线端点必须存在`)
    }
    const svg = exportSvg(back)
    assert.ok(svg.includes('</svg>'))
  }
})

test('freshId 与 docBounds、空文档', () => {
  assert.equal(freshId(SAMPLE, 'n'), 'n1')
  assert.equal(freshId(SAMPLE, 'e'), 'e3')
  const bounds = docBounds(SAMPLE)
  assert.equal(bounds.x, 100)
  assert.equal(bounds.y, 20)
  assert.ok(bounds.w >= 300)
  const empty = emptyDoc()
  assert.equal(empty.nodes.length, 0)
  assert.ok(exportSvg(empty).includes('</svg>'))
})