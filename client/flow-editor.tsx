import * as React from 'react'
import type { ExplorerApi } from './panel.js'

/** 只取用得上的字段：面板的 ProjectConfig 是配置对象（dirs 可选），按结构兼容收。 */
type FlowProject = { dirs?: Record<string, string> }
import {
  FLOW_TEMPLATES,
  boundaryPoint,
  docBounds,
  edgeGeometry,
  emptyDoc,
  exportSvg,
  freshId,
  parseDrawio,
  serializeDrawio,
  type FlowDoc,
  type FlowNode,
  type FlowNodeStyle,
} from './flow-model.js'

/**
 * 内置 draw.io 流程图编辑器（0.24.0，对标 ModexAgent 的流程图模块）。
 *
 * 读写标准 drawio XML：面板里画的图桌面版 draw.io 能打开，反之亦然。
 * 保存时同步导出同名 SVG 到 figures/，论文直接引用产物。
 * 交互：拖拽移动（10px 吸附）、双击改文字、选中节点拉手柄连线、
 * Shift 多选、对齐、撤销/重做、Ctrl+滚轮缩放、Delete 删除、Ctrl+S 保存。
 */

type FlowFile = { path: string; name: string }

function baseName(path: string): string {
  const index = path.lastIndexOf('/')
  return index === -1 ? path : path.slice(index + 1)
}

function Btn({ label, onClick, primary, disabled, title }: { label: string; onClick: () => void; primary?: boolean; disabled?: boolean; title?: string }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      title={title}
      style={{
        border: '1px solid rgba(127,127,127,0.4)',
        borderRadius: 6,
        padding: '2px 8px',
        fontSize: 11,
        background: primary ? '#3b82f6' : 'transparent',
        color: primary ? '#fff' : 'inherit',
        cursor: disabled ? 'default' : 'pointer',
        opacity: disabled ? 0.4 : 1,
        whiteSpace: 'nowrap',
      }}
    >
      {label}
    </button>
  )
}

const muted: React.CSSProperties = { opacity: 0.65, fontSize: 12 }

// ── 列表页 ──────────────────────────────────────────────────────────────────

export function FlowPanel({ explorer, project, notify }: { explorer: ExplorerApi; project: FlowProject | null; notify: (text: string) => void }) {
  const [files, setFiles] = React.useState<FlowFile[] | null>(null)
  const [opened, setOpened] = React.useState<{ path: string; doc: FlowDoc } | null>(null)
  const [tick, setTick] = React.useState(0)
  const figuresDir = project?.dirs?.figures ?? 'figures'

  React.useEffect(() => {
    let alive = true
    const gateway = explorer.gateway
    const sessionId = explorer.session()
    if (gateway === undefined || sessionId === null) {
      setFiles([])
      return undefined
    }
    gateway
      .list(sessionId, figuresDir)
      .then((listing) => {
        if (!alive) return
        const items: FlowFile[] = []
        for (const entry of listing?.entries ?? []) {
          const name = typeof entry?.name === 'string' ? entry.name : ''
          if (entry?.type !== 'directory' && /\.drawio$/i.test(name)) {
            items.push({ path: `${figuresDir}/${name}`, name })
          }
        }
        items.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
        setFiles(items)
      })
      .catch(() => alive && setFiles([]))
    return () => {
      alive = false
    }
  }, [explorer, figuresDir, tick])

  const open = (path: string): void => {
    explorer
      .readWholeText(path)
      .then((text) => {
        if (text === null) {
          explorer.report(new Error(`读不到 ${path}`))
          return
        }
        setOpened({ path, doc: parseDrawio(text) })
      })
      .catch((error: unknown) => explorer.report(error))
  }

  const create = (initialName: string, doc: FlowDoc): void => {
    void (async () => {
      try {
        const values = await explorer.ask(
          '新建流程图',
          [{ name: 'name', label: '文件名', initial: initialName, required: true, hint: `落在 ${figuresDir}/，不含扩展名；已存在则直接打开` }],
          '创建并打开',
        )
        if (values === null) return
        const clean = (values.name ?? '').trim().replace(/[\\/:*?"<>|]/g, '_').replace(/\.drawio$/i, '')
        if (clean.length === 0) return
        const path = `${figuresDir}/${clean}.drawio`
        if (!files?.some((file) => file.path === path)) {
          await explorer.createFile(path, serializeDrawio(doc, clean))
        }
        open(path)
      } catch (error) {
        explorer.report(error)
      }
    })()
  }

  if (opened !== null) {
    return (
      <FlowEditor
        path={opened.path}
        initial={opened.doc}
        explorer={explorer}
        notify={notify}
        onBack={() => {
          setOpened(null)
          setTick((value) => value + 1)
        }}
      />
    )
  }

  return (
    <div style={{ flex: 1, overflowY: 'auto', padding: '12px 16px' }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, marginBottom: 12 }}>
        <span style={{ fontSize: 14, fontWeight: 600 }}>流程图</span>
        <span style={muted}>{files === null ? '读取中…' : `${files.length} 个 .drawio`}</span>
        <span style={{ flex: 1 }} />
        <span onClick={() => setTick((value) => value + 1)} style={{ ...muted, cursor: 'pointer' }}>刷新</span>
      </div>
      {project === null ? (
        <p style={muted}>先初始化项目：流程图与它的 SVG 产物落在项目的 {figuresDir}/ 里。</p>
      ) : (
        <>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
            <Btn label="新建空白" primary onClick={() => create('flow_new', emptyDoc())} />
            {FLOW_TEMPLATES.map((template) => (
              <Btn key={template.id} label={`模板：${template.title}`} onClick={() => create(`flow_${template.id}`, template.doc)} />
            ))}
          </div>
          <p style={{ ...muted, marginTop: 0 }}>
            标准 drawio 格式：这里的图可以用桌面版 draw.io 打开继续编辑；保存时自动导出同名 SVG，论文里直接引用。
          </p>
          {files !== null && files.length === 0 && <p style={muted}>{figuresDir}/ 下还没有 .drawio 文件。从模板新建一张开始。</p>}
          {files?.map((file) => (
            <div key={file.path} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 0', borderTop: '1px solid rgba(127,127,127,0.15)', fontSize: 12 }}>
              <span style={{ flex: 1, fontFamily: 'monospace', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{file.path}</span>
              <Btn label="打开编辑" primary onClick={() => open(file.path)} />
              <Btn label="让 AI 改图" onClick={() => explorer.askAi(file.path)} />
            </div>
          ))}
        </>
      )}
    </div>
  )
}

// ── 编辑器 ──────────────────────────────────────────────────────────────────

type DragState =
  | { kind: 'move'; start: { x: number; y: number }; orig: Map<string, { x: number; y: number }>; before: FlowDoc; moved: boolean }
  | { kind: 'pan'; startClient: { x: number; y: number }; origPan: { x: number; y: number }; moved: boolean }
  | { kind: 'connect'; from: string }

const snap = (value: number): number => Math.round(value / 10) * 10
const clampZoom = (value: number): number => Math.min(4, Math.max(0.25, value))

function FlowEditor({ path, initial, explorer, notify, onBack }: { path: string; initial: FlowDoc; explorer: ExplorerApi; notify: (text: string) => void; onBack: () => void }) {
  const [doc, setDoc] = React.useState<FlowDoc>(initial)
  const [sel, setSel] = React.useState<string[]>([])
  const [zoom, setZoom] = React.useState(1)
  const [pan, setPan] = React.useState({ x: 40, y: 30 })
  const [dirty, setDirty] = React.useState(false)
  const [editing, setEditing] = React.useState<{ id: string; value: string } | null>(null)
  const [undoStack, setUndoStack] = React.useState<FlowDoc[]>([])
  const [redoStack, setRedoStack] = React.useState<FlowDoc[]>([])
  const [tempEdge, setTempEdge] = React.useState<{ from: string; x: number; y: number } | null>(null)
  const svgRef = React.useRef<SVGSVGElement | null>(null)
  const wrapRef = React.useRef<HTMLDivElement | null>(null)
  const dragRef = React.useRef<DragState | null>(null)
  const cancelEditRef = React.useRef(false)
  const docRef = React.useRef(doc)
  docRef.current = doc
  const selRef = React.useRef(sel)
  selRef.current = sel
  const panZoomRef = React.useRef({ pan, zoom })
  panZoomRef.current = { pan, zoom }

  const toWorld = (clientX: number, clientY: number): { x: number; y: number } => {
    const rect = svgRef.current?.getBoundingClientRect()
    const { pan: p, zoom: z } = panZoomRef.current
    if (rect === undefined) return { x: 0, y: 0 }
    return { x: (clientX - rect.left - p.x) / z, y: (clientY - rect.top - p.y) / z }
  }

  /** 一次性修改：进撤销栈、清重做栈、标脏。 */
  const commit = (next: FlowDoc): void => {
    setUndoStack((stack) => [...stack.slice(-49), docRef.current])
    setRedoStack([])
    setDoc(next)
    setDirty(true)
  }

  const undo = (): void => {
    setUndoStack((stack) => {
      if (stack.length === 0) return stack
      const prev = stack[stack.length - 1] as FlowDoc
      setRedoStack((redo) => [...redo, docRef.current])
      setDoc(prev)
      setDirty(true)
      setSel([])
      return stack.slice(0, -1)
    })
  }

  const redo = (): void => {
    setRedoStack((stack) => {
      if (stack.length === 0) return stack
      const next = stack[stack.length - 1] as FlowDoc
      setUndoStack((undoPrev) => [...undoPrev, docRef.current])
      setDoc(next)
      setDirty(true)
      setSel([])
      return stack.slice(0, -1)
    })
  }

  const save = async (): Promise<void> => {
    try {
      const name = baseName(path).replace(/\.drawio$/i, '')
      const svgPath = path.replace(/\.drawio$/i, '.svg')
      await explorer.writeText(path, serializeDrawio(docRef.current, name))
      await explorer.writeText(svgPath, exportSvg(docRef.current))
      setDirty(false)
      notify(`已保存 ${path} 并导出 ${svgPath}，论文可直接引用`)
    } catch (error) {
      explorer.report(error)
    }
  }

  const fit = (): void => {
    const rect = wrapRef.current?.getBoundingClientRect()
    if (rect === undefined) return
    const bounds = docBounds(docRef.current)
    const next = clampZoom(Math.min((rect.width - 60) / Math.max(bounds.w, 1), (rect.height - 60) / Math.max(bounds.h, 1), 2))
    setZoom(next)
    setPan({ x: (rect.width - bounds.w * next) / 2 - bounds.x * next, y: (rect.height - bounds.h * next) / 2 - bounds.y * next })
  }

  const zoomBy = (factor: number): void => {
    const rect = wrapRef.current?.getBoundingClientRect()
    const { pan: p, zoom: z } = panZoomRef.current
    const next = clampZoom(z * factor)
    if (rect === undefined) {
      setZoom(next)
      return
    }
    const cx = rect.width / 2
    const cy = rect.height / 2
    setPan({ x: cx - ((cx - p.x) / z) * next, y: cy - ((cy - p.y) / z) * next })
    setZoom(next)
  }

  const addNode = (style: FlowNodeStyle): void => {
    const rect = wrapRef.current?.getBoundingClientRect()
    const { pan: p, zoom: z } = panZoomRef.current
    const cx = rect === undefined ? 300 : (rect.width / 2 - p.x) / z
    const cy = rect === undefined ? 200 : (rect.height / 2 - p.y) / z
    const w = style === 'diamond' ? 130 : 150
    const h = style === 'diamond' ? 70 : 50
    const id = freshId(docRef.current, 'n')
    const value = style === 'diamond' ? '判定?' : style === 'stadium' ? '开始 / 结束' : '新节点'
    const node: FlowNode = { id, value, x: snap(cx - w / 2), y: snap(cy - h / 2), w, h, style }
    commit({ ...docRef.current, nodes: [...docRef.current.nodes, node] })
    setSel([id])
    setEditing({ id, value })
  }

  const removeSelected = (): void => {
    const ids = new Set(selRef.current)
    if (ids.size === 0) return
    const current = docRef.current
    commit({
      nodes: current.nodes.filter((node) => !ids.has(node.id)),
      edges: current.edges.filter((edge) => !ids.has(edge.id) && !ids.has(edge.source) && !ids.has(edge.target)),
    })
    setSel([])
  }

  const align = (kind: 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom'): void => {
    const ids = new Set(selRef.current)
    const chosen = docRef.current.nodes.filter((node) => ids.has(node.id))
    if (chosen.length < 2) return
    const minX = Math.min(...chosen.map((node) => node.x))
    const maxX = Math.max(...chosen.map((node) => node.x + node.w))
    const minY = Math.min(...chosen.map((node) => node.y))
    const maxY = Math.max(...chosen.map((node) => node.y + node.h))
    commit({
      ...docRef.current,
      nodes: docRef.current.nodes.map((node) => {
        if (!ids.has(node.id)) return node
        switch (kind) {
          case 'left':
            return { ...node, x: minX }
          case 'hcenter':
            return { ...node, x: (minX + maxX) / 2 - node.w / 2 }
          case 'right':
            return { ...node, x: maxX - node.w }
          case 'top':
            return { ...node, y: minY }
          case 'vcenter':
            return { ...node, y: (minY + maxY) / 2 - node.h / 2 }
          case 'bottom':
            return { ...node, y: maxY - node.h }
        }
      }),
    })
  }

  // Ctrl+滚轮缩放（React 的 onWheel 是 passive，preventDefault 无效，走原生监听）。
  React.useEffect(() => {
    const wrap = wrapRef.current
    if (wrap === null) return undefined
    const onWheel = (event: WheelEvent): void => {
      if (!event.ctrlKey) return
      event.preventDefault()
      const rect = svgRef.current?.getBoundingClientRect()
      const { pan: p, zoom: z } = panZoomRef.current
      const next = clampZoom(z * (event.deltaY < 0 ? 1.15 : 1 / 1.15))
      if (rect === undefined) {
        setZoom(next)
        return
      }
      const cx = event.clientX - rect.left
      const cy = event.clientY - rect.top
      setPan({ x: cx - ((cx - p.x) / z) * next, y: cy - ((cy - p.y) / z) * next })
      setZoom(next)
    }
    wrap.addEventListener('wheel', onWheel, { passive: false })
    return () => wrap.removeEventListener('wheel', onWheel)
  }, [])

  const onNodeDown = (event: React.PointerEvent, node: FlowNode): void => {
    event.stopPropagation()
    const additive = event.shiftKey
    const nextSel = additive
      ? selRef.current.includes(node.id)
        ? selRef.current.filter((id) => id !== node.id)
        : [...selRef.current, node.id]
      : selRef.current.includes(node.id)
        ? selRef.current
        : [node.id]
    setSel(nextSel)
    const orig = new Map<string, { x: number; y: number }>()
    for (const item of docRef.current.nodes) {
      if (nextSel.includes(item.id)) orig.set(item.id, { x: item.x, y: item.y })
    }
    dragRef.current = { kind: 'move', start: toWorld(event.clientX, event.clientY), orig, before: docRef.current, moved: false }
    svgRef.current?.setPointerCapture(event.pointerId)
  }

  const onHandleDown = (event: React.PointerEvent, node: FlowNode): void => {
    event.stopPropagation()
    const world = toWorld(event.clientX, event.clientY)
    dragRef.current = { kind: 'connect', from: node.id }
    setTempEdge({ from: node.id, x: world.x, y: world.y })
    svgRef.current?.setPointerCapture(event.pointerId)
  }

  const onBackgroundDown = (event: React.PointerEvent): void => {
    dragRef.current = { kind: 'pan', startClient: { x: event.clientX, y: event.clientY }, origPan: panZoomRef.current.pan, moved: false }
    svgRef.current?.setPointerCapture(event.pointerId)
  }

  const onMove = (event: React.PointerEvent): void => {
    const drag = dragRef.current
    if (drag === null) return
    if (drag.kind === 'move') {
      const world = toWorld(event.clientX, event.clientY)
      const dx = world.x - drag.start.x
      const dy = world.y - drag.start.y
      if (Math.abs(dx) + Math.abs(dy) > 2) drag.moved = true
      if (!drag.moved) return
      setDoc({
        ...docRef.current,
        nodes: docRef.current.nodes.map((node) => {
          const orig = drag.orig.get(node.id)
          return orig === undefined ? node : { ...node, x: snap(orig.x + dx), y: snap(orig.y + dy) }
        }),
      })
    } else if (drag.kind === 'pan') {
      const dx = event.clientX - drag.startClient.x
      const dy = event.clientY - drag.startClient.y
      if (Math.abs(dx) + Math.abs(dy) > 2) drag.moved = true
      setPan({ x: drag.origPan.x + dx, y: drag.origPan.y + dy })
    } else {
      const world = toWorld(event.clientX, event.clientY)
      setTempEdge({ from: drag.from, x: world.x, y: world.y })
    }
  }

  const onUp = (event: React.PointerEvent): void => {
    const drag = dragRef.current
    dragRef.current = null
    if (drag === null) return
    if (drag.kind === 'move') {
      if (drag.moved) {
        setUndoStack((stack) => [...stack.slice(-49), drag.before])
        setRedoStack([])
        setDirty(true)
      }
    } else if (drag.kind === 'pan') {
      if (!drag.moved) setSel([])
    } else {
      const world = toWorld(event.clientX, event.clientY)
      const hit = [...docRef.current.nodes].reverse().find((node) => world.x >= node.x && world.x <= node.x + node.w && world.y >= node.y && world.y <= node.y + node.h)
      if (hit !== undefined && hit.id !== drag.from) {
        const current = docRef.current
        const exists = current.edges.some((edge) => edge.source === drag.from && edge.target === hit.id)
        if (!exists) {
          commit({ ...current, edges: [...current.edges, { id: freshId(current, 'e'), value: '', source: drag.from, target: hit.id, dashed: false, points: [] }] })
        }
      }
      setTempEdge(null)
    }
  }

  const commitEdit = (): void => {
    const edit = editing
    setEditing(null)
    if (edit === null || cancelEditRef.current) {
      cancelEditRef.current = false
      return
    }
    const current = docRef.current
    const node = current.nodes.find((item) => item.id === edit.id)
    if (node !== undefined) {
      if (node.value !== edit.value) commit({ ...current, nodes: current.nodes.map((item) => (item.id === edit.id ? { ...item, value: edit.value } : item)) })
      return
    }
    const edge = current.edges.find((item) => item.id === edit.id)
    if (edge !== undefined && edge.value !== edit.value) {
      commit({ ...current, edges: current.edges.map((item) => (item.id === edit.id ? { ...item, value: edit.value } : item)) })
    }
  }

  const onKeyDown = (event: React.KeyboardEvent): void => {
    if (editing !== null) return
    const mod = event.ctrlKey || event.metaKey
    if (mod && event.key.toLowerCase() === 'z') {
      event.preventDefault()
      if (event.shiftKey) redo()
      else undo()
    } else if (mod && event.key.toLowerCase() === 'y') {
      event.preventDefault()
      redo()
    } else if (mod && event.key.toLowerCase() === 's') {
      event.preventDefault()
      void save()
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault()
      removeSelected()
    } else if (event.key === 'Escape') {
      setSel([])
    }
  }

  const byId = new Map(doc.nodes.map((node) => [node.id, node]))
  const selSet = new Set(sel)
  const single = sel.length === 1 ? byId.get(sel[0] as string) : undefined

  // 文字编辑浮层的位置（节点或连线标签的屏幕坐标）。
  let editBox: { left: number; top: number; width: number; height: number } | null = null
  if (editing !== null) {
    const node = byId.get(editing.id)
    if (node !== undefined) {
      editBox = { left: node.x * zoom + pan.x, top: node.y * zoom + pan.y, width: node.w * zoom, height: node.h * zoom }
    } else {
      const edge = doc.edges.find((item) => item.id === editing.id)
      const source = edge === undefined ? undefined : byId.get(edge.source)
      const target = edge === undefined ? undefined : byId.get(edge.target)
      if (edge !== undefined && source !== undefined && target !== undefined) {
        const geom = edgeGeometry(source, target, edge.points)
        editBox = { left: geom.lx * zoom + pan.x - 60, top: geom.ly * zoom + pan.y - 16, width: 120, height: 32 }
      }
    }
  }

  const tempSource = tempEdge === null ? undefined : byId.get(tempEdge.from)

  return (
    <div ref={wrapRef} tabIndex={0} onKeyDown={onKeyDown} style={{ flex: 1, display: 'flex', flexDirection: 'column', position: 'relative', outline: 'none', minHeight: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', padding: '8px 12px', borderBottom: '1px solid rgba(127,127,127,0.2)' }}>
        <Btn label="‹ 返回" onClick={onBack} />
        <span style={{ fontSize: 12, fontFamily: 'monospace' }}>{baseName(path)}</span>
        {dirty && <span style={{ color: '#d4a017', fontSize: 11 }}>未保存</span>}
        <span style={{ flex: 1 }} />
        <Btn label="保存并导出 SVG" primary onClick={() => void save()} title="Ctrl+S" />
        <Btn label="让 AI 改图" onClick={() => explorer.askAi(path)} />
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap', padding: '6px 12px', borderBottom: '1px solid rgba(127,127,127,0.2)' }}>
        <Btn label="矩形" onClick={() => addNode('rect')} />
        <Btn label="圆角" onClick={() => addNode('rounded')} />
        <Btn label="判定" onClick={() => addNode('diamond')} />
        <Btn label="起止" onClick={() => addNode('stadium')} />
        <Btn label="平行四边形" onClick={() => addNode('parallelogram')} />
        <span style={{ width: 8 }} />
        <Btn label="删除" onClick={removeSelected} disabled={sel.length === 0} title="Delete" />
        <Btn label="撤销" onClick={undo} disabled={undoStack.length === 0} title="Ctrl+Z" />
        <Btn label="重做" onClick={redo} disabled={redoStack.length === 0} title="Ctrl+Shift+Z" />
        <span style={{ width: 8 }} />
        <Btn label="左对齐" onClick={() => align('left')} disabled={sel.length < 2} />
        <Btn label="水平居中" onClick={() => align('hcenter')} disabled={sel.length < 2} />
        <Btn label="右对齐" onClick={() => align('right')} disabled={sel.length < 2} />
        <Btn label="顶对齐" onClick={() => align('top')} disabled={sel.length < 2} />
        <Btn label="垂直居中" onClick={() => align('vcenter')} disabled={sel.length < 2} />
        <Btn label="底对齐" onClick={() => align('bottom')} disabled={sel.length < 2} />
        <span style={{ flex: 1 }} />
        <Btn label="−" onClick={() => zoomBy(1 / 1.2)} />
        <span style={{ fontSize: 11, minWidth: 38, textAlign: 'center' }}>{Math.round(zoom * 100)}%</span>
        <Btn label="＋" onClick={() => zoomBy(1.2)} />
        <Btn label="适应窗口" onClick={fit} />
      </div>
      <div style={{ flex: 1, minHeight: 0, position: 'relative', background: 'rgba(127,127,127,0.05)' }}>
        <svg
          ref={svgRef}
          width="100%"
          height="100%"
          style={{ display: 'block', touchAction: 'none', cursor: dragRef.current?.kind === 'pan' ? 'grabbing' : 'default' }}
          onPointerDown={onBackgroundDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
        >
          <defs>
            <marker id="flow-arrow" markerWidth="9" markerHeight="9" refX="7.5" refY="4.5" orient="auto">
              <path d="M 0 0 L 9 4.5 L 0 9 z" fill="#4a5568" />
            </marker>
            <pattern id="flow-grid" width={10 * zoom} height={10 * zoom} patternUnits="userSpaceOnUse">
              <circle cx="1" cy="1" r="1" fill="rgba(127,127,127,0.25)" />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#flow-grid)" />
          <g transform={`translate(${pan.x},${pan.y}) scale(${zoom})`}>
            {doc.edges.map((edge) => {
              const source = byId.get(edge.source)
              const target = byId.get(edge.target)
              if (source === undefined || target === undefined) return null
              const geom = edgeGeometry(source, target, edge.points)
              const selected = selSet.has(edge.id)
              return (
                <g key={edge.id}>
                  <path
                    d={geom.path}
                    fill="none"
                    stroke="transparent"
                    strokeWidth={12}
                    onPointerDown={(event) => {
                      event.stopPropagation()
                      setSel(event.shiftKey ? [...selRef.current, edge.id] : [edge.id])
                    }}
                    onDoubleClick={(event) => {
                      event.stopPropagation()
                      setEditing({ id: edge.id, value: edge.value })
                    }}
                  />
                  <path d={geom.path} fill="none" stroke={selected ? '#3b82f6' : '#4a5568'} strokeWidth={selected ? 2.2 : 1.5} strokeDasharray={edge.dashed ? '5 4' : undefined} markerEnd="url(#flow-arrow)" pointerEvents="none" />
                  {edge.value.length > 0 && (
                    <text x={geom.lx} y={geom.ly - 6} fontSize={11} fill={selected ? '#3b82f6' : '#4a5568'} textAnchor="middle" stroke="rgba(255,255,255,0.9)" strokeWidth={3} paintOrder="stroke" pointerEvents="none">
                      {edge.value}
                    </text>
                  )}
                </g>
              )
            })}
            {tempEdge !== null && tempSource !== undefined && (
              <line
                x1={boundaryPoint(tempSource, tempEdge).x}
                y1={boundaryPoint(tempSource, tempEdge).y}
                x2={tempEdge.x}
                y2={tempEdge.y}
                stroke="#3b82f6"
                strokeWidth={1.5}
                strokeDasharray="4 3"
                pointerEvents="none"
              />
            )}
            {doc.nodes.map((node) => {
              const selected = selSet.has(node.id)
              const stroke = selected ? '#3b82f6' : '#4a5568'
              const lines = node.value.split('\n')
              const lineHeight = 15
              const top = node.y + node.h / 2 - ((lines.length - 1) * lineHeight) / 2
              return (
                <g
                  key={node.id}
                  onPointerDown={(event) => onNodeDown(event, node)}
                  onDoubleClick={(event) => {
                    event.stopPropagation()
                    setEditing({ id: node.id, value: node.value })
                  }}
                  style={{ cursor: 'move' }}
                >
                  {node.style === 'diamond' ? (
                    <polygon points={`${node.x + node.w / 2},${node.y} ${node.x + node.w},${node.y + node.h / 2} ${node.x + node.w / 2},${node.y + node.h} ${node.x},${node.y + node.h / 2}`} fill="#fff" stroke={stroke} strokeWidth={selected ? 2.2 : 1.4} />
                  ) : node.style === 'ellipse' ? (
                    <ellipse cx={node.x + node.w / 2} cy={node.y + node.h / 2} rx={node.w / 2} ry={node.h / 2} fill="#fff" stroke={stroke} strokeWidth={selected ? 2.2 : 1.4} />
                  ) : node.style === 'parallelogram' ? (
                    <polygon points={`${node.x + 18},${node.y} ${node.x + node.w},${node.y} ${node.x + node.w - 18},${node.y + node.h} ${node.x},${node.y + node.h}`} fill="#fff" stroke={stroke} strokeWidth={selected ? 2.2 : 1.4} />
                  ) : (
                    <rect x={node.x} y={node.y} width={node.w} height={node.h} rx={node.style === 'stadium' ? node.h / 2 : node.style === 'rounded' ? 8 : 0} fill="#fff" stroke={stroke} strokeWidth={selected ? 2.2 : 1.4} />
                  )}
                  <text fontSize={12} fill="#1f2328" textAnchor="middle" dominantBaseline="middle" pointerEvents="none">
                    {lines.map((line, index) => (
                      <tspan key={index} x={node.x + node.w / 2} y={top + index * lineHeight}>
                        {line}
                      </tspan>
                    ))}
                  </text>
                  {single !== undefined && single.id === node.id && (
                    <>
                      <circle cx={node.x + node.w / 2} cy={node.y + node.h} r={5} fill="#3b82f6" stroke="#fff" strokeWidth={1.5} style={{ cursor: 'crosshair' }} onPointerDown={(event) => onHandleDown(event, node)} />
                      <circle cx={node.x + node.w} cy={node.y + node.h / 2} r={5} fill="#3b82f6" stroke="#fff" strokeWidth={1.5} style={{ cursor: 'crosshair' }} onPointerDown={(event) => onHandleDown(event, node)} />
                    </>
                  )}
                </g>
              )
            })}
          </g>
        </svg>
        {editing !== null && editBox !== null && (
          <textarea
            autoFocus
            value={editing.value}
            onChange={(event) => setEditing({ id: editing.id, value: event.target.value })}
            onBlur={commitEdit}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault()
                ;(event.target as HTMLTextAreaElement).blur()
              } else if (event.key === 'Escape') {
                cancelEditRef.current = true
                ;(event.target as HTMLTextAreaElement).blur()
              }
              event.stopPropagation()
            }}
            style={{
              position: 'absolute',
              left: editBox.left,
              top: editBox.top,
              width: Math.max(editBox.width, 100),
              height: Math.max(editBox.height, 32),
              fontSize: 12 * zoom,
              textAlign: 'center',
              border: '1.5px solid #3b82f6',
              borderRadius: 4,
              padding: 2,
              resize: 'none',
              background: '#fff',
              color: '#1f2328',
              zIndex: 10,
            }}
          />
        )}
      </div>
      <div style={{ padding: '4px 12px', fontSize: 11, opacity: 0.6, borderTop: '1px solid rgba(127,127,127,0.2)' }}>
        单击选中 · Shift 多选 · 拖拽移动 · 双击改文字 · 选中后拉蓝色手柄连线 · 双击连线加标签 · Ctrl+滚轮缩放 · Ctrl+S 保存
      </div>
    </div>
  )
}