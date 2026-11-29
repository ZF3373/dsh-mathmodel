/**
 * 流程图数据模型：读写标准 drawio XML（mxfile / mxGraphModel / mxCell），
 * 与桌面版 draw.io 互通——面板里画的图可以用 draw.io 打开继续编辑，反之亦然。
 *
 * 纯字符串实现，不依赖 DOMParser：宿主侧测试（Node）与面板（浏览器）共用同一份。
 * 解析只认 drawio 的机器生成子集（mxCell + mxGeometry + Array points），
 * 手绘扩展样式按最近似形状归类，不丢节点与连线。
 */

export type FlowNodeStyle = 'rect' | 'rounded' | 'diamond' | 'stadium' | 'ellipse' | 'parallelogram'

export type FlowNode = {
  id: string
  value: string
  x: number
  y: number
  w: number
  h: number
  style: FlowNodeStyle
}

export type FlowEdge = {
  id: string
  value: string
  source: string
  target: string
  dashed: boolean
  points: { x: number; y: number }[]
}

export type FlowDoc = { nodes: FlowNode[]; edges: FlowEdge[] }

export function emptyDoc(): FlowDoc {
  return { nodes: [], edges: [] }
}

// ── 实体与文本 ──────────────────────────────────────────────────────────────

function decodeEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

function encodeEntities(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/**
 * value 在 drawio 里是 HTML：字面尖括号要先按 HTML 转义一层，再按 XML 属性转义一层。
 * 只转一层的话，重新解析时 plainValue 会把字面 `<…>` 当 HTML 标签剥掉（roundtrip 丢字）。
 */
function encodeValue(text: string): string {
  return encodeEntities(encodeEntities(text))
}

/** drawio 的 value 常带 HTML（<br>、<b>）：换行保留，其余标签剥掉。 */
function plainValue(raw: string): string {
  return decodeEntities(raw.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')).trim()
}

function attrsOf(tag: string): Record<string, string> {
  const out: Record<string, string> = {}
  const pattern = /([A-Za-z_][\w:-]*)\s*=\s*"([^"]*)"/g
  for (const match of tag.matchAll(pattern)) {
    out[match[1] as string] = decodeEntities(match[2] as string)
  }
  return out
}

function num(value: string | undefined, fallback: number): number {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : fallback
}

// ── 形状 ↔ drawio style ─────────────────────────────────────────────────────

export function styleOfShape(shape: FlowNodeStyle): string {
  switch (shape) {
    case 'rounded':
      return 'rounded=1;arcSize=12;whiteSpace=wrap;html=1;'
    case 'diamond':
      return 'rhombus;whiteSpace=wrap;html=1;'
    case 'stadium':
      return 'rounded=1;arcSize=50;whiteSpace=wrap;html=1;'
    case 'ellipse':
      return 'ellipse;whiteSpace=wrap;html=1;'
    case 'parallelogram':
      return 'shape=parallelogram;whiteSpace=wrap;html=1;'
    default:
      return 'rounded=0;whiteSpace=wrap;html=1;'
  }
}

export function shapeOfStyle(style: string): FlowNodeStyle {
  if (/rhombus/.test(style)) return 'diamond'
  if (/shape=parallelogram/.test(style)) return 'parallelogram'
  if (/ellipse/.test(style)) return 'ellipse'
  if (/shape=stadium/.test(style)) return 'stadium'
  if (/rounded=1/.test(style)) return /arcSize=50/.test(style) ? 'stadium' : 'rounded'
  return 'rect'
}

// ── 解析 ────────────────────────────────────────────────────────────────────

export function parseDrawio(xml: string): FlowDoc {
  const doc = emptyDoc()
  const cellPattern = /<mxCell\b([^>]*?)(?:\/>|>([\s\S]*?)<\/mxCell>)/g
  for (const match of xml.matchAll(cellPattern)) {
    const attrs = attrsOf(match[1] as string)
    const body = (match[2] as string | undefined) ?? ''
    const id = attrs.id ?? ''
    if (id === '' || id === '0' || id === '1') continue

    if (attrs.vertex === '1') {
      const geom = /<mxGeometry\b([^>]*?)(?:\/>|>)/.exec(body)
      const ga = geom === null ? {} : attrsOf(geom[1] as string)
      doc.nodes.push({
        id,
        value: plainValue(attrs.value ?? ''),
        x: num(ga.x, 0),
        y: num(ga.y, 0),
        w: num(ga.width, 140),
        h: num(ga.height, 50),
        style: shapeOfStyle(attrs.style ?? ''),
      })
    } else if (attrs.edge === '1') {
      const source = attrs.source ?? ''
      const target = attrs.target ?? ''
      if (source === '' || target === '') continue
      const points: FlowEdge['points'] = []
      const array = /<Array\b[^>]*as="points"[^>]*>([\s\S]*?)<\/Array>/.exec(body)
      if (array !== null) {
        for (const point of (array[1] as string).matchAll(/<mxPoint\b([^>]*?)\/>/g)) {
          const pa = attrsOf(point[1] as string)
          points.push({ x: num(pa.x, 0), y: num(pa.y, 0) })
        }
      }
      doc.edges.push({
        id,
        value: plainValue(attrs.value ?? ''),
        source,
        target,
        dashed: /dashed=1/.test(attrs.style ?? ''),
        points,
      })
    }
  }
  return doc
}

// ── 序列化 ──────────────────────────────────────────────────────────────────

export function serializeDrawio(doc: FlowDoc, name: string): string {
  const cells: string[] = ['        <mxCell id="0" />', '        <mxCell id="1" parent="0" />']
  for (const node of doc.nodes) {
    cells.push(
      `        <mxCell id="${encodeEntities(node.id)}" value="${encodeValue(node.value)}" style="${styleOfShape(node.style)}" vertex="1" parent="1">`,
      `          <mxGeometry x="${node.x}" y="${node.y}" width="${node.w}" height="${node.h}" as="geometry" />`,
      '        </mxCell>',
    )
  }
  for (const edge of doc.edges) {
    const style = `edgeStyle=orthogonalEdgeStyle;rounded=0;html=1;${edge.dashed ? 'dashed=1;' : ''}`
    const points =
      edge.points.length === 0
        ? ''
        : `\n            <Array as="points">\n${edge.points.map((point) => `              <mxPoint x="${point.x}" y="${point.y}" />`).join('\n')}\n            </Array>\n          `
    cells.push(
      `        <mxCell id="${encodeEntities(edge.id)}" value="${encodeValue(edge.value)}" style="${style}" edge="1" parent="1" source="${encodeEntities(edge.source)}" target="${encodeEntities(edge.target)}">`,
      `          <mxGeometry relative="1" as="geometry">${points}</mxGeometry>`,
      '        </mxCell>',
    )
  }
  return [
    '<mxfile host="dsh-mathmodel" agent="dsh-mathmodel flow editor" version="24.0.0">',
    `  <diagram id="mathmodel-flow" name="${encodeEntities(name)}">`,
    '    <mxGraphModel dx="800" dy="600" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="850" pageHeight="1100" math="0" shadow="0">',
    '      <root>',
    ...cells,
    '      </root>',
    '    </mxGraphModel>',
    '  </diagram>',
    '</mxfile>',
    '',
  ].join('\n')
}

/** 生成不冲突的新 id。 */
export function freshId(doc: FlowDoc, prefix: string): string {
  const taken = new Set([...doc.nodes.map((node) => node.id), ...doc.edges.map((edge) => edge.id)])
  let index = 1
  while (taken.has(`${prefix}${index}`)) index += 1
  return `${prefix}${index}`
}

// ── 连线几何（正交路由）─────────────────────────────────────────────────────

export type EdgeGeometry = { path: string; lx: number; ly: number }

/** 上→下优先的 flowchart 路由：先判断主方向，再走「出边-中段-入边」三段。 */
export function edgeGeometry(source: FlowNode, target: FlowNode, points: FlowEdge['points']): EdgeGeometry {
  const sc = { x: source.x + source.w / 2, y: source.y + source.h / 2 }
  const tc = { x: target.x + target.w / 2, y: target.y + target.h / 2 }
  let start = { x: sc.x, y: sc.y }
  let end = { x: tc.x, y: tc.y }
  let path: string

  if (points.length > 0) {
    // 用户显式折点：从源中心经折点到目标中心，端点裁到节点边界。
    start = boundaryPoint(source, points[0] as { x: number; y: number })
    end = boundaryPoint(target, points[points.length - 1] as { x: number; y: number })
    path = `M ${start.x} ${start.y} ` + points.map((point) => `L ${point.x} ${point.y}`).join(' ') + ` L ${end.x} ${end.y}`
    const mid = points[Math.floor(points.length / 2)] as { x: number; y: number }
    return { path, lx: mid.x, ly: mid.y }
  }

  const below = target.y >= source.y + source.h - 4
  const above = source.y >= target.y + target.h - 4
  const right = target.x >= source.x + source.w - 4
  const left = source.x >= target.x + target.w - 4

  if (below) {
    start = { x: sc.x, y: source.y + source.h }
    end = { x: tc.x, y: target.y }
    if (Math.abs(start.x - end.x) < 4) {
      path = `M ${start.x} ${start.y} L ${end.x} ${end.y}`
    } else {
      const midY = (start.y + end.y) / 2
      path = `M ${start.x} ${start.y} L ${start.x} ${midY} L ${end.x} ${midY} L ${end.x} ${end.y}`
    }
  } else if (above) {
    start = { x: sc.x, y: source.y }
    end = { x: tc.x, y: target.y + target.h }
    if (Math.abs(start.x - end.x) < 4) {
      path = `M ${start.x} ${start.y} L ${end.x} ${end.y}`
    } else {
      const midY = (start.y + end.y) / 2
      path = `M ${start.x} ${start.y} L ${start.x} ${midY} L ${end.x} ${midY} L ${end.x} ${end.y}`
    }
  } else if (right) {
    start = { x: source.x + source.w, y: sc.y }
    end = { x: target.x, y: tc.y }
    if (Math.abs(start.y - end.y) < 4) {
      path = `M ${start.x} ${start.y} L ${end.x} ${end.y}`
    } else {
      const midX = (start.x + end.x) / 2
      path = `M ${start.x} ${start.y} L ${midX} ${start.y} L ${midX} ${end.y} L ${end.x} ${end.y}`
    }
  } else if (left) {
    start = { x: source.x, y: sc.y }
    end = { x: target.x + target.w, y: tc.y }
    if (Math.abs(start.y - end.y) < 4) {
      path = `M ${start.x} ${start.y} L ${end.x} ${end.y}`
    } else {
      const midX = (start.x + end.x) / 2
      path = `M ${start.x} ${start.y} L ${midX} ${start.y} L ${midX} ${end.y} L ${end.x} ${end.y}`
    }
  } else {
    start = boundaryPoint(source, tc)
    end = boundaryPoint(target, sc)
    path = `M ${start.x} ${start.y} L ${end.x} ${end.y}`
  }
  return { path, lx: (start.x + end.x) / 2, ly: (start.y + end.y) / 2 }
}

/** 从节点中心朝 toward 方向射线与节点边界的交点（矩形近似，菱形用内接矩形）。 */
export function boundaryPoint(node: FlowNode, toward: { x: number; y: number }): { x: number; y: number } {
  const cx = node.x + node.w / 2
  const cy = node.y + node.h / 2
  const dx = toward.x - cx
  const dy = toward.y - cy
  if (dx === 0 && dy === 0) return { x: cx, y: cy }
  const hw = node.w / 2
  const hh = node.h / 2
  const scale = Math.min(hw / Math.max(Math.abs(dx), 1e-6), hh / Math.max(Math.abs(dy), 1e-6))
  return { x: cx + dx * scale, y: cy + dy * scale }
}

// ── SVG 导出（论文引用产物）─────────────────────────────────────────────────

function escapeXml(text: string): string {
  return encodeEntities(text)
}

function shapeSvg(node: FlowNode, fill: string, stroke: string): string {
  const { x, y, w, h } = node
  switch (node.style) {
    case 'diamond':
      return `<polygon points="${x + w / 2},${y} ${x + w},${y + h / 2} ${x + w / 2},${y + h} ${x},${y + h / 2}" fill="${fill}" stroke="${stroke}" stroke-width="1.4" />`
    case 'ellipse':
      return `<ellipse cx="${x + w / 2}" cy="${y + h / 2}" rx="${w / 2}" ry="${h / 2}" fill="${fill}" stroke="${stroke}" stroke-width="1.4" />`
    case 'parallelogram': {
      const skew = Math.min(20, w * 0.15)
      return `<polygon points="${x + skew},${y} ${x + w},${y} ${x + w - skew},${y + h} ${x},${y + h}" fill="${fill}" stroke="${stroke}" stroke-width="1.4" />`
    }
    case 'stadium':
      return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${h / 2}" fill="${fill}" stroke="${stroke}" stroke-width="1.4" />`
    case 'rounded':
      return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="8" fill="${fill}" stroke="${stroke}" stroke-width="1.4" />`
    default:
      return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}" stroke="${stroke}" stroke-width="1.4" />`
  }
}

function textSvg(value: string, cx: number, cy: number, size: number, fill: string): string {
  const lines = value.split('\n')
  const lineHeight = size * 1.25
  const top = cy - ((lines.length - 1) * lineHeight) / 2
  const spans = lines
    .map((line, index) => `<tspan x="${cx}" y="${top + index * lineHeight}">${escapeXml(line)}</tspan>`)
    .join('')
  return `<text font-family="sans-serif" font-size="${size}" fill="${fill}" text-anchor="middle" dominant-baseline="middle">${spans}</text>`
}

export function docBounds(doc: FlowDoc): { x: number; y: number; w: number; h: number } {
  if (doc.nodes.length === 0) return { x: 0, y: 0, w: 400, h: 300 }
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const node of doc.nodes) {
    minX = Math.min(minX, node.x)
    minY = Math.min(minY, node.y)
    maxX = Math.max(maxX, node.x + node.w)
    maxY = Math.max(maxY, node.y + node.h)
  }
  for (const edge of doc.edges) {
    for (const point of edge.points) {
      minX = Math.min(minX, point.x)
      minY = Math.min(minY, point.y)
      maxX = Math.max(maxX, point.x)
      maxY = Math.max(maxY, point.y)
    }
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY }
}

/** 导出白底 SVG：论文里 #figure(image(...)) / \includegraphics 直接引用。 */
export function exportSvg(doc: FlowDoc): string {
  const bounds = docBounds(doc)
  const pad = 24
  const width = Math.ceil(bounds.w + pad * 2)
  const height = Math.ceil(bounds.h + pad * 2)
  const ox = pad - bounds.x
  const oy = pad - bounds.y
  const byId = new Map(doc.nodes.map((node) => [node.id, node]))
  const parts: string[] = []
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    '<defs><marker id="arrow" markerWidth="9" markerHeight="9" refX="7.5" refY="4.5" orient="auto"><path d="M 0 0 L 9 4.5 L 0 9 z" fill="#4a5568" /></marker></defs>',
    `<rect width="${width}" height="${height}" fill="#ffffff" />`,
    `<g transform="translate(${ox},${oy})">`,
  )
  for (const edge of doc.edges) {
    const source = byId.get(edge.source)
    const target = byId.get(edge.target)
    if (source === undefined || target === undefined) continue
    const geom = edgeGeometry(source, target, edge.points)
    parts.push(
      `<path d="${geom.path}" fill="none" stroke="#4a5568" stroke-width="1.4"${edge.dashed ? ' stroke-dasharray="5 4"' : ''} marker-end="url(#arrow)" />`,
    )
    if (edge.value.length > 0) {
      parts.push(
        `<text x="${geom.lx}" y="${geom.ly - 5}" font-family="sans-serif" font-size="11" fill="#4a5568" text-anchor="middle" stroke="#ffffff" stroke-width="3" paint-order="stroke">${escapeXml(edge.value)}</text>`,
      )
    }
  }
  for (const node of doc.nodes) {
    parts.push(shapeSvg(node, '#ffffff', '#4a5568'))
    parts.push(textSvg(node.value, node.x + node.w / 2, node.y + node.h / 2, 12, '#1f2328'))
  }
  parts.push('</g>', '</svg>', '')
  return parts.join('\n')
}

// ── 模板库（对标 ModexAgent 的流程图模板，先给四套最常用的）─────────────────

export type FlowTemplate = { id: string; title: string; doc: FlowDoc }

function node(id: string, value: string, x: number, y: number, style: FlowNodeStyle = 'rect', w = 150, h = 50): FlowNode {
  return { id, value, x, y, w, h, style }
}

function edge(id: string, source: string, target: string, value = '', dashed = false): FlowEdge {
  return { id, value, source, target, dashed, points: [] }
}

export const FLOW_TEMPLATES: FlowTemplate[] = [
  {
    id: 'roadmap',
    title: '全文技术路线',
    doc: {
      nodes: [
        node('a', '赛题与附件数据', 260, 20, 'stadium'),
        node('b', '数据清洗与探索性分析', 260, 110),
        node('c', '问题类型判定', 270, 200, 'diamond', 130, 70),
        node('d', '模型一：预测', 60, 320),
        node('e', '模型二：优化', 260, 320),
        node('f', '模型三：评价', 460, 320),
        node('g', '求解与参数标定', 260, 420),
        node('h', '灵敏度分析与模型检验', 260, 510, 'diamond', 150, 70),
        node('i', '修正假设与参数', 500, 520),
        node('j', '结论与政策建议', 260, 630, 'stadium'),
      ],
      edges: [
        edge('e1', 'a', 'b'),
        edge('e2', 'b', 'c'),
        edge('e3', 'c', 'd', '预测'),
        edge('e4', 'c', 'e', '优化'),
        edge('e5', 'c', 'f', '评价'),
        edge('e6', 'd', 'g'),
        edge('e7', 'e', 'g'),
        edge('e8', 'f', 'g'),
        edge('e9', 'g', 'h'),
        edge('e10', 'h', 'i', '不通过', true),
        edge('e11', 'i', 'g'),
        edge('e12', 'h', 'j', '通过'),
      ],
    },
  },
  {
    id: 'framework',
    title: '模型框架',
    doc: {
      nodes: [
        node('x1', '附件一', 40, 40, 'parallelogram', 120, 44),
        node('x2', '附件二', 40, 120, 'parallelogram', 120, 44),
        node('x3', '外部数据', 40, 200, 'parallelogram', 120, 44),
        node('m1', '特征工程', 260, 40),
        node('m2', '核心模型', 260, 130),
        node('m3', '误差修正项', 260, 220),
        node('o1', '问题一结果', 500, 40, 'rounded'),
        node('o2', '问题二结果', 500, 130, 'rounded'),
        node('o3', '灵敏度报告', 500, 220, 'rounded'),
      ],
      edges: [
        edge('e1', 'x1', 'm1'),
        edge('e2', 'x2', 'm1'),
        edge('e3', 'x3', 'm1'),
        edge('e4', 'm1', 'm2'),
        edge('e5', 'm2', 'm3'),
        edge('e6', 'm2', 'o1'),
        edge('e7', 'm2', 'o2'),
        edge('e8', 'm3', 'o3'),
      ],
    },
  },
  {
    id: 'algo',
    title: '算法流程',
    doc: {
      nodes: [
        node('s', '开始：初始化参数与种群', 240, 20, 'stadium', 180, 50),
        node('t', '编码与适应度计算', 250, 120),
        node('u', '满足终止条件?', 260, 210, 'diamond', 130, 70),
        node('v', '选择 / 交叉 / 变异', 60, 230),
        node('w', '精英保留与局部搜索', 60, 330),
        node('r', '输出最优解与收敛曲线', 250, 340),
        node('e', '结束', 280, 440, 'stadium', 90, 44),
      ],
      edges: [
        edge('e1', 's', 't'),
        edge('e2', 't', 'u'),
        edge('e3', 'u', 'v', '否'),
        edge('e4', 'v', 'w'),
        edge('e5', 'w', 't'),
        edge('e6', 'u', 'r', '是'),
        edge('e7', 'r', 'e'),
      ],
    },
  },
  {
    id: 'system',
    title: '系统结构',
    doc: {
      nodes: [
        node('clean', '数据清洗', 60, 40),
        node('store', '特征库', 60, 140),
        node('train', '模型训练', 300, 40),
        node('eval', '模型检验', 300, 140),
        node('fig', '图表产出', 540, 40, 'rounded'),
        node('paper', '论文撰写', 540, 140, 'rounded'),
      ],
      edges: [
        edge('e1', 'clean', 'store'),
        edge('e2', 'store', 'train'),
        edge('e3', 'train', 'eval'),
        edge('e4', 'eval', 'fig'),
        edge('e5', 'eval', 'paper'),
        edge('e6', 'eval', 'train', '不通过回修', true),
      ],
    },
  },
]