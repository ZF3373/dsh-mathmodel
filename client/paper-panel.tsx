/*
 * 「文章」页：选文件夹 → 浏览 PDF → 发起翻译 → 读译文。
 *
 * 与相邻的「译文」页的区别，一句话：
 *   译文页 = 只读 RetainPDF 已经翻好的成品（别人翻的）
 *   文章页 = 自己选文件夹、自己发起翻译（这里翻的）
 * 两者数据源、存储位置、代码路径完全分开，互不依赖——沿用原有查看路径这个约束就是靠
 * 「新开一页、不碰 RetainPanel」落实的。
 *
 * 译文渲染复用两件现成的东西：
 *   1. PdfReader（pdf.js 自绘，没有 Chromium 那圈黑框）
 *   2. 公式块原样显示（LaTeX 文本），文字块显示译文——所以公式永远不会乱码。
 */
import * as React from 'react'
import { PdfReader, type PdfJsLib } from './pdf-reader.js'
import { PDFJS_LIB, PDFJS_WORKER_GZIP_BASE64 } from './pdfjs-asset.js'

/** 宿主 src/paper/folder.ts 的返回结构。 */
export type PaperFileEntry = {
  path: string
  name: string
  bytes: number
  modifiedAt: string
}

export type FolderListing = {
  path: string
  files: PaperFileEntry[]
  totalFiles: number
  subdirectories: number
}

/** 宿主 src/paper/tasks.ts 的任务结构。 */
export type PaperTaskStage = 'pending' | 'ocr' | 'translate' | 'done' | 'failed'

export type PaperTask = {
  id: string
  path: string
  name: string
  bytes: number
  stage: PaperTaskStage
  progress: number
  detail: string
  createdAt: string
  updatedAt: string
  targetLanguage: string
  stats?: { pages: number; blocks: number; translated: number; formulas: number }
  message?: string
  warnings?: string[]
}

export type PaperConfig = {
  paddleTokenSet: boolean
  paddleBaseUrl: string
  paddleModel: string
  targetLanguage: 'zh' | 'en'
  provider: string
  model: string
  reasoningEffort: string
  blockBatchSize: number
  translateConcurrency: number
  glossary: string
  instructions: string
  lastFolder: string
  /** 「文章」页添加过的文件夹清单（可加多个，chips 切换；宿主写 paper-translate.json）。 */
  folders: string[]
}

/** 译文块：公式保留 LaTeX，文字是译文。 */
export type ResultBlock =
  | { kind: 'formula'; latex: string; untranslated: true }
  | { kind: 'text'; source: string; translated: string; subType: string }
  | { kind: 'image'; caption: string }

export type ResultPage = { page: number; blocks: ResultBlock[] }
export type PaperResult = { task: PaperTask; pages: ResultPage[] }

export type PaperApi = {
  loadFolder: (path: string, signal?: AbortSignal) => Promise<FolderListing>
  readConfig: () => Promise<PaperConfig>
  writeConfig: (patch: Partial<PaperConfig> & { paddleToken?: string }) => Promise<PaperConfig>
  probeToken: (token?: string, baseUrl?: string) => Promise<{ ok: boolean; message: string }>
  listTasks: () => Promise<PaperTask[]>
  readResult: (id: string) => Promise<PaperResult | null>
  deleteTask: (id: string) => Promise<void>
  translate: (path: string, signal?: AbortSignal) => Promise<PaperTask>
  /** 打开系统原生目录选择框；宿主不支持或用户取消时返回 null。 */
  pickFolder: () => Promise<string | null>
  /** 宿主是否提供原生目录选择器；false 时面板给出「手填路径」入口。 */
  canPickFolder: () => boolean
  readPdf: (path: string) => Promise<Uint8Array | null>
}

const STAGE_LABEL: Record<PaperTaskStage, string> = {
  pending: '排队中',
  ocr: '识别版面',
  translate: '翻译中',
  done: '已完成',
  failed: '失败',
}

function sizeLabel(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`
  return `${String(bytes)} B`
}

function basenameOf(path: string): string {
  const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  return cut === -1 ? path : path.slice(cut + 1)
}

/** 文件夹去重比较：去掉尾分隔符后忽略大小写（Windows 路径大小写不敏感，其它平台多容错无害）。 */
function sameFolder(left: string, right: string): boolean {
  return left.replace(/[\\/]+$/, '').toLowerCase() === right.replace(/[\\/]+$/, '').toLowerCase()
}

/** 公式块：等宽字体原样显示，给一个底纹表示「这段没被改动」。 */
function FormulaBlockView({ latex }: { latex: string }) {
  // 去掉 $$ 包裹再显示，省得满屏美元符号。
  const cleaned = latex.replace(/^\s*\$\$?/, '').replace(/\$\$?\s*$/, '').trim()
  return (
    <div
      style={{
        margin: '4px 0',
        padding: '6px 8px',
        borderRadius: 4,
        background: 'rgba(127,127,127,0.1)',
        borderLeft: '3px solid rgba(127,127,127,0.35)',
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
        fontSize: 11,
        lineHeight: 1.5,
        whiteSpace: 'pre-wrap',
        wordBreak: 'break-word',
        opacity: 0.9,
      }}
      title="公式原样保留（未翻译）"
    >
      {cleaned}
    </div>
  )
}

/** 一对译文块：显示译文，原文可展开对照。 */
function TextBlockView({ block }: { block: Extract<ResultBlock, { kind: 'text' }> }) {
  const [showSource, setShowSource] = React.useState(false)
  const isHeading = block.subType === 'title' || block.subType === 'doc_title'
  const changed = block.translated !== block.source
  return (
    <div style={{ margin: '4px 0' }}>
      <div
        style={{
          fontSize: isHeading ? 14 : 12.5,
          fontWeight: isHeading ? 600 : 400,
          lineHeight: 1.62,
          wordBreak: 'break-word',
        }}
      >
        {block.translated}
      </div>
      {changed && (
        <div
          onClick={() => setShowSource((previous) => !previous)}
          style={{ cursor: 'pointer', fontSize: 10, opacity: 0.5, marginTop: 1 }}
        >
          {showSource ? '收起原文' : '原文'}
        </div>
      )}
      {showSource && (
        <div style={{ fontSize: 11, opacity: 0.6, lineHeight: 1.5, marginTop: 2, wordBreak: 'break-word' }}>
          {block.source}
        </div>
      )}
    </div>
  )
}

function TaskRow({ task, onOpen, onDelete }: { task: PaperTask; onOpen: () => void; onDelete: () => void }) {
  const done = task.stage === 'done'
  const failed = task.stage === 'failed'
  return (
    <div style={{ padding: '6px 0', borderTop: '1px solid rgba(127,127,127,0.12)' }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
        <span
          onClick={done ? onOpen : undefined}
          style={{
            flex: 1,
            minWidth: 0,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            cursor: done ? 'pointer' : 'default',
            fontWeight: done ? 500 : 400,
          }}
          title={task.path}
        >
          {task.name}
        </span>
        <span style={{ fontSize: 10.5, whiteSpace: 'nowrap', opacity: 0.7, color: failed ? '#c25e5e' : 'inherit' }}>
          {STAGE_LABEL[task.stage]}
        </span>
        <span onClick={onDelete} title="删除这条记录（不动源文件）" style={{ cursor: 'pointer', fontSize: 10.5, opacity: 0.45 }}>
          删除
        </span>
      </div>
      <div style={{ fontSize: 10.5, opacity: 0.6, marginTop: 2 }}>{task.detail}</div>
      {!done && !failed && (
        <div style={{ height: 3, borderRadius: 2, background: 'rgba(127,127,127,0.2)', marginTop: 4, overflow: 'hidden' }}>
          <div style={{ width: `${String(Math.round(task.progress * 100))}%`, height: '100%', background: 'rgba(127,127,127,0.7)' }} />
        </div>
      )}
      {task.stats !== undefined && (
        <div style={{ fontSize: 10.5, opacity: 0.55, marginTop: 2 }}>
          {task.stats.pages} 页 · {task.stats.blocks} 块 · 已译 {task.stats.translated} 段 · 公式 {task.stats.formulas} 个保持原样
        </div>
      )}
      {done && (
        <div style={{ fontSize: 10.5, opacity: 0.5, marginTop: 2 }}>已自动存入「译文库」，在该页随时打开</div>
      )}
      {task.message !== undefined && (
        <div style={{ fontSize: 10.5, color: failed ? '#c25e5e' : '#d4a017', marginTop: 2 }}>{task.message}</div>
      )}
    </div>
  )
}

/** 翻译结果阅读态：一页一页往下排，公式原样、文字译文。 */
export function ResultView({ result, onBack, backLabel = '文章' }: { result: PaperResult; onBack: () => void; backLabel?: string }) {
  const { task, pages } = result
  return (
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '8px 12px 6px', flexShrink: 0, minWidth: 0 }}>
        <span onClick={onBack} style={{ cursor: 'pointer', opacity: 0.75, fontSize: 11.5, whiteSpace: 'nowrap' }}>
          ‹ {backLabel}
        </span>
        <span
          style={{ flex: 1, minWidth: 0, fontSize: 12.5, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
          title={task.path}
        >
          {task.name}
        </span>
        <span style={{ fontSize: 10.5, opacity: 0.6, whiteSpace: 'nowrap' }}>
          {task.targetLanguage === 'zh' ? '中文' : '英文'}
        </span>
      </div>
      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '0 12px 14px' }}>
        {task.warnings !== undefined && task.warnings.length > 0 && (
          <div style={{ fontSize: 10.5, color: '#d4a017', marginBottom: 8, lineHeight: 1.5 }}>
            {task.warnings.slice(0, 5).map((warning, index) => <div key={index}>· {warning}</div>)}
            {task.warnings.length > 5 && <div>…还有 {task.warnings.length - 5} 条</div>}
          </div>
        )}
        {pages.map((page) => (
          <div key={page.page} style={{ marginBottom: 14 }}>
            <div style={{ fontSize: 10, opacity: 0.4, marginBottom: 2 }}>第 {page.page} 页</div>
            {page.blocks.map((block, index) => {
              if (block.kind === 'formula') return <FormulaBlockView key={index} latex={block.latex} />
              if (block.kind === 'image') return null
              return <TextBlockView key={index} block={block} />
            })}
          </div>
        ))}
        {pages.length === 0 && <div style={{ padding: 16, opacity: 0.6, fontSize: 12 }}>这份结果里没有内容。</div>}
      </div>
    </div>
  )
}

/** 设置面板：翻译选项。改动即时保存（宿主写插件目录 JSON），下次发起翻译就用新值。 */
function SettingsPanel({
  config,
  api,
  onSaved,
  onClose,
}: {
  config: PaperConfig
  api: PaperApi
  onSaved: (next: PaperConfig) => void
  onClose: () => void
}) {
  const [draft, setDraft] = React.useState(config)
  const [token, setToken] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [note, setNote] = React.useState<string | null>(null)

  const field: React.CSSProperties = {
    width: '100%',
    boxSizing: 'border-box',
    borderRadius: 6,
    border: '1px solid rgba(127,127,127,0.4)',
    background: 'transparent',
    color: 'inherit',
    padding: '4px 8px',
    fontSize: 11.5,
    outline: 'none',
  }
  const labelStyle: React.CSSProperties = { fontSize: 10.5, opacity: 0.65, marginBottom: 2, display: 'block' }
  const rowStyle: React.CSSProperties = { marginBottom: 10 }

  const save = async () => {
    setBusy(true)
    setNote(null)
    try {
      const patch: Partial<PaperConfig> & { paddleToken?: string } = {
        paddleBaseUrl: draft.paddleBaseUrl,
        paddleModel: draft.paddleModel,
        targetLanguage: draft.targetLanguage,
        provider: draft.provider,
        model: draft.model,
        reasoningEffort: draft.reasoningEffort,
        blockBatchSize: draft.blockBatchSize,
        translateConcurrency: draft.translateConcurrency,
        glossary: draft.glossary,
        instructions: draft.instructions,
      }
      if (token.length > 0) patch.paddleToken = token
      const next = await api.writeConfig(patch)
      onSaved(next)
      setToken('')
      setNote('已保存')
    } catch (error) {
      setNote(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  const probe = async () => {
    setBusy(true)
    setNote(null)
    try {
      const result = await api.probeToken(token.length > 0 ? token : undefined, draft.paddleBaseUrl)
      setNote(result.message)
    } catch (error) {
      setNote(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '8px 12px 14px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
        <strong style={{ fontSize: 13 }}>翻译设置</strong>
        <span style={{ flex: 1 }} />
        <ActionButton label="关闭" small onClick={onClose} />
      </div>

      <div style={rowStyle}>
        <label style={labelStyle}>PaddleOCR token（{config.paddleTokenSet ? '已配置' : '未配置'}）</label>
        <input
          type="password"
          value={token}
          onChange={(event) => setToken(event.target.value)}
          placeholder={config.paddleTokenSet ? '已保存，留空表示不修改' : '粘贴你的 PaddleOCR token'}
          style={field}
        />
        <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
          <ActionButton label="测试连接" small onClick={probe} busy={busy} />
          <span style={{ fontSize: 10.5, opacity: 0.6, alignSelf: 'center' }}>在 PaddleOCR 控制台创建访问令牌</span>
        </div>
      </div>

      <div style={rowStyle}>
        <label style={labelStyle}>OCR 服务地址</label>
        <input value={draft.paddleBaseUrl} onChange={(event) => setDraft({ ...draft, paddleBaseUrl: event.target.value })} style={field} />
      </div>

      <div style={rowStyle}>
        <label style={labelStyle}>OCR 模型（要能识别公式）</label>
        <input value={draft.paddleModel} onChange={(event) => setDraft({ ...draft, paddleModel: event.target.value })} style={field} />
      </div>

      <div style={rowStyle}>
        <label style={labelStyle}>译成</label>
        <select
          value={draft.targetLanguage}
          onChange={(event) => setDraft({ ...draft, targetLanguage: event.target.value === 'en' ? 'en' : 'zh' })}
          style={field}
        >
          <option value="zh">中文</option>
          <option value="en">英文</option>
        </select>
      </div>

      <div style={rowStyle}>
        <label style={labelStyle}>翻译模型（留空跟随 DSH 当前模型）</label>
        <div style={{ display: 'flex', gap: 6 }}>
          <input
            value={draft.provider}
            onChange={(event) => setDraft({ ...draft, provider: event.target.value })}
            placeholder="provider"
            style={{ ...field, flex: 1 }}
          />
          <input
            value={draft.model}
            onChange={(event) => setDraft({ ...draft, model: event.target.value })}
            placeholder="model"
            style={{ ...field, flex: 1 }}
          />
        </div>
      </div>

      <div style={rowStyle}>
        <label style={labelStyle}>每批翻多少段（{draft.blockBatchSize}）</label>
        <input
          type="range"
          min={4}
          max={40}
          value={draft.blockBatchSize}
          onChange={(event) => setDraft({ ...draft, blockBatchSize: Number(event.target.value) })}
          style={{ width: '100%' }}
        />
      </div>

      <div style={rowStyle}>
        <label style={labelStyle}>并行批次（{draft.translateConcurrency}）</label>
        <input
          type="range"
          min={1}
          max={4}
          value={draft.translateConcurrency}
          onChange={(event) => setDraft({ ...draft, translateConcurrency: Number(event.target.value) })}
          style={{ width: '100%' }}
        />
      </div>

      <div style={rowStyle}>
        <label style={labelStyle}>术语表（原文=译法，一行一条）</label>
        <textarea
          value={draft.glossary}
          onChange={(event) => setDraft({ ...draft, glossary: event.target.value })}
          rows={4}
          placeholder={'particle swarm optimization=粒子群优化\nbelief space=信念空间'}
          style={{ ...field, resize: 'vertical', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}
        />
      </div>

      <div style={rowStyle}>
        <label style={labelStyle}>额外要求（会拼进提示词）</label>
        <textarea
          value={draft.instructions}
          onChange={(event) => setDraft({ ...draft, instructions: event.target.value })}
          rows={3}
          placeholder="例如：保留专业术语的英文缩写；语气正式"
          style={{ ...field, resize: 'vertical' }}
        />
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <ActionButton label="保存" primary small onClick={save} busy={busy} />
        {note !== null && <span style={{ fontSize: 10.5, opacity: 0.7 }}>{note}</span>}
      </div>
      <div style={{ fontSize: 10, opacity: 0.5, marginTop: 10, lineHeight: 1.5 }}>
        配置保存在插件数据目录的 paper-translate.json，点保存后立刻生效，下一次发起翻译就用新设置。
      </div>
    </div>
  )
}

type View = { kind: 'list' } | { kind: 'settings' } | { kind: 'result'; result: PaperResult }

export function PaperPanel({ api }: { api: PaperApi }) {
  const [folder, setFolder] = React.useState<FolderListing | null>(null)
  const [folderError, setFolderError] = React.useState<string | null>(null)
  const [config, setConfig] = React.useState<PaperConfig | null>(null)
  const [tasks, setTasks] = React.useState<PaperTask[]>([])
  const [view, setView] = React.useState<View>({ kind: 'list' })
  const [busy, setBusy] = React.useState(false)
  const [translating, setTranslating] = React.useState<string | null>(null)
  /** 正在后台跑的任务：用来在轮询到终态时自动打开结果。 */
  const [pendingId, setPendingId] = React.useState<string | null>(null)
  const [pendingPath, setPendingPath] = React.useState<string | null>(null)
  const [note, setNote] = React.useState<string | null>(null)
  /** 单个 PDF 预览（未翻译时也能看原文）。 */
  const [preview, setPreview] = React.useState<{ name: string; bytes: Uint8Array } | null>(null)
  /** 手填路径：宿主没有原生目录选择器时（纯 Web 部署）用这条路径进来。 */
  const [manualPath, setManualPath] = React.useState('')
  const [manualOpen, setManualOpen] = React.useState(false)

  const refreshTasks = React.useCallback(() => {
    api.listTasks().then(setTasks).catch(() => undefined)
  }, [api])

  React.useEffect(() => {
    api.readConfig().then((next) => {
      setConfig(next)
      // 上次用过哪个文件夹就直接打开，省一次手动选择。
      if (next.lastFolder.length > 0) {
        api.loadFolder(next.lastFolder).then(setFolder).catch(() => undefined)
      }
    }).catch(() => undefined)
    refreshTasks()
  }, [api, refreshTasks])

  // 有任务在跑时轮询进度（宿主把状态写进 task.json，这里只读）。
  React.useEffect(() => {
    if (!tasks.some((task) => task.stage === 'ocr' || task.stage === 'translate' || task.stage === 'pending')) return undefined
    const timer = setTimeout(refreshTasks, 1500)
    return () => clearTimeout(timer)
  }, [tasks, refreshTasks])

  // 后台任务跑完了：自动打开译文，或把失败原因摆出来。
  React.useEffect(() => {
    if (pendingId === null) return
    const task = tasks.find((item) => item.id === pendingId)
    if (task === undefined) {
      // 任务记录还没落盘：再等一轮。
      const timer = setTimeout(refreshTasks, 1200)
      return () => clearTimeout(timer)
    }
    if (task.stage === 'done') {
      setPendingId(null)
      setTranslating(null)
      setPendingPath(null)
      api.readResult(task.id)
        .then((result) => { if (result !== null) setView({ kind: 'result', result }) })
        .catch(() => undefined)
      return undefined
    }
    if (task.stage === 'failed') {
      setPendingId(null)
      setTranslating(null)
      setPendingPath(null)
      setNote(task.message ?? '翻译失败')
      return undefined
    }
    return undefined
  }, [pendingId, tasks, api, refreshTasks])

  const openFolder = React.useCallback(async (path?: string) => {
    setBusy(true)
    setFolderError(null)
    setNote(null)
    try {
      let picked = path
      if (picked === undefined) {
        // 宿主没有原生选择器：不要静默什么都不做，直接摊开手填入口。
        if (!api.canPickFolder()) {
          setManualOpen(true)
          return
        }
        const chosen = await api.pickFolder()
        // 用户点了取消：什么都不做，但也不是错误。
        if (chosen === null) return
        picked = chosen
      }
      const listing = await api.loadFolder(picked)
      setFolder(listing)
      setManualOpen(false)
      // 0.20.0 起选过的目录留在清单里（chips 切换），不再互相顶掉：
      // 新路径去重后追加，当前打开的记进 lastFolder。
      const known = config?.folders ?? []
      const folders = known.some((row) => sameFolder(row, listing.path)) ? known : [...known, listing.path]
      await api.writeConfig({ folders, lastFolder: listing.path }).then(setConfig).catch(() => undefined)
    } catch (error) {
      setFolder(null)
      setFolderError(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }, [api, config])

  /**
   * 从清单移除一个文件夹：只改配置里的清单，不动磁盘文件。
   * 移除的是当前打开的目录时，列表视图清空、lastFolder 一并清掉。
   */
  const removeFolder = React.useCallback(async (path: string) => {
    const known = config?.folders ?? []
    const folders = known.filter((row) => !sameFolder(row, path))
    const wasActive = folder !== null && sameFolder(folder.path, path)
    if (wasActive) setFolder(null)
    await api.writeConfig(wasActive ? { folders, lastFolder: '' } : { folders }).then(setConfig).catch(() => undefined)
  }, [api, config, folder])

  /**
   * 发起翻译。
   *
   * 宿主那边是「立刻返回 + 后台跑」，所以这里不能等它翻完：发起后把页面切到
   * 「翻译中」状态，靠 refreshTasks 轮询进度，翻完了再自动打开译文。
   */
  const startTranslate = React.useCallback(async (path: string) => {
    setTranslating(path)
    setNote(null)
    try {
      const task = await api.translate(path)
      refreshTasks()
      if (task.stage === 'failed') {
        setNote(task.message ?? '翻译失败')
        setTranslating(null)
        return
      }
      // 已经有结果（重翻缓存命中）就直接打开。
      if (task.stage === 'done') {
        const result = await api.readResult(task.id)
        if (result !== null) setView({ kind: 'result', result })
        setTranslating(null)
        return
      }
      // 否则交给轮询：下面那个 effect 会在任务结束时自动打开。
      setPendingId(task.id)
      setPendingPath(path)
    } catch (error) {
      setNote(error instanceof Error ? error.message : String(error))
      setTranslating(null)
    }
  }, [api, refreshTasks])

  const openTask = React.useCallback(async (task: PaperTask) => {
    try {
      const result = await api.readResult(task.id)
      if (result === null) setNote('这条任务的译文已不存在')
      else setView({ kind: 'result', result })
    } catch (error) {
      setNote(error instanceof Error ? error.message : String(error))
    }
  }, [api])

  if (view.kind === 'settings' && config !== null) {
    return (
      <SettingsPanel
        config={config}
        api={api}
        onSaved={(next) => {
          setConfig(next)
          setView({ kind: 'list' })
        }}
        onClose={() => setView({ kind: 'list' })}
      />
    )
  }
  if (view.kind === 'result') {
    return <ResultView result={view.result} onBack={() => setView({ kind: 'list' })} />
  }

  if (preview !== null) {
    return (
      <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', padding: '0 8px 8px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '8px 4px 6px', flexShrink: 0 }}>
          <span onClick={() => setPreview(null)} style={{ cursor: 'pointer', opacity: 0.75, fontSize: 11.5, whiteSpace: 'nowrap' }}>
            ‹ 文章
          </span>
          <span style={{ flex: 1, minWidth: 0, fontSize: 12.5, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {preview.name}
          </span>
        </div>
        <PdfReader
          key={preview.name}
          bytes={preview.bytes}
          name={preview.name}
          lib={PDFJS_LIB as unknown as PdfJsLib}
          workerGzipBase64={PDFJS_WORKER_GZIP_BASE64}
        />
      </div>
    )
  }

  const tokenReady = config?.paddleTokenSet === true
  const buttonStyle = (primary: boolean): React.CSSProperties => ({
    border: 'none',
    borderRadius: 6,
    padding: '3px 10px',
    fontSize: 11,
    cursor: 'pointer',
    background: primary ? 'rgba(127,127,127,0.28)' : 'rgba(127,127,127,0.14)',
    color: 'inherit',
    fontWeight: primary ? 600 : 400,
    whiteSpace: 'nowrap',
  })

  return (
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      <div style={{ flexShrink: 0, padding: '10px 12px 0' }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginBottom: 8 }}>
          <h2 style={{ fontSize: 14, margin: 0 }}>文章</h2>
          <span style={{ fontSize: 10.5, opacity: 0.6 }}>
            {folder === null ? '选一个文件夹' : `${String(folder.files.length)} 篇 PDF`}
          </span>
          <span style={{ flex: 1 }} />
          <button type="button" onClick={() => setView({ kind: 'settings' })} style={buttonStyle(false)}>设置</button>
          <button type="button" onClick={() => void openFolder()} style={{ ...buttonStyle(true), marginLeft: 4 }} disabled={busy}>
            {busy ? '读取中…' : '添加文件夹'}
          </button>
        </div>
        {note !== null && (
          <div style={{ fontSize: 11, color: '#c25e5e', marginBottom: 6, lineHeight: 1.5 }}>{note}</div>
        )}
        {!tokenReady && (
          <div style={{ fontSize: 10.5, opacity: 0.65, marginBottom: 6, lineHeight: 1.5 }}>
            还没有配置 PaddleOCR token，
            <span onClick={() => setView({ kind: 'settings' })} style={{ cursor: 'pointer', textDecoration: 'underline' }}>先去设置</span>
            才能发起翻译。
          </div>
        )}
        {folderError !== null && (
          <div style={{ fontSize: 11, color: '#c25e5e', marginBottom: 6, lineHeight: 1.5 }}>{folderError}</div>
        )}
        {manualOpen && (
          <div style={{ marginBottom: 8 }}>
            <div style={{ fontSize: 10.5, opacity: 0.65, marginBottom: 3 }}>
              {api.canPickFolder() ? '直接填文件夹路径：' : '这个环境没有系统目录选择框，请直接填入文件夹的完整路径：'}
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <input
                value={manualPath}
                onChange={(event) => setManualPath(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && manualPath.trim().length > 0) void openFolder(manualPath.trim())
                }}
                placeholder={'例如 D:\\papers 或 /home/me/papers'}
                style={{
                  flex: 1,
                  minWidth: 0,
                  boxSizing: 'border-box',
                  borderRadius: 6,
                  border: '1px solid rgba(127,127,127,0.4)',
                  background: 'transparent',
                  color: 'inherit',
                  padding: '3px 8px',
                  fontSize: 11,
                  outline: 'none',
                }}
              />
              <button
                type="button"
                disabled={busy || manualPath.trim().length === 0}
                onClick={() => void openFolder(manualPath.trim())}
                style={{ ...buttonStyle(true), opacity: busy || manualPath.trim().length === 0 ? 0.45 : 1 }}
              >
                打开
              </button>
            </div>
          </div>
        )}
        {(config?.folders.length ?? 0) > 0 && (
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 6 }}>
            {(config?.folders ?? []).map((row) => {
              const active = folder !== null && sameFolder(folder.path, row)
              return (
                <span
                  key={row}
                  title={active ? `${row}（当前）` : `打开 ${row}`}
                  onClick={() => {
                    if (!active) void openFolder(row)
                  }}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    maxWidth: '100%',
                    border: `1px solid ${active ? 'rgba(127,127,127,0.75)' : 'rgba(127,127,127,0.35)'}`,
                    borderRadius: 6,
                    padding: '1px 6px',
                    fontSize: 10.5,
                    cursor: active ? 'default' : 'pointer',
                    background: active ? 'rgba(127,127,127,0.18)' : 'transparent',
                    fontWeight: active ? 600 : 400,
                  }}
                >
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{basenameOf(row)}</span>
                  <span
                    onClick={(event) => {
                      event.stopPropagation()
                      void removeFolder(row)
                    }}
                    title="从清单移除（不删磁盘文件）"
                    style={{ cursor: 'pointer', opacity: 0.6 }}
                  >
                    ✕
                  </span>
                </span>
              )
            })}
          </div>
        )}
        {folder !== null && (
          <div style={{ fontSize: 10, opacity: 0.45, marginBottom: 6, wordBreak: 'break-all' }} title={folder.path}>{folder.path}</div>
        )}
      </div>

      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '0 12px 14px' }}>
        {folder === null && folderError === null && (
          <p style={{ fontSize: 11.5, opacity: 0.6, margin: '8px 0' }}>
            点「添加文件夹」挑一个放论文的目录，里面的 PDF 会列在这里，选中就能翻译。加过的目录留在上方 chips 里，随时切换。
          </p>
        )}
        {folder !== null && folder.files.length === 0 && (
          <p style={{ fontSize: 11.5, opacity: 0.6, margin: '8px 0', lineHeight: 1.6 }}>
            {folder.totalFiles === 0
              ? '这个文件夹是空的。'
              : `这个文件夹里有 ${String(folder.totalFiles)} 个文件，但没有 PDF。当前只支持 PDF。`}
            {folder.subdirectories > 0 && `（还有 ${String(folder.subdirectories)} 个子文件夹未展开，可以进去再选）`}
          </p>
        )}
        {folder !== null && folder.files.map((file) => {
          // translating 是「刚点下」的即时反馈，pendingPath 是「后台还在跑」，
          // 两者都要让按钮保持「翻译中」并禁用。
          const running = translating === file.path || pendingPath === file.path
          return (
            <div key={file.path} style={{ padding: '6px 0', borderTop: '1px solid rgba(127,127,127,0.12)' }}>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
                <span
                  onClick={() => {
                    api.readPdf(file.path).then((bytes) => {
                      if (bytes !== null) setPreview({ name: file.name, bytes })
                    }).catch(() => undefined)
                  }}
                  style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', cursor: 'pointer' }}
                  title={file.path}
                >
                  {file.name}
                </span>
                <button
                  type="button"
                  disabled={running || !tokenReady}
                  onClick={() => void startTranslate(file.path)}
                  style={{ ...buttonStyle(true), opacity: running || !tokenReady ? 0.45 : 1 }}
                >
                  {running ? '翻译中…' : '翻译'}
                </button>
              </div>
              <div style={{ fontSize: 10.5, opacity: 0.55, marginTop: 2 }}>
                {sizeLabel(file.bytes)} · {file.modifiedAt.slice(0, 10)}
              </div>
            </div>
          )
        })}

        {tasks.length > 0 && (
          <div style={{ marginTop: 16 }}>
            <div style={{ fontSize: 11, fontWeight: 600, opacity: 0.75, marginBottom: 4 }}>翻译记录</div>
            {tasks.map((task) => (
              <TaskRow
                key={task.id}
                task={task}
                onOpen={() => void openTask(task)}
                onDelete={() => {
                  api.deleteTask(task.id).then(() => refreshTasks()).catch(() => undefined)
                }}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

/** 小按钮：与面板其它位置保持同一套样式。 */
function ActionButton({ label, onClick, small, primary, busy }: {
  label: string
  onClick: () => void
  small?: boolean
  primary?: boolean
  busy?: boolean
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy === true}
      style={{
        border: 'none',
        borderRadius: 6,
        padding: small === true ? '2px 8px' : '4px 12px',
        fontSize: small === true ? 10.5 : 11.5,
        cursor: busy === true ? 'default' : 'pointer',
        background: primary === true ? 'rgba(127,127,127,0.28)' : 'rgba(127,127,127,0.14)',
        color: 'inherit',
        fontWeight: primary === true ? 600 : 400,
        opacity: busy === true ? 0.5 : 1,
        whiteSpace: 'nowrap',
      }}
    >
      {label}
    </button>
  )
}
