import { MMA_ERROR_CODES, MathModelError, toIoError } from '../errors.js';
import { readTextFile, writeTextAtomic } from '../fs.js';
import { resolveInside } from '../paths.js';
import { asInteger, asString } from '../parse.js';
export const IDEAS_FILE = '.mma/ideas.json';
export const HARD_MAX_IDEAS = 200;
export const IDEA_NAME_PATTERN = /^[a-z0-9][a-z0-9_.-]{0,63}$/;
const MAX_TITLE = 300;
const MAX_EXPERIMENT = 6000;
const MAX_MOTIVATION = 4000;
const SUMMARY_CHARS = 260;
function ideasPath(root) {
    return resolveInside(root, IDEAS_FILE);
}
/** 把模型给的 Name 规范成合法标识：小写、去空格、只留 [a-z0-9_.-]。 */
export function normalizeIdeaName(raw) {
    const slug = raw
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[\s]+/g, '_')
        .replace(/[^a-z0-9_.-]+/g, '')
        .replace(/_{2,}/g, '_')
        .replace(/^[_.-]+|[_.-]+$/g, '')
        .slice(0, 64);
    return slug.length > 0 ? slug : `idea-${Date.now().toString(36)}`;
}
/** 校验一条落盘的想法；返回违规描述，空数组表示合法。 */
export function validateIdea(idea, where) {
    const violations = [];
    if (typeof idea !== 'object' || idea === null || Array.isArray(idea))
        return [`${where} 不是对象`];
    const record = idea;
    if (typeof record.name !== 'string' || !IDEA_NAME_PATTERN.test(record.name)) {
        violations.push(`${where}.name 必须匹配 ${IDEA_NAME_PATTERN}（小写、无空格）`);
    }
    if (typeof record.title !== 'string' || record.title.trim().length === 0)
        violations.push(`${where}.title 不能为空`);
    else if (record.title.length > MAX_TITLE)
        violations.push(`${where}.title 不能超过 ${MAX_TITLE} 个字符`);
    if (typeof record.experiment !== 'string' || record.experiment.trim().length === 0) {
        violations.push(`${where}.experiment 不能为空`);
    }
    else if (record.experiment.length > MAX_EXPERIMENT) {
        violations.push(`${where}.experiment 不能超过 ${MAX_EXPERIMENT} 个字符`);
    }
    for (const field of ['interestingness', 'feasibility', 'novelty']) {
        const value = record[field];
        if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 10) {
            violations.push(`${where}.${field} 必须是 1 到 10 的整数`);
        }
    }
    if (record.novel !== undefined && typeof record.novel !== 'boolean')
        violations.push(`${where}.novel 必须是布尔值`);
    if (record.score !== undefined && (typeof record.score !== 'number' || record.score < 0 || record.score > 10)) {
        violations.push(`${where}.score 必须是 0 到 10 的数值`);
    }
    if (record.evidence !== undefined) {
        if (!Array.isArray(record.evidence) || !record.evidence.every((key) => typeof key === 'string')) {
            violations.push(`${where}.evidence 必须是字符串数组`);
        }
    }
    if (typeof record.createdAt !== 'string' || Number.isNaN(Date.parse(record.createdAt))) {
        violations.push(`${where}.createdAt 必须是 ISO 8601 时间`);
    }
    return violations;
}
function parseArchive(raw, path) {
    let data;
    try {
        data = JSON.parse(raw);
    }
    catch (error) {
        throw new MathModelError(MMA_ERROR_CODES.INVALID_PROJECT, `${IDEAS_FILE} 不是合法 JSON：${path}`, { cause: error });
    }
    const ideas = data?.ideas;
    if (typeof data !== 'object' || data === null || !Array.isArray(ideas)) {
        throw new MathModelError(MMA_ERROR_CODES.INVALID_PROJECT, `${IDEAS_FILE} 缺少 ideas 数组：${path}`);
    }
    ideas.forEach((idea, index) => {
        const violations = validateIdea(idea, `ideas[${index}]`);
        if (violations.length > 0) {
            throw new MathModelError(MMA_ERROR_CODES.INVALID_PROJECT, `想法档案不合法（${path}）：${violations.join('；')}`);
        }
    });
    return { version: 1, ...(typeof data.direction === 'string' ? { direction: data.direction } : {}), ideas, updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : '' };
}
/** 读想法档案；还没有生成过返回空档案而不是报错。 */
export async function readIdeas(root, signal) {
    const path = ideasPath(root);
    if (path === null)
        throw new MathModelError(MMA_ERROR_CODES.INVALID_PROJECT, `想法档案路径超出项目目录：${IDEAS_FILE}`);
    const raw = await readTextFile(path, '读取想法档案', signal);
    if (raw === null)
        return { version: 1, ideas: [], updatedAt: '' };
    return parseArchive(raw, path);
}
export async function writeIdeas(root, archive, signal) {
    signal?.throwIfAborted();
    const path = ideasPath(root);
    if (path === null)
        throw new MathModelError(MMA_ERROR_CODES.INVALID_PROJECT, `想法档案路径超出项目目录：${IDEAS_FILE}`);
    const next = {
        version: 1,
        ...(archive.direction === undefined ? {} : { direction: archive.direction }),
        ideas: archive.ideas.slice(-HARD_MAX_IDEAS),
        updatedAt: new Date().toISOString(),
    };
    try {
        await writeTextAtomic(path, `${JSON.stringify(next, null, 2)}\n`, signal);
    }
    catch (error) {
        if (error instanceof MathModelError)
            throw error;
        throw toIoError(error, '写入想法档案', path);
    }
    return next;
}
/** 按 name 覆盖并入档案；返回新增数、更新数与当前清单。 */
export async function upsertIdeas(root, incoming, direction, signal) {
    const existing = await readIdeas(root, signal);
    const byName = new Map(existing.ideas.map((idea) => [idea.name, idea]));
    let added = 0;
    let updated = 0;
    for (const idea of incoming) {
        const previous = byName.get(idea.name);
        // 覆盖时保留已经判定过的 novel / evidence，重新生成想法不该把结论冲掉。
        const merged = previous === undefined ? idea : {
            ...idea,
            ...(previous.novel === undefined ? {} : { novel: previous.novel }),
            ...(previous.evidence === undefined || previous.evidence.length === 0 ? {} : { evidence: previous.evidence }),
            ...(previous.score === undefined ? {} : { score: previous.score }),
        };
        if (previous === undefined)
            added += 1;
        else
            updated += 1;
        byName.set(idea.name, merged);
    }
    const archive = await writeIdeas(root, {
        version: 1,
        ...(direction === undefined || direction.trim().length === 0
            ? existing.direction === undefined ? {} : { direction: existing.direction }
            : { direction: direction.trim() }),
        ideas: [...byName.values()],
        updatedAt: existing.updatedAt,
    }, signal);
    return { archive, added, updated };
}
/**
 * 把模型的原始 JSON 洗成一条合法想法。字段缺失或越界时取保守值，
 * 不因为一个数字就丢掉整条想法。
 */
export function toIdea(value, createdAt, motivation) {
    if (typeof value !== 'object' || value === null || Array.isArray(value))
        return null;
    const record = value;
    const rawName = asString(record.Name ?? record.name);
    const title = asString(record.Title ?? record.title).trim().slice(0, MAX_TITLE);
    const experiment = asString(record.Experiment ?? record.experiment).trim().slice(0, MAX_EXPERIMENT);
    if (rawName.trim().length === 0 || title.length === 0 || experiment.length === 0)
        return null;
    const note = (motivation ?? asString(record.THOUGHT ?? record.thought ?? record.Motivation ?? record.motivation)).trim();
    return {
        name: normalizeIdeaName(rawName),
        title,
        experiment,
        interestingness: asInteger(record.Interestingness ?? record.interestingness, 1, 10, 5),
        feasibility: asInteger(record.Feasibility ?? record.feasibility, 1, 10, 5),
        novelty: asInteger(record.Novelty ?? record.novelty, 1, 10, 5),
        ...(note === undefined || note.length === 0 ? {} : { motivation: note.slice(0, MAX_MOTIVATION) }),
        createdAt,
    };
}
export function ideaTotalScore(idea) {
    return idea.interestingness + idea.feasibility + idea.novelty;
}
/** 档案转成回喂给模型的清单串（AI-Scientist 的 prev_ideas_string）。 */
export function ideasToPromptBlock(ideas) {
    if (ideas.length === 0)
        return '(还没有生成任何想法)';
    return ideas
        .map((idea) => {
        const judged = idea.novel === undefined ? '' : `\nNovel: ${idea.novel ? 'yes' : 'no'}`;
        const scored = idea.score === undefined ? '' : `\nScore: ${idea.score}`;
        return `${JSON.stringify({ Name: idea.name, Title: idea.title, Experiment: idea.experiment.slice(0, SUMMARY_CHARS), Interestingness: idea.interestingness, Feasibility: idea.feasibility, Novelty: idea.novelty })}${judged}${scored}`;
    })
        .join('\n\n');
}
/** 有任何想法带过对擂数据时，表格才多出「对擂胜率」列，排序也改成胜率优先。 */
function duelAware(ideas) {
    return ideas.some((idea) => idea.duelBattles !== undefined && idea.duelBattles > 0);
}
function duelWinRate(idea) {
    if (idea.duelBattles === undefined || idea.duelBattles <= 0)
        return null;
    return (idea.duelWins ?? 0) / idea.duelBattles;
}
/** 渲染 reports/IDEA_REPORT.md。步骤完成度由这个文件是否存在推导。 */
export function renderIdeaReport(archive, projectTitle) {
    const withDuel = duelAware(archive.ideas);
    const ranked = [...archive.ideas].sort((a, b) => {
        if (withDuel) {
            const ra = duelWinRate(a) ?? -1;
            const rb = duelWinRate(b) ?? -1;
            if (ra !== rb)
                return rb - ra;
        }
        return ideaTotalScore(b) - ideaTotalScore(a);
    });
    const sortNote = withDuel ? '按「对擂胜率 → 三项总分」排序' : '按「重要性 + 可行性 + 新颖性」总分排序';
    const lines = [
        `# 研究想法清单`,
        '',
        `项目：${projectTitle}`,
        archive.direction === undefined || archive.direction.trim().length === 0 ? '' : `研究方向：${archive.direction.trim()}`,
        `更新时间：${archive.updatedAt}`,
        '',
        `共 ${ranked.length} 个想法，${sortNote}。三项均为模型自评的 1–10 分，偏保守。`,
        '',
        withDuel
            ? '| # | 名称 | 标题 | 重要性 | 可行性 | 新颖性 | 总分 | 对擂胜率 | 新颖性判定 |'
            : '| # | 名称 | 标题 | 重要性 | 可行性 | 新颖性 | 总分 | 新颖性判定 |',
        withDuel ? '|---|---|---|---|---|---|---|---|---|' : '|---|---|---|---|---|---|---|---|',
    ];
    ranked.forEach((idea, index) => {
        const verdict = idea.novel === undefined ? '未判定' : idea.novel ? '通过' : '撞车';
        const rate = duelWinRate(idea);
        const duelCell = rate === null ? '—' : `${(rate * 100).toFixed(0)}%（${String(idea.duelWins ?? 0)}/${String(idea.duelBattles)}）`;
        const base = `| ${index + 1} | \`${idea.name}\` | ${idea.title.replace(/\|/g, '\\|')} | ${idea.interestingness} | ${idea.feasibility} | ${idea.novelty} | ${ideaTotalScore(idea)} |`;
        lines.push(withDuel ? `${base} ${duelCell} | ${verdict} |` : `${base} ${verdict} |`);
    });
    for (const idea of ranked) {
        lines.push('', `## ${idea.title}`, '', `标识：\`${idea.name}\``, '');
        if (idea.motivation !== undefined && idea.motivation.trim().length > 0) {
            lines.push('### 动机', '', idea.motivation.trim(), '');
        }
        lines.push('### 实验方案', '', idea.experiment.trim(), '');
        if (idea.evidence !== undefined && idea.evidence.length > 0) {
            lines.push('### 新颖性判定依据', '', `对照文献：${idea.evidence.map((key) => `\`${key}\``).join('、')}`, '');
        }
    }
    return `${lines.filter((line, index) => !(line === '' && index > 0 && lines[index - 1] === '')).join('\n')}\n`;
}
