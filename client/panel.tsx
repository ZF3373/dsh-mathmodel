/*
 * dsh-mathmodel 的浏览器半侧：桌面应用「数模论文」主面板。
 *
 * 契约（slot 系统）：main 是 root 作用域的 keyed slot，key 与 sidebar.panellist
 * 的 id 同值即成为侧边栏可选面板（官方范本：dsh-client-ui-plugin-manager）。
 *
 * 布局（参考 agent 工作台）：左侧分组文件树 + 搜索，右侧多标签预览
 * （文本分页、图片缩放、PDF 内嵌），顶部工具条提供「让 AI 处理」「下载」——
 * 面板本身只读工作区文件（经 remote.workspaceFiles），修改一律交给会话里的
 * agent 完成：「让 AI 处理」就是用文件路径预填 prompt 开新会话。
 * 编译见 tsconfig.client.json 与 scripts/build-client.mjs：产物是 lazy-CJS
 * factory，外部依赖 react 由页面基座模块表提供。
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

type WorkspaceEntry = { name?: string; type?: string }

type WorkspaceFilesGateway = {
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

// ── 项目状态（总览视图） ────────────────────────────────────────────────────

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

type TranslateFile = { source?: unknown; target?: unknown; targetLang?: unknown; engine?: unknown }
type LibraryRawEntry = { title?: unknown; status?: unknown }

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

/** 分页读完一个文本文件；上限防御性设定，超过即截断。 */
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
type FileGroup = { key: string; label: string; files: TreeNode[] }

const GROUP_LABEL: Record<string, string> = {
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
async function listGroups(gateway: WorkspaceFilesGateway, sessionId: string, project: ProjectConfig, signal?: AbortSignal): Promise<FileGroup[]> {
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
      const childPath = dir.length > 0 ? `${dir}/${name}` : name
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
  await walk('', '', 1)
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

function ActionButton({ label, primary, small, onClick }: { label: string; primary?: boolean; small?: boolean; onClick: () => void }) {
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
        padding: small ? '2px 8px' : '5px 12px',
        fontSize: small ? 11 : 12,
        cursor: busy ? 'default' : 'pointer',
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

// ── 总览视图 ────────────────────────────────────────────────────────────────

function OverviewPanel({ model, api }: { model: PanelModel; api: PanelApi }) {
  if (model.kind === 'no-session') {
    return <div style={{ padding: 24, fontSize: 13, opacity: 0.7 }}>还没有可用的会话。先在左侧新建一个会话，把项目目录设为工作区，再回到这个面板。</div>
  }
  if (model.kind === 'no-project') {
    return (
      <div style={{ padding: 24, fontSize: 13, opacity: 0.7 }}>
        当前会话的工作区里没有 <code>.mma/project.json</code>。在会话里运行 <code>mma_init</code> 初始化项目后刷新本面板。
        <div style={{ marginTop: 16 }}>
          <ActionButton label="在会话中初始化项目" primary onClick={api.startInit} />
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
    <div style={{ padding: '12px 16px', fontSize: 13, maxWidth: 900 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, flexWrap: 'wrap', marginBottom: 4 }}>
        <h2 style={{ fontSize: 17, margin: 0 }}>{project.title ?? '未命名项目'}</h2>
        {badges.map((badge) => (
          <span key={badge} style={{ border: '1px solid rgba(127,127,127,0.4)', borderRadius: 999, padding: '1px 9px', fontSize: 11 }}>
            {badge}
          </span>
        ))}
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
          <ActionButton label="在会话中运行 mma_check" primary onClick={api.startCheck} />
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
              <ActionButton label="继续翻译" primary onClick={api.startTranslate} />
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

// ── 文件总管视图 ────────────────────────────────────────────────────────────

const EXPLORER_WIDTH = 260

type ExplorerApi = {
  gateway: WorkspaceFilesGateway | undefined
  session: () => string | null
  loadGroups: (signal?: AbortSignal) => Promise<{ sessionId: string; groups: FileGroup[] } | null>
  search: (query: string, signal?: AbortSignal) => Promise<{ groups: FileGroup[]; truncated: boolean } | null>
  readText: (path: string, offset: number, signal?: AbortSignal) => Promise<{ text: string; eof: boolean; lines: number; bytes: number | null } | null>
  readBinary: (path: string, maxBytes: number, signal?: AbortSignal) => Promise<{ data: Uint8Array; truncated: boolean } | null>
  askAi: (path: string) => void
}

function basename(path: string): string {
  const index = path.lastIndexOf('/')
  return index === -1 ? path : path.slice(index + 1)
}

function bytesLabel(bytes: number | null): string {
  if (bytes === null) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 102.4) / 10} KB`
  return `${Math.round(bytes / 10485.76) / 10} MB`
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
function FileView({ api, path, onAskAi }: { api: ExplorerApi; path: string; onAskAi: (path: string) => void }) {
  const kind = kindOf(path)
  const [textPages, setTextPages] = React.useState<string[]>([])
  const [textEof, setTextEof] = React.useState(false)
  const [textBytes, setTextBytes] = React.useState<number | null>(null)
  const [loadingMore, setLoadingMore] = React.useState(false)
  const [imageScale, setImageScale] = React.useState(1)
  const [binary, setBinary] = React.useState<{ url: string; truncated: boolean } | null>(null)
  const [failed, setFailed] = React.useState<string | null>(null)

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
          setBinary({ url: URL.createObjectURL(blob), truncated: result.truncated })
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
  }, [api, kind, path])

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
  toolbar.push(<span key="spacer" style={{ flex: 1 }} />)
  toolbar.push(<ActionButton key="ai" label="让 AI 处理" primary small onClick={() => onAskAi(path)} />)
  toolbar.push(<ActionButton key="download" label="下载" small onClick={download} />)

  let body: React.ReactNode
  if (failed !== null) {
    body = <div style={{ padding: 24, fontSize: 13, opacity: 0.65 }}>{failed}</div>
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
        <embed src={binary.url} type="application/pdf" style={{ flex: 1, borderRadius: 6 }} />
      ) : (
        <div style={{ padding: 24, fontSize: 13, opacity: 0.6 }}>正在加载 PDF…</div>
      )
  } else if (kind === 'text' && textPages.length > 0) {
    body = (
      <div style={{ flex: 1, overflow: 'auto', padding: 16 }}>
        <pre style={{ margin: 0, fontSize: 12, lineHeight: 1.55, whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}>
          {textPages.join('')}
        </pre>
      </div>
    )
  } else if (kind === 'text') {
    body = <div style={{ padding: 24, fontSize: 13, opacity: 0.6 }}>正在加载…</div>
  } else {
    body = (
      <div style={{ padding: 24, fontSize: 13, opacity: 0.65 }}>
        该类型不支持内嵌预览。可以用「下载」保存，或「让 AI 处理」在会话里查看。
      </div>
    )
  }

  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 12px', borderBottom: '1px solid rgba(127,127,127,0.25)', flexWrap: 'wrap' }}>{toolbar}</div>
      {body}
    </div>
  )
}

function FileExplorer({ api, projectDirs, onAskAi }: { api: ExplorerApi; projectDirs: Record<string, string> | undefined; onAskAi: (path: string) => void }) {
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
  }, [api, refreshTick])

  // 搜索防抖：300ms 后走宿主搜索（覆盖扫描根之外的文件）。
  React.useEffect(() => {
    if (query.trim().length === 0) {
      setSearchTruncated(false)
      return undefined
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

  const closeTab = React.useCallback((path: string) => {
    setTabs((tabsNow) => {
      const next = tabsNow.filter((item) => item !== path)
      setActive((activeNow) => (activeNow === path ? next[next.length - 1] ?? null : activeNow))
      return next
    })
  }, [])

  const rootDirs = React.useMemo(() => Object.values(projectDirs ?? {}).join('、'), [projectDirs])

  const sidebar = (
    <div style={{ width: EXPLORER_WIDTH, flexShrink: 0, display: 'flex', flexDirection: 'column', borderRight: '1px solid rgba(127,127,127,0.25)', minHeight: 0 }}>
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
        <div style={{ ...mutedStyle, marginTop: 6, display: 'flex', justifyContent: 'space-between' }}>
          <span>{sessionId === null ? '未绑定会话' : `已连接会话 ${sessionId.slice(0, 8)}`}</span>
          <span
            onClick={() => setRefreshTick((tick) => tick + 1)}
            style={{ cursor: 'pointer' }}
          >
            {searching ? '搜索中…' : '刷新'}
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
    <div style={{ flex: 1, display: 'flex', minHeight: 0 }}>
      {sidebar}
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 }}>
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
          <FileView key={active} api={api} path={active} onAskAi={onAskAi} />
        ) : (
          <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 13, opacity: 0.55, textAlign: 'center', padding: 20 }}>
            在左侧选择文件预览；图表与论文可以直接看，
            <br />
            「让 AI 处理」会把文件交给会话里的 agent 动手修改。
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
type ReviewRoundRaw = { round?: unknown; reviewer?: unknown; executor?: unknown; score?: unknown; reviewedAt?: unknown }
type ReviewRaw = { rounds?: ReviewRoundRaw[] }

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
  | { kind: 'no-project'; sessionId: string }
  | {
      kind: 'ok'
      sessionId: string
      title: string
      started: boolean
      template: 'contest' | 'research'
      steps: PipelineStep[]
      complete: boolean
      rounds: { round: number; reviewer: string; executor: string; score: number; reviewedAt: string }[]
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

  const rounds = (reviewRaw?.rounds ?? [])
    .filter((round): round is ReviewRoundRaw & { round: number; score: number } => typeof round?.round === 'number' && typeof round?.score === 'number')
    .map((round) => ({
      round: round.round,
      score: round.score,
      reviewer: typeof round.reviewer === 'string' ? round.reviewer : '?',
      executor: typeof round.executor === 'string' ? round.executor : '?',
      reviewedAt: typeof round.reviewedAt === 'string' ? round.reviewedAt : '',
    }))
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
  if (model.kind === 'no-project') {
    return (
      <div style={{ padding: 24, fontSize: 13, opacity: 0.7 }}>
        当前会话的工作区里没有 <code>.mma/project.json</code>。先初始化项目再启动流水线。
        <div style={{ marginTop: 16 }}>
          <ActionButton label="在会话中初始化项目" primary onClick={api.startInit} />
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
          <ActionButton label="在会话中启动工作流" primary onClick={api.startWorkflow} />
        </div>
      )}

      {awaiting !== undefined && (
        <div style={{ ...cardStyle, borderColor: 'rgba(212,160,23,0.6)', background: 'rgba(212,160,23,0.08)' }}>
          <p style={titleStyle}>等你拍板：{awaiting.title}</p>
          {awaiting.comment !== undefined && (
            <p style={{ margin: '0 0 8px', fontSize: 12 }}>上次修改意见：{awaiting.comment}</p>
          )}
          <p style={{ margin: '0 0 10px', fontSize: 12, opacity: 0.75 }}>
            产物已齐备。确认通过就继续下一步；要改就把意见交给 agent 记录并逐条修改。
          </p>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <ActionButton label="确认继续" primary onClick={() => api.approveGate(awaiting.title)} />
            <ActionButton label="提交修改意见" onClick={() => api.reviseGate(awaiting.title)} />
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
          <ActionButton label="在会话中查看精确进度" small onClick={api.startCheck} />
        </div>
      </div>

      <div style={cardStyle}>
        <p style={titleStyle}>对抗审稿{model.rounds.length > 0 ? `（${model.rounds.length} 轮${model.reviewPassed ? '，已达标' : ''}）` : ''}</p>
        {model.rounds.length === 0 ? (
          <p style={mutedStyle}>还没有审稿轮次。科研流水线的 review 步骤需要跨模型审稿达标。</p>
        ) : (
          <div>
            {model.rounds.map((round, index) => {
              const previous = model.rounds[index - 1]
              const trend = previous === undefined ? '' : round.score > previous.score ? ' ▲' : round.score < previous.score ? ' ▼' : ' ─'
              return (
                <div key={round.round} style={{ ...rowStyle, fontSize: 12 }}>
                  <span style={monoStyle}>第 {round.round} 轮</span>
                  <span style={{ fontWeight: 600 }}>{round.score} 分{trend}</span>
                  <span style={mutedStyle}>评审 {round.reviewer} / 执行 {round.executor}</span>
                </div>
              )
            })}
          </div>
        )}
        <div style={{ marginTop: 10 }}>
          <ActionButton label="发起下一轮审稿" primary onClick={api.startReview} />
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
          <ActionButton label="让 AI 处理" small onClick={() => onAskAi(item.path)} />
        </div>
      </div>
    </div>
  )
}

function FiguresPanel({ explorer, load, onAskAi, onReplan }: {
  explorer: ExplorerApi
  load: (signal?: AbortSignal) => Promise<{ sessionId: string; items: FigureItem[] } | null>
  onAskAi: (path: string) => void
  onReplan: (path: string) => void
}) {
  const [items, setItems] = React.useState<FigureItem[] | null>(null)
  const [lightbox, setLightbox] = React.useState<{ item: FigureItem; url: string } | null>(null)
  const [scale, setScale] = React.useState(1)
  const [tick, setTick] = React.useState(0)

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
              <ActionButton label="让 AI 处理" small onClick={() => onAskAi(item.path)} />
            </div>
          ))}
        </div>
      )}
      {lightbox !== null && (
        <div
          onClick={() => setLightbox(null)}
          style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 24 }}
        >
          <div onClick={(event) => event.stopPropagation()} style={{ display: 'flex', flexDirection: 'column', gap: 10, maxWidth: '90%', maxHeight: '90%' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#fff', flexWrap: 'wrap' }}>
              <span style={monoStyle}>{lightbox.item.path}</span>
              <span style={{ flex: 1 }} />
              <ActionButton label="−" small onClick={() => setScale((value) => Math.max(0.25, value - 0.25))} />
              <span style={{ fontSize: 11 }}>{Math.round(scale * 100)}%</span>
              <ActionButton label="＋" small onClick={() => setScale((value) => Math.min(4, value + 0.25))} />
              <ActionButton label="换画法" primary small onClick={() => onReplan(lightbox.item.path)} />
              <ActionButton label="关闭" small onClick={() => setLightbox(null)} />
            </div>
            <div style={{ overflow: 'auto', display: 'flex', justifyContent: 'center' }}>
              <img src={lightbox.url} alt={basename(lightbox.item.path)} style={{ width: `${100 * scale}%`, maxWidth: 'none', borderRadius: 6 }} />
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

// ── 面板外壳 ────────────────────────────────────────────────────────────────

type PanelApi = {
  overview: () => Promise<PanelModel>
  pipeline: () => Promise<PipelineModel>
  figures: (signal?: AbortSignal) => Promise<{ sessionId: string; items: FigureItem[] } | null>
  explorer: ExplorerApi
  startInit: () => void
  startCheck: () => void
  startTranslate: () => void
  startWorkflow: () => void
  approveGate: (title: string) => void
  reviseGate: (title: string) => void
  startReview: () => void
  replanFigure: (path: string) => void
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

function MathModelPanel(props: { api: PanelApi }) {
  const [view, setView] = React.useState<'files' | 'pipeline' | 'figures' | 'overview'>('files')
  const [model, setModel] = React.useState<PanelModel | null>(null)
  const [pipeline, setPipeline] = React.useState<PipelineModel | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const sessionId = React.useMemo(() => props.api.explorer.session(), [props.api])
  const projectDirs = model?.kind === 'ok' ? model.project.dirs : undefined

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

  React.useEffect(() => {
    reloadOverview()
  }, [reloadOverview])

  React.useEffect(() => {
    if (view === 'pipeline') reloadPipeline()
  }, [reloadPipeline, view])

  // 会话切换轮询：主列换会话后 5 秒内跟随（explorer 自己监听 sessionId 变化重载树）。
  const [, setSessionTick] = React.useState(0)
  React.useEffect(() => {
    const timer = window.setInterval(() => {
      setSessionTick((tick) => tick + 1)
      if (view === 'overview') reloadOverview()
      if (view === 'pipeline') reloadPipeline()
    }, 5000)
    return () => window.clearInterval(timer)
  }, [reloadOverview, reloadPipeline, view])

  const stageStrip =
    model?.kind === 'ok' ? (
      <span style={{ display: 'inline-flex', alignItems: 'center', marginLeft: 12 }}>
        {STAGE_ORDER.map((stage, index) => (
          <React.Fragment key={stage}>
            {index > 0 && <span style={{ margin: '0 6px', opacity: 0.35, fontSize: 10 }}>→</span>}
            <StageChip stage={stage} passed={model.stagePassed[stage]} hint={model.stageHints[stage]} />
          </React.Fragment>
        ))}
      </span>
    ) : null

  const VIEW_LABEL = { files: '文件', pipeline: '流水线', figures: '图表库', overview: '总览' } as const
  const header = (
    <div style={{ display: 'flex', alignItems: 'center', padding: '8px 14px', borderBottom: '1px solid rgba(127,127,127,0.25)', flexWrap: 'wrap' }}>
      <span style={{ fontSize: 14, fontWeight: 600 }}>数模论文</span>
      {stageStrip}
      <span style={{ flex: 1 }} />
      <span style={{ display: 'inline-flex', gap: 2, border: '1px solid rgba(127,127,127,0.35)', borderRadius: 8, overflow: 'hidden' }}>
        {(['files', 'pipeline', 'figures', 'overview'] as const).map((name) => (
          <span
            key={name}
            onClick={() => setView(name)}
            style={{
              padding: '3px 12px',
              fontSize: 12,
              cursor: 'pointer',
              background: view === name ? 'rgba(127,127,127,0.16)' : 'transparent',
            }}
          >
            {VIEW_LABEL[name]}
          </span>
        ))}
      </span>
    </div>
  )

  let body: React.ReactNode
  if (error !== null) {
    body = <div style={{ padding: 24, fontSize: 13, color: '#c25e5e' }}>面板加载失败：{error}</div>
  } else if (view === 'files') {
    body = <FileExplorer api={props.api.explorer} projectDirs={projectDirs} onAskAi={props.api.explorer.askAi} />
  } else if (view === 'figures') {
    body = (
      <FiguresPanel
        explorer={props.api.explorer}
        load={props.api.figures}
        onAskAi={props.api.explorer.askAi}
        onReplan={props.api.replanFigure}
      />
    )
  } else if (view === 'pipeline') {
    body = pipeline === null ? <div style={{ padding: 24, fontSize: 13, opacity: 0.6 }}>正在读取流水线…</div> : <PipelinePanel model={pipeline} api={props.api} />
  } else if (model === null) {
    body = <div style={{ padding: 24, fontSize: 13, opacity: 0.6 }}>正在读取项目状态…</div>
  } else {
    body = <OverviewPanel model={model} api={props.api} />
  }

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      {header}
      {body}
      {view === 'files' && sessionId === null && (
        <div style={{ padding: '6px 14px', ...mutedStyle, borderTop: '1px solid rgba(127,127,127,0.25)' }}>
          没有绑定会话：新建一个以项目目录为工作区的会话后，文件树会出现。
        </div>
      )}
    </div>
  )
}

/** 客户端插件入口：slot 系统按模块 inject 注入服务，与宿主半侧的 apply 同构。 */
export const inject = ['slots', 'sessions', 'workspaces', 'remote', 'remote.workspaceFiles', 'uiWorkspace']

export function* apply(ctx: PanelContext): Generator<unknown, void, unknown> {
  const explorer: ExplorerApi = {
    gateway: ctx.remote.workspaceFiles,
    session: () => currentSessionId(ctx.sessions),
    loadGroups: async (signal?: AbortSignal) => {
      const sessionId = currentSessionId(ctx.sessions)
      const gateway = ctx.remote.workspaceFiles
      if (sessionId === null || gateway === undefined) return null
      const project = await loadProjectForSession(gateway, sessionId, signal)
      if (project === null) return { sessionId, groups: [] }
      return { sessionId, groups: await listGroups(gateway, sessionId, project, signal) }
    },
    search: async (query: string, signal?: AbortSignal) => {
      const sessionId = currentSessionId(ctx.sessions)
      const gateway = ctx.remote.workspaceFiles
      if (sessionId === null || gateway === undefined) return { groups: [], truncated: false }
      const result = await searchFiles(gateway, sessionId, query, signal)
      return result ?? { groups: [], truncated: false }
    },
    readText: async (path: string, offset: number, signal?: AbortSignal) => {
      const sessionId = currentSessionId(ctx.sessions)
      const gateway = ctx.remote.workspaceFiles
      if (sessionId === null || gateway === undefined) return null
      // limit 缺省 = 宿主 maxLines：显式传更大的 limit 会 bad-request。
      const result = await settle(() => gateway.read(sessionId, path, { offset }, signal))
      if (result === null) return null
      const text = result.text ?? ''
      return { text, eof: result.eof === true, lines: text.split('\n').length, bytes: typeof result.bytes === 'number' ? result.bytes : null }
    },
    readBinary: async (path: string, maxBytes: number, signal?: AbortSignal) => {
      const sessionId = currentSessionId(ctx.sessions)
      const gateway = ctx.remote.workspaceFiles
      if (sessionId === null || gateway === undefined) return null
      return readBytesWhole(gateway, sessionId, path, maxBytes, signal)
    },
    askAi: (path: string) => {
      const kind = kindOf(path)
      const task =
        kind === 'image'
          ? `这是一张图（${path}）。请查看它：如果是数据图，核对数据来源与坐标轴/图例规范，指出问题并直接修正产生它的代码后重新生成。`
          : kind === 'pdf'
            ? `这是 ${path}。请查看内容，判断它在当前项目里的作用，直接动手完善它或指出问题。`
            : `请查看工作区文件「${path}」：根据内容判断下一步（论文写作、图表修正、数据核对、结果登记），直接动手修改或汇报问题；改完用 mma_check 检查。`
      ctx.uiWorkspace.startSession(undefined, { prompt: task, whenDraftExists: 'append' })
    },
  }

  const api: PanelApi = {
    overview: () => {
      const sessionId = currentSessionId(ctx.sessions)
      if (sessionId === null) return Promise.resolve({ kind: 'no-session' } as PanelModel)
      return loadPanelModel(ctx, sessionId)
    },
    pipeline: () => {
      const sessionId = currentSessionId(ctx.sessions)
      if (sessionId === null) return Promise.resolve({ kind: 'no-session' } as PipelineModel)
      return loadPipelineModel(ctx, sessionId)
    },
    figures: async (signal?: AbortSignal) => {
      const sessionId = currentSessionId(ctx.sessions)
      const gateway = ctx.remote.workspaceFiles
      if (sessionId === null || gateway === undefined) return null
      const project = await loadProjectForSession(gateway, sessionId, signal)
      if (project === null) return { sessionId, items: [] }
      return { sessionId, items: await listFigures(gateway, sessionId, project, signal) }
    },
    explorer,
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
    startWorkflow: () => {
      ctx.uiWorkspace.startSession(undefined, {
        prompt:
          '调用 mma_workflow(action="start") 为当前项目启动工作流（竞赛项目用 contest 模板，科研项目用 research 模板），' +
          '然后汇报步骤时间线与第一步要做什么。',
        whenDraftExists: 'append',
      })
    },
    approveGate: (title: string) => {
      ctx.uiWorkspace.startSession(undefined, {
        prompt: `我确认通过「${title}」这一步。请调用 mma_workflow(action="approve", decision="approve") 记录，然后继续下一步。`,
        whenDraftExists: 'append',
      })
    },
    reviseGate: (title: string) => {
      ctx.uiWorkspace.startSession(undefined, {
        prompt:
          `我对「${title}」这一步有修改意见。请先问我具体意见，再调用 mma_workflow(action="approve", decision="revise", comment=我的原话) 记录，` +
          '然后逐条修改；改完产物齐备会再次停在审批门等我确认。',
        whenDraftExists: 'append',
      })
    },
    startReview: () => {
      ctx.uiWorkspace.startSession(undefined, {
        prompt:
          '发起下一轮对抗审稿：先取 mma_guide(topic="review") 的 rubric，提示我在宿主里切换到与执行者不同的模型担任评审者，' +
          '逐维度打分并列问题，然后用 mma_review(action="record") 登记；评分未达标就切回执行者按 issues 逐条修改后再审。',
        whenDraftExists: 'append',
      })
    },
    replanFigure: (path: string) => {
      ctx.uiWorkspace.startSession(undefined, {
        prompt:
          `这是论文里的图「${path}」。请先查看它和产生它的绘图代码：` +
          '1) 指出当前画法哪里不够（图表类型、配色、坐标轴、图例、信息密度）；' +
          '2) 给出更合适的画法并说明理由；' +
          '3) 等我确认后再修改代码重新生成，替换后运行 mma_check。未经我确认不要直接改图。',
        whenDraftExists: 'append',
      })
    },
  }

  yield ctx.slots.inject('main', () =>
    ctx.slots.register({ name: 'main', key: PANEL_ID, inject: () => ({ api }) }, MathModelPanel as React.ComponentType<unknown>),
  )
  yield ctx.slots.inject('sidebar.panellist', () =>
    ctx.slots.register({ name: 'sidebar.panellist', id: PANEL_ID, order: PANEL_ORDER, label: '数模论文' }, PanelIcon as React.ComponentType<unknown>),
  )
}
