import { basename, extname, join } from 'node:path';
import { PROJECT_FILE } from './project.js';
import { listFiles, readTextFile } from './fs.js';
import { resolveInside } from './paths.js';
const ENGINE_BY_EXT = { '.typ': 'typst', '.tex': 'latex', '.md': 'markdown' };
const PAPER_BASENAMES = ['main.typ', 'main.tex', 'paper.tex', 'main.md', 'paper.md', 'report.tex', '手稿.md', '论文.md'];
const CODE_PATTERN = /\.(py|jl|m|R|r|ipynb|ts|js|rs|go|java|cpp|c|pas)$/i;
const FIGURE_PATTERN = /\.(png|jpe?g|gif|webp|svg|pdf)$/i;
const CONTEST_PATTERN = /(问题\s*[一二三四五六123456]|[Pp]roblem\s*[ABCabc123]|赛题|建模竞赛|cumcm|icu|mcm-icm)/;
const CJK_PATTERN = /[\u3400-\u9fff\u3040-\u30ff]/;
const IGNORED_DIRS = /^(node_modules|\.git|\.mma|dist|build|out|__pycache__|\.venv|venv|\.cache|\.idea)$/;
/** 一个目录名要成为某类产物目录，至少要有这么多文件，避免把随便的文件夹当成 code/ */
const MIN_DIR_FILES = 1;
const MAX_SCAN_FILES = 4000;
const MAX_SNIFF_CHARS = 24_000;
function relOf(root, abs) {
    return abs.slice(root.length + 1).split(/[\\/]/).join('/');
}
function keep(rel) {
    return !rel.split('/').some((segment) => IGNORED_DIRS.test(segment));
}
/** 扫一遍工作区，推出初始化该填什么。缺线索只是回退默认值，不报错。 */
export async function probeWorkspace(root, signal) {
    signal?.throwIfAborted();
    const absolute = await listFiles(root, '扫描工作区', signal);
    const relative = absolute.slice(0, MAX_SCAN_FILES).map((file) => relOf(root, file)).filter(keep);
    const engines = new Map();
    const named = [];
    const inPaperDir = [];
    const other = [];
    const dirCounts = new Map();
    let codeFiles = 0;
    let figureFiles = 0;
    let hasRegistry = false;
    let hasLibrary = false;
    for (const rel of relative) {
        const name = basename(rel);
        const ext = `.${name.split('.').pop()?.toLowerCase() ?? ''}`;
        const top = rel.includes('/') ? rel.slice(0, rel.indexOf('/')) : '';
        if (top.length > 0)
            dirCounts.set(top, (dirCounts.get(top) ?? 0) + 1);
        if (CODE_PATTERN.test(name))
            codeFiles += 1;
        if (FIGURE_PATTERN.test(name))
            figureFiles += 1;
        if (name === 'registry.json')
            hasRegistry = true;
        if (name === 'papers.json')
            hasLibrary = true;
        if (ext in ENGINE_BY_EXT) {
            engines.set(ENGINE_BY_EXT[ext], (engines.get(ENGINE_BY_EXT[ext]) ?? 0) + 1);
            if (PAPER_BASENAMES.includes(name.toLowerCase()))
                named.push(rel);
            else if (/(^|[\\/])(paper|manuscript|reports?)([\\/]|$)/i.test(rel))
                inPaperDir.push(rel);
            else
                other.push(rel);
        }
    }
    const paperCandidates = [...named, ...inPaperDir, ...other].slice(0, 10);
    const sniffed = await sniff(root, paperCandidates.slice(0, 6), signal);
    // .mma/ 被列在忽略目录里（不参与形态探测），所以初始化标记要单独查。
    const projectFile = (await readTextFile(join(root, PROJECT_FILE), '读取项目配置', signal)) !== null;
    return {
        initialized: projectFile,
        engine: rankEngine(engines),
        paperCandidates,
        codeFiles,
        figureFiles,
        hasRegistry,
        hasLibrary,
        language: sniffed.language,
        looksLikeContest: sniffed.contest,
        kindSuggested: sniffed.contest ? 'contest' : 'paper',
        suggestedTitle: sniffed.title ?? prettify(basename(root.replace(/[\\/]+$/, ''))),
        dirs: detectDirs(dirCounts),
    };
}
/** 读前几个正文样本：判语言、判赛题、抓第一个标题当项目名。 */
async function sniff(root, files, signal) {
    let language = 'zh';
    let contest = false;
    let title = null;
    let latinOnly = true;
    for (const rel of files) {
        const target = resolveInside(root, rel);
        if (target === null)
            continue;
        const text = await readTextFile(target, '嗅探正文', signal);
        if (text === null)
            continue;
        const head = text.slice(0, MAX_SNIFF_CHARS);
        if (CJK_PATTERN.test(head))
            language = 'zh';
        else if (latinOnly && /[A-Za-z]{4,}/.test(head)) {
            language = 'en';
            latinOnly = false;
        }
        if (!contest && CONTEST_PATTERN.test(head))
            contest = true;
        if (title === null)
            title = firstHeading(extname(rel).toLowerCase(), head);
    }
    return { language, contest, title };
}
/** 各引擎的标题写法：Typst `= 标题` / `#set text(...)`，LaTeX `\title{}` 或 `\section{}`，Markdown `# 标题`。 */
function firstHeading(ext, text) {
    const patterns = ext === '.tex'
        ? [/\\title\s*\{([^}]*)\}/, /\\section\s*\*\s*\{([^}]*)\}/, /\\section\s*\{([^}]*)\}/]
        : ext === '.typ'
            ? [/^\s*=\s*(.+)$/m, /^#\s*(.+)$/m]
            : [/^\s*#\s+(.+)$/m, /^\s*##\s+(.+)$/m];
    for (const pattern of patterns) {
        const match = pattern.exec(text);
        const value = match?.[1]?.replace(/[{}]/g, '').trim();
        if (value !== undefined && value.length > 2 && value.length <= 200)
            return value;
    }
    return null;
}
/** 多引擎共存时按作者主用的排：Typst > LaTeX > Markdown。 */
function rankEngine(engines) {
    let best = null;
    let bestWeight = 0;
    for (const [engine, count] of engines) {
        const weight = count * (engine === 'typst' ? 3 : engine === 'latex' ? 2 : 1);
        if (weight > bestWeight) {
            best = engine;
            bestWeight = weight;
        }
    }
    return best;
}
const DIR_PATTERNS = [
    ['code', [/^code$/i, /^src$/i, /^scripts?$/i, /^程序$/i, /代码/]],
    ['figures', [/^figures?$/i, /^figs?$/i, /^images?$/i, /图表/]],
    ['results', [/^results?$/i, /^output$/i, /结果/]],
    ['paper', [/^paper$/i, /^manuscript$/i, /^report$/i, /论文/]],
    ['reports', [/^reports?$/i, /报告/]],
    ['library', [/^library$/i, /^refs?$/i, /^literature$/i, /^papers$/i, /文献/]],
];
function detectDirs(dirCounts) {
    const ranked = [...dirCounts.entries()].filter(([, count]) => count >= MIN_DIR_FILES).sort((a, b) => b[1] - a[1]);
    const found = {};
    for (const [kind, patterns] of DIR_PATTERNS) {
        const hit = ranked.find(([dir]) => patterns.some((pattern) => pattern.test(dir)));
        if (hit !== undefined)
            found[kind] = hit[0];
    }
    return found;
}
function prettify(raw) {
    const cleaned = raw.replace(/^[-_.\s]+|[-_.\s]+$/g, '').replace(/[-_]+/g, ' ').trim();
    if (cleaned.length === 0)
        return '未命名项目';
    return cleaned.length > 200 ? cleaned.slice(0, 200) : cleaned;
}
/** 探测结果 + 用户改动 → 可提交的初始化输入。全部字段都有值，面板可以一键确认。 */
export function initFromProbe(probe, overrides = {}) {
    const kind = overrides.kind ?? probe.kindSuggested;
    const title = overrides.title?.trim() ?? '';
    return {
        kind,
        title: title.length > 0 ? title : probe.suggestedTitle,
        language: overrides.language ?? probe.language,
        engine: overrides.engine ?? probe.engine ?? 'typst',
        ...(overrides.contest === undefined || overrides.contest.trim().length === 0 ? {} : { contest: overrides.contest.trim() }),
        ...(overrides.subProblems === undefined ? {} : { subProblems: overrides.subProblems }),
    };
}
/** 探测到的目录覆盖默认骨架目录；没探测到的保持默认。 */
export function dirsFromProbe(probe, defaults) {
    const next = { ...defaults };
    for (const [key, value] of Object.entries(probe.dirs)) {
        if (typeof value === 'string' && value.trim().length > 0)
            next[key] = value;
    }
    return next;
}
