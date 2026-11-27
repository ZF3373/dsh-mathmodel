// 由 scripts/build-client.mjs 生成，勿手改；源码在 client/panel.tsx 与 client/remote.ts。
// dsh 客户端模块系统 lazy-CJS factory：运行时只登记 factory，物化时才执行模块体。
window.__ModuleLoader__.load({id:`dsh-mathmodel`,factory:require=>{
const __remote=(()=>{var module={exports:{}};var exports=module.exports;Object.defineProperty(exports,Symbol.toStringTag,{value:`Module`});"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.RemoteCallError = exports.MATHMODEL_REMOTE = void 0;
exports.callRemote = callRemote;
const zod_1 = require("zod");
const PACKAGE = 'dsh-mathmodel';
const NAMESPACE = 'mathmodel';
function codec(typeSymbol, schema, jsonSchema = {}) {
    return { mode: 'strict', typeSymbol, create: () => schema, jsonSchema };
}
function parameter(name, schema, jsonSchema = {}) {
    const value = codec(`${PACKAGE}#${name}`, schema, jsonSchema);
    return { name, wire: name, source: 'json', codec: value };
}
function endpoint(method, parameters) {
    return {
        id: `${PACKAGE}#${NAMESPACE}/${method}`,
        service: NAMESPACE,
        namespace: NAMESPACE,
        method,
        invocation: { kind: 'direct' },
        parameters,
        cancellation: { parameter: 'signal' },
        result: codec(`${PACKAGE}#${method}:result`, zod_1.z.unknown()),
    };
}
const projectDir = () => parameter('projectDir', zod_1.z.string(), { type: 'string' });
const input = () => parameter('input', zod_1.z.record(zod_1.z.string(), zod_1.z.unknown()), { type: 'object' });
const entries = () => parameter('entries', zod_1.z.array(zod_1.z.unknown()), { type: 'array', items: {} });
const papers = () => parameter('papers', zod_1.z.array(zod_1.z.unknown()), { type: 'array', items: {} });
const text = (name) => parameter(name, zod_1.z.string(), { type: 'string' });
const integer = (name) => parameter(name, zod_1.z.number().int(), { type: 'integer' });
exports.MATHMODEL_REMOTE = {
    package: PACKAGE,
    descriptors: [
        endpoint('init', [projectDir(), input()]),
        endpoint('guide', [text('topic')]),
        endpoint('record', [projectDir(), entries()]),
        endpoint('check', [projectDir(), text('scope')]),
        endpoint('translateWorkspace', [projectDir(), input()]),
        endpoint('glossary', [projectDir(), entries()]),
        endpoint('library', [projectDir(), entries()]),
        endpoint('workflowStart', [projectDir(), text('template')]),
        endpoint('workflowStatus', [projectDir()]),
        endpoint('workflowApprove', [projectDir(), text('step'), text('decision'), text('comment')]),
        endpoint('reviewStatus', [projectDir()]),
        endpoint('reviewRecord', [projectDir(), input()]),
        endpoint('translateContinue', [projectDir()]),
        endpoint('reviewRun', [projectDir(), integer('round'), text('executor'), integer('ensemble')]),
        endpoint('figureReplan', [projectDir(), text('path'), text('instruction')]),
        endpoint('readText', [projectDir(), text('path')]),
        endpoint('writeText', [projectDir(), text('path'), text('content')]),
        endpoint('createFile', [projectDir(), text('path'), text('content')]),
        endpoint('deleteFile', [projectDir(), text('path')]),
        endpoint('renameFile', [projectDir(), text('from'), text('to')]),
        // 0.7.0：初始化前探测、生效配置回读
        endpoint('probe', [projectDir()]),
        endpoint('settings', []),
        // 0.7.0：想法生成与精炼
        endpoint('ideaBoard', [projectDir()]),
        endpoint('generateIdeas', [projectDir(), input()]),
        endpoint('refineIdea', [projectDir(), input()]),
        endpoint('removeIdea', [projectDir(), text('name')]),
        // 0.7.0：文献检索与新颖性判定
        endpoint('searchLiterature', [projectDir(), input()]),
        endpoint('registerPapers', [projectDir(), papers()]),
        endpoint('checkNovelty', [projectDir(), input()]),
        // 0.7.0：实验闭环
        endpoint('experimentBoard', [projectDir()]),
        endpoint('planExperiments', [projectDir(), input()]),
        endpoint('bindExperiment', [projectDir(), input()]),
        endpoint('stepExperiment', [projectDir(), input()]),
        endpoint('experimentNotes', [projectDir()]),
        endpoint('reopenExperiment', [projectDir()]),
        // 0.7.0：审稿意见转修改清单
        endpoint('reviewFixTasks', [projectDir(), input()]),
        // 0.11.0：RetainPDF 译文直读（不依赖它的后端进程）
        endpoint('retainPdfLibrary', [input()]),
        endpoint('retainPdfFile', [input()]),
        endpoint('retainPdfParagraphs', [input()]),
    ],
};
class RemoteCallError extends Error {
    constructor(code, message, details) {
        super(message);
        this.code = code;
        this.details = details;
        this.name = 'RemoteCallError';
    }
}
exports.RemoteCallError = RemoteCallError;
async function callRemote(gateway, method, args, signal) {
    const call = gateway.mathmodel?.[method];
    if (call === undefined)
        throw new RemoteCallError('mathmodel/unavailable', '面板直连不可用：请重启 dsh 后重试');
    const result = await call(...args, signal ?? new AbortController().signal);
    if (!result.ok)
        throw new RemoteCallError(result.error.code, result.error.message, result.error.details);
    return result.value;
}
return module.exports})()
const __localRequire=(id)=>id==='./remote.js'?__remote:require(id)
const __panel=(()=>{var module={exports:{}};var exports=module.exports;Object.defineProperty(exports,Symbol.toStringTag,{value:`Module`});const require=__localRequire;"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.inject = exports.RETAIN_FONT_FACTOR = exports.RETAIN_TWO_COLUMN_MIN = exports.RETAIN_MODE_LABEL = exports.VIEWS_BY_TRACK = exports.TRACK_LABEL = void 0;
exports.createRuntime = createRuntime;
exports.isNotInitialized = isNotInitialized;
exports.readWhole = readWhole;
exports.listGroups = listGroups;
exports.trackOfKind = trackOfKind;
exports.kindOfTrack = kindOfTrack;
exports.viewsForTrack = viewsForTrack;
exports.retainTwoColumn = retainTwoColumn;
exports.retainBlockStyle = retainBlockStyle;
exports.RetainBlockView = RetainBlockView;
exports.RetainPanel = RetainPanel;
exports.apply = apply;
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
const React = require("react");
const remote_js_1 = __remote;
/** tab 类型 id 与 kind：同一个值，也是 sidebar.right.pane.tab 的派发 key。 */
const TAB_ID = 'mathmodel';
/** 引导页胶囊的排序：排在官方 Files（10）、会话导入（20）之后，与终端同一档。 */
const GUIDE_ORDER = 30;
/** 侧栏底部按钮的排序（侧栏自身用 20–39 档给会话/数据类插件）。 */
const FOOTER_ORDER = 30;
const STAGE_ORDER = ['modeling', 'coding', 'writing', 'verify'];
const STAGE_LABEL = {
    modeling: '建模',
    coding: '编码',
    writing: '写作',
    verify: '校验',
};
/** 当前主列承载的会话；找不到时回退到任一未归档会话，保证面板有数据源。 */
function sessionIdOf(ctx) {
    return ctx.sessionId ?? currentSessionId(ctx.sessions);
}
function currentSessionId(sessions) {
    const snapshot = sessions.list.getSnapshot();
    const byId = snapshot?.byId ?? {};
    const entries = Object.values(byId).filter((session) => typeof session?.id === 'string');
    const main = entries.find((session) => (session.retainedBy?.mainView ?? 0) > 0);
    if (main)
        return main.id;
    const fallback = entries.find((session) => session.archived !== true);
    return fallback?.id ?? null;
}
function workspaceLabelOf(workspaces, sessionId, sessions) {
    const byId = sessions.list.getSnapshot()?.byId ?? {};
    const workspaceId = byId[sessionId]?.workspaceId;
    if (typeof workspaceId !== 'string')
        return null;
    const items = workspaces.list.getSnapshot()?.items ?? [];
    const workspace = items.find((item) => item?.workspaceId === workspaceId);
    const location = workspace?.cwd ?? workspace?.path ?? workspace?.directory;
    if (typeof location === 'string' && location.length > 0)
        return location;
    if (typeof workspace?.name === 'string' && workspace.name.length > 0)
        return workspace.name;
    return workspaceId;
}
function projectDirOf(ctx) {
    const sessionId = sessionIdOf(ctx);
    return sessionId === null ? null : workspaceLabelOf(ctx.workspaces, sessionId, ctx.sessions);
}
function requireProjectDir(ctx) {
    const projectDir = projectDirOf(ctx);
    if (projectDir === null)
        throw new Error('没有绑定工作区：请先把项目目录设为会话工作区');
    return projectDir;
}
/**
 * 极小的快照 store：update 拿到一份 draft 就地改，改完替换成新引用并通知订阅者。
 * 与 useSyncExternalStore 兼容（getSnapshot 在两次写之间返回同一个引用）。
 */
function createSnapshotStore(initial) {
    let snapshot = initial;
    const listeners = new Set();
    const publish = () => {
        for (const listener of [...listeners])
            listener();
    };
    return {
        getSnapshot: () => snapshot,
        subscribe: (listener) => {
            listeners.add(listener);
            return () => {
                listeners.delete(listener);
            };
        },
        update: (recipe) => {
            const draft = { ...snapshot };
            recipe(draft);
            snapshot = draft;
            publish();
        },
        set: (next) => {
            snapshot = next;
            publish();
        },
    };
}
let noticeSequence = 0;
let formSequence = 0;
function createRuntime() {
    const store = createSnapshotStore({ notice: null, form: null, revision: 0, check: null });
    const runtime = {
        store,
        notify: (text) => {
            noticeSequence += 1;
            store.update((state) => {
                state.notice = { id: noticeSequence, text, tone: 'ok' };
            });
        },
        notifyError: (error) => {
            noticeSequence += 1;
            const message = error instanceof Error ? error.message : String(error);
            store.update((state) => {
                state.notice = { id: noticeSequence, text: message, tone: 'error' };
            });
        },
        notifyBusy: (text) => runtime.notify(text),
        dismiss: () => {
            store.update((state) => {
                state.notice = null;
            });
        },
        bump: () => {
            store.update((state) => {
                state.revision += 1;
            });
        },
        check: (result) => {
            store.update((state) => {
                state.check = result;
            });
        },
        clearCheck: () => {
            store.update((state) => {
                state.check = null;
            });
        },
        ask: (title, fields, submitLabel = '确定') => new Promise((resolve) => {
            formSequence += 1;
            const id = formSequence;
            // 顶掉上一个未结算的表单：让它按「取消」收场，否则上一个 await 会永远悬着。
            const previous = store.getSnapshot().form;
            previous?.settle(null);
            store.update((state) => {
                state.form = {
                    id,
                    title,
                    fields,
                    submitLabel,
                    settle: (values) => {
                        // 只结算一次，并且只在仍是自己那份表单时清空（被顶掉时别清掉新的）。
                        store.update((state) => {
                            if (state.form?.id === id)
                                state.form = null;
                        });
                        resolve(values);
                    },
                };
            });
        }),
        run: (task) => {
            void task
                .then(() => runtime.bump())
                .catch((error) => runtime.notifyError(error));
        },
    };
    return runtime;
}
function fieldText(values, name) {
    return (values[name] ?? '').trim();
}
/** 只带上非空的可选字段，避免把空串发给宿主的参数校验。 */
function pickField(values, name) {
    const value = fieldText(values, name);
    return value.length === 0 ? {} : { [name]: value };
}
/** Remote 把 MathModelError 统一转成 mathmodel/failed + code，未初始化要变成面板的引导态而不是报错。 */
function isNotInitialized(error) {
    const failure = error;
    return failure?.code === 'mathmodel/failed' && failure.details?.code === 'MMA_NOT_INITIALIZED';
}
/** 标题 + 年份 + 首个实词，和服务端 literature/search.ts 同口径，保证重复入库能覆盖同一 key。 */
function autoKey(title, rawYear) {
    const words = title.toLowerCase().split(/[^a-z0-9\u4e00-\u9fff]+/).filter(Boolean);
    const year = (rawYear || String(new Date().getFullYear())).replace(/\D/g, '');
    const head = words.find((word) => word.length > 2 && !['the', 'and', 'for', 'with', 'from', 'using'].includes(word)) ?? words[0] ?? 'paper';
    return `ref${year}${head.replace(/[^a-z0-9]/g, '').slice(0, 14)}`.slice(0, 64);
}
function FormDialog({ request }) {
    const initial = React.useMemo(() => {
        const state = {};
        for (const field of request.fields)
            state[field.name] = field.initial ?? '';
        return state;
    }, [request]);
    const [values, setValues] = React.useState(initial);
    const [error, setError] = React.useState(null);
    // settle 自己会把表单从 store 里摘下，所以这里不再单独通知关闭：
    // 两个入口（提交 / 取消）都只是把结果交回去，界面由 store 驱动。
    const submit = () => {
        for (const field of request.fields) {
            if (field.required === true && (values[field.name] ?? '').trim().length === 0) {
                setError(`「${field.label}」不能为空`);
                return;
            }
            if (field.kind === 'number' && (values[field.name] ?? '').trim().length > 0 && !Number.isFinite(Number(values[field.name]))) {
                setError(`「${field.label}」必须是数字`);
                return;
            }
        }
        request.settle(values);
    };
    const inputStyle = {
        width: '100%',
        boxSizing: 'border-box',
        border: '1px solid var(--dsh-border, rgba(127,127,127,0.45))',
        borderRadius: 6,
        padding: '5px 8px',
        fontSize: 12,
        background: 'transparent',
        color: 'inherit',
        fontFamily: 'inherit',
    };
    return (React.createElement("div", { onClick: () => request.settle(null), style: { position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.35)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', paddingTop: '8vh', overflowY: 'auto', zIndex: 2147483000 } },
        React.createElement("div", { onClick: (event) => event.stopPropagation(), style: {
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
            } },
            React.createElement("h3", { style: { margin: '0 0 12px', fontSize: 14 } }, request.title),
            request.fields.map((field) => (React.createElement("label", { key: field.name, style: { display: 'block', marginBottom: 10 } },
                React.createElement("span", { style: { display: 'block', fontSize: 12, opacity: 0.75, marginBottom: 3 } },
                    field.label,
                    field.required === true && React.createElement("span", { style: { color: '#c0392b', marginLeft: 3 } }, "*")),
                field.kind === 'select' ? (React.createElement("select", { value: values[field.name] ?? '', onChange: (event) => setValues({ ...values, [field.name]: event.target.value }), style: inputStyle }, (field.options ?? []).map((option) => (React.createElement("option", { key: option.value, value: option.value }, option.label))))) : field.kind === 'area' ? (React.createElement("textarea", { rows: 4, value: values[field.name] ?? '', placeholder: field.placeholder, onChange: (event) => setValues({ ...values, [field.name]: event.target.value }), style: { ...inputStyle, resize: 'vertical', lineHeight: 1.5 } })) : (React.createElement("input", { type: field.kind === 'number' ? 'number' : 'text', value: values[field.name] ?? '', placeholder: field.placeholder, onChange: (event) => setValues({ ...values, [field.name]: event.target.value }), onKeyDown: (event) => {
                        if (event.key === 'Enter' && field.kind !== 'area')
                            submit();
                        if (event.key === 'Escape')
                            request.settle(null);
                    }, autoFocus: field === request.fields[0], style: inputStyle })),
                field.hint !== undefined && React.createElement("span", { style: { display: 'block', fontSize: 11, opacity: 0.55, marginTop: 2 } }, field.hint)))),
            error !== null && React.createElement("p", { style: { color: '#c0392b', fontSize: 12, margin: '4px 0 8px' } }, error),
            React.createElement("div", { style: { display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 6 } },
                React.createElement(ActionButton, { label: "\u53D6\u6D88", onClick: () => request.settle(null) }),
                React.createElement(ActionButton, { label: request.submitLabel, primary: true, onClick: submit })))));
}
/** gateway 错误一律降级为 null：面板是只读视图，缺什么显示什么。 */
async function settle(call) {
    try {
        return await call();
    }
    catch {
        return null;
    }
}
/** 分页读完一个文本文件；上限防御性设定，超过即截断。 */
async function readWhole(gateway, sessionId, path, signal) {
    let text = '';
    let offset = 1;
    for (let page = 0; page < 30; page += 1) {
        const result = await settle(() => gateway.read(sessionId, path, { offset }, signal));
        if (result === null)
            return text.length > 0 ? { text, truncated: true } : null;
        const page = result.text ?? '';
        text += (text.length > 0 ? '\n' : '') + page;
        if (result.eof)
            return { text, truncated: false };
        const lines = page.split('\n').length;
        if (lines <= 0)
            return { text, truncated: true };
        offset += lines;
    }
    return { text, truncated: true };
}
/** 有界读取二进制：按 512KB 窗口推进，超过 maxBytes 截断。 */
async function readBytesWhole(gateway, sessionId, path, maxBytes, signal) {
    const chunks = [];
    let received = 0;
    const window = 512 * 1024;
    for (let offset = 0; offset < maxBytes; offset += window) {
        const result = await settle(() => gateway.readBytes(sessionId, path, { range: { offset, length: window } }, signal));
        if (result === null || result.data === undefined)
            return chunks.length > 0 ? { data: concatBytes(chunks), truncated: true } : null;
        const data = result.data;
        chunks.push(data);
        received += data.byteLength;
        if (result.eof)
            return { data: concatBytes(chunks), truncated: false };
        if (data.byteLength < window)
            return { data: concatBytes(chunks), truncated: false };
    }
    void received;
    return { data: concatBytes(chunks), truncated: true };
}
function concatBytes(chunks) {
    const total = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
        out.set(chunk, offset);
        offset += chunk.byteLength;
    }
    return out;
}
async function statBytes(gateway, sessionId, path, signal) {
    const result = await settle(() => gateway.stat(sessionId, path, signal));
    return typeof result?.bytes === 'number' ? result.bytes : null;
}
const SCRIPT_EXTENSIONS = ['.py', '.r', '.m', '.jl', '.js', '.ts', '.cpp', '.c', '.java', '.ipynb'];
async function countFiles(gateway, sessionId, path, scriptOnly, signal) {
    const listing = await settle(() => gateway.list(sessionId, path, signal));
    const entries = listing?.entries ?? [];
    if (!scriptOnly)
        return entries.filter((entry) => entry?.type === 'file' || entry?.type === undefined).length;
    return entries.filter((entry) => {
        if (entry?.type !== undefined && entry.type !== 'file')
            return false;
        const name = typeof entry?.name === 'string' ? entry.name : '';
        return SCRIPT_EXTENSIONS.some((ext) => name.toLowerCase().endsWith(ext));
    }).length;
}
function parseProject(raw) {
    if (raw === null)
        return null;
    try {
        const data = JSON.parse(raw);
        return data && typeof data === 'object' ? data : null;
    }
    catch {
        return null;
    }
}
function parseEntries(raw) {
    if (raw === null)
        return { entries: [], truncated: false };
    try {
        const data = JSON.parse(raw);
        return { entries: Array.isArray(data?.entries) ? data.entries : [], truncated: false };
    }
    catch {
        return { entries: [], truncated: true };
    }
}
/** 与宿主检查同口径的简化阶段推导：面板只回答「每个阶段的产物在不在」。 */
async function deriveStages(gateway, sessionId, project, registryCount, signal) {
    const dirs = project.dirs ?? {};
    const reportBytes = await statBytes(gateway, sessionId, `${dirs.reports ?? 'reports'}/ANALYSIS_MODELING_REPORT.md`, signal);
    const codeFiles = await countFiles(gateway, sessionId, dirs.code ?? 'code', true, signal);
    const figureFiles = await countFiles(gateway, sessionId, dirs.figures ?? 'figures', false, signal);
    const paperMain = typeof project.paperMain === 'string' ? project.paperMain : '';
    const paperBytes = paperMain.length > 0 ? await statBytes(gateway, sessionId, paperMain, signal) : null;
    const stagePassed = {
        modeling: reportBytes !== null && reportBytes > 20,
        coding: codeFiles > 0 && registryCount > 0 && figureFiles > 0,
        writing: paperBytes !== null && paperBytes > 0,
        verify: false,
    };
    const stageHints = {
        modeling: stagePassed.modeling ? undefined : '缺建模报告',
        coding: stagePassed.coding ? undefined : `脚本 ${codeFiles}、登记 ${registryCount}、图 ${figureFiles}，各至少一个`,
        writing: stagePassed.writing ? undefined : '论文主文件不存在或为空',
        verify: '以 mma_check 的结果为准（面板不重跑检查）',
    };
    return { stagePassed, stageHints, reportBytes, paperBytes, codeFiles, figureFiles };
}
async function loadPanelModel(ctx, sessionId, signal) {
    const gateway = ctx.remote.workspaceFiles;
    if (!gateway)
        return { kind: 'no-project', sessionId };
    const projectRaw = await readWhole(gateway, sessionId, '.mma/project.json', signal);
    const project = parseProject(projectRaw?.text ?? null);
    if (project === null)
        return { kind: 'no-project', sessionId };
    const registry = parseEntries((await readWhole(gateway, sessionId, `${project.dirs?.results ?? 'results'}/registry.json`, signal))?.text ?? null);
    const stages = await deriveStages(gateway, sessionId, project, registry.entries.length, signal);
    const translateRaw = await readJson(gateway, sessionId, '.mma/translate.json', signal);
    const glossaryRaw = await readJson(gateway, sessionId, '.mma/glossary.json', signal);
    const libraryRaw = await readJson(gateway, sessionId, `${project.dirs?.library ?? 'library'}/papers.json`, signal);
    const libraryEntries = Array.isArray(libraryRaw?.entries) ? libraryRaw.entries : [];
    const libraryByStatus = {};
    for (const entry of libraryEntries) {
        const status = typeof entry?.status === 'string' ? entry.status : 'unread';
        libraryByStatus[status] = (libraryByStatus[status] ?? 0) + 1;
    }
    const libraryRecent = libraryEntries
        .map((entry) => (typeof entry?.title === 'string' ? entry.title : null))
        .filter((title) => title !== null)
        .slice(-5)
        .reverse();
    return {
        kind: 'ok',
        sessionId,
        workspaceLabel: workspaceLabelOf(ctx.workspaces, sessionId, ctx.sessions),
        project,
        ...stages,
        registryEntries: registry.entries,
        registryTruncated: registry.truncated,
        translate: translateRaw && typeof translateRaw.source === 'string' && typeof translateRaw.target === 'string'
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
    };
}
async function readJson(gateway, sessionId, path, signal) {
    const whole = await readWhole(gateway, sessionId, path, signal);
    if (whole === null)
        return null;
    try {
        return JSON.parse(whole.text);
    }
    catch {
        return null;
    }
}
const GROUP_LABEL = {
    '': '根目录',
    paper: '论文初稿',
    figures: '论文图表',
    reports: '分析与管理',
    results: '结果与登记',
    code: '求解代码',
    library: '文献库',
    translated: '译文',
    '.mma': '配置',
};
const GROUP_ORDER = ['paper', 'figures', 'reports', 'results', 'code', 'library', 'translated'];
const SKIP_DIR = /^(node_modules|\.git|\.test-build|dist|\.dsh|__pycache__|\.venv)$/;
const TREE_ENTRY_BUDGET = 800;
async function loadProjectForSession(gateway, sessionId, signal) {
    const projectRaw = await readWhole(gateway, sessionId, '.mma/project.json', signal);
    return parseProject(projectRaw?.text ?? null);
}
/** 递归列出目录（有界）。返回按顶层目录分组的文件清单。 */
async function listGroups(gateway, sessionId, project, signal) {
    const byGroup = new Map();
    const push = (group, path) => {
        const files = byGroup.get(group) ?? [];
        files.push({ path, name: path });
        byGroup.set(group, files);
    };
    let budget = TREE_ENTRY_BUDGET;
    const walk = async (dir, group, depth) => {
        if (depth > 4 || budget <= 0)
            return;
        const listing = await settle(() => gateway.list(sessionId, dir, signal));
        for (const entry of listing?.entries ?? []) {
            if (budget <= 0)
                return;
            const name = typeof entry?.name === 'string' ? entry.name : '';
            if (name.length === 0)
                continue;
            const type = entry?.type ?? 'file';
            const childPath = dir === '.' ? name : dir.length > 0 ? `${dir}/${name}` : name;
            if (type === 'directory') {
                if (SKIP_DIR.test(name))
                    continue;
                if (name.startsWith('.') && name !== '.mma')
                    continue;
                budget -= 1;
                await walk(childPath, group, depth + 1);
            }
            else {
                budget -= 1;
                push(group, childPath);
            }
        }
    };
    // 项目声明的目录 + 根目录散件。
    const roots = new Set(Object.values(project.dirs ?? {}));
    if (typeof project.paperMain === 'string' && project.paperMain.includes('/')) {
        roots.add(project.paperMain.slice(0, project.paperMain.lastIndexOf('/')));
    }
    await walk('.', '', 1);
    for (const root of [...roots].sort()) {
        const group = root.split('/')[0] ?? root;
        await walk(root, group, 2);
    }
    const groups = [];
    for (const [key, files] of byGroup) {
        files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
        groups.push({ key, label: GROUP_LABEL[key] ?? key, files });
    }
    groups.sort((a, b) => {
        const ia = GROUP_ORDER.indexOf(a.key);
        const ib = GROUP_ORDER.indexOf(b.key);
        return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib) || (a.key < b.key ? -1 : 1);
    });
    return groups;
}
async function searchFiles(gateway, sessionId, query, signal) {
    const result = await settle(() => gateway.search(sessionId, { query, includeHidden: true, respectGitignore: false }, signal));
    if (result === null)
        return null;
    const byGroup = new Map();
    for (const match of result.matches ?? []) {
        const path = typeof match?.path === 'string' ? match.path : typeof match?.name === 'string' ? match.name : null;
        if (path === null || path.length === 0)
            continue;
        const group = path.includes('/') ? path.slice(0, path.indexOf('/')) : '';
        const files = byGroup.get(group) ?? [];
        files.push({ path, name: path });
        byGroup.set(group, files);
    }
    const groups = [];
    for (const [key, files] of byGroup) {
        files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
        groups.push({ key, label: GROUP_LABEL[key] ?? (key === '' ? '搜索结果' : key), files });
    }
    groups.sort((a, b) => {
        const ia = GROUP_ORDER.indexOf(a.key);
        const ib = GROUP_ORDER.indexOf(b.key);
        return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib) || (a.key < b.key ? -1 : 1);
    });
    return { groups, truncated: result.truncated === true };
}
function kindOf(path) {
    const lower = path.toLowerCase();
    if (/\.(png|jpe?g|gif|webp|svg)$/.test(lower))
        return 'image';
    if (/\.pdf$/.test(lower))
        return 'pdf';
    if (/\.(typ|tex|md|txt|json|bib|yaml|yml|csv|py|r|m|jl|js|ts|cpp|c|java|ipynb|log|toml|html|css)$/.test(lower) || lower === 'paper.md')
        return 'text';
    return 'binary';
}
// ── 视图 ────────────────────────────────────────────────────────────────────
const cardStyle = {
    border: '1px solid var(--dsh-border, rgba(127,127,127,0.35))',
    borderRadius: 10,
    padding: '12px 16px',
    marginBottom: 12,
};
const titleStyle = { fontSize: 13, fontWeight: 600, margin: '0 0 8px', opacity: 0.75 };
const rowStyle = { display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap', margin: '2px 0' };
const monoStyle = { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 12 };
const mutedStyle = { opacity: 0.6, fontSize: 12 };
function StageChip({ stage, passed, hint }) {
    const color = passed ? '#2e9e5b' : 'rgba(127,127,127,0.55)';
    return (React.createElement("span", { title: hint ?? STAGE_LABEL[stage], style: { display: 'inline-flex', alignItems: 'center', gap: 4, marginRight: 12, fontSize: 12 } },
        React.createElement("span", { style: { width: 8, height: 8, borderRadius: 4, background: color, display: 'inline-block' } }),
        STAGE_LABEL[stage]));
}
function ActionButton({ label, primary, small, busy, onClick }) {
    const [internalBusy, setInternalBusy] = React.useState(false);
    const disabled = busy === true || internalBusy;
    return (React.createElement("button", { type: "button", disabled: disabled, onClick: async () => {
            setInternalBusy(true);
            try {
                await onClick();
            }
            finally {
                setInternalBusy(false);
            }
        }, style: {
            borderRadius: 8,
            padding: small ? '2px 8px' : '5px 12px',
            fontSize: small ? 11 : 12,
            cursor: disabled ? 'default' : 'pointer',
            border: '1px solid rgba(127,127,127,0.45)',
            background: primary ? 'rgba(127,127,127,0.14)' : 'transparent',
            color: 'inherit',
            whiteSpace: 'nowrap',
        } }, label));
}
function formatValue(value) {
    if (typeof value === 'number')
        return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(6)));
    if (typeof value === 'string')
        return value.length > 40 ? `${value.slice(0, 40)}…` : value;
    return String(value);
}
/**
 * 一条会自己消失的提示。key 用 notice.id，所以连续两条不同文案会重放动画、重新计时。
 *
 * 为什么不用基座的 Toast：Toast 会 portal 到 document.body 并居中贴底，面板在右栏里
 * 时它跑出面板边界，和「提示属于这个面板」的直觉不符；这里用面板内的条，
 * 失败红、成功绿，3 秒后自己淡出，也可以立刻关掉。
 */
const NOTICE_HOLD_MS = 3000;
function NoticeBar({ notice, onDismiss }) {
    React.useEffect(() => {
        const timer = window.setTimeout(onDismiss, NOTICE_HOLD_MS);
        return () => window.clearTimeout(timer);
        // onDismiss 由 apply 期建好，引用稳定；仍放进依赖以免将来的改动让它变。
    }, [notice.id, onDismiss]);
    const failed = notice.tone === 'error';
    return (React.createElement("div", { role: "status", onClick: onDismiss, title: "\u70B9\u51FB\u5173\u95ED", style: {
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
        } },
        React.createElement("span", { style: { flex: 1, minWidth: 0, wordBreak: 'break-word' } }, notice.text),
        React.createElement("span", { "aria-hidden": "true", style: { opacity: 0.55, whiteSpace: 'nowrap' } }, "\u00D7")));
}
// ── 总览视图 ────────────────────────────────────────────────────────────────
function OverviewPanel({ model, api, track, pipeline }) {
    if (model.kind === 'no-session') {
        return React.createElement("div", { style: { padding: 24, fontSize: 13, opacity: 0.7 } }, "\u8FD8\u6CA1\u6709\u53EF\u7528\u7684\u4F1A\u8BDD\u3002\u5148\u5728\u5DE6\u4FA7\u65B0\u5EFA\u4E00\u4E2A\u4F1A\u8BDD\uFF0C\u628A\u9879\u76EE\u76EE\u5F55\u8BBE\u4E3A\u5DE5\u4F5C\u533A\uFF0C\u518D\u56DE\u5230\u8FD9\u4E2A\u9762\u677F\u3002");
    }
    if (model.kind === 'no-project') {
        return (React.createElement("div", { style: { padding: 24, fontSize: 13, opacity: 0.7 } },
            "\u5F53\u524D\u4F1A\u8BDD\u7684\u5DE5\u4F5C\u533A\u91CC\u6CA1\u6709 ",
            React.createElement("code", null, ".mma/project.json"),
            "\u3002\u70B9\u51FB\u4E0B\u65B9\u6309\u94AE\u76F4\u63A5\u5728\u9762\u677F\u4E2D\u521D\u59CB\u5316\u9879\u76EE\uFF1B \u9762\u677F\u9876\u90E8\u7684\u8D5B\u9053\u51B3\u5B9A\u9AA8\u67B6\u6309\u300C",
            exports.TRACK_LABEL[track],
            "\u300D\u90A3\u4E00\u5957\u5EFA\u3002",
            React.createElement("div", { style: { marginTop: 16 } },
                React.createElement(ActionButton, { label: `初始化${exports.TRACK_LABEL[track]}项目`, primary: true, onClick: api.startInit }))));
    }
    const { project } = model;
    const currentStage = STAGE_ORDER.find((stage) => !model.stagePassed[stage]) ?? 'verify';
    const badges = [
        project.kind === 'contest' ? `竞赛${project.contest ? `·${project.contest}` : ''}` : '科研论文',
        project.engine,
        project.language === 'zh' ? '中文' : '英文',
        ...(typeof project.subProblems === 'number' ? [`${project.subProblems} 个子问题`] : []),
    ];
    // 产物计数行两个赛道都用：科研同样要有登记、图与论文主文件。
    const productRow = (React.createElement("div", { style: { ...rowStyle, marginTop: 6, ...mutedStyle } },
        track === 'contest' && (React.createElement(React.Fragment, null,
            React.createElement("span", null,
                "\u5EFA\u6A21\u62A5\u544A ",
                model.reportBytes === null ? '缺' : `${Math.round(model.reportBytes / 100) / 10} KB`),
            React.createElement("span", null, "\u00B7"))),
        React.createElement("span", null,
            "\u811A\u672C ",
            model.codeFiles),
        React.createElement("span", null, "\u00B7"),
        React.createElement("span", null,
            "\u767B\u8BB0 ",
            model.registryEntries.length),
        React.createElement("span", null, "\u00B7"),
        React.createElement("span", null,
            "\u56FE ",
            model.figureFiles),
        React.createElement("span", null, "\u00B7"),
        React.createElement("span", null,
            "\u8BBA\u6587 ",
            model.paperBytes === null ? '缺' : `${Math.round(model.paperBytes / 100) / 10} KB`)));
    return (React.createElement("div", { style: { padding: '12px 16px', fontSize: 13, maxWidth: 900 } },
        React.createElement("div", { style: { display: 'flex', alignItems: 'baseline', gap: 12, flexWrap: 'wrap', marginBottom: 4 } },
            React.createElement("h2", { style: { fontSize: 17, margin: 0 } }, project.title ?? '未命名项目'),
            badges.map((badge) => (React.createElement("span", { key: badge, style: { border: '1px solid rgba(127,127,127,0.4)', borderRadius: 999, padding: '1px 9px', fontSize: 11 } }, badge)))),
        model.workspaceLabel !== null && React.createElement("div", { style: { ...mutedStyle, ...monoStyle, marginBottom: 12 } }, model.workspaceLabel),
        track === 'contest' ? (React.createElement("div", { style: cardStyle },
            React.createElement("p", { style: titleStyle }, "\u9636\u6BB5"),
            React.createElement("div", { style: { display: 'flex', alignItems: 'center', flexWrap: 'wrap' } },
                STAGE_ORDER.map((stage, index) => (React.createElement(React.Fragment, { key: stage },
                    index > 0 && React.createElement("span", { style: { margin: '0 8px', opacity: 0.4 } }, "\u2192"),
                    React.createElement(StageChip, { stage: stage, passed: model.stagePassed[stage], hint: model.stageHints[stage] })))),
                React.createElement("span", { style: { ...mutedStyle, marginLeft: 'auto' } },
                    "\u5F53\u524D ",
                    STAGE_LABEL[currentStage])),
            productRow,
            React.createElement("div", { style: { marginTop: 10 } },
                React.createElement(ActionButton, { label: "\u8FD0\u884C mma_check", primary: true, onClick: api.startCheck })))) : (React.createElement("div", { style: cardStyle },
            React.createElement("p", { style: titleStyle }, "\u7814\u7A76\u8FDB\u5EA6"),
            pipeline === null ? (React.createElement("p", { style: mutedStyle }, "\u6B63\u5728\u8BFB\u53D6\u6D41\u6C34\u7EBF\u2026")) : pipeline.kind !== 'ok' ? (React.createElement("p", { style: mutedStyle }, "\u8FD8\u6CA1\u6709\u542F\u52A8\u79D1\u7814\u6D41\u6C34\u7EBF\uFF1A\u53BB\u300C\u6D41\u6C34\u7EBF\u300D\u9875\u542F\u52A8\u540E\uFF0C\u8FD9\u91CC\u6309\u516D\u4E2A\u6B65\u9AA4\u663E\u793A\u8FDB\u5EA6\u3002")) : (React.createElement(React.Fragment, null,
                React.createElement("div", { style: { display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 6 } }, pipeline.steps.map((step) => (React.createElement("span", { key: step.step, title: `${step.title}${step.missing.length > 0 ? `：缺 ${step.missing.join('；')}` : ''}`, style: {
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                        border: '1px solid rgba(127,127,127,0.3)',
                        borderRadius: 999,
                        padding: '1px 8px',
                        fontSize: 11,
                        opacity: step.status === 'pending' ? 0.45 : 1,
                    } },
                    React.createElement("span", { style: { width: 6, height: 6, borderRadius: 3, background: STEP_STATUS_COLOR[step.status], display: 'inline-block' } }),
                    step.title)))),
                React.createElement("div", { style: { ...rowStyle, ...mutedStyle } },
                    React.createElement("span", null,
                        "\u5DF2\u5B8C\u6210 ",
                        pipeline.steps.filter((step) => step.status === 'done').length,
                        "/",
                        pipeline.steps.length,
                        " \u6B65"),
                    !pipeline.started && (React.createElement(React.Fragment, null,
                        React.createElement("span", null, "\u00B7"),
                        React.createElement("span", null, "\u5DE5\u4F5C\u6D41\u672A\u542F\u52A8"))),
                    pipeline.steps.some((step) => step.status === 'awaiting-approval') && (React.createElement(React.Fragment, null,
                        React.createElement("span", null, "\u00B7"),
                        React.createElement("span", { style: { color: '#d4a017' } }, "\u6709\u5BA1\u6279\u95E8\u7B49\u4F60\u62CD\u677F")))))),
            productRow,
            React.createElement("div", { style: { marginTop: 10, display: 'flex', gap: 8, flexWrap: 'wrap' } },
                React.createElement(ActionButton, { label: "\u8FD0\u884C mma_check", primary: true, onClick: api.startCheck })))),
        React.createElement("div", { style: cardStyle },
            React.createElement("p", { style: titleStyle }, "\u767B\u8BB0\u6570\u503C\uFF08results/registry.json\uFF09"),
            model.registryEntries.length === 0 ? (React.createElement("p", { style: mutedStyle }, "\u8FD8\u6CA1\u6709\u767B\u8BB0\u3002\u70B9\u51FB\u300C\u767B\u8BB0\u6570\u503C\u300D\u628A\u8981\u5199\u8FDB\u8BBA\u6587\u7684\u7ED3\u679C\u5199\u5165\u767B\u8BB0\u8868\u3002")) : (React.createElement("div", { style: { maxHeight: 220, overflowY: 'auto' } },
                React.createElement("table", { style: { width: '100%', borderCollapse: 'collapse', fontSize: 12 } },
                    React.createElement("tbody", null, model.registryEntries.slice(0, 60).map((entry, index) => (React.createElement("tr", { key: `${entry.key ?? index}` },
                        React.createElement("td", { style: { ...monoStyle, padding: '3px 8px 3px 0', opacity: 0.65 } }, entry.key),
                        React.createElement("td", { style: { padding: '3px 8px' } }, entry.label),
                        React.createElement("td", { style: { ...monoStyle, padding: '3px 0 3px 8px', textAlign: 'right' } },
                            formatValue(entry.value),
                            typeof entry.unit === 'string' && entry.unit.length > 0 ? ` ${entry.unit}` : '')))))),
                model.registryEntries.length > 60 && React.createElement("p", { style: mutedStyle },
                    "\u4EC5\u663E\u793A\u524D 60 \u6761\uFF0C\u5171 ",
                    model.registryEntries.length,
                    " \u6761\u3002"))),
            React.createElement("div", { style: { marginTop: 10 } },
                React.createElement(ActionButton, { label: "\u767B\u8BB0\u6570\u503C", primary: true, onClick: api.recordValue }))),
        React.createElement("div", { style: cardStyle },
            React.createElement("p", { style: titleStyle }, "\u7FFB\u8BD1\u5DE5\u4F5C\u533A"),
            model.translate === null ? (React.createElement(React.Fragment, null,
                React.createElement("p", { style: mutedStyle }, "\u672A\u5EFA\u7ACB\u3002\u5728\u9762\u677F\u4E2D\u6307\u5B9A\u6E90\u6587\u4E0E\u8BD1\u6587\u5373\u53EF\u3002"),
                React.createElement(ActionButton, { label: "\u5EFA\u7ACB\u7FFB\u8BD1\u5DE5\u4F5C\u533A", primary: true, onClick: api.setupTranslate }))) : (React.createElement(React.Fragment, null,
                React.createElement("div", { style: rowStyle },
                    React.createElement("span", { style: monoStyle }, model.translate.source),
                    React.createElement("span", { style: { opacity: 0.4 } }, "\u2192"),
                    React.createElement("span", { style: monoStyle }, model.translate.target),
                    React.createElement("span", { style: mutedStyle },
                        "\uFF08",
                        model.translate.targetLang === 'en' ? '译英' : '译中',
                        "\uFF0C",
                        model.translate.engine,
                        "\uFF09")),
                React.createElement("div", { style: { ...rowStyle, ...mutedStyle } },
                    React.createElement("span", null,
                        "\u672F\u8BED\u8868 ",
                        model.glossaryCount,
                        " \u6761"),
                    React.createElement("span", null, "\u00B7"),
                    React.createElement("span", null, "\u4E00\u81F4\u6027\u68C0\u67E5\u7531\u300C\u8FD0\u884C mma_check\u300D\u5B8C\u6210")),
                React.createElement("div", { style: { marginTop: 10, display: 'flex', gap: 8, flexWrap: 'wrap' } },
                    React.createElement(ActionButton, { label: "\u6DFB\u52A0\u672F\u8BED", onClick: api.addTerm }),
                    React.createElement(ActionButton, { label: "\u7EE7\u7EED\u7FFB\u8BD1", primary: true, onClick: api.startTranslate }))))),
        React.createElement("div", { style: cardStyle },
            React.createElement("p", { style: titleStyle }, "\u6587\u732E\u5E93\uFF08library/papers.json\uFF09"),
            model.libraryTotal === 0 ? (React.createElement("p", { style: mutedStyle }, "\u8FD8\u6CA1\u6709\u767B\u8BB0\u6587\u732E\u3002\u70B9\u51FB\u300C\u767B\u8BB0\u6587\u732E\u300D\u5F55\u5165\u6B63\u5728\u8BFB\u7684\u8BBA\u6587\u3002")) : (React.createElement(React.Fragment, null,
                React.createElement("div", { style: rowStyle },
                    React.createElement("span", null,
                        "\u5171 ",
                        model.libraryTotal,
                        " \u7BC7"),
                    Object.entries(model.libraryByStatus).map(([status, count]) => (React.createElement("span", { key: status, style: mutedStyle },
                        "\u00B7 ",
                        status === 'unread' ? '未读' : status === 'reading' ? '在读' : '读完',
                        " ",
                        count)))),
                model.libraryRecent.map((title) => (React.createElement("div", { key: title, style: { ...rowStyle, fontSize: 12 } },
                    React.createElement("span", { style: { opacity: 0.4 } }, "\u00B7"),
                    React.createElement("span", { style: { maxWidth: 640, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, title)))))),
            React.createElement("div", { style: { marginTop: 10, display: 'flex', gap: 8, flexWrap: 'wrap' } },
                React.createElement(ActionButton, { label: "\u68C0\u7D22\u6587\u732E\u5165\u5E93", primary: true, onClick: api.searchLibrary }),
                React.createElement(ActionButton, { label: "\u624B\u5DE5\u767B\u8BB0", onClick: api.addLibrary })))));
}
// ── 文件总管视图 ────────────────────────────────────────────────────────────
const EXPLORER_WIDTH = 260;
function basename(path) {
    const index = path.lastIndexOf('/');
    return index === -1 ? path : path.slice(index + 1);
}
function bytesLabel(bytes) {
    if (bytes === null)
        return '';
    if (bytes < 1024)
        return `${bytes} B`;
    if (bytes < 1024 * 1024)
        return `${Math.round(bytes / 102.4) / 10} KB`;
    return `${Math.round(bytes / 10485.76) / 10} MB`;
}
function FileIcon({ kind }) {
    const common = { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.2 };
    if (kind === 'group')
        return (React.createElement("svg", { ...common, "aria-hidden": "true" },
            React.createElement("path", { d: "M1.5 4.5h5l1.5 2h7v7h-13.5z", strokeLinejoin: "round" })));
    if (kind === 'image')
        return (React.createElement("svg", { ...common, "aria-hidden": "true" },
            React.createElement("rect", { x: "2", y: "3", width: "12", height: "10", rx: "1" }),
            React.createElement("circle", { cx: "5.5", cy: "6.5", r: "1.2" }),
            React.createElement("path", { d: "M3 12l4-4 3 3 2-2 2 2", strokeLinecap: "round", strokeLinejoin: "round" })));
    if (kind === 'pdf')
        return (React.createElement("svg", { ...common, "aria-hidden": "true" },
            React.createElement("path", { d: "M3.5 1.5h6l3 3v10h-9z", strokeLinejoin: "round" }),
            React.createElement("path", { d: "M5.5 8h5M5.5 10.5h5", strokeLinecap: "round" })));
    if (kind === 'binary')
        return (React.createElement("svg", { ...common, "aria-hidden": "true" },
            React.createElement("path", { d: "M3.5 1.5h6l3 3v10h-9z", strokeLinejoin: "round" })));
    return (React.createElement("svg", { ...common, "aria-hidden": "true" },
        React.createElement("path", { d: "M3.5 1.5h6l3 3v10h-9z", strokeLinejoin: "round" }),
        React.createElement("path", { d: "M5.5 6h5M5.5 8.5h5M5.5 11h3", strokeLinecap: "round" })));
}
function GroupHeader({ label, count, collapsed, onToggle }) {
    return (React.createElement("div", { onClick: onToggle, style: { display: 'flex', alignItems: 'center', gap: 6, padding: '5px 10px', cursor: 'pointer', userSelect: 'none', opacity: 0.75, fontSize: 12, fontWeight: 600 } },
        React.createElement("span", { style: { transform: collapsed ? 'rotate(-90deg)' : 'none', fontSize: 9, transition: 'transform 0.12s' } }, "\u25BC"),
        React.createElement(FileIcon, { kind: "group" }),
        React.createElement("span", { style: { flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, label),
        React.createElement("span", { style: { opacity: 0.55, fontSize: 11 } }, count)));
}
function FileRow({ path, active, onOpen }) {
    const kind = kindOf(path);
    return (React.createElement("div", { onClick: onOpen, title: path, style: {
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            padding: '3px 10px 3px 22px',
            cursor: 'pointer',
            fontSize: 12,
            background: active ? 'rgba(127,127,127,0.18)' : 'transparent',
            borderRadius: 6,
        } },
        React.createElement(FileIcon, { kind: kind }),
        React.createElement("span", { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, basename(path))));
}
function TextPager({ page, hasMore, loadingMore, onLoadMore, loadedLines, truncated }) {
    return (React.createElement("span", { style: { display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 11, opacity: 0.65 } },
        React.createElement("span", null,
            "\u7B2C ",
            page,
            " \u5C4F"),
        React.createElement("span", null,
            "\u5DF2\u52A0\u8F7D ",
            loadedLines,
            " \u884C"),
        truncated && React.createElement("span", null, "\uFF08\u6587\u4EF6\u8FC7\u5927\u5DF2\u622A\u65AD\uFF09"),
        hasMore && (React.createElement(ActionButton, { label: loadingMore ? '加载中…' : '加载更多', small: true, onClick: onLoadMore }))));
}
/** 单个标签页的预览体：按文件类型分派。只挂载当前激活的标签。 */
function FileView({ api, path, onAskAi, onPathChanged }) {
    const kind = kindOf(path);
    const [textPages, setTextPages] = React.useState([]);
    const [textEof, setTextEof] = React.useState(false);
    const [textBytes, setTextBytes] = React.useState(null);
    const [loadingMore, setLoadingMore] = React.useState(false);
    const [imageScale, setImageScale] = React.useState(1);
    const [binary, setBinary] = React.useState(null);
    const [failed, setFailed] = React.useState(null);
    const [editing, setEditing] = React.useState(false);
    const [draft, setDraft] = React.useState('');
    const [busy, setBusy] = React.useState(false);
    const [reloadTick, setReloadTick] = React.useState(0);
    React.useEffect(() => {
        let alive = true;
        const sessionId = api.session();
        if (sessionId === null || api.gateway === undefined) {
            setFailed('没有可用的会话或文件服务');
            return undefined;
        }
        const gateway = api.gateway;
        setFailed(null);
        if (kind === 'image' || kind === 'pdf') {
            const maxBytes = kind === 'pdf' ? 30 * 1024 * 1024 : 8 * 1024 * 1024;
            api
                .readBinary(path, maxBytes)
                .then((result) => {
                if (!alive)
                    return;
                if (result === null || result.data.byteLength === 0) {
                    setFailed('文件读取失败');
                    return;
                }
                const blob = new Blob([result.data], { type: kind === 'pdf' ? 'application/pdf' : 'image/png' });
                setBinary({ url: URL.createObjectURL(blob), truncated: result.truncated });
            })
                .catch(() => alive && setFailed('文件读取失败'));
        }
        else if (kind === 'text') {
            api
                .readText(path, 1)
                .then((result) => {
                if (!alive)
                    return;
                if (result === null) {
                    setFailed('文件读取失败');
                    return;
                }
                setTextPages([result.text]);
                setTextEof(result.eof);
                setTextBytes(result.bytes);
            })
                .catch(() => alive && setFailed('文件读取失败'));
        }
        return () => {
            alive = false;
        };
    }, [api, kind, path, reloadTick]);
    // 释放 blob URL。
    React.useEffect(() => () => {
        if (binary !== null)
            URL.revokeObjectURL(binary.url);
    }, [binary]);
    const loadMoreText = React.useCallback(() => {
        const sessionId = api.session();
        if (sessionId === null || api.gateway === undefined || loadingMore || textEof)
            return;
        const loadedLines = textPages.reduce((sum, page) => sum + page.split('\n').length, 0);
        setLoadingMore(true);
        api
            .readText(path, loadedLines + 1)
            .then((result) => {
            if (result === null || result.text.length === 0) {
                setTextEof(true);
                return;
            }
            setTextPages((pages) => [...pages, result.text]);
            setTextEof(result.eof);
        })
            .finally(() => setLoadingMore(false));
    }, [api, loadingMore, path, textEof, textPages]);
    const download = React.useCallback(() => {
        const sessionId = api.session();
        if (sessionId === null || api.gateway === undefined)
            return;
        const kind2 = kindOf(path);
        const maxBytes = kind2 === 'pdf' ? 30 * 1024 * 1024 : 16 * 1024 * 1024;
        api.readBinary(path, maxBytes).then((result) => {
            if (result === null)
                return;
            const mime = kind2 === 'pdf' ? 'application/pdf' : kind2 === 'image' ? 'image/png' : 'application/octet-stream';
            const blob = new Blob([result.data], { type: mime });
            const url = URL.createObjectURL(blob);
            const anchor = document.createElement('a');
            anchor.href = url;
            anchor.download = basename(path);
            anchor.click();
            window.setTimeout(() => URL.revokeObjectURL(url), 5000);
        });
    }, [api, path]);
    const startEdit = React.useCallback(async () => {
        setBusy(true);
        setFailed(null);
        try {
            const content = await api.readWholeText(path);
            if (content === null)
                throw new Error('文件读取失败');
            setDraft(content);
            setEditing(true);
        }
        catch (error) {
            setFailed(error instanceof Error ? error.message : String(error));
        }
        finally {
            setBusy(false);
        }
    }, [api, path]);
    const saveEdit = React.useCallback(async () => {
        setBusy(true);
        setFailed(null);
        try {
            await api.writeText(path, draft);
            setTextPages([draft]);
            setTextEof(true);
            setTextBytes(new TextEncoder().encode(draft).byteLength);
            setEditing(false);
            setReloadTick((tick) => tick + 1);
        }
        catch (error) {
            setFailed(error instanceof Error ? error.message : String(error));
        }
        finally {
            setBusy(false);
        }
    }, [api, draft, path]);
    const renameCurrent = React.useCallback(async () => {
        const values = await api.ask('重命名 / 移动', [
            { name: 'to', label: '新路径（相对工作区）', initial: path, required: true, hint: '改名或换目录都填完整新路径；目标已存在会被拒绝' },
        ], '重命名');
        const to = values === null ? '' : fieldText(values, 'to');
        if (to.length === 0 || to === path)
            return;
        setBusy(true);
        setFailed(null);
        try {
            await api.renameFile(path, to);
            onPathChanged(path, to);
        }
        catch (error) {
            setFailed(error instanceof Error ? error.message : String(error));
        }
        finally {
            setBusy(false);
        }
    }, [api, onPathChanged, path]);
    const deleteCurrent = React.useCallback(async () => {
        if (!window.confirm(`删除「${path}」？文件会移入 .mma/trash，可手动恢复。`))
            return;
        setBusy(true);
        setFailed(null);
        try {
            await api.deleteFile(path);
            setFailed('文件已移入 .mma/trash');
        }
        catch (error) {
            setFailed(error instanceof Error ? error.message : String(error));
        }
        finally {
            setBusy(false);
        }
    }, [api, path]);
    const toolbar = [];
    toolbar.push(React.createElement("span", { key: "name", style: { ...monoStyle, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, path));
    if (kind === 'text') {
        toolbar.push(React.createElement(TextPager, { key: "pager", page: textPages.length, hasMore: !textEof && textPages.length > 0, loadingMore: loadingMore, onLoadMore: loadMoreText, loadedLines: textPages.reduce((sum, page) => sum + page.split('\n').length, 0), truncated: false }));
    }
    if (textBytes !== null)
        toolbar.push(React.createElement("span", { key: "size", style: { fontSize: 11, opacity: 0.55 } }, bytesLabel(textBytes)));
    if (kind === 'image' && binary !== null) {
        toolbar.push(React.createElement("span", { key: "zoom", style: { display: 'inline-flex', alignItems: 'center', gap: 4 } },
            React.createElement(ActionButton, { label: "\u2212", small: true, onClick: () => setImageScale((scale) => Math.max(0.25, scale - 0.25)) }),
            React.createElement("span", { style: { fontSize: 11, opacity: 0.65 } },
                Math.round(imageScale * 100),
                "%"),
            React.createElement(ActionButton, { label: "\uFF0B", small: true, onClick: () => setImageScale((scale) => Math.min(4, scale + 0.25)) }),
            React.createElement(ActionButton, { label: "100%", small: true, onClick: () => setImageScale(1) })));
    }
    if (kind === 'text' && !editing)
        toolbar.push(React.createElement(ActionButton, { key: "edit", label: "\u7F16\u8F91", small: true, onClick: startEdit, busy: busy }));
    if (editing) {
        toolbar.push(React.createElement(ActionButton, { key: "save", label: "\u4FDD\u5B58", primary: true, small: true, onClick: saveEdit, busy: busy }));
        toolbar.push(React.createElement(ActionButton, { key: "cancel", label: "\u53D6\u6D88", small: true, onClick: () => setEditing(false), busy: busy }));
    }
    toolbar.push(React.createElement(ActionButton, { key: "rename", label: "\u91CD\u547D\u540D", small: true, onClick: renameCurrent, busy: busy }));
    toolbar.push(React.createElement(ActionButton, { key: "delete", label: "\u5220\u9664", small: true, onClick: deleteCurrent, busy: busy }));
    toolbar.push(React.createElement("span", { key: "spacer", style: { flex: 1 } }));
    toolbar.push(React.createElement(ActionButton, { key: "ai", label: "\u8BA9 AI \u89E3\u91CA", small: true, onClick: () => onAskAi(path) }));
    toolbar.push(React.createElement(ActionButton, { key: "download", label: "\u4E0B\u8F7D", small: true, onClick: download }));
    let body;
    if (failed !== null) {
        body = React.createElement("div", { style: { padding: 24, fontSize: 13, opacity: 0.65 } }, failed);
    }
    else if (editing) {
        body = (React.createElement("textarea", { value: draft, onChange: (event) => setDraft(event.target.value), spellCheck: false, style: { flex: 1, width: '100%', boxSizing: 'border-box', resize: 'none', border: 0, outline: 0, padding: 16, background: 'transparent', color: 'inherit', fontSize: 12, lineHeight: 1.55, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' } }));
    }
    else if (kind === 'image' && binary !== null) {
        body = (React.createElement("div", { style: { flex: 1, overflow: 'auto', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: 16 } },
            React.createElement("img", { src: binary.url, alt: basename(path), style: { maxWidth: `${100 * imageScale}%`, width: `${100 * imageScale}%`, borderRadius: 6 } }),
            binary.truncated && React.createElement("div", { style: mutedStyle }, "\u6587\u4EF6\u8FC7\u5927\uFF0C\u4EC5\u663E\u793A\u524D\u4E00\u6BB5")));
    }
    else if (kind === 'pdf') {
        body =
            binary !== null ? (React.createElement("embed", { src: binary.url, type: "application/pdf", style: { flex: 1, borderRadius: 6 } })) : (React.createElement("div", { style: { padding: 24, fontSize: 13, opacity: 0.6 } }, "\u6B63\u5728\u52A0\u8F7D PDF\u2026"));
    }
    else if (kind === 'text' && textPages.length > 0) {
        body = (React.createElement("div", { style: { flex: 1, overflow: 'auto', padding: 16 } },
            React.createElement("pre", { style: { margin: 0, fontSize: 12, lineHeight: 1.55, whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' } }, textPages.join('\n'))));
    }
    else if (kind === 'text') {
        body = React.createElement("div", { style: { padding: 24, fontSize: 13, opacity: 0.6 } }, "\u6B63\u5728\u52A0\u8F7D\u2026");
    }
    else {
        body = (React.createElement("div", { style: { padding: 24, fontSize: 13, opacity: 0.65 } }, "\u8BE5\u7C7B\u578B\u4E0D\u652F\u6301\u5185\u5D4C\u9884\u89C8\u3002\u53EF\u4EE5\u7528\u300C\u4E0B\u8F7D\u300D\u4FDD\u5B58\uFF0C\u6216\u300C\u8BA9 AI \u89E3\u91CA\u300D\u83B7\u53D6\u5EFA\u8BAE\u3002"));
    }
    return (React.createElement("div", { style: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', minWidth: 0 } },
        React.createElement("div", { style: { display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px', borderBottom: '1px solid rgba(127,127,127,0.25)', flexWrap: 'wrap', flexShrink: 0 } }, toolbar),
        body));
}
/**
 * 容器宽度：右栏可宽可窄、还能拖成浮窗，布局按实测宽度分档而不是按窗口。
 *
 * attach 是「ref 现在挂在哪个元素上」的标记。条件渲染时 ref 会先挂 A 再挂 B，
 * 而 ref.current 的变化不会触发渲染，effect 若只依赖 [] 就永远绑在第一个元素上
 * （译文页踩过：列表态挂上 ref、进阅读态换成另一个根，结果宽度恒为 0，两列对照
 * 永远不生效）。调用方把「当前处于哪一支」传进来，换支时重新量一次。
 */
function useWidth(attach = true) {
    const ref = React.useRef(null);
    const [width, setWidth] = React.useState(0);
    React.useEffect(() => {
        const element = ref.current;
        if (element === null)
            return undefined;
        const update = () => setWidth(element.clientWidth);
        update();
        if (typeof ResizeObserver !== 'function') {
            window.addEventListener('resize', update);
            return () => window.removeEventListener('resize', update);
        }
        const observer = new ResizeObserver(update);
        observer.observe(element);
        return () => observer.disconnect();
    }, [attach]);
    return [ref, width];
}
function FileExplorer({ api, projectDirs, onAskAi, revision }) {
    // 右栏窄到放不下两栏时，列表与预览二选一；宽了就并排——省掉一个「文件树」开关。
    const [boxRef, width] = useWidth();
    const stacked = width > 0 && width < 520;
    const [groups, setGroups] = React.useState(null);
    const [query, setQuery] = React.useState('');
    const [searching, setSearching] = React.useState(false);
    const [searchTruncated, setSearchTruncated] = React.useState(false);
    const [collapsed, setCollapsed] = React.useState({});
    const [tabs, setTabs] = React.useState([]);
    const [active, setActive] = React.useState(null);
    const [sessionId, setSessionId] = React.useState(null);
    const [refreshTick, setRefreshTick] = React.useState(0);
    // 加载文件树；会话变化或手动刷新时重载。
    React.useEffect(() => {
        let alive = true;
        api
            .loadGroups()
            .then((result) => {
            if (!alive)
                return;
            if (result === null) {
                setGroups([]);
                setSessionId(null);
                return;
            }
            setGroups(result.groups);
            setSessionId(result.sessionId);
        })
            .catch(() => alive && setGroups([]));
        return () => {
            alive = false;
        };
        // revision 是面板实例的数据版本：任何写操作完成后 +1，这里据此重取文件树。
        // 原来吃 window 上的 mathmodel:changed 广播，会连带别的会话/分栏的改动一起重取。
    }, [api, refreshTick, revision]);
    // 搜索防抖：300ms 后走宿主搜索（覆盖扫描根之外的文件）。
    React.useEffect(() => {
        if (query.trim().length === 0) {
            setSearchTruncated(false);
            let alive = true;
            api
                .loadGroups()
                .then((result) => {
                if (!alive)
                    return;
                setGroups(result?.groups ?? []);
                setSessionId(result?.sessionId ?? null);
            })
                .catch(() => alive && setGroups([]));
            return () => {
                alive = false;
            };
        }
        let alive = true;
        setSearching(true);
        const timer = window.setTimeout(() => {
            api
                .search(query.trim())
                .then((result) => {
                if (!alive)
                    return;
                setGroups(result === null ? [] : result.groups);
                setSearchTruncated(result?.truncated === true);
            })
                .finally(() => alive && setSearching(false));
        }, 300);
        return () => {
            alive = false;
            window.clearTimeout(timer);
        };
    }, [api, query]);
    const openFile = React.useCallback((path) => {
        setTabs((tabsNow) => (tabsNow.includes(path) ? tabsNow : [...tabsNow, path].slice(-8)));
        setActive(path);
    }, []);
    /** 窄档下预览独占一屏，需要一条明确的回头路。 */
    const backToList = React.useCallback(() => setActive(null), []);
    const closeTab = React.useCallback((path) => {
        setTabs((tabsNow) => {
            const next = tabsNow.filter((item) => item !== path);
            setActive((activeNow) => (activeNow === path ? next[next.length - 1] ?? null : activeNow));
            return next;
        });
    }, []);
    const renamePath = React.useCallback((from, to) => {
        setTabs((tabsNow) => tabsNow.map((item) => item === from ? to : item));
        setActive((activeNow) => activeNow === from ? to : activeNow);
    }, []);
    const createFile = React.useCallback(async () => {
        const values = await api.ask('新建文件', [
            { name: 'path', label: '新文件路径（相对工作区）', initial: 'paper/notes.md', required: true },
            { name: 'content', label: '文件内容（可留空）', kind: 'area' },
        ], '创建');
        if (values === null)
            return;
        const created = fieldText(values, 'path');
        if (created.length === 0)
            return;
        try {
            const result = await api.createFile(created, (values.content ?? '').replace(/\r\n/g, '\n'));
            if (!result.created)
                throw new Error(`文件已存在，未覆盖：${created}`);
            openFile(created);
        }
        catch (error) {
            api.report(error);
        }
    }, [api, openFile]);
    const rootDirs = React.useMemo(() => Object.values(projectDirs ?? {}).join('、'), [projectDirs]);
    const sidebar = (React.createElement("div", { style: {
            width: stacked ? '100%' : EXPLORER_WIDTH,
            flexShrink: 0,
            display: stacked && active !== null ? 'none' : 'flex',
            flexDirection: 'column',
            borderRight: stacked ? 'none' : '1px solid rgba(127,127,127,0.25)',
            minHeight: 0,
            minWidth: 0,
        } },
        React.createElement("div", { style: { padding: '8px 10px' } },
            React.createElement("input", { value: query, onChange: (event) => setQuery(event.target.value), placeholder: "\u641C\u6587\u4EF6", style: {
                    width: '100%',
                    boxSizing: 'border-box',
                    borderRadius: 8,
                    border: '1px solid rgba(127,127,127,0.4)',
                    background: 'transparent',
                    color: 'inherit',
                    padding: '5px 10px',
                    fontSize: 12,
                    outline: 'none',
                } }),
            React.createElement("div", { style: { ...mutedStyle, marginTop: 6, display: 'flex', justifyContent: 'space-between', alignItems: 'center' } },
                React.createElement("span", null, sessionId === null ? '未绑定会话' : `已连接会话 ${sessionId.slice(0, 8)}`),
                React.createElement("span", { style: { display: 'inline-flex', gap: 8, alignItems: 'center' } },
                    React.createElement(ActionButton, { label: "\u65B0\u5EFA", small: true, onClick: createFile }),
                    React.createElement("span", { onClick: () => setRefreshTick((tick) => tick + 1), style: { cursor: 'pointer' } }, searching ? '搜索中…' : '刷新')))),
        React.createElement("div", { style: { flex: 1, overflowY: 'auto', paddingBottom: 8 } },
            groups === null && React.createElement("div", { style: { padding: '10px 12px', ...mutedStyle } }, "\u6B63\u5728\u8BFB\u53D6\u6587\u4EF6\u6811\u2026"),
            groups !== null && groups.length === 0 && (React.createElement("div", { style: { padding: '10px 12px', ...mutedStyle } }, query.trim().length > 0 ? '没有匹配的文件。' : `没有可显示的文件（扫描 ${rootDirs || '根目录'}）。`)),
            groups?.map((group) => {
                const isCollapsed = collapsed[group.key] === true;
                return (React.createElement("div", { key: group.key },
                    React.createElement(GroupHeader, { label: group.label, count: group.files.length, collapsed: isCollapsed, onToggle: () => setCollapsed((state) => ({ ...state, [group.key]: !state[group.key] })) }),
                    !isCollapsed && group.files.map((file) => (React.createElement(FileRow, { key: file.path, path: file.path, active: active === file.path, onOpen: () => openFile(file.path) })))));
            }),
            searchTruncated && React.createElement("div", { style: { padding: '6px 12px', ...mutedStyle } }, "\u7ED3\u679C\u8FC7\u591A\u5DF2\u622A\u65AD\uFF0C\u6362\u66F4\u7CBE\u786E\u7684\u5173\u952E\u8BCD\u3002"))));
    return (React.createElement("div", { ref: boxRef, style: { flex: 1, display: 'flex', minHeight: 0, minWidth: 0 } },
        sidebar,
        React.createElement("div", { style: { flex: 1, minHeight: 0, display: stacked && active === null ? 'none' : 'flex', flexDirection: 'column', minWidth: 0 } },
            stacked && (React.createElement("div", { style: { display: 'flex', alignItems: 'center', gap: 6, padding: '5px 8px', borderBottom: '1px solid rgba(127,127,127,0.25)', fontSize: 12 } },
                React.createElement("span", { onClick: backToList, style: { cursor: 'pointer', opacity: 0.75 } }, "\u2039 \u6587\u4EF6\u5217\u8868"),
                React.createElement("span", { style: { flex: 1 } }),
                React.createElement("span", { style: { ...mutedStyle, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 180 }, title: active ?? '' }, active === null ? '' : basename(active)))),
            tabs.length > 0 && (React.createElement("div", { style: { display: 'flex', gap: 2, padding: '4px 8px 0', borderBottom: '1px solid rgba(127,127,127,0.25)', overflowX: 'auto' } }, tabs.map((path) => (React.createElement("div", { key: path, onClick: () => setActive(path), title: path, style: {
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: '5px 10px',
                    fontSize: 12,
                    cursor: 'pointer',
                    borderRadius: '8px 8px 0 0',
                    background: active === path ? 'rgba(127,127,127,0.16)' : 'transparent',
                    whiteSpace: 'nowrap',
                } },
                React.createElement("span", { style: { maxWidth: 200, overflow: 'hidden', textOverflow: 'ellipsis' } }, basename(path)),
                React.createElement("span", { onClick: (event) => {
                        event.stopPropagation();
                        closeTab(path);
                    }, style: { opacity: 0.5, padding: '0 2px' } }, "\u00D7")))))),
            active !== null ? (React.createElement(FileView, { key: active, api: api, path: active, onAskAi: onAskAi, onPathChanged: renamePath })) : (React.createElement("div", { style: { flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 13, opacity: 0.55, textAlign: 'center', padding: 20 } },
                "\u5728\u6587\u4EF6\u5217\u8868\u91CC\u9009\u4E00\u4E2A\u6587\u4EF6\u9884\u89C8\uFF1B\u6587\u672C\u53EF\u76F4\u63A5\u7F16\u8F91\u3001\u65B0\u5EFA\u3001\u91CD\u547D\u540D\u6216\u5220\u9664\uFF0C",
                React.createElement("br", null),
                "\u300C\u8BA9 AI \u89E3\u91CA\u300D\u53EA\u662F\u53EF\u9009\u7684\u8F85\u52A9\u5165\u53E3\u3002")))));
}
const STEP_TITLE = {
    modeling: '赛题分析与建模',
    coding: '编码与图表',
    writing: '论文撰写',
    verify: '校验',
    survey: '文献综述',
    idea: '想法生成',
    novelty: '新颖性验证',
    experiment: '实验闭环',
    review: '对抗审稿',
};
const PIPELINE_STEPS = {
    contest: ['modeling', 'coding', 'writing', 'verify'],
    research: ['survey', 'idea', 'novelty', 'experiment', 'writing', 'review'],
};
const PIPELINE_GATES = {
    contest: ['modeling', 'verify'],
    research: ['novelty', 'experiment', 'review'],
};
/** 面板不知道宿主配置的达标线，按默认 80 展示；精确判定以 mma_review 为准。 */
const CLIENT_PASS_SCORE = 80;
function lastDecision(workflow, step) {
    const decisions = workflow?.decisions ?? [];
    for (let i = decisions.length - 1; i >= 0; i -= 1) {
        const item = decisions[i];
        if (item?.step === step && (item.decision === 'approve' || item.decision === 'revise')) {
            return { decision: item.decision, ...(typeof item.comment === 'string' ? { comment: item.comment } : {}) };
        }
    }
    return null;
}
/** 与宿主同口径的简化步骤推导：面板只回答「产物在不在」，精确检查以工具为准。 */
async function loadPipelineModel(ctx, sessionId, signal) {
    const gateway = ctx.remote.workspaceFiles;
    if (!gateway)
        return { kind: 'no-project', sessionId };
    const project = parseProject((await readWhole(gateway, sessionId, '.mma/project.json', signal))?.text ?? null);
    if (project === null)
        return { kind: 'no-project', sessionId };
    const dirs = project.dirs ?? {};
    const registry = parseEntries((await readWhole(gateway, sessionId, `${dirs.results ?? 'results'}/registry.json`, signal))?.text ?? null);
    const libraryRaw = await readJson(gateway, sessionId, `${dirs.library ?? 'library'}/papers.json`, signal);
    const libraryTotal = Array.isArray(libraryRaw?.entries) ? libraryRaw.entries.length : 0;
    const workflow = await readJson(gateway, sessionId, '.mma/workflow.json', signal);
    const reviewRaw = await readJson(gateway, sessionId, '.mma/review.json', signal);
    const template = workflow?.template === 'research' ? 'research' : workflow?.template === 'contest' ? 'contest' : project.kind === 'contest' ? 'contest' : 'research';
    const reportBytes = (name) => statBytes(gateway, sessionId, `${dirs.reports ?? 'reports'}/${name}`, signal);
    const modelingBytes = await reportBytes('ANALYSIS_MODELING_REPORT.md');
    const surveyBytes = await reportBytes('LITERATURE_SURVEY.md');
    const ideaBytes = await reportBytes('IDEA_REPORT.md');
    const noveltyBytes = await reportBytes('NOVELTY_REPORT.md');
    const experimentBytes = await reportBytes('EXPERIMENT_REPORT.md');
    const codeFiles = await countFiles(gateway, sessionId, dirs.code ?? 'code', true, signal);
    const figureFiles = await countFiles(gateway, sessionId, dirs.figures ?? 'figures', false, signal);
    const paperMain = typeof project.paperMain === 'string' ? project.paperMain : '';
    const paperBytes = paperMain.length > 0 ? await statBytes(gateway, sessionId, paperMain, signal) : null;
    const registryCount = registry.entries.length;
    const dim = (value, key) => typeof value?.[key] === 'number' ? value[key] : 0;
    const rounds = (reviewRaw?.rounds ?? [])
        .filter((round) => typeof round?.round === 'number' && typeof round?.score === 'number')
        .map((round) => {
        const opinions = Array.isArray(round.opinions) ? round.opinions : [];
        const overalls = opinions
            .map((opinion) => (typeof opinion?.dimensions?.overall === 'number' ? opinion.dimensions.overall : NaN))
            .filter((value) => Number.isFinite(value));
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
        };
    })
        .sort((a, b) => a.round - b.round);
    const latest = rounds[rounds.length - 1];
    const reviewPassed = latest !== undefined && latest.score >= CLIENT_PASS_SCORE;
    const nonEmpty = (bytes) => bytes !== null && bytes > 20;
    const doneByStep = {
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
    };
    const gates = PIPELINE_GATES[template];
    const steps = [];
    let halted = false;
    for (const step of PIPELINE_STEPS[template]) {
        const facts = doneByStep[step] ?? { done: false, missing: [] };
        const gate = gates.includes(step);
        const decision = lastDecision(workflow, step);
        let status;
        if (halted)
            status = 'pending';
        else if (!facts.done) {
            status = 'active';
            halted = true;
        }
        else if (gate && workflow !== null && decision?.decision !== 'approve') {
            status = 'awaiting-approval';
            halted = true;
        }
        else
            status = 'done';
        steps.push({
            step,
            title: STEP_TITLE[step] ?? step,
            status,
            gate,
            missing: facts.done ? [] : facts.missing,
            ...(status === 'awaiting-approval' && decision?.comment !== undefined ? { comment: decision.comment } : {}),
        });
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
    };
}
const STEP_STATUS_LABEL = {
    done: '完成',
    active: '进行中',
    'awaiting-approval': '等你拍板',
    pending: '未开始',
};
const STEP_STATUS_COLOR = {
    done: '#2e9e5b',
    active: '#4a8fd4',
    'awaiting-approval': '#d4a017',
    pending: 'rgba(127,127,127,0.55)',
};
function PipelinePanel({ model, api }) {
    if (model.kind === 'no-session') {
        return React.createElement("div", { style: { padding: 24, fontSize: 13, opacity: 0.7 } }, "\u8FD8\u6CA1\u6709\u53EF\u7528\u7684\u4F1A\u8BDD\u3002\u5148\u65B0\u5EFA\u4E00\u4E2A\u4EE5\u9879\u76EE\u76EE\u5F55\u4E3A\u5DE5\u4F5C\u533A\u7684\u4F1A\u8BDD\u3002");
    }
    if (model.kind === 'no-project') {
        return (React.createElement("div", { style: { padding: 24, fontSize: 13, opacity: 0.7 } },
            "\u5F53\u524D\u4F1A\u8BDD\u7684\u5DE5\u4F5C\u533A\u91CC\u6CA1\u6709 ",
            React.createElement("code", null, ".mma/project.json"),
            "\u3002\u5148\u521D\u59CB\u5316\u9879\u76EE\u518D\u542F\u52A8\u6D41\u6C34\u7EBF\u3002",
            React.createElement("div", { style: { marginTop: 16 } },
                React.createElement(ActionButton, { label: "\u521D\u59CB\u5316\u9879\u76EE", primary: true, onClick: api.startInit }))));
    }
    const awaiting = model.steps.find((step) => step.status === 'awaiting-approval');
    return (React.createElement("div", { style: { padding: '12px 16px', fontSize: 13, maxWidth: 900 } },
        React.createElement("div", { style: { display: 'flex', alignItems: 'baseline', gap: 12, flexWrap: 'wrap', marginBottom: 12 } },
            React.createElement("h2", { style: { fontSize: 17, margin: 0 } }, model.title),
            React.createElement("span", { style: { border: '1px solid rgba(127,127,127,0.4)', borderRadius: 999, padding: '1px 9px', fontSize: 11 } }, model.template === 'contest' ? '竞赛流水线' : '科研流水线'),
            !model.started && React.createElement("span", { style: mutedStyle }, "\u672A\u542F\u52A8\uFF08\u9884\u89C8\uFF09")),
        !model.started && (React.createElement("div", { style: { ...cardStyle, borderColor: 'rgba(212,160,23,0.6)' } },
            React.createElement("p", { style: titleStyle }, "\u542F\u52A8\u5DE5\u4F5C\u6D41"),
            React.createElement("p", { style: { margin: '0 0 10px', fontSize: 12, opacity: 0.75 } }, "\u542F\u52A8\u540E\u6309\u6B65\u9AA4\u63A8\u8FDB\uFF0C\u5173\u952E\u5904\u505C\u4E0B\u6765\u7B49\u4F60\u62CD\u677F\uFF1B\u5BA1\u6279\u4E0E\u5BA1\u7A3F\u8F6E\u6B21\u4F1A\u8BB0\u5F55\u5728\u9879\u76EE\u91CC\u3002"),
            React.createElement(ActionButton, { label: "\u542F\u52A8\u5DE5\u4F5C\u6D41", primary: true, onClick: api.startWorkflow }))),
        awaiting !== undefined && (React.createElement("div", { style: { ...cardStyle, borderColor: 'rgba(212,160,23,0.6)', background: 'rgba(212,160,23,0.08)' } },
            React.createElement("p", { style: titleStyle },
                "\u7B49\u4F60\u62CD\u677F\uFF1A",
                awaiting.title),
            awaiting.comment !== undefined && (React.createElement("p", { style: { margin: '0 0 8px', fontSize: 12 } },
                "\u4E0A\u6B21\u4FEE\u6539\u610F\u89C1\uFF1A",
                awaiting.comment)),
            React.createElement("p", { style: { margin: '0 0 10px', fontSize: 12, opacity: 0.75 } }, "\u4EA7\u7269\u5DF2\u9F50\u5907\u3002\u786E\u8BA4\u901A\u8FC7\u5C31\u7EE7\u7EED\u4E0B\u4E00\u6B65\uFF1B\u8981\u6539\u5C31\u586B\u5199\u4FEE\u6539\u610F\u89C1\uFF0C\u9762\u677F\u4F1A\u8BB0\u5F55\u5E76\u91CD\u65B0\u7B49\u5F85\u786E\u8BA4\u3002"),
            React.createElement("div", { style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
                React.createElement(ActionButton, { label: "\u786E\u8BA4\u7EE7\u7EED", primary: true, onClick: () => api.approveGate(awaiting.step) }),
                React.createElement(ActionButton, { label: "\u63D0\u4EA4\u4FEE\u6539\u610F\u89C1", onClick: () => api.reviseGate(awaiting.step) })))),
        React.createElement("div", { style: cardStyle },
            React.createElement("p", { style: titleStyle }, "\u6B65\u9AA4\u65F6\u95F4\u7EBF"),
            model.steps.map((step, index) => (React.createElement("div", { key: step.step, style: { display: 'flex', gap: 10, padding: '6px 0', borderTop: index > 0 ? '1px solid rgba(127,127,127,0.15)' : 'none' } },
                React.createElement("span", { style: { width: 10, height: 10, borderRadius: 5, background: STEP_STATUS_COLOR[step.status], display: 'inline-block', marginTop: 4, flexShrink: 0 } }),
                React.createElement("div", { style: { flex: 1, minWidth: 0 } },
                    React.createElement("div", { style: { display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' } },
                        React.createElement("span", { style: { fontWeight: 600 } },
                            index + 1,
                            ". ",
                            step.title),
                        step.gate && React.createElement("span", { style: { fontSize: 10, border: '1px solid rgba(212,160,23,0.6)', borderRadius: 999, padding: '0 6px', color: '#d4a017' } }, "\u5BA1\u6279\u95E8"),
                        React.createElement("span", { style: { fontSize: 11, color: STEP_STATUS_COLOR[step.status] } }, STEP_STATUS_LABEL[step.status])),
                    step.missing.length > 0 && React.createElement("div", { style: { ...mutedStyle, marginTop: 2 } }, step.missing.join('；')),
                    step.comment !== undefined && React.createElement("div", { style: { fontSize: 12, marginTop: 2, color: '#d4a017' } },
                        "\u4FEE\u6539\u610F\u89C1\uFF1A",
                        step.comment))))),
            React.createElement("div", { style: { marginTop: 10 } },
                React.createElement(ActionButton, { label: "\u67E5\u770B\u7CBE\u786E\u8FDB\u5EA6", small: true, onClick: api.startCheck }))),
        React.createElement("div", { style: cardStyle },
            React.createElement("p", { style: titleStyle },
                "\u5BF9\u6297\u5BA1\u7A3F",
                model.rounds.length > 0 ? `（${model.rounds.length} 轮${model.reviewPassed ? '，已达标' : ''}）` : ''),
            model.rounds.length === 0 ? (React.createElement("p", { style: mutedStyle }, "\u8FD8\u6CA1\u6709\u5BA1\u7A3F\u8F6E\u6B21\u3002\u70B9\u4E0B\u65B9\u6309\u94AE\u76F4\u63A5\u8DD1\uFF1A\u5BBF\u4E3B\u5F53\u524D\u6A21\u578B\u51FA\u591A\u8DEF\u72EC\u7ACB\u8BC4\u5BA1\uFF0CArea Chair \u5408\u5E76\u6210\u5143\u5BA1\uFF0C\u6570\u503C\u7EF4\u5EA6\u53D6\u5747\u503C\u540E\u518D\u53CD\u601D\u7CBE\u70BC\u3002")) : (React.createElement("div", null,
                model.rounds.map((round, index) => {
                    const previous = model.rounds[index - 1];
                    const trend = previous === undefined ? '' : round.score > previous.score ? ' ▲' : round.score < previous.score ? ' ▼' : ' ─';
                    return (React.createElement("div", { key: round.round, style: { padding: '6px 0', borderTop: index > 0 ? '1px solid rgba(127,127,127,0.15)' : 'none' } },
                        React.createElement("div", { style: { ...rowStyle, fontSize: 12 } },
                            React.createElement("span", { style: monoStyle },
                                "\u7B2C ",
                                round.round,
                                " \u8F6E"),
                            React.createElement("span", { style: { fontWeight: 600 } },
                                round.score,
                                " \u5206",
                                trend),
                            round.decision !== undefined && (React.createElement("span", { style: { color: round.decision === 'accept' ? '#2e9e5b' : '#c25e5e', fontWeight: 600 } }, round.decision === 'accept' ? 'Accept' : 'Reject')),
                            round.ethicalConcerns === true && React.createElement("span", { style: { color: '#c25e5e' } }, "\u4F26\u7406\u6807\u8BB0"),
                            React.createElement("span", { style: mutedStyle },
                                "\u8BC4\u5BA1 ",
                                round.reviewer,
                                " / \u6267\u884C ",
                                round.executor)),
                        round.dims !== undefined && (React.createElement("div", { style: { ...rowStyle, fontSize: 11, ...mutedStyle, marginTop: 2 } },
                            React.createElement("span", null,
                                "\u53EF\u9760 ",
                                round.dims.soundness,
                                "/4"),
                            React.createElement("span", null,
                                "\u5448\u73B0 ",
                                round.dims.presentation,
                                "/4"),
                            React.createElement("span", null,
                                "\u8D21\u732E ",
                                round.dims.contribution,
                                "/4"),
                            React.createElement("span", null,
                                "\u539F\u521B ",
                                round.dims.originality,
                                "/4"),
                            React.createElement("span", null,
                                "\u603B\u8BC4 ",
                                round.dims.overall,
                                "/10"),
                            round.reflections !== undefined && React.createElement("span", null,
                                "\u53CD\u601D ",
                                round.reflections,
                                " \u8F6E"),
                            round.spread !== undefined && React.createElement("span", { style: { color: round.spread >= 3 ? '#c25e5e' : undefined } },
                                "\u5BA1\u7A3F\u5206\u6B67 \u00B1",
                                round.spread)))));
                }),
                React.createElement("p", { style: { ...mutedStyle, fontSize: 11, marginTop: 6 } },
                    "\u8FBE\u6807\u7EBF\u53D6\u5BBF\u4E3B\u751F\u6548\u914D\u7F6E\uFF08\u9762\u677F\u663E\u793A\u6309 ",
                    api.passScore(),
                    " \u5206\uFF09\uFF1B\u7CBE\u786E\u5224\u5B9A\u4EE5 mma_review \u4E3A\u51C6\u3002"))),
            React.createElement("div", { style: { marginTop: 10, display: 'flex', gap: 8, flexWrap: 'wrap' } },
                React.createElement(ActionButton, { label: "\u53D1\u8D77\u4E0B\u4E00\u8F6E\u5BA1\u7A3F", primary: true, onClick: api.startReview }),
                model.rounds.length > 0 && React.createElement(ActionButton, { label: "\u751F\u6210\u4FEE\u6539\u6E05\u5355", onClick: api.makeFixTasks })))));
}
const FIGURE_IMAGE_EXT = /\.(png|jpe?g|gif|webp|svg)$/i;
const FIGURE_BUDGET = 100;
async function listFigures(gateway, sessionId, project, signal) {
    const dir = project.dirs?.figures ?? 'figures';
    const items = [];
    let budget = FIGURE_BUDGET;
    const walk = async (path, depth) => {
        if (depth > 2 || budget <= 0)
            return;
        const listing = await settle(() => gateway.list(sessionId, path, signal));
        for (const entry of listing?.entries ?? []) {
            if (budget <= 0)
                return;
            const name = typeof entry?.name === 'string' ? entry.name : '';
            if (name.length === 0)
                continue;
            const childPath = path.length > 0 ? `${path}/${name}` : name;
            if (entry?.type === 'directory') {
                budget -= 1;
                await walk(childPath, depth + 1);
            }
            else {
                budget -= 1;
                const kind = FIGURE_IMAGE_EXT.test(name) ? 'image' : /\.pdf$/i.test(name) ? 'pdf' : 'other';
                items.push({ path: childPath, kind });
            }
        }
    };
    await walk(dir, 1);
    items.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    return items;
}
/** 缩略图卡片：自己加载图片二进制，卸载时释放 blob URL。 */
function FigureCard({ item, api, onOpen, onAskAi, onReplan }) {
    const [url, setUrl] = React.useState(null);
    const [failed, setFailed] = React.useState(false);
    React.useEffect(() => {
        if (item.kind !== 'image')
            return undefined;
        let alive = true;
        let created = null;
        api
            .readBinary(item.path, 8 * 1024 * 1024)
            .then((result) => {
            if (!alive)
                return;
            if (result === null || result.data.byteLength === 0) {
                setFailed(true);
                return;
            }
            created = URL.createObjectURL(new Blob([result.data], { type: 'image/png' }));
            setUrl(created);
        })
            .catch(() => alive && setFailed(true));
        return () => {
            alive = false;
            if (created !== null)
                URL.revokeObjectURL(created);
        };
    }, [api, item.path, item.kind]);
    return (React.createElement("div", { style: { border: '1px solid rgba(127,127,127,0.3)', borderRadius: 10, overflow: 'hidden', display: 'flex', flexDirection: 'column' } },
        React.createElement("div", { onClick: () => url !== null && onOpen(item, url), style: { height: 140, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(127,127,127,0.08)', cursor: url !== null ? 'zoom-in' : 'default', overflow: 'hidden' }, title: item.path },
            item.kind === 'image' && url !== null && React.createElement("img", { src: url, alt: basename(item.path), style: { maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' } }),
            item.kind === 'image' && url === null && React.createElement("span", { style: mutedStyle }, failed ? '读取失败' : '加载中…'),
            item.kind === 'pdf' && React.createElement("span", { style: { fontSize: 12, opacity: 0.7 } }, "PDF \u56FE"),
            item.kind === 'other' && React.createElement("span", { style: mutedStyle }, basename(item.path))),
        React.createElement("div", { style: { padding: '6px 8px', display: 'flex', flexDirection: 'column', gap: 6 } },
            React.createElement("span", { style: { ...monoStyle, fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, title: item.path }, basename(item.path)),
            React.createElement("div", { style: { display: 'flex', gap: 4, flexWrap: 'wrap' } },
                item.kind === 'image' && React.createElement(ActionButton, { label: "\u6362\u753B\u6CD5", primary: true, small: true, onClick: () => onReplan(item.path) }),
                React.createElement(ActionButton, { label: "\u8BA9 AI \u89E3\u91CA", small: true, onClick: () => onAskAi(item.path) })))));
}
function FiguresPanel({ explorer, load, onAskAi, onReplan }) {
    const [items, setItems] = React.useState(null);
    const [lightbox, setLightbox] = React.useState(null);
    const [scale, setScale] = React.useState(1);
    const [tick, setTick] = React.useState(0);
    React.useEffect(() => {
        let alive = true;
        load()
            .then((result) => alive && setItems(result?.items ?? []))
            .catch(() => alive && setItems([]));
        return () => {
            alive = false;
        };
    }, [load, tick]);
    const images = items?.filter((item) => item.kind === 'image') ?? [];
    const others = items?.filter((item) => item.kind !== 'image') ?? [];
    return (React.createElement("div", { style: { flex: 1, overflowY: 'auto', padding: '12px 16px' } },
        React.createElement("div", { style: { display: 'flex', alignItems: 'baseline', gap: 12, marginBottom: 12 } },
            React.createElement("span", { style: { fontSize: 14, fontWeight: 600 } }, "\u56FE\u8868\u5E93"),
            React.createElement("span", { style: mutedStyle }, items === null ? '读取中…' : `${images.length} 张图`),
            React.createElement("span", { style: { flex: 1 } }),
            React.createElement("span", { onClick: () => setTick((value) => value + 1), style: { ...mutedStyle, cursor: 'pointer' } }, "\u5237\u65B0")),
        items !== null && images.length === 0 && others.length === 0 && (React.createElement("p", { style: mutedStyle }, "figures/ \u4E0B\u8FD8\u6CA1\u6709\u56FE\u3002\u7F16\u7801\u9636\u6BB5\u4EA7\u51FA\u7684\u56FE\u4F1A\u96C6\u4E2D\u663E\u793A\u5728\u8FD9\u91CC\u3002")),
        React.createElement("div", { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: 12 } }, images.map((item) => (React.createElement(FigureCard, { key: item.path, item: item, api: explorer, onOpen: (opened, url) => { setLightbox({ item: opened, url }); setScale(1); }, onAskAi: onAskAi, onReplan: onReplan })))),
        others.length > 0 && (React.createElement("div", { style: { marginTop: 16 } },
            React.createElement("p", { style: titleStyle }, "\u77E2\u91CF\u56FE\u4E0E\u5176\u4ED6\u6587\u4EF6"),
            others.map((item) => (React.createElement("div", { key: item.path, style: { ...rowStyle, fontSize: 12 } },
                React.createElement("span", { style: monoStyle }, item.path),
                React.createElement(ActionButton, { label: "\u8BA9 AI \u89E3\u91CA", small: true, onClick: () => onAskAi(item.path) })))))),
        lightbox !== null && (React.createElement("div", { onClick: () => setLightbox(null), style: { position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.6)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 16 } },
            React.createElement("div", { onClick: (event) => event.stopPropagation(), style: { display: 'flex', flexDirection: 'column', gap: 10, maxWidth: '90%', maxHeight: '90%' } },
                React.createElement("div", { style: { display: 'flex', alignItems: 'center', gap: 8, color: '#fff', flexWrap: 'wrap' } },
                    React.createElement("span", { style: monoStyle }, lightbox.item.path),
                    React.createElement("span", { style: { flex: 1 } }),
                    React.createElement(ActionButton, { label: "\u2212", small: true, onClick: () => setScale((value) => Math.max(0.25, value - 0.25)) }),
                    React.createElement("span", { style: { fontSize: 11 } },
                        Math.round(scale * 100),
                        "%"),
                    React.createElement(ActionButton, { label: "\uFF0B", small: true, onClick: () => setScale((value) => Math.min(4, value + 0.25)) }),
                    React.createElement(ActionButton, { label: "\u6362\u753B\u6CD5", primary: true, small: true, onClick: () => onReplan(lightbox.item.path) }),
                    React.createElement(ActionButton, { label: "\u5173\u95ED", small: true, onClick: () => setLightbox(null) })),
                React.createElement("div", { style: { overflow: 'auto', display: 'flex', justifyContent: 'center' } },
                    React.createElement("img", { src: lightbox.url, alt: basename(lightbox.item.path), style: { width: `${100 * scale}%`, maxWidth: 'none', borderRadius: 6 } })))))));
}
exports.TRACK_LABEL = { contest: '数模竞赛', research: '科研论文' };
/**
 * 视图集合按赛道分：想法与实验两页只有科研侧有对应工具链
 * （mma_generateIdeas / mma_planExperiments 依赖 .mma/ideas.json），
 * 竞赛项目给这两个入口只会在页面上报「未初始化」，不如不给。
 */
exports.VIEWS_BY_TRACK = {
    // 译文页（RetainPDF）两个赛道都有：竞赛读英文赛题、科研读英文文献，是同一件事。
    contest: ['files', 'pipeline', 'figures', 'retain', 'overview'],
    research: ['files', 'pipeline', 'research', 'lab', 'figures', 'retain', 'overview'],
};
/** 项目 kind → 赛道。缺省按科研，与宿主 defaultTemplate 同口径。 */
function trackOfKind(kind) {
    return kind === 'contest' ? 'contest' : 'research';
}
/** 赛道 → 初始化时预选的项目 kind（科研侧的 kind 叫 paper，不是 research）。 */
function kindOfTrack(track) {
    return track === 'contest' ? 'contest' : 'paper';
}
function viewsForTrack(track) {
    return exports.VIEWS_BY_TRACK[track];
}
/** 赛道选择记在 localStorage：下次打开还停在你上次用的那条链上。 */
const TRACK_STORAGE_KEY = 'mathmodel.track';
/**
 * 你显式选过的赛道；从没选过返回 null。
 * 与「默认竞赛」分开，是为了让初始化表单能区分「你选了竞赛」和「你还没选」——
 * 后者应该让探测出来的 kind 建议说话，前者不该被探测结果覆盖。
 */
function readStoredTrack() {
    try {
        const raw = window.localStorage.getItem(TRACK_STORAGE_KEY);
        return raw === 'contest' || raw === 'research' ? raw : null;
    }
    catch {
        // 隐私模式或沙箱里 localStorage 可能直接抛错：记住偏好是加分项，不该拦住建面板。
        return null;
    }
}
function storeTrack(track) {
    try {
        window.localStorage.setItem(TRACK_STORAGE_KEY, track);
    }
    catch {
        // 同上：写不进去就只是不记住。
    }
}
function toIdeaRow(raw) {
    const name = typeof raw.name === 'string' ? raw.name : '';
    const title = typeof raw.title === 'string' ? raw.title : '';
    if (name.length === 0 || title.length === 0)
        return null;
    const numeric = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : 5);
    return {
        name,
        title,
        experiment: typeof raw.experiment === 'string' ? raw.experiment : '',
        interestingness: numeric(raw.interestingness),
        feasibility: numeric(raw.feasibility),
        novelty: numeric(raw.novelty),
        ...(typeof raw.novel === 'boolean' ? { novel: raw.novel } : {}),
        evidence: Array.isArray(raw.evidence) ? raw.evidence.filter((key) => typeof key === 'string') : [],
        ...(typeof raw.reflections === 'number' ? { reflections: raw.reflections } : {}),
    };
}
async function loadResearchModel(call) {
    const board = await call('ideaBoard', []);
    const ideas = (board?.archive?.ideas ?? []).map(toIdeaRow).filter((row) => row !== null);
    return {
        kind: 'ok',
        sessionId: '',
        ideas: ideas.sort((a, b) => b.interestingness + b.feasibility + b.novelty - (a.interestingness + a.feasibility + a.novelty)),
        direction: typeof board?.archive?.direction === 'string' ? board.archive.direction : '',
        report: typeof board?.report === 'string' ? board.report : 'reports/IDEA_REPORT.md',
        hasReport: board?.hasReport === true,
        libraryTotal: 0,
    };
}
function toRunRow(raw) {
    if (typeof raw !== 'object' || raw === null)
        return null;
    const record = raw;
    if (typeof record.run !== 'number')
        return null;
    const status = record.status === 'passed' || record.status === 'timeout' ? record.status : 'failed';
    return {
        run: record.run,
        status,
        exitCode: typeof record.exitCode === 'number' ? record.exitCode : null,
        durationMs: typeof record.durationMs === 'number' ? record.durationMs : 0,
        recordedKeys: Array.isArray(record.recordedKeys) ? record.recordedKeys.filter((key) => typeof key === 'string') : [],
        ...(typeof record.change === 'string' ? { change: record.change } : {}),
        command: typeof record.command === 'string' ? record.command : '',
        outDir: typeof record.outDir === 'string' ? record.outDir : '',
        stderrTail: typeof record.stderrTail === 'string' ? record.stderrTail : '',
        stdoutTail: typeof record.stdoutTail === 'string' ? record.stdoutTail : '',
    };
}
async function loadLabModel(call) {
    const board = await call('experimentBoard', []);
    const state = board?.state ?? null;
    const runs = Array.isArray(state?.runs) ? state.runs.map(toRunRow).filter((row) => row !== null) : [];
    const ideas = (board?.ideas ?? [])
        .map((idea) => (typeof idea?.name === 'string' ? { name: idea.name, title: typeof idea.title === 'string' ? idea.title : idea.name } : null))
        .filter((idea) => idea !== null);
    return {
        kind: 'ok',
        sessionId: '',
        title: typeof board?.project?.title === 'string' ? board.project.title : '未命名项目',
        ...(typeof state?.idea === 'string' ? { idea: state.idea } : {}),
        script: typeof state?.script === 'string' ? state.script : '',
        plan: Array.isArray(state?.plan) ? state.plan.filter((item) => typeof item === 'string') : [],
        runs,
        completed: state?.completed === true,
        consecutiveFailures: typeof state?.consecutiveFailures === 'number' ? state.consecutiveFailures : 0,
        maxRuns: typeof board?.limits?.maxRuns === 'number' ? board.limits.maxRuns : 5,
        maxIters: typeof board?.limits?.maxIters === 'number' ? board.limits.maxIters : 4,
        registryTotal: typeof board?.registryTotal === 'number' ? board.registryTotal : 0,
        ideas,
    };
}
const SCORE_COLOR = (value) => (value >= 8 ? '#2e9e5b' : value >= 5 ? '#d4a017' : '#c25e5e');
const VERDICT_LABEL = { novel: '新颖', clash: '撞车', unknown: '未判定' };
function verdictOf(idea) {
    return idea.novel === true ? 'novel' : idea.novel === false ? 'clash' : 'unknown';
}
/** 研究页：想法生成、精炼、删除，逐条新颖性判定，以及文献检索入口。全部按钮直连宿主，不需要和 AI 对话。 */
function ResearchPanel({ model, api }) {
    const [reportText, setReportText] = React.useState(null);
    if (model.kind === 'no-session') {
        return React.createElement("div", { style: { padding: 24, fontSize: 13, opacity: 0.7 } }, "\u8FD8\u6CA1\u6709\u53EF\u7528\u7684\u4F1A\u8BDD\u3002\u5148\u65B0\u5EFA\u4E00\u4E2A\u4EE5\u9879\u76EE\u76EE\u5F55\u4E3A\u5DE5\u4F5C\u533A\u7684\u4F1A\u8BDD\u3002");
    }
    if (model.kind === 'no-project') {
        return (React.createElement("div", { style: { padding: 24, fontSize: 13, opacity: 0.7 } },
            "\u5F53\u524D\u5DE5\u4F5C\u533A\u8FD8\u6CA1\u6709\u521D\u59CB\u5316\u9879\u76EE\u3002\u521D\u59CB\u5316\u540E\u5373\u53EF\u5728\u6B64\u751F\u6210\u60F3\u6CD5\u4E0E\u9A8C\u8BC1\u65B0\u9896\u6027\u3002",
            React.createElement("div", { style: { marginTop: 16 } },
                React.createElement(ActionButton, { label: "\u521D\u59CB\u5316\u9879\u76EE", primary: true, onClick: () => void api.startInit() }))));
    }
    const pending = model.ideas.filter((idea) => idea.novel === undefined).length;
    return (React.createElement("div", { style: { padding: '12px 16px', fontSize: 13, maxWidth: 900 } },
        React.createElement("div", { style: cardStyle },
            React.createElement("p", { style: titleStyle }, "\u60F3\u6CD5\u751F\u6210"),
            React.createElement("p", { style: { ...mutedStyle, margin: '0 0 10px' } },
                "\u5BBF\u4E3B\u5F53\u524D\u6A21\u578B\u51FA\u9898\u5E76\u505A\u591A\u8F6E\u53CD\u601D\uFF1B\u5DF2\u6709\u60F3\u6CD5\u4F1A\u6574\u4F53\u56DE\u5582\uFF0C\u6240\u4EE5\u91CD\u590D\u70B9\u4E0D\u4F1A\u51FA\u91CD\u590D\u9898\u3002\u4EA7\u7269\u5199\u8FDB ",
                React.createElement("code", null, ".mma/ideas.json"),
                " \u4E0E ",
                React.createElement("code", null, model.report),
                "\u3002"),
            React.createElement("div", { style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
                React.createElement(ActionButton, { label: "\u751F\u6210\u60F3\u6CD5", primary: true, onClick: api.generateIdeas }),
                React.createElement(ActionButton, { label: "\u68C0\u7D22\u6587\u732E\u5165\u5E93", onClick: api.searchLibrary }),
                model.hasReport && (React.createElement(ActionButton, { label: reportText === null ? '看 IDEA_REPORT' : '收起报告', onClick: () => {
                        if (reportText !== null) {
                            setReportText(null);
                            return;
                        }
                        void api.explorer.readWholeText(model.report).then((text) => setReportText(text ?? '（读不到报告文件）'));
                    } }))),
            model.direction.length > 0 && React.createElement("div", { style: { ...mutedStyle, marginTop: 8 } },
                "\u4E0A\u8F6E\u7814\u7A76\u65B9\u5411\uFF1A",
                model.direction),
            reportText !== null && React.createElement("pre", { style: logStyle }, reportText)),
        React.createElement("div", { style: cardStyle },
            React.createElement("p", { style: titleStyle },
                "\u60F3\u6CD5\u6E05\u5355\uFF08",
                model.ideas.length,
                " \u6761",
                pending > 0 ? `，${pending} 条待判定` : '',
                "\uFF09"),
            model.ideas.length === 0 ? (React.createElement("p", { style: mutedStyle }, "\u8FD8\u6CA1\u6709\u60F3\u6CD5\u3002\u70B9\u4E0A\u65B9\u300C\u751F\u6210\u60F3\u6CD5\u300D\uFF0C\u6216\u6309 guides/ideation.md \u7684\u4E09\u6761\u7EA6\u675F\u624B\u5DE5\u767B\u8BB0\u4E00\u6761\u3002")) : (React.createElement("div", { style: { maxHeight: 520, overflowY: 'auto' } }, model.ideas.map((idea, index) => {
                const verdict = verdictOf(idea);
                const total = idea.interestingness + idea.feasibility + idea.novelty;
                return (React.createElement("div", { key: idea.name, style: { padding: '8px 0', borderTop: index > 0 ? '1px solid rgba(127,127,127,0.15)' : 'none' } },
                    React.createElement("div", { style: { display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' } },
                        React.createElement("span", { style: { fontWeight: 600 } },
                            index + 1,
                            ". ",
                            idea.title),
                        React.createElement("span", { style: { ...monoStyle, opacity: 0.55 } }, idea.name),
                        React.createElement("span", { style: { fontSize: 11, border: '1px solid rgba(127,127,127,0.4)', borderRadius: 999, padding: '0 7px', color: verdict === 'clash' ? '#c25e5e' : verdict === 'novel' ? '#2e9e5b' : undefined } }, VERDICT_LABEL[verdict]),
                        React.createElement("span", { style: { ...mutedStyle, marginLeft: 'auto' } },
                            "\u603B\u5206 ",
                            total)),
                    React.createElement("div", { style: { ...rowStyle, marginTop: 4, fontSize: 12 } },
                        React.createElement("span", { title: "\u91CD\u8981\u6027", style: { color: SCORE_COLOR(idea.interestingness) } },
                            "\u91CD\u8981 ",
                            idea.interestingness),
                        React.createElement("span", { title: "\u53EF\u884C\u6027", style: { color: SCORE_COLOR(idea.feasibility) } },
                            "\u53EF\u884C ",
                            idea.feasibility),
                        React.createElement("span", { title: "\u65B0\u9896\u6027", style: { color: SCORE_COLOR(idea.novelty) } },
                            "\u65B0\u9896 ",
                            idea.novelty),
                        idea.reflections !== undefined && React.createElement("span", { style: mutedStyle },
                            "\u53CD\u601D ",
                            idea.reflections,
                            " \u8F6E"),
                        idea.evidence.length > 0 && React.createElement("span", { style: mutedStyle },
                            "\u4F9D\u636E ",
                            idea.evidence.length,
                            " \u7BC7")),
                    idea.experiment.length > 0 && (React.createElement("div", { style: { fontSize: 12, opacity: 0.72, marginTop: 4, lineHeight: 1.5, maxHeight: 60, overflow: 'hidden' } }, idea.experiment)),
                    React.createElement("div", { style: { display: 'flex', gap: 6, marginTop: 6, flexWrap: 'wrap' } },
                        React.createElement(ActionButton, { label: "\u65B0\u9896\u6027\u9A8C\u8BC1", small: true, primary: true, onClick: () => api.checkNovelty(idea.name) }),
                        React.createElement(ActionButton, { label: "\u7CBE\u70BC", small: true, onClick: () => api.refineIdea(idea.name) }),
                        React.createElement(ActionButton, { label: "\u8BBE\u4E3A\u5B9E\u9A8C\u76EE\u6807", small: true, onClick: () => api.bindIdea(idea.name) }),
                        React.createElement(ActionButton, { label: "\u5220\u9664", small: true, onClick: () => api.removeIdea(idea.name) }))));
            }))))));
}
const RUN_STATUS_LABEL = { passed: '通过', failed: '失败', timeout: '超时' };
const RUN_STATUS_COLOR = { passed: '#2e9e5b', failed: '#c25e5e', timeout: '#d4a017' };
/** 实验页：一键推进「改码 → 沙箱运行 → 收结果 → 写报告」，带每轮日志与失败现场。 */
function LabPanel({ model, api }) {
    const [openRun, setOpenRun] = React.useState(null);
    if (model.kind === 'no-session') {
        return React.createElement("div", { style: { padding: 24, fontSize: 13, opacity: 0.7 } }, "\u8FD8\u6CA1\u6709\u53EF\u7528\u7684\u4F1A\u8BDD\u3002\u5148\u65B0\u5EFA\u4E00\u4E2A\u4EE5\u9879\u76EE\u76EE\u5F55\u4E3A\u5DE5\u4F5C\u533A\u7684\u4F1A\u8BDD\u3002");
    }
    if (model.kind === 'no-project') {
        return (React.createElement("div", { style: { padding: 24, fontSize: 13, opacity: 0.7 } },
            "\u5F53\u524D\u5DE5\u4F5C\u533A\u8FD8\u6CA1\u6709\u521D\u59CB\u5316\u9879\u76EE\uFF0C\u4E5F\u5C31\u6CA1\u6709\u5B9E\u9A8C\u6863\u6848\u3002",
            React.createElement("div", { style: { marginTop: 16 } },
                React.createElement(ActionButton, { label: "\u521D\u59CB\u5316\u9879\u76EE", primary: true, onClick: () => void api.startInit() }))));
    }
    const passed = model.runs.filter((run) => run.status === 'passed').length;
    const blocked = model.consecutiveFailures >= model.maxIters;
    return (React.createElement("div", { style: { padding: '12px 16px', fontSize: 13, maxWidth: 900 } },
        React.createElement("div", { style: { ...cardStyle, borderColor: blocked ? 'rgba(194,94,94,0.6)' : undefined } },
            React.createElement("p", { style: titleStyle }, "\u5B9E\u9A8C\u95ED\u73AF"),
            React.createElement("div", { style: { ...rowStyle, ...mutedStyle } },
                React.createElement("span", null,
                    "\u811A\u672C ",
                    React.createElement("code", null, model.script || '未指定')),
                React.createElement("span", null, "\u00B7"),
                React.createElement("span", null,
                    model.runs.length,
                    "/",
                    model.maxRuns,
                    " \u6B21\u8FD0\u884C\uFF08",
                    passed,
                    " \u901A\u8FC7\uFF09"),
                React.createElement("span", null, "\u00B7"),
                React.createElement("span", null,
                    "\u767B\u8BB0\u6307\u6807 ",
                    model.registryTotal,
                    " \u4E2A"),
                model.idea !== undefined && React.createElement("span", null,
                    "\u00B7 \u7ED1\u5B9A\u60F3\u6CD5 ",
                    React.createElement("code", null, model.idea))),
            model.script.length === 0 ? (React.createElement("p", { style: { ...mutedStyle, marginTop: 8 } },
                React.createElement("code", null, model.title),
                " \u7684\u4EE3\u7801\u76EE\u5F55\u91CC\u6CA1\u6709\u53EF\u8FD0\u884C\u7684\u5B9E\u9A8C\u811A\u672C\u3002\u5148\u653E\u4E00\u4E2A\u8FDB ",
                React.createElement("code", null, "code/"),
                "\uFF0C\u6216\u5728\u300C\u89C4\u5212\u5B9E\u9A8C\u300D\u91CC\u624B\u52A8\u6307\u5B9A\u3002")) : blocked ? (React.createElement("p", { style: { color: '#c25e5e', fontSize: 12, marginTop: 8 } },
                "\u5DF2\u8FDE\u7EED\u5931\u8D25 ",
                model.consecutiveFailures,
                " \u6B21\uFF0C\u505C\u5728\u4EBA\u5DE5\u4ECB\u5165\u70B9\u3002\u5C55\u5F00\u6700\u540E\u4E00\u6B21\u8FD0\u884C\u7684 stderr \u770B\u73B0\u573A\uFF0C\u6539\u5B8C\u811A\u672C\u518D\u5F3A\u5236\u7EED\u8DD1\u3002")) : null,
            React.createElement("div", { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 } },
                React.createElement(ActionButton, { label: "\u8DD1\u4E0B\u4E00\u6B65", primary: true, onClick: () => api.stepExperiment() }),
                React.createElement(ActionButton, { label: "\u89C4\u5212\u5B9E\u9A8C", onClick: api.planExperiments }),
                model.runs.length > 0 && React.createElement(ActionButton, { label: "\u751F\u6210\u8BBA\u6587\u7D20\u6750", onClick: api.experimentNotes }),
                model.completed && React.createElement(ActionButton, { label: "\u91CD\u65B0\u5F00\u542F", onClick: api.reopenExperiment }),
                blocked && React.createElement(ActionButton, { label: "\u5F3A\u5236\u518D\u8DD1\u4E00\u6B21", onClick: () => api.stepExperiment({ force: true }) }))),
        model.plan.length > 0 && (React.createElement("div", { style: cardStyle },
            React.createElement("p", { style: titleStyle }, "\u5B9E\u9A8C\u8BA1\u5212"),
            model.plan.map((item, index) => (React.createElement("div", { key: `${index}-${item.slice(0, 12)}`, style: { ...rowStyle, fontSize: 12 } },
                React.createElement("span", { style: { ...monoStyle, opacity: 0.55 } }, String(index + 1).padStart(2, '0')),
                React.createElement("span", { style: { flex: 1, minWidth: 0 } }, item),
                index < model.runs.length && React.createElement("span", { style: { color: '#2e9e5b', fontSize: 11 } }, "\u5DF2\u8DD1")))))),
        React.createElement("div", { style: cardStyle },
            React.createElement("p", { style: titleStyle },
                "\u8FD0\u884C\u8BB0\u5F55\uFF08",
                model.runs.length,
                "\uFF09"),
            model.runs.length === 0 ? (React.createElement("p", { style: mutedStyle },
                "\u8FD8\u6CA1\u6709\u8FD0\u884C\u3002\u547D\u4EE4\u56FA\u5B9A\u4E3A ",
                React.createElement("code", null,
                    "python ",
                    model.script || 'code/experiment.py',
                    " --out_dir=results/run_N"),
                "\uFF0C\u53EA\u5141\u8BB8\u5199\u9879\u76EE\u76EE\u5F55\u3002")) : ([...model.runs].reverse().map((run) => (React.createElement("div", { key: run.run, style: { padding: '6px 0', borderTop: '1px solid rgba(127,127,127,0.15)' } },
                React.createElement("div", { style: { ...rowStyle, cursor: 'pointer' }, onClick: () => setOpenRun(openRun === run.run ? null : run.run) },
                    React.createElement("span", { style: { ...monoStyle, opacity: 0.6 } },
                        "#",
                        run.run),
                    React.createElement("span", { style: { color: RUN_STATUS_COLOR[run.status], fontWeight: 600 } }, RUN_STATUS_LABEL[run.status]),
                    React.createElement("span", { style: mutedStyle },
                        (run.durationMs / 1000).toFixed(1),
                        "s \u00B7 exit ",
                        String(run.exitCode)),
                    React.createElement("span", { style: { ...mutedStyle, flex: 1, minWidth: 0 } }, run.change ?? ''),
                    React.createElement("span", { style: { ...monoStyle, fontSize: 11, opacity: 0.6 } },
                        run.recordedKeys.length,
                        " \u6307\u6807 \u00B7 ",
                        openRun === run.run ? '收起' : '日志')),
                run.recordedKeys.length > 0 && (React.createElement("div", { style: { ...mutedStyle, ...monoStyle, fontSize: 11, marginTop: 2 } }, run.recordedKeys.join('、'))),
                openRun === run.run && (React.createElement("div", { style: { marginTop: 6 } },
                    React.createElement("div", { style: { ...monoStyle, fontSize: 11, opacity: 0.7 } },
                        "$ ",
                        run.command),
                    run.stdoutTail.length > 0 && React.createElement("pre", { style: logStyle }, run.stdoutTail),
                    run.stderrTail.length > 0 && React.createElement("pre", { style: { ...logStyle, color: '#c25e5e' } }, run.stderrTail),
                    run.stdoutTail.length === 0 && run.stderrTail.length === 0 && React.createElement("div", { style: mutedStyle }, "\u6CA1\u6709\u6355\u83B7\u5230\u8F93\u51FA\u3002"))))))))));
}
const logStyle = {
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
};
exports.RETAIN_MODE_LABEL = { bilingual: '对照', translated: '译文', source: '原文' };
/**
 * 两列对照的最低容器宽度。
 *
 * 每列至少要放得下 ~230px 正文再留间隙，低于这个就退回单列——右栏多数时候只有
 * 几百像素，硬分两列会把中英都挤成一条细缝，比单列更难读。
 * 文件页那边的并排阈值是 520（树可以很窄、预览要宽），两者用途不同，别混用。
 */
exports.RETAIN_TWO_COLUMN_MIN = 620;
function retainTwoColumn(width) {
    return width >= exports.RETAIN_TWO_COLUMN_MIN;
}
/** base64 → 字节。btoa/atob 在二进制上有坑，用 Uint8Array 手动解码。 */
function decodeBase64(input) {
    const binary = atob(input);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1)
        bytes[i] = binary.charCodeAt(i);
    return bytes;
}
/**
 * 译文页：列出 RetainPDF 里所有已翻译的书，点开后在面板里读。
 *
 * 数据面全部是盘上的产物，所以这个页在 RetainPDF 没运行时照样能用：
 *   rendered/*-translated.pdf    译文 PDF（排版成品）
 *   source/*.pdf                 原文 PDF
 *   translated/page-NNN-*.json   逐段双语（每段同时带原文与译文）
 *
 * 阅读态给三个视图，对应 RetainPDF 自己那三颗胶囊：
 *   对照 —— 段落级双语，从 page JSON 渲染。这是右栏里最好用的一种：
 *           中英按段对齐、可选中、能调字号，还不用同时装两个 PDF 阅读器；
 *   译文 —— 直接把译文 PDF 嵌进来（看排版、图表、公式最终长什么样）；
 *   原文 —— 同上，看英文原版。
 */
/** 字号档位：右栏宽窄差别大，三档比滑块省事，也记得住。 */
const RETAIN_FONT_KEY = 'dsh-mathmodel:retain-font-scale';
exports.RETAIN_FONT_FACTOR = { s: 0.88, m: 1, l: 1.16 };
const RETAIN_FONT_LABEL = { s: '小', m: '中', l: '大' };
function readFontScale() {
    try {
        const raw = window.localStorage.getItem(RETAIN_FONT_KEY);
        return raw === 's' || raw === 'm' || raw === 'l' ? raw : 'm';
    }
    catch {
        return 'm';
    }
}
function writeFontScale(scale) {
    try {
        window.localStorage.setItem(RETAIN_FONT_KEY, scale);
    }
    catch {
        // 隐私模式下 localStorage 会抛；记不住就算了，不该影响阅读。
    }
}
/** 段落样式：按 RetainPDF 判出的语义角色分档，而不是一律同样字号。 */
function retainBlockStyle(role, factor) {
    const base = { margin: 0, lineHeight: 1.72, wordBreak: 'break-word' };
    switch (role) {
        case 'title':
            return { ...base, fontSize: 16 * factor, fontWeight: 700, lineHeight: 1.5, marginTop: 4 };
        case 'heading':
            return { ...base, fontSize: 14 * factor, fontWeight: 650, lineHeight: 1.55, marginTop: 10 };
        case 'caption':
            return { ...base, fontSize: 11.5 * factor, opacity: 0.82 };
        case 'footnote':
            return { ...base, fontSize: 10.5 * factor, opacity: 0.7 };
        case 'formula':
            return {
                ...base,
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                fontSize: 11 * factor,
                lineHeight: 1.6,
                whiteSpace: 'pre-wrap',
                padding: '6px 8px',
                borderRadius: 6,
                background: 'rgba(127,127,127,0.08)',
                overflowX: 'auto',
            };
        default:
            return { ...base, fontSize: 12.5 * factor };
    }
}
/**
 * 一段双语。
 *
 * 宽的时候原文与译文左右两列——这才是「对照」的用处：同一段话一眼扫过去。
 * 窄的时候译文在上、原文在下（灰色小字）：右栏多数时候就是几百像素，两列会把
 * 两边都挤成一条细缝。
 *
 * 公式块 RetainPDF 判定不翻译（kept），只显示一份，不加重复的空行。
 */
function RetainBlockView({ block, factor, twoColumn }) {
    const style = retainBlockStyle(block.role, factor);
    const keptOnly = block.kept || block.translated.trim().length === 0;
    // 原文用同档字号但压暗；两列时贴在左列，单列时垫在译文下面。
    const sourceStyle = {
        ...style,
        opacity: 0.55,
        fontSize: block.role === 'formula' ? undefined : `${(Number.parseFloat(String(style.fontSize ?? 12.5)) * 0.94).toFixed(1)}px`,
    };
    if (keptOnly) {
        return (React.createElement("div", { style: { margin: '6px 0' } },
            React.createElement("div", { style: style }, block.source)));
    }
    if (twoColumn) {
        return (React.createElement("div", { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14, margin: '7px 0', alignItems: 'start' } },
            React.createElement("div", { style: sourceStyle }, block.source),
            React.createElement("div", { style: style }, block.translated)));
    }
    return (React.createElement("div", { style: { margin: '7px 0' } },
        React.createElement("div", { style: style }, block.translated),
        React.createElement("div", { style: { ...sourceStyle, fontSize: 11 * factor, marginTop: 3, opacity: 0.45 } }, block.source)));
}
/** 阅读态顶部那排「对照 / 译文 / 原文」胶囊。 */
function RetainModeSwitch({ mode, onChange, canSource, canBilingual, }) {
    const items = [
        { id: 'bilingual', enabled: canBilingual, hint: canBilingual ? '段落级中英对照' : '这本书没有逐页译文，只能看 PDF' },
        { id: 'translated', enabled: true, hint: '译文 PDF' },
        { id: 'source', enabled: canSource, hint: canSource ? '原文 PDF' : '这次翻译没有留下原文' },
    ];
    return (React.createElement("div", { style: { display: 'inline-flex', flexShrink: 0, borderRadius: 8, border: '1px solid rgba(127,127,127,0.35)', overflow: 'hidden' } }, items.map((item) => {
        const active = mode === item.id;
        return (React.createElement("button", { key: item.id, type: "button", title: item.hint, disabled: !item.enabled, onClick: () => onChange(item.id), style: {
                border: 'none',
                padding: '3px 9px',
                fontSize: 11,
                cursor: item.enabled ? 'pointer' : 'default',
                opacity: item.enabled ? 1 : 0.35,
                background: active ? 'rgba(127,127,127,0.2)' : 'transparent',
                color: 'inherit',
                fontWeight: active ? 600 : 400,
            } }, exports.RETAIN_MODE_LABEL[item.id]));
    })));
}
function RetainPanel({ api }) {
    const [library, setLibrary] = React.useState(null);
    const [query, setQuery] = React.useState('');
    const [open, setOpen] = React.useState(null);
    const [mode, setMode] = React.useState('bilingual');
    const [scale, setScale] = React.useState(readFontScale);
    const [blocks, setBlocks] = React.useState(null);
    const [pdf, setPdf] = React.useState(null);
    const [sourcePdf, setSourcePdf] = React.useState(null);
    const [loading, setLoading] = React.useState(true);
    const [failed, setFailed] = React.useState(null);
    // attach 传「当前处于哪一支」：列表与阅读态是两个不同的根元素，ref 换目标时
    // 要重新量一次宽，否则宽度会停在第一次挂载时的值。
    const [boxRef, width] = useWidth(open === null);
    const twoColumn = retainTwoColumn(width);
    const reload = React.useCallback(() => {
        setLoading(true);
        setFailed(null);
        api
            .load()
            .then((result) => setLibrary(result))
            .catch((error) => setFailed(error instanceof Error ? error.message : String(error)))
            .finally(() => setLoading(false));
    }, [api]);
    React.useEffect(() => {
        reload();
    }, [reload]);
    // 打开一本书：重置视图，按有没有逐页译文决定默认视图。
    const openBook = React.useCallback((page) => {
        setOpen(page);
        setBlocks(null);
        setFailed(null);
        setMode(page.pageCount > 0 ? 'bilingual' : 'translated');
        setPdf((previous) => {
            if (previous !== null)
                URL.revokeObjectURL(previous.url);
            return null;
        });
        setSourcePdf((previous) => {
            if (previous !== null)
                URL.revokeObjectURL(previous.url);
            return null;
        });
    }, []);
    // 逐段双语：打开就取，不等到切视图再取——本地磁盘读一次几十毫秒，
    // 换取切视图不闪。
    React.useEffect(() => {
        if (open === null || open.pageCount === 0) {
            setBlocks(null);
            return undefined;
        }
        let alive = true;
        const controller = new AbortController();
        api
            .paragraphs(open.translatedPath, controller.signal)
            .then((result) => {
            if (alive)
                setBlocks(result);
        })
            .catch((error) => {
            if (!alive)
                return;
            // 逐页 JSON 读不出来不该让整本书打不开：退回 PDF 视图。
            setFailed(error instanceof Error ? error.message : String(error));
            setMode('translated');
        });
        return () => {
            alive = false;
            controller.abort();
        };
    }, [api, open]);
    // PDF 只在真的要看时才读：一本 10MB，切到 PDF 视图才值得传一次字节。
    React.useEffect(() => {
        if (open === null || mode === 'bilingual' || pdf !== null)
            return undefined;
        let alive = true;
        setLoading(true);
        api
            .read(open.translatedPath)
            .then((bytes) => {
            if (!alive)
                return;
            if (bytes === null) {
                setFailed('译文 PDF 读取失败');
                return;
            }
            const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
            setPdf((previous) => {
                if (previous !== null)
                    URL.revokeObjectURL(previous.url);
                return { url, name: `${open.title}-translated.pdf` };
            });
        })
            .catch((error) => alive && setFailed(error instanceof Error ? error.message : String(error)))
            .finally(() => alive && setLoading(false));
        return () => {
            alive = false;
        };
    }, [api, open, mode, pdf]);
    React.useEffect(() => {
        if (open === null || mode !== 'source' || open.sourcePath === null || sourcePdf !== null)
            return undefined;
        let alive = true;
        api
            .read(open.sourcePath)
            .then((bytes) => {
            if (!alive || bytes === null)
                return;
            const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
            setSourcePdf((previous) => {
                if (previous !== null)
                    URL.revokeObjectURL(previous.url);
                return { url, name: `${open.title}-source.pdf` };
            });
        })
            .catch(() => undefined);
        return () => {
            alive = false;
        };
    }, [api, open, mode, sourcePdf]);
    // blob URL 必须自己回收，否则每开一本书就漏一份 PDF。
    React.useEffect(() => () => {
        setPdf((previous) => {
            if (previous !== null)
                URL.revokeObjectURL(previous.url);
            return null;
        });
        setSourcePdf((previous) => {
            if (previous !== null)
                URL.revokeObjectURL(previous.url);
            return null;
        });
    }, []);
    const pages = React.useMemo(() => {
        if (library === null || library.kind !== 'ok')
            return [];
        const needle = query.trim().toLowerCase();
        if (needle.length === 0)
            return library.pages;
        return library.pages.filter((page) => page.title.toLowerCase().includes(needle)
            || (page.sourceTitle ?? '').toLowerCase().includes(needle)
            || page.jobId.includes(needle));
    }, [library, query]);
    const factor = exports.RETAIN_FONT_FACTOR[scale];
    if (open !== null) {
        const pdfBlob = mode === 'source' ? sourcePdf : pdf;
        const canBilingual = open.pageCount > 0;
        return (React.createElement("div", { 
            /* 阅读态：撑满正文区，内容区自己滚动。 */
            style: { display: 'flex', flexDirection: 'column', minHeight: 0, flex: 1, padding: '8px 10px 10px' } },
            React.createElement("div", { style: { display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8, flexShrink: 0, minWidth: 0 } },
                React.createElement("span", { onClick: () => setOpen(null), style: { cursor: 'pointer', opacity: 0.75, fontSize: 12, whiteSpace: 'nowrap', flexShrink: 0 } }, "\u2039 \u8BD1\u6587\u5E93"),
                React.createElement("span", { style: { flex: 1, minWidth: 0, fontSize: 12.5, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, title: open.sourceTitle === null ? open.title : `${open.title}\n${open.sourceTitle}` }, open.title),
                React.createElement(RetainModeSwitch, { mode: mode, onChange: setMode, canSource: open.sourcePath !== null, canBilingual: canBilingual }),
                mode === 'bilingual' && (React.createElement("span", { onClick: () => {
                        const next = scale === 's' ? 'm' : scale === 'm' ? 'l' : 's';
                        setScale(next);
                        writeFontScale(next);
                    }, title: "\u5207\u6362\u5B57\u53F7\uFF08\u5C0F \u2192 \u4E2D \u2192 \u5927\uFF09", style: { cursor: 'pointer', fontSize: 11, opacity: 0.75, whiteSpace: 'nowrap', flexShrink: 0 } },
                    "A ",
                    RETAIN_FONT_LABEL[scale])),
                pdfBlob !== null && (React.createElement(React.Fragment, null,
                    React.createElement("span", { onClick: () => {
                            // 面板里是浏览器内置的 PDF 阅读器，工具栏很占地方；想整屏读就开新窗口。
                            const opened = window.open('', '_blank');
                            if (opened === null)
                                return;
                            opened.location.href = pdfBlob.url;
                        }, title: "\u5728\u65B0\u7A97\u53E3\u6253\u5F00\u5F53\u524D PDF", style: { cursor: 'pointer', fontSize: 11, opacity: 0.75, whiteSpace: 'nowrap', flexShrink: 0 } }, "\u65B0\u7A97\u53E3"),
                    React.createElement("span", { onClick: () => {
                            const anchor = document.createElement('a');
                            anchor.href = pdfBlob.url;
                            anchor.download = pdfBlob.name;
                            anchor.click();
                        }, title: "\u4E0B\u8F7D\u5F53\u524D PDF", style: { cursor: 'pointer', fontSize: 11, opacity: 0.75, whiteSpace: 'nowrap', flexShrink: 0 } }, "\u4E0B\u8F7D")))),
            failed !== null && React.createElement("div", { style: { ...mutedStyle, color: '#c25e5e', marginBottom: 6, flexShrink: 0 } }, failed),
            mode === 'bilingual' ? (blocks === null ? (React.createElement("div", { style: { flex: 1, minHeight: 0, padding: 20, fontSize: 12.5, opacity: 0.6 } }, "\u6B63\u5728\u8BFB\u53D6\u9010\u6BB5\u8BD1\u6587\u2026")) : (React.createElement("div", { style: { flex: 1, minHeight: 0, overflowY: 'auto', overflowX: 'hidden', paddingRight: 4 } },
                React.createElement("div", { style: { ...mutedStyle, marginBottom: 8 } },
                    "\u5171 ",
                    blocks.pages.length,
                    " \u9875 \u00B7 ",
                    blocks.blockCount,
                    " \u6BB5",
                    blocks.truncated ? ' · 已截断，只读了前面部分' : ''),
                blocks.pages.map((page) => (React.createElement("div", { key: page.page },
                    React.createElement("div", { style: {
                            display: 'flex',
                            alignItems: 'center',
                            gap: 8,
                            margin: '14px 0 4px',
                            fontSize: 10.5,
                            opacity: 0.5,
                            whiteSpace: 'nowrap',
                        } },
                        React.createElement("span", null,
                            "\u7B2C ",
                            page.page,
                            " \u9875"),
                        React.createElement("span", { style: { flex: 1, height: 1, background: 'rgba(127,127,127,0.25)' } })),
                    page.blocks.map((block, index) => (React.createElement(RetainBlockView, { key: `${page.page}-${index}`, block: block, factor: factor, twoColumn: twoColumn }))))))))) : pdfBlob === null ? (React.createElement("div", { style: { flex: 1, minHeight: 0, padding: 20, fontSize: 12.5, opacity: 0.6 } }, loading ? '正在读取 PDF…' : '没有可显示的 PDF')) : (
            // minHeight 必须是 0：写死 320 会让它在浮窗/矮面板里撑出容器、把页脚顶掉。
            React.createElement("embed", { src: pdfBlob.url, type: "application/pdf", style: { flex: 1, minHeight: 0, borderRadius: 6 } }))));
    }
    return (React.createElement("div", { ref: boxRef, 
        /* 撑满父级高度：这一页在 flex 容器里（见 MathModelPanel 的 body 分派），
           列表本身滚动，标题与搜索框固定在顶部。 */
        style: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' } },
        React.createElement("div", { style: { flexShrink: 0, padding: '12px 16px 0' } },
            React.createElement("div", { style: { display: 'flex', alignItems: 'baseline', gap: 8, marginBottom: 10 } },
                React.createElement("h2", { style: { fontSize: 15, margin: 0 } }, "RetainPDF \u8BD1\u6587"),
                library?.kind === 'ok' ? React.createElement("span", { style: mutedStyle },
                    library.pages.length,
                    " \u672C\u5DF2\u7FFB\u8BD1") : null,
                React.createElement("span", { style: { flex: 1 } }),
                React.createElement(ActionButton, { label: "\u5237\u65B0", small: true, onClick: reload }))),
        React.createElement("div", { style: { flex: 1, minHeight: 0, overflowY: 'auto', padding: '0 16px 12px' } },
            failed !== null && React.createElement("p", { style: { ...mutedStyle, color: '#c25e5e' } }, failed),
            library !== null && library.kind === 'not-found' && (React.createElement("div", { style: cardStyle },
                React.createElement("p", { style: titleStyle }, "\u6CA1\u6709\u627E\u5230 RetainPDF \u6570\u636E\u76EE\u5F55"),
                React.createElement("p", { style: { ...mutedStyle, margin: '0 0 8px' } },
                    "\u88C5\u597D ",
                    React.createElement("a", { href: "https://github.com/wxyhgk/retain-pdf", target: "_blank", rel: "noreferrer", style: { color: 'inherit' } }, "RetainPDF"),
                    " \u5E76\u7FFB\u8FC7\u81F3\u5C11\u4E00\u672C\u4E66\u540E\uFF0C\u8FD9\u91CC\u4F1A\u5217\u51FA\u8BD1\u6587\u3002\u627E\u8FC7\u8FD9\u4E9B\u4F4D\u7F6E\uFF1A"),
                React.createElement("ul", { style: { ...monoStyle, margin: '0 0 8px', paddingLeft: 18, opacity: 0.7 } }, library.searched.map((path) => React.createElement("li", { key: path }, path))),
                React.createElement("p", { style: mutedStyle }, "\u6570\u636E\u76EE\u5F55\u4E0D\u540C\u5C31\u5728\u63D2\u4EF6\u8BBE\u7F6E\u91CC\u586B `retainpdfDataDir`\u3002"))),
            library !== null && library.kind === 'ok' && (React.createElement(React.Fragment, null,
                React.createElement("div", { style: { marginBottom: 10 } },
                    React.createElement("input", { value: query, onChange: (event) => setQuery(event.target.value), placeholder: "\u641C\u4E66\u540D\u6216\u4F5C\u4E1A\u7F16\u53F7", style: {
                            width: '100%',
                            boxSizing: 'border-box',
                            borderRadius: 8,
                            border: '1px solid rgba(127,127,127,0.4)',
                            background: 'transparent',
                            color: 'inherit',
                            padding: '5px 10px',
                            fontSize: 12,
                            outline: 'none',
                        } }),
                    React.createElement("div", { style: { ...mutedStyle, marginTop: 6 } },
                        library.jobCount,
                        " \u4E2A\u4F5C\u4E1A \u00B7 ",
                        library.pages.length,
                        " \u672C\u6709\u8BD1\u6587 \u00B7 ",
                        library.dataDir)),
                loading && pages.length === 0 && React.createElement("p", { style: mutedStyle }, "\u6B63\u5728\u8BFB\u53D6\u2026"),
                !loading && pages.length === 0 && (React.createElement("p", { style: mutedStyle }, library.pages.length === 0
                    ? '这个数据目录里还没有翻译完成的书。在 RetainPDF 里翻一本，再回来点刷新。'
                    : '没有匹配的书名。')),
                pages.map((page) => (React.createElement("div", { key: page.jobId, onClick: () => openBook(page), style: { padding: '6px 0', borderTop: '1px solid rgba(127,127,127,0.12)', cursor: 'pointer' } },
                    React.createElement("div", { style: { display: 'flex', alignItems: 'baseline', gap: 8 } },
                        React.createElement("span", { style: { minWidth: 0, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, title: page.title }, page.title),
                        React.createElement("span", { style: { ...mutedStyle, whiteSpace: 'nowrap' } }, page.pageCount > 0 ? `${page.pageCount} 页` : '仅 PDF')),
                    React.createElement("div", { style: { ...mutedStyle, marginTop: 2, display: 'flex', gap: 8, alignItems: 'baseline' } },
                        page.sourceTitle !== null && (React.createElement("span", { style: { minWidth: 0, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', opacity: 0.75 } }, page.sourceTitle)),
                        React.createElement("span", { style: { marginLeft: 'auto', whiteSpace: 'nowrap' } },
                            (page.bytes / 1024 / 1024).toFixed(1),
                            " MB \u00B7 ",
                            page.modifiedAt.slice(0, 10)))))))),
            loading && library === null && React.createElement("p", { style: mutedStyle }, "\u6B63\u5728\u626B\u63CF RetainPDF \u6570\u636E\u76EE\u5F55\u2026"))));
}
function PanelIcon(props = {}) {
    // 简单的「文档+对勾」线性图标，随主题着色；size 由引导页胶囊与侧栏按钮传入。
    const edge = props.size ?? 16;
    return (React.createElement("svg", { width: edge, height: edge, viewBox: "0 0 16 16", fill: "none", stroke: "currentColor", strokeWidth: "1.3", "aria-hidden": "true" },
        React.createElement("path", { d: "M3 1.5h7l3 3V14.5H3z", strokeLinejoin: "round" }),
        React.createElement("path", { d: "M5.5 8.5l2 2 3.5-4", strokeLinecap: "round", strokeLinejoin: "round" })));
}
function MathModelPanel(props) {
    const [view, setView] = React.useState('files');
    const [trackChoice, setTrackChoice] = React.useState(readStoredTrack);
    const [model, setModel] = React.useState(null);
    const [pipeline, setPipeline] = React.useState(null);
    const [research, setResearch] = React.useState(null);
    const [lab, setLab] = React.useState(null);
    const [error, setError] = React.useState(null);
    const [rootRef, rootWidth] = useWidth();
    const sessionId = React.useMemo(() => props.api.explorer.session(), [props.api]);
    const projectDirs = model?.kind === 'ok' ? model.project.dirs : undefined;
    // 提示条与表单由实例 store 驱动：同一会话开两个分栏也各弹各的、各结算各的。
    const notice = props.useNotice((state) => state.notice);
    const form = props.useForm((state) => state.form);
    const revision = props.useRevision((state) => state.revision);
    const checkResult = props.useCheck((state) => state.check);
    /**
     * 有项目时赛道跟着项目的 kind 走并且锁死：kind 写在 .mma/project.json 里，
     * 面板上一个开关改不了它，让按钮可点只会让人以为改成功了。
     * 没有项目时才用你上次选的那条链，没选过则默认竞赛。
     */
    const projectKind = model?.kind === 'ok' ? model.project.kind : undefined;
    const trackLocked = projectKind !== undefined;
    const track = trackLocked ? trackOfKind(projectKind) : (trackChoice ?? 'contest');
    const views = viewsForTrack(track);
    const selectTrack = (next) => {
        if (trackLocked || next === track)
            return;
        setTrackChoice(next);
        storeTrack(next);
    };
    const reloadOverview = React.useCallback(() => {
        props.api
            .overview()
            .then((loaded) => {
            setModel(loaded);
            setError(null);
        })
            .catch((cause) => setError(cause instanceof Error ? cause.message : String(cause)));
    }, [props.api]);
    const reloadPipeline = React.useCallback(() => {
        props.api
            .pipeline()
            .then((loaded) => {
            setPipeline(loaded);
            setError(null);
        })
            .catch((cause) => setError(cause instanceof Error ? cause.message : String(cause)));
    }, [props.api]);
    const reloadResearch = React.useCallback(() => {
        props.api
            .research()
            .then((loaded) => setResearch(loaded))
            .catch((cause) => setError(cause instanceof Error ? cause.message : String(cause)));
    }, [props.api]);
    const reloadLab = React.useCallback(() => {
        props.api
            .lab()
            .then((loaded) => setLab(loaded))
            .catch((cause) => setError(cause instanceof Error ? cause.message : String(cause)));
    }, [props.api]);
    React.useEffect(() => {
        reloadOverview();
    }, [reloadOverview]);
    // 右栏自带的刷新命令（快捷键与菜单共用同一条绑定）。绑定在 tab occurrence 上，
    // tab 关闭或更换时宿主会释放它，所以这里只负责在挂载期登记一次。
    const useTabInfo = props.useTabInfo;
    const tabActions = useTabInfo === undefined ? undefined : useTabInfo().tab.actions;
    // 刷新要做的事每次渲染都变（依赖当前视图），但绑定只该做一次：
    // 把动作放进 ref，绑定的回调读 ref，effect 的依赖里就只剩 tabActions。
    const refreshRef = React.useRef(() => undefined);
    refreshRef.current = () => {
        reloadOverview();
        reloadPipeline();
        if (view === 'research')
            reloadResearch();
        if (view === 'lab')
            reloadLab();
    };
    React.useEffect(() => {
        if (tabActions === undefined)
            return undefined;
        return tabActions.bindCommands({ refresh: () => refreshRef.current() });
    }, [tabActions]);
    // 切赛道后当前视图可能不在新集合里（研究/实验只属于科研）：退回文件页，
    // 已打开的文件与搜索词都在 FileExplorer 自己的状态里，不会丢。
    React.useEffect(() => {
        if (!views.includes(view))
            setView('files');
    }, [track, view]);
    // 数据版本变了就重取当前可见的视图。原来是 window 上的 mathmodel:changed 广播，
    // 现在每个面板实例只订阅自己的 store：别的会话/分栏的操作不会再把你这份重取一遍。
    React.useEffect(() => {
        if (revision === 0)
            return;
        reloadOverview();
        if (view === 'pipeline' || track === 'research')
            reloadPipeline();
        if (view === 'research')
            reloadResearch();
        if (view === 'lab')
            reloadLab();
    }, [revision, reloadOverview, reloadPipeline, reloadResearch, reloadLab, view, track]);
    // 取数跟着「当前赛道的可见视图」走：隐藏的视图不再发 Remote 请求。
    // 科研的阶段条是流水线派生的（2/6 步），所以科研赛道下即使停在文件页也要读它。
    React.useEffect(() => {
        if (view === 'pipeline' || track === 'research')
            reloadPipeline();
        if (view === 'research')
            reloadResearch();
        if (view === 'lab')
            reloadLab();
    }, [reloadPipeline, reloadResearch, reloadLab, view, track]);
    // 5 秒兜底轮询：右栏 tab 的会话是固定的（宿主按会话派发正文），这里只负责把
    // 外部改动（AI 写文件、别的工具登记数值）拉回来，切 tab 回来也能看到新内容。
    const [, setSessionTick] = React.useState(0);
    React.useEffect(() => {
        const timer = window.setInterval(() => {
            setSessionTick((tick) => tick + 1);
            if (view === 'overview')
                reloadOverview();
            if (view === 'pipeline' || track === 'research')
                reloadPipeline();
            if (view === 'research')
                reloadResearch();
            if (view === 'lab')
                reloadLab();
        }, 5000);
        return () => window.clearInterval(timer);
    }, [reloadOverview, reloadPipeline, reloadResearch, reloadLab, view, track]);
    /**
     * 阶段条按赛道分口径：
     * - 竞赛是四阶段产物链（建模→编码→写作→校验），就是 deriveStages 算的那四个；
     * - 科研没有这四阶段，它的进度在流水线的六个步骤里，所以只给一个「2/6」计数，
     *   点开总览看步骤详情。硬套竞赛阶段条只会给科研项目显示四个红点。
     */
    const stageStrip = model?.kind === 'ok' && track === 'contest' ? (React.createElement("span", { style: { display: 'inline-flex', alignItems: 'center', marginLeft: 12 } }, STAGE_ORDER.map((stage, index) => (React.createElement(React.Fragment, { key: stage },
        index > 0 && React.createElement("span", { style: { margin: '0 6px', opacity: 0.35, fontSize: 10 } }, "\u2192"),
        React.createElement(StageChip, { stage: stage, passed: model.stagePassed[stage], hint: model.stageHints[stage] })))))) : model?.kind === 'ok' && pipeline?.kind === 'ok' ? (React.createElement("span", { style: { ...mutedStyle, marginLeft: 12, whiteSpace: 'nowrap' }, title: "\u79D1\u7814\u6D41\u6C34\u7EBF\u7684\u6B65\u9AA4\u8FDB\u5EA6\uFF0C\u8BE6\u60C5\u89C1\u603B\u89C8" },
        pipeline.steps.filter((step) => step.status === 'done').length,
        "/",
        pipeline.steps.length,
        " \u6B65",
        pipeline.complete ? ' · 完成' : '')) : null;
    const VIEW_LABEL = { files: '文件', pipeline: '流水线', research: '研究', lab: '实验', figures: '图表库', retain: '译文', overview: '总览' };
    // 右栏是窄列：第一行放标题与赛道，第二行放该赛道的等分视图条。
    // 宽度 < 420 时阶段条整行不渲染——总览里有同一份信息，窄列里挤成两行反而更难读。
    const showStageStrip = stageStrip !== null && (rootWidth === 0 || rootWidth >= 420);
    const header = (React.createElement("div", { style: { flexShrink: 0, borderBottom: '1px solid rgba(127,127,127,0.25)' } },
        React.createElement("div", { style: { display: 'flex', alignItems: 'center', gap: 8, padding: '7px 10px 4px' } },
            React.createElement(PanelIcon, null),
            React.createElement("span", { style: { fontSize: 13, fontWeight: 600 } }, "\u6570\u6A21\u8BBA\u6587"),
            React.createElement("span", { style: { flex: 1 } }),
            React.createElement("span", { role: "group", "aria-label": "\u8D5B\u9053", title: trackLocked ? `跟随项目类型（${exports.TRACK_LABEL[track]}），不能在这里改` : '选择要走的链条；没有项目时会按它预选项目类型', style: { display: 'inline-flex', gap: 2, padding: 2, borderRadius: 999, background: 'rgba(127,127,127,0.12)' } }, Object.keys(exports.TRACK_LABEL).map((name) => {
                const active = track === name;
                const dimmed = trackLocked && !active;
                return (React.createElement("span", { key: name, role: "tab", "aria-selected": active, onClick: () => selectTrack(name), style: {
                        padding: '2px 8px',
                        fontSize: 11,
                        whiteSpace: 'nowrap',
                        borderRadius: 999,
                        cursor: trackLocked ? 'default' : 'pointer',
                        opacity: dimmed ? 0.28 : 1,
                        background: active ? 'rgba(127,127,127,0.24)' : 'transparent',
                        fontWeight: active ? 600 : 400,
                    } }, exports.TRACK_LABEL[name]));
            }))),
        showStageStrip && (React.createElement("div", { style: { padding: '0 10px 4px', display: 'flex', flexWrap: 'wrap', alignItems: 'center', fontSize: 11 } }, stageStrip)),
        React.createElement("div", { style: { display: 'flex', gap: 0, padding: '0 8px 6px', overflowX: 'auto' } }, views.map((name) => (React.createElement("span", { key: name, role: "tab", "aria-selected": view === name, onClick: () => setView(name), style: {
                flex: '1 1 0',
                textAlign: 'center',
                whiteSpace: 'nowrap',
                padding: '3px 6px',
                fontSize: 11,
                cursor: 'pointer',
                borderRadius: 6,
                opacity: view === name ? 1 : 0.62,
                background: view === name ? 'rgba(127,127,127,0.16)' : 'transparent',
            } }, VIEW_LABEL[name]))))));
    let body;
    if (view === 'files') {
        body = React.createElement(FileExplorer, { api: props.api.explorer, projectDirs: projectDirs, onAskAi: props.api.explorer.askAi, revision: revision });
    }
    else if (view === 'figures') {
        body = (React.createElement(FiguresPanel, { explorer: props.api.explorer, load: props.api.figures, onAskAi: props.api.explorer.askAi, onReplan: props.api.replanFigure }));
    }
    else if (view === 'retain') {
        // 译文页是独立数据源（磁盘上的 RetainPDF 产物），与当前项目无关：
        // 没初始化项目、没绑工作区时照样能读英文文献。
        body = React.createElement(RetainPanel, { api: props.api.retain });
    }
    else if (view === 'pipeline') {
        body = pipeline === null ? React.createElement("div", { style: { padding: 24, fontSize: 13, opacity: 0.6 } }, "\u6B63\u5728\u8BFB\u53D6\u6D41\u6C34\u7EBF\u2026") : React.createElement(PipelinePanel, { model: pipeline, api: props.api });
    }
    else if (view === 'research') {
        body = research === null ? React.createElement("div", { style: { padding: 24, fontSize: 13, opacity: 0.6 } }, "\u6B63\u5728\u8BFB\u53D6\u60F3\u6CD5\u6863\u6848\u2026") : React.createElement(ResearchPanel, { model: research, api: props.api });
    }
    else if (view === 'lab') {
        body = lab === null ? React.createElement("div", { style: { padding: 24, fontSize: 13, opacity: 0.6 } }, "\u6B63\u5728\u8BFB\u53D6\u5B9E\u9A8C\u6863\u6848\u2026") : React.createElement(LabPanel, { model: lab, api: props.api });
    }
    else if (model === null) {
        body = React.createElement("div", { style: { padding: 24, fontSize: 13, opacity: 0.6 } }, "\u6B63\u5728\u8BFB\u53D6\u9879\u76EE\u72B6\u6001\u2026");
    }
    else {
        body = React.createElement(OverviewPanel, { model: model, api: props.api, track: track, pipeline: pipeline });
    }
    return (
    // 右栏 tab 正文是 height:100% 的弹性列（SidebarRight.module.css 的 .tabBody）：
    // 根节点必须撑满并交出滚动权，不能自带滚动容器，否则弹窗与列表会被裁。
    React.createElement("div", { ref: rootRef, style: { position: 'relative', height: '100%', minHeight: 0, minWidth: 0, display: 'flex', flexDirection: 'column', fontSize: 12 } },
        header,
        error !== null && React.createElement("div", { style: { flexShrink: 0, padding: '6px 10px', fontSize: 11, color: '#c25e5e', borderBottom: '1px solid rgba(127,127,127,0.25)' } }, error),
        notice !== null && React.createElement(NoticeBar, { key: notice.id, notice: notice, onDismiss: props.dismissNotice }),
        checkResult !== null && (React.createElement("div", { style: { flexShrink: 0, padding: '8px 10px', maxHeight: 220, overflowY: 'auto', borderBottom: '1px solid rgba(127,127,127,0.25)', fontSize: 11 } },
            React.createElement("div", { style: { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 } },
                React.createElement("strong", null, "\u68C0\u67E5\u7ED3\u679C"),
                React.createElement("span", { style: mutedStyle },
                    checkResult.summary.errors,
                    " \u9519\u8BEF \u00B7 ",
                    checkResult.summary.warnings,
                    " \u8B66\u544A"),
                React.createElement("span", { style: { flex: 1 } }),
                React.createElement(ActionButton, { label: "\u5173\u95ED", small: true, onClick: props.clearCheck })),
            checkResult.issues.length === 0 ? React.createElement("div", { style: mutedStyle }, "\u6CA1\u6709\u53D1\u73B0\u95EE\u9898\u3002") : checkResult.issues.map((issue, index) => (React.createElement("div", { key: `${issue.code}-${index}`, style: { padding: '4px 0', borderTop: '1px solid rgba(127,127,127,0.12)' } },
                React.createElement("span", { style: { color: issue.severity === 'error' ? '#c25e5e' : '#d4a017', fontWeight: 600 } },
                    issue.severity === 'error' ? '错误' : '警告',
                    " ",
                    issue.code),
                issue.file !== undefined && React.createElement("span", { style: { ...monoStyle, opacity: 0.65 } },
                    " \u00B7 ",
                    issue.file,
                    issue.line === undefined ? '' : `:${issue.line}`),
                React.createElement("div", null, issue.message),
                React.createElement("div", { style: mutedStyle }, issue.hint)))))),
        view === 'files' || view === 'retain'
            ? React.createElement("div", { style: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' } }, body)
            : React.createElement("div", { style: { flex: 1, minHeight: 0, overflowY: 'auto', overflowX: 'hidden' } }, body),
        view === 'files' && sessionId === null && (React.createElement("div", { style: { flexShrink: 0, padding: '6px 10px', ...mutedStyle, borderTop: '1px solid rgba(127,127,127,0.25)' } }, "\u6CA1\u6709\u7ED1\u5B9A\u4F1A\u8BDD\uFF1A\u65B0\u5EFA\u4E00\u4E2A\u4EE5\u9879\u76EE\u76EE\u5F55\u4E3A\u5DE5\u4F5C\u533A\u7684\u4F1A\u8BDD\u540E\uFF0C\u6587\u4EF6\u6811\u4F1A\u51FA\u73B0\u3002")),
        form !== null && React.createElement(FormDialog, { request: form })));
}
/**
 * 客户端插件入口：slot 系统按模块 inject 注入服务，与宿主半侧的 apply 同构。
 * sidebarRightTabs / sidebarRight 是右侧栏的服务面（dsh 0.2.2 起随 web-app 恒有）：
 * 声明进 inject，apply 期才拿得到注册表与导航控制器——本插件现在是右栏 tab，
 * 没有右栏就无处安放，所以宁可不激活也不静默降级成左侧栏面板。
 */
exports.inject = ['slots', 'sessions', 'workspaces', 'remote', 'remote.workspaceFiles', 'uiWorkspace', 'sidebarRightTabs', 'sidebarRight'];
async function apply(outer) {
    let unmountRemote;
    if (typeof outer.remote.$mount === 'function') {
        try {
            unmountRemote = await outer.remote.$mount(remote_js_1.MATHMODEL_REMOTE);
        }
        catch (error) {
            console.warn('mathmodel: Remote 挂载失败，面板直连不可用', error);
        }
    }
    // Cordis 的 ctx/remote 属性带上下文追踪；slot inject 会在之后的 React 渲染期执行，
    // 届时再读取或展开 outer 会抛错并被 slot 错误边界变成空白。先在 apply 期捕获普通快照。
    const services = {
        get: outer.get.bind(outer),
        effect: outer.effect.bind(outer),
        slots: outer.slots,
        sessions: outer.sessions,
        workspaces: outer.workspaces,
        remote: {
            mathmodel: outer.get('remote.mathmodel'),
            workspaceFiles: outer.get('remote.workspaceFiles'),
        },
        uiWorkspace: outer.uiWorkspace,
        sidebarRightTabs: outer.sidebarRightTabs,
        sidebarRight: outer.sidebarRight,
    };
    const call = (method, args) => (0, remote_js_1.callRemote)(services.remote, method, args);
    /**
     * 右栏 tab 是会话作用域的：宿主按会话派发正文，每个会话一份 api（与一份 runtime）。
     * 两个会话各看各的项目、各弹各的提示，不会互相串数据。
     */
    const createApi = (boundSessionId, runtime) => {
        const ctx = boundSessionId === undefined ? services : { ...services, sessionId: boundSessionId };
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
        };
        void call('settings', [])
            .then((result) => {
            const options = result?.options ?? {};
            const read = (key, fallback) => (typeof options[key] === 'number' ? options[key] : fallback);
            settings.passScore = read('reviewPassScore', settings.passScore);
            settings.reviewEnsemble = read('reviewEnsemble', settings.reviewEnsemble);
            settings.ideaCount = read('ideaCount', settings.ideaCount);
            settings.ideaReflections = read('ideaReflections', settings.ideaReflections);
            settings.noveltyRounds = read('noveltyRounds', settings.noveltyRounds);
            settings.searchLimit = read('searchLimit', settings.searchLimit);
            if (typeof options.literatureEngine === 'string')
                settings.literatureEngine = options.literatureEngine;
            runtime.notify(`审稿达标线 ${settings.passScore} 分`);
        })
            .catch(() => undefined);
        const scopedCall = () => {
            const projectDir = requireProjectDir(ctx);
            return function scoped(method, args) {
                return call(method, [projectDir, ...args]);
            };
        };
        /** 新视图的数据源都走 Remote：项目没初始化时回落成 no-project，让界面给出一键初始化的入口。 */
        const projectCall = async (run) => {
            if (sessionIdOf(ctx) === null)
                return { kind: 'no-session' };
            try {
                return await run(scopedCall());
            }
            catch (error) {
                if (isNotInitialized(error))
                    return { kind: 'no-project' };
                runtime.notifyError(error);
                return { kind: 'no-project' };
            }
        };
        const explorer = {
            gateway: ctx.remote.workspaceFiles,
            session: () => sessionIdOf(ctx),
            loadGroups: async (signal) => {
                const sessionId = sessionIdOf(ctx);
                const gateway = ctx.remote.workspaceFiles;
                if (sessionId === null || gateway === undefined)
                    return null;
                const project = await loadProjectForSession(gateway, sessionId, signal);
                if (project === null)
                    return { sessionId, groups: [] };
                return { sessionId, groups: await listGroups(gateway, sessionId, project, signal) };
            },
            search: async (query, signal) => {
                const sessionId = sessionIdOf(ctx);
                const gateway = ctx.remote.workspaceFiles;
                if (sessionId === null || gateway === undefined)
                    return { groups: [], truncated: false };
                const result = await searchFiles(gateway, sessionId, query, signal);
                return result ?? { groups: [], truncated: false };
            },
            readText: async (path, offset, signal) => {
                const sessionId = sessionIdOf(ctx);
                const gateway = ctx.remote.workspaceFiles;
                if (sessionId === null || gateway === undefined)
                    return null;
                // limit 缺省 = 宿主 maxLines：显式传更大的 limit 会 bad-request。
                const result = await settle(() => gateway.read(sessionId, path, { offset }, signal));
                if (result === null)
                    return null;
                const text = result.text ?? '';
                return { text, eof: result.eof === true, lines: text.split('\n').length, bytes: typeof result.bytes === 'number' ? result.bytes : null };
            },
            readBinary: async (path, maxBytes, signal) => {
                const sessionId = sessionIdOf(ctx);
                const gateway = ctx.remote.workspaceFiles;
                if (sessionId === null || gateway === undefined)
                    return null;
                return readBytesWhole(gateway, sessionId, path, maxBytes, signal);
            },
            readWholeText: async (path) => {
                const projectDir = requireProjectDir(ctx);
                const result = await (0, remote_js_1.callRemote)(ctx.remote, 'readText', [projectDir, path]);
                return result.content;
            },
            writeText: async (path, content) => {
                const projectDir = requireProjectDir(ctx);
                await (0, remote_js_1.callRemote)(ctx.remote, 'writeText', [projectDir, path, content]);
                runtime.bump();
            },
            createFile: async (path, content) => {
                const projectDir = requireProjectDir(ctx);
                const result = await (0, remote_js_1.callRemote)(ctx.remote, 'createFile', [projectDir, path, content]);
                runtime.bump();
                return result;
            },
            deleteFile: async (path) => {
                const projectDir = requireProjectDir(ctx);
                await (0, remote_js_1.callRemote)(ctx.remote, 'deleteFile', [projectDir, path]);
                runtime.bump();
            },
            renameFile: async (from, to) => {
                const projectDir = requireProjectDir(ctx);
                await (0, remote_js_1.callRemote)(ctx.remote, 'renameFile', [projectDir, from, to]);
                runtime.bump();
            },
            askAi: (path) => {
                const kind = kindOf(path);
                const task = kind === 'image'
                    ? `请解释这张图（${path}）的表达与可能问题，只给建议，不要修改文件。`
                    : kind === 'pdf'
                        ? `请总结 ${path} 的内容与在当前项目里的作用，只给解释，不要修改文件。`
                        : `请解释工作区文件「${path}」的内容、作用与可改进点，只给建议，不要修改文件。`;
                ctx.uiWorkspace.startSession(undefined, { prompt: task, whenDraftExists: 'append' });
            },
            ask: runtime.ask,
            report: runtime.notifyError,
        };
        const api = {
            overview: () => {
                const sessionId = sessionIdOf(ctx);
                if (sessionId === null)
                    return Promise.resolve({ kind: 'no-session' });
                return loadPanelModel(ctx, sessionId);
            },
            pipeline: () => {
                const sessionId = sessionIdOf(ctx);
                if (sessionId === null)
                    return Promise.resolve({ kind: 'no-session' });
                return loadPipelineModel(ctx, sessionId);
            },
            figures: async (signal) => {
                const sessionId = sessionIdOf(ctx);
                const gateway = ctx.remote.workspaceFiles;
                if (sessionId === null || gateway === undefined)
                    return null;
                const project = await loadProjectForSession(gateway, sessionId, signal);
                if (project === null)
                    return { sessionId, items: [] };
                return { sessionId, items: await listFigures(gateway, sessionId, project, signal) };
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
                load: async (signal) => {
                    const result = await (0, remote_js_1.callRemote)(ctx.remote, 'retainPdfLibrary', [{}], signal);
                    if (result.dataDir === null)
                        return { kind: 'not-found', searched: result.searched };
                    return { kind: 'ok', dataDir: result.dataDir, pages: result.pages, jobCount: result.jobCount };
                },
                read: async (path, signal) => {
                    const result = await (0, remote_js_1.callRemote)(ctx.remote, 'retainPdfFile', [{ path }], signal);
                    return decodeBase64(result.base64);
                },
                paragraphs: async (path, signal) => (0, remote_js_1.callRemote)(ctx.remote, 'retainPdfParagraphs', [{ path }], signal),
            },
            /**
             * 一次「探测 → 预填 → 确认」，取代原来的四连 window.prompt。
             * 探测出的引擎、语言、标题已经填在表单里，用户通常直接点确定就能建好骨架。
             */
            startInit: async () => {
                try {
                    const projectDir = requireProjectDir(ctx);
                    // 面板顶部选定的赛道存在 localStorage 里：初始化时按它预选 kind，
                    // 没选过则让探测建议说话。面板与 api 分属两处状态，读同一个键即可对齐。
                    const chosen = readStoredTrack();
                    const kind = chosen === null ? undefined : kindOfTrack(chosen);
                    runtime.notifyBusy('正在探测工作区…');
                    const probe = await call('probe', [projectDir]).catch((error) => {
                        runtime.notifyError(error);
                        return null;
                    });
                    if (probe === null)
                        return;
                    const fields = [
                        { name: 'title', label: '项目标题', initial: probe.suggestedTitle, required: true, hint: '探测自正文标题或目录名' },
                        {
                            name: 'kind',
                            label: '项目类型',
                            kind: 'select',
                            // 你在面板顶部选定的赛道优先：显式选过就按它预选，没选过才让探测建议说话。
                            initial: kind ?? probe.kindSuggested,
                            options: [
                                { value: 'contest', label: '数学建模竞赛' },
                                { value: 'paper', label: '科研论文' },
                            ],
                            hint: kind !== undefined
                                ? '来自面板顶部选定的赛道'
                                : probe.looksLikeContest
                                    ? '正文里有「问题一 / Problem A」一类线索，默认按竞赛'
                                    : '没找到赛题线索，默认按科研论文',
                        },
                        {
                            name: 'engine',
                            label: '排版引擎',
                            kind: 'select',
                            initial: probe.engine ?? 'typst',
                            options: [
                                { value: 'typst', label: 'Typst（main.typ）' },
                                { value: 'latex', label: 'LaTeX / xelatex（main.tex）' },
                                { value: 'markdown', label: 'Markdown（paper.md）' },
                            ],
                            hint: probe.engine === null ? '没检测到源文件，先用 Typst' : `检测到 ${probe.engine} 系源文件`,
                        },
                        {
                            name: 'language',
                            label: '论文语言',
                            kind: 'select',
                            initial: probe.language,
                            options: [
                                { value: 'zh', label: '中文' },
                                { value: 'en', label: '英文' },
                            ],
                        },
                        { name: 'contest', label: '赛事标识（科研可留空）', placeholder: 'cumcm / mcm-icm' },
                        { name: 'subProblems', label: '子问题数（可留空）', kind: 'number', placeholder: '3' },
                    ];
                    const values = await runtime.ask('初始化项目', fields, '创建骨架');
                    if (values === null)
                        return;
                    const input = {
                        kind: values.kind,
                        title: fieldText(values, 'title'),
                        language: values.language,
                        engine: values.engine,
                    };
                    const contest = fieldText(values, 'contest');
                    const subProblems = Number(fieldText(values, 'subProblems'));
                    if (contest.length > 0)
                        input.contest = contest;
                    if (fieldText(values, 'subProblems').length > 0 && Number.isInteger(subProblems) && subProblems >= 1)
                        input.subProblems = subProblems;
                    runtime.run(call('init', [projectDir, input]).then(() => runtime.notify('项目骨架已就绪')));
                }
                catch (error) {
                    runtime.notifyError(error);
                }
            },
            startCheck: () => {
                try {
                    const projectDir = requireProjectDir(ctx);
                    runtime.run(call('check', [projectDir, 'all']).then((result) => {
                        const errors = result.issues.filter((issue) => issue.severity === 'error').length;
                        const warnings = result.issues.length - errors;
                        runtime.check(result);
                        runtime.notify(`检查完成：${errors} 个错误，${warnings} 个警告`);
                    }));
                }
                catch (error) {
                    runtime.notifyError(error);
                }
            },
            recordValue: () => {
                try {
                    const projectDir = requireProjectDir(ctx);
                    void (async () => {
                        const values = await runtime.ask('登记数值', [
                            { name: 'key', label: '数值键', initial: 'p1.result', required: true, hint: '小写，如 p1.rmse；同键覆盖' },
                            { name: 'label', label: '数值名称', initial: '关键结果', required: true },
                            { name: 'value', label: '数值', kind: 'number', initial: '0', required: true },
                            { name: 'unit', label: '单位（可留空）' },
                            { name: 'source', label: '来源脚本', initial: 'code/main.py', required: true, hint: '相对项目根' },
                        ], '登记');
                        if (values === null)
                            return;
                        const raw = fieldText(values, 'value');
                        const numeric = Number(raw);
                        const entry = { key: fieldText(values, 'key'), label: fieldText(values, 'label'), value: Number.isFinite(numeric) ? numeric : raw, source: fieldText(values, 'source') };
                        const unit = fieldText(values, 'unit');
                        if (unit.length > 0)
                            entry.unit = unit;
                        runtime.run(call('record', [projectDir, [entry]]).then(() => runtime.notify(`已登记 ${String(entry.key)}`)));
                    })();
                }
                catch (error) {
                    runtime.notifyError(error);
                }
            },
            addTerm: () => {
                try {
                    const projectDir = requireProjectDir(ctx);
                    void (async () => {
                        const values = await runtime.ask('添加术语', [
                            { name: 'term', label: '源文术语', required: true },
                            { name: 'translation', label: '规定译法', required: true },
                            { name: 'note', label: '备注（可留空）' },
                        ], '登记');
                        if (values === null)
                            return;
                        const entry = { term: fieldText(values, 'term'), translation: fieldText(values, 'translation') };
                        const note = fieldText(values, 'note');
                        if (note.length > 0)
                            entry.note = note;
                        runtime.run(call('glossary', [projectDir, [entry]]).then(() => runtime.notify(`已登记术语 ${String(entry.term)}`)));
                    })();
                }
                catch (error) {
                    runtime.notifyError(error);
                }
            },
            addLibrary: () => {
                try {
                    const projectDir = requireProjectDir(ctx);
                    void (async () => {
                        const year = String(new Date().getFullYear());
                        const values = await runtime.ask('登记文献', [
                            { name: 'title', label: '文献标题', required: true },
                            { name: 'authors', label: '作者（逗号分隔）', required: true, placeholder: 'Smith, Lee' },
                            { name: 'year', label: '年份', kind: 'number', initial: year, required: true },
                            { name: 'key', label: '文献键（留空自动生成）', hint: '小写字母数字，如 smith2024deep' },
                            { name: 'venue', label: '期刊/会议（可留空）' },
                            { name: 'doi', label: 'DOI（可留空）', placeholder: '10.xxxx/abcd' },
                            { name: 'file', label: '文献文件路径（可留空）', placeholder: 'library/smith2024deep.pdf' },
                        ], '登记');
                        if (values === null)
                            return;
                        const title = fieldText(values, 'title');
                        const authors = fieldText(values, 'authors').split(/[,，]/).map((item) => item.trim()).filter(Boolean);
                        const entry = {
                            key: fieldText(values, 'key').length > 0 ? fieldText(values, 'key') : autoKey(title, values.year),
                            title,
                            authors: authors.length > 0 ? authors : ['Unknown'],
                            year: Number(values.year),
                            ...pickField(values, 'venue'),
                            ...pickField(values, 'doi'),
                            ...pickField(values, 'file'),
                        };
                        runtime.run(call('library', [projectDir, [entry]]).then(() => runtime.notify(`已登记 ${entry.key}`)));
                    })();
                }
                catch (error) {
                    runtime.notifyError(error);
                }
            },
            /** 面板直接检索 Semantic Scholar / OpenAlex，选中即入库——不必让 AI 代查代填。 */
            searchLibrary: () => {
                try {
                    const projectDir = requireProjectDir(ctx);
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
                        ], '检索');
                        if (values === null)
                            return;
                        const limit = Number(values.limit);
                        runtime.notifyBusy('正在检索文献…');
                        const result = await call('searchLiterature', [projectDir, { query: fieldText(values, 'query'), engine: values.engine, limit: Number.isFinite(limit) ? limit : undefined }]);
                        runtime.notify(`检索到 ${result.papers.length} 篇，在「研究」页勾选入库`);
                        const picked = result.papers.slice(0, 8);
                        if (picked.length === 0)
                            return;
                        const pickedValues = await runtime.ask('选择要入库的文献（填序号，逗号分隔；留空取消）', [
                            {
                                name: 'indexes',
                                label: picked.map((paper, index) => `${index + 1}. ${paper.title}（${paper.authors[0] ?? '?'} ${String(paper.year)}）${paper.registered ? ' [已在库]' : ''}`).join('\n'),
                                kind: 'area',
                                placeholder: '1,3',
                                required: true,
                            },
                        ], '入库');
                        if (pickedValues === null)
                            return;
                        const wanted = pickedValues.indexes
                            .split(/[,，\s]+/)
                            .map((item) => Number(item) - 1)
                            .filter((index) => Number.isInteger(index) && index >= 0 && index < picked.length)
                            .map((index) => picked[index]);
                        if (wanted.length === 0)
                            return;
                        runtime.run(call('registerPapers', [projectDir, wanted]).then((stored) => runtime.notify(`已登记 ${stored.stored} 篇文献`)));
                    })();
                }
                catch (error) {
                    runtime.notifyError(error);
                }
            },
            setupTranslate: () => {
                try {
                    const projectDir = requireProjectDir(ctx);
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
                        ], '建立');
                        if (values === null)
                            return;
                        runtime.run(call('translateWorkspace', [projectDir, { source: fieldText(values, 'source'), target: fieldText(values, 'target'), targetLang: values.targetLang, engine: values.engine }])
                            .then(() => runtime.notify('翻译工作区已建立')));
                    })();
                }
                catch (error) {
                    runtime.notifyError(error);
                }
            },
            startTranslate: () => {
                try {
                    const projectDir = requireProjectDir(ctx);
                    runtime.notifyBusy('正在调用宿主当前模型翻译下一节…');
                    runtime.run(call('translateContinue', [projectDir]).then((result) => {
                        runtime.notify(result.done ? '全部章节已翻译' : `已写回 ${result.written}`);
                    }));
                }
                catch (error) {
                    runtime.notifyError(error);
                }
            },
            startWorkflow: () => {
                try {
                    const projectDir = requireProjectDir(ctx);
                    runtime.run(call('workflowStart', [projectDir, '']).then(() => runtime.notify('工作流已启动')));
                }
                catch (error) {
                    runtime.notifyError(error);
                }
            },
            approveGate: (step) => {
                try {
                    const projectDir = requireProjectDir(ctx);
                    runtime.run(call('workflowApprove', [projectDir, step, 'approve', '']).then(() => runtime.notify('已记录：确认继续')));
                }
                catch (error) {
                    runtime.notifyError(error);
                }
            },
            reviseGate: (step) => {
                try {
                    const projectDir = requireProjectDir(ctx);
                    void (async () => {
                        const values = await runtime.ask('提交修改意见', [{ name: 'comment', label: '要改什么', kind: 'area', required: true, hint: '会记进 .mma/workflow.json，该步骤继续停在等你拍板' }], '记录意见');
                        if (values === null)
                            return;
                        runtime.run(call('workflowApprove', [projectDir, step, 'revise', fieldText(values, 'comment')]).then(() => runtime.notify('已记录修改意见')));
                    })();
                }
                catch (error) {
                    runtime.notifyError(error);
                }
            },
            /** 一键 ensemble 审稿：N 路独立评审 → Area Chair 元审 → 数值维度取均值 → 反思精炼。 */
            startReview: () => {
                try {
                    const projectDir = requireProjectDir(ctx);
                    void (async () => {
                        const status = await call('reviewStatus', [projectDir]);
                        const round = status.rounds.reduce((max, item) => Math.max(max, item.round), 0) + 1;
                        const lastExecutor = [...status.rounds].reverse().find((item) => typeof item.executor === 'string' && item.executor.length > 0)?.executor ?? 'deepseek-chat';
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
                        ], '开始审稿');
                        if (values === null)
                            return;
                        const reviewers = Number(values.ensemble);
                        runtime.notifyBusy(`正在跑 ${values.ensemble} 路审稿（含元审与反思）…`);
                        runtime.run(call('reviewRun', [projectDir, round, values.executor.trim(), Number.isFinite(reviewers) ? reviewers : 0]).then((result) => {
                            runtime.notify(`第 ${round} 轮审稿完成：${result.round.score} 分（达标线 ${settings.passScore}）${result.passed ? '，已达标' : '，未达标'}`);
                        }));
                    })();
                }
                catch (error) {
                    runtime.notifyError(error);
                }
            },
            makeFixTasks: () => {
                try {
                    const projectDir = requireProjectDir(ctx);
                    runtime.notifyBusy('正在把审稿意见转成修改清单…');
                    runtime.run(call('reviewFixTasks', [projectDir, {}]).then((result) => {
                        runtime.notify(`已生成 ${result.tasks.length} 条修改任务：${result.file}`);
                    }));
                }
                catch (error) {
                    runtime.notifyError(error);
                }
            },
            generateIdeas: () => {
                try {
                    const projectDir = requireProjectDir(ctx);
                    void (async () => {
                        const values = await runtime.ask('生成研究想法', [
                            { name: 'direction', label: '本轮研究方向（可留空）', kind: 'area', placeholder: '在不增加标注成本的前提下提升小样本泛化' },
                            { name: 'count', label: '生成数量', kind: 'number', initial: String(settings.ideaCount), hint: `上限 20；每个想法都会做多轮反思` },
                            { name: 'reflections', label: '每个想法的反思轮数', kind: 'number', initial: String(settings.ideaReflections) },
                        ], '开始生成');
                        if (values === null)
                            return;
                        const count = Number(values.count);
                        const reflections = Number(values.reflections);
                        runtime.notifyBusy(`正在生成 ${values.count} 个想法（逐个多轮反思，会比较慢）…`);
                        runtime.run(call('generateIdeas', [
                            projectDir,
                            { direction: fieldText(values, 'direction'), ...(Number.isFinite(count) ? { count } : {}), ...(Number.isFinite(reflections) ? { reflections } : {}) },
                        ]).then((result) => runtime.notify(`新增 ${result.added} 个想法，报告已写入 ${result.report}${result.skipped.length > 0 ? `；${result.skipped.length} 个未成功` : ''}`)));
                    })();
                }
                catch (error) {
                    runtime.notifyError(error);
                }
            },
            refineIdea: (name) => {
                try {
                    const projectDir = requireProjectDir(ctx);
                    void (async () => {
                        const values = await runtime.ask(`精炼想法 ${name}`, [{ name: 'instruction', label: '改进要求（可留空）', kind: 'area', placeholder: '换成不需要额外标注数据的做法，并收紧可行性评分' }], '精炼');
                        if (values === null)
                            return;
                        runtime.notifyBusy(`正在精炼 ${name}…`);
                        runtime.run(call('refineIdea', [projectDir, { name, ...(fieldText(values, 'instruction').length > 0 ? { instruction: fieldText(values, 'instruction') } : {}) }]).then(() => runtime.notify('已精炼')));
                    })();
                }
                catch (error) {
                    runtime.notifyError(error);
                }
            },
            removeIdea: (name) => {
                try {
                    const projectDir = requireProjectDir(ctx);
                    void (async () => {
                        const values = await runtime.ask(`删除想法 ${name}`, [{ name: 'confirm', label: '输入想法名以确认删除', required: true, hint: '只删档案里的这一条，报告会被重渲染' }], '删除');
                        if (values === null || fieldText(values, 'confirm') !== name)
                            return;
                        runtime.run(call('removeIdea', [projectDir, name]).then(() => runtime.notify(`已删除 ${name}`)));
                    })();
                }
                catch (error) {
                    runtime.notifyError(error);
                }
            },
            checkNovelty: (name) => {
                try {
                    const projectDir = requireProjectDir(ctx);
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
                        ], '开始验证');
                        if (values === null)
                            return;
                        const rounds = Number(values.rounds);
                        runtime.notifyBusy('正在多轮检索并判定新颖性…');
                        runtime.run(call('checkNovelty', [
                            projectDir,
                            { name, engine: values.engine, ...(Number.isFinite(rounds) ? { rounds } : {}) },
                        ]).then((result) => runtime.notify(`判定：${result.verdict.novel ? '新颖' : '与已有工作重叠'}；命中 ${result.verdict.evidence.length} 篇，报告在 ${result.report}`)));
                    })();
                }
                catch (error) {
                    runtime.notifyError(error);
                }
            },
            planExperiments: () => {
                try {
                    const projectDir = requireProjectDir(ctx);
                    void (async () => {
                        const values = await runtime.ask('规划实验闭环', [
                            { name: 'script', label: '主实验脚本', placeholder: 'code/experiment.py', hint: '留空则按目录内容自动挑一个最像的' },
                            { name: 'idea', label: '绑定想法名（可留空）', placeholder: 'layer_wise_lr' },
                        ], '生成计划');
                        if (values === null)
                            return;
                        const input = {};
                        if (fieldText(values, 'script').length > 0)
                            input.script = fieldText(values, 'script');
                        if (fieldText(values, 'idea').length > 0)
                            input.idea = fieldText(values, 'idea');
                        runtime.notifyBusy('正在让模型规划实验清单…');
                        runtime.run(call('planExperiments', [projectDir, input]).then((result) => runtime.notify(`已规划 ${result.plan.length} 次运行`)));
                    })();
                }
                catch (error) {
                    runtime.notifyError(error);
                }
            },
            /** 把想法绑进实验档案，后续每轮改码都以它为靶子。 */
            bindIdea: (name) => {
                try {
                    const projectDir = requireProjectDir(ctx);
                    runtime.run(call('bindExperiment', [projectDir, { idea: name }]).then(() => runtime.notify(`实验已绑定想法 ${name}，切到「实验」页开跑`)));
                }
                catch (error) {
                    runtime.notifyError(error);
                }
            },
            /** 一键推进一步：模型改脚本 → 沙箱执行 → 收结果登记 → 写报告。 */
            stepExperiment: (input) => {
                try {
                    const projectDir = requireProjectDir(ctx);
                    void (async () => {
                        let payload = { ...(input ?? {}) };
                        if (input === undefined) {
                            const values = await runtime.ask('跑下一步实验', [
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
                            ], '开始');
                            if (values === null)
                                return;
                            payload = { ...(fieldText(values, 'note').length > 0 ? { note: fieldText(values, 'note') } : {}), skipCodeChange: values.mode === 'run-only' };
                        }
                        runtime.notifyBusy('正在推进实验（改码 → 运行 → 收结果）…');
                        runtime.run(call('stepExperiment', [projectDir, payload]).then((result) => {
                            runtime.notify(`${result.note}${result.completed ? '；闭环已结束，报告在 ' + result.report : ''}`);
                        }));
                    })();
                }
                catch (error) {
                    runtime.notifyError(error);
                }
            },
            experimentNotes: () => {
                try {
                    const projectDir = requireProjectDir(ctx);
                    runtime.notifyBusy('正在把运行记录整理成论文素材…');
                    runtime.run(call('experimentNotes', [projectDir]).then((result) => runtime.notify(`素材已写入 ${result.report}`)));
                }
                catch (error) {
                    runtime.notifyError(error);
                }
            },
            reopenExperiment: () => {
                try {
                    const projectDir = requireProjectDir(ctx);
                    runtime.run(call('reopenExperiment', [projectDir]).then(() => runtime.notify('已重新开启实验闭环')));
                }
                catch (error) {
                    runtime.notifyError(error);
                }
            },
            replanFigure: (path) => {
                try {
                    const projectDir = requireProjectDir(ctx);
                    void (async () => {
                        const values = await runtime.ask('重绘图表', [
                            { name: 'instruction', label: '重绘要求', kind: 'area', required: true, initial: '保留数据含义，改为更清晰的学术图表', hint: '图表类型、配色、坐标轴、图例等' },
                            { name: 'path', label: '目标图片', initial: path, required: true },
                        ], '开始重绘');
                        if (values === null)
                            return;
                        runtime.notifyBusy('正在调用宿主当前模型重绘图表…');
                        runtime.run(call('figureReplan', [projectDir, fieldText(values, 'path'), fieldText(values, 'instruction')]).then(() => runtime.notify(`图表已重绘：${fieldText(values, 'path')}`)));
                    })();
                }
                catch (error) {
                    runtime.notifyError(error);
                }
            },
        };
        return api;
    };
    const faceCache = new Map();
    const faceFor = (boundSessionId) => {
        const key = boundSessionId ?? '';
        const cached = faceCache.get(key);
        if (cached !== undefined)
            return cached;
        const runtime = createRuntime();
        const built = { api: createApi(boundSessionId, runtime), runtime };
        faceCache.set(key, built);
        return built;
    };
    /**
     * 注册随插件生命周期回收。原来自己攒 disposer 再到 apply 的返回值里逐个调用，
     * 漏一处就是插件卸载后残留一个注册；ctx.effect 把回收绑在插件 fiber 上，
     * 而且注册失败会连带整组回滚。effect 的注册函数返回 disposer 即可。
     */
    const keep = (label, register) => {
        outer.effect(() => {
            const dispose = register();
            return typeof dispose === 'function' ? dispose : undefined;
        }, label);
    };
    /**
     * 右侧栏 tab 注册：两段都走官方公开路径（与 dsh-client-ui-sidebar-browser 同一套）。
     * 类型必须在「声明」阶段就绪，正文槽由 ui-sidebar-right 的 rightbar.session 条目声明，
     * 早于本插件 apply —— 两处都用 inject 等声明，而不是裸 register（裸注册会在槽
     * 尚未声明时抛错，宿主把整个客户端插件判失败）。
     */
    const tabsService = services.sidebarRightTabs;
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
        }));
        // 正文是会话作用域：inject 收到宿主派发的 sessionId，取该会话的 api。
        keep('mathmodel:tab-body', () => services.slots.inject('sidebar.right.pane.tab', () => services.slots.register({
            name: 'sidebar.right.pane.tab',
            key: TAB_ID,
            inject: (sessionId) => {
                const face = faceFor(sessionId);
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
                };
            },
        }, MathModelPanel)));
    }
    else {
        console.warn('mathmodel: 宿主没有 sidebarRightTabs 服务（dsh < 0.2.2 或右栏被禁用），数模论文面板不会出现');
    }
    /**
     * 打开面板：侧栏底部按钮与外部调用共用这一个动作。
     * openTab 会展开右栏并聚焦已有 tab（页 tab 在同一分栏内去重），所以重复点只是回到它。
     */
    const openPanel = () => {
        try {
            services.sidebarRight?.openTab(TAB_ID);
        }
        catch (error) {
            // 没有会话就没有右栏：这一下什么都不做，不要抛到宿主事件里。
            console.warn('mathmodel: 打开数模论文面板失败（通常是没有选中会话）', error);
        }
    };
    // 侧栏底部入口：右栏收起来、引导页被替换时仍有进得去的门（与 chat-import 同款席位）。
    keep('mathmodel:footer-action', () => services.slots.inject('sidebar.footer.action', () => services.slots.register({ name: 'sidebar.footer.action', id: TAB_ID, order: FOOTER_ORDER, label: '数模论文' }, () => {
        const footerIcon = React.createElement(PanelIcon);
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
        }, footerIcon);
    })));
    // 注册已全部挂在 ctx.effect 上，这里只剩 Remote 需要自己拆。
    return async () => {
        await unmountRemote?.();
    };
}
return module.exports})()
return __panel
}});
