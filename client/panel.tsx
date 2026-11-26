/*
 * dsh-mathmodel 的浏览器半侧：桌面应用「数模论文」主面板。
 *
 * 契约（slot 系统）：main 是 root 作用域的 keyed slot，key 与 sidebar.panellist
 * 的 id 同值即成为侧边栏可选面板（官方范本：dsh-client-ui-plugin-manager）。
 * 数据全部经 remote.workspaceFiles 按会话读取工作区文件——只读，不修改任何内容。
 * 编译见 tsconfig.client.json 与 scripts/build-client.mjs：产物是 lazy-CJS factory，
 * 外部依赖 react / react/jsx-runtime 由页面基座模块表提供。
 */
import * as React from 'react'

/** 客户端服务的最小结构面。字段名以官方客户端为准，缺一律按不可用降级。 */
type SlotsService = {
  inject: (name: string, factory: () => unknown) => unknown
  register: (options: Record<string, unknown>, component: React.ComponentType<unknown>) => unknown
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
}

type WorkspaceFilesGateway = {
  stat: (sessionId: string, path: string, signal?: AbortSignal) => Promise<{ bytes?: number }>
  read: (
    sessionId: string,
    path: string,
    range?: { offset?: number; limit?: number },
    signal?: AbortSignal,
  ) => Promise<{ text?: string; eof?: boolean; bytes?: number }>
  list: (
    sessionId: string,
    path: string,
    signal?: AbortSignal,
  ) => Promise<{ entries?: Array<{ name?: string; type?: string }> }>
}

type RemoteService = { workspaceFiles?: WorkspaceFilesGateway }

type UiWorkspaceService = {
  startSession: (workspaceId: string | undefined, options?: { prompt?: string; whenDraftExists?: string }) => unknown
}

type PanelContext = {
  slots: SlotsService
  sessions: SessionsService
  workspaces: WorkspacesService
  remote: RemoteService
  uiWorkspace: UiWorkspaceService
}

/** main keyed slot 与侧边栏入口共用的面板 id。 */
const PANEL_ID = 'mathmodel'
/** 排在插件管理（order 0）与定时任务（order 10）之后。 */
const PANEL_ORDER = 20

type ProjectConfig = {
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

/** 当前主列承载的会话；找不到时回退到任一未归档会话，保证面板有数据源。 */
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

/** gateway 错误一律降级为 null：面板是只读视图，缺什么显示什么。 */
async function settle<T>(call: () => Promise<T>): Promise<T | null> {
  try {
    return await call()
  } catch {
    return null
  }
}

/** 分页读完一个小文本文件；上限防御性设定，超过即截断。 */
async function readWhole(gateway: WorkspaceFilesGateway, sessionId: string, path: string, signal?: AbortSignal): Promise<{ text: string; truncated: boolean } | null> {
  let text = ''
  let offset = 1
  for (let page = 0; page < 30; page += 1) {
    const result = await settle(() => gateway.read(sessionId, path, { offset }, signal))
    if (result === null) return text.length > 0 ? { text, truncated: true } : null
    text += result.text ?? ''
    if (result.eof) return { text, truncated: false }
    const lines = (result.text ?? '').split('\n').length
    if (lines <= 0) return { text, truncated: true }
    offset += lines
  }
  return { text, truncated: true }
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

type TranslateFile = { source?: unknown; target?: unknown; targetLang?: unknown; engine?: unknown }
type LibraryRawEntry = { title?: unknown; status?: unknown }

// ── 视图 ─────────────────────────────────────────────────────────────────────

const cardStyle: React.CSSProperties = {
  border: '1px solid var(--dsh-border, rgba(127,127,127,0.35))',
  borderRadius: 10,
  padding: '12px 16px',
  marginBottom: 12,
}
const titleStyle: React.CSSProperties = { fontSize: 13, fontWeight: 600, margin: '0 0 8px', opacity: 0.75 }
const rowStyle: React.CSSProperties = { display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap', margin: '2px 0' }
const monoStyle: React.CSSProperties = { fontFamily: 'ui-monospace, monospace', fontSize: 12 }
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

function ActionButton({ label, primary, onClick }: { label: string; primary?: boolean; onClick: () => void }) {
  const [busy, setBusy] = React.useState(false)
  return (
    <button
      type="button"
      disabled={busy}
      onClick={() => {
        setBusy(true)
        try {
          onClick()
        } finally {
          setBusy(false)
        }
      }}
      style={{
        borderRadius: 8,
        padding: '5px 12px',
        fontSize: 12,
        cursor: busy ? 'default' : 'pointer',
        border: '1px solid rgba(127,127,127,0.45)',
        background: primary ? 'rgba(127,127,127,0.14)' : 'transparent',
        color: 'inherit',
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

function PanelBody({ model, onStartInit, onStartCheck, onStartTranslate, onRefresh }: {
  model: PanelModel
  onStartInit: () => void
  onStartCheck: () => void
  onStartTranslate: () => void
  onRefresh: () => void
}) {
  if (model.kind === 'no-session') {
    return (
      <div style={{ padding: 24, fontSize: 13, opacity: 0.7 }}>
        还没有可用的会话。先在左侧新建一个会话，把项目目录设为工作区，再回到这个面板。
      </div>
    )
  }
  if (model.kind === 'no-project') {
    return (
      <div style={{ padding: 24, fontSize: 13, opacity: 0.7 }}>
        当前会话的工作区里没有 <code>.mma/project.json</code>。在会话里运行 <code>mma_init</code> 初始化项目后刷新本面板。
        <div style={{ marginTop: 16 }}>
          <ActionButton label="在会话中初始化项目" primary onClick={onStartInit} />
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

  return (
    <div style={{ padding: '16px 20px', fontSize: 13, maxWidth: 860 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, flexWrap: 'wrap', marginBottom: 4 }}>
        <h2 style={{ fontSize: 17, margin: 0 }}>{project.title ?? '未命名项目'}</h2>
        {badges.map((badge) => (
          <span key={badge} style={{ border: '1px solid rgba(127,127,127,0.4)', borderRadius: 999, padding: '1px 9px', fontSize: 11 }}>
            {badge}
          </span>
        ))}
        <span style={{ flex: 1 }} />
        <ActionButton label="刷新" onClick={onRefresh} />
      </div>
      {model.workspaceLabel !== null && <div style={{ ...mutedStyle, ...monoStyle, marginBottom: 12 }}>{model.workspaceLabel}</div>}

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
        <div style={{ ...rowStyle, marginTop: 6, ...mutedStyle }}>
          <span>建模报告 {model.reportBytes === null ? '缺' : `${Math.round(model.reportBytes / 100) / 10} KB`}</span>
          <span>·</span>
          <span>脚本 {model.codeFiles}</span>
          <span>·</span>
          <span>登记 {model.registryEntries.length}</span>
          <span>·</span>
          <span>图 {model.figureFiles}</span>
          <span>·</span>
          <span>论文 {model.paperBytes === null ? '缺' : `${Math.round(model.paperBytes / 100) / 10} KB`}</span>
        </div>
        <div style={{ marginTop: 10 }}>
          <ActionButton label="在会话中运行 mma_check" primary onClick={onStartCheck} />
        </div>
      </div>

      <div style={cardStyle}>
        <p style={titleStyle}>登记数值（results/registry.json）</p>
        {model.registryEntries.length === 0 ? (
          <p style={mutedStyle}>还没有登记。用 mma_record 登记要写进论文的每个数值。</p>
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
      </div>

      <div style={cardStyle}>
        <p style={titleStyle}>翻译工作区</p>
        {model.translate === null ? (
          <p style={mutedStyle}>未建立。用 mma_translate 指定源文与译文后，这里会显示工作区与术语表。</p>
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
              <span>检查用 mma_check(scope=&quot;translate&quot;)</span>
            </div>
            <div style={{ marginTop: 10 }}>
              <ActionButton label="继续翻译" primary onClick={onStartTranslate} />
            </div>
          </>
        )}
      </div>

      <div style={cardStyle}>
        <p style={titleStyle}>文献库（library/papers.json）</p>
        {model.libraryTotal === 0 ? (
          <p style={mutedStyle}>还没有登记文献。用 mma_library 登记正在读的每一篇。</p>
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
      </div>
    </div>
  )
}

function PanelIcon() {
  // 简单的「文档+对勾」线性图标，随主题着色。
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true">
      <path d="M3 1.5h7l3 3V14.5H3z" strokeLinejoin="round" />
      <path d="M5.5 8.5l2 2 3.5-4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

type PanelFace = {
  load: () => Promise<PanelModel>
  startInit: () => void
  startCheck: () => void
  startTranslate: () => void
}

function MathModelPanel(props: { api: PanelFace }) {
  const [model, setModel] = React.useState<PanelModel | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const reload = React.useCallback(() => {
    props.api
      .load()
      .then((loaded) => {
        setModel(loaded)
        setError(null)
      })
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)))
  }, [props.api])
  React.useEffect(() => {
    reload()
  }, [reload])
  // 会话切换轮询：主列换会话后 5 秒内跟随。
  React.useEffect(() => {
    const timer = window.setInterval(reload, 5000)
    return () => window.clearInterval(timer)
  }, [reload])

  if (error !== null) {
    return <div style={{ padding: 24, fontSize: 13, color: '#c25e5e' }}>面板加载失败：{error}</div>
  }
  if (model === null) {
    return <div style={{ padding: 24, fontSize: 13, opacity: 0.6 }}>正在读取项目状态…</div>
  }
  return <PanelBody model={model} onStartInit={props.api.startInit} onStartCheck={props.api.startCheck} onStartTranslate={props.api.startTranslate} onRefresh={reload} />
}

/** 客户端插件入口：slot 系统按模块 inject 注入服务，与宿主半侧的 apply 同构。 */
export const inject = ['slots', 'sessions', 'workspaces', 'remote', 'remote.workspaceFiles', 'uiWorkspace']

export function* apply(ctx: PanelContext): Generator<unknown, void, unknown> {
  const face: PanelFace = {
    load: () => {
      const sessionId = currentSessionId(ctx.sessions)
      if (sessionId === null) return Promise.resolve({ kind: 'no-session' } as PanelModel)
      return loadPanelModel(ctx, sessionId)
    },
    startInit: () => {
      ctx.uiWorkspace.startSession(undefined, {
        prompt: '在这个工作区里调用 mma_init 初始化数学建模/论文项目：询问我 kind（竞赛或科研论文）、标题、语言与排版引擎，然后完成初始化。',
        whenDraftExists: 'append',
      })
    },
    startCheck: () => {
      ctx.uiWorkspace.startSession(undefined, {
        prompt: '对当前数模/论文项目运行 mma_check，先修复所有 error，再处理 warn，最后汇报改了什么。',
        whenDraftExists: 'append',
      })
    },
    startTranslate: () => {
      ctx.uiWorkspace.startSession(undefined, {
        prompt:
          '继续翻译工作区：先调用 mma_translate 查看进度与下一个未译章节的段落计划，按计划继续翻译，' +
          '译完一批用 mma_check(scope="translate") 检查并修复。',
        whenDraftExists: 'append',
      })
    },
  }
  yield ctx.slots.inject('main', () =>
    ctx.slots.register({ name: 'main', key: PANEL_ID, inject: () => ({ api: face }) }, MathModelPanel as React.ComponentType<unknown>),
  )
  yield ctx.slots.inject('sidebar.panellist', () =>
    ctx.slots.register({ name: 'sidebar.panellist', id: PANEL_ID, order: PANEL_ORDER, label: '数模论文' }, PanelIcon as React.ComponentType<unknown>),
  )
}
