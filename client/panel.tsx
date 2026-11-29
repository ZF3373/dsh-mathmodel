/*
 * dsh-mathmodel 的浏览器半侧：「数模论文」右侧栏 tab。
 *
 * 契约（右侧栏 tab 系统，两段注册，与官方 sidebar-browser 同一条公开路径）：
 *   1. 类型 —— ctx.sidebarRightTabs.register({ id, kind, title, guide }) 声明
 *      tab 类型本身、chip 标题与引导页胶囊；
 *   2. 正文 —— ctx.slots.register({ name: 'sidebar.right.pane.tab', key: id })
 *      在同一 id 下给出正文，会话作用域，宿主按会话派发。
 * 打开入口不止一个：右栏引导页的胶囊、侧栏底部按钮（sidebar.footer.action），
 * 以及任何调用 ctx.sidebarRight.openTab('mathmodel') 的地方。
 *
 * 布局：右栏是窄列，默认按容器宽度自适应——宽时文件树与预览并排，
 * 窄时列表与预览二选一（带返回）。面板通过 Remote 直连宿主执行项目操作；
 * AI 只负责可选的解释与建议。
 *
 * 实例状态走本文件内的 createSnapshotStore 而不是 window 事件总线：
 * 事件总线是全局的，同一会话开两个分栏时弹窗会在两处同时出现、提示互相覆盖。
 * 一个 store 管提示（notice）、表单（form）、检查结果（check）与数据版本（revision），
 * 经 slot 的 inject face 以 `hooks` 交给组件，成为 useNotice / useForm / useCheck / useRevision。
 *
 * 为什么不直接用基座模块 @deepseek-ai/dsh-client-store：它确实提供同名的
 * createSnapshotStore，但那是只能从页面模块表里 require 的运行时值，模块一加载就得
 * 解析到它——测试与任何非浏览器环境会直接 ERR_MODULE_NOT_FOUND。这里要的东西
 * 只有「不可变快照 + 订阅」，二十行就够，没必要为一个纯数据结构和基座绑死。
 *
 * 编译见 tsconfig.client.json 与 scripts/build-client.mjs：产物是 lazy-CJS
 * factory，外部依赖 react 由页面基座模块表提供。
 */
import * as React from 'react'
import { callRemote, MATHMODEL_REMOTE, type MathModelGateway } from './remote.js'
import { PdfReader, type PdfJsLib } from './pdf-reader.js'
import { PaperPanel, type FolderListing as PaperListing, type PaperApi, type PaperConfig, type PaperTask } from './paper-panel.js'
import { TranslateLibraryPanel, decodeBase64, type LibraryApi, type LibraryListing, type RetainApi, type RetainPage } from './translate-library.js'
import { bytesLabel } from './format.js'
// 重新导出：这个页与「译文」页并列，测试与探针需要单独挂载它来验证。 */
export { PaperPanel }
/** 渲染验收用：把收件箱卡片单独挂到测试页上，免得为了看它一眼去桩整套 PanelApi。 */
export { IntakeCard }
/** 渲染验收用：译文库三来源列表单独挂载（见 %TEMP%/pdftest/translate.html）。 */
export { TranslateLibraryPanel }
export type { PaperApi as PaperPanelApi, PaperConfig as PaperPanelConfig, PaperTask as PaperPanelTask }
import { PDFJS_LIB, PDFJS_WORKER_GZIP_BASE64 } from './pdfjs-asset.js'
import { FlowPanel } from './flow-editor.js'

/** 客户端服务的最小结构面。字段名以官方客户端为准，缺一律按不可用降级。 */
type SlotsService = {
  inject: (name: string, factory: () => unknown) => unknown
  register: (options: Record<string, unknown>, component: React.ComponentType<unknown>) => unknown
}

/** 右栏 tab 类型注册表（ctx.sidebarRightTabs）：静态声明那一半。 */
type SidebarRightTabsService = {
  register: (definition: {
    id: string
    kind: string
    title: (address: string) => string
    priority?: 'extension' | 'builtin' | 'fallback'
    /** 切 tab、换会话、收起右栏都保留正文（懒挂载：没访问过的不提前渲染）。 */
    keepMounted?: boolean
    guide?: Array<{ id: string; order: number; title: () => string; description?: () => string; icon?: React.ComponentType<{ size?: number }> }>
  }) => unknown
}

/** 右栏导航控制器（ctx.sidebarRight）：本包只用 openTab 一个动作。 */
type SidebarRightService = {
  openTab: (kind: string, options?: Record<string, unknown>) => void
  isExpanded?: () => boolean
}

type SessionSummary = {
  id?: string
  workspaceId?: string
  archived?: boolean
  retainedBy?: { mainView?: number }
}

type SessionsService = { list: { getSnapshot: () => { byId?: Record<string, SessionSummary> } } }

type WorkspacesService = {
  list: {
    getSnapshot: () => {
      items?: Array<{ workspaceId?: string; cwd?: string; path?: string; directory?: string; name?: string }>
    }
  }
  /** 宿主工作区控制器：把选定的目录收编为真实工作区（与宿主选择器同一条路）。 */
  create?: (input: { path: string }) => Promise<{ workspaceId: string }>
}

type WorkspaceEntry = { name?: string; type?: string }

export type WorkspaceFilesGateway = {
  stat: (sessionId: string, path: string, signal?: AbortSignal) => Promise<{ bytes?: number }>
  read: (
    sessionId: string,
    path: string,
    range?: { offset?: number; limit?: number },
    signal?: AbortSignal,
  ) => Promise<{ text?: string; eof?: boolean; bytes?: number }>
  readBytes: (
    sessionId: string,
    path: string,
    options?: { range?: { offset?: number; length?: number }; baseFile?: string },
    signal?: AbortSignal,
  ) => Promise<{ data?: Uint8Array; eof?: boolean; bytes?: number }>
  list: (sessionId: string, path: string, signal?: AbortSignal) => Promise<{ entries?: WorkspaceEntry[] }>
  search: (
    sessionId: string,
    request: { query: string; includeHidden?: boolean; respectGitignore?: boolean; excludedPaths?: string[] },
    signal?: AbortSignal,
  ) => Promise<{ matches?: Array<{ path?: unknown; name?: unknown; type?: unknown }>; truncated?: boolean }>
}

/** DSH 的目录选择 Remote 命名空间（宿主没有桌面实现时不存在）。 */
type DirectoryPickerGateway = { pick?: (signal: AbortSignal) => Promise<{ ok: boolean; value?: string | null; error?: { message?: string } }> }

type RemoteService = MathModelGateway & {
  workspaceFiles?: WorkspaceFilesGateway
  directoryPicker?: DirectoryPickerGateway
}

/** 已绑定 projectDir 的 Remote 调用；新视图的数据源都用它，免得每处重取工作区。 */
type MethodCall = <T>(method: string, args: unknown[]) => Promise<T>

type UiWorkspaceService = {
  startSession: (workspaceId: string | undefined, options?: { prompt?: string; whenDraftExists?: string }) => unknown
  /** 宿主原生目录选择器；纯 Web 等没有桌面选择器的部署里缺省，退回手填路径。 */
  pickDirectory?: () => Promise<string | null>
}

type PanelContext = {
  get: (name: string) => unknown
  /** Cordis 的 effect：注册随插件 fiber 一起回收，插件卸载时自动 dispose。 */
  effect: (callback: () => unknown, label?: string) => unknown
  /** 右栏 tab 正文的会话作用域：宿主派发时给，apply 期没有。 */
  sessionId?: string
  slots: SlotsService
  sessions: SessionsService
  workspaces: WorkspacesService
  remote: RemoteService
  uiWorkspace: UiWorkspaceService
  /** 右栏 tab 类型注册表；宿主没有右栏时缺省，本插件退化为不出现。 */
  sidebarRightTabs?: SidebarRightTabsService
  /** 右栏导航控制器；缺省时面板仍然注册，只是没有侧栏按钮的打开入口。 */
  sidebarRight?: SidebarRightService
}

/** tab 类型 id 与 kind：同一个值，也是 sidebar.right.pane.tab 的派发 key。 */
const TAB_ID = 'mathmodel'
/** 引导页胶囊的排序：排在官方 Files（10）、会话导入（20）之后，与终端同一档。 */
const GUIDE_ORDER = 30
/** 侧栏底部按钮的排序（侧栏自身用 20–39 档给会话/数据类插件）。 */
const FOOTER_ORDER = 30

// ── 项目状态（总览视图） ────────────────────────────────────────────────────

export type ProjectConfig = {
  title?: string
  kind?: string
  contest?: string
  language?: string
  engine?: string
  subProblems?: number
  dirs?: Record<string, string>
  paperMain?: string
}

type RegistryEntry = { key?: string; label?: string; value?: unknown; unit?: string }
type PanelIssue = { code: string; severity: string; file?: string; line?: number; message: string; hint: string }
type PanelCheckResult = { issues: PanelIssue[]; summary: { errors: number; warnings: number; truncated: boolean } }

type Stage = 'modeling' | 'coding' | 'writing' | 'verify'
const STAGE_ORDER: Stage[] = ['modeling', 'coding', 'writing', 'verify']
const STAGE_LABEL: Record<Stage, string> = {
  modeling: '建模',
  coding: '编码',
  writing: '写作',
  verify: '校验',
}

type PanelModel =
  | { kind: 'no-session' }
  | { kind: 'no-workspace' }
  | { kind: 'no-project'; sessionId: string }
  | {
      kind: 'ok'
      sessionId: string
      workspaceLabel: string | null
      project: ProjectConfig
      stagePassed: Record<Stage, boolean>
      stageHints: Partial<Record<Stage, string>>
      registryEntries: RegistryEntry[]
      registryTruncated: boolean
      translate: { source: string; target: string; targetLang?: string; engine?: string } | null
      glossaryCount: number
      libraryTotal: number
      libraryByStatus: Record<string, number>
      libraryRecent: string[]
      reportBytes: number | null
      paperBytes: number | null
      codeFiles: number
      figureFiles: number
    }

type TranslateFile = { source?: unknown; target?: unknown; targetLang?: unknown; engine?: unknown }
type LibraryRawEntry = { title?: unknown; status?: unknown }

/** 当前主列承载的会话；找不到时回退到任一未归档会话，保证面板有数据源。 */
function sessionIdOf(ctx: PanelContext): string | null {
  return ctx.sessionId ?? currentSessionId(ctx.sessions)
}

function currentSessionId(sessions: SessionsService): string | null {
  const snapshot = sessions.list.getSnapshot()
  const byId = snapshot?.byId ?? {}
  const entries = Object.values(byId).filter((session): session is SessionSummary & { id: string } => typeof session?.id === 'string')
  const main = entries.find((session) => (session.retainedBy?.mainView ?? 0) > 0)
  if (main) return main.id
  const fallback = entries.find((session) => session.archived !== true)
  return fallback?.id ?? null
}

function workspaceLabelOf(workspaces: WorkspacesService, sessionId: string, sessions: SessionsService): string | null {
  const byId = sessions.list.getSnapshot()?.byId ?? {}
  const workspaceId = byId[sessionId]?.workspaceId
  if (typeof workspaceId !== 'string') return null
  const items = workspaces.list.getSnapshot()?.items ?? []
  const workspace = items.find((item) => item?.workspaceId === workspaceId)
  const location = workspace?.cwd ?? workspace?.path ?? workspace?.directory
  if (typeof location === 'string' && location.length > 0) return location
  if (typeof workspace?.name === 'string' && workspace.name.length > 0) return workspace.name
  return workspaceId
}

function projectDirOf(ctx: PanelContext): string | null {
  const sessionId = sessionIdOf(ctx)
  return sessionId === null ? null : workspaceLabelOf(ctx.workspaces, sessionId, ctx.sessions)
}

function requireProjectDir(ctx: PanelContext): string {
  const projectDir = projectDirOf(ctx)
  if (projectDir === null) throw new Error('没有绑定工作区：请先把项目目录设为会话工作区')
  return projectDir
}

// ── 面板实例状态 ────────────────────────────────────────────────────────────
//
// 一个面板实例（= 一个右栏 tab 正文 = 一个会话）持有自己的状态：
//   notice   当前提示条，带自增 id 让 Toast 能重放同一条文案
//   form     当前表单请求；同一时刻最多一个，重复打开会顶掉前一个并让它 resolve(null)
//   revision 数据版本；异步操作完成后 +1，组件据此重取，不需要广播全局事件
//
// 换掉 window 事件总线的理由：总线是全局的，同一会话开两个分栏（或浮窗）时，
// 一发 notice 两处都弹，一个表单会在两处各渲染一份、只有先点的那个结算成功，
// 后点的那个把结果写进另一个 promise。实例状态从根上排除这种串台。

type NoticeTone = 'ok' | 'error'

type PanelNotice = { id: number; text: string; tone: NoticeTone } | null

type PanelState = {
  notice: PanelNotice
  form: FormRequest | null
  revision: number
  /** mma_check 的结果；面板里作为一条可关闭的区域展示，与提示条不同它不自动消失。 */
  check: PanelCheckResult | null
}

type PanelStore<T> = {
  getSnapshot: () => T
  subscribe: (listener: () => void) => () => void
  update: (recipe: (draft: T) => void) => void
  set: (next: T) => void
}

/** 一个面板实例的状态与动作；apply 期为每个会话建一份。 */
type PanelRuntime = {
  store: PanelStore<PanelState>
  notify: (text: string) => void
  notifyError: (error: unknown) => void
  notifyBusy: (text: string) => void
  dismiss: () => void
  bump: () => void
  check: (result: PanelCheckResult) => void
  clearCheck: () => void
  ask: (title: string, fields: FormField[], submitLabel?: string) => Promise<Record<string, string> | null>
  run: (task: Promise<unknown>) => void
}

/**
 * 极小的快照 store：update 拿到一份 draft 就地改，改完替换成新引用并通知订阅者。
 * 与 useSyncExternalStore 兼容（getSnapshot 在两次写之间返回同一个引用）。
 */
function createSnapshotStore<T>(initial: T): PanelStore<T> {
  let snapshot = initial
  const listeners = new Set<() => void>()
  const publish = (): void => {
    for (const listener of [...listeners]) listener()
  }
  return {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    update: (recipe) => {
      const draft = { ...snapshot }
      recipe(draft)
      snapshot = draft
      publish()
    },
    set: (next) => {
      snapshot = next
      publish()
    },
  }
}

let noticeSequence = 0
let formSequence = 0

export function createRuntime(): PanelRuntime {
  const store = createSnapshotStore<PanelState>({ notice: null, form: null, revision: 0, check: null })
  const runtime: PanelRuntime = {
    store,
    notify: (text) => {
      noticeSequence += 1
      store.update((state) => {
        state.notice = { id: noticeSequence, text, tone: 'ok' }
      })
    },
    notifyError: (error) => {
      noticeSequence += 1
      const message = error instanceof Error ? error.message : String(error)
      store.update((state) => {
        state.notice = { id: noticeSequence, text: message, tone: 'error' }
      })
    },
    notifyBusy: (text) => runtime.notify(text),
    dismiss: () => {
      store.update((state) => {
        state.notice = null
      })
    },
    bump: () => {
      store.update((state) => {
        state.revision += 1
      })
    },
    check: (result) => {
      store.update((state) => {
        state.check = result
      })
    },
    clearCheck: () => {
      store.update((state) => {
        state.check = null
      })
    },
    ask: (title, fields, submitLabel = '确定') =>
      new Promise((resolve) => {
        formSequence += 1
        const id = formSequence
        // 顶掉上一个未结算的表单：让它按「取消」收场，否则上一个 await 会永远悬着。
        const previous = store.getSnapshot().form
        previous?.settle(null)
        store.update((state) => {
          state.form = {
            id,
            title,
            fields,
            submitLabel,
            settle: (values) => {
              // 只结算一次，并且只在仍是自己那份表单时清空（被顶掉时别清掉新的）。
              store.update((state) => {
                if (state.form?.id === id) state.form = null
              })
              resolve(values)
            },
          }
        })
      }),
    run: (task) => {
      void task
        .then(() => runtime.bump())
        .catch((error: unknown) => runtime.notifyError(error))
    },
  }
  return runtime
}

// ── 面板表单（取代 window.prompt） ──────────────────────────────────────────

type FormField = {
  name: string
  label: string
  /** text 单行、area 多行、number 数字、select 下拉 */
  kind?: 'text' | 'area' | 'number' | 'select'
  initial?: string
  placeholder?: string
  hint?: string
  required?: boolean
  options?: Array<{ value: string; label: string }>
}

type FormRequest = {
  id: number
  title: string
  fields: FormField[]
  submitLabel: string
  /** 取消时回 null；提交时回「字段名 → 值」 */
  settle: (values: Record<string, string> | null) => void
}

function fieldText(values: Record<string, string>, name: string): string {
  return (values[name] ?? '').trim()
}

/** 只带上非空的可选字段，避免把空串发给宿主的参数校验。 */
function pickField(values: Record<string, string>, name: string): Record<string, string> {
  const value = fieldText(values, name)
  return value.length === 0 ? {} : { [name]: value }
}

/** Remote 把 MathModelError 统一转成 mathmodel/failed + code，未初始化要变成面板的引导态而不是报错。 */
export function isNotInitialized(error: unknown): boolean {
  const failure = error as { code?: string; details?: { code?: string } } | null
  return failure?.code === 'mathmodel/failed' && failure.details?.code === 'MMA_NOT_INITIALIZED'
}

/** 标题 + 年份 + 首个实词，和服务端 literature/search.ts 同口径，保证重复入库能覆盖同一 key。 */
function autoKey(title: string, rawYear: string): string {
  const words = title.toLowerCase().split(/[^a-z0-9\u4e00-\u9fff]+/).filter(Boolean)
  const year = (rawYear || String(new Date().getFullYear())).replace(/\D/g, '')
  const head = words.find((word) => word.length > 2 && !['the', 'and', 'for', 'with', 'from', 'using'].includes(word)) ?? words[0] ?? 'paper'
  return `ref${year}${head.replace(/[^a-z0-9]/g, '').slice(0, 14)}`.slice(0, 64)
}

/** probe 端点的返回；kindSuggested 是宿主按线索推的默认类型。 */
type ProbeRaw = {
  initialized: boolean
  engine: string | null
  paperCandidates: string[]
  codeFiles: number
  figureFiles: number
  hasRegistry: boolean
  hasLibrary: boolean
  language: string
  looksLikeContest: boolean
  suggestedTitle: string
  kindSuggested: string
  dirs: Record<string, string>
}

/** compileCheck 端点的返回；errors 是编译器报错，映射进检查结果区展示。 */
type CompileReport = {
  engine: string
  compiler: string | null
  ok: boolean
  skipped: boolean
  outputPdf: string | null
  errors: Array<{ file: string | null; line: number | null; message: string }>
  detail: string | null
  seconds: number
}

function FormDialog({ request }: { request: FormRequest }) {
  const initial = React.useMemo(() => {
    const state: Record<string, string> = {}
    for (const field of request.fields) state[field.name] = field.initial ?? ''
    return state
  }, [request])
  const [values, setValues] = React.useState<Record<string, string>>(initial)
  const [error, setError] = React.useState<string | null>(null)

  // settle 自己会把表单从 store 里摘下，所以这里不再单独通知关闭：
  // 两个入口（提交 / 取消）都只是把结果交回去，界面由 store 驱动。
  const submit = () => {
    for (const field of request.fields) {
      if (field.required === true && (values[field.name] ?? '').trim().length === 0) {
        setError(`「${field.label}」不能为空`)
        return
      }
      if (field.kind === 'number' && (values[field.name] ?? '').trim().length > 0 && !Number.isFinite(Number(values[field.name]))) {
        setError(`「${field.label}」必须是数字`)
        return
      }
    }
    request.settle(values)
  }

  const inputStyle: React.CSSProperties = {
    width: '100%',
    boxSizing: 'border-box',
    border: '1px solid var(--dsh-border, rgba(127,127,127,0.45))',
    borderRadius: 6,
    padding: '5px 8px',
    fontSize: 12,
    background: 'transparent',
    color: 'inherit',
    fontFamily: 'inherit',
  }

  return (
    <div
      onClick={() => request.settle(null)}
      style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.35)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', paddingTop: '8vh', overflowY: 'auto', zIndex: 2147483000 }}
    >
      <div
        onClick={(event) => event.stopPropagation()}
        style={{
          width: 'min(460px, 92vw)',
          maxHeight: '70vh',
          overflowY: 'auto',
          background: 'var(--dsh-bg, #fff)',
          color: 'var(--dsh-fg, inherit)',
          border: '1px solid var(--dsh-border, rgba(127,127,127,0.45))',
          borderRadius: 12,
          boxShadow: '0 18px 48px rgba(0,0,0,0.28)',
          padding: '14px 16px',
          fontSize: 13,
        }}
      >
        <h3 style={{ margin: '0 0 12px', fontSize: 14 }}>{request.title}</h3>
        {request.fields.map((field) => (
          <label key={field.name} style={{ display: 'block', marginBottom: 10 }}>
            <span style={{ display: 'block', fontSize: 12, opacity: 0.75, marginBottom: 3 }}>
              {field.label}
              {field.required === true && <span style={{ color: '#c0392b', marginLeft: 3 }}>*</span>}
            </span>
            {field.kind === 'select' ? (
              <select value={values[field.name] ?? ''} onChange={(event) => setValues({ ...values, [field.name]: event.target.value })} style={inputStyle}>
                {(field.options ?? []).map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            ) : field.kind === 'area' ? (
              <textarea
                rows={4}
                value={values[field.name] ?? ''}
                placeholder={field.placeholder}
                onChange={(event) => setValues({ ...values, [field.name]: event.target.value })}
                style={{ ...inputStyle, resize: 'vertical', lineHeight: 1.5 }}
              />
            ) : (
              <input
                type={field.kind === 'number' ? 'number' : 'text'}
                value={values[field.name] ?? ''}
                placeholder={field.placeholder}
                onChange={(event) => setValues({ ...values, [field.name]: event.target.value })}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && field.kind !== 'area') submit()
                  if (event.key === 'Escape') request.settle(null)
                }}
                autoFocus={field === request.fields[0]}
                style={inputStyle}
              />
            )}
            {field.hint !== undefined && <span style={{ display: 'block', fontSize: 11, opacity: 0.55, marginTop: 2 }}>{field.hint}</span>}
          </label>
        ))}
        {error !== null && <p style={{ color: '#c0392b', fontSize: 12, margin: '4px 0 8px' }}>{error}</p>}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 6 }}>
          <ActionButton label="取消" onClick={() => request.settle(null)} />
          <ActionButton label={request.submitLabel} primary onClick={submit} />
        </div>
      </div>
    </div>
  )
}

/** gateway 错误一律降级为 null：面板是只读视图，缺什么显示什么。 */
async function settle<T>(call: () => Promise<T>): Promise<T | null> {
  try {
    return await call()
  } catch {
    return null
  }
}

/** 分页读完一个文本文件；上限防御性设定，超过即截断。 */
export async function readWhole(gateway: WorkspaceFilesGateway, sessionId: string, path: string, signal?: AbortSignal): Promise<{ text: string; truncated: boolean } | null> {
  let text = ''
  let offset = 1
  for (let page = 0; page < 30; page += 1) {
    const result = await settle(() => gateway.read(sessionId, path, { offset }, signal))
    if (result === null) return text.length > 0 ? { text, truncated: true } : null
    const page = result.text ?? ''
    text += (text.length > 0 ? '\n' : '') + page
    if (result.eof) return { text, truncated: false }
    const lines = page.split('\n').length
    if (lines <= 0) return { text, truncated: true }
    offset += lines
  }
  return { text, truncated: true }
}

/** 有界读取二进制：按 512KB 窗口推进，超过 maxBytes 截断。 */
async function readBytesWhole(
  gateway: WorkspaceFilesGateway,
  sessionId: string,
  path: string,
  maxBytes: number,
  signal?: AbortSignal,
): Promise<{ data: Uint8Array; truncated: boolean } | null> {
  const chunks: Uint8Array[] = []
  let received = 0
  const window = 512 * 1024
  for (let offset = 0; offset < maxBytes; offset += window) {
    const result = await settle(() => gateway.readBytes(sessionId, path, { range: { offset, length: window } }, signal))
    if (result === null || result.data === undefined) return chunks.length > 0 ? { data: concatBytes(chunks), truncated: true } : null
    const data = result.data
    chunks.push(data)
    received += data.byteLength
    if (result.eof) return { data: concatBytes(chunks), truncated: false }
    if (data.byteLength < window) return { data: concatBytes(chunks), truncated: false }
  }
  void received
  return { data: concatBytes(chunks), truncated: true }
}

function concatBytes(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.byteLength
  }
  return out
}

async function statBytes(gateway: WorkspaceFilesGateway, sessionId: string, path: string, signal?: AbortSignal): Promise<number | null> {
  const result = await settle(() => gateway.stat(sessionId, path, signal))
  return typeof result?.bytes === 'number' ? result.bytes : null
}

const SCRIPT_EXTENSIONS = ['.py', '.r', '.m', '.jl', '.js', '.ts', '.cpp', '.c', '.java', '.ipynb']

async function countFiles(gateway: WorkspaceFilesGateway, sessionId: string, path: string, scriptOnly: boolean, signal?: AbortSignal): Promise<number> {
  const listing = await settle(() => gateway.list(sessionId, path, signal))
  const entries = listing?.entries ?? []
  if (!scriptOnly) return entries.filter((entry) => entry?.type === 'file' || entry?.type === undefined).length
  return entries.filter((entry) => {
    if (entry?.type !== undefined && entry.type !== 'file') return false
    const name = typeof entry?.name === 'string' ? entry.name : ''
    return SCRIPT_EXTENSIONS.some((ext) => name.toLowerCase().endsWith(ext))
  }).length
}

function parseProject(raw: string | null): ProjectConfig | null {
  if (raw === null) return null
  try {
    const data = JSON.parse(raw) as Record<string, unknown>
    return data && typeof data === 'object' ? (data as ProjectConfig) : null
  } catch {
    return null
  }
}

function parseEntries(raw: string | null): { entries: RegistryEntry[]; truncated: boolean } {
  if (raw === null) return { entries: [], truncated: false }
  try {
    const data = JSON.parse(raw) as { entries?: RegistryEntry[] }
    return { entries: Array.isArray(data?.entries) ? data.entries : [], truncated: false }
  } catch {
    return { entries: [], truncated: true }
  }
}

/** 与宿主检查同口径的简化阶段推导：面板只回答「每个阶段的产物在不在」。 */
async function deriveStages(
  gateway: WorkspaceFilesGateway,
  sessionId: string,
  project: ProjectConfig,
  registryCount: number,
  signal?: AbortSignal,
): Promise<{ stagePassed: Record<Stage, boolean>; stageHints: Partial<Record<Stage, string>>; reportBytes: number | null; paperBytes: number | null; codeFiles: number; figureFiles: number }> {
  const dirs = project.dirs ?? {}
  const reportBytes = await statBytes(gateway, sessionId, `${dirs.reports ?? 'reports'}/ANALYSIS_MODELING_REPORT.md`, signal)
  const codeFiles = await countFiles(gateway, sessionId, dirs.code ?? 'code', true, signal)
  const figureFiles = await countFiles(gateway, sessionId, dirs.figures ?? 'figures', false, signal)
  const paperMain = typeof project.paperMain === 'string' ? project.paperMain : ''
  const paperBytes = paperMain.length > 0 ? await statBytes(gateway, sessionId, paperMain, signal) : null

  const stagePassed: Record<Stage, boolean> = {
    modeling: reportBytes !== null && reportBytes > 20,
    coding: codeFiles > 0 && registryCount > 0 && figureFiles > 0,
    writing: paperBytes !== null && paperBytes > 0,
    verify: false,
  }
  const stageHints: Partial<Record<Stage, string>> = {
    modeling: stagePassed.modeling ? undefined : '缺建模报告',
    coding: stagePassed.coding ? undefined : `脚本 ${codeFiles}、登记 ${registryCount}、图 ${figureFiles}，各至少一个`,
    writing: stagePassed.writing ? undefined : '论文主文件不存在或为空',
    verify: '以 mma_check 的结果为准（面板不重跑检查）',
  }
  return { stagePassed, stageHints, reportBytes, paperBytes, codeFiles, figureFiles }
}

async function loadPanelModel(ctx: PanelContext, sessionId: string, signal?: AbortSignal): Promise<PanelModel> {
  // 会话在但工作区没绑：与「没初始化项目」是两回事，别给误导性的初始化入口。
  if (projectDirOf(ctx) === null) return { kind: 'no-workspace' }
  const gateway = ctx.remote.workspaceFiles
  if (!gateway) return { kind: 'no-project', sessionId }
  const projectRaw = await readWhole(gateway, sessionId, '.mma/project.json', signal)
  const project = parseProject(projectRaw?.text ?? null)
  if (project === null) return { kind: 'no-project', sessionId }

  const registry = parseEntries((await readWhole(gateway, sessionId, `${project.dirs?.results ?? 'results'}/registry.json`, signal))?.text ?? null)
  const stages = await deriveStages(gateway, sessionId, project, registry.entries.length, signal)
  const translateRaw = await readJson<TranslateFile>(gateway, sessionId, '.mma/translate.json', signal)
  const glossaryRaw = await readJson<{ entries?: unknown[] }>(gateway, sessionId, '.mma/glossary.json', signal)
  const libraryRaw = await readJson<{ entries?: LibraryRawEntry[] }>(gateway, sessionId, `${project.dirs?.library ?? 'library'}/papers.json`, signal)

  const libraryEntries = Array.isArray(libraryRaw?.entries) ? libraryRaw.entries : []
  const libraryByStatus: Record<string, number> = {}
  for (const entry of libraryEntries) {
    const status = typeof entry?.status === 'string' ? entry.status : 'unread'
    libraryByStatus[status] = (libraryByStatus[status] ?? 0) + 1
  }
  const libraryRecent = libraryEntries
    .map((entry) => (typeof entry?.title === 'string' ? entry.title : null))
    .filter((title): title is string => title !== null)
    .slice(-5)
    .reverse()

  return {
    kind: 'ok',
    sessionId,
    workspaceLabel: workspaceLabelOf(ctx.workspaces, sessionId, ctx.sessions),
    project,
    ...stages,
    registryEntries: registry.entries,
    registryTruncated: registry.truncated,
    translate:
      translateRaw && typeof translateRaw.source === 'string' && typeof translateRaw.target === 'string'
        ? {
            source: translateRaw.source,
            target: translateRaw.target,
            ...(typeof translateRaw.targetLang === 'string' ? { targetLang: translateRaw.targetLang } : {}),
            ...(typeof translateRaw.engine === 'string' ? { engine: translateRaw.engine } : {}),
          }
        : null,
    glossaryCount: Array.isArray(glossaryRaw?.entries) ? glossaryRaw.entries.length : 0,
    libraryTotal: libraryEntries.length,
    libraryByStatus,
    libraryRecent,
    reportBytes: stages.reportBytes,
    paperBytes: stages.paperBytes,
    codeFiles: stages.codeFiles,
    figureFiles: stages.figureFiles,
  }
}

async function readJson<T>(gateway: WorkspaceFilesGateway, sessionId: string, path: string, signal?: AbortSignal): Promise<T | null> {
  const whole = await readWhole(gateway, sessionId, path, signal)
  if (whole === null) return null
  try {
    return JSON.parse(whole.text) as T
  } catch {
    return null
  }
}

// ── 文件总管（数据面） ──────────────────────────────────────────────────────

type TreeNode = { path: string; name: string }
export type FileGroup = { key: string; label: string; files: TreeNode[] }

const GROUP_LABEL: Record<string, string> = {
  '': '根目录',
  paper: '论文初稿',
  figures: '论文图表',
  reports: '分析与管理',
  results: '结果与登记',
  code: '求解代码',
  library: '文献库',
  translated: '译文',
  '.mma': '配置',
}
const GROUP_ORDER = ['paper', 'figures', 'reports', 'results', 'code', 'library', 'translated']
const SKIP_DIR = /^(node_modules|\.git|\.test-build|dist|\.dsh|__pycache__|\.venv)$/
const TREE_ENTRY_BUDGET = 800

async function loadProjectForSession(gateway: WorkspaceFilesGateway, sessionId: string, signal?: AbortSignal): Promise<ProjectConfig | null> {
  const projectRaw = await readWhole(gateway, sessionId, '.mma/project.json', signal)
  return parseProject(projectRaw?.text ?? null)
}

/** 递归列出目录（有界）。返回按顶层目录分组的文件清单。 */
export async function listGroups(gateway: WorkspaceFilesGateway, sessionId: string, project: ProjectConfig, signal?: AbortSignal): Promise<FileGroup[]> {
  const byGroup = new Map<string, TreeNode[]>()
  const push = (group: string, path: string) => {
    const files = byGroup.get(group) ?? []
    files.push({ path, name: path })
    byGroup.set(group, files)
  }
  let budget = TREE_ENTRY_BUDGET

  const walk = async (dir: string, group: string, depth: number): Promise<void> => {
    if (depth > 4 || budget <= 0) return
    const listing = await settle(() => gateway.list(sessionId, dir, signal))
    for (const entry of listing?.entries ?? []) {
      if (budget <= 0) return
      const name = typeof entry?.name === 'string' ? entry.name : ''
      if (name.length === 0) continue
      const type = entry?.type ?? 'file'
      const childPath = dir === '.' ? name : dir.length > 0 ? `${dir}/${name}` : name
      if (type === 'directory') {
        if (SKIP_DIR.test(name)) continue
        if (name.startsWith('.') && name !== '.mma') continue
        budget -= 1
        await walk(childPath, group, depth + 1)
      } else {
        budget -= 1
        push(group, childPath)
      }
    }
  }

  // 项目声明的目录 + 根目录散件。
  const roots = new Set<string>(Object.values(project.dirs ?? {}))
  if (typeof project.paperMain === 'string' && project.paperMain.includes('/')) {
    roots.add(project.paperMain.slice(0, project.paperMain.lastIndexOf('/')))
  }
  await walk('.', '', 1)
  for (const root of [...roots].sort()) {
    const group = root.split('/')[0] ?? root
    await walk(root, group, 2)
  }

  const groups: FileGroup[] = []
  for (const [key, files] of byGroup) {
    files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    groups.push({ key, label: GROUP_LABEL[key] ?? key, files })
  }
  groups.sort((a, b) => {
    const ia = GROUP_ORDER.indexOf(a.key)
    const ib = GROUP_ORDER.indexOf(b.key)
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib) || (a.key < b.key ? -1 : 1)
  })
  return groups
}

async function searchFiles(
  gateway: WorkspaceFilesGateway,
  sessionId: string,
  query: string,
  signal?: AbortSignal,
): Promise<{ groups: FileGroup[]; truncated: boolean } | null> {
  const result = await settle(() => gateway.search(sessionId, { query, includeHidden: true, respectGitignore: false }, signal))
  if (result === null) return null
  const byGroup = new Map<string, TreeNode[]>()
  for (const match of result.matches ?? []) {
    const path = typeof match?.path === 'string' ? match.path : typeof match?.name === 'string' ? match.name : null
    if (path === null || path.length === 0) continue
    const group = path.includes('/') ? path.slice(0, path.indexOf('/')) : ''
    const files = byGroup.get(group) ?? []
    files.push({ path, name: path })
    byGroup.set(group, files)
  }
  const groups: FileGroup[] = []
  for (const [key, files] of byGroup) {
    files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    groups.push({ key, label: GROUP_LABEL[key] ?? (key === '' ? '搜索结果' : key), files })
  }
  groups.sort((a, b) => {
    const ia = GROUP_ORDER.indexOf(a.key)
    const ib = GROUP_ORDER.indexOf(b.key)
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib) || (a.key < b.key ? -1 : 1)
  })
  return { groups, truncated: result.truncated === true }
}

type FileKind = 'text' | 'image' | 'pdf' | 'binary'

function kindOf(path: string): FileKind {
  const lower = path.toLowerCase()
  if (/\.(png|jpe?g|gif|webp|svg)$/.test(lower)) return 'image'
  if (/\.pdf$/.test(lower)) return 'pdf'
  if (/\.(typ|tex|md|txt|json|bib|yaml|yml|csv|py|r|m|jl|js|ts|cpp|c|java|ipynb|log|toml|html|css)$/.test(lower) || lower === 'paper.md') return 'text'
  return 'binary'
}

// ── 视图 ────────────────────────────────────────────────────────────────────

const cardStyle: React.CSSProperties = {
  border: '1px solid var(--dsh-border, rgba(127,127,127,0.35))',
  borderRadius: 10,
  padding: '12px 16px',
  marginBottom: 12,
}
const titleStyle: React.CSSProperties = { fontSize: 13, fontWeight: 600, margin: '0 0 8px', opacity: 0.75 }
const rowStyle: React.CSSProperties = { display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap', margin: '2px 0' }
const monoStyle: React.CSSProperties = { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 12 }
const mutedStyle: React.CSSProperties = { opacity: 0.6, fontSize: 12 }

function StageChip({ stage, passed, hint }: { stage: Stage; passed: boolean; hint?: string }) {
  const color = passed ? '#2e9e5b' : 'rgba(127,127,127,0.55)'
  return (
    <span title={hint ?? STAGE_LABEL[stage]} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, marginRight: 12, fontSize: 12 }}>
      <span style={{ width: 8, height: 8, borderRadius: 4, background: color, display: 'inline-block' }} />
      {STAGE_LABEL[stage]}
    </span>
  )
}

function ActionButton({ label, primary, small, busy, onClick }: { label: string; primary?: boolean; small?: boolean; busy?: boolean; onClick: () => void | Promise<void> }) {
  const [internalBusy, setInternalBusy] = React.useState(false)
  const disabled = busy === true || internalBusy
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={async () => {
        setInternalBusy(true)
        try {
          await onClick()
        } finally {
          setInternalBusy(false)
        }
      }}
      style={{
        borderRadius: 8,
        padding: small ? '2px 8px' : '5px 12px',
        fontSize: small ? 11 : 12,
        cursor: disabled ? 'default' : 'pointer',
        border: '1px solid rgba(127,127,127,0.45)',
        background: primary ? 'rgba(127,127,127,0.14)' : 'transparent',
        color: 'inherit',
        whiteSpace: 'nowrap',
      }}
    >
      {label}
    </button>
  )
}

function formatValue(value: unknown): string {
  if (typeof value === 'number') return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(6)))
  if (typeof value === 'string') return value.length > 40 ? `${value.slice(0, 40)}…` : value
  return String(value)
}

/**
 * 一条会自己消失的提示。key 用 notice.id，所以连续两条不同文案会重放动画、重新计时。
 *
 * 为什么不用基座的 Toast：Toast 会 portal 到 document.body 并居中贴底，面板在右栏里
 * 时它跑出面板边界，和「提示属于这个面板」的直觉不符；这里用面板内的条，
 * 失败红、成功绿，3 秒后自己淡出，也可以立刻关掉。
 */
const NOTICE_HOLD_MS = 3000

function NoticeBar({ notice, onDismiss }: { notice: NonNullable<PanelNotice>; onDismiss: () => void }) {
  React.useEffect(() => {
    const timer = window.setTimeout(onDismiss, NOTICE_HOLD_MS)
    return () => window.clearTimeout(timer)
    // onDismiss 由 apply 期建好，引用稳定；仍放进依赖以免将来的改动让它变。
  }, [notice.id, onDismiss])
  const failed = notice.tone === 'error'
  return (
    <div
      role="status"
      onClick={onDismiss}
      title="点击关闭"
      style={{
        flexShrink: 0,
        display: 'flex',
        alignItems: 'flex-start',
        gap: 8,
        padding: '6px 10px',
        fontSize: 11,
        lineHeight: 1.5,
        cursor: 'pointer',
        color: failed ? '#c25e5e' : '#2e9e5b',
        background: failed ? 'rgba(194,94,94,0.08)' : 'rgba(46,158,91,0.08)',
        borderBottom: '1px solid rgba(127,127,127,0.25)',
      }}
    >
      <span style={{ flex: 1, minWidth: 0, wordBreak: 'break-word' }}>{notice.text}</span>
      <span aria-hidden="true" style={{ opacity: 0.55, whiteSpace: 'nowrap' }}>×</span>
    </div>
  )
}

// ── 总览视图 ────────────────────────────────────────────────────────────────

/** 0.23.0：篇幅统计端点返回（对标 ModexAgent 的字数 / 页数 / 超限提醒）。 */
type PaperStats = {
  loaded: boolean
  chars: number
  cjkChars: number
  latinWords: number
  files: { file: string; chars: number }[]
  pdfPath: string | null
  pdfPages: number | null
  pageLimit: number
  overLimit: boolean
}

type PackageResult = { mode: 'submission' | 'backup'; path: string; bytes: number; fileCount: number; skipped: string[] }
type ExportEntry = { path: string; bytes: number; modifiedAt: string }
type FigureVersion = { id: string; createdAt: number; bytes: number; hasCode: boolean }

/** 会话在但工作区没绑：初始化没有落盘位置，面板自带绑定入口，不依赖宿主chrome找不找得到。 */
function NoWorkspaceNote({ api }: { api: PanelApi }): React.ReactElement {
  return (
    <div style={{ padding: 24, fontSize: 13, opacity: 0.7 }}>
      当前会话没有绑定工作区。一键初始化需要一个项目目录作为落盘位置：
      点下方按钮选择目录（宿主原生选择器，不可用时手填路径），插件会建好工作区并打开它的会话；
      也可以在会话输入框的工作区菜单或侧栏「工作区」分组里绑定。
      <div style={{ marginTop: 16 }}>
        <ActionButton label="绑定工作区" primary onClick={() => void api.bindWorkspace()} />
      </div>
    </div>
  )
}

function OverviewPanel({ model, api, track, pipeline }: { model: PanelModel; api: PanelApi; track: Track; pipeline: PipelineModel | null }) {
  const [stats, setStats] = React.useState<PaperStats | null>(null)
  const [exports, setExports] = React.useState<ExportEntry[] | null>(null)
  React.useEffect(() => {
    if (model.kind !== 'ok') {
      setStats(null)
      setExports(null)
      return undefined
    }
    let alive = true
    api.paperStats().then((value) => alive && setStats(value)).catch(() => alive && setStats(null))
    api.listExports().then((value) => alive && setExports(value)).catch(() => alive && setExports([]))
    return () => {
      alive = false
    }
  }, [api, model])
  if (model.kind === 'no-session') {
    return <div style={{ padding: 24, fontSize: 13, opacity: 0.7 }}>还没有可用的会话。先在左侧新建一个会话，把项目目录设为工作区，再回到这个面板。</div>
  }
  if (model.kind === 'no-workspace') return <NoWorkspaceNote api={api} />
  if (model.kind === 'no-project') {
    return (
      <div style={{ padding: 24, fontSize: 13, opacity: 0.7 }}>
        当前会话的工作区里没有 <code>.mma/project.json</code>。点击下方按钮一键初始化：面板顶部的赛道决定骨架按「{TRACK_LABEL[track]}」那一套建，
        标题、引擎、语言由工作区内容自动推导，之后可在「项目设置」里改，全程没有问答弹窗。
        <div style={{ marginTop: 16 }}>
          <ActionButton label={`一键初始化${TRACK_LABEL[track]}项目`} primary onClick={api.startInit} />
        </div>
      </div>
    )
  }

  const { project } = model
  const currentStage = STAGE_ORDER.find((stage) => !model.stagePassed[stage]) ?? 'verify'
  const badges = [
    project.kind === 'contest' ? `竞赛${project.contest ? `·${project.contest}` : ''}` : '科研论文',
    project.engine,
    project.language === 'zh' ? '中文' : '英文',
    ...(typeof project.subProblems === 'number' ? [`${project.subProblems} 个子问题`] : []),
  ]
  // 产物计数行两个赛道都用：科研同样要有登记、图与论文主文件。
  const productRow = (
    <div style={{ ...rowStyle, marginTop: 6, ...mutedStyle }}>
      {track === 'contest' && (
        <>
          <span>建模报告 {model.reportBytes === null ? '缺' : `${Math.round(model.reportBytes / 100) / 10} KB`}</span>
          <span>·</span>
        </>
      )}
      <span>脚本 {model.codeFiles}</span>
      <span>·</span>
      <span>登记 {model.registryEntries.length}</span>
      <span>·</span>
      <span>图 {model.figureFiles}</span>
      <span>·</span>
      <span>论文 {model.paperBytes === null ? '缺' : `${Math.round(model.paperBytes / 100) / 10} KB`}</span>
    </div>
  )

  return (
    <div style={{ padding: '12px 16px', fontSize: 13, maxWidth: 900 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, flexWrap: 'wrap', marginBottom: 4 }}>
        <h2 style={{ fontSize: 17, margin: 0 }}>{project.title ?? '未命名项目'}</h2>
        {badges.map((badge) => (
          <span key={badge} style={{ border: '1px solid rgba(127,127,127,0.4)', borderRadius: 999, padding: '1px 9px', fontSize: 11 }}>
            {badge}
          </span>
        ))}
        <span style={{ marginLeft: 'auto' }}>
          <ActionButton label="项目设置" small onClick={() => api.editProjectSettings(project)} />
        </span>
      </div>
      {model.workspaceLabel !== null && <div style={{ ...mutedStyle, ...monoStyle, marginBottom: 12 }}>{model.workspaceLabel}</div>}

      {track === 'contest' ? (
        <div style={cardStyle}>
          <p style={titleStyle}>阶段</p>
          <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap' }}>
            {STAGE_ORDER.map((stage, index) => (
              <React.Fragment key={stage}>
                {index > 0 && <span style={{ margin: '0 8px', opacity: 0.4 }}>→</span>}
                <StageChip stage={stage} passed={model.stagePassed[stage]} hint={model.stageHints[stage]} />
              </React.Fragment>
            ))}
            <span style={{ ...mutedStyle, marginLeft: 'auto' }}>当前 {STAGE_LABEL[currentStage]}</span>
          </div>
          {productRow}
          <div style={{ marginTop: 10, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <ActionButton label="运行 mma_check" primary onClick={api.startCheck} />
            <ActionButton label="编译论文" onClick={api.compilePaper} />
          </div>
        </div>
      ) : (
        <div style={cardStyle}>
          <p style={titleStyle}>研究进度</p>
          {pipeline === null ? (
            <p style={mutedStyle}>正在读取流水线…</p>
          ) : pipeline.kind !== 'ok' ? (
            <p style={mutedStyle}>还没有启动科研流水线：去「流水线」页启动后，这里按六个步骤显示进度。</p>
          ) : (
            <>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 6 }}>
                {pipeline.steps.map((step) => (
                  <span
                    key={step.step}
                    title={`${step.title}${step.missing.length > 0 ? `：缺 ${step.missing.join('；')}` : ''}`}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                      border: '1px solid rgba(127,127,127,0.3)',
                      borderRadius: 999,
                      padding: '1px 8px',
                      fontSize: 11,
                      opacity: step.status === 'pending' ? 0.45 : 1,
                    }}
                  >
                    <span style={{ width: 6, height: 6, borderRadius: 3, background: STEP_STATUS_COLOR[step.status], display: 'inline-block' }} />
                    {step.title}
                  </span>
                ))}
              </div>
              <div style={{ ...rowStyle, ...mutedStyle }}>
                <span>
                  已完成 {pipeline.steps.filter((step) => step.status === 'done').length}/{pipeline.steps.length} 步
                </span>
                {!pipeline.started && (
                  <>
                    <span>·</span>
                    <span>工作流未启动</span>
                  </>
                )}
                {pipeline.steps.some((step) => step.status === 'awaiting-approval') && (
                  <>
                    <span>·</span>
                    <span style={{ color: '#d4a017' }}>有审批门等你拍板</span>
                  </>
                )}
              </div>
            </>
          )}
          {productRow}
          <div style={{ marginTop: 10, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <ActionButton label="运行 mma_check" primary onClick={api.startCheck} />
            <ActionButton label="编译论文" onClick={api.compilePaper} />
          </div>
        </div>
      )}

      <div style={cardStyle}>
        <p style={titleStyle}>交稿与备份</p>
        <div style={{ ...rowStyle, ...mutedStyle }}>
          {stats === null ? (
            <span>篇幅读取中…</span>
          ) : !stats.loaded ? (
            <span>论文主文件还没建，先初始化或补齐论文源</span>
          ) : (
            <>
              <span>全文 {stats.chars} 字</span>
              <span>·</span>
              <span>PDF {stats.pdfPages === null ? '未编译' : `${stats.pdfPages} 页`}</span>
              {track === 'contest' && (
                <>
                  <span>·</span>
                  <span>参考上限 {stats.pageLimit} 页</span>
                </>
              )}
              {stats.overLimit && (
                <>
                  <span>·</span>
                  <span style={{ color: '#d4a017' }}>超出参考页数，仅提醒</span>
                </>
              )}
            </>
          )}
        </div>
        <div style={{ marginTop: 10, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <ActionButton label="打包参赛材料 (.zip)" primary onClick={() => api.packageProject('submission')} />
          <ActionButton label="备份整个项目 (.zip)" onClick={() => api.packageProject('backup')} />
        </div>
        {exports !== null && exports.length > 0 && (
          <div style={{ marginTop: 8 }}>
            {exports.slice(0, 5).map((item) => (
              <div key={item.path} style={{ ...rowStyle, fontSize: 12 }}>
                <span style={{ ...monoStyle, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.path}</span>
                <span style={mutedStyle}>{(item.bytes / 1048576).toFixed(1)} MB</span>
              </div>
            ))}
            <p style={{ ...mutedStyle, margin: '4px 0 0' }}>压缩包在「文件」页 exports/ 目录里，可预览下载。</p>
          </div>
        )}
      </div>

      <div style={cardStyle}>
        <p style={titleStyle}>登记数值（results/registry.json）</p>
        {model.registryEntries.length === 0 ? (
          <p style={mutedStyle}>还没有登记。点击「登记数值」把要写进论文的结果写入登记表。</p>
        ) : (
          <div style={{ maxHeight: 220, overflowY: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
              <tbody>
                {model.registryEntries.slice(0, 60).map((entry, index) => (
                  <tr key={`${entry.key ?? index}`}>
                    <td style={{ ...monoStyle, padding: '3px 8px 3px 0', opacity: 0.65 }}>{entry.key}</td>
                    <td style={{ padding: '3px 8px' }}>{entry.label}</td>
                    <td style={{ ...monoStyle, padding: '3px 0 3px 8px', textAlign: 'right' }}>
                      {formatValue(entry.value)}
                      {typeof entry.unit === 'string' && entry.unit.length > 0 ? ` ${entry.unit}` : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {model.registryEntries.length > 60 && <p style={mutedStyle}>仅显示前 60 条，共 {model.registryEntries.length} 条。</p>}
          </div>
        )}
        <div style={{ marginTop: 10 }}>
          <ActionButton label="登记数值" primary onClick={api.recordValue} />
        </div>
      </div>

      <div style={cardStyle}>
        <p style={titleStyle}>翻译工作区</p>
        {model.translate === null ? (
          <>
            <p style={mutedStyle}>未建立。在面板中指定源文与译文即可。</p>
            <ActionButton label="建立翻译工作区" primary onClick={api.setupTranslate} />
          </>
        ) : (
          <>
            <div style={rowStyle}>
              <span style={monoStyle}>{model.translate.source}</span>
              <span style={{ opacity: 0.4 }}>→</span>
              <span style={monoStyle}>{model.translate.target}</span>
              <span style={mutedStyle}>（{model.translate.targetLang === 'en' ? '译英' : '译中'}，{model.translate.engine}）</span>
            </div>
            <div style={{ ...rowStyle, ...mutedStyle }}>
              <span>术语表 {model.glossaryCount} 条</span>
              <span>·</span>
              <span>一致性检查由「运行 mma_check」完成</span>
            </div>
            <div style={{ marginTop: 10, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <ActionButton label="添加术语" onClick={api.addTerm} />
              <ActionButton label="继续翻译" primary onClick={api.startTranslate} />
            </div>
          </>
        )}
      </div>

      <div style={cardStyle}>
        <p style={titleStyle}>文献库（library/papers.json）</p>
        {model.libraryTotal === 0 ? (
          <p style={mutedStyle}>还没有登记文献。点击「登记文献」录入正在读的论文。</p>
        ) : (
          <>
            <div style={rowStyle}>
              <span>共 {model.libraryTotal} 篇</span>
              {Object.entries(model.libraryByStatus).map(([status, count]) => (
                <span key={status} style={mutedStyle}>
                  · {status === 'unread' ? '未读' : status === 'reading' ? '在读' : '读完'} {count}
                </span>
              ))}
            </div>
            {model.libraryRecent.map((title) => (
              <div key={title} style={{ ...rowStyle, fontSize: 12 }}>
                <span style={{ opacity: 0.4 }}>·</span>
                <span style={{ maxWidth: 640, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{title}</span>
              </div>
            ))}
          </>
        )}
        <div style={{ marginTop: 10, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <ActionButton label="检索文献入库" primary onClick={api.searchLibrary} />
          <ActionButton label="手工登记" onClick={api.addLibrary} />
        </div>
      </div>
    </div>
  )
}

// ── 文件总管视图 ────────────────────────────────────────────────────────────

const EXPLORER_WIDTH = 260

/** 收件箱里的一个文件（相对项目根，例如 problems/2024A.pdf）。 */
type IntakeKind = 'problem' | 'data'
type IntakeEntry = { kind: IntakeKind; path: string; name: string; bytes: number; modifiedAt: string }
type ProbeItem = { id: string; label: string; ok: boolean; version: string | null; hint: string }
type ProbeReport = { shellAvailable: boolean; items: ProbeItem[]; checkedAt: string }

export type ExplorerApi = {
  gateway: WorkspaceFilesGateway | undefined
  session: () => string | null
  loadGroups: (signal?: AbortSignal) => Promise<{ sessionId: string; groups: FileGroup[] } | null>
  search: (query: string, signal?: AbortSignal) => Promise<{ groups: FileGroup[]; truncated: boolean } | null>
  readText: (path: string, offset: number, signal?: AbortSignal) => Promise<{ text: string; eof: boolean; lines: number; bytes: number | null } | null>
  readBinary: (path: string, maxBytes: number, signal?: AbortSignal) => Promise<{ data: Uint8Array; truncated: boolean } | null>
  readWholeText: (path: string) => Promise<string | null>
  writeText: (path: string, content: string) => Promise<void>
  createFile: (path: string, content: string) => Promise<{ created: boolean }>
  deleteFile: (path: string) => Promise<void>
  renameFile: (from: string, to: string) => Promise<void>
  askAi: (path: string) => void
  /**
   * 赛题/数据收件箱与自检。
   * 全部走宿主 Remote：面板不自己读写盘，也不自己 spawn 进程探测工具链。
   */
  intake: {
    load: (signal?: AbortSignal) => Promise<IntakeEntry[] | null>
    upload: (kind: IntakeKind, name: string, base64: string) => Promise<IntakeEntry | null>
    remove: (path: string) => Promise<void>
    probe: (signal?: AbortSignal) => Promise<ProbeReport | null>
  }
  /** 当前会话绑定的项目目录；没有工作时区时为 null，收件箱据此隐藏。 */
  projectDir: () => string | null
  /** 表单由本实例的 runtime 提供：文件页的「新建 / 重命名」也走面板内表单，不弹 window.prompt。 */
  ask: (title: string, fields: FormField[], submitLabel?: string) => Promise<Record<string, string> | null>
  /** 组件内的失败也要走到本实例的提示条上，而不是发一个全局事件。 */
  report: (error: unknown) => void
}

function basename(path: string): string {
  const index = path.lastIndexOf('/')
  return index === -1 ? path : path.slice(index + 1)
}



function FileIcon({ kind }: { kind: FileKind | 'group' }) {
  const common = { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.2 } as const
  if (kind === 'group')
    return (
      <svg {...common} aria-hidden="true">
        <path d="M1.5 4.5h5l1.5 2h7v7h-13.5z" strokeLinejoin="round" />
      </svg>
    )
  if (kind === 'image')
    return (
      <svg {...common} aria-hidden="true">
        <rect x="2" y="3" width="12" height="10" rx="1" />
        <circle cx="5.5" cy="6.5" r="1.2" />
        <path d="M3 12l4-4 3 3 2-2 2 2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    )
  if (kind === 'pdf')
    return (
      <svg {...common} aria-hidden="true">
        <path d="M3.5 1.5h6l3 3v10h-9z" strokeLinejoin="round" />
        <path d="M5.5 8h5M5.5 10.5h5" strokeLinecap="round" />
      </svg>
    )
  if (kind === 'binary')
    return (
      <svg {...common} aria-hidden="true">
        <path d="M3.5 1.5h6l3 3v10h-9z" strokeLinejoin="round" />
      </svg>
    )
  return (
    <svg {...common} aria-hidden="true">
      <path d="M3.5 1.5h6l3 3v10h-9z" strokeLinejoin="round" />
      <path d="M5.5 6h5M5.5 8.5h5M5.5 11h3" strokeLinecap="round" />
    </svg>
  )
}

function GroupHeader({ label, count, collapsed, onToggle }: { label: string; count: number; collapsed: boolean; onToggle: () => void }) {
  return (
    <div
      onClick={onToggle}
      style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '5px 10px', cursor: 'pointer', userSelect: 'none', opacity: 0.75, fontSize: 12, fontWeight: 600 }}
    >
      <span style={{ transform: collapsed ? 'rotate(-90deg)' : 'none', fontSize: 9, transition: 'transform 0.12s' }}>▼</span>
      <FileIcon kind="group" />
      <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{label}</span>
      <span style={{ opacity: 0.55, fontSize: 11 }}>{count}</span>
    </div>
  )
}

function FileRow({ path, active, onOpen }: { path: string; active: boolean; onOpen: () => void }) {
  const kind = kindOf(path)
  return (
    <div
      onClick={onOpen}
      title={path}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 6,
        padding: '3px 10px 3px 22px',
        cursor: 'pointer',
        fontSize: 12,
        background: active ? 'rgba(127,127,127,0.18)' : 'transparent',
        borderRadius: 6,
      }}
    >
      <FileIcon kind={kind} />
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{basename(path)}</span>
    </div>
  )
}

function TextPager({ page, hasMore, loadingMore, onLoadMore, loadedLines, truncated }: {
  page: number
  hasMore: boolean
  loadingMore: boolean
  onLoadMore: () => void
  loadedLines: number
  truncated: boolean
}) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 11, opacity: 0.65 }}>
      <span>第 {page} 屏</span>
      <span>已加载 {loadedLines} 行</span>
      {truncated && <span>（文件过大已截断）</span>}
      {hasMore && (
        <ActionButton label={loadingMore ? '加载中…' : '加载更多'} small onClick={onLoadMore} />
      )}
    </span>
  )
}

/** 单个标签页的预览体：按文件类型分派。只挂载当前激活的标签。 */
function FileView({ api, path, onAskAi, onPathChanged }: { api: ExplorerApi; path: string; onAskAi: (path: string) => void; onPathChanged: (from: string, to: string) => void }) {
  const kind = kindOf(path)
  const [textPages, setTextPages] = React.useState<string[]>([])
  const [textEof, setTextEof] = React.useState(false)
  const [textBytes, setTextBytes] = React.useState<number | null>(null)
  const [loadingMore, setLoadingMore] = React.useState(false)
  const [imageScale, setImageScale] = React.useState(1)
  // 图片用 blob URL 直接给 <img>；PDF 交给自绘阅读器，要的是原始字节。
  const [binary, setBinary] = React.useState<{ url: string; bytes: Uint8Array; truncated: boolean } | null>(null)
  const [failed, setFailed] = React.useState<string | null>(null)
  const [editing, setEditing] = React.useState(false)
  const [draft, setDraft] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [reloadTick, setReloadTick] = React.useState(0)

  React.useEffect(() => {
    let alive = true
    const sessionId = api.session()
    if (sessionId === null || api.gateway === undefined) {
      setFailed('没有可用的会话或文件服务')
      return undefined
    }
    const gateway = api.gateway
    setFailed(null)
    if (kind === 'image' || kind === 'pdf') {
      const maxBytes = kind === 'pdf' ? 30 * 1024 * 1024 : 8 * 1024 * 1024
      api
        .readBinary(path, maxBytes)
        .then((result) => {
          if (!alive) return
          if (result === null || result.data.byteLength === 0) {
            setFailed('文件读取失败')
            return
          }
          const blob = new Blob([result.data as unknown as BlobPart], { type: kind === 'pdf' ? 'application/pdf' : 'image/png' })
          setBinary({ url: URL.createObjectURL(blob), bytes: result.data, truncated: result.truncated })
        })
        .catch(() => alive && setFailed('文件读取失败'))
    } else if (kind === 'text') {
      api
        .readText(path, 1)
        .then((result) => {
          if (!alive) return
          if (result === null) {
            setFailed('文件读取失败')
            return
          }
          setTextPages([result.text])
          setTextEof(result.eof)
          setTextBytes(result.bytes)
        })
        .catch(() => alive && setFailed('文件读取失败'))
    }
    return () => {
      alive = false
    }
  }, [api, kind, path, reloadTick])

  // 释放 blob URL。
  React.useEffect(
    () => () => {
      if (binary !== null) URL.revokeObjectURL(binary.url)
    },
    [binary],
  )

  const loadMoreText = React.useCallback(() => {
    const sessionId = api.session()
    if (sessionId === null || api.gateway === undefined || loadingMore || textEof) return
    const loadedLines = textPages.reduce((sum, page) => sum + page.split('\n').length, 0)
    setLoadingMore(true)
    api
      .readText(path, loadedLines + 1)
      .then((result) => {
        if (result === null || result.text.length === 0) {
          setTextEof(true)
          return
        }
        setTextPages((pages) => [...pages, result.text])
        setTextEof(result.eof)
      })
      .finally(() => setLoadingMore(false))
  }, [api, loadingMore, path, textEof, textPages])

  const download = React.useCallback(() => {
    const sessionId = api.session()
    if (sessionId === null || api.gateway === undefined) return
    const kind2 = kindOf(path)
    const maxBytes = kind2 === 'pdf' ? 30 * 1024 * 1024 : 16 * 1024 * 1024
    api.readBinary(path, maxBytes).then((result) => {
      if (result === null) return
      const mime = kind2 === 'pdf' ? 'application/pdf' : kind2 === 'image' ? 'image/png' : 'application/octet-stream'
      const blob = new Blob([result.data as unknown as BlobPart], { type: mime })
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = basename(path)
      anchor.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 5000)
    })
  }, [api, path])

  const startEdit = React.useCallback(async () => {
    setBusy(true)
    setFailed(null)
    try {
      const content = await api.readWholeText(path)
      if (content === null) throw new Error('文件读取失败')
      setDraft(content)
      setEditing(true)
    } catch (error) {
      setFailed(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }, [api, path])

  const saveEdit = React.useCallback(async () => {
    setBusy(true)
    setFailed(null)
    try {
      await api.writeText(path, draft)
      setTextPages([draft])
      setTextEof(true)
      setTextBytes(new TextEncoder().encode(draft).byteLength)
      setEditing(false)
      setReloadTick((tick) => tick + 1)
    } catch (error) {
      setFailed(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }, [api, draft, path])

  const renameCurrent = React.useCallback(async () => {
    const values = await api.ask('重命名 / 移动', [
      { name: 'to', label: '新路径（相对工作区）', initial: path, required: true, hint: '改名或换目录都填完整新路径；目标已存在会被拒绝' },
    ], '重命名')
    const to = values === null ? '' : fieldText(values, 'to')
    if (to.length === 0 || to === path) return
    setBusy(true)
    setFailed(null)
    try {
      await api.renameFile(path, to)
      onPathChanged(path, to)
    } catch (error) {
      setFailed(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }, [api, onPathChanged, path])

  const deleteCurrent = React.useCallback(async () => {
    if (!window.confirm(`删除「${path}」？文件会移入 .mma/trash，可手动恢复。`)) return
    setBusy(true)
    setFailed(null)
    try {
      await api.deleteFile(path)
      setFailed('文件已移入 .mma/trash')
    } catch (error) {
      setFailed(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }, [api, path])

  const toolbar: React.ReactNode[] = []
  toolbar.push(
    <span key="name" style={{ ...monoStyle, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
      {path}
    </span>,
  )
  if (kind === 'text') {
    toolbar.push(
      <TextPager
        key="pager"
        page={textPages.length}
        hasMore={!textEof && textPages.length > 0}
        loadingMore={loadingMore}
        onLoadMore={loadMoreText}
        loadedLines={textPages.reduce((sum, page) => sum + page.split('\n').length, 0)}
        truncated={false}
      />,
    )
  }
  if (textBytes !== null) toolbar.push(
    <span key="size" style={{ fontSize: 11, opacity: 0.55 }}>{bytesLabel(textBytes)}</span>,
  )
  if (kind === 'image' && binary !== null) {
    toolbar.push(
      <span key="zoom" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
        <ActionButton label="−" small onClick={() => setImageScale((scale) => Math.max(0.25, scale - 0.25))} />
        <span style={{ fontSize: 11, opacity: 0.65 }}>{Math.round(imageScale * 100)}%</span>
        <ActionButton label="＋" small onClick={() => setImageScale((scale) => Math.min(4, scale + 0.25))} />
        <ActionButton label="100%" small onClick={() => setImageScale(1)} />
      </span>,
    )
  }
  if (kind === 'text' && !editing) toolbar.push(<ActionButton key="edit" label="编辑" small onClick={startEdit} busy={busy} />)
  if (editing) {
    toolbar.push(<ActionButton key="save" label="保存" primary small onClick={saveEdit} busy={busy} />)
    toolbar.push(<ActionButton key="cancel" label="取消" small onClick={() => setEditing(false)} busy={busy} />)
  }
  toolbar.push(<ActionButton key="rename" label="重命名" small onClick={renameCurrent} busy={busy} />)
  toolbar.push(<ActionButton key="delete" label="删除" small onClick={deleteCurrent} busy={busy} />)
  toolbar.push(<span key="spacer" style={{ flex: 1 }} />)
  toolbar.push(<ActionButton key="ai" label="让 AI 解释" small onClick={() => onAskAi(path)} />)
  toolbar.push(<ActionButton key="download" label="下载" small onClick={download} />)

  let body: React.ReactNode
  if (failed !== null) {
    body = <div style={{ padding: 24, fontSize: 13, opacity: 0.65 }}>{failed}</div>
  } else if (editing) {
    body = (
      <textarea
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        spellCheck={false}
        style={{ flex: 1, width: '100%', boxSizing: 'border-box', resize: 'none', border: 0, outline: 0, padding: 16, background: 'transparent', color: 'inherit', fontSize: 12, lineHeight: 1.55, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}
      />
    )
  } else if (kind === 'image' && binary !== null) {
    body = (
      <div style={{ flex: 1, overflow: 'auto', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: 16 }}>
        <img src={binary.url} alt={basename(path)} style={{ maxWidth: `${100 * imageScale}%`, width: `${100 * imageScale}%`, borderRadius: 6 }} />
        {binary.truncated && <div style={mutedStyle}>文件过大，仅显示前一段</div>}
      </div>
    )
  } else if (kind === 'pdf') {
    body =
      binary !== null ? (
        // 同样自绘：<embed> 会被 Chromium 套一圈浏览器自己的查看器外壳（见 pdf-reader.tsx）。
        <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', padding: '0 8px 8px' }}>
          <PdfReader
            key={path}
            bytes={binary.bytes}
            name={basename(path)}
            lib={PDFJS_LIB as unknown as PdfJsLib}
            workerGzipBase64={PDFJS_WORKER_GZIP_BASE64}
          />
        </div>
      ) : (
        <div style={{ padding: 24, fontSize: 13, opacity: 0.6 }}>正在加载 PDF…</div>
      )
  } else if (kind === 'text' && textPages.length > 0) {
    body = (
      <div style={{ flex: 1, overflow: 'auto', padding: 16 }}>
        <pre style={{ margin: 0, fontSize: 12, lineHeight: 1.55, whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}>
          {textPages.join('\n')}
        </pre>
      </div>
    )
  } else if (kind === 'text') {
    body = <div style={{ padding: 24, fontSize: 13, opacity: 0.6 }}>正在加载…</div>
  } else {
    body = (
      <div style={{ padding: 24, fontSize: 13, opacity: 0.65 }}>
        该类型不支持内嵌预览。可以用「下载」保存，或「让 AI 解释」获取建议。
      </div>
    )
  }

  return (
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', minWidth: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px', borderBottom: '1px solid rgba(127,127,127,0.25)', flexWrap: 'wrap', flexShrink: 0 }}>{toolbar}</div>
      {body}
    </div>
  )
}

/**
 * 容器宽度：右栏可宽可窄、还能拖成浮窗，布局按实测宽度分档而不是按窗口。
 *
 * 注意：这个 effect 只在挂载时绑一次 ResizeObserver，靠的是 ref 在挂载那一刻
 * 已经指向真实元素。如果哪天要在「ref 会换到另一个根元素」的场景用它（比如
 * 同一个组件里切换两个不同的根），光靠 [] 不够——ref.current 变化不会触发渲染，
 * 观察器会留在第一个元素上，宽度从此不再更新。
 */
function useWidth<T extends HTMLElement>(): [React.RefObject<T>, number] {
  const ref = React.useRef<T>(null)
  const [width, setWidth] = React.useState(0)
  React.useEffect(() => {
    const element = ref.current
    if (element === null) return undefined
    const update = (): void => setWidth(element.clientWidth)
    update()
    if (typeof ResizeObserver !== 'function') {
      window.addEventListener('resize', update)
      return () => window.removeEventListener('resize', update)
    }
    const observer = new ResizeObserver(update)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  return [ref, width]
}

/** 自检结果在模块里缓存一分钟：切视图会重挂组件，不该每次都 spawn 六个进程。 */
const probeMemo: { report: ProbeReport | null } = { report: null }
const PROBE_TTL_MS = 60_000

/** 与宿主 src/intake/upload.ts 的白名单保持一致；选错的文件会被宿主拒掉并回一条明确原因。 */
const INTAKE_ACCEPT: Record<IntakeKind, string> = {
  problem: '.pdf,.png,.jpg,.jpeg,.webp,.bmp,.txt,.md,.tex,.docx,.doc,.zip,.rar,.7z',
  data: '.csv,.tsv,.xlsx,.xls,.json,.txt,.mat,.sav,.dta,.zip,.rar,.7z',
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunk = 0x8000
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk))
  }
  return btoa(binary)
}

/**
 * 开赛材料收件箱：把赛题原文与数据附件拖进项目，顺带报一遍本机工具链。
 *
 * 它只做「收」——落盘到 problems/ 与 data/，不解析、不建模。真正的流水线仍由 agent
 * 调 mma_* 工具跑；这里存在的意义是让用户在同一个面板里把材料备齐，并提前知道
 * xelatex / matplotlib 有没有装，而不是跑到排版那一步才发现编不出 PDF。
 */
function IntakeCard({ api }: { api: ExplorerApi }) {
  const [entries, setEntries] = React.useState<IntakeEntry[] | null>(null)
  const [report, setReport] = React.useState<ProbeReport | null>(probeMemo.report)
  const [probing, setProbing] = React.useState(false)
  const [uploading, setUploading] = React.useState<IntakeKind | null>(null)
  const [message, setMessage] = React.useState<string | null>(null)
  const [hover, setHover] = React.useState<IntakeKind | null>(null)
  const [collapsed, setCollapsed] = React.useState(false)
  const [showProbe, setShowProbe] = React.useState(false)
  const problemInput = React.useRef<HTMLInputElement | null>(null)
  const dataInput = React.useRef<HTMLInputElement | null>(null)
  const projectDir = api.projectDir()

  const reload = React.useCallback(() => {
    if (projectDir === null) {
      setEntries([])
      return
    }
    let alive = true
    api.intake
      .load()
      .then((next) => alive && setEntries(next ?? []))
      .catch(() => alive && setEntries([]))
    return () => {
      alive = false
    }
  }, [api, projectDir])

  React.useEffect(() => reload(), [reload])

  const runProbe = React.useCallback(() => {
    if (projectDir === null) return
    setProbing(true)
    api.intake
      .probe()
      .then((next) => {
        if (next === null) return
        probeMemo.report = next
        setReport(next)
      })
      .catch((error: unknown) => api.report(error))
      .finally(() => setProbing(false))
  }, [api, projectDir])

  // 挂载时只在缓存过期（或从没探过）时才跑，避免每次切到「文件」页都 spawn 六个进程。
  React.useEffect(() => {
    if (projectDir === null) return
    const checkedAt = probeMemo.report === null ? Number.NaN : Date.parse(probeMemo.report.checkedAt)
    if (Number.isNaN(checkedAt) || Date.now() - checkedAt > PROBE_TTL_MS) runProbe()
  }, [projectDir, runProbe])

  const upload = React.useCallback(
    async (kind: IntakeKind, files: FileList | File[] | null) => {
      const list = files === null ? [] : Array.from(files)
      if (list.length === 0) return
      setUploading(kind)
      setMessage(null)
      try {
        for (const file of list) {
          const bytes = new Uint8Array(await file.arrayBuffer())
          await api.intake.upload(kind, file.name, bytesToBase64(bytes))
        }
        setMessage(`已存入 ${kind === 'problem' ? 'problems' : 'data'}/：${list.map((file) => file.name).join('、')}`)
        reload()
      } catch (error) {
        // 宿主的拒绝原因写在 message 里（格式不支持 / 太大 / 命名非法），就地显示，不再弹全局提示。
        setMessage(error instanceof Error ? error.message : String(error))
      } finally {
        setUploading(null)
      }
    },
    [api, reload],
  )

  const remove = React.useCallback(
    async (path: string) => {
      setMessage(null)
      try {
        await api.intake.remove(path)
        reload()
      } catch (error) {
        setMessage(error instanceof Error ? error.message : String(error))
      }
    },
    [api, reload],
  )

  const problemCount = entries === null ? 0 : entries.filter((entry) => entry.kind === 'problem').length
  const dataCount = entries === null ? 0 : entries.filter((entry) => entry.kind === 'data').length

  if (projectDir === null) return null

  if (collapsed) {
    return (
      <div style={{ padding: '6px 10px', borderBottom: '1px solid rgba(127,127,127,0.2)' }}>
        <span onClick={() => setCollapsed(false)} style={{ cursor: 'pointer', fontSize: 12, opacity: 0.75 }}>
          开赛材料（赛题 {problemCount} · 数据 {dataCount}） 展开
        </span>
      </div>
    )
  }

  const dropZone = (kind: IntakeKind, title: string, hint: string, input: React.RefObject<HTMLInputElement>) => (
    <div
      onClick={() => input.current?.click()}
      onDragOver={(event) => {
        event.preventDefault()
        setHover(kind)
      }}
      onDragLeave={() => setHover(null)}
      onDrop={(event) => {
        event.preventDefault()
        setHover(null)
        void upload(kind, event.dataTransfer.files)
      }}
      title={`${hint}；支持 ${INTAKE_ACCEPT[kind]}`}
      style={{
        flex: 1,
        minWidth: 0,
        cursor: 'pointer',
        border: `1px dashed ${hover === kind ? 'rgba(80,140,255,0.9)' : 'rgba(127,127,127,0.45)'}`,
        background: hover === kind ? 'rgba(80,140,255,0.1)' : 'transparent',
        borderRadius: 8,
        padding: '7px 8px',
        textAlign: 'center',
      }}
    >
      <div style={{ fontSize: 12 }}>{uploading === kind ? '上传中…' : title}</div>
      <div style={{ ...mutedStyle, fontSize: 10, marginTop: 2 }}>{hint}</div>
    </div>
  )

  const probeRow = (item: ProbeItem) => (
    <div key={item.id} style={{ display: 'flex', gap: 6, alignItems: 'baseline', fontSize: 11, lineHeight: 1.5 }} title={item.hint}>
      <span style={{ color: item.ok ? '#2e9e5b' : '#c25e5e', width: 10, flexShrink: 0 }}>{item.ok ? '✓' : '✗'}</span>
      <span style={{ flexShrink: 0 }}>{item.label}</span>
      <span style={{ ...mutedStyle, fontSize: 10, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {item.ok ? item.version ?? '已安装' : '缺失'}
      </span>
    </div>
  )

  return (
    <div style={{ padding: '8px 10px', borderBottom: '1px solid rgba(127,127,127,0.2)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 6 }}>
        <span style={{ fontSize: 12, fontWeight: 600 }}>开赛材料</span>
        <span onClick={() => setCollapsed(true)} style={{ ...mutedStyle, fontSize: 10, cursor: 'pointer' }}>
          收起
        </span>
      </div>

      <div style={{ display: 'flex', gap: 6 }}>
        {dropZone('problem', '上传赛题', 'PDF / 图片 / 题干', problemInput)}
        {dropZone('data', '上传数据', 'Excel / CSV / 压缩包', dataInput)}
      </div>
      <input
        ref={problemInput}
        type="file"
        multiple
        accept={INTAKE_ACCEPT.problem}
        style={{ display: 'none' }}
        onChange={(event) => {
          void upload('problem', event.target.files)
          event.target.value = ''
        }}
      />
      <input
        ref={dataInput}
        type="file"
        multiple
        accept={INTAKE_ACCEPT.data}
        style={{ display: 'none' }}
        onChange={(event) => {
          void upload('data', event.target.files)
          event.target.value = ''
        }}
      />

      {message !== null && (
        <div style={{ fontSize: 11, marginTop: 6, color: message.startsWith('已存入') ? '#2e9e5b' : '#c25e5e', wordBreak: 'break-all' }}>
          {message}
        </div>
      )}

      {entries !== null && entries.length > 0 && (
        <div style={{ marginTop: 6 }}>
          {entries.slice(0, 4).map((entry) => (
            <div key={entry.path} style={{ display: 'flex', gap: 6, alignItems: 'baseline', fontSize: 11, lineHeight: 1.6 }} title={entry.path}>
              <span style={{ ...mutedStyle, fontSize: 10, flexShrink: 0 }}>{entry.kind === 'problem' ? '赛题' : '数据'}</span>
              <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{entry.name}</span>
              <span style={{ ...mutedStyle, fontSize: 10, flexShrink: 0 }}>{bytesLabel(entry.bytes)}</span>
              <span
                onClick={() => void remove(entry.path)}
                title="删除（进 .mma/trash，可恢复）"
                style={{ cursor: 'pointer', opacity: 0.5, flexShrink: 0 }}
              >
                ✕
              </span>
            </div>
          ))}
          {entries.length > 4 && (
            <div style={{ ...mutedStyle, fontSize: 10 }}>还有 {entries.length - 4} 个，去文件树的 problems/ 与 data/ 看</div>
          )}
        </div>
      )}
      {entries !== null && entries.length === 0 && (
        <div style={{ ...mutedStyle, fontSize: 10, marginTop: 6 }}>还没有材料。拖文件进上面的框，或点一下选择文件。</div>
      )}

      <div style={{ display: 'flex', gap: 8, alignItems: 'baseline', marginTop: 8 }}>
        <span onClick={() => setShowProbe((value) => !value)} style={{ ...mutedStyle, fontSize: 10, cursor: 'pointer' }}>
          {showProbe ? '▾' : '▸'} 本机环境
        </span>
        <span style={{ ...mutedStyle, fontSize: 10 }}>
          {report === null ? (probing ? '检测中…' : '未检测') : `${report.items.filter((item) => item.ok).length}/${report.items.length} 可用`}
        </span>
        <span onClick={runProbe} style={{ ...mutedStyle, fontSize: 10, cursor: probing ? 'default' : 'pointer' }}>
          {probing ? '检测中…' : '重新检测'}
        </span>
      </div>
      {showProbe && report !== null && (
        <div style={{ marginTop: 4 }}>
          {report.items.map(probeRow)}
          {!report.shellAvailable && <div style={{ ...mutedStyle, fontSize: 10 }}>宿主 shell 不可用，以上结果不可信</div>}
        </div>
      )}
    </div>
  )
}

function FileExplorer({ api, projectDirs, onAskAi, revision }: { api: ExplorerApi; projectDirs: Record<string, string> | undefined; onAskAi: (path: string) => void; revision: number }) {
  // 右栏窄到放不下两栏时，列表与预览二选一；宽了就并排——省掉一个「文件树」开关。
  const [boxRef, width] = useWidth<HTMLDivElement>()
  const stacked = width > 0 && width < 520
  const [groups, setGroups] = React.useState<FileGroup[] | null>(null)
  const [query, setQuery] = React.useState('')
  const [searching, setSearching] = React.useState(false)
  const [searchTruncated, setSearchTruncated] = React.useState(false)
  const [collapsed, setCollapsed] = React.useState<Record<string, boolean>>({})
  const [tabs, setTabs] = React.useState<string[]>([])
  const [active, setActive] = React.useState<string | null>(null)
  const [sessionId, setSessionId] = React.useState<string | null>(null)
  const [refreshTick, setRefreshTick] = React.useState(0)

  // 加载文件树；会话变化或手动刷新时重载。
  React.useEffect(() => {
    let alive = true
    api
      .loadGroups()
      .then((result) => {
        if (!alive) return
        if (result === null) {
          setGroups([])
          setSessionId(null)
          return
        }
        setGroups(result.groups)
        setSessionId(result.sessionId)
      })
      .catch(() => alive && setGroups([]))
    return () => {
      alive = false
    }
    // revision 是面板实例的数据版本：任何写操作完成后 +1，这里据此重取文件树。
    // 原来吃 window 上的 mathmodel:changed 广播，会连带别的会话/分栏的改动一起重取。
  }, [api, refreshTick, revision])


  // 搜索防抖：300ms 后走宿主搜索（覆盖扫描根之外的文件）。
  React.useEffect(() => {
    if (query.trim().length === 0) {
      setSearchTruncated(false)
      let alive = true
      api
        .loadGroups()
        .then((result) => {
          if (!alive) return
          setGroups(result?.groups ?? [])
          setSessionId(result?.sessionId ?? null)
        })
        .catch(() => alive && setGroups([]))
      return () => {
        alive = false
      }
    }
    let alive = true
    setSearching(true)
    const timer = window.setTimeout(() => {
      api
        .search(query.trim())
        .then((result) => {
          if (!alive) return
          setGroups(result === null ? [] : result.groups)
          setSearchTruncated(result?.truncated === true)
        })
        .finally(() => alive && setSearching(false))
    }, 300)
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [api, query])

  const openFile = React.useCallback((path: string) => {
    setTabs((tabsNow) => (tabsNow.includes(path) ? tabsNow : [...tabsNow, path].slice(-8)))
    setActive(path)
  }, [])

  /** 窄档下预览独占一屏，需要一条明确的回头路。 */
  const backToList = React.useCallback(() => setActive(null), [])

  const closeTab = React.useCallback((path: string) => {
    setTabs((tabsNow) => {
      const next = tabsNow.filter((item) => item !== path)
      setActive((activeNow) => (activeNow === path ? next[next.length - 1] ?? null : activeNow))
      return next
    })
  }, [])

  const renamePath = React.useCallback((from: string, to: string) => {
    setTabs((tabsNow) => tabsNow.map((item) => item === from ? to : item))
    setActive((activeNow) => activeNow === from ? to : activeNow)
  }, [])

  const createFile = React.useCallback(async () => {
    const values = await api.ask('新建文件', [
      { name: 'path', label: '新文件路径（相对工作区）', initial: 'paper/notes.md', required: true },
      { name: 'content', label: '文件内容（可留空）', kind: 'area' },
    ], '创建')
    if (values === null) return
    const created = fieldText(values, 'path')
    if (created.length === 0) return
    try {
      const result = await api.createFile(created, (values.content ?? '').replace(/\r\n/g, '\n'))
      if (!result.created) throw new Error(`文件已存在，未覆盖：${created}`)
      openFile(created)
    } catch (error) {
      api.report(error)
    }
  }, [api, openFile])

  const rootDirs = React.useMemo(() => Object.values(projectDirs ?? {}).join('、'), [projectDirs])

  const sidebar = (
    <div style={{
      width: stacked ? '100%' : EXPLORER_WIDTH,
      flexShrink: 0,
      display: stacked && active !== null ? 'none' : 'flex',
      flexDirection: 'column',
      borderRight: stacked ? 'none' : '1px solid rgba(127,127,127,0.25)',
      minHeight: 0,
      minWidth: 0,
    }}>
      <IntakeCard api={api} />
      <div style={{ padding: '8px 10px' }}>
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="搜文件"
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
          }}
        />
        <div style={{ ...mutedStyle, marginTop: 6, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span>{sessionId === null ? '未绑定会话' : `已连接会话 ${sessionId.slice(0, 8)}`}</span>
          <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}>
            <ActionButton label="新建" small onClick={createFile} />
            <span onClick={() => setRefreshTick((tick) => tick + 1)} style={{ cursor: 'pointer' }}>
              {searching ? '搜索中…' : '刷新'}
            </span>
          </span>
        </div>
      </div>
      <div style={{ flex: 1, overflowY: 'auto', paddingBottom: 8 }}>
        {groups === null && <div style={{ padding: '10px 12px', ...mutedStyle }}>正在读取文件树…</div>}
        {groups !== null && groups.length === 0 && (
          <div style={{ padding: '10px 12px', ...mutedStyle }}>
            {query.trim().length > 0 ? '没有匹配的文件。' : `没有可显示的文件（扫描 ${rootDirs || '根目录'}）。`}
          </div>
        )}
        {groups?.map((group) => {
          const isCollapsed = collapsed[group.key] === true
          return (
            <div key={group.key}>
              <GroupHeader
                label={group.label}
                count={group.files.length}
                collapsed={isCollapsed}
                onToggle={() => setCollapsed((state) => ({ ...state, [group.key]: !state[group.key] }))}
              />
              {!isCollapsed && group.files.map((file) => (
                <FileRow key={file.path} path={file.path} active={active === file.path} onOpen={() => openFile(file.path)} />
              ))}
            </div>
          )
        })}
        {searchTruncated && <div style={{ padding: '6px 12px', ...mutedStyle }}>结果过多已截断，换更精确的关键词。</div>}
      </div>
    </div>
  )

  return (
    <div ref={boxRef} style={{ flex: 1, display: 'flex', minHeight: 0, minWidth: 0 }}>
      {sidebar}
      <div style={{ flex: 1, minHeight: 0, display: stacked && active === null ? 'none' : 'flex', flexDirection: 'column', minWidth: 0 }}>
        {stacked && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '5px 8px', borderBottom: '1px solid rgba(127,127,127,0.25)', fontSize: 12 }}>
            <span onClick={backToList} style={{ cursor: 'pointer', opacity: 0.75 }}>‹ 文件列表</span>
            <span style={{ flex: 1 }} />
            <span style={{ ...mutedStyle, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 180 }} title={active ?? ''}>
              {active === null ? '' : basename(active)}
            </span>
          </div>
        )}
        {tabs.length > 0 && (
          <div style={{ display: 'flex', gap: 2, padding: '4px 8px 0', borderBottom: '1px solid rgba(127,127,127,0.25)', overflowX: 'auto' }}>
            {tabs.map((path) => (
              <div
                key={path}
                onClick={() => setActive(path)}
                title={path}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '5px 10px',
                  fontSize: 12,
                  cursor: 'pointer',
                  borderRadius: '8px 8px 0 0',
                  background: active === path ? 'rgba(127,127,127,0.16)' : 'transparent',
                  whiteSpace: 'nowrap',
                }}
              >
                <span style={{ maxWidth: 200, overflow: 'hidden', textOverflow: 'ellipsis' }}>{basename(path)}</span>
                <span
                  onClick={(event) => {
                    event.stopPropagation()
                    closeTab(path)
                  }}
                  style={{ opacity: 0.5, padding: '0 2px' }}
                >
                  ×
                </span>
              </div>
            ))}
          </div>
        )}
        {active !== null ? (
          <FileView key={active} api={api} path={active} onAskAi={onAskAi} onPathChanged={renamePath} />
        ) : (
          <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 13, opacity: 0.55, textAlign: 'center', padding: 20 }}>
            在文件列表里选一个文件预览；文本可直接编辑、新建、重命名或删除，
            <br />
            「让 AI 解释」只是可选的辅助入口。
          </div>
        )}
      </div>
    </div>
  )
}

// ── 流水线视图（0.5.0） ─────────────────────────────────────────────────────

type WorkflowRaw = {
  template?: unknown
  decisions?: Array<{ step?: unknown; decision?: unknown; comment?: unknown; at?: unknown }>
}
type ReviewRoundRaw = {
  round?: unknown
  reviewer?: unknown
  executor?: unknown
  score?: unknown
  reviewedAt?: unknown
  decision?: unknown
  reflections?: unknown
  ethicalConcerns?: unknown
  dimensions?: Record<string, unknown> | null
  opinions?: Array<{ reviewer?: unknown; dimensions?: Record<string, unknown> }> | null
}
type ReviewRaw = { rounds?: ReviewRoundRaw[] }

/** 面板展示用的维度简表：只取元审后最能说明问题的四项 + 总评。 */
type RoundDims = { soundness: number; presentation: number; contribution: number; originality: number; overall: number }

type PipelineStep = {
  step: string
  title: string
  status: 'done' | 'active' | 'awaiting-approval' | 'pending'
  gate: boolean
  missing: string[]
  comment?: string
}

type PipelineModel =
  | { kind: 'no-session' }
  | { kind: 'no-workspace' }
  | { kind: 'no-project'; sessionId: string }
  | {
      kind: 'ok'
      sessionId: string
      title: string
      started: boolean
      template: 'contest' | 'research'
      steps: PipelineStep[]
      complete: boolean
      rounds: Array<{
        round: number
        reviewer: string
        executor: string
        score: number
        reviewedAt: string
        decision?: string
        reflections?: number
        ethicalConcerns?: boolean
        dims?: RoundDims
        spread?: number
      }>
      reviewPassed: boolean
    }

const STEP_TITLE: Record<string, string> = {
  modeling: '赛题分析与建模',
  coding: '编码与图表',
  writing: '论文撰写',
  verify: '校验',
  survey: '文献综述',
  idea: '想法生成',
  novelty: '新颖性验证',
  experiment: '实验闭环',
  review: '对抗审稿',
}
const PIPELINE_STEPS: Record<'contest' | 'research', string[]> = {
  contest: ['modeling', 'coding', 'writing', 'verify'],
  research: ['survey', 'idea', 'novelty', 'experiment', 'writing', 'review'],
}
const PIPELINE_GATES: Record<'contest' | 'research', string[]> = {
  contest: ['modeling', 'verify'],
  research: ['novelty', 'experiment', 'review'],
}
/** 面板不知道宿主配置的达标线，按默认 80 展示；精确判定以 mma_review 为准。 */
const CLIENT_PASS_SCORE = 80

function lastDecision(workflow: WorkflowRaw | null, step: string): { decision: string; comment?: string } | null {
  const decisions = workflow?.decisions ?? []
  for (let i = decisions.length - 1; i >= 0; i -= 1) {
    const item = decisions[i]
    if (item?.step === step && (item.decision === 'approve' || item.decision === 'revise')) {
      return { decision: item.decision, ...(typeof item.comment === 'string' ? { comment: item.comment } : {}) }
    }
  }
  return null
}

/** 与宿主同口径的简化步骤推导：面板只回答「产物在不在」，精确检查以工具为准。 */
async function loadPipelineModel(ctx: PanelContext, sessionId: string, signal?: AbortSignal): Promise<PipelineModel> {
  if (projectDirOf(ctx) === null) return { kind: 'no-workspace' }
  const gateway = ctx.remote.workspaceFiles
  if (!gateway) return { kind: 'no-project', sessionId }
  const project = parseProject((await readWhole(gateway, sessionId, '.mma/project.json', signal))?.text ?? null)
  if (project === null) return { kind: 'no-project', sessionId }
  const dirs = project.dirs ?? {}
  const registry = parseEntries((await readWhole(gateway, sessionId, `${dirs.results ?? 'results'}/registry.json`, signal))?.text ?? null)
  const libraryRaw = await readJson<{ entries?: unknown[] }>(gateway, sessionId, `${dirs.library ?? 'library'}/papers.json`, signal)
  const libraryTotal = Array.isArray(libraryRaw?.entries) ? libraryRaw.entries.length : 0
  const workflow = await readJson<WorkflowRaw>(gateway, sessionId, '.mma/workflow.json', signal)
  const reviewRaw = await readJson<ReviewRaw>(gateway, sessionId, '.mma/review.json', signal)
  const template: 'contest' | 'research' = workflow?.template === 'research' ? 'research' : workflow?.template === 'contest' ? 'contest' : project.kind === 'contest' ? 'contest' : 'research'

  const reportBytes = (name: string) => statBytes(gateway, sessionId, `${dirs.reports ?? 'reports'}/${name}`, signal)
  const modelingBytes = await reportBytes('ANALYSIS_MODELING_REPORT.md')
  const surveyBytes = await reportBytes('LITERATURE_SURVEY.md')
  const ideaBytes = await reportBytes('IDEA_REPORT.md')
  const noveltyBytes = await reportBytes('NOVELTY_REPORT.md')
  const experimentBytes = await reportBytes('EXPERIMENT_REPORT.md')
  const codeFiles = await countFiles(gateway, sessionId, dirs.code ?? 'code', true, signal)
  const figureFiles = await countFiles(gateway, sessionId, dirs.figures ?? 'figures', false, signal)
  const paperMain = typeof project.paperMain === 'string' ? project.paperMain : ''
  const paperBytes = paperMain.length > 0 ? await statBytes(gateway, sessionId, paperMain, signal) : null
  const registryCount = registry.entries.length

  const dim = (value: Record<string, unknown> | null | undefined, key: keyof RoundDims): number =>
    typeof value?.[key] === 'number' ? (value[key] as number) : 0
  const rounds = (reviewRaw?.rounds ?? [])
    .filter((round): round is ReviewRoundRaw & { round: number; score: number } => typeof round?.round === 'number' && typeof round?.score === 'number')
    .map((round) => {
      const opinions = Array.isArray(round.opinions) ? round.opinions : []
      const overalls = opinions
        .map((opinion) => (typeof opinion?.dimensions?.overall === 'number' ? opinion.dimensions.overall : NaN))
        .filter((value) => Number.isFinite(value))
      return {
        round: round.round,
        score: round.score,
        reviewer: typeof round.reviewer === 'string' ? round.reviewer : '?',
        executor: typeof round.executor === 'string' ? round.executor : '?',
        reviewedAt: typeof round.reviewedAt === 'string' ? round.reviewedAt : '',
        ...(typeof round.decision === 'string' ? { decision: round.decision } : {}),
        ...(typeof round.reflections === 'number' ? { reflections: round.reflections } : {}),
        ...(typeof round.ethicalConcerns === 'boolean' ? { ethicalConcerns: round.ethicalConcerns } : {}),
        ...(round.dimensions !== undefined && round.dimensions !== null
          ? { dims: { soundness: dim(round.dimensions, 'soundness'), presentation: dim(round.dimensions, 'presentation'), contribution: dim(round.dimensions, 'contribution'), originality: dim(round.dimensions, 'originality'), overall: dim(round.dimensions, 'overall') } }
          : {}),
        // 多路审稿的分歧幅度：max-min，越大说明这篇论文的结论越不稳。
        ...(overalls.length > 1 ? { spread: Math.max(...overalls) - Math.min(...overalls) } : {}),
      }
    })
    .sort((a, b) => a.round - b.round)
  const latest = rounds[rounds.length - 1]
  const reviewPassed = latest !== undefined && latest.score >= CLIENT_PASS_SCORE

  const nonEmpty = (bytes: number | null) => bytes !== null && bytes > 20
  const doneByStep: Record<string, { done: boolean; missing: string[] }> = {
    modeling: { done: nonEmpty(modelingBytes), missing: nonEmpty(modelingBytes) ? [] : ['缺建模报告'] },
    coding: {
      done: codeFiles > 0 && registryCount > 0 && figureFiles > 0,
      missing: [`脚本 ${codeFiles}、登记 ${registryCount}、图 ${figureFiles}，各至少一个`],
    },
    writing: { done: paperBytes !== null && paperBytes > 0, missing: ['论文主文件不存在或为空'] },
    verify: { done: false, missing: ['以 mma_check / mma_workflow 的结果为准（面板不重跑检查）'] },
    survey: {
      done: libraryTotal > 0 && nonEmpty(surveyBytes),
      missing: [`文献登记 ${libraryTotal} 条（≥1）${nonEmpty(surveyBytes) ? '' : '、缺 LITERATURE_SURVEY.md'}`],
    },
    idea: { done: nonEmpty(ideaBytes), missing: ['缺 IDEA_REPORT.md'] },
    novelty: { done: nonEmpty(noveltyBytes), missing: ['缺 NOVELTY_REPORT.md'] },
    experiment: {
      done: codeFiles > 0 && registryCount > 0 && figureFiles > 0 && nonEmpty(experimentBytes),
      missing: [`脚本 ${codeFiles}、登记 ${registryCount}、图 ${figureFiles}，各至少一个${nonEmpty(experimentBytes) ? '' : '、缺 EXPERIMENT_REPORT.md'}`],
    },
    review: {
      done: reviewPassed,
      missing: latest === undefined ? ['还没有审稿轮次（mma_review）'] : [`最新评分 ${latest.score}，达标线 ${CLIENT_PASS_SCORE}`],
    },
  }

  const gates = PIPELINE_GATES[template]
  const steps: PipelineStep[] = []
  let halted = false
  for (const step of PIPELINE_STEPS[template]) {
    const facts = doneByStep[step] ?? { done: false, missing: [] }
    const gate = gates.includes(step)
    const decision = lastDecision(workflow, step)
    let status: PipelineStep['status']
    if (halted) status = 'pending'
    else if (!facts.done) {
      status = 'active'
      halted = true
    } else if (gate && workflow !== null && decision?.decision !== 'approve') {
      status = 'awaiting-approval'
      halted = true
    } else status = 'done'
    steps.push({
      step,
      title: STEP_TITLE[step] ?? step,
      status,
      gate,
      missing: facts.done ? [] : facts.missing,
      ...(status === 'awaiting-approval' && decision?.comment !== undefined ? { comment: decision.comment } : {}),
    })
  }

  return {
    kind: 'ok',
    sessionId,
    title: project.title ?? '未命名项目',
    started: workflow !== null,
    template,
    steps,
    complete: steps.every((step) => step.status === 'done'),
    rounds,
    reviewPassed,
  }
}

const STEP_STATUS_LABEL: Record<PipelineStep['status'], string> = {
  done: '完成',
  active: '进行中',
  'awaiting-approval': '等你拍板',
  pending: '未开始',
}
const STEP_STATUS_COLOR: Record<PipelineStep['status'], string> = {
  done: '#2e9e5b',
  active: '#4a8fd4',
  'awaiting-approval': '#d4a017',
  pending: 'rgba(127,127,127,0.55)',
}

function PipelinePanel({ model, api }: { model: PipelineModel; api: PanelApi }) {
  if (model.kind === 'no-session') {
    return <div style={{ padding: 24, fontSize: 13, opacity: 0.7 }}>还没有可用的会话。先新建一个以项目目录为工作区的会话。</div>
  }
  if (model.kind === 'no-workspace') return <NoWorkspaceNote api={api} />
  if (model.kind === 'no-project') {
    return (
      <div style={{ padding: 24, fontSize: 13, opacity: 0.7 }}>
        当前会话的工作区里没有 <code>.mma/project.json</code>。先一键初始化项目再启动流水线。
        <div style={{ marginTop: 16 }}>
          <ActionButton label="一键初始化项目" primary onClick={api.startInit} />
        </div>
      </div>
    )
  }

  const awaiting = model.steps.find((step) => step.status === 'awaiting-approval')
  return (
    <div style={{ padding: '12px 16px', fontSize: 13, maxWidth: 900 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, flexWrap: 'wrap', marginBottom: 12 }}>
        <h2 style={{ fontSize: 17, margin: 0 }}>{model.title}</h2>
        <span style={{ border: '1px solid rgba(127,127,127,0.4)', borderRadius: 999, padding: '1px 9px', fontSize: 11 }}>
          {model.template === 'contest' ? '竞赛流水线' : '科研流水线'}
        </span>
        {!model.started && <span style={mutedStyle}>未启动（预览）</span>}
      </div>

      {!model.started && (
        <div style={{ ...cardStyle, borderColor: 'rgba(212,160,23,0.6)' }}>
          <p style={titleStyle}>启动工作流</p>
          <p style={{ margin: '0 0 10px', fontSize: 12, opacity: 0.75 }}>
            启动后按步骤推进，关键处停下来等你拍板；审批与审稿轮次会记录在项目里。
          </p>
          <ActionButton label="启动工作流" primary onClick={api.startWorkflow} />
        </div>
      )}

      {awaiting !== undefined && (
        <div style={{ ...cardStyle, borderColor: 'rgba(212,160,23,0.6)', background: 'rgba(212,160,23,0.08)' }}>
          <p style={titleStyle}>等你拍板：{awaiting.title}</p>
          {awaiting.comment !== undefined && (
            <p style={{ margin: '0 0 8px', fontSize: 12 }}>上次修改意见：{awaiting.comment}</p>
          )}
          <p style={{ margin: '0 0 10px', fontSize: 12, opacity: 0.75 }}>
            产物已齐备。确认通过就继续下一步；要改就填写修改意见，面板会记录并重新等待确认。
          </p>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <ActionButton label="确认继续" primary onClick={() => api.approveGate(awaiting.step)} />
            <ActionButton label="提交修改意见" onClick={() => api.reviseGate(awaiting.step)} />
          </div>
        </div>
      )}

      <div style={cardStyle}>
        <p style={titleStyle}>步骤时间线</p>
        {model.steps.map((step, index) => (
          <div key={step.step} style={{ display: 'flex', gap: 10, padding: '6px 0', borderTop: index > 0 ? '1px solid rgba(127,127,127,0.15)' : 'none' }}>
            <span style={{ width: 10, height: 10, borderRadius: 5, background: STEP_STATUS_COLOR[step.status], display: 'inline-block', marginTop: 4, flexShrink: 0 }} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
                <span style={{ fontWeight: 600 }}>{index + 1}. {step.title}</span>
                {step.gate && <span style={{ fontSize: 10, border: '1px solid rgba(212,160,23,0.6)', borderRadius: 999, padding: '0 6px', color: '#d4a017' }}>审批门</span>}
                <span style={{ fontSize: 11, color: STEP_STATUS_COLOR[step.status] }}>{STEP_STATUS_LABEL[step.status]}</span>
              </div>
              {step.missing.length > 0 && <div style={{ ...mutedStyle, marginTop: 2 }}>{step.missing.join('；')}</div>}
              {step.comment !== undefined && <div style={{ fontSize: 12, marginTop: 2, color: '#d4a017' }}>修改意见：{step.comment}</div>}
            </div>
          </div>
        ))}
        <div style={{ marginTop: 10 }}>
          <ActionButton label="查看精确进度" small onClick={api.startCheck} />
        </div>
      </div>

      <div style={cardStyle}>
        <p style={titleStyle}>写作支撑</p>
        <p style={{ ...mutedStyle, margin: '0 0 10px' }}>
          把散落的产物汇成一页素材、按检索词收集真实引用并自动入库，再把文献库导成 <code>references.bib</code>（与骨架的 <code>#bibliography("references.bib")</code> 对齐）。产物在 reports/ 下，供会话里的 AI 写作时取用。
        </p>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <ActionButton label="生成写作素材包" primary onClick={api.writeupBrief} />
          <ActionButton label="检索引用候选" onClick={api.citeCandidates} />
          <ActionButton label="导出 references.bib" onClick={api.exportBib} />
        </div>
      </div>

      <div style={cardStyle}>
        <p style={titleStyle}>
          对抗审稿{model.rounds.length > 0 ? `（${model.rounds.length} 轮${model.reviewPassed ? '，已达标' : ''}）` : ''}
        </p>
        {model.rounds.length === 0 ? (
          <p style={mutedStyle}>
            还没有审稿轮次。点下方按钮直接跑：宿主当前模型出多路独立评审，Area Chair 合并成元审，数值维度取均值后再反思精炼。
          </p>
        ) : (
          <div>
            {model.rounds.map((round, index) => {
              const previous = model.rounds[index - 1]
              const trend = previous === undefined ? '' : round.score > previous.score ? ' ▲' : round.score < previous.score ? ' ▼' : ' ─'
              return (
                <div key={round.round} style={{ padding: '6px 0', borderTop: index > 0 ? '1px solid rgba(127,127,127,0.15)' : 'none' }}>
                  <div style={{ ...rowStyle, fontSize: 12 }}>
                    <span style={monoStyle}>第 {round.round} 轮</span>
                    <span style={{ fontWeight: 600 }}>{round.score} 分{trend}</span>
                    {round.decision !== undefined && (
                      <span style={{ color: round.decision === 'accept' ? '#2e9e5b' : '#c25e5e', fontWeight: 600 }}>
                        {round.decision === 'accept' ? 'Accept' : 'Reject'}
                      </span>
                    )}
                    {round.ethicalConcerns === true && <span style={{ color: '#c25e5e' }}>伦理标记</span>}
                    <span style={mutedStyle}>评审 {round.reviewer} / 执行 {round.executor}</span>
                  </div>
                  {round.dims !== undefined && (
                    <div style={{ ...rowStyle, fontSize: 11, ...mutedStyle, marginTop: 2 }}>
                      <span>可靠 {round.dims.soundness}/4</span>
                      <span>呈现 {round.dims.presentation}/4</span>
                      <span>贡献 {round.dims.contribution}/4</span>
                      <span>原创 {round.dims.originality}/4</span>
                      <span>总评 {round.dims.overall}/10</span>
                      {round.reflections !== undefined && <span>反思 {round.reflections} 轮</span>}
                      {round.spread !== undefined && <span style={{ color: round.spread >= 3 ? '#c25e5e' : undefined }}>审稿分歧 ±{round.spread}</span>}
                    </div>
                  )}
                </div>
              )
            })}
            <p style={{ ...mutedStyle, fontSize: 11, marginTop: 6 }}>达标线取宿主生效配置（面板显示按 {api.passScore()} 分）；精确判定以 mma_review 为准。</p>
          </div>
        )}
        <div style={{ marginTop: 10, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <ActionButton label="发起下一轮审稿" primary onClick={api.startReview} />
          {model.rounds.length > 0 && <ActionButton label="生成修改清单" onClick={api.makeFixTasks} />}
        </div>
      </div>
    </div>
  )
}

// ── 图表库视图（0.5.0） ─────────────────────────────────────────────────────

type FigureItem = { path: string; kind: 'image' | 'pdf' | 'other' }

const FIGURE_IMAGE_EXT = /\.(png|jpe?g|gif|webp|svg)$/i
const FIGURE_BUDGET = 100

async function listFigures(gateway: WorkspaceFilesGateway, sessionId: string, project: ProjectConfig, signal?: AbortSignal): Promise<FigureItem[]> {
  const dir = project.dirs?.figures ?? 'figures'
  const items: FigureItem[] = []
  let budget = FIGURE_BUDGET
  const walk = async (path: string, depth: number): Promise<void> => {
    if (depth > 2 || budget <= 0) return
    const listing = await settle(() => gateway.list(sessionId, path, signal))
    for (const entry of listing?.entries ?? []) {
      if (budget <= 0) return
      const name = typeof entry?.name === 'string' ? entry.name : ''
      if (name.length === 0) continue
      const childPath = path.length > 0 ? `${path}/${name}` : name
      if (entry?.type === 'directory') {
        budget -= 1
        await walk(childPath, depth + 1)
      } else {
        budget -= 1
        const kind: FigureItem['kind'] = FIGURE_IMAGE_EXT.test(name) ? 'image' : /\.pdf$/i.test(name) ? 'pdf' : 'other'
        items.push({ path: childPath, kind })
      }
    }
  }
  await walk(dir, 1)
  items.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  return items
}

/** 缩略图卡片：自己加载图片二进制，卸载时释放 blob URL。 */
function FigureCard({ item, api, onOpen, onAskAi, onReplan }: {
  item: FigureItem
  api: ExplorerApi
  onOpen: (item: FigureItem, url: string) => void
  onAskAi: (path: string) => void
  onReplan: (path: string) => void
}) {
  const [url, setUrl] = React.useState<string | null>(null)
  const [failed, setFailed] = React.useState(false)

  React.useEffect(() => {
    if (item.kind !== 'image') return undefined
    let alive = true
    let created: string | null = null
    api
      .readBinary(item.path, 8 * 1024 * 1024)
      .then((result) => {
        if (!alive) return
        if (result === null || result.data.byteLength === 0) {
          setFailed(true)
          return
        }
        created = URL.createObjectURL(new Blob([result.data as unknown as BlobPart], { type: 'image/png' }))
        setUrl(created)
      })
      .catch(() => alive && setFailed(true))
    return () => {
      alive = false
      if (created !== null) URL.revokeObjectURL(created)
    }
  }, [api, item.path, item.kind])

  return (
    <div style={{ border: '1px solid rgba(127,127,127,0.3)', borderRadius: 10, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
      <div
        onClick={() => url !== null && onOpen(item, url)}
        style={{ height: 140, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(127,127,127,0.08)', cursor: url !== null ? 'zoom-in' : 'default', overflow: 'hidden' }}
        title={item.path}
      >
        {item.kind === 'image' && url !== null && <img src={url} alt={basename(item.path)} style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />}
        {item.kind === 'image' && url === null && <span style={mutedStyle}>{failed ? '读取失败' : '加载中…'}</span>}
        {item.kind === 'pdf' && <span style={{ fontSize: 12, opacity: 0.7 }}>PDF 图</span>}
        {item.kind === 'other' && <span style={mutedStyle}>{basename(item.path)}</span>}
      </div>
      <div style={{ padding: '6px 8px', display: 'flex', flexDirection: 'column', gap: 6 }}>
        <span style={{ ...monoStyle, fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={item.path}>{basename(item.path)}</span>
        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
          {item.kind === 'image' && <ActionButton label="换画法" primary small onClick={() => onReplan(item.path)} />}
          <ActionButton label="让 AI 解释" small onClick={() => onAskAi(item.path)} />
        </div>
      </div>
    </div>
  )
}

function FiguresPanel({ explorer, load, api, onAskAi, onReplan }: {
  explorer: ExplorerApi
  load: (signal?: AbortSignal) => Promise<{ sessionId: string; items: FigureItem[] } | null>
  api: PanelApi
  onAskAi: (path: string) => void
  onReplan: (path: string) => void
}) {
  const [items, setItems] = React.useState<FigureItem[] | null>(null)
  const [lightbox, setLightbox] = React.useState<{ item: FigureItem; url: string } | null>(null)
  const [scale, setScale] = React.useState(1)
  const [tick, setTick] = React.useState(0)
  const [versions, setVersions] = React.useState<{ path: string; items: FigureVersion[] } | null>(null)
  const [versionPreview, setVersionPreview] = React.useState<{ id: string; url: string } | null>(null)

  const openVersions = (path: string): void => {
    api
      .figureVersions(path)
      .then((list) => setVersions({ path, items: list }))
      .catch(() => setVersions({ path, items: [] }))
  }

  React.useEffect(() => {
    let alive = true
    load()
      .then((result) => alive && setItems(result?.items ?? []))
      .catch(() => alive && setItems([]))
    return () => {
      alive = false
    }
  }, [load, tick])

  const images = items?.filter((item) => item.kind === 'image') ?? []
  const others = items?.filter((item) => item.kind !== 'image') ?? []

  return (
    <div style={{ flex: 1, overflowY: 'auto', padding: '12px 16px' }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, marginBottom: 12 }}>
        <span style={{ fontSize: 14, fontWeight: 600 }}>图表库</span>
        <span style={mutedStyle}>{items === null ? '读取中…' : `${images.length} 张图`}</span>
        <span style={{ flex: 1 }} />
        <span onClick={() => setTick((value) => value + 1)} style={{ ...mutedStyle, cursor: 'pointer' }}>刷新</span>
      </div>
      {items !== null && images.length === 0 && others.length === 0 && (
        <p style={mutedStyle}>figures/ 下还没有图。编码阶段产出的图会集中显示在这里。</p>
      )}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: 12 }}>
        {images.map((item) => (
          <FigureCard key={item.path} item={item} api={explorer} onOpen={(opened, url) => { setLightbox({ item: opened, url }); setScale(1) }} onAskAi={onAskAi} onReplan={onReplan} />
        ))}
      </div>
      {others.length > 0 && (
        <div style={{ marginTop: 16 }}>
          <p style={titleStyle}>矢量图与其他文件</p>
          {others.map((item) => (
            <div key={item.path} style={{ ...rowStyle, fontSize: 12 }}>
              <span style={monoStyle}>{item.path}</span>
              <ActionButton label="让 AI 解释" small onClick={() => onAskAi(item.path)} />
            </div>
          ))}
        </div>
      )}
      {lightbox !== null && (
        <div
          onClick={() => setLightbox(null)}
          style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.6)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 16 }}
        >
          <div onClick={(event) => event.stopPropagation()} style={{ display: 'flex', flexDirection: 'column', gap: 10, maxWidth: '90%', maxHeight: '90%' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#fff', flexWrap: 'wrap' }}>
              <span style={monoStyle}>{lightbox.item.path}</span>
              <span style={{ flex: 1 }} />
              <ActionButton label="−" small onClick={() => setScale((value) => Math.max(0.25, value - 0.25))} />
              <span style={{ fontSize: 11 }}>{Math.round(scale * 100)}%</span>
              <ActionButton label="＋" small onClick={() => setScale((value) => Math.min(4, value + 0.25))} />
              <ActionButton label="换画法" primary small onClick={() => onReplan(lightbox.item.path)} />
              <ActionButton label="历史版本" small onClick={() => openVersions(lightbox.item.path)} />
              <ActionButton label="关闭" small onClick={() => setLightbox(null)} />
            </div>
            <div style={{ overflow: 'auto', display: 'flex', justifyContent: 'center' }}>
              <img src={lightbox.url} alt={basename(lightbox.item.path)} style={{ width: `${100 * scale}%`, maxWidth: 'none', borderRadius: 6 }} />
            </div>
          </div>
        </div>
      )}
      {versions !== null && (
        <div
          onClick={() => { setVersions(null); setVersionPreview(null) }}
          style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1001, padding: 16 }}
        >
          <div
            onClick={(event) => event.stopPropagation()}
            style={{ display: 'flex', flexDirection: 'column', gap: 8, width: 'min(560px, 92%)', maxHeight: '86%', overflowY: 'auto', background: 'rgba(24,24,24,0.97)', color: '#fff', borderRadius: 10, padding: 14 }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 13, fontWeight: 600 }}>历史版本 · {basename(versions.path)}</span>
              <span style={{ flex: 1 }} />
              <ActionButton label="关闭" small onClick={() => { setVersions(null); setVersionPreview(null) }} />
            </div>
            {versions.items.length === 0 ? (
              <p style={{ fontSize: 12, opacity: 0.7, margin: 0 }}>还没有历史备份：点「换画法」重绘一次后，原图与原代码会自动留档在这里。</p>
            ) : (
              versions.items.map((version) => (
                <div key={version.id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, borderTop: '1px solid rgba(255,255,255,0.12)', paddingTop: 6 }}>
                  <span style={{ flex: 1 }}>
                    {new Date(version.createdAt).toLocaleString()} · {(version.bytes / 1024).toFixed(0)} KB{version.hasCode ? ' · 含代码' : ''}
                  </span>
                  {FIGURE_IMAGE_EXT.test(versions.path) && (
                    <ActionButton
                      label="预览"
                      small
                      onClick={() => {
                        explorer
                          .readBinary(`.mma/backups/${version.id}/${versions.path}`, 8 * 1024 * 1024)
                          .then((result) => {
                            if (result === null || result.data.byteLength === 0) return
                            const url = URL.createObjectURL(new Blob([result.data as unknown as BlobPart], { type: 'image/png' }))
                            setVersionPreview((old) => {
                              if (old !== null) URL.revokeObjectURL(old.url)
                              return { id: version.id, url }
                            })
                          })
                          .catch(() => undefined)
                      }}
                    />
                  )}
                  <ActionButton
                    label="恢复"
                    primary
                    small
                    onClick={() => {
                      void api.restoreFigure(versions.path, version.id).then(() => {
                        setTick((value) => value + 1)
                        return api
                          .figureVersions(versions.path)
                          .then((list) => setVersions({ path: versions.path, items: list }))
                          .catch(() => undefined)
                      })
                    }}
                  />
                </div>
              ))
            )}
            {versionPreview !== null && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span style={{ fontSize: 11, opacity: 0.7 }}>预览：{versionPreview.id}</span>
                <img src={versionPreview.url} alt="历史版本预览" style={{ maxWidth: '100%', maxHeight: 320, objectFit: 'contain', borderRadius: 6 }} />
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

// ── 面板外壳 ────────────────────────────────────────────────────────────────

// ── 研究与实验视图（0.7.0） ────────────────────────────────────────────────

type ViewId = 'files' | 'pipeline' | 'research' | 'lab' | 'figures' | 'flow' | 'retain' | 'paper' | 'overview'

/**
 * 赛道：竞赛是「建模→编码→写作→校验」，科研是「综述→想法→新颖性→实验→写作→审稿」。
 * 两条链的产物、工具与页签都不一样，所以面板在入口处就分开，而不是混在一起给六个页。
 */
export type Track = 'contest' | 'research'

export const TRACK_LABEL: Record<Track, string> = { contest: '数模竞赛', research: '科研论文' }

/**
 * 视图集合按赛道分：想法与实验两页只有科研侧有对应工具链
 * （mma_generateIdeas / mma_planExperiments 依赖 .mma/ideas.json），
 * 竞赛项目给这两个入口只会在页面上报「未初始化」，不如不给。
 */
export const VIEWS_BY_TRACK: Record<Track, ViewId[]> = {
  // 「译文」是只读 RetainPDF 成品，「文章」是自己选文件夹自己翻——两个赛道都要，
  // 它们是同一件事的两条路径：别人翻好的，和自己要翻的。
  contest: ['files', 'pipeline', 'figures', 'flow', 'retain', 'paper', 'overview'],
  research: ['files', 'pipeline', 'research', 'lab', 'figures', 'flow', 'retain', 'paper', 'overview'],
}

/** 项目 kind → 赛道。缺省按科研，与宿主 defaultTemplate 同口径。 */
export function trackOfKind(kind: unknown): Track {
  return kind === 'contest' ? 'contest' : 'research'
}

/** 赛道 → 初始化时预选的项目 kind（科研侧的 kind 叫 paper，不是 research）。 */
export function kindOfTrack(track: Track): 'contest' | 'paper' {
  return track === 'contest' ? 'contest' : 'paper'
}

export function viewsForTrack(track: Track): ViewId[] {
  return VIEWS_BY_TRACK[track]
}

/** 赛道选择记在 localStorage：下次打开还停在你上次用的那条链上。 */
const TRACK_STORAGE_KEY = 'mathmodel.track'

/**
 * 你显式选过的赛道；从没选过返回 null。
 * 与「默认竞赛」分开，是为了让初始化表单能区分「你选了竞赛」和「你还没选」——
 * 后者应该让探测出来的 kind 建议说话，前者不该被探测结果覆盖。
 */
function readStoredTrack(): Track | null {
  try {
    const raw = window.localStorage.getItem(TRACK_STORAGE_KEY)
    return raw === 'contest' || raw === 'research' ? raw : null
  } catch {
    // 隐私模式或沙箱里 localStorage 可能直接抛错：记住偏好是加分项，不该拦住建面板。
    return null
  }
}

function storeTrack(track: Track): void {
  try {
    window.localStorage.setItem(TRACK_STORAGE_KEY, track)
  } catch {
    // 同上：写不进去就只是不记住。
  }
}

type IdeaRow = {
  name: string
  title: string
  experiment: string
  interestingness: number
  feasibility: number
  novelty: number
  novel?: boolean
  evidence: string[]
  reflections?: number
  /** 对擂数据（0.22.0 对擂排序写回档案）；没有参加过对擂就没有这两个字段 */
  duelWins?: number
  duelBattles?: number
}

type ResearchModel =
  | { kind: 'no-session' }
  | { kind: 'no-workspace' }
  | { kind: 'no-project' }
  | { kind: 'ok'; sessionId: string; ideas: IdeaRow[]; direction: string; report: string; hasReport: boolean; libraryTotal: number }

type LabRunRow = {
  run: number
  status: 'passed' | 'failed' | 'timeout'
  exitCode: number | null
  durationMs: number
  recordedKeys: string[]
  change?: string
  command: string
  outDir: string
  stderrTail: string
  stdoutTail: string
}

type LabModel =
  | { kind: 'no-session' }
  | { kind: 'no-workspace' }
  | { kind: 'no-project' }
  | {
      kind: 'ok'
      sessionId: string
      title: string
      idea?: string
      script: string
      plan: string[]
      runs: LabRunRow[]
      completed: boolean
      consecutiveFailures: number
      maxRuns: number
      maxIters: number
      registryTotal: number
      ideas: Array<{ name: string; title: string }>
    }

type IdeaBoardRaw = {
  archive?: { direction?: unknown; ideas?: Array<Record<string, unknown>> }
  report?: unknown
  hasReport?: unknown
}

function toIdeaRow(raw: Record<string, unknown>): IdeaRow | null {
  const name = typeof raw.name === 'string' ? raw.name : ''
  const title = typeof raw.title === 'string' ? raw.title : ''
  if (name.length === 0 || title.length === 0) return null
  const numeric = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 5)
  return {
    name,
    title,
    experiment: typeof raw.experiment === 'string' ? raw.experiment : '',
    interestingness: numeric(raw.interestingness),
    feasibility: numeric(raw.feasibility),
    novelty: numeric(raw.novelty),
    ...(typeof raw.novel === 'boolean' ? { novel: raw.novel } : {}),
    evidence: Array.isArray(raw.evidence) ? raw.evidence.filter((key): key is string => typeof key === 'string') : [],
    ...(typeof raw.reflections === 'number' ? { reflections: raw.reflections } : {}),
  }
}

async function loadResearchModel(call: MethodCall): Promise<ResearchModel> {
  const board = await call<IdeaBoardRaw>('ideaBoard', [])
  const ideas = (board?.archive?.ideas ?? []).map(toIdeaRow).filter((row): row is IdeaRow => row !== null)
  return {
    kind: 'ok',
    sessionId: '',
    ideas: ideas.sort((a, b) => b.interestingness + b.feasibility + b.novelty - (a.interestingness + a.feasibility + a.novelty)),
    direction: typeof board?.archive?.direction === 'string' ? board.archive.direction : '',
    report: typeof board?.report === 'string' ? board.report : 'reports/IDEA_REPORT.md',
    hasReport: board?.hasReport === true,
    libraryTotal: 0,
  }
}

type ExperimentBoardRaw = {
  project?: { title?: unknown }
  state?: Record<string, unknown> | null
  limits?: { maxRuns?: unknown; maxIters?: unknown }
  ideas?: Array<{ name?: unknown; title?: unknown }>
  registryTotal?: unknown
}

function toRunRow(raw: unknown): LabRunRow | null {
  if (typeof raw !== 'object' || raw === null) return null
  const record = raw as Record<string, unknown>
  if (typeof record.run !== 'number') return null
  const status = record.status === 'passed' || record.status === 'timeout' ? record.status : 'failed'
  return {
    run: record.run,
    status,
    exitCode: typeof record.exitCode === 'number' ? record.exitCode : null,
    durationMs: typeof record.durationMs === 'number' ? record.durationMs : 0,
    recordedKeys: Array.isArray(record.recordedKeys) ? record.recordedKeys.filter((key): key is string => typeof key === 'string') : [],
    ...(typeof record.change === 'string' ? { change: record.change } : {}),
    command: typeof record.command === 'string' ? record.command : '',
    outDir: typeof record.outDir === 'string' ? record.outDir : '',
    stderrTail: typeof record.stderrTail === 'string' ? record.stderrTail : '',
    stdoutTail: typeof record.stdoutTail === 'string' ? record.stdoutTail : '',
  }
}

async function loadLabModel(call: MethodCall): Promise<LabModel> {
  const board = await call<ExperimentBoardRaw>('experimentBoard', [])
  const state = board?.state ?? null
  const runs = Array.isArray(state?.runs) ? (state.runs as unknown[]).map(toRunRow).filter((row): row is LabRunRow => row !== null) : []
  const ideas = (board?.ideas ?? [])
    .map((idea) => (typeof idea?.name === 'string' ? { name: idea.name, title: typeof idea.title === 'string' ? idea.title : idea.name } : null))
    .filter((idea): idea is { name: string; title: string } => idea !== null)
  return {
    kind: 'ok',
    sessionId: '',
    title: typeof board?.project?.title === 'string' ? board.project.title : '未命名项目',
    ...(typeof state?.idea === 'string' ? { idea: state.idea } : {}),
    script: typeof state?.script === 'string' ? state.script : '',
    plan: Array.isArray(state?.plan) ? (state.plan as unknown[]).filter((item): item is string => typeof item === 'string') : [],
    runs,
    completed: state?.completed === true,
    consecutiveFailures: typeof state?.consecutiveFailures === 'number' ? state.consecutiveFailures : 0,
    maxRuns: typeof board?.limits?.maxRuns === 'number' ? board.limits.maxRuns : 5,
    maxIters: typeof board?.limits?.maxIters === 'number' ? board.limits.maxIters : 4,
    registryTotal: typeof board?.registryTotal === 'number' ? board.registryTotal : 0,
    ideas,
  }
}

const SCORE_COLOR = (value: number): string => (value >= 8 ? '#2e9e5b' : value >= 5 ? '#d4a017' : '#c25e5e')
const VERDICT_LABEL: Record<string, string> = { novel: '新颖', clash: '撞车', unknown: '未判定' }

function verdictOf(idea: IdeaRow): 'novel' | 'clash' | 'unknown' {
  return idea.novel === true ? 'novel' : idea.novel === false ? 'clash' : 'unknown'
}

/** 研究页：想法生成、精炼、删除，逐条新颖性判定，以及文献检索入口。全部按钮直连宿主，不需要和 AI 对话。 */
function ResearchPanel({ model, api }: { model: ResearchModel; api: PanelApi }) {
  const [reportText, setReportText] = React.useState<string | null>(null)
  if (model.kind === 'no-session') {
    return <div style={{ padding: 24, fontSize: 13, opacity: 0.7 }}>还没有可用的会话。先新建一个以项目目录为工作区的会话。</div>
  }
  if (model.kind === 'no-workspace') return <NoWorkspaceNote api={api} />
  if (model.kind === 'no-project') {
    return (
      <div style={{ padding: 24, fontSize: 13, opacity: 0.7 }}>
        当前工作区还没有初始化项目。一键初始化后即可在此生成想法与验证新颖性。
        <div style={{ marginTop: 16 }}>
          <ActionButton label="一键初始化项目" primary onClick={() => void api.startInit()} />
        </div>
      </div>
    )
  }

  const pending = model.ideas.filter((idea) => idea.novel === undefined).length
  return (
    <div style={{ padding: '12px 16px', fontSize: 13, maxWidth: 900 }}>
      <div style={cardStyle}>
        <p style={titleStyle}>想法生成</p>
        <p style={{ ...mutedStyle, margin: '0 0 10px' }}>
          宿主当前模型出题并做多轮反思；已有想法会整体回喂，所以重复点不会出重复题。产物写进 <code>.mma/ideas.json</code> 与 <code>{model.report}</code>。
        </p>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <ActionButton label="生成想法" primary onClick={api.generateIdeas} />
          <ActionButton label="对擂排序" onClick={api.rankIdeas} />
          <ActionButton label="检索文献入库" onClick={api.searchLibrary} />
          {model.hasReport && (
            <ActionButton
              label={reportText === null ? '看 IDEA_REPORT' : '收起报告'}
              onClick={() => {
                if (reportText !== null) {
                  setReportText(null)
                  return
                }
                void api.explorer.readWholeText(model.report).then((text) => setReportText(text ?? '（读不到报告文件）'))
              }}
            />
          )}
        </div>
        {model.direction.length > 0 && <div style={{ ...mutedStyle, marginTop: 8 }}>上轮研究方向：{model.direction}</div>}
        {reportText !== null && <pre style={logStyle}>{reportText}</pre>}
      </div>

      <div style={cardStyle}>
        <p style={titleStyle}>
          想法清单（{model.ideas.length} 条{pending > 0 ? `，${pending} 条待判定` : ''}）
        </p>
        {model.ideas.length === 0 ? (
          <p style={mutedStyle}>还没有想法。点上方「生成想法」，或按 guides/ideation.md 的三条约束手工登记一条。</p>
        ) : (
          <div style={{ maxHeight: 520, overflowY: 'auto' }}>
            {model.ideas.map((idea, index) => {
              const verdict = verdictOf(idea)
              const total = idea.interestingness + idea.feasibility + idea.novelty
              return (
                <div key={idea.name} style={{ padding: '8px 0', borderTop: index > 0 ? '1px solid rgba(127,127,127,0.15)' : 'none' }}>
                  <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
                    <span style={{ fontWeight: 600 }}>{index + 1}. {idea.title}</span>
                    <span style={{ ...monoStyle, opacity: 0.55 }}>{idea.name}</span>
                    <span style={{ fontSize: 11, border: '1px solid rgba(127,127,127,0.4)', borderRadius: 999, padding: '0 7px', color: verdict === 'clash' ? '#c25e5e' : verdict === 'novel' ? '#2e9e5b' : undefined }}>
                      {VERDICT_LABEL[verdict]}
                    </span>
                    <span style={{ ...mutedStyle, marginLeft: 'auto' }}>总分 {total}</span>
                  </div>
                  <div style={{ ...rowStyle, marginTop: 4, fontSize: 12 }}>
                    <span title="重要性" style={{ color: SCORE_COLOR(idea.interestingness) }}>重要 {idea.interestingness}</span>
                    <span title="可行性" style={{ color: SCORE_COLOR(idea.feasibility) }}>可行 {idea.feasibility}</span>
                    <span title="新颖性" style={{ color: SCORE_COLOR(idea.novelty) }}>新颖 {idea.novelty}</span>
                    {idea.reflections !== undefined && <span style={mutedStyle}>反思 {idea.reflections} 轮</span>}
                    {idea.evidence.length > 0 && <span style={mutedStyle}>依据 {idea.evidence.length} 篇</span>}
                    {typeof idea.duelBattles === 'number' && idea.duelBattles > 0 && (
                      <span style={{ ...mutedStyle, color: '#2e9e5b' }}>
                        对擂 {Math.round(((typeof idea.duelWins === 'number' ? idea.duelWins : 0) / idea.duelBattles) * 100)}%（{String(idea.duelWins ?? 0)}/{String(idea.duelBattles)}）
                      </span>
                    )}
                  </div>
                  {idea.experiment.length > 0 && (
                    <div style={{ fontSize: 12, opacity: 0.72, marginTop: 4, lineHeight: 1.5, maxHeight: 60, overflow: 'hidden' }}>{idea.experiment}</div>
                  )}
                  <div style={{ display: 'flex', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
                    <ActionButton label="新颖性验证" small primary onClick={() => api.checkNovelty(idea.name)} />
                    <ActionButton label="精炼" small onClick={() => api.refineIdea(idea.name)} />
                    <ActionButton label="设为实验目标" small onClick={() => api.bindIdea(idea.name)} />
                    <ActionButton label="删除" small onClick={() => api.removeIdea(idea.name)} />
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}

const RUN_STATUS_LABEL: Record<LabRunRow['status'], string> = { passed: '通过', failed: '失败', timeout: '超时' }
const RUN_STATUS_COLOR: Record<LabRunRow['status'], string> = { passed: '#2e9e5b', failed: '#c25e5e', timeout: '#d4a017' }

/** 实验页：一键推进「改码 → 沙箱运行 → 收结果 → 写报告」，带每轮日志与失败现场。 */
function LabPanel({ model, api }: { model: LabModel; api: PanelApi }) {
  const [openRun, setOpenRun] = React.useState<number | null>(null)
  if (model.kind === 'no-session') {
    return <div style={{ padding: 24, fontSize: 13, opacity: 0.7 }}>还没有可用的会话。先新建一个以项目目录为工作区的会话。</div>
  }
  if (model.kind === 'no-workspace') return <NoWorkspaceNote api={api} />
  if (model.kind === 'no-project') {
    return (
      <div style={{ padding: 24, fontSize: 13, opacity: 0.7 }}>
        当前工作区还没有初始化项目，也就没有实验档案。一键初始化后再来。
        <div style={{ marginTop: 16 }}>
          <ActionButton label="一键初始化项目" primary onClick={() => void api.startInit()} />
        </div>
      </div>
    )
  }

  const passed = model.runs.filter((run) => run.status === 'passed').length
  const blocked = model.consecutiveFailures >= model.maxIters
  return (
    <div style={{ padding: '12px 16px', fontSize: 13, maxWidth: 900 }}>
      <div style={{ ...cardStyle, borderColor: blocked ? 'rgba(194,94,94,0.6)' : undefined }}>
        <p style={titleStyle}>实验闭环</p>
        <div style={{ ...rowStyle, ...mutedStyle }}>
          <span>脚本 <code>{model.script || '未指定'}</code></span>
          <span>·</span>
          <span>{model.runs.length}/{model.maxRuns} 次运行（{passed} 通过）</span>
          <span>·</span>
          <span>登记指标 {model.registryTotal} 个</span>
          {model.idea !== undefined && <span>· 绑定想法 <code>{model.idea}</code></span>}
        </div>
        {model.script.length === 0 ? (
          <p style={{ ...mutedStyle, marginTop: 8 }}>
            <code>{model.title}</code> 的代码目录里没有可运行的实验脚本。先放一个进 <code>code/</code>，或在「规划实验」里手动指定。
          </p>
        ) : blocked ? (
          <p style={{ color: '#c25e5e', fontSize: 12, marginTop: 8 }}>
            已连续失败 {model.consecutiveFailures} 次，停在人工介入点。展开最后一次运行的 stderr 看现场，改完脚本再强制续跑。
          </p>
        ) : null}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
          <ActionButton label="跑下一步" primary onClick={() => api.stepExperiment()} />
          <ActionButton label="规划实验" onClick={api.planExperiments} />
          {model.runs.length > 0 && <ActionButton label="生成论文素材" onClick={api.experimentNotes} />}
          {model.completed && <ActionButton label="重新开启" onClick={api.reopenExperiment} />}
          {blocked && <ActionButton label="强制再跑一次" onClick={() => api.stepExperiment({ force: true })} />}
        </div>
      </div>

      {model.plan.length > 0 && (
        <div style={cardStyle}>
          <p style={titleStyle}>实验计划</p>
          {model.plan.map((item, index) => (
            <div key={`${index}-${item.slice(0, 12)}`} style={{ ...rowStyle, fontSize: 12 }}>
              <span style={{ ...monoStyle, opacity: 0.55 }}>{String(index + 1).padStart(2, '0')}</span>
              <span style={{ flex: 1, minWidth: 0 }}>{item}</span>
              {index < model.runs.length && <span style={{ color: '#2e9e5b', fontSize: 11 }}>已跑</span>}
            </div>
          ))}
        </div>
      )}

      <div style={cardStyle}>
        <p style={titleStyle}>运行记录（{model.runs.length}）</p>
        {model.runs.length === 0 ? (
          <p style={mutedStyle}>还没有运行。命令固定为 <code>python {model.script || 'code/experiment.py'} --out_dir=results/run_N</code>，只允许写项目目录。</p>
        ) : (
          [...model.runs].reverse().map((run) => (
            <div key={run.run} style={{ padding: '6px 0', borderTop: '1px solid rgba(127,127,127,0.15)' }}>
              <div style={{ ...rowStyle, cursor: 'pointer' }} onClick={() => setOpenRun(openRun === run.run ? null : run.run)}>
                <span style={{ ...monoStyle, opacity: 0.6 }}>#{run.run}</span>
                <span style={{ color: RUN_STATUS_COLOR[run.status], fontWeight: 600 }}>{RUN_STATUS_LABEL[run.status]}</span>
                <span style={mutedStyle}>{(run.durationMs / 1000).toFixed(1)}s · exit {String(run.exitCode)}</span>
                <span style={{ ...mutedStyle, flex: 1, minWidth: 0 }}>{run.change ?? ''}</span>
                <span style={{ ...monoStyle, fontSize: 11, opacity: 0.6 }}>{run.recordedKeys.length} 指标 · {openRun === run.run ? '收起' : '日志'}</span>
              </div>
              {run.recordedKeys.length > 0 && (
                <div style={{ ...mutedStyle, ...monoStyle, fontSize: 11, marginTop: 2 }}>{run.recordedKeys.join('、')}</div>
              )}
              {openRun === run.run && (
                <div style={{ marginTop: 6 }}>
                  <div style={{ ...monoStyle, fontSize: 11, opacity: 0.7 }}>$ {run.command}</div>
                  {run.stdoutTail.length > 0 && <pre style={logStyle}>{run.stdoutTail}</pre>}
                  {run.stderrTail.length > 0 && <pre style={{ ...logStyle, color: '#c25e5e' }}>{run.stderrTail}</pre>}
                  {run.stdoutTail.length === 0 && run.stderrTail.length === 0 && <div style={mutedStyle}>没有捕获到输出。</div>}
                </div>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  )
}

const logStyle: React.CSSProperties = {
  margin: '4px 0 0',
  padding: '6px 8px',
  borderRadius: 6,
  background: 'rgba(127,127,127,0.1)',
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
  fontSize: 11,
  lineHeight: 1.45,
  whiteSpace: 'pre-wrap',
  wordBreak: 'break-all',
  maxHeight: 180,
  overflowY: 'auto',
}


type PanelApi = {
  overview: () => Promise<PanelModel>
  pipeline: () => Promise<PipelineModel>
  figures: (signal?: AbortSignal) => Promise<{ sessionId: string; items: FigureItem[] } | null>
  research: () => Promise<ResearchModel>
  lab: () => Promise<LabModel>
  explorer: ExplorerApi
  startInit: () => Promise<void>
  /** 未绑工作区时的面板内入口：选目录 → 建工作区 → 打开它的会话。 */
  bindWorkspace: () => Promise<void>
  /** 初始化后的配置入口：改标题 / 语言 / 赛事 / 子问题数，重新走 init 合并配置（骨架不重建）。 */
  editProjectSettings: (project: ProjectConfig) => void
  startCheck: () => void
  /** 编译论文主文件（面板端点走宿主 shell），报错进检查结果区。 */
  compilePaper: () => void
  recordValue: () => void
  addTerm: () => void
  addLibrary: () => void
  searchLibrary: () => void
  setupTranslate: () => void
  startTranslate: () => void
  startWorkflow: () => void
  approveGate: (step: string) => void
  reviseGate: (step: string) => void
  startReview: () => void
  makeFixTasks: () => void
  generateIdeas: () => void
  refineIdea: (name: string) => void
  removeIdea: (name: string) => void
  checkNovelty: (name: string) => void
  /** 0.22.0：写作支撑三件套与想法对擂（对标 AI-Scientist 的 writeup / rank_ideas）。 */
  citeCandidates: () => void
  exportBib: () => void
  writeupBrief: () => void
  rankIdeas: () => void
  bindIdea: (name: string) => void
  planExperiments: () => void
  stepExperiment: (input?: { note?: string; skipCodeChange?: boolean; force?: boolean }) => void
  experimentNotes: () => void
  reopenExperiment: () => void
  replanFigure: (path: string) => void
  /** 0.23.0：交稿打包 / 项目备份 / 图表历史版本 / 篇幅统计。 */
  paperStats: () => Promise<PaperStats | null>
  listExports: () => Promise<ExportEntry[]>
  packageProject: (mode: 'submission' | 'backup') => void
  figureVersions: (path: string) => Promise<FigureVersion[]>
  restoreFigure: (path: string, version: string) => Promise<void>
  /** 通用提示条入口：流程图编辑器这类自带 UI 的视图用它报成功。 */
  notify: (text: string) => void
  /** 生效配置里的审稿达标线；读不到时回退 80 */
  passScore: () => number
  /** RetainPDF 译文来源（直读磁盘，不依赖它的后端进程）。 */
  retain: RetainApi
  /** 本机文章：选文件夹、发起翻译、读译文（自建 OCR + 翻译流水线）。 */
  paper: PaperApi
  /** 译文库的文件夹来源：第三方工具翻好的 PDF 落在任意目录里。 */
  library: LibraryApi
}

function PanelIcon(props: { size?: number } = {}) {
  // 简单的「文档+对勾」线性图标，随主题着色；size 由引导页胶囊与侧栏按钮传入。
  const edge = props.size ?? 16
  return (
    <svg width={edge} height={edge} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true">
      <path d="M3 1.5h7l3 3V14.5H3z" strokeLinejoin="round" />
      <path d="M5.5 8.5l2 2 3.5-4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

/**
 * slot 把 inject face 里的 `hooks: { notice | form | revision: store }` 变成
 * `useNotice` / `useForm` / `useRevision`：一个 store 可以挂多个名字，
 * 每个名字就是一个带选择器的订阅 hook，选择器拿到整个 PanelState。
 */
type StoreHook<T> = (select: (state: PanelState) => T) => T

/** 右栏 tab 的活信息：宿主注入的 hook，正文据此绑定刷新命令。 */
type TabInfo = {
  tab: { actions: { bindCommands: (commands: { refresh?: () => void }) => () => void } }
}

type PanelProps = {
  api: PanelApi
  useNotice: StoreHook<PanelNotice>
  useForm: StoreHook<FormRequest | null>
  useRevision: StoreHook<number>
  useCheck: StoreHook<PanelCheckResult | null>
  dismissNotice: () => void
  clearCheck: () => void
  /** 由 slot 的 hooks.tabInfo 变成的 useTabInfo；缺失时面板照常工作，只是没有快捷键刷新。 */
  useTabInfo?: () => TabInfo
}

function MathModelPanel(props: PanelProps) {
  const [view, setView] = React.useState<ViewId>('files')
  const [trackChoice, setTrackChoice] = React.useState<Track | null>(readStoredTrack)
  const [model, setModel] = React.useState<PanelModel | null>(null)
  const [pipeline, setPipeline] = React.useState<PipelineModel | null>(null)
  const [research, setResearch] = React.useState<ResearchModel | null>(null)
  const [lab, setLab] = React.useState<LabModel | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const [rootRef, rootWidth] = useWidth<HTMLDivElement>()
  const sessionId = React.useMemo(() => props.api.explorer.session(), [props.api])
  const projectDirs = model?.kind === 'ok' ? model.project.dirs : undefined
  // 提示条与表单由实例 store 驱动：同一会话开两个分栏也各弹各的、各结算各的。
  const notice = props.useNotice((state) => state.notice)
  const form = props.useForm((state) => state.form)
  const revision = props.useRevision((state) => state.revision)
  const checkResult = props.useCheck((state) => state.check)

  /**
   * 有项目时赛道跟着项目的 kind 走并且锁死：kind 写在 .mma/project.json 里，
   * 面板上一个开关改不了它，让按钮可点只会让人以为改成功了。
   * 没有项目时才用你上次选的那条链，没选过则默认竞赛。
   */
  const projectKind = model?.kind === 'ok' ? model.project.kind : undefined
  const trackLocked = projectKind !== undefined
  const track: Track = trackLocked ? trackOfKind(projectKind) : (trackChoice ?? 'contest')
  const views = viewsForTrack(track)

  const selectTrack = (next: Track): void => {
    if (trackLocked || next === track) return
    setTrackChoice(next)
    storeTrack(next)
  }

  const reloadOverview = React.useCallback(() => {
    props.api
      .overview()
      .then((loaded) => {
        setModel(loaded)
        setError(null)
      })
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)))
  }, [props.api])

  const reloadPipeline = React.useCallback(() => {
    props.api
      .pipeline()
      .then((loaded) => {
        setPipeline(loaded)
        setError(null)
      })
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)))
  }, [props.api])

  const reloadResearch = React.useCallback(() => {
    props.api
      .research()
      .then((loaded) => setResearch(loaded))
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)))
  }, [props.api])

  const reloadLab = React.useCallback(() => {
    props.api
      .lab()
      .then((loaded) => setLab(loaded))
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)))
  }, [props.api])

  React.useEffect(() => {
    reloadOverview()
  }, [reloadOverview])

  // 右栏自带的刷新命令（快捷键与菜单共用同一条绑定）。绑定在 tab occurrence 上，
  // tab 关闭或更换时宿主会释放它，所以这里只负责在挂载期登记一次。
  const useTabInfo = props.useTabInfo
  const tabActions = useTabInfo === undefined ? undefined : useTabInfo().tab.actions
  // 刷新要做的事每次渲染都变（依赖当前视图），但绑定只该做一次：
  // 把动作放进 ref，绑定的回调读 ref，effect 的依赖里就只剩 tabActions。
  const refreshRef = React.useRef<() => void>(() => undefined)
  refreshRef.current = () => {
    reloadOverview()
    reloadPipeline()
    if (view === 'research') reloadResearch()
    if (view === 'lab') reloadLab()
  }
  React.useEffect(() => {
    if (tabActions === undefined) return undefined
    return tabActions.bindCommands({ refresh: () => refreshRef.current() })
  }, [tabActions])

  // 切赛道后当前视图可能不在新集合里（研究/实验只属于科研）：退回文件页，
  // 已打开的文件与搜索词都在 FileExplorer 自己的状态里，不会丢。
  React.useEffect(() => {
    if (!views.includes(view)) setView('files')
  }, [track, view])

  // 数据版本变了就重取当前可见的视图。原来是 window 上的 mathmodel:changed 广播，
  // 现在每个面板实例只订阅自己的 store：别的会话/分栏的操作不会再把你这份重取一遍。
  React.useEffect(() => {
    if (revision === 0) return
    reloadOverview()
    if (view === 'pipeline' || track === 'research') reloadPipeline()
    if (view === 'research') reloadResearch()
    if (view === 'lab') reloadLab()
  }, [revision, reloadOverview, reloadPipeline, reloadResearch, reloadLab, view, track])

  // 取数跟着「当前赛道的可见视图」走：隐藏的视图不再发 Remote 请求。
  // 科研的阶段条是流水线派生的（2/6 步），所以科研赛道下即使停在文件页也要读它。
  React.useEffect(() => {
    if (view === 'pipeline' || track === 'research') reloadPipeline()
    if (view === 'research') reloadResearch()
    if (view === 'lab') reloadLab()
  }, [reloadPipeline, reloadResearch, reloadLab, view, track])

  // 5 秒兜底轮询：右栏 tab 的会话是固定的（宿主按会话派发正文），这里只负责把
  // 外部改动（AI 写文件、别的工具登记数值）拉回来，切 tab 回来也能看到新内容。
  const [, setSessionTick] = React.useState(0)
  React.useEffect(() => {
    const timer = window.setInterval(() => {
      setSessionTick((tick) => tick + 1)
      if (view === 'overview') reloadOverview()
      if (view === 'pipeline' || track === 'research') reloadPipeline()
      if (view === 'research') reloadResearch()
      if (view === 'lab') reloadLab()
    }, 5000)
    return () => window.clearInterval(timer)
  }, [reloadOverview, reloadPipeline, reloadResearch, reloadLab, view, track])

  /**
   * 阶段条按赛道分口径：
   * - 竞赛是四阶段产物链（建模→编码→写作→校验），就是 deriveStages 算的那四个；
   * - 科研没有这四阶段，它的进度在流水线的六个步骤里，所以只给一个「2/6」计数，
   *   点开总览看步骤详情。硬套竞赛阶段条只会给科研项目显示四个红点。
   */
  const stageStrip =
    model?.kind === 'ok' && track === 'contest' ? (
      <span style={{ display: 'inline-flex', alignItems: 'center', marginLeft: 12 }}>
        {STAGE_ORDER.map((stage, index) => (
          <React.Fragment key={stage}>
            {index > 0 && <span style={{ margin: '0 6px', opacity: 0.35, fontSize: 10 }}>→</span>}
            <StageChip stage={stage} passed={model.stagePassed[stage]} hint={model.stageHints[stage]} />
          </React.Fragment>
        ))}
      </span>
    ) : model?.kind === 'ok' && pipeline?.kind === 'ok' ? (
      <span style={{ ...mutedStyle, marginLeft: 12, whiteSpace: 'nowrap' }} title="科研流水线的步骤进度，详情见总览">
        {pipeline.steps.filter((step) => step.status === 'done').length}/{pipeline.steps.length} 步
        {pipeline.complete ? ' · 完成' : ''}
      </span>
    ) : null

  const VIEW_LABEL: Record<ViewId, string> = { files: '文件', pipeline: '流水线', research: '研究', lab: '实验', figures: '图表库', flow: '流程图', retain: '译文库', paper: '文章', overview: '总览' }
  // 右栏是窄列：第一行放标题与赛道，第二行放该赛道的等分视图条。
  // 宽度 < 420 时阶段条整行不渲染——总览里有同一份信息，窄列里挤成两行反而更难读。
  const showStageStrip = stageStrip !== null && (rootWidth === 0 || rootWidth >= 420)
  const header = (
    <div style={{ flexShrink: 0, borderBottom: '1px solid rgba(127,127,127,0.25)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '7px 10px 4px' }}>
        <PanelIcon />
        <span style={{ fontSize: 13, fontWeight: 600 }}>数模论文</span>
        <span style={{ flex: 1 }} />
        <span
          role="group"
          aria-label="赛道"
          title={trackLocked ? `跟随项目类型（${TRACK_LABEL[track]}），不能在这里改` : '选择要走的链条；没有项目时会按它预选项目类型'}
          style={{ display: 'inline-flex', gap: 2, padding: 2, borderRadius: 999, background: 'rgba(127,127,127,0.12)' }}
        >
          {(Object.keys(TRACK_LABEL) as Track[]).map((name) => {
            const active = track === name
            const dimmed = trackLocked && !active
            return (
              <span
                key={name}
                role="tab"
                aria-selected={active}
                onClick={() => selectTrack(name)}
                style={{
                  padding: '2px 8px',
                  fontSize: 11,
                  whiteSpace: 'nowrap',
                  borderRadius: 999,
                  cursor: trackLocked ? 'default' : 'pointer',
                  opacity: dimmed ? 0.28 : 1,
                  background: active ? 'rgba(127,127,127,0.24)' : 'transparent',
                  fontWeight: active ? 600 : 400,
                }}
              >
                {TRACK_LABEL[name]}
              </span>
            )
          })}
        </span>
      </div>
      {showStageStrip && (
        <div style={{ padding: '0 10px 4px', display: 'flex', flexWrap: 'wrap', alignItems: 'center', fontSize: 11 }}>
          {stageStrip}
        </div>
      )}
      <div style={{ display: 'flex', gap: 0, padding: '0 8px 6px', overflowX: 'auto' }}>
        {views.map((name) => (
          <span
            key={name}
            role="tab"
            aria-selected={view === name}
            onClick={() => setView(name)}
            style={{
              flex: '1 1 0',
              textAlign: 'center',
              whiteSpace: 'nowrap',
              padding: '3px 6px',
              fontSize: 11,
              cursor: 'pointer',
              borderRadius: 6,
              opacity: view === name ? 1 : 0.62,
              background: view === name ? 'rgba(127,127,127,0.16)' : 'transparent',
            }}
          >
            {VIEW_LABEL[name]}
          </span>
        ))}
      </div>
    </div>
  )

  let body: React.ReactNode
  if (view === 'files') {
    body = <FileExplorer api={props.api.explorer} projectDirs={projectDirs} onAskAi={props.api.explorer.askAi} revision={revision} />
  } else if (view === 'figures') {
    body = (
      <FiguresPanel
        explorer={props.api.explorer}
        load={props.api.figures}
        api={props.api}
        onAskAi={props.api.explorer.askAi}
        onReplan={props.api.replanFigure}
      />
    )
  } else if (view === 'flow') {
    body = (
      <FlowPanel
        explorer={props.api.explorer}
        project={model?.kind === 'ok' ? model.project : null}
        notify={props.api.notify}
      />
    )
  } else if (view === 'retain') {
    // 译文库同样是独立数据源：RetainPDF 产物、本机翻译结果、用户添加的目录都与当前项目无关，
    // 没初始化项目、没绑工作区时照样能读。
    body = (
      <TranslateLibraryPanel
        api={{ retain: props.api.retain, paper: props.api.paper, library: props.api.library }}
      />
    )
  } else if (view === 'paper') {
    // 文章页同样是独立数据源（用户自己选的文件夹 + 自己翻的结果），与项目无关。
    body = <PaperPanel api={props.api.paper} />
  } else if (view === 'pipeline') {
    body = pipeline === null ? <div style={{ padding: 24, fontSize: 13, opacity: 0.6 }}>正在读取流水线…</div> : <PipelinePanel model={pipeline} api={props.api} />
  } else if (view === 'research') {
    body = research === null ? <div style={{ padding: 24, fontSize: 13, opacity: 0.6 }}>正在读取想法档案…</div> : <ResearchPanel model={research} api={props.api} />
  } else if (view === 'lab') {
    body = lab === null ? <div style={{ padding: 24, fontSize: 13, opacity: 0.6 }}>正在读取实验档案…</div> : <LabPanel model={lab} api={props.api} />
  } else if (model === null) {
    body = <div style={{ padding: 24, fontSize: 13, opacity: 0.6 }}>正在读取项目状态…</div>
  } else {
    body = <OverviewPanel model={model} api={props.api} track={track} pipeline={pipeline} />
  }

  return (
    // 右栏 tab 正文是 height:100% 的弹性列（SidebarRight.module.css 的 .tabBody）：
    // 根节点必须撑满并交出滚动权，不能自带滚动容器，否则弹窗与列表会被裁。
    <div
      ref={rootRef}
      style={{ position: 'relative', height: '100%', minHeight: 0, minWidth: 0, display: 'flex', flexDirection: 'column', fontSize: 12 }}
    >
      {header}
      {error !== null && <div style={{ flexShrink: 0, padding: '6px 10px', fontSize: 11, color: '#c25e5e', borderBottom: '1px solid rgba(127,127,127,0.25)' }}>{error}</div>}
      {notice !== null && <NoticeBar key={notice.id} notice={notice} onDismiss={props.dismissNotice} />}
      {checkResult !== null && (
        <div style={{ flexShrink: 0, padding: '8px 10px', maxHeight: 220, overflowY: 'auto', borderBottom: '1px solid rgba(127,127,127,0.25)', fontSize: 11 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
            <strong>检查结果</strong>
            <span style={mutedStyle}>{checkResult.summary.errors} 错误 · {checkResult.summary.warnings} 警告</span>
            <span style={{ flex: 1 }} />
            <ActionButton label="关闭" small onClick={props.clearCheck} />
          </div>
          {checkResult.issues.length === 0 ? <div style={mutedStyle}>没有发现问题。</div> : checkResult.issues.map((issue, index) => (
            <div key={`${issue.code}-${index}`} style={{ padding: '4px 0', borderTop: '1px solid rgba(127,127,127,0.12)' }}>
              <span style={{ color: issue.severity === 'error' ? '#c25e5e' : '#d4a017', fontWeight: 600 }}>{issue.severity === 'error' ? '错误' : '警告'} {issue.code}</span>
              {issue.file !== undefined && <span style={{ ...monoStyle, opacity: 0.65 }}> · {issue.file}{issue.line === undefined ? '' : `:${issue.line}`}</span>}
              <div>{issue.message}</div>
              <div style={mutedStyle}>{issue.hint}</div>
            </div>
          ))}
        </div>
      )}
      {/* 文件页与译文页自带滚动容器（树与预览各自滚、PDF 要撑满），其它页交给外层：
          右栏窄，长页面必须能滚，否则内容会被 .tabBody 的 overflow:hidden 直接裁掉。
          译文页不能放进下面那个 overflow:auto 的块里：那不是 flex 父级，
          内层的 flex:1 不生效，PDF 只会撑到 minHeight 高度、下面留一片空白。 */}
      {view === 'files' || view === 'retain' || view === 'paper'
        ? <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>{body}</div>
        : <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', overflowX: 'hidden' }}>{body}</div>}
      {view === 'files' && sessionId === null && (
        <div style={{ flexShrink: 0, padding: '6px 10px', ...mutedStyle, borderTop: '1px solid rgba(127,127,127,0.25)' }}>
          没有绑定会话：新建一个以项目目录为工作区的会话后，文件树会出现。
        </div>
      )}
      {view === 'files' && sessionId !== null && model?.kind === 'no-workspace' && (
        <div style={{ flexShrink: 0, padding: '6px 10px', ...mutedStyle, borderTop: '1px solid rgba(127,127,127,0.25)' }}>
          当前会话没有绑定工作区：点右侧按钮选择目录绑定后，文件树会出现。
          <span style={{ marginLeft: 12 }}>
            <ActionButton label="绑定工作区" onClick={() => void props.api.bindWorkspace()} />
          </span>
        </div>
      )}
      {form !== null && <FormDialog request={form} />}
    </div>
  )
}

/**
 * 客户端插件入口：slot 系统按模块 inject 注入服务，与宿主半侧的 apply 同构。
 * sidebarRightTabs / sidebarRight 是右侧栏的服务面（dsh 0.2.2 起随 web-app 恒有）：
 * 声明进 inject，apply 期才拿得到注册表与导航控制器——本插件现在是右栏 tab，
 * 没有右栏就无处安放，所以宁可不激活也不静默降级成左侧栏面板。
 */
// remote.directoryPicker 不在必需依赖里：没有它的部署（纯 Web、无桌面选择器）
// 仍然要能用面板，只是「选择文件夹」退回手填路径。
export const inject = ['slots', 'sessions', 'workspaces', 'remote', 'remote.workspaceFiles', 'uiWorkspace', 'sidebarRightTabs', 'sidebarRight']

export async function apply(outer: PanelContext): Promise<() => Promise<void>> {
  let unmountRemote: (() => Promise<void>) | undefined
  if (typeof outer.remote.$mount === 'function') {
    try {
      unmountRemote = await outer.remote.$mount(MATHMODEL_REMOTE)
    } catch (error) {
      console.warn('mathmodel: Remote 挂载失败，面板直连不可用', error)
    }
  }

  // Cordis 的 ctx/remote 属性带上下文追踪；slot inject 会在之后的 React 渲染期执行，
  // 届时再读取或展开 outer 会抛错并被 slot 错误边界变成空白。先在 apply 期捕获普通快照。
  const services: PanelContext = {
    get: outer.get.bind(outer),
    effect: outer.effect.bind(outer),
    slots: outer.slots,
    sessions: outer.sessions,
    workspaces: outer.workspaces,
    remote: {
      mathmodel: outer.get('remote.mathmodel') as RemoteService['mathmodel'],
      workspaceFiles: outer.get('remote.workspaceFiles') as RemoteService['workspaceFiles'],
      // 目录选择是 DSH 的独立 Remote 命名空间（ctx.remote.directoryPicker），
      // 不属于本插件的 mathmodel 命名空间——早先把它当成 mathmodel 的一个方法去调，
      // 永远解析不到，pickFolder 只会静默返回 null（点「选择文件夹」没反应）。
      // 宿主没装桌面目录选择器时这里是 undefined，面板据此退回「手填路径」。
      directoryPicker: outer.get('remote.directoryPicker') as RemoteService['directoryPicker'],
    },
    uiWorkspace: outer.uiWorkspace,
    sidebarRightTabs: outer.sidebarRightTabs,
    sidebarRight: outer.sidebarRight,
  }

  const call = <T,>(method: string, args: unknown[]): Promise<T> => callRemote<T>(services.remote, method, args)

  /**
   * 右栏 tab 是会话作用域的：宿主按会话派发正文，每个会话一份 api（与一份 runtime）。
   * 两个会话各看各的项目、各弹各的提示，不会互相串数据。
   */
  const createApi = (boundSessionId: string | undefined, runtime: PanelRuntime): PanelApi => {
    const ctx: PanelContext = boundSessionId === undefined ? services : { ...services, sessionId: boundSessionId }
    /**
     * 生效配置：宿主把 profile 里覆盖后的值回读过来，面板不再硬编码达标线与各上限。
     * 拿不到就用与宿主默认一致的值，面板照样能显示与操作。
     */
    const settings = {
      passScore: 80,
      reviewEnsemble: 3,
      ideaCount: 6,
      ideaReflections: 3,
      noveltyRounds: 6,
      searchLimit: 10,
      literatureEngine: 'semanticscholar',
    }
    void call<{ options?: Record<string, unknown> }>('settings', [])
      .then((result) => {
        const options = result?.options ?? {}
        const read = (key: string, fallback: number): number => (typeof options[key] === 'number' ? (options[key] as number) : fallback)
        settings.passScore = read('reviewPassScore', settings.passScore)
        settings.reviewEnsemble = read('reviewEnsemble', settings.reviewEnsemble)
        settings.ideaCount = read('ideaCount', settings.ideaCount)
        settings.ideaReflections = read('ideaReflections', settings.ideaReflections)
        settings.noveltyRounds = read('noveltyRounds', settings.noveltyRounds)
        settings.searchLimit = read('searchLimit', settings.searchLimit)
        if (typeof options.literatureEngine === 'string') settings.literatureEngine = options.literatureEngine
        runtime.notify(`审稿达标线 ${settings.passScore} 分`)
      })
      .catch(() => undefined)

    const scopedCall = (): MethodCall => {
      const projectDir = requireProjectDir(ctx)
      return function scoped<T>(method: string, args: unknown[]): Promise<T> {
        return call<T>(method, [projectDir, ...args])
      }
    }

    /** 新视图的数据源都走 Remote：项目没初始化时回落成 no-project，让界面给出一键初始化的入口。 */
    const projectCall = async <T,>(run: (callBound: MethodCall) => Promise<T>): Promise<T | { kind: 'no-project' } | { kind: 'no-session' } | { kind: 'no-workspace' }> => {
      if (sessionIdOf(ctx) === null) return { kind: 'no-session' }
      if (projectDirOf(ctx) === null) return { kind: 'no-workspace' }
      try {
        return await run(scopedCall())
      } catch (error) {
        if (isNotInitialized(error)) return { kind: 'no-project' }
        runtime.notifyError(error)
        return { kind: 'no-project' }
      }
    }
    const explorer: ExplorerApi = {
      gateway: ctx.remote.workspaceFiles,
      session: () => sessionIdOf(ctx),
      loadGroups: async (signal?: AbortSignal) => {
        const sessionId = sessionIdOf(ctx)
        const gateway = ctx.remote.workspaceFiles
        if (sessionId === null || gateway === undefined) return null
        const project = await loadProjectForSession(gateway, sessionId, signal)
        if (project === null) return { sessionId, groups: [] }
        return { sessionId, groups: await listGroups(gateway, sessionId, project, signal) }
      },
      search: async (query: string, signal?: AbortSignal) => {
        const sessionId = sessionIdOf(ctx)
        const gateway = ctx.remote.workspaceFiles
        if (sessionId === null || gateway === undefined) return { groups: [], truncated: false }
        const result = await searchFiles(gateway, sessionId, query, signal)
        return result ?? { groups: [], truncated: false }
      },
      readText: async (path: string, offset: number, signal?: AbortSignal) => {
        const sessionId = sessionIdOf(ctx)
        const gateway = ctx.remote.workspaceFiles
        if (sessionId === null || gateway === undefined) return null
        // limit 缺省 = 宿主 maxLines：显式传更大的 limit 会 bad-request。
        const result = await settle(() => gateway.read(sessionId, path, { offset }, signal))
        if (result === null) return null
        const text = result.text ?? ''
        return { text, eof: result.eof === true, lines: text.split('\n').length, bytes: typeof result.bytes === 'number' ? result.bytes : null }
      },
      readBinary: async (path: string, maxBytes: number, signal?: AbortSignal) => {
        const sessionId = sessionIdOf(ctx)
        const gateway = ctx.remote.workspaceFiles
        if (sessionId === null || gateway === undefined) return null
        return readBytesWhole(gateway, sessionId, path, maxBytes, signal)
      },
      readWholeText: async (path: string) => {
        const projectDir = requireProjectDir(ctx)
        const result = await callRemote<{ content: string }>(ctx.remote, 'readText', [projectDir, path])
        return result.content
      },
      writeText: async (path: string, content: string) => {
        const projectDir = requireProjectDir(ctx)
        await callRemote(ctx.remote, 'writeText', [projectDir, path, content])
        runtime.bump()
      },
      createFile: async (path: string, content: string) => {
        const projectDir = requireProjectDir(ctx)
        const result = await callRemote<{ created: boolean }>(ctx.remote, 'createFile', [projectDir, path, content])
        runtime.bump()
        return result
      },
      deleteFile: async (path: string) => {
        const projectDir = requireProjectDir(ctx)
        await callRemote(ctx.remote, 'deleteFile', [projectDir, path])
        runtime.bump()
      },
      renameFile: async (from: string, to: string) => {
        const projectDir = requireProjectDir(ctx)
        await callRemote(ctx.remote, 'renameFile', [projectDir, from, to])
        runtime.bump()
      },
      askAi: (path: string) => {
        const kind = kindOf(path)
        const task =
          kind === 'image'
            ? `请解释这张图（${path}）的表达与可能问题，只给建议，不要修改文件。`
            : kind === 'pdf'
              ? `请总结 ${path} 的内容与在当前项目里的作用，只给解释，不要修改文件。`
              : `请解释工作区文件「${path}」的内容、作用与可改进点，只给建议，不要修改文件。`
        ctx.uiWorkspace.startSession(undefined, { prompt: task, whenDraftExists: 'append' })
      },
      intake: {
        load: async (signal?: AbortSignal) => {
          const projectDir = projectDirOf(ctx)
          // 没有项目就是空收件箱，不把「还没建项目」做成错误弹窗。
          if (projectDir === null) return []
          const result = await callRemote<{ entries: IntakeEntry[] }>(ctx.remote, 'intakeFiles', [projectDir], signal)
          return result.entries
        },
        upload: async (kind: IntakeKind, name: string, base64: string) => {
          const projectDir = requireProjectDir(ctx)
          const entry = await callRemote<IntakeEntry>(ctx.remote, 'intakeUpload', [projectDir, { kind, name, base64 }])
          runtime.bump()
          return entry
        },
        remove: async (path: string) => {
          const projectDir = requireProjectDir(ctx)
          await callRemote(ctx.remote, 'intakeDelete', [projectDir, path])
          runtime.bump()
        },
        probe: async (signal?: AbortSignal) => {
          const projectDir = projectDirOf(ctx)
          if (projectDir === null) return null
          return await callRemote<ProbeReport>(ctx.remote, 'intakeProbe', [projectDir], signal)
        },
      },
      projectDir: () => projectDirOf(ctx),
      ask: runtime.ask,
      report: runtime.notifyError,
    }

    const api: PanelApi = {
      overview: () => {
        const sessionId = sessionIdOf(ctx)
        if (sessionId === null) return Promise.resolve({ kind: 'no-session' } as PanelModel)
        return loadPanelModel(ctx, sessionId)
      },
      pipeline: () => {
        const sessionId = sessionIdOf(ctx)
        if (sessionId === null) return Promise.resolve({ kind: 'no-session' } as PipelineModel)
        return loadPipelineModel(ctx, sessionId)
      },
      figures: async (signal?: AbortSignal) => {
        const sessionId = sessionIdOf(ctx)
        const gateway = ctx.remote.workspaceFiles
        if (sessionId === null || gateway === undefined) return null
        const project = await loadProjectForSession(gateway, sessionId, signal)
        if (project === null) return { sessionId, items: [] }
        return { sessionId, items: await listFigures(gateway, sessionId, project, signal) }
      },
      research: () => projectCall((callBound) => loadResearchModel(callBound)),
      lab: () => projectCall((callBound) => loadLabModel(callBound)),
      explorer,
      passScore: () => settings.passScore,
      /**
       * RetainPDF 译文：直读磁盘上的产物，不需要它的后端在跑。
       * 数据目录由宿主按配置 → run/backend.json → 默认位置依次探测。
       */
      retain: {
        load: async (signal?: AbortSignal) => {
          const result = await callRemote<{ dataDir: string | null; searched: string[]; pages: RetainPage[]; jobCount: number }>(ctx.remote, 'retainPdfLibrary', [{}], signal)
          if (result.dataDir === null) return { kind: 'not-found', searched: result.searched }
          return { kind: 'ok', dataDir: result.dataDir, pages: result.pages, jobCount: result.jobCount }
        },
        read: async (path: string, signal?: AbortSignal) => {
          const result = await callRemote<{ base64: string }>(ctx.remote, 'retainPdfFile', [{ path }], signal)
          return decodeBase64(result.base64)
        },
        /**
         * 对照版：盘上有缓存就直接读（不打后端），没有就让 RetainPDF 现排一份。
         * 它没在跑时返回 null，面板显示提示并留在单栏。
         */
        readSideBySide: async (jobId: string, signal?: AbortSignal) => {
          const result = await callRemote<{ base64: string } | null>(ctx.remote, 'retainPdfSideBySide', [{ jobId }], signal)
          return result === null ? null : decodeBase64(result.base64)
        },
      },
      /**
       * 译文库的文件夹来源：目录清单存在插件数据目录（~/.dsh/mathmodel/library.json），
       * 读的时候现扫，不建索引——目录里换了内容，点刷新就是最新的。
       */
      library: {
        read: async (signal?: AbortSignal) => await callRemote<LibraryListing>(ctx.remote, 'translationLibrary', [{}], signal),
        add: async (path: string) => await callRemote<LibraryListing>(ctx.remote, 'translationLibraryAdd', [{ path }]),
        remove: async (path: string) => await callRemote<LibraryListing>(ctx.remote, 'translationLibraryRemove', [{ path }]),
      },
      /**
       * 本机文章：选文件夹 → 浏览 → 发起翻译 → 读译文。
       *
       * 与上面的 retain 完全独立：那边读 RetainPDF 的成品，这边是自己选的文件夹 +
       * 自己翻的结果（存在插件数据目录里）。
       */
      paper: {
        loadFolder: async (path: string, signal?: AbortSignal) => {
          return await callRemote<PaperListing>(ctx.remote, 'paperFolder', [{ path }], signal)
        },
        readConfig: async () => {
          return await callRemote<PaperConfig>(ctx.remote, 'paperConfigRead', [{}])
        },
        writeConfig: async (patch) => {
          return await callRemote<PaperConfig>(ctx.remote, 'paperConfigWrite', [patch])
        },
        probeToken: async (token?: string, baseUrl?: string) => {
          return await callRemote<{ ok: boolean; message: string }>(ctx.remote, 'paperConfigProbe', [{
            ...(token === undefined ? {} : { paddleToken: token }),
            ...(baseUrl === undefined ? {} : { paddleBaseUrl: baseUrl }),
          }])
        },
        listTasks: async () => {
          const result = await callRemote<{ tasks: PaperTask[] }>(ctx.remote, 'paperTasks', [{}])
          return result.tasks
        },
        readResult: async (id: string) => {
          return await callRemote<never>(ctx.remote, 'paperResult', [{ id }])
        },
        deleteTask: async (id: string) => {
          await callRemote<{ deleted: boolean }>(ctx.remote, 'paperDelete', [{ id }])
        },
        translate: async (path: string, signal?: AbortSignal) => {
          return await callRemote<PaperTask>(ctx.remote, 'paperTranslate', [{ path }], signal)
        },
        /**
         * 系统原生目录选择。
         *
         * 走 DSH 的 `ctx.remote.directoryPicker` 命名空间，不是本插件的 mathmodel。
         * 宿主没装桌面选择器时该命名空间不存在——这时返回 null，面板据此提示手填路径，
         * 而不是假装「用户取消了」。
         */
        pickFolder: async () => {
          const picker = ctx.remote.directoryPicker
          if (picker?.pick === undefined) return null
          try {
            const result = await picker.pick(new AbortController().signal)
            return result?.ok === true ? (result.value ?? null) : null
          } catch {
            return null
          }
        },
        /** 宿主有没有可用的原生目录选择器。 */
        canPickFolder: () => ctx.remote.directoryPicker?.pick !== undefined,
        /** 预览用：读 PDF 字节（走宿主，浏览器里没有直接读盘的能力）。 */
        readPdf: async (path: string) => {
          const explorer = ctx.get('remote.workspaceFiles') as { readBytes?: unknown } | undefined
          void explorer
          // 复用已挂载的 workspaceFiles：它按工作区作用域读盘，但这些文件在工作区之外，
          // 所以这里走自建端点（paperPdfFile），与 RetainPDF 的读取互不影响。
          try {
            const result = await callRemote<{ base64: string }>(ctx.remote, 'paperPdfFile', [{ path }])
            return decodeBase64(result.base64)
          } catch {
            return null
          }
        },
      },
      /**
       * 一键初始化：点按钮直接建骨架，不再弹表单问答。
       * 项目类型由面板顶部赛道决定（没选过赛道时让探测建议说话），
       * 标题 / 引擎 / 语言由工作区探测推导；探测失败就回退默认值，初始化不因探测挂掉而中断。
       * 标题、赛事、子问题数要改，去「总览」的「项目设置」。
       */
      startInit: async () => {
        try {
          const projectDir = requireProjectDir(ctx)
          runtime.notifyBusy('正在初始化项目…')
          // 面板顶部选定的赛道存在 localStorage 里：初始化时按它定 kind，
          // 没选过才让探测建议说话。面板与 api 分属两处状态，读同一个键即可对齐。
          const chosen = readStoredTrack()
          // 探测是尽力而为：失败不拦截初始化，回退默认值照样建骨架。
          const probe = await call<ProbeRaw>('probe', [projectDir]).catch(() => null)
          const input: Record<string, unknown> = {
            kind: chosen === null ? (probe?.kindSuggested ?? 'paper') : kindOfTrack(chosen),
            title: probe?.suggestedTitle || projectDir.split(/[\\/]/).filter(Boolean).pop() || '未命名项目',
            language: probe?.language ?? 'zh',
            engine: probe?.engine ?? 'typst',
          }
          runtime.run(
            call<{ created: string[]; paperMain: string }>('init', [projectDir, input]).then((result) => {
              runtime.notify(
                result.created.length > 0
                  ? `项目骨架已就绪：新建 ${result.created.length} 个文件，主文件 ${result.paperMain}。标题、赛事等可在「总览」的「项目设置」里改`
                  : '项目已存在，配置已合并；标题、赛事等可在「总览」的「项目设置」里改',
              )
            }),
          )
        } catch (error) {
          runtime.notifyError(error)
        }
      },
      /**
       * 未绑工作区时的面板内绑定入口：宿主原生目录选择器选路径（没有选择器的部署
       * 退回手填），workspaces.create 收编为真实工作区，再 startSession 打开它的会话——
       * 与宿主选择器同一条路，不依赖宿主 chrome 里找不找得到的入口。
       * 会话的工作区在创建时定死，所以绑定后开的是新会话，旧草稿会话保持原样。
       */
      bindWorkspace: async () => {
        try {
          const picker = ctx.uiWorkspace.pickDirectory
          let path: string | null
          if (typeof picker === 'function') {
            path = await picker.call(ctx.uiWorkspace)
            // 原生选择器里取消就是放弃本次绑定，不再弹手填表单打扰。
            if (path === null) return
          } else {
            const values = await runtime.ask('绑定工作区', [
              { name: 'path', label: '项目目录绝对路径', required: true, placeholder: 'D:\\projects\\my-paper' },
            ])
            if (values === null) return
            path = values.path
          }
          const dir = (path ?? '').trim()
          if (dir === '') {
            runtime.notifyError('目录不能为空')
            return
          }
          const create = ctx.workspaces.create
          if (typeof create !== 'function') {
            runtime.notifyError('宿主没有工作区创建服务，请在侧栏「工作区」分组里添加')
            return
          }
          runtime.notifyBusy('正在绑定工作区…')
          const workspace = await create.call(ctx.workspaces, { path: dir })
          runtime.notify(`工作区已绑定：${dir}，正在打开它的会话`)
          ctx.uiWorkspace.startSession(workspace.workspaceId)
        } catch (error) {
          runtime.notifyError(error)
        }
      },
      /**
       * 初始化后的配置入口：标题 / 语言 / 赛事 / 子问题数在这里改，重新走 init 合并配置。
       * init 的幂等语义是骨架只在首次生成，所以引擎与项目类型在初始化后不再改（表单里不出现）。
       */
      editProjectSettings: (project: ProjectConfig) => {
        try {
          const projectDir = requireProjectDir(ctx)
          void (async () => {
            const values = await runtime.ask('项目设置', [
              { name: 'title', label: '项目标题', initial: project.title ?? '', required: true },
              {
                name: 'language',
                label: '论文语言',
                kind: 'select',
                initial: project.language === 'en' ? 'en' : 'zh',
                options: [
                  { value: 'zh', label: '中文' },
                  { value: 'en', label: '英文' },
                ],
              },
              { name: 'contest', label: '赛事标识（可留空）', initial: project.contest ?? '', placeholder: 'cumcm / mcm-icm' },
              {
                name: 'subProblems',
                label: '子问题数（可留空）',
                kind: 'number',
                initial: typeof project.subProblems === 'number' ? String(project.subProblems) : '',
                hint: '留空保持不变；引擎与项目类型在初始化后固定',
              },
            ], '保存')
            if (values === null) return
            const input: Record<string, unknown> = {
              kind: project.kind === 'contest' ? 'contest' : 'paper',
              title: fieldText(values, 'title'),
              language: values.language,
            }
            const contest = fieldText(values, 'contest')
            const rawSubProblems = fieldText(values, 'subProblems')
            const subProblems = Number(rawSubProblems)
            if (contest.length > 0) input.contest = contest
            if (rawSubProblems.length > 0 && Number.isInteger(subProblems) && subProblems >= 1) input.subProblems = subProblems
            runtime.run(call('init', [projectDir, input]).then(() => runtime.notify('项目配置已更新')))
          })()
        } catch (error) {
          runtime.notifyError(error)
        }
      },
      startCheck: () => {
        try {
          const projectDir = requireProjectDir(ctx)
          runtime.run(call<PanelCheckResult>('check', [projectDir, 'all']).then((result) => {
            const errors = result.issues.filter((issue) => issue.severity === 'error').length
            const warnings = result.issues.length - errors
            runtime.check(result)
            runtime.notify(`检查完成：${errors} 个错误，${warnings} 个警告`)
          }))
        } catch (error) {
          runtime.notifyError(error)
        }
      },
      /**
       * 编译论文主文件（对齐 MathModelAgent 6verity 的编译硬门禁）。
       * 报错映射进面板顶部的检查结果区，与 mma_check 的 error 列表同一处展示；
       * AI 侧的编译走它自己的 bash（guides/workflow.md 的 verify 步骤），这里面向用户复核。
       */
      compilePaper: () => {
        try {
          const projectDir = requireProjectDir(ctx)
          runtime.notifyBusy('正在编译论文（最长两分钟）…')
          void (async () => {
            const result = await call<CompileReport>('compileCheck', [projectDir])
            if (result.skipped) {
              runtime.notify(result.detail ?? 'markdown 引擎没有编译步骤')
              return
            }
            if (result.compiler === null) {
              runtime.notifyError(new Error(result.detail ?? '未检测到编译器'))
              return
            }
            if (result.ok) {
              runtime.notify(`编译通过：${result.outputPdf}（${result.seconds}s）`)
              return
            }
            const issues = result.errors.map((error) => ({
              code: 'COMPILE_ERROR',
              severity: 'error' as const,
              ...(error.file === null ? {} : { file: error.file }),
              ...(error.line === null ? {} : { line: error.line }),
              message: error.message,
              hint: '修掉这个编译错误后再点「编译论文」；AI 侧可让它用 bash 编译并逐条修复',
            }))
            runtime.check({ issues, summary: { errors: issues.length, warnings: 0, truncated: false } })
            runtime.notifyError(new Error(`编译失败：${issues.length} 个错误${result.detail === null ? '' : `（${result.detail}）`}`))
          })().catch((error: unknown) => runtime.notifyError(error))
        } catch (error) {
          runtime.notifyError(error)
        }
      },
      /** 0.23.0：篇幅统计；没项目 / 读失败时返回 null，总览卡片据此降级显示。 */
      paperStats: async () => {
        try {
          const projectDir = requireProjectDir(ctx)
          return await call<PaperStats>('paperStats', [projectDir])
        } catch {
          return null
        }
      },
      listExports: async () => {
        try {
          const projectDir = requireProjectDir(ctx)
          return await call<ExportEntry[]>('exportsList', [projectDir])
        } catch {
          return []
        }
      },
      packageProject: (mode) => {
        try {
          const projectDir = requireProjectDir(ctx)
          runtime.notifyBusy(mode === 'submission' ? '正在打包参赛材料…' : '正在备份整个项目…')
          runtime.run(call<PackageResult>('packageProject', [projectDir, mode]).then((result) => {
            runtime.bump()
            runtime.notify(`已生成 ${result.path}（${(result.bytes / 1048576).toFixed(1)} MB，${result.fileCount} 个文件），在「文件」页 exports/ 里可取`)
          }))
        } catch (error) {
          runtime.notifyError(error)
        }
      },
      figureVersions: async (path) => {
        const projectDir = requireProjectDir(ctx)
        return call<FigureVersion[]>('figureVersions', [projectDir, path])
      },
      notify: (text) => runtime.notify(text),
      restoreFigure: (path, version) => {
        try {
          const projectDir = requireProjectDir(ctx)
          const task = call<{ restored: string }>('figureRestore', [projectDir, path, version]).then((result) => {
            runtime.bump()
            runtime.notify(`已恢复 ${result.restored} 到历史版本（恢复前的状态也已备份，可再反悔）`)
          })
          runtime.run(task)
          return task.catch(() => undefined)
        } catch (error) {
          runtime.notifyError(error)
          return Promise.resolve()
        }
      },
      recordValue: () => {
        try {
          const projectDir = requireProjectDir(ctx)
          void (async () => {
            const values = await runtime.ask('登记数值', [
              { name: 'key', label: '数值键', initial: 'p1.result', required: true, hint: '小写，如 p1.rmse；同键覆盖' },
              { name: 'label', label: '数值名称', initial: '关键结果', required: true },
              { name: 'value', label: '数值', kind: 'number', initial: '0', required: true },
              { name: 'unit', label: '单位（可留空）' },
              { name: 'source', label: '来源脚本', initial: 'code/main.py', required: true, hint: '相对项目根' },
            ], '登记')
            if (values === null) return
            const raw = fieldText(values, 'value')
            const numeric = Number(raw)
            const entry: Record<string, unknown> = { key: fieldText(values, 'key'), label: fieldText(values, 'label'), value: Number.isFinite(numeric) ? numeric : raw, source: fieldText(values, 'source') }
            const unit = fieldText(values, 'unit')
            if (unit.length > 0) entry.unit = unit
            runtime.run(call('record', [projectDir, [entry]]).then(() => runtime.notify(`已登记 ${String(entry.key)}`)))
          })()
        } catch (error) {
          runtime.notifyError(error)
        }
      },
      addTerm: () => {
        try {
          const projectDir = requireProjectDir(ctx)
          void (async () => {
            const values = await runtime.ask('添加术语', [
              { name: 'term', label: '源文术语', required: true },
              { name: 'translation', label: '规定译法', required: true },
              { name: 'note', label: '备注（可留空）' },
            ], '登记')
            if (values === null) return
            const entry: Record<string, unknown> = { term: fieldText(values, 'term'), translation: fieldText(values, 'translation') }
            const note = fieldText(values, 'note')
            if (note.length > 0) entry.note = note
            runtime.run(call('glossary', [projectDir, [entry]]).then(() => runtime.notify(`已登记术语 ${String(entry.term)}`)))
          })()
        } catch (error) {
          runtime.notifyError(error)
        }
      },
      addLibrary: () => {
        try {
          const projectDir = requireProjectDir(ctx)
          void (async () => {
            const year = String(new Date().getFullYear())
            const values = await runtime.ask('登记文献', [
              { name: 'title', label: '文献标题', required: true },
              { name: 'authors', label: '作者（逗号分隔）', required: true, placeholder: 'Smith, Lee' },
              { name: 'year', label: '年份', kind: 'number', initial: year, required: true },
              { name: 'key', label: '文献键（留空自动生成）', hint: '小写字母数字，如 smith2024deep' },
              { name: 'venue', label: '期刊/会议（可留空）' },
              { name: 'doi', label: 'DOI（可留空）', placeholder: '10.xxxx/abcd' },
              { name: 'file', label: '文献文件路径（可留空）', placeholder: 'library/smith2024deep.pdf' },
            ], '登记')
            if (values === null) return
            const title = fieldText(values, 'title')
            const authors = fieldText(values, 'authors').split(/[,，]/).map((item) => item.trim()).filter(Boolean)
            const entry = {
              key: fieldText(values, 'key').length > 0 ? fieldText(values, 'key') : autoKey(title, values.year),
              title,
              authors: authors.length > 0 ? authors : ['Unknown'],
              year: Number(values.year),
              ...pickField(values, 'venue'),
              ...pickField(values, 'doi'),
              ...pickField(values, 'file'),
            }
            runtime.run(call('library', [projectDir, [entry]]).then(() => runtime.notify(`已登记 ${entry.key}`)))
          })()
        } catch (error) {
          runtime.notifyError(error)
        }
      },
      /** 面板直接检索 Semantic Scholar / OpenAlex，选中即入库——不必让 AI 代查代填。 */
      searchLibrary: () => {
        try {
          const projectDir = requireProjectDir(ctx)
          void (async () => {
            const values = await runtime.ask('检索文献', [
              { name: 'query', label: '检索词', required: true, placeholder: 'layer-wise learning rate transformer' },
              {
                name: 'engine',
                label: '检索引擎',
                kind: 'select',
                initial: settings.literatureEngine,
                options: [
                  { value: 'semanticscholar', label: 'Semantic Scholar（含 bibtex）' },
                  { value: 'openalex', label: 'OpenAlex（限流宽松）' },
                ],
              },
              { name: 'limit', label: '取回条数', kind: 'number', initial: String(settings.searchLimit) },
            ], '检索')
            if (values === null) return
            const limit = Number(values.limit)
            runtime.notifyBusy('正在检索文献…')
            const result = await call<{ papers: Array<{ key: string; title: string; authors: string[]; year: number; venue?: string; doi?: string; registered: boolean }> }>(
              'searchLiterature',
              [projectDir, { query: fieldText(values, 'query'), engine: values.engine, limit: Number.isFinite(limit) ? limit : undefined }],
            )
            runtime.notify(`检索到 ${result.papers.length} 篇，在「研究」页勾选入库`)
            const picked = result.papers.slice(0, 8)
            if (picked.length === 0) return
            const pickedValues = await runtime.ask(
              '选择要入库的文献（填序号，逗号分隔；留空取消）',
              [
                {
                  name: 'indexes',
                  label: picked.map((paper, index) => `${index + 1}. ${paper.title}（${paper.authors[0] ?? '?'} ${String(paper.year)}）${paper.registered ? ' [已在库]' : ''}`).join('\n'),
                  kind: 'area',
                  placeholder: '1,3',
                  required: true,
                },
              ],
              '入库',
            )
            if (pickedValues === null) return
            const wanted = pickedValues.indexes
              .split(/[,，\s]+/)
              .map((item) => Number(item) - 1)
              .filter((index) => Number.isInteger(index) && index >= 0 && index < picked.length)
              .map((index) => picked[index])
            if (wanted.length === 0) return
            runtime.run(call<{ stored: number }>('registerPapers', [projectDir, wanted]).then((stored) => runtime.notify(`已登记 ${stored.stored} 篇文献`)))
          })()
        } catch (error) {
          runtime.notifyError(error)
        }
      },
      setupTranslate: () => {
        try {
          const projectDir = requireProjectDir(ctx)
          void (async () => {
            const values = await runtime.ask('建立翻译工作区', [
              { name: 'source', label: '源文路径（文件或目录）', initial: 'paper/source.md', required: true },
              { name: 'target', label: '译文路径（文件或目录）', initial: 'paper/target.md', required: true },
              {
                name: 'targetLang',
                label: '译文语言',
                kind: 'select',
                initial: 'zh',
                options: [
                  { value: 'zh', label: '译成中文' },
                  { value: 'en', label: '译成英文' },
                ],
              },
              {
                name: 'engine',
                label: '排版引擎',
                kind: 'select',
                initial: 'markdown',
                options: [
                  { value: 'typst', label: 'Typst' },
                  { value: 'latex', label: 'LaTeX' },
                  { value: 'markdown', label: 'Markdown' },
                ],
              },
            ], '建立')
            if (values === null) return
            runtime.run(
              call('translateWorkspace', [projectDir, { source: fieldText(values, 'source'), target: fieldText(values, 'target'), targetLang: values.targetLang, engine: values.engine }])
                .then(() => runtime.notify('翻译工作区已建立')),
            )
          })()
        } catch (error) {
          runtime.notifyError(error)
        }
      },
      startTranslate: () => {
        try {
          const projectDir = requireProjectDir(ctx)
          runtime.notifyBusy('正在调用宿主当前模型翻译下一节…')
          runtime.run(call<{ done: boolean; written: string | null }>('translateContinue', [projectDir]).then((result) => {
            runtime.notify(result.done ? '全部章节已翻译' : `已写回 ${result.written}`)
          }))
        } catch (error) {
          runtime.notifyError(error)
        }
      },
      startWorkflow: () => {
        try {
          const projectDir = requireProjectDir(ctx)
          runtime.run(call('workflowStart', [projectDir, '']).then(() => runtime.notify('工作流已启动')))
        } catch (error) {
          runtime.notifyError(error)
        }
      },
      approveGate: (step: string) => {
        try {
          const projectDir = requireProjectDir(ctx)
          runtime.run(call('workflowApprove', [projectDir, step, 'approve', '']).then(() => runtime.notify('已记录：确认继续')))
        } catch (error) {
          runtime.notifyError(error)
        }
      },
      reviseGate: (step: string) => {
        try {
          const projectDir = requireProjectDir(ctx)
          void (async () => {
            const values = await runtime.ask('提交修改意见', [{ name: 'comment', label: '要改什么', kind: 'area', required: true, hint: '会记进 .mma/workflow.json，该步骤继续停在等你拍板' }], '记录意见')
            if (values === null) return
            runtime.run(call('workflowApprove', [projectDir, step, 'revise', fieldText(values, 'comment')]).then(() => runtime.notify('已记录修改意见')))
          })()
        } catch (error) {
          runtime.notifyError(error)
        }
      },
      /** 一键 ensemble 审稿：N 路独立评审 → Area Chair 元审 → 数值维度取均值 → 反思精炼。 */
      startReview: () => {
        try {
          const projectDir = requireProjectDir(ctx)
          void (async () => {
            const status = await call<{ rounds: Array<{ round: number; executor?: string }> }>('reviewStatus', [projectDir])
            const round = status.rounds.reduce((max, item) => Math.max(max, item.round), 0) + 1
            const lastExecutor = [...status.rounds].reverse().find((item) => typeof item.executor === 'string' && item.executor.length > 0)?.executor ?? 'deepseek-chat'
            const values = await runtime.ask(`发起第 ${round} 轮审稿`, [
              { name: 'executor', label: '执行者模型', initial: lastExecutor, required: true, hint: '写论文/跑实验的那一路；评审者用宿主当前模型，两者必须不同' },
              {
                name: 'ensemble',
                label: '审稿路数',
                kind: 'select',
                initial: String(settings.reviewEnsemble),
                options: [
                  { value: '1', label: '1 路（单审，省 token）' },
                  { value: '3', label: '3 路 + 元审（推荐）' },
                  { value: '5', label: '5 路 + 元审（最稳）' },
                ],
              },
            ], '开始审稿')
            if (values === null) return
            const reviewers = Number(values.ensemble)
            runtime.notifyBusy(`正在跑 ${values.ensemble} 路审稿（含元审与反思）…`)
            runtime.run(call<{ passed: boolean; round: { score: number } }>('reviewRun', [projectDir, round, values.executor.trim(), Number.isFinite(reviewers) ? reviewers : 0]).then((result) => {
              runtime.notify(`第 ${round} 轮审稿完成：${result.round.score} 分（达标线 ${settings.passScore}）${result.passed ? '，已达标' : '，未达标'}`)
            }))
          })()
        } catch (error) {
          runtime.notifyError(error)
        }
      },
      makeFixTasks: () => {
        try {
          const projectDir = requireProjectDir(ctx)
          runtime.notifyBusy('正在把审稿意见转成修改清单…')
          runtime.run(call<{ tasks: unknown[]; file: string }>('reviewFixTasks', [projectDir, {}]).then((result) => {
            runtime.notify(`已生成 ${result.tasks.length} 条修改任务：${result.file}`)
          }))
        } catch (error) {
          runtime.notifyError(error)
        }
      },
      generateIdeas: () => {
        try {
          const projectDir = requireProjectDir(ctx)
          void (async () => {
            const values = await runtime.ask('生成研究想法', [
              { name: 'direction', label: '本轮研究方向（可留空）', kind: 'area', placeholder: '在不增加标注成本的前提下提升小样本泛化' },
              { name: 'count', label: '生成数量', kind: 'number', initial: String(settings.ideaCount), hint: `上限 20；每个想法都会做多轮反思` },
              { name: 'reflections', label: '每个想法的反思轮数', kind: 'number', initial: String(settings.ideaReflections) },
            ], '开始生成')
            if (values === null) return
            const count = Number(values.count)
            const reflections = Number(values.reflections)
            runtime.notifyBusy(`正在生成 ${values.count} 个想法（逐个多轮反思，会比较慢）…`)
            runtime.run(
              call<{ added: number; report: string; skipped: string[] }>('generateIdeas', [
                projectDir,
                { direction: fieldText(values, 'direction'), ...(Number.isFinite(count) ? { count } : {}), ...(Number.isFinite(reflections) ? { reflections } : {}) },
              ]).then((result) => runtime.notify(`新增 ${result.added} 个想法，报告已写入 ${result.report}${result.skipped.length > 0 ? `；${result.skipped.length} 个未成功` : ''}`)),
            )
          })()
        } catch (error) {
          runtime.notifyError(error)
        }
      },
      refineIdea: (name: string) => {
        try {
          const projectDir = requireProjectDir(ctx)
          void (async () => {
            const values = await runtime.ask(`精炼想法 ${name}`, [{ name: 'instruction', label: '改进要求（可留空）', kind: 'area', placeholder: '换成不需要额外标注数据的做法，并收紧可行性评分' }], '精炼')
            if (values === null) return
            runtime.notifyBusy(`正在精炼 ${name}…`)
            runtime.run(call('refineIdea', [projectDir, { name, ...(fieldText(values, 'instruction').length > 0 ? { instruction: fieldText(values, 'instruction') } : {}) }]).then(() => runtime.notify('已精炼')))
          })()
        } catch (error) {
          runtime.notifyError(error)
        }
      },
      removeIdea: (name: string) => {
        try {
          const projectDir = requireProjectDir(ctx)
          void (async () => {
            const values = await runtime.ask(`删除想法 ${name}`, [{ name: 'confirm', label: '输入想法名以确认删除', required: true, hint: '只删档案里的这一条，报告会被重渲染' }], '删除')
            if (values === null || fieldText(values, 'confirm') !== name) return
            runtime.run(call('removeIdea', [projectDir, name]).then(() => runtime.notify(`已删除 ${name}`)))
          })()
        } catch (error) {
          runtime.notifyError(error)
        }
      },
      checkNovelty: (name: string) => {
        try {
          const projectDir = requireProjectDir(ctx)
          void (async () => {
            const values = await runtime.ask(`新颖性验证：${name}`, [
              {
                name: 'engine',
                label: '检索引擎',
                kind: 'select',
                initial: settings.literatureEngine,
                options: [
                  { value: 'semanticscholar', label: 'Semantic Scholar' },
                  { value: 'openalex', label: 'OpenAlex' },
                ],
              },
              { name: 'rounds', label: '最多检索几轮', kind: 'number', initial: String(settings.noveltyRounds), hint: '用尽仍未下结论时按「不新颖」处理' },
            ], '开始验证')
            if (values === null) return
            const rounds = Number(values.rounds)
            runtime.notifyBusy('正在多轮检索并判定新颖性…')
            runtime.run(
              call<{ verdict: { novel: boolean; evidence: string[] }; report: string }>('checkNovelty', [
                projectDir,
                { name, engine: values.engine, ...(Number.isFinite(rounds) ? { rounds } : {}) },
              ]).then((result) => runtime.notify(`判定：${result.verdict.novel ? '新颖' : '与已有工作重叠'}；命中 ${result.verdict.evidence.length} 篇，报告在 ${result.report}`)),
            )
          })()
        } catch (error) {
          runtime.notifyError(error)
        }
      },
      /** 写作期引用候选：检索词可留空（默认取绑定想法标题与项目标题），命中的文献全部入库。 */
      citeCandidates: () => {
        try {
          const projectDir = requireProjectDir(ctx)
          void (async () => {
            const values = await runtime.ask('检索引用候选', [
              {
                name: 'queries',
                label: '检索词（每行一个，可留空）',
                kind: 'area',
                placeholder: '留空则用绑定想法标题 + 项目标题',
                hint: '最多 5 个；命中的文献自动登记进文献库，键可直接引用',
              },
            ], '开始检索')
            if (values === null) return
            const queries = fieldText(values, 'queries').split('\n').map((line) => line.trim()).filter((line) => line.length > 0)
            runtime.notifyBusy('正在检索引用候选并入库…')
            runtime.run(
              call<{ queries: string[]; candidates: unknown[]; registered: string[]; failures: unknown[]; report: string }>('citationCandidates', [
                projectDir,
                queries.length > 0 ? { queries } : {},
              ]).then((result) =>
                runtime.notify(
                  `命中 ${result.candidates.length} 篇、入库 ${result.registered.length} 篇${result.failures.length > 0 ? `（${result.failures.length} 个检索词失败）` : ''}，报告在 ${result.report}`,
                ),
              ),
            )
          })()
        } catch (error) {
          runtime.notifyError(error)
        }
      },
      exportBib: () => {
        try {
          const projectDir = requireProjectDir(ctx)
          runtime.notifyBusy('正在从文献库导出 references.bib…')
          runtime.run(
            call<{ written: string | null; entries: number; skipped?: boolean; detail?: string }>('exportBib', [projectDir]).then((result) => {
              if (result.skipped === true) runtime.notify(result.detail ?? 'markdown 论文不需要 references.bib')
              else runtime.notify(`已导出 ${result.entries} 条到 ${result.written}`)
            }),
          )
        } catch (error) {
          runtime.notifyError(error)
        }
      },
      writeupBrief: () => {
        try {
          const projectDir = requireProjectDir(ctx)
          runtime.notifyBusy('正在汇总写作素材…')
          runtime.run(
            call<{ report: string; counts: { registry: number; figures: number; library: number; hasExperimentReport: boolean } }>('writeupBrief', [projectDir]).then(
              (result) =>
                runtime.notify(
                  `素材包已写入 ${result.report}（登记 ${result.counts.registry} 个、图 ${result.counts.figures} 张、文献 ${result.counts.library} 篇${result.counts.hasExperimentReport ? '' : '；还没有实验报告'}）`,
                ),
            ),
          )
        } catch (error) {
          runtime.notifyError(error)
        }
      },
      rankIdeas: () => {
        try {
          const projectDir = requireProjectDir(ctx)
          void (async () => {
            const values = await runtime.ask('想法对擂排序', [
              { name: 'maxCandidates', label: '参战想法数上限', kind: 'number', initial: '6', hint: '2–8；两两对战共 n(n-1)/2 场，每场一次评审调用' },
            ], '开始对擂')
            if (values === null) return
            const maxCandidates = Number(values.maxCandidates)
            runtime.notifyBusy('正在两两对擂（每场一次评审调用，会花一些时间）…')
            runtime.run(
              call<{ battles: number; ties: number; ranked: Array<{ rank: number; title: string; winRate: number }> }>('rankIdeas', [
                projectDir,
                Number.isFinite(maxCandidates) ? { maxCandidates } : {},
              ]).then((result) => {
                const top = result.ranked[0]
                runtime.notify(
                  `对擂完成：${result.battles} 场（平局 ${result.ties} 场）。头名「${top?.title ?? ''}」胜率 ${(top ? top.winRate * 100 : 0).toFixed(0)}%，详见 IDEA_REPORT`,
                )
              }),
            )
          })()
        } catch (error) {
          runtime.notifyError(error)
        }
      },
      planExperiments: () => {
        try {
          const projectDir = requireProjectDir(ctx)
          void (async () => {
            const values = await runtime.ask('规划实验闭环', [
              { name: 'script', label: '主实验脚本', placeholder: 'code/experiment.py', hint: '留空则按目录内容自动挑一个最像的' },
              { name: 'idea', label: '绑定想法名（可留空）', placeholder: 'layer_wise_lr' },
            ], '生成计划')
            if (values === null) return
            const input: Record<string, unknown> = {}
            if (fieldText(values, 'script').length > 0) input.script = fieldText(values, 'script')
            if (fieldText(values, 'idea').length > 0) input.idea = fieldText(values, 'idea')
            runtime.notifyBusy('正在让模型规划实验清单…')
            runtime.run(call<{ plan: string[] }>('planExperiments', [projectDir, input]).then((result) => runtime.notify(`已规划 ${result.plan.length} 次运行`)))
          })()
        } catch (error) {
          runtime.notifyError(error)
        }
      },
      /** 把想法绑进实验档案，后续每轮改码都以它为靶子。 */
      bindIdea: (name: string) => {
        try {
          const projectDir = requireProjectDir(ctx)
          runtime.run(call('bindExperiment', [projectDir, { idea: name }]).then(() => runtime.notify(`实验已绑定想法 ${name}，切到「实验」页开跑`)))
        } catch (error) {
          runtime.notifyError(error)
        }
      },
      /** 一键推进一步：模型改脚本 → 沙箱执行 → 收结果登记 → 写报告。 */
      stepExperiment: (input?: { note?: string; skipCodeChange?: boolean; force?: boolean }) => {
        try {
          const projectDir = requireProjectDir(ctx)
          void (async () => {
            let payload: Record<string, unknown> = { ...(input ?? {}) }
            if (input === undefined) {
              const values = await runtime.ask(
                '跑下一步实验',
                [
                  { name: 'note', label: '本轮额外要求（可留空）', kind: 'area', placeholder: '只扫学习率，别动 batch size' },
                  {
                    name: 'mode',
                    label: '本轮做什么',
                    kind: 'select',
                    initial: 'change-and-run',
                    options: [
                      { value: 'change-and-run', label: '改脚本并运行（推荐）' },
                      { value: 'run-only', label: '不改脚本，直接再跑一次' },
                    ],
                  },
                ],
                '开始',
              )
              if (values === null) return
              payload = { ...(fieldText(values, 'note').length > 0 ? { note: fieldText(values, 'note') } : {}), skipCodeChange: values.mode === 'run-only' }
            }
            runtime.notifyBusy('正在推进实验（改码 → 运行 → 收结果）…')
            runtime.run(
              call<{ note: string; completed: boolean; report: string }>('stepExperiment', [projectDir, payload]).then((result) => {
                runtime.notify(`${result.note}${result.completed ? '；闭环已结束，报告在 ' + result.report : ''}`)
              }),
            )
          })()
        } catch (error) {
          runtime.notifyError(error)
        }
      },
      experimentNotes: () => {
        try {
          const projectDir = requireProjectDir(ctx)
          runtime.notifyBusy('正在把运行记录整理成论文素材…')
          runtime.run(call<{ report: string }>('experimentNotes', [projectDir]).then((result) => runtime.notify(`素材已写入 ${result.report}`)))
        } catch (error) {
          runtime.notifyError(error)
        }
      },
      reopenExperiment: () => {
        try {
          const projectDir = requireProjectDir(ctx)
          runtime.run(call('reopenExperiment', [projectDir]).then(() => runtime.notify('已重新开启实验闭环')))
        } catch (error) {
          runtime.notifyError(error)
        }
      },
      replanFigure: (path: string) => {
        try {
          const projectDir = requireProjectDir(ctx)
          void (async () => {
            const values = await runtime.ask('重绘图表', [
              { name: 'instruction', label: '重绘要求', kind: 'area', required: true, initial: '保留数据含义，改为更清晰的学术图表', hint: '图表类型、配色、坐标轴、图例等' },
              { name: 'path', label: '目标图片', initial: path, required: true },
            ], '开始重绘')
            if (values === null) return
            runtime.notifyBusy('正在调用宿主当前模型重绘图表…')
            runtime.run(call('figureReplan', [projectDir, fieldText(values, 'path'), fieldText(values, 'instruction')]).then(() => runtime.notify(`图表已重绘：${fieldText(values, 'path')}`)))
          })()
        } catch (error) {
          runtime.notifyError(error)
        }
      },
    }

    return api
  }

  /**
   * 每会话一份 api + 一份 runtime（内含它自己的提示/表单/版本 store）。
   * inject 面在会话绑定变化时会重新求值，缓存保证同一个会话拿到的是同一份引用：
   * 换掉引用会让面板里的 useState/useCallback 全部重建，等于把界面状态清空。
   */
  type SessionFace = { api: PanelApi; runtime: PanelRuntime }
  const faceCache = new Map<string, SessionFace>()
  const faceFor = (boundSessionId: string | undefined): SessionFace => {
    const key = boundSessionId ?? ''
    const cached = faceCache.get(key)
    if (cached !== undefined) return cached
    const runtime = createRuntime()
    const built: SessionFace = { api: createApi(boundSessionId, runtime), runtime }
    faceCache.set(key, built)
    return built
  }

  /**
   * 注册随插件生命周期回收。原来自己攒 disposer 再到 apply 的返回值里逐个调用，
   * 漏一处就是插件卸载后残留一个注册；ctx.effect 把回收绑在插件 fiber 上，
   * 而且注册失败会连带整组回滚。effect 的注册函数返回 disposer 即可。
   */
  const keep = (label: string, register: () => unknown): void => {
    outer.effect(() => {
      const dispose = register()
      return typeof dispose === 'function' ? (dispose as () => unknown) : undefined
    }, label)
  }
  /**
   * 右侧栏 tab 注册：两段都走官方公开路径（与 dsh-client-ui-sidebar-browser 同一套）。
   * 类型必须在「声明」阶段就绪，正文槽由 ui-sidebar-right 的 rightbar.session 条目声明，
   * 早于本插件 apply —— 两处都用 inject 等声明，而不是裸 register（裸注册会在槽
   * 尚未声明时抛错，宿主把整个客户端插件判失败）。
   */
  const tabsService = services.sidebarRightTabs
  if (tabsService !== undefined) {
    keep('mathmodel:tab-type', () => tabsService.register({
      id: TAB_ID,
      kind: TAB_ID,
      // 页类型：没有资源地址，按 kind 打开，所以 title 收地址但不读它。
      title: () => '数模论文',
      priority: 'extension',
      // 切到别的 tab、换会话、收起右栏都保留正文：文件树展开状态、搜索词、
      // 滚动位置、已打开的多标签都不会丢。不声明的话每次切回来都是全新组件，
      // 连 Remote 都要重新拉一遍。
      keepMounted: true,
      guide: [{
        id: TAB_ID,
        order: GUIDE_ORDER,
        title: () => '数模论文',
        description: () => '流程、数值、文献与实验闭环',
        icon: PanelIcon,
      }],
    }))
    // 正文是会话作用域：inject 收到宿主派发的 sessionId，取该会话的 api。
    keep('mathmodel:tab-body', () => services.slots.inject('sidebar.right.pane.tab', () =>
      services.slots.register({
        name: 'sidebar.right.pane.tab',
        key: TAB_ID,
        inject: (sessionId?: string) => {
          const face = faceFor(sessionId)
          return {
            api: face.api,
            // store 以 observable 形式交给组件：slot 运行时会把它变成 useNotice / useForm / useRevision。
            hooks: {
              notice: face.runtime.store,
              form: face.runtime.store,
              revision: face.runtime.store,
              check: face.runtime.store,
            },
            dismissNotice: face.runtime.dismiss,
            clearCheck: face.runtime.clearCheck,
          }
        },
      }, MathModelPanel as React.ComponentType<unknown>),
    ))
  } else {
    console.warn('mathmodel: 宿主没有 sidebarRightTabs 服务（dsh < 0.2.2 或右栏被禁用），数模论文面板不会出现')
  }
  /**
   * 打开面板：侧栏底部按钮与外部调用共用这一个动作。
   * openTab 会展开右栏并聚焦已有 tab（页 tab 在同一分栏内去重），所以重复点只是回到它。
   */
  const openPanel = (): void => {
    try {
      services.sidebarRight?.openTab(TAB_ID)
    } catch (error) {
      // 没有会话就没有右栏：这一下什么都不做，不要抛到宿主事件里。
      console.warn('mathmodel: 打开数模论文面板失败（通常是没有选中会话）', error)
    }
  }

  // 侧栏底部入口：右栏收起来、引导页被替换时仍有进得去的门（与 chat-import 同款席位）。
  keep('mathmodel:footer-action', () => services.slots.inject('sidebar.footer.action', () =>
    services.slots.register({ name: 'sidebar.footer.action', id: TAB_ID, order: FOOTER_ORDER, label: '数模论文' }, () => {
      const footerIcon = React.createElement(PanelIcon)
      return React.createElement('button', {
        type: 'button',
        title: '数模论文',
        'aria-label': '数模论文',
        onClick: () => openPanel(),
        style: {
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          width: 36, height: 36, padding: 0, margin: '4px 2px',
          border: 0, borderRadius: 12, background: 'transparent',
          color: 'inherit', cursor: 'pointer', flex: '0 0 auto',
        },
      }, footerIcon)
    }),
  ))

  // 注册已全部挂在 ctx.effect 上，这里只剩 Remote 需要自己拆。
  return async () => {
    await unmountRemote?.()
  }
}
