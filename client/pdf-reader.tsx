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
  render: (params: {
    canvasContext: CanvasRenderingContext2D
    viewport: PdfViewport
    /** 高清渲染：canvas 背板按 devicePixelRatio 放大，CSS 尺寸不变。 */
    transform?: number[]
  }) => { promise: Promise<void>; cancel: () => void }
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
  }) => {
    promise: Promise<PdfDocumentProxy>
    destroy: () => Promise<void>
    /** 解析进度；total 在元数据读到之前可能是 0。 */
    onProgress?: (data: { loaded: number; total: number }) => void
  }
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

/**
 * 从当前倍率走到上一档/下一档。当前值可能不在档位上（适应宽度给的是连续值）：
 * 向上取严格大于它的最小档，向下取严格小于它的最大档，两端到头停在原值。
 * 供测试导出：缩放手感是纯逻辑，不该埋在组件里没法测。
 */
export function stepZoom(previous: number, direction: 1 | -1, steps: readonly number[] = ZOOM_STEPS): number {
  if (direction === 1) {
    const up = steps.find((step) => step > previous + 0.001)
    return up ?? previous
  }
  const down = [...steps].reverse().find((step) => step < previous - 0.001)
  return down ?? previous
}

/** 高清渲染的背板倍率：跟 devicePixelRatio 走，封顶 2 防 4K 屏内存爆炸。 */
function outputScale(): number {
  const dpr = typeof window === 'undefined' ? 1 : window.devicePixelRatio
  return Math.min(2, Math.max(1, Number.isFinite(dpr) ? dpr : 1))
}

/** 同一份文档的阅读位置记忆键（sessionStorage，每个窗口一份，跨会话不共享）。 */
function posKey(name: string): string {
  return `mathmodel.pdf.pos.${name}`
}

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
      // 背板按 devicePixelRatio 放大（封顶 2），CSS 尺寸不变——否则 Windows 125–150%
      // 缩放的屏幕上整页文字都是拉糊的。窗口拖到另一块 dpr 不同的屏幕时不重画，
      // 下一次缩放会带上新的倍率；为此挂监听得不值得。
      const scaleRatio = outputScale()
      canvas.width = Math.max(1, Math.floor(viewport.width * scaleRatio))
      canvas.height = Math.max(1, Math.floor(viewport.height * scaleRatio))
      const context = canvas.getContext('2d')
      if (context === null) return
      context.fillStyle = '#ffffff'
      context.fillRect(0, 0, canvas.width, canvas.height)
      task = page.render({
        canvasContext: context,
        viewport,
        ...(scaleRatio !== 1 ? { transform: [scaleRatio, 0, 0, scaleRatio, 0, 0] } : {}),
      })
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
        // 页面居中靠 auto margin 而不是 flex 居中：放大到超出容器宽度时，
        // flex 居中会把左侧内容裁到滚不到的区域，auto margin 会正确落到 0 并保持可横向滚动。
        marginLeft: 'auto',
        marginRight: 'auto',
        background: '#ffffff',
        boxShadow: '0 1px 3px rgba(0,0,0,0.18)',
        borderRadius: 3,
        overflow: 'hidden',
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
  /** 解析进度（0..1）；null 表示还没拿到任何进度数据。 */
  const [progress, setProgress] = React.useState<number | null>(null)
  /**
   * 页面尺寸是否已预取完成。占位高度齐了滚动条才是准的，位置恢复要等这一刻，
   * 否则恢复到的 scrollTop 落在错误的布局上。
   */
  const [layoutReady, setLayoutReady] = React.useState(false)
  const restoredRef = React.useRef(false)
  /** 阅读锚点：当前页 + 页内相对位置（0..1）。缩放/拖宽后按它把视口拉回原处。 */
  const anchorRef = React.useRef<{ index: number; ratio: number }>({ index: 0, ratio: 0 })
  const saveTimerRef = React.useRef<number | null>(null)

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
    setProgress(null)
    setLayoutReady(false)
    restoredRef.current = false
    ;(async () => {
      worker = await createWorker(lib, { workerGzipBase64 })
      if (!alive) return
      // data 必须是独立副本：pdf.js 会接管这块内存（transfer 给 worker）。
      const task = lib.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false })
      task.onProgress = (data) => {
        if (!alive || !(data.total > 0)) return
        setProgress(Math.min(1, data.loaded / data.total))
      }
      opened = await task.promise
      if (!alive) {
        await opened.destroy().catch(() => undefined)
        return
      }
      setDoc(opened)
      setPageCount(opened.numPages)
      setProgress(null)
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

  /**
   * 预取每页的原始尺寸（只拿 viewport，不渲染）。
   *
   * 之前占位高度只能靠「滚到那一页才知道」，没渲染过的页一律猜 240px——
   * 几十页的文档滚动条从头到尾都在跳。预取后所有占位一开始就是准的，
   * 滚动条长度稳定，位置恢复也才有意义。
   *
   * 20 页一批让出主线程；上限 400 页——超过它的书（RetainPDF 的长篇）其余页
   * 维持旧的按需上报，占位在滚到时再补准。
   */
  React.useEffect(() => {
    if (doc === null) return undefined
    let alive = true
    const limit = Math.min(doc.numPages, 400)
    ;(async () => {
      for (let start = 0; start < limit; start += 20) {
        if (!alive) return
        const slice: Array<Promise<PdfPageProxy>> = []
        for (let index = start; index < Math.min(start + 20, limit); index += 1) {
          slice.push(doc.getPage(index + 1))
        }
        const pages = await Promise.all(slice)
        if (!alive) return
        setSizes((previous) => {
          const next = { ...previous }
          pages.forEach((page, offset) => {
            const index = start + offset
            if (next[index] !== undefined) return
            const viewport = page.getViewport({ scale: 1 })
            next[index] = { width: viewport.width, height: viewport.height }
          })
          return next
        })
      }
      if (alive) setLayoutReady(true)
    })().catch(() => {
      // 预取失败不是致命的：没尺寸的页仍由渲染时上报补齐。
      if (alive) setLayoutReady(true)
    })
    return () => {
      alive = false
    }
  }, [doc])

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

  /**
   * 滚动时更新「第几页」并记下阅读锚点。
   *
   * 锚点 = 当前页 + 页内相对位置。缩放/拖宽重排后按它把视口拉回来——
   * 之前一旦改变倍率，页面高度全变，用户看到一半的地方直接漂移到别的位置。
   *
   * 顺手把位置写进 sessionStorage（防抖 400ms）：同一份文档切走再回来，
   * 从上次读到的地方继续，不用从头翻。
   */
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
    const child = children[best]
    if (child !== undefined && child.offsetHeight > 0) {
      const within = scroller.scrollTop - child.offsetTop
      anchorRef.current = { index: best, ratio: Math.min(1, Math.max(0, within / child.offsetHeight)) }
    }
    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current)
    saveTimerRef.current = window.setTimeout(() => {
      const node = scrollerRef.current
      if (node === null) return
      const total = node.scrollHeight - node.clientHeight
      if (total <= 0) return
      try {
        sessionStorage.setItem(posKey(name), String(Math.min(1, node.scrollTop / total)))
      } catch {
        // 存储不可用（隐私模式等）就算了：位置记忆是锦上添花。
      }
    }, 400)
  }, [name])

  const zoomBy = React.useCallback((direction: 1 | -1) => {
    setFit(false)
    setScale((previous) => stepZoom(previous, direction))
  }, [])

  const download = () => {
    const url = URL.createObjectURL(new Blob([bytes as unknown as BlobPart], { type: 'application/pdf' }))
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = name
    anchor.click()
    // 给浏览器一点时间发起下载再回收。
    setTimeout(() => URL.revokeObjectURL(url), 4000)
  }

  /** 跳到第 index 页（0 基）。behavior='auto' 用于缩放后的程序化回位，不打断手上的操作。 */
  const jumpTo = (index: number, behavior: ScrollBehavior = 'smooth') => {
    const scroller = scrollerRef.current
    if (scroller === null) return
    const children = scroller.querySelectorAll('[data-pdf-page]')
    const clamped = Math.min(Math.max(index, 0), children.length - 1)
    const child = children[clamped] as HTMLElement | undefined
    if (child !== undefined) scroller.scrollTo({ top: Math.max(0, child.offsetTop - 8), behavior })
  }

  // 缩放/拖宽（effectiveScale 变化）后按锚点回位：布局盒立即按新倍率重排
  // （占位尺寸是 scale 无关的自然尺寸），canvas 异步重画，但滚动位置先就位。
  // current 走 ref，避免「滚一轮更新 current → 又触发本 effect」的循环。
  const lastScaleRef = React.useRef<number | null>(null)
  const currentRef = React.useRef(0)
  currentRef.current = current
  React.useEffect(() => {
    const previous = lastScaleRef.current
    lastScaleRef.current = effectiveScale
    if (previous === null || previous === effectiveScale) return undefined
    const raf = requestAnimationFrame(() => {
      const scroller = scrollerRef.current
      if (scroller === null) return
      const child = scroller.querySelectorAll('[data-pdf-page]')[anchorRef.current.index] as HTMLElement | undefined
      if (child === undefined) return
      scroller.scrollTop = Math.max(0, child.offsetTop - 8 + anchorRef.current.ratio * child.offsetHeight)
    })
    return () => cancelAnimationFrame(raf)
  }, [effectiveScale])

  // Ctrl + 滚轮缩放：与桌面 PDF 阅读器同一习惯。wheel 必须挂非 passive 监听才能 preventDefault。
  React.useEffect(() => {
    const scroller = scrollerRef.current
    if (scroller === null) return undefined
    const handler = (event: WheelEvent) => {
      if (!event.ctrlKey) return
      event.preventDefault()
      zoomBy(event.deltaY > 0 ? -1 : 1)
    }
    scroller.addEventListener('wheel', handler, { passive: false })
    return () => scroller.removeEventListener('wheel', handler)
  }, [zoomBy])

  /**
   * 阅读位置恢复：文档解析完、占位布局齐了之后，从 sessionStorage 读回上次读到的比例。
   * 存比例而不是绝对 scrollTop——回来时面板宽度/缩放可能都变了，比例更稳。
   */
  React.useEffect(() => {
    if (doc === null || !layoutReady || restoredRef.current) return undefined
    restoredRef.current = true
    const scroller = scrollerRef.current
    if (scroller === null) return undefined
    const saved = Number(sessionStorage.getItem(posKey(name)) ?? '')
    if (!Number.isFinite(saved) || saved <= 0 || saved >= 1) return undefined
    const raf = requestAnimationFrame(() => {
      const total = scroller.scrollHeight - scroller.clientHeight
      if (total > 0) scroller.scrollTop = saved * total
    })
    return () => cancelAnimationFrame(raf)
  }, [doc, layoutReady, name])

  // 卸载时把防抖的保存定时器清掉，避免往已卸载的组件外写 sessionStorage。
  React.useEffect(() => {
    return () => {
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current)
    }
  }, [])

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

  // 页码输入：与 current 同步；回车（blur）提交，越界夹回合法区间。
  const [pageInput, setPageInput] = React.useState('1')
  React.useEffect(() => {
    setPageInput(String(current + 1))
  }, [current])
  const commitPage = () => {
    const value = Number(pageInput)
    if (!Number.isFinite(value) || pageCount === 0) {
      setPageInput(String(current + 1))
      return
    }
    jumpTo(Math.min(Math.max(1, Math.round(value)), pageCount) - 1)
  }

  // 滚动容器聚焦时的键盘翻页：只在点进阅读区后生效，不抢全局快捷键；输入框里不拦。
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null
    if (target !== null && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return
    const scroller = scrollerRef.current
    if (scroller === null) return
    const page = scroller.clientHeight * 0.85
    switch (event.key) {
      case 'ArrowUp':
        scroller.scrollBy({ top: -80 })
        event.preventDefault()
        return
      case 'ArrowDown':
        scroller.scrollBy({ top: 80 })
        event.preventDefault()
        return
      case 'PageUp':
        scroller.scrollBy({ top: -page })
        event.preventDefault()
        return
      case 'PageDown':
        scroller.scrollBy({ top: page })
        event.preventDefault()
        return
      case 'Home':
        scroller.scrollTo({ top: 0 })
        event.preventDefault()
        return
      case 'End':
        scroller.scrollTo({ top: scroller.scrollHeight })
        event.preventDefault()
        return
      default:
        return
    }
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
        {pageCount > 0 ? (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 1 }}>
            <button
              type="button"
              title="上一页"
              onClick={() => jumpTo(current - 1)}
              disabled={current <= 0}
              style={{ ...toolButton, opacity: current <= 0 ? 0.35 : 1 }}
            >
              ‹
            </button>
            <input
              value={pageInput}
              onChange={(event) => setPageInput(event.target.value.replace(/\D/g, '').slice(0, 4))}
              onKeyDown={(event) => {
                if (event.key === 'Enter') (event.target as HTMLInputElement).blur()
              }}
              onBlur={commitPage}
              inputMode="numeric"
              title="页码，回车跳转"
              style={{
                width: 30,
                textAlign: 'center',
                fontSize: 11.5,
                border: 'none',
                background: 'transparent',
                color: 'inherit',
                outline: 'none',
                padding: '1px 0',
              }}
            />
            <span style={{ fontSize: 11, opacity: 0.6, whiteSpace: 'nowrap' }}>/ {pageCount}</span>
            <button
              type="button"
              title="下一页"
              onClick={() => jumpTo(current + 1)}
              disabled={current >= pageCount - 1}
              style={{ ...toolButton, opacity: current >= pageCount - 1 ? 0.35 : 1 }}
            >
              ›
            </button>
          </span>
        ) : (
          <span style={{ ...toolButton, cursor: 'default', opacity: 0.7, whiteSpace: 'nowrap' }}>—</span>
        )}
        <span style={{ flex: 1 }} />
        <button type="button" title="缩小（Ctrl+滚轮也可以）" onClick={() => zoomBy(-1)} style={toolButton}>−</button>
        <span style={{ fontSize: 11, opacity: 0.75, minWidth: 34, textAlign: 'center' }}>
          {Math.round(effectiveScale * 100)}%
        </span>
        <button type="button" title="放大（Ctrl+滚轮也可以）" onClick={() => zoomBy(1)} style={toolButton}>+</button>
        <button
          type="button"
          title="按面板宽度适配"
          onClick={() => setFit((previous) => !previous)}
          style={{ ...toolButton, fontWeight: fit ? 600 : 400, opacity: fit ? 1 : 0.7 }}
        >
          适应宽度
        </button>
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
        onKeyDown={onKeyDown}
        tabIndex={0}
        style={{
          flex: 1,
          minHeight: 0,
          overflow: 'auto',
          background: 'rgba(127,127,127,0.14)',
          borderRadius: 6,
          padding: 12,
          // offsetTop 要相对滚动区才算得准（跳页/锚点回位都靠它），所以这里必须是定位上下文。
          position: 'relative',
          outline: 'none',
        }}
      >
        {doc === null && error === null && (
          <div style={{ fontSize: 12, opacity: 0.6, padding: 16 }}>
            正在解析 PDF…{progress !== null ? ` ${Math.round(progress * 100)}%` : ''}
          </div>
        )}
        {doc !== null && Array.from({ length: pageCount }, (_, index) => {
          const size = sizes[index]
          const width = size === undefined ? 0 : size.width * effectiveScale
          const height = size === undefined ? 0 : size.height * effectiveScale
          return (
            <div key={index} data-pdf-page="" style={{ marginBottom: 12 }}>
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
