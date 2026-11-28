/*
 * 自绘 PDF 阅读器。
 *
 * 为什么不用 <embed>：右栏里嵌 PDF 时，Chromium 会在页面外面套一圈自己的查看器外壳
 * （顶部标题栏 + 页码 + 缩放 + 下载/打印，深色边框）。那层界面属于浏览器内置扩展，
 * 不在我们的 DOM 里，CSS 选不到；`#toolbar=0&navpanes=0` 这类打开参数只有 Adobe 系
 * 查看器认，Chromium 直接忽略（都验证过）。要做到「只有页面、没有黑框」，只能自己
 * 用 pdf.js 把每页画到 canvas 上。
 *
 * 代价：pdf.js 核心 312KB + worker（gzip 后）380KB，随面板懒加载。这是拿体积换掉
 * 一个不受控的外壳，用户明确要后者。
 *
 * 这里只管「把 PDF 画出来」，不管数据从哪来：调用方给字节，组件负责解析、渲染、
 * 缩放与翻页。
 */
import * as React from 'react'

/** pdf.js 的最小类型面：只写这边用到的那几个，不引整个 d.ts（它会让 tsc 慢很多）。 */
type PdfViewport = { width: number; height: number }

type PdfPageProxy = {
  getViewport: (params: { scale: number }) => PdfViewport
  render: (params: { canvasContext: CanvasRenderingContext2D; viewport: PdfViewport }) => { promise: Promise<void>; cancel: () => void }
  cleanup: () => void
}

type PdfDocumentProxy = {
  numPages: number
  getPage: (index: number) => Promise<PdfPageProxy>
  destroy: () => Promise<void>
}

export type PdfJsLib = {
  GlobalWorkerOptions: { workerPort: Worker | null; workerSrc: string }
  getDocument: (src: {
    data: Uint8Array
    isEvalSupported?: boolean
    /** 关掉 worker 时的兜底；这里不关，但保留字段以便以后切。 */
    disableWorker?: boolean
  }) => { promise: Promise<PdfDocumentProxy>; destroy: () => Promise<void> }
}

/**
 * 解压好的 worker 脚本源码；只解压一次，之后的文档共用这堆字节。
 *
 * worker 源码以 gzip+base64 内嵌在包里（见 scripts/build-pdfjs.mjs）：把 1.06MB 的
 * 脚本塞进产物会让面板 bundle 大一圈，压缩后 285KB 划算得多。DecompressionStream 是
 * Chromium 自带的，不需要额外依赖。
 */
let workerSourcePromise: Promise<Blob | null> | null = null

function workerSource(asset: { workerGzipBase64: string }): Promise<Blob | null> {
  if (workerSourcePromise !== null) return workerSourcePromise
  workerSourcePromise = (async () => {
    try {
      const binary = atob(asset.workerGzipBase64)
      const gzipped = new Uint8Array(binary.length)
      for (let i = 0; i < binary.length; i += 1) gzipped[i] = binary.charCodeAt(i)
      const stream = new Blob([gzipped as unknown as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'))
      const source = await new Response(stream).arrayBuffer()
      return new Blob([source], { type: 'text/javascript' })
    } catch {
      return null
    }
  })()
  return workerSourcePromise
}

/**
 * 为**一份文档**建一个 worker。
 *
 * 不能全进程共用一个：`PDFDocumentLoadingTask.destroy()`（我们在切视图/换书时都会调）
 * 会连带把它用的 worker 销毁掉，之后再用同一个 port 就会抛
 * 「PDFWorker.fromPort - the worker is being destroyed」。所以 worker 的生命周期跟文档
 * 走：建文档时建，销毁文档时一起销毁。解压后的源码仍然共享，重复的只是 new Worker 本身。
 *
 * 返回 null 表示环境不给 blob worker；这时不设 workerPort，交给 pdf.js 在主线程解析
 * （慢一些，但页面照样能出来）。
 */
async function createWorker(lib: PdfJsLib, asset: { workerGzipBase64: string }): Promise<Worker | null> {
  const source = await workerSource(asset)
  if (source === null) return null
  try {
    const url = URL.createObjectURL(source)
    const worker = new Worker(url)
    // Worker 创建后 URL 就可以回收：脚本已经读完并进了 worker 的上下文。
    URL.revokeObjectURL(url)
    lib.GlobalWorkerOptions.workerPort = worker
    return worker
  } catch {
    return null
  }
}

/** 缩放档位。和 PDF 阅读器的习惯一致：- / + 一档 15%，另有「适应宽度」。 */
const ZOOM_STEPS = [0.5, 0.65, 0.8, 1, 1.15, 1.3, 1.5, 1.75, 2, 2.5]

type PdfReaderProps = {
  /** PDF 字节。换一份就重解析，由父组件的 key 或这里比对引用来触发。 */
  bytes: Uint8Array
  /** 显示名，只用于下载。 */
  name: string
  /** pdf.js 核心与 worker 资源；由调用方从 ./pdfjs-asset.js 传进来（保持懒加载）。 */
  lib: PdfJsLib
  workerGzipBase64: string
  /** 顶部右侧的额外动作（如「新窗口」）。 */
  actions?: React.ReactNode
}

/**
 * 一页。
 *
 * 只渲染进入视口附近的页（overscan 一页）：48 页的对照 PDF 全画一遍要约 1.5GB 画布内存，
 * 浏览器直接崩。用 IntersectionObserver 按需画，滚出很远就把 canvas 收回成占位。
 */
function PdfPage(props: {
  doc: PdfDocumentProxy
  index: number
  scale: number
  /** 回报这一页 **scale=1 时** 的原始宽高，父级据此算占位与「适应宽度」倍率。 */
  onSize: (index: number, width: number, height: number) => void
  width: number
  height: number
}) {
  const { doc, index, scale, onSize, width, height } = props
  const holderRef = React.useRef<HTMLDivElement | null>(null)
  const canvasRef = React.useRef<HTMLCanvasElement | null>(null)
  const [visible, setVisible] = React.useState(false)
  const [near, setNear] = React.useState(false)
  /** 渲染失败的原因。空白页是最难查的故障，把原因摆出来比吞掉强。 */
  const [failure, setFailure] = React.useState<string | null>(null)

  // 进入视口才画。rootMargin 留一屏余量，滚动时下一页已经画好了。
  React.useEffect(() => {
    const node = holderRef.current
    if (node === null || typeof IntersectionObserver === 'undefined') {
      setVisible(true)
      setNear(true)
      return undefined
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0]
        if (entry === undefined) return
        setVisible(entry.isIntersecting)
        // near 比 visible 宽松：滚出视口但还在附近时留着画布，回来不用重画。
        if (entry.isIntersecting) setNear(true)
      },
      { root: null, rootMargin: '150% 0px' },
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  React.useEffect(() => {
    if (!visible) return undefined
    let alive = true
    let task: { promise: Promise<void>; cancel: () => void } | null = null
    ;(async () => {
      const page = await doc.getPage(index + 1)
      if (!alive) return
      const viewport = page.getViewport({ scale })
      // 上报的必须是 **scale=1 的原始尺寸**，不能是当前缩放后的：
      // 父级拿它算「适应宽度」的倍率，若这里回传缩放后的值，倍率会随缩放变化而变，
      // 形成 scale→尺寸→倍率→scale 的振荡，canvas 被反复清空，永远画不完（页面全白）。
      const natural = page.getViewport({ scale: 1 })
      onSize(index, natural.width, natural.height)
      const canvas = canvasRef.current
      if (canvas === null) return
      // devicePixelRatio 不乘：乘了更清晰但要重画整份，先按 CSS 像素画，缩放时一起变。
      canvas.width = Math.floor(viewport.width)
      canvas.height = Math.floor(viewport.height)
      const context = canvas.getContext('2d')
      if (context === null) return
      context.fillStyle = '#ffffff'
      context.fillRect(0, 0, canvas.width, canvas.height)
      task = page.render({ canvasContext: context, viewport })
      try {
        await task.promise
      } catch (cause: unknown) {
        // 缩放变化会取消正在跑的渲染，那是正常路径；其余失败要说出来。
        const message = cause instanceof Error ? cause.message : String(cause)
        if (!alive) return
        if (!/cancel/i.test(message)) setFailure(message)
      }
    })().catch((cause: unknown) => {
      if (alive) setFailure(cause instanceof Error ? cause.message : String(cause))
    })
    return () => {
      alive = false
      task?.cancel()
    }
  }, [doc, index, scale, visible, onSize])

  // 页面在视口里、或刚滚出去不远：显示画布；否则只留占位，省内存。
  const showCanvas = visible || near
  return (
    <div
      ref={holderRef}
      style={{
        width: width > 0 ? width : '100%',
        height: height > 0 ? height : undefined,
        minHeight: height > 0 ? undefined : 240,
        background: '#ffffff',
        boxShadow: '0 1px 3px rgba(0,0,0,0.18)',
        borderRadius: 3,
        overflow: 'hidden',
        flexShrink: 0,
      }}
    >
      {failure !== null && (
        <div style={{ padding: 8, fontSize: 11, color: '#c25e5e' }}>第 {index + 1} 页渲染失败：{failure}</div>
      )}
      {showCanvas ? (
        <canvas ref={canvasRef} style={{ display: 'block', width: '100%', height: 'auto' }} />
      ) : (
        // 占位保持高度，避免滚动条乱跳。
        <div style={{ width: '100%', height: '100%', background: '#ffffff', opacity: 0.35 }} />
      )}
    </div>
  )
}

/**
 * 阅读器主体：一列纵向滚动的页面 + 顶部工具条。
 *
 * 工具条是我们自己的 DOM，所以能完全照面板的样式来——这正是放弃 <embed> 的原因。
 */
export function PdfReader({ bytes, name, lib, workerGzipBase64, actions }: PdfReaderProps) {
  const [doc, setDoc] = React.useState<PdfDocumentProxy | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const [pageCount, setPageCount] = React.useState(0)
  const [scale, setScale] = React.useState(1)
  const [current, setCurrent] = React.useState(0)
  /** 每页的原始尺寸（scale=1 时），用来在渲染前撑出正确占位。 */
  const [sizes, setSizes] = React.useState<Record<number, { width: number; height: number }>>({})
  const scrollerRef = React.useRef<HTMLDivElement | null>(null)
  const [containerWidth, setContainerWidth] = React.useState(0)

  // 解析。bytes 换了就重建，旧 doc 必须显式销毁，否则 worker 里的缓存一路涨。
  React.useEffect(() => {
    let alive = true
    let opened: PdfDocumentProxy | null = null
    let worker: Worker | null = null
    setDoc(null)
    setError(null)
    setPageCount(0)
    setSizes({})
    setCurrent(0)
    ;(async () => {
      worker = await createWorker(lib, { workerGzipBase64 })
      if (!alive) return
      // data 必须是独立副本：pdf.js 会接管这块内存（transfer 给 worker）。
      const task = lib.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false })
      opened = await task.promise
      if (!alive) {
        await opened.destroy().catch(() => undefined)
        return
      }
      setDoc(opened)
      setPageCount(opened.numPages)
    })().catch((cause: unknown) => {
      if (alive) setError(cause instanceof Error ? cause.message : String(cause))
    })
    return () => {
      alive = false
      // 销毁是异步的，不必等；失败也不影响下一份。
      void opened?.destroy().catch(() => undefined)
      // destroy() 会终止 worker，但万一没建起来或已经挂掉，这里兜一次，避免线程泄漏。
      worker?.terminate()
      worker = null
    }
  }, [bytes, lib, workerGzipBase64])

  // 量一次容器宽度：默认按宽度适配，右栏拖宽拖窄都能跟着走。
  React.useEffect(() => {
    const node = scrollerRef.current
    if (node === null) return undefined
    const update = () => setContainerWidth(node.clientWidth)
    update()
    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(update)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  const onSize = React.useCallback((index: number, width: number, height: number) => {
    setSizes((previous) => {
      const existing = previous[index]
      // 同一个 scale 下尺寸是稳定的；相等就不写，避免无限 setState。
      if (existing !== undefined && Math.abs(existing.width - width) < 0.5 && Math.abs(existing.height - height) < 0.5) {
        return previous
      }
      return { ...previous, [index]: { width, height } }
    })
  }, [])

  /** 第 1 页的原始宽度（scale=1），用来算「适应宽度」的倍率。 */
  const baseWidth = React.useMemo(() => {
    const first = sizes[0]
    return first === undefined ? 0 : first.width
  }, [sizes])

  const fitScale = React.useMemo(() => {
    if (baseWidth <= 0 || containerWidth <= 0) return 1
    // 留 24px 给两侧内边距，不要贴边。
    return Math.min(2.5, Math.max(0.3, (containerWidth - 24) / baseWidth))
  }, [baseWidth, containerWidth])

  /** 实际用的倍率：fit 为真时跟随容器，否则用用户选的档位。 */
  const [fit, setFit] = React.useState(true)
  const effectiveScale = fit ? fitScale : scale

  // 滚动时更新「第几页」：找最靠近顶部的页。
  const onScroll = React.useCallback(() => {
    const scroller = scrollerRef.current
    if (scroller === null) return
    const children = Array.from(scroller.querySelectorAll('[data-pdf-page]')) as HTMLElement[]
    const top = scroller.getBoundingClientRect().top
    let best = 0
    let bestDistance = Number.POSITIVE_INFINITY
    children.forEach((child, index) => {
      const distance = Math.abs(child.getBoundingClientRect().top - top - 8)
      if (distance < bestDistance) {
        bestDistance = distance
        best = index
      }
    })
    setCurrent(best)
  }, [])

  const zoomBy = (direction: 1 | -1) => {
    setFit(false)
    setScale((previous) => {
      const index = ZOOM_STEPS.findIndex((step) => step >= previous - 0.001)
      const next = direction === 1
        ? ZOOM_STEPS[Math.min(ZOOM_STEPS.length - 1, index + 1)]
        : ZOOM_STEPS[Math.max(0, (index === -1 ? ZOOM_STEPS.length : index) - 1)]
      return next ?? previous
    })
  }

  const download = () => {
    const url = URL.createObjectURL(new Blob([bytes as unknown as BlobPart], { type: 'application/pdf' }))
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = name
    anchor.click()
    // 给浏览器一点时间发起下载再回收。
    setTimeout(() => URL.revokeObjectURL(url), 4000)
  }

  const jumpTo = (index: number) => {
    const scroller = scrollerRef.current
    if (scroller === null) return
    const children = scroller.querySelectorAll('[data-pdf-page]')
    const child = children[index] as HTMLElement | undefined
    if (child !== undefined) scroller.scrollTo({ top: child.offsetTop - 8, behavior: 'smooth' })
  }

  const toolButton: React.CSSProperties = {
    border: 'none',
    background: 'transparent',
    color: 'inherit',
    cursor: 'pointer',
    fontSize: 12,
    padding: '2px 7px',
    borderRadius: 6,
    lineHeight: 1.6,
  }

  return (
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      {/* 工具条：自绘的，所以没有浏览器那圈黑框。 */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 2,
          padding: '4px 6px',
          marginBottom: 6,
          borderRadius: 8,
          background: 'rgba(127,127,127,0.1)',
          flexShrink: 0,
          minWidth: 0,
        }}
      >
        <span style={{ ...toolButton, cursor: 'default', opacity: 0.7, whiteSpace: 'nowrap' }}>
          {pageCount > 0 ? `${current + 1} / ${pageCount}` : '—'}
        </span>
        <span style={{ flex: 1 }} />
        <button type="button" title="缩小" onClick={() => zoomBy(-1)} style={toolButton}>−</button>
        <span style={{ fontSize: 11, opacity: 0.75, minWidth: 34, textAlign: 'center' }}>
          {Math.round(effectiveScale * 100)}%
        </span>
        <button type="button" title="放大" onClick={() => zoomBy(1)} style={toolButton}>+</button>
        <button
          type="button"
          title="按面板宽度适配"
          onClick={() => setFit((previous) => !previous)}
          style={{ ...toolButton, fontWeight: fit ? 600 : 400, opacity: fit ? 1 : 0.7 }}
        >
          适应宽度
        </button>
        {pageCount > 1 && (
          <select
            value={current}
            onChange={(event) => jumpTo(Number(event.target.value))}
            title="跳到某一页"
            style={{ ...toolButton, padding: '1px 2px', maxWidth: 72 }}
          >
            {Array.from({ length: pageCount }, (_, index) => (
              <option key={index} value={index}>第 {index + 1} 页</option>
            ))}
          </select>
        )}
        <button type="button" title="下载 PDF" onClick={download} style={toolButton}>下载</button>
        {actions}
      </div>
      {error !== null && (
        <div style={{ padding: '10px 4px', fontSize: 12, color: '#c25e5e', flexShrink: 0 }}>
          PDF 解析失败：{error}
        </div>
      )}
      <div
        ref={scrollerRef}
        onScroll={onScroll}
        style={{
          flex: 1,
          minHeight: 0,
          overflow: 'auto',
          background: 'rgba(127,127,127,0.14)',
          borderRadius: 6,
          padding: 12,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 12,
        }}
      >
        {doc === null && error === null && (
          <div style={{ fontSize: 12, opacity: 0.6, padding: 16 }}>正在解析 PDF…</div>
        )}
        {doc !== null && Array.from({ length: pageCount }, (_, index) => {
          const size = sizes[index]
          const width = size === undefined ? 0 : size.width * effectiveScale
          const height = size === undefined ? 0 : size.height * effectiveScale
          return (
            <div key={index} data-pdf-page="">
              <PdfPage
                doc={doc}
                index={index}
                scale={effectiveScale}
                onSize={onSize}
                width={width}
                height={height}
              />
            </div>
          )
        })}
      </div>
    </div>
  )
}
