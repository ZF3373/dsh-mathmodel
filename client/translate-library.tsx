/*
 * 「译文」页（0.17.0 起叫译文库）：一处读所有翻译成品，不再只认 RetainPDF。
 *
 * 三类来源：
 *   retainpdf  RetainPDF 的磁盘产物（PDF 级，能切译文/对照/原文）
 *   local      本插件自己翻的结果（块级结构，公式是 LaTeX，读的是 result.json）
 *   folder     用户添加的任意目录（第三方工具翻好的 PDF 就落在这里）
 *
 * 三种来源的「可读形态」根本不同，所以点开之后各走各的阅读器，列表层只负责
 * 归类、筛选、排序（按修改时间倒序）。合并在列表层、不合并在数据层——把 PDF 字节
 * 硬塞进块级模型（或反过来）只会让两侧都变形。
 */
import * as React from 'react'
import { PdfReader, type PdfJsLib } from './pdf-reader.js'
import { PDFJS_LIB, PDFJS_WORKER_GZIP_BASE64 } from './pdfjs-asset.js'
import { ResultView, type PaperApi, type PaperResult, type PaperTask } from './paper-panel.js'
import { bytesLabel, dayLabel } from './format.js'

// ── 宿主返回结构 ────────────────────────────────────────────────────────────

/** 宿主 src/retainpdf.ts 的返回结构。 */
export type RetainPage = {
  jobId: string
  title: string
  /** 英文原题；书名来自第 1 页标题块时才有。 */
  sourceTitle: string | null
  translatedPath: string
  sourcePath: string | null
  /** 左右对照 PDF（RetainPDF 排的双栏版）；盘上没有就是 null，按需问后端要。 */
  sideBySidePath: string | null
  bytes: number
  modifiedAt: string
  hasMarkdown: boolean
  /** 逐页译文 JSON 的份数，约等于页数，只用于列表里显示规模。 */
  pageCount: number
}

export type RetainLibrary =
  | { kind: 'ok'; dataDir: string; pages: RetainPage[]; jobCount: number }
  /** 找不到数据目录：把找过的位置带出来，省得用户猜。 */
  | { kind: 'not-found'; searched: string[] }

/** 一份待阅读的 PDF：字节 + 下载用的文件名。 */
export type RetainFile = { bytes: Uint8Array; name: string }

export type RetainApi = {
  load: (signal?: AbortSignal) => Promise<RetainLibrary>
  /** 读一份 PDF 的字节（base64 走线），面板自己 blob 化后内嵌渲染。 */
  read: (path: string, signal?: AbortSignal) => Promise<Uint8Array | null>
  /**
   * 要一本左右对照的字节。盘上有缓存就直接给；没有就让 RetainPDF 现场排一份
   * （第一次要等它编译，之后走缓存）。RetainPDF 没在跑时是 null —— 不是错误。
   */
  readSideBySide: (jobId: string, signal?: AbortSignal) => Promise<Uint8Array | null>
}

export type LibraryFolder = { path: string; addedAt: string }
export type LibraryFile = { root: string; path: string; name: string; bytes: number; modifiedAt: string }
export type LibraryProblem = { folder: string; message: string }
export type LibraryListing = { folders: LibraryFolder[]; files: LibraryFile[]; problems: LibraryProblem[] }

export type LibraryApi = {
  read: (signal?: AbortSignal) => Promise<LibraryListing>
  add: (path: string) => Promise<LibraryListing>
  remove: (path: string) => Promise<LibraryListing>
}

/** 「文章」页只借它的三件事，不必把整套 PaperApi 塞进来。 */
export type LibraryPaperApi = Pick<PaperApi, 'listTasks' | 'readResult' | 'readPdf' | 'pickFolder' | 'canPickFolder'>

export type TranslateLibraryApi = {
  retain: RetainApi
  paper: LibraryPaperApi
  library: LibraryApi
}

// ── 阅读态 ──────────────────────────────────────────────────────────────────

/**
 * RetainPDF 阅读态看哪一份。
 *   translated  译文成品（单栏）
 *   compare     左右对照——RetainPDF 排的双栏 PDF，原文一栏、译文一栏
 *   source      英文原版
 *
 * 对照之所以是「一份 PDF」而不是面板自己拼两栏：RetainPDF 的产物已经把每页原文与译文
 * 等高对齐了，公式、图表、分栏排版全在 PDF 里。自己拿 page JSON 拼纯文本时，公式块是
 * LaTeX 源码，铺出来全是反斜杠和大括号（0.12.0 踩过这个坑）。
 */
type RetainSide = 'translated' | 'compare' | 'source'

const RETAIN_SIDE_LABEL: Record<RetainSide, string> = { translated: '译文', compare: '对照', source: '原文' }

/** base64 → 字节。btoa/atob 在二进制上有坑，用 Uint8Array 手动解码。 */
export function decodeBase64(input: string): Uint8Array {
  const binary = atob(input)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

const muted: React.CSSProperties = { opacity: 0.6, fontSize: 11.5 }
const toolbarButton: React.CSSProperties = {
  border: '1px solid rgba(127,127,127,0.4)',
  background: 'transparent',
  color: 'inherit',
  borderRadius: 6,
  padding: '2px 8px',
  fontSize: 11,
  cursor: 'pointer',
}

function Segmented<T extends string>({
  value,
  items,
  onChange,
}: {
  value: T
  items: Array<{ id: T; label: string; count?: number }>
  onChange: (next: T) => void
}) {
  return (
    <div style={{ display: 'inline-flex', borderRadius: 8, border: '1px solid rgba(127,127,127,0.35)', overflow: 'hidden', flexWrap: 'wrap' }}>
      {items.map((item) => {
        const active = value === item.id
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => onChange(item.id)}
            style={{
              border: 'none',
              padding: '3px 9px',
              fontSize: 11,
              cursor: 'pointer',
              background: active ? 'rgba(127,127,127,0.2)' : 'transparent',
              color: 'inherit',
              fontWeight: active ? 600 : 400,
            }}
          >
            {item.label}
            {item.count === undefined ? '' : ` ${item.count}`}
          </button>
        )
      })}
    </div>
  )
}

/** 一份 PDF 的阅读态：加载字节 → 自绘渲染。 */
function FileReader({ name, load, onBack }: { name: string; load: (signal: AbortSignal) => Promise<Uint8Array | null>; onBack: () => void }) {
  const [bytes, setBytes] = React.useState<Uint8Array | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [failed, setFailed] = React.useState<string | null>(null)

  React.useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setFailed(null)
    setBytes(null)
    load(controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return
        if (data === null) setFailed('PDF 读取失败')
        else setBytes(data)
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        setFailed(error instanceof Error ? error.message : String(error))
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [load])

  return (
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0, flex: 1, padding: '8px 10px 10px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8, flexShrink: 0, minWidth: 0 }}>
        <span onClick={onBack} style={{ cursor: 'pointer', opacity: 0.75, fontSize: 12, whiteSpace: 'nowrap', flexShrink: 0 }}>
          ‹ 译文库
        </span>
        <span
          style={{ flex: 1, minWidth: 0, fontSize: 12.5, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
          title={name}
        >
          {name}
        </span>
        {bytes !== null && (
          <span
            onClick={() => {
              const url = URL.createObjectURL(new Blob([bytes as unknown as BlobPart], { type: 'application/pdf' }))
              const opened = window.open(url, '_blank')
              if (opened === null) URL.revokeObjectURL(url)
              else setTimeout(() => URL.revokeObjectURL(url), 300_000)
            }}
            title="在新窗口打开当前 PDF"
            style={{ cursor: 'pointer', fontSize: 11, opacity: 0.75, whiteSpace: 'nowrap', flexShrink: 0 }}
          >
            新窗口
          </span>
        )}
      </div>
      {failed !== null && <div style={{ ...muted, color: '#c25e5e', marginBottom: 6, flexShrink: 0 }}>{failed}</div>}
      {bytes === null ? (
        <div style={{ flex: 1, minHeight: 0, padding: 20, fontSize: 12.5, opacity: 0.6 }}>{loading ? '正在读取 PDF…' : '没有可显示的 PDF'}</div>
      ) : (
        <PdfReader key={name} bytes={bytes} name={name} lib={PDFJS_LIB as unknown as PdfJsLib} workerGzipBase64={PDFJS_WORKER_GZIP_BASE64} />
      )}
    </div>
  )
}

/** 本插件自己翻的结果：块级阅读器（与「文章」页同一份渲染，返回标签不同）。 */
function LocalReader({ task, api, onBack }: { task: PaperTask; api: LibraryPaperApi; onBack: () => void }) {
  const [result, setResult] = React.useState<PaperResult | null>(null)
  const [failed, setFailed] = React.useState<string | null>(null)
  const [loading, setLoading] = React.useState(true)

  React.useEffect(() => {
    let alive = true
    setLoading(true)
    setFailed(null)
    api
      .readResult(task.id)
      .then((data) => {
        if (!alive) return
        if (data === null) setFailed('这份译文的结果文件还没写出来')
        else setResult(data)
      })
      .catch((error: unknown) => alive && setFailed(error instanceof Error ? error.message : String(error)))
      .finally(() => alive && setLoading(false))
    return () => {
      alive = false
    }
  }, [api, task.id])

  if (result !== null) return <ResultView result={result} onBack={onBack} backLabel="译文库" />

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, padding: '8px 10px 10px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8, flexShrink: 0 }}>
        <span onClick={onBack} style={{ cursor: 'pointer', opacity: 0.75, fontSize: 12, whiteSpace: 'nowrap' }}>
          ‹ 译文库
        </span>
        <span style={{ flex: 1, minWidth: 0, fontSize: 12.5, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {task.name}
        </span>
      </div>
      <div style={{ flex: 1, minHeight: 0, padding: 16, fontSize: 12, opacity: 0.65 }}>
        {failed ?? (loading ? '正在读取译文…' : '没有内容')}
      </div>
    </div>
  )
}

/** RetainPDF 的阅读态：译文 / 对照 / 原文三栏切换。 */
function RetainReader({ page, api, onBack }: { page: RetainPage; api: RetainApi; onBack: () => void }) {
  // 默认落在「对照」（多数人点开一本书就是想中英对起来看）；两样都没有时退回译文。
  const [side, setSide] = React.useState<RetainSide>(
    page.sourcePath !== null || page.sideBySidePath !== null ? 'compare' : 'translated',
  )
  const [pdf, setPdf] = React.useState<RetainFile | null>(null)
  const [sourcePdf, setSourcePdf] = React.useState<RetainFile | null>(null)
  const [comparePdf, setComparePdf] = React.useState<RetainFile | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [failed, setFailed] = React.useState<string | null>(null)

  // 译文 PDF：切到「译文」才读。默认落在「对照」上，这时候预读十几兆译文纯属浪费。
  React.useEffect(() => {
    if (side !== 'translated' || pdf !== null) return undefined
    let alive = true
    setLoading(true)
    api
      .read(page.translatedPath)
      .then((bytes) => {
        if (!alive) return
        if (bytes === null) setFailed('译文 PDF 读取失败')
        else setPdf({ bytes, name: `${page.title}-translated.pdf` })
      })
      .catch((error: unknown) => alive && setFailed(error instanceof Error ? error.message : String(error)))
      .finally(() => alive && setLoading(false))
    return () => {
      alive = false
    }
  }, [api, page, side, pdf])

  // 原文：RetainPDF 自己有 source/ 就读它，否则借作业摘要里的 source_pdf 指回另一个作业。
  React.useEffect(() => {
    if (side !== 'source' || page.sourcePath === null || sourcePdf !== null) return undefined
    let alive = true
    setLoading(true)
    api
      .read(page.sourcePath)
      .then((bytes) => {
        if (!alive) return
        if (bytes === null) setFailed('原文 PDF 读取失败')
        else setSourcePdf({ bytes, name: `${page.title}-source.pdf` })
      })
      .catch((error: unknown) => alive && setFailed(error instanceof Error ? error.message : String(error)))
      .finally(() => alive && setLoading(false))
    return () => {
      alive = false
    }
  }, [api, page, side, sourcePdf])

  // 对照：盘上有排好的就读；没有就问 RetainPDF 要一份（它没在跑就是 null，退回单栏）。
  React.useEffect(() => {
    if (side !== 'compare' || comparePdf !== null || page.sideBySidePath === null) return undefined
    let alive = true
    setLoading(true)
    api
      .readSideBySide(page.jobId)
      .then((bytes) => {
        if (!alive) return
        if (bytes === null) {
          setFailed('没有左右对照版：RetainPDF 没在运行，盘上也没有排好的缓存')
          setSide('translated')
          return
        }
        setComparePdf({ bytes, name: `${page.title}-side-by-side.pdf` })
      })
      .catch((error: unknown) => alive && setFailed(error instanceof Error ? error.message : String(error)))
      .finally(() => alive && setLoading(false))
    return () => {
      alive = false
    }
  }, [api, page, side, comparePdf])

  const current = side === 'source' ? sourcePdf : side === 'compare' ? comparePdf : pdf
  const hasSwitch = page.sourcePath !== null || page.sideBySidePath !== null

  return (
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0, flex: 1, padding: '8px 10px 10px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8, flexShrink: 0, minWidth: 0 }}>
        <span onClick={onBack} style={{ cursor: 'pointer', opacity: 0.75, fontSize: 12, whiteSpace: 'nowrap', flexShrink: 0 }}>
          ‹ 译文库
        </span>
        <span
          style={{ flex: 1, minWidth: 0, fontSize: 12.5, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
          title={page.sourceTitle === null ? page.title : `${page.title}\n${page.sourceTitle}`}
        >
          {page.title}
        </span>
        {hasSwitch && (
          <div style={{ display: 'inline-flex', flexShrink: 0, borderRadius: 8, border: '1px solid rgba(127,127,127,0.35)', overflow: 'hidden' }}>
            {(['translated', 'compare', 'source'] as RetainSide[]).map((item) => {
              const active = side === item
              return (
                <button
                  key={item}
                  type="button"
                  onClick={() => setSide(item)}
                  style={{
                    border: 'none',
                    padding: '3px 9px',
                    fontSize: 11,
                    cursor: 'pointer',
                    background: active ? 'rgba(127,127,127,0.2)' : 'transparent',
                    color: 'inherit',
                    fontWeight: active ? 600 : 400,
                  }}
                >
                  {RETAIN_SIDE_LABEL[item]}
                </button>
              )
            })}
          </div>
        )}
        {current !== null && (
          <span
            onClick={() => {
              const url = URL.createObjectURL(new Blob([current.bytes as unknown as BlobPart], { type: 'application/pdf' }))
              const opened = window.open(url, '_blank')
              if (opened === null) URL.revokeObjectURL(url)
              else setTimeout(() => URL.revokeObjectURL(url), 300_000)
            }}
            title="在新窗口打开当前 PDF"
            style={{ cursor: 'pointer', fontSize: 11, opacity: 0.75, whiteSpace: 'nowrap', flexShrink: 0 }}
          >
            新窗口
          </span>
        )}
      </div>
      {failed !== null && <div style={{ ...muted, color: '#c25e5e', marginBottom: 6, flexShrink: 0 }}>{failed}</div>}
      {current === null ? (
        <div style={{ flex: 1, minHeight: 0, padding: 20, fontSize: 12.5, opacity: 0.6 }}>{loading ? '正在读取 PDF…' : '没有可显示的 PDF'}</div>
      ) : (
        <PdfReader key={current.name} bytes={current.bytes} name={current.name} lib={PDFJS_LIB as unknown as PdfJsLib} workerGzipBase64={PDFJS_WORKER_GZIP_BASE64} />
      )}
    </div>
  )
}

// ── 列表 ────────────────────────────────────────────────────────────────────

type Source = 'retainpdf' | 'local' | 'folder'

const SOURCE_LABEL: Record<Source, string> = { retainpdf: 'RetainPDF', local: '本机翻译', folder: '文件夹' }
const SOURCE_COLOR: Record<Source, string> = { retainpdf: '#7a7ad0', local: '#2e9e5b', folder: '#c79a3a' }

type Entry =
  | { key: string; source: 'retainpdf'; title: string; subtitle: string | null; bytes: number; modifiedAt: string; meta: string; page: RetainPage }
  | { key: string; source: 'local'; title: string; subtitle: string | null; bytes: number; modifiedAt: string; meta: string; task: PaperTask }
  | { key: string; source: 'folder'; title: string; subtitle: string | null; bytes: number; modifiedAt: string; meta: string; file: LibraryFile }

const STAGE_TEXT: Record<PaperTask['stage'], string> = {
  pending: '排队中',
  ocr: '识别版面',
  translate: '翻译中',
  done: '已完成',
  failed: '失败',
}

export function TranslateLibraryPanel({ api }: { api: TranslateLibraryApi }) {
  const [retain, setRetain] = React.useState<RetainLibrary | null>(null)
  const [tasks, setTasks] = React.useState<PaperTask[]>([])
  const [listing, setListing] = React.useState<LibraryListing | null>(null)
  const [filter, setFilter] = React.useState<'all' | Source>('all')
  const [query, setQuery] = React.useState('')
  const [open, setOpen] = React.useState<Entry | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [failed, setFailed] = React.useState<string | null>(null)
  const [note, setNote] = React.useState<string | null>(null)
  const [addingPath, setAddingPath] = React.useState<string | null>(null)
  const [busy, setBusy] = React.useState(false)

  /**
   * 三路来源一起取，各自失败不影响其它：RetainPDF 没装是很常见的情况，
   * 那时候译文库仍然要能用（本机翻译与文件夹两路照常列出）。
   */
  const reload = React.useCallback(() => {
    setLoading(true)
    setFailed(null)
    let alive = true
    Promise.allSettled([api.retain.load(), api.paper.listTasks(), api.library.read()]).then(([retained, listed, folders]) => {
      if (!alive) return
      if (retained.status === 'fulfilled') setRetain(retained.value)
      else setRetain({ kind: 'not-found', searched: [retained.reason instanceof Error ? retained.reason.message : String(retained.reason)] })
      setTasks(listed.status === 'fulfilled' ? listed.value : [])
      setListing(folders.status === 'fulfilled' ? folders.value : { folders: [], files: [], problems: [] })
      if (retained.status === 'rejected' && listed.status === 'rejected' && folders.status === 'rejected') {
        setFailed('三个来源都读不到：检查宿主 Remote 是否可用')
      }
      setLoading(false)
    })
    return () => {
      alive = false
    }
  }, [api])

  React.useEffect(() => reload(), [reload])

  const entries = React.useMemo<Entry[]>(() => {
    const out: Entry[] = []
    if (retain !== null && retain.kind === 'ok') {
      for (const page of retain.pages) {
        out.push({
          key: `retainpdf:${page.jobId}`,
          source: 'retainpdf',
          title: page.title,
          subtitle: page.sourceTitle,
          bytes: page.bytes,
          modifiedAt: page.modifiedAt,
          meta: `${page.pageCount || '?'} 页`,
          page,
        })
      }
    }
    for (const task of tasks) {
      out.push({
        key: `local:${task.id}`,
        source: 'local',
        title: task.name,
        subtitle: task.path,
        bytes: task.bytes,
        modifiedAt: task.updatedAt,
        meta: task.stage === 'done' ? `${task.stats?.pages ?? '?'} 页 · ${task.stats?.blocks ?? '?'} 块` : STAGE_TEXT[task.stage],
        task,
      })
    }
    for (const file of listing?.files ?? []) {
      out.push({
        key: `folder:${file.path}`,
        source: 'folder',
        title: file.name,
        subtitle: file.root,
        bytes: file.bytes,
        modifiedAt: file.modifiedAt,
        meta: 'PDF',
        file,
      })
    }
    out.sort((left, right) => right.modifiedAt.localeCompare(left.modifiedAt))
    return out
  }, [retain, tasks, listing])

  const counts = React.useMemo(() => {
    const base: Record<'all' | Source, number> = { all: entries.length, retainpdf: 0, local: 0, folder: 0 }
    for (const entry of entries) base[entry.source] += 1
    return base
  }, [entries])

  const shown = React.useMemo(() => {
    const needle = query.trim().toLowerCase()
    return entries.filter((entry) => {
      if (filter !== 'all' && entry.source !== filter) return false
      if (needle.length === 0) return true
      return entry.title.toLowerCase().includes(needle) || (entry.subtitle ?? '').toLowerCase().includes(needle)
    })
  }, [entries, filter, query])

  const addFolder = React.useCallback(
    async (path: string) => {
      const value = path.trim()
      if (value.length === 0) return
      setBusy(true)
      setNote(null)
      try {
        const next = await api.library.add(value)
        setListing(next)
        setAddingPath(null)
        setFilter('folder')
        setNote(`已添加目录：${value}`)
      } catch (error) {
        setNote(error instanceof Error ? error.message : String(error))
      } finally {
        setBusy(false)
      }
    },
    [api],
  )

  const removeFolder = React.useCallback(
    async (path: string) => {
      setBusy(true)
      setNote(null)
      try {
        setListing(await api.library.remove(path))
      } catch (error) {
        setNote(error instanceof Error ? error.message : String(error))
      } finally {
        setBusy(false)
      }
    },
    [api],
  )

  const pickFolder = React.useCallback(async () => {
    setNote(null)
    try {
      const picked = await api.paper.pickFolder()
      if (picked !== null) await addFolder(picked)
    } catch (error) {
      setNote(error instanceof Error ? error.message : String(error))
    }
  }, [addFolder, api])

  const openEntry = React.useCallback((entry: Entry) => {
    if (entry.source === 'local' && entry.task.stage !== 'done') {
      setNote(`「${entry.title}」还没翻完（${STAGE_TEXT[entry.task.stage]}），完成后才能读`)
      return
    }
    setOpen(entry)
  }, [])

  // ── 阅读态 ──

  if (open !== null) {
    if (open.source === 'retainpdf') return <RetainReader page={open.page} api={api.retain} onBack={() => setOpen(null)} />
    if (open.source === 'local') return <LocalReader task={open.task} api={api.paper} onBack={() => setOpen(null)} />
    return (
      <FileReader
        name={open.file.name}
        load={() => api.paper.readPdf(open.file.path)}
        onBack={() => setOpen(null)}
      />
    )
  }

  // ── 列表态 ──

  const segments: Array<{ id: 'all' | Source; label: string; count: number }> = [
    { id: 'all', label: '全部', count: counts.all },
    { id: 'local', label: SOURCE_LABEL.local, count: counts.local },
    { id: 'folder', label: SOURCE_LABEL.folder, count: counts.folder },
    { id: 'retainpdf', label: SOURCE_LABEL.retainpdf, count: counts.retainpdf },
  ]

  return (
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      <div style={{ flexShrink: 0, padding: '12px 16px 0' }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginBottom: 8 }}>
          <h2 style={{ fontSize: 15, margin: 0 }}>译文库</h2>
          <span style={muted}>{loading ? '读取中…' : `${entries.length} 份`}</span>
          <span style={{ flex: 1 }} />
          <button type="button" style={toolbarButton} onClick={reload} disabled={loading}>
            刷新
          </button>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8, flexWrap: 'wrap' }}>
          <Segmented value={filter} items={segments} onChange={setFilter} />
        </div>
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="搜标题、原题或路径"
          style={{
            width: '100%',
            boxSizing: 'border-box',
            borderRadius: 8,
            border: '1px solid rgba(127,127,127,0.4)',
            background: 'transparent',
            color: 'inherit',
            padding: '5px 10px',
            fontSize: 12,
            outline: 'none',
            marginBottom: 8,
          }}
        />
        {(filter === 'all' || filter === 'folder') && (
          <div style={{ marginBottom: 8 }}>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              {(listing?.folders ?? []).map((folder) => (
                <span
                  key={folder.path}
                  title={folder.path}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    maxWidth: '100%',
                    border: '1px solid rgba(127,127,127,0.35)',
                    borderRadius: 6,
                    padding: '1px 6px',
                    fontSize: 10.5,
                  }}
                >
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{folder.path}</span>
                  <span
                    onClick={() => void removeFolder(folder.path)}
                    title="从译文库移除（不删磁盘文件）"
                    style={{ cursor: 'pointer', opacity: 0.6 }}
                  >
                    ✕
                  </span>
                </span>
              ))}
              {addingPath === null ? (
                <button type="button" style={toolbarButton} onClick={() => setAddingPath('')} disabled={busy}>
                  ＋ 添加目录
                </button>
              ) : null}
              {api.paper.canPickFolder() && addingPath === null ? (
                <button type="button" style={toolbarButton} onClick={() => void pickFolder()} disabled={busy}>
                  选目录
                </button>
              ) : null}
            </div>
            {addingPath !== null && (
              <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                <input
                  autoFocus
                  value={addingPath}
                  onChange={(event) => setAddingPath(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') void addFolder(addingPath)
                    if (event.key === 'Escape') setAddingPath(null)
                  }}
                  placeholder="粘贴目录绝对路径，回车确认"
                  style={{
                    flex: 1,
                    minWidth: 0,
                    borderRadius: 6,
                    border: '1px solid rgba(127,127,127,0.4)',
                    background: 'transparent',
                    color: 'inherit',
                    padding: '3px 8px',
                    fontSize: 11.5,
                    outline: 'none',
                  }}
                />
                <button type="button" style={toolbarButton} onClick={() => void addFolder(addingPath)} disabled={busy}>
                  添加
                </button>
                <button type="button" style={toolbarButton} onClick={() => setAddingPath(null)}>
                  取消
                </button>
              </div>
            )}
            {(listing?.problems ?? []).map((problem) => (
              <div key={problem.folder} style={{ ...muted, color: '#c25e5e', marginTop: 4 }}>
                {problem.message}
              </div>
            ))}
          </div>
        )}
        {(note !== null || failed !== null) && (
          <div style={{ fontSize: 11, marginBottom: 6, color: failed !== null ? '#c25e5e' : 'inherit', opacity: failed !== null ? 1 : 0.75, wordBreak: 'break-all' }}>
            {failed ?? note}
          </div>
        )}
      </div>

      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '0 16px 12px' }}>
        {loading && entries.length === 0 && <div style={{ ...muted, padding: '8px 0' }}>正在读取译文库…</div>}
        {!loading && shown.length === 0 && (
          <div style={{ ...muted, padding: '8px 0' }}>
            {filter === 'retainpdf'
              ? retain !== null && retain.kind === 'not-found'
                ? `没找到 RetainPDF 数据目录（找过：${retain.searched.slice(0, 3).join('、')}）。装好 RetainPDF 并翻过一本书后这里会列出译文。`
                : 'RetainPDF 里还没有已翻译的书。'
              : filter === 'local'
                ? '本机还没有翻译记录。在「文章」页添加文件夹并发起翻译，翻好的文章会自动出现在这里。'
                : filter === 'folder'
                  ? '还没有添加目录。用上面的「添加目录」把第三方工具翻好的 PDF 目录挂进来。'
                  : '译文库是空的：RetainPDF 没有成品、本机没翻过、也没添加目录。'}
          </div>
        )}
        {shown.map((entry) => (
          <div
            key={entry.key}
            onClick={() => openEntry(entry)}
            title={entry.subtitle ?? entry.title}
            style={{
              display: 'flex',
              gap: 8,
              alignItems: 'baseline',
              padding: '7px 8px',
              borderRadius: 8,
              cursor: 'pointer',
              borderBottom: '1px solid rgba(127,127,127,0.14)',
            }}
          >
            <span
              style={{
                flexShrink: 0,
                fontSize: 9.5,
                color: SOURCE_COLOR[entry.source],
                border: `1px solid ${SOURCE_COLOR[entry.source]}`,
                borderRadius: 4,
                padding: '0 4px',
                opacity: entry.source === 'local' && entry.task.stage !== 'done' ? 0.5 : 1,
              }}
            >
              {SOURCE_LABEL[entry.source]}
            </span>
            <span style={{ flex: 1, minWidth: 0, fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {entry.title}
            </span>
            <span style={{ ...muted, flexShrink: 0, fontSize: 10.5 }}>{entry.meta}</span>
            <span style={{ ...muted, flexShrink: 0, fontSize: 10.5 }}>{bytesLabel(entry.bytes)}</span>
            <span style={{ ...muted, flexShrink: 0, fontSize: 10.5 }}>{dayLabel(entry.modifiedAt)}</span>
          </div>
        ))}
      </div>
    </div>
  )
}
