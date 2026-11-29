import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { Script } from 'node:vm'
import { callRemote, RemoteCallError } from '../client/remote.js'
import { isNotInitialized, listGroups, readWhole, type ProjectConfig, type WorkspaceFilesGateway } from '../client/panel.js'

// 编译产物在 .test-build/test/ 下，仓库根要多退一级。

/** 客户端模块系统（dsh-client-modules）对第三方包的硬契约。 */
test('client bundle 符合 lazy-CJS factory 格式，外部依赖只在基座模块表内', () => {
  const bundle = readFileSync(new URL('../../lib/client.js', import.meta.url), 'utf8')
  assert.ok(bundle.includes('window.__ModuleLoader__.load({id:`dsh-mathmodel`,factory:require=>{'), 'factory 头部格式不符')
  assert.ok(bundle.trimEnd().endsWith('return __registry["./panel.js"]\n}});'), 'factory 尾部格式不符')
  // 宿主把本文件当 <script> 解析：括号不配对时 factory 不登记，侧栏面板入口静默消失。
  assert.doesNotThrow(() => new Script(bundle), 'bundle 语法不合法，宿主无法加载')
  assert.ok(bundle.includes('exports.apply'), '缺 exports.apply')
  assert.ok(bundle.includes('exports.inject'), '缺 exports.inject')
  assert.ok(bundle.includes('$mount'), '面板必须挂载 Remote contribution')
  assert.ok(bundle.includes("endpoint('init'"), 'bundle 缺 Remote descriptor')
  // 客户端半侧必须自包含：require 只允许页面基座模块表的键（见 dsh-web-frontend 的 qJ()）。
  const requires = [...bundle.matchAll(/require\("([^"]+)"\)/g)].map((match) => match[1])
  const BASELINE = ['react', 'react/jsx-runtime', 'react-dom', 'react-dom/client', '@deepseek-ai/cordis', 'zod', '@tanstack/react-virtual', '@deepseek-ai/dsh-client-store', '@deepseek-ai/dsh-client-ui-slots', '@deepseek-ai/dsh-client-ui-primitives', '@deepseek-ai/dsh-client-ui-dockkit']
  for (const specifier of requires) {
    assert.ok(BASELINE.includes(specifier), `require("${specifier}") 不在基座模块表，需声明 dsh.client.external 或改用基座依赖`)
  }
  assert.ok(requires.includes('react'), '面板组件需要 react')
  assert.ok(requires.includes('zod'), 'Remote descriptor 需要 zod')
})

test('分页读取在页间补换行，不会把 line2line3 粘在一起', async () => {
  const pages = ['line1\nline2', 'line3\nline4']
  const gateway = {
    read: async (_sessionId: string, _path: string, range?: { offset?: number }) => {
      const offset = range?.offset ?? 1
      const pageIndex = Math.floor((offset - 1) / 2)
      return { text: pages[pageIndex] ?? '', eof: pageIndex === pages.length - 1 }
    },
  } as unknown as WorkspaceFilesGateway
  const result = await readWhole(gateway, 'session-a', 'notes.md')
  assert.deepEqual(result, { text: 'line1\nline2\nline3\nline4', truncated: false })
})

test('文件树用 . 列根目录，根目录散件也能显示', async () => {
  const calls: string[] = []
  const gateway = {
    list: async (_sessionId: string, path: string) => {
      calls.push(path)
      if (path === '.') return { entries: [{ name: 'notes.md', type: 'file' }, { name: 'code', type: 'directory' }] }
      if (path === 'code') return { entries: [{ name: 'main.py', type: 'file' }] }
      return { entries: [] }
    },
  } as unknown as WorkspaceFilesGateway
  const project: ProjectConfig = { dirs: { code: 'code', figures: 'figures', results: 'results', reports: 'reports', paper: 'paper', library: 'library' } }
  const groups = await listGroups(gateway, 'session-a', project)
  assert.ok(calls.includes('.'), `根目录应使用 . 读取：${calls.join(',')}`)
  assert.ok(groups.flatMap((group) => group.files).some((file) => file.path === 'notes.md'))
})

test('Remote 错误保留 details，面板才能区分未初始化与其它失败', async () => {
  const gateway = {
    mathmodel: {
      settings: async () => ({ ok: false as const, error: { code: 'mathmodel/failed', message: '未初始化', details: { code: 'MMA_NOT_INITIALIZED' } } }),
    },
  }
  await assert.rejects(callRemote(gateway, 'settings', []), (error: unknown) => {
    assert.ok(error instanceof RemoteCallError)
    assert.deepEqual(error.details, { code: 'MMA_NOT_INITIALIZED' })
    assert.equal(isNotInitialized(error), true)
    return true
  })
  assert.equal(isNotInitialized(new RemoteCallError('mathmodel/failed', '损坏', { code: 'MMA_INVALID_PROJECT' })), false)
  assert.equal(isNotInitialized(new RemoteCallError('mathmodel/unavailable', '未挂载')), false)
})

test('package.json 声明 dsh.client 与 ./client 导出，files 携带预构建产物', () => {
  const manifest = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'))
  assert.equal(manifest.dsh?.client?.platform, 'web')
  assert.equal(manifest.exports?.['./client'], './lib/client.js')
  assert.ok(manifest.files?.includes('lib/client.js'), 'lib/client.js 必须随包分发（安装期不跑构建）')
  assert.ok(manifest.files?.includes('dist'), 'dist/ 必须随包分发')
  assert.equal(manifest.dsh?.bundle?.patch, './cordis.patch.yml')
  // 右栏 tab 依赖同源客户端包：模块图要保证 out 的 factory 先到。
  assert.ok(manifest.dsh?.client?.inject?.includes('@deepseek-ai/dsh-client-ui-sidebar-right'), '缺 sidebar-right 的客户端模块边')
  const bundle = readFileSync(new URL('../../lib/client.js', import.meta.url), 'utf8')
  // 右栏 tab 契约（两段注册）：类型进 sidebarRightTabs，正文进 keyed 正文槽。
  assert.ok(bundle.includes('sidebarRightTabs'), '缺右侧栏 tab 类型注册（ctx.sidebarRightTabs）')
  assert.ok(bundle.includes(".register({"), '缺 tab 类型注册调用')
  assert.ok(bundleHasSlot('sidebar.right.pane.tab', 'key'), '缺右栏正文槽注册')
  assert.ok(bundle.includes('sidebar.footer.action'), '缺侧栏底部入口')
  // 旧的左侧栏主面板入口必须消失：改成右侧栏后不该再占住主列。
  assert.ok(!bundle.includes("name: 'main'"), '仍在注册 main 面板（应改为右侧栏 tab）')
  assert.ok(!bundle.includes("name: 'sidebar.panellist'"), '仍在注册左侧栏 panellist 入口')
})

/**
 * 「装完即用」的硬约束：安装期不能有任何需要授权的构建脚本，
 * 否则从 GitHub 装的人必须先改 pnpm-workspace.yaml 的 allowBuilds 才装得上。
 */
test('安装期不跑构建脚本，产物已入库', () => {
  const manifest = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'))
  for (const hook of ['prepare', 'preinstall', 'postinstall', 'prepublish']) {
    assert.equal(manifest.scripts?.[hook], undefined, `scripts.${hook} 会让安装需要 allowBuilds 授权`)
  }
  const gitignore = readFileSync(new URL('../../.gitignore', import.meta.url), 'utf8')
  const ignored = gitignore.split('\n').map((line) => line.trim()).filter((line) => line.length > 0 && !line.startsWith('#'))
  assert.ok(!ignored.includes('dist/'), 'dist/ 不能忽略，否则 GitHub 安装必须现构建')
  assert.ok(!ignored.includes('lib/') && !ignored.includes('lib'), 'lib/ 不能整体忽略，面板产物要入库')
  assert.ok(existsSync(new URL('../../dist/index.js', import.meta.url)), 'dist/index.js 缺失')
  assert.ok(existsSync(new URL('../../lib/client.js', import.meta.url)), 'lib/client.js 缺失')
})

/** descriptor 覆盖的端点数量随功能增长；这里锁住下限，防止漏登记客户端一侧。 */
test('client descriptor 覆盖全部面板端点', async () => {
  const { MATHMODEL_REMOTE } = await import('../client/remote.js')
  const methods = MATHMODEL_REMOTE.descriptors.map((descriptor: { method: string }) => descriptor.method)
  for (const required of [
    'init', 'probe', 'settings', 'check', 'record', 'glossary', 'library', 'guide',
    'workflowStart', 'workflowStatus', 'workflowApprove',
    'reviewStatus', 'reviewRecord', 'reviewRun', 'reviewFixTasks',
    'ideaBoard', 'generateIdeas', 'refineIdea', 'removeIdea',
    'searchLiterature', 'registerPapers', 'checkNovelty',
    'experimentBoard', 'planExperiments', 'bindExperiment', 'stepExperiment', 'experimentNotes', 'reopenExperiment',
    'translateWorkspace', 'translateContinue', 'figureReplan',
    'readText', 'writeText', 'createFile', 'deleteFile', 'renameFile',
    'retainPdfLibrary', 'retainPdfFile', 'retainPdfSideBySide',
    'intakeFiles', 'intakeUpload', 'intakeDelete', 'intakeProbe',
    'translationLibrary', 'translationLibraryAdd', 'translationLibraryRemove',
  ]) {
    assert.ok(methods.includes(required), `descriptor 缺端点 ${required}`)
  }
  assert.equal(new Set(methods).size, methods.length, 'descriptor 有重复端点')
})

function bundleHasSlot(name: string, idField: 'key' | 'id'): boolean {
  const bundle = readFileSync(new URL('../../lib/client.js', import.meta.url), 'utf8')
  // 文档注释里也写了槽名，所以逐个命中看上下文：注册对象可能跨行，
  // 在命中点之后 400 字符内找绑到 TAB_ID 的 key/id。
  const needle = `name: '${name}'`
  for (let at = bundle.indexOf(needle); at !== -1; at = bundle.indexOf(needle, at + 1)) {
    if (bundle.slice(at, at + 400).includes(`${idField}: TAB_ID`)) return true
  }
  return false
}

/**
 * 行为级验收：用桩 ctx 物化 bundle 并跑 apply，核对右栏两段注册与侧栏入口。
 * 只读产物、不起浏览器，用来挡住「注册写错但静态检查看不出来」的回退。
 */
test('客户端半侧按右栏契约注册：tab 类型、正文、侧栏入口（桩 ctx 物化 bundle）', async () => {
  const bundle = readFileSync(new URL('../../lib/client.js', import.meta.url), 'utf8')
  type Module = { apply: (ctx: unknown) => Promise<() => Promise<void>>; inject: string[] }
  let factory: ((request: (id: string) => unknown) => Module) | undefined
  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    window: {
      dispatchEvent: () => true,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      __ModuleLoader__: { load: (row: { factory: never }) => { factory = row.factory } },
    },
  }
  new Script(bundle).runInNewContext(sandbox)
  assert.ok(factory !== undefined, 'bundle 没有登记 factory')

  const element = (type: unknown, props: Record<string, unknown> | null, ...children: unknown[]) => ({ type, props: props ?? {}, children })
  const react = {
    createElement: element,
    Fragment: 'fragment',
    useState: () => [undefined, () => undefined],
    useEffect: () => undefined,
    useMemo: (build: () => unknown) => build(),
    useCallback: (fn: unknown) => fn,
    useRef: () => ({ current: null }),
  }
  // zod 只用来拼 descriptor，桩成永远可链式调用的函数即可。
  const zodStub: unknown = new Proxy(function () {}, { get: () => zodStub, apply: () => zodStub })
  const module = factory((id: string) => {
    if (id === 'react') return react
    if (id === 'zod') return zodStub
    throw new Error(`意外的 require：${id}`)
  })

  const registered: Array<{ name: string; options: Record<string, unknown>; component: unknown }> = []
  const injected: Array<{ name: string; callback: () => unknown }> = []
  const opened: string[] = []
  let typeDefinition: Record<string, unknown> | undefined
  const mathmodel = {
    settings: async () => ({ ok: true, value: { options: {} } }),
  }
  // ctx.effect：注册随插件 fiber 回收。桩记录每条 effect，dispose 时倒序执行，
  // 与 Cordis 的行为一致（注册失败会把整组回滚，测试里也要能验证这一点）。
  const effects: Array<{ label: string | undefined; dispose: () => unknown }> = []
  const ctx = {
    get: (name: string) => {
      if (name === 'remote.mathmodel') return mathmodel
      if (name === 'remote.workspaceFiles') return undefined
      // 可选的 Remote 命名空间：宿主没装对应实现时不存在，插件必须能降级。
      // 不把它们列在这里，就等于假设「部署一定带这些能力」——正是要防的那类回归。
      if (name === 'remote.directoryPicker') return undefined
      throw new Error(`unexpected service lookup: ${name}`)
    },
    effect: (callback: () => unknown, label?: string) => {
      const dispose = callback()
      effects.push({ label, dispose: typeof dispose === 'function' ? (dispose as () => unknown) : () => undefined })
      return () => undefined
    },
    slots: {
      inject: (name: string, callback: () => unknown) => { injected.push({ name, callback }); return () => undefined },
      register: (options: Record<string, unknown>, component: unknown) => {
        registered.push({ name: String(options.name), options, component })
        return () => undefined
      },
    },
    sessions: { list: { getSnapshot: () => ({ byId: {} }) } },
    workspaces: { list: { getSnapshot: () => ({ items: [] }) } },
    uiWorkspace: { startSession: () => undefined },
    remote: {
      $mount: async () => async () => undefined,
      get mathmodel(): never {
        throw new Error('remote.mathmodel must be read through ctx.get during apply')
      },
      get workspaceFiles(): never {
        throw new Error('remote.workspaceFiles must be read through ctx.get during apply')
      },
    },
    sidebarRightTabs: {
      register: (definition: Record<string, unknown>) => { typeDefinition = definition; return () => undefined },
    },
    sidebarRight: { openTab: (kind: string) => { opened.push(kind) } },
  }

  // 宿主 Cordis ctx/remote 带上下文追踪：apply 期可读，slot inject 的渲染期不可读。
  // 这条回归测试确保面板把渲染期要用的服务提前捕获成普通快照，而不是延后读取/展开 ctx。
  let inApply = true
  const tracedCtx = new Proxy(ctx, {
    get(target, property, receiver) {
      if (!inApply) throw new Error(`traced context read after apply: ${String(property)}`)
      return Reflect.get(target, property, receiver)
    },
  })

  const dispose = await module.apply(tracedCtx)
  inApply = false
  assert.ok(module.inject.includes('sidebarRightTabs'), 'inject 未声明 sidebarRightTabs')
  assert.ok(module.inject.includes('sidebarRight'), 'inject 未声明 sidebarRight')

  // 1. tab 类型：id = kind = mathmodel，带引导页胶囊，并声明 keepMounted。
  assert.ok(typeDefinition !== undefined, '没有注册右侧栏 tab 类型')
  assert.equal(typeDefinition?.id, 'mathmodel')
  assert.equal(typeDefinition?.kind, 'mathmodel')
  // 切 tab / 换会话 / 收起右栏都保留正文：不声明的话文件树展开状态、搜索词、
  // 已打开的多标签每次切回来都会被清空。
  assert.equal(typeDefinition?.keepMounted, true, '缺 keepMounted：切走再切回来会丢面板状态')
  assert.equal(typeof typeDefinition?.title, 'function')
  const guide = typeDefinition?.guide as Array<Record<string, unknown>>
  assert.equal(guide.length, 1)
  assert.equal(typeof guide[0]?.order, 'number')
  assert.equal((guide[0]?.title as () => string)(), '数模论文')

  // 2. 正文：keyed 槽按 tab id 派发，inject 收到宿主给的 sessionId。
  assert.deepEqual(injected.map((item) => item.name), ['sidebar.right.pane.tab', 'sidebar.footer.action'])
  for (const item of injected) item.callback()
  const pane = registered.find((item) => item.name === 'sidebar.right.pane.tab')
  assert.ok(pane !== undefined, '没有注册右栏正文槽')
  assert.equal(pane?.options.key, 'mathmodel')
  const injectFace = pane?.options.inject as (sessionId?: string) => {
    api: Record<string, unknown>
    hooks: Record<string, unknown>
    dismissNotice: () => void
    clearCheck: () => void
  }
  const sessionApi = injectFace('session-a').api
  assert.equal(typeof sessionApi.overview, 'function')
  // 会话绑定：explorer.session() 返回宿主派发的会话，而不是去猜主列。
  const explorer = sessionApi.explorer as { session: () => string | null }
  assert.equal(explorer.session(), 'session-a')

  // 3. 侧栏底部入口：点了就 openTab('mathmodel')。
  const footer = registered.find((item) => item.name === 'sidebar.footer.action')
  assert.ok(footer !== undefined, '没有注册侧栏底部入口')
  assert.equal(footer?.options.id, 'mathmodel')
  const rendered = (footer?.component as (props: Record<string, unknown>) => { props: { onClick: () => void } })({ wide: true })
  rendered.props.onClick()
  assert.deepEqual(opened, ['mathmodel'])

  // 4. 实例状态：inject face 交出的是 store，不是全局事件总线。
  //    两个会话各拿一份互不相干的 state——同一会话开两个分栏也不会串提示/弹窗。
  const faceA = injectFace('session-a')
  const faceB = injectFace('session-b')
  assert.deepEqual(Object.keys(faceA.hooks).sort(), ['check', 'form', 'notice', 'revision'])
  assert.notEqual(faceA.hooks.notice, faceB.hooks.notice, '两个会话必须各有自己的 store')
  type TestState = { notice: unknown; form: unknown; revision: number; check: unknown }
  type TestStore = {
    getSnapshot: () => TestState
    subscribe: (listener: () => void) => () => void
    update: (recipe: (draft: TestState) => void) => void
  }
  const storeA = faceA.hooks.notice as TestStore
  const storeB = faceB.hooks.notice as TestStore
  // bundle 在 vm 沙箱里执行，它产出的对象原型与本测试环境不同，deepEqual 会因原型
  // 不同而失败；比较 JSON 形状即可。
  assert.equal(JSON.stringify(storeA.getSnapshot()), JSON.stringify({ notice: null, form: null, revision: 0, check: null }))

  // 同一个会话重复取 face 必须拿到同一份 api 与 store，否则 React 里所有 state 都会被重建。
  // （外层包装对象每次新建没关系，slot 会按 entry × session 缓存 inject 结果。）
  const faceAgain = injectFace('session-a')
  assert.equal(faceAgain.api, faceA.api, '同一会话的 api 应当稳定')
  assert.equal(faceAgain.hooks.notice, faceA.hooks.notice, '同一会话的 store 应当稳定')
  assert.deepEqual(
    faceA.api.explorer && typeof (faceA.api.explorer as { session: () => string }).session === 'function'
      ? (faceA.api.explorer as { session: () => string }).session()
      : null,
    'session-a',
  )

  // 5. 写操作推版本号：订阅者收到通知，且只影响自己这份 store。
  let notified = 0
  const unsubscribe = storeA.subscribe(() => { notified += 1 })
  storeA.update((draft) => { draft.revision += 1 })
  assert.equal(notified, 1)
  assert.equal(storeA.getSnapshot().revision, 1)
  assert.equal(storeB.getSnapshot().revision, 0, '另一个会话不该被带动')
  unsubscribe()
  storeA.update((draft) => { draft.revision += 1 })
  assert.equal(notified, 1, '退订后不该再收到通知')

  // 6. 提示可关：dismissNotice 清掉当前提示。
  faceA.dismissNotice()
  assert.equal(storeA.getSnapshot().notice, null)

  // 7. 注册挂在 ctx.effect 上：一个 tab 类型 + 一个正文槽 + 一个侧栏按钮，共三条，
  //    dispose 时倒序跑完（否则插件卸载后残留注册）。
  assert.equal(effects.length, 3, `effect 数量不符：${effects.map(item => item.label ?? '?').join(',')}`)
  assert.deepEqual(
    effects.map(item => item.label).sort(),
    ['mathmodel:footer-action', 'mathmodel:tab-body', 'mathmodel:tab-type'],
  )
  const disposed: string[] = []
  for (const item of [...effects].reverse()) {
    const original = item.dispose
    item.dispose = () => { disposed.push(item.label ?? '?'); return original() }
  }
  for (const item of [...effects].reverse()) await item.dispose()
  assert.deepEqual(disposed, ['mathmodel:footer-action', 'mathmodel:tab-body', 'mathmodel:tab-type'])

  await dispose()
})

/**
 * 赛道切分：竞赛与科研是两条不同的产物链，面板必须给出不同的视图集合。
 * 这几条断言防的是「又退化成两边一样」——那样加切换器等于白加。
 */
test('赛道决定视图集合：竞赛七页、科研九页，交集顺序稳定', async () => {
  const { VIEWS_BY_TRACK, trackOfKind, kindOfTrack, viewsForTrack } = await import('../client/panel.js')
  const contest = viewsForTrack('contest')
  const research = viewsForTrack('research')
  assert.deepEqual(contest, ['files', 'pipeline', 'figures', 'flow', 'retain', 'paper', 'overview'])
  assert.deepEqual(research, ['files', 'pipeline', 'research', 'lab', 'figures', 'flow', 'retain', 'paper', 'overview'])
  // 译文页两个赛道都有：竞赛读英文赛题、科研读英文文献，是同一件事。
  assert.ok(contest.includes('retain') && research.includes('retain'), '译文页应当两个赛道都有')
  // 「文章」页也是两个赛道都有：一个是读别人翻好的，一个是自己选文件夹自己翻。
  assert.ok(contest.includes('paper') && research.includes('paper'), '文章页应当两个赛道都有')
  // 两页必须并存：0.15.0 加「文章」时明确要求不改变原有译文查看路径。
  assert.ok(contest.indexOf('retain') < contest.indexOf('paper'), '「译文」排在「文章」前面，原有入口不变')
  // 竞赛侧不该出现只有科研工具链支撑的两页。
  assert.ok(!contest.includes('research'), '竞赛视图不该含「研究」页')
  assert.ok(!contest.includes('lab'), '竞赛视图不该含「实验」页')
  // 两边的公共页顺序一致，切赛道时页签不会跳位。
  const shared = (list: string[]) => list.filter((name) => name === 'files' || name === 'pipeline' || name === 'figures' || name === 'flow' || name === 'retain' || name === 'paper' || name === 'overview')
  assert.deepEqual(shared(contest), shared(research))
  // 常量表与函数视图同源，防止两处各写一份慢慢跑偏。
  assert.deepEqual(VIEWS_BY_TRACK.contest, contest)
  assert.deepEqual(VIEWS_BY_TRACK.research, research)

  // kind → 赛道：只有 contest 是竞赛，其余（含缺省、未知值）都是科研，与宿主同口径。
  assert.equal(trackOfKind('contest'), 'contest')
  assert.equal(trackOfKind('paper'), 'research')
  assert.equal(trackOfKind(undefined), 'research')
  assert.equal(trackOfKind('whatever'), 'research')
  // 反向映射用的是项目 kind 的字面量 paper，不是赛道名 research。
  assert.equal(kindOfTrack('contest'), 'contest')
  assert.equal(kindOfTrack('research'), 'paper')
})

/**
 * 阅读器必须自绘而不是嵌 <embed>：右栏里嵌 PDF 时 Chromium 会套一圈自己的查看器外壳
 * （深色边框 + 页码 + 缩放 + 打印），那层不是我们的 DOM、CSS 改不到。这条测试钉住
 * 「不要再退回 <embed>」，否则黑框会悄悄回来。
 */
test('译文阅读器自绘页面（pdf.js），不嵌 <embed>', () => {
  const bundle = readFileSync(new URL('../../lib/client.js', import.meta.url), 'utf8')
  // 只看「代码里真的创建了 embed 元素」，不能匹配注释——本包有多处注释在解释为什么不这么做。
  assert.ok(
    !/createElement\(\s*["']embed["']/i.test(bundle),
    'bundle 里还在创建 <embed>，会重新出现 Chromium 的 PDF 外壳',
  )
  // pdf.js 资源必须在包内：worker 走 gzip+base64，运行时解压
  assert.ok(bundle.includes('PDFJS_WORKER_GZIP_BASE64'), '缺内嵌的 pdf.js worker')
  assert.ok(bundle.includes('DecompressionStream'), 'worker 解压路径缺失')
  assert.ok(bundle.includes('PDFJS_LIB'), '缺内嵌的 pdf.js 核心')
  // 关键：worker 必须跟文档同生命周期。共用单例时 destroy() 会把它杀掉，
  // 切一次视图就报「PDFWorker.fromPort - the worker is being destroyed」。
  assert.ok(bundle.includes('createWorker'), '缺按文档创建 worker 的逻辑')
  assert.ok(bundle.includes('worker?.terminate()'), '销毁文档时必须回收 worker')
})

test('pdf.js 资源模块由脚本生成，版本与 devDependency 对齐', async () => {
  const asset = await import('../client/pdfjs-asset.js')
  // 测试跑在 .test-build/test/ 里，仓库根要退两级（上一处 bundle 路径用的是同一惯例）。
  const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
    devDependencies?: Record<string, string>
  }
  const pinned = pkg.devDependencies?.['pdfjs-dist']
  assert.ok(pinned !== undefined, 'pdfjs-dist 应当在 devDependencies 里固定版本')
  assert.equal(asset.PDFJS_VERSION, pinned.replace(/^[^0-9]*/, ''), '生成的资源与 package.json 版本不一致，重跑 build-pdfjs')
  const lib = asset.PDFJS_LIB as { getDocument?: unknown }
  assert.ok(typeof lib.getDocument === 'function', 'PDFJS_LIB 不是 pdf.js 的导出对象')
  assert.ok(asset.PDFJS_WORKER_GZIP_BASE64.length > 1000, 'worker 资源为空')
})

/**
 * 译文库不再只认 RetainPDF：三类来源（RetainPDF / 本机翻译 / 文件夹）合并在列表层，
 * 数据层各走各的。这条钉住「三路都在、且不是把 PDF 硬塞进块级模型」。
 */
test('译文库合并三类来源：RetainPDF、本机翻译、任意文件夹', () => {
  const bundle = readFileSync(new URL('../../lib/client.js', import.meta.url), 'utf8')
  assert.ok(bundle.includes('译文库'), 'bundle 缺译文库标题')
  assert.ok(bundle.includes('本机翻译'), 'bundle 缺「本机翻译」来源')
  assert.ok(bundle.includes("'translationLibrary'"), 'bundle 缺文件夹来源的端点调用')
  assert.ok(bundle.includes('addFolder') || bundle.includes('＋ 添加目录'), 'bundle 缺添加目录入口')
  // 三类来源的渲染器必须都在：块级结果、RetainPDF 三栏、自绘 PDF。
  assert.ok(bundle.includes('readResult'), '缺本机翻译结果的读取（块级阅读器）')
  assert.ok(bundle.includes('readSideBySide'), '缺 RetainPDF 的左右对照')
  // 译文库的阅读器仍然不许用 <embed>（Chromium 会给它套一圈自己的外壳）。
  assert.ok(!bundle.includes("createElement('embed')"), '译文库不许回退到 <embed>')
})

/**
 * 「选择文件夹」必须走 DSH 的 remote.directoryPicker 命名空间。
 *
 * 曾经写成 callRemote(ctx.remote, 'directoryPicker.pick')，而 callRemote 是从
 * gateway.mathmodel[method] 取方法的——那个键永远不存在，于是抛错被吞掉、返回 null，
 * 表现就是「点了没反应」。这条测试钉住：不许再去 mathmodel 命名空间里找一个带点的名字。
 */
test('选择文件夹走 remote.directoryPicker 命名空间，不在 mathmodel 里找带点的方法', () => {
  const bundle = readFileSync(new URL('../../lib/client.js', import.meta.url), 'utf8')
  assert.ok(bundle.includes('directoryPicker'), 'bundle 里应当出现 directoryPicker')
  assert.ok(
    !/callRemote\([^)]*['"]directoryPicker\.pick['"]/.test(bundle),
    "'directoryPicker.pick' 不能当成 callRemote 的方法名：它不在 mathmodel 命名空间里，永远解析不到",
  )
  // 必须真的去 ctx 上取那个命名空间
  assert.ok(/remote\.directoryPicker/.test(bundle), '缺 ctx.get("remote.directoryPicker") 这条绑定')
})

/**
 * 翻译必须在后台跑、立刻返回：否则一篇论文翻几分钟，Remote 调用期间面板既没有进度
 * 也不返回，用户只能干等。钉住「发起翻译后立刻能拿到任务记录、进度靠轮询」。
 */
test('发起翻译不阻塞：宿主立刻返回任务记录，翻译在后台跑', () => {
  // 宿主侧在 dist 里，客户端侧在 bundle 里——两侧各自断言，别混在一个文件上找。
  const host = readFileSync(new URL('../../dist/remote/index.js', import.meta.url), 'utf8')
  assert.ok(host.includes('runningPapers'), '缺同一文件的并发保护，连点两下会把同一篇翻两遍')
  const bundle = readFileSync(new URL('../../lib/client.js', import.meta.url), 'utf8')
  assert.ok(bundle.includes('pendingId'), '缺「后台任务跑完自动打开译文」的接线')
})

/**
 * 「文件」页顶部的开赛材料收件箱：上传必须过宿主 Remote。
 * 浏览器不能自己写盘（右栏页面没有权限、也没有工作区作用域），客户端也不许 require node:fs。
 */
test('收件箱走 Remote 端点，客户端不直接摸文件系统', () => {
  const host = readFileSync(new URL('../../dist/remote/index.js', import.meta.url), 'utf8')
  assert.ok(host.includes('intakeUpload'), '宿主缺 intakeUpload 端点')
  assert.ok(host.includes('problems'), '收件箱目录名没进宿主代码')
  assert.ok(host.includes('INTAKE_'), '收件箱的拒绝原因没带 code 出去，面板没法区分是格式还是太大')

  const bundle = readFileSync(new URL('../../lib/client.js', import.meta.url), 'utf8')
  assert.ok(bundle.includes("'intakeUpload'"), 'bundle 缺上传端点调用')
  assert.ok(bundle.includes('开赛材料'), 'bundle 缺收件箱 UI')
  assert.ok(bundle.includes('本机环境'), 'bundle 缺环境自检区块')
  assert.ok(!/require\(\s*['"]node:fs/.test(bundle), '客户端不能直接 require node:fs')
})

test('stepZoom：档外连续值也要落到紧邻的下一/上一档，到端点停住', async () => {
  const { stepZoom } = await import('../client/pdf-reader.js')
  // 档位上的值：+ 一步 / − 一步
  assert.equal(stepZoom(1, 1), 1.15)
  assert.equal(stepZoom(1, -1), 0.8)
  // 适应宽度给的连续值（如 107%）：放大去 115%，缩小回 100%
  assert.equal(stepZoom(1.07, 1), 1.15)
  assert.equal(stepZoom(1.07, -1), 1)
  // 端点：最小档再缩小、最大档再放大都停在原值
  assert.equal(stepZoom(0.5, -1), 0.5)
  assert.equal(stepZoom(2.5, 1), 2.5)
  assert.equal(stepZoom(2.5, -1), 2)
})
