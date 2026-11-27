import { scanNumbers, matchesWithin } from '../numbers.js';
import { readableText } from '../checks/types.js';
import { textHasTerm } from '../glossary.js';
import { chaptersOf, maskMath, normalizeFormula } from './segments.js';
import { loadPairs } from './workspace.js';
/**
 * 数字保真（RetainPDF 的口径「宁漏勿误」）：源文的数在译文里必须能找到。
 * 量级词做数值归一——「3.2万」与「32,000」、「2.1 billion」与「21亿」等值；
 * 百分数两种口径（95% 与 0.95）都对得上；0–10 的裸整数豁免
 * （「第 3 步」译成「第三步」是合法的行文选择，追着报全是噪声）。
 */
const SCALE_SUFFIX = [
    [/^\s*trillion\b/i, 1e12],
    [/^\s*billion\b/i, 1e9],
    [/^\s*million\b/i, 1e6],
    [/^\s*thousand\b/i, 1e3],
    [/^\s*万亿/, 1e12],
    [/^\s*亿/, 1e8],
    [/^\s*万/, 1e4],
];
function scanProseNumbers(prose, startLine) {
    const out = [];
    const lines = prose.split('\n');
    for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i];
        for (const number of scanNumbers(line, startLine + i)) {
            const rest = line.slice(number.index + number.text.length);
            let mult = 1;
            for (const [pattern, value] of SCALE_SUFFIX) {
                if (pattern.test(rest)) {
                    mult = value;
                    break;
                }
            }
            out.push({ number, mult });
        }
    }
    return out;
}
function candidatesOf(item) {
    const bases = item.number.percent ? [item.number.value, item.number.value / 100] : [item.number.value];
    return item.mult === 1 ? bases : bases.map((base) => base * item.mult);
}
function isExempt(item) {
    return !item.number.percent && item.mult === 1 && Number.isInteger(item.number.value) && item.number.value >= 0 && item.number.value <= 10;
}
function numbersMatched(source, targets, digits) {
    for (const a of candidatesOf(source)) {
        for (const target of targets) {
            for (const b of candidatesOf(target)) {
                if (matchesWithin(a, b, digits))
                    return true;
            }
        }
    }
    return false;
}
const CJK = /[\u3400-\u4dbf\u4e00-\u9fff]/g;
const LETTER = /[A-Za-z\u3400-\u4dbf\u4e00-\u9fff]/g;
function nonWsLength(text) {
    return text.replace(/\s+/g, '').length;
}
function cjkRatio(text) {
    const nonWs = text.replace(/\s+/g, '');
    if (nonWs.length === 0)
        return 0;
    return (text.match(CJK)?.length ?? 0) / nonWs.length;
}
/** 字母（含 CJK）占比：区分散文与数据表。数据表段落不做「未翻译残留」判定。 */
function letterFraction(text) {
    const nonWs = text.replace(/\s+/g, '');
    if (nonWs.length === 0)
        return 0;
    return (text.match(LETTER)?.length ?? 0) / nonWs.length;
}
function preview(text, max = 40) {
    const oneLine = text.replace(/\s+/g, ' ').trim();
    return oneLine.length > max ? `${oneLine.slice(0, max)}…` : oneLine;
}
function where(section) {
    return section.heading ? `「${section.heading}」` : `第 ${section.line} 行起的一节`;
}
/** 把公式掩成空白后的正文：数字与术语只看散文，公式归公式检查管。 */
function proseWithoutMath(section, adapter) {
    return maskMath(section.prose, adapter.mathSpans(section.prose));
}
function sectionNumbers(section, adapter) {
    return scanProseNumbers(proseWithoutMath(section, adapter), section.bodyStart);
}
/**
 * 漏译与空节：源文的每个章节在译文中都要有对应物（按章节顺序对齐）。
 * 译文文件不存在、章节缺失、章节没写正文，都归入这一项。
 */
function segmentIssues(ctx) {
    const issues = [];
    for (const pair of ctx.pairs) {
        if (pair.target === null) {
            issues.push({
                code: 'TRANSLATE_SEGMENT_MISSING',
                severity: 'error',
                file: pair.file,
                message: `译文缺少对应文件（源文：${pair.file}）`,
                hint: '译文按源文的相对路径写在译文一侧；文件或目录路径见 mma_translate 的返回值',
            });
            continue;
        }
        const source = chaptersOf(pair.source, ctx.adapter);
        const target = chaptersOf(pair.target, ctx.adapter);
        for (let i = 0; i < source.length; i += 1) {
            const label = where(source[i]);
            if (i >= target.length) {
                issues.push({
                    code: 'TRANSLATE_SEGMENT_MISSING',
                    severity: 'error',
                    file: pair.file,
                    line: source[i].line,
                    message: `源文${label}在译文中没有对应章节`,
                    hint: '按章节顺序翻译，译文与源文的章节一一对应；补上这一节后再查',
                });
            }
            else if (nonWsLength(target[i].prose) < 10 && nonWsLength(source[i].prose) >= 10) {
                issues.push({
                    code: 'TRANSLATE_SEGMENT_MISSING',
                    severity: 'error',
                    file: pair.file,
                    line: source[i].line,
                    message: `源文${label}没有翻译（译文对应章节没有正文）`,
                    hint: '翻译这一节并写进译文；不要留空节',
                });
            }
        }
    }
    return issues;
}
/** 节级长度比对：源文散文量足够而译文只剩零头，多半是截断或漏译了大段。 */
function truncatedIssues(ctx) {
    const issues = [];
    for (const pair of ctx.pairs) {
        if (pair.target === null)
            continue;
        const source = chaptersOf(pair.source, ctx.adapter);
        const target = chaptersOf(pair.target, ctx.adapter);
        for (let i = 0; i < Math.min(source.length, target.length); i += 1) {
            const sourceLength = nonWsLength(source[i].prose);
            const targetLength = nonWsLength(target[i].prose);
            if (sourceLength >= 200 && targetLength < sourceLength * 0.15) {
                issues.push({
                    code: 'TRANSLATE_TRUNCATED',
                    severity: 'error',
                    file: pair.file,
                    line: source[i].line,
                    message: `源文${where(source[i])}约 ${sourceLength} 字，译文只有 ${targetLength} 字，疑似截断或漏译`,
                    hint: '逐段核对这一节；译文长度应与源文内容相当（英译中约为源文的三到六成）',
                });
            }
        }
    }
    return issues;
}
function numberIssues(ctx) {
    const issues = [];
    for (const pair of ctx.pairs) {
        if (pair.target === null)
            continue;
        const source = chaptersOf(pair.source, ctx.adapter);
        const target = chaptersOf(pair.target, ctx.adapter);
        for (let i = 0; i < Math.min(source.length, target.length); i += 1) {
            const targetNumbers = sectionNumbers(target[i], ctx.adapter);
            const seen = new Set();
            for (const item of sectionNumbers(source[i], ctx.adapter)) {
                if (isExempt(item))
                    continue;
                const key = `${item.number.text}:${item.number.percent ? '%' : ''}:${item.mult}`;
                if (seen.has(key))
                    continue;
                if (numbersMatched(item, targetNumbers, ctx.options.valueMatchDigits))
                    continue;
                seen.add(key);
                issues.push({
                    code: 'TRANSLATE_NUMBER_CHANGED',
                    severity: 'error',
                    file: pair.file,
                    line: item.number.line,
                    message: `源文的数值 ${item.number.text}${item.number.percent ? '%' : ''} 没有出现在对应译文里`,
                    hint: '翻译必须保真数值：逐字保留，或做等值换算（万/亿/billion 等）；确认译文包含这个数',
                });
            }
        }
    }
    return issues;
}
/** 公式保真：源文公式（行间与行内）必须逐字出现在译文，空白差异不算改动。 */
function mathIssues(ctx) {
    const issues = [];
    for (const pair of ctx.pairs) {
        if (pair.target === null)
            continue;
        const source = chaptersOf(pair.source, ctx.adapter);
        const target = chaptersOf(pair.target, ctx.adapter);
        for (let i = 0; i < Math.min(source.length, target.length); i += 1) {
            const targetContents = new Set(ctx.adapter.mathSpans(target[i].prose).map((span) => normalizeFormula(span.content)).filter((content) => content.length > 0));
            const seen = new Set();
            for (const span of ctx.adapter.mathSpans(source[i].prose)) {
                const content = normalizeFormula(span.content);
                if (content.length === 0 || seen.has(content))
                    continue;
                seen.add(content);
                if (targetContents.has(content))
                    continue;
                issues.push({
                    code: 'TRANSLATE_MATH_CHANGED',
                    severity: 'error',
                    file: pair.file,
                    line: span.line + source[i].bodyStart - 1,
                    message: `源文的${span.display ? '行间' : '行内'}公式在译文中找不到：${preview(span.content)}`,
                    hint: '公式必须原样保留（命令、下标、标点），只翻译公式周围的文字',
                });
            }
        }
    }
    return issues;
}
/** 代码保护（RetainPDF 四道防线的检查侧）：代码块逐字保留，不翻译、不改写。 */
function codeIssues(ctx) {
    const issues = [];
    for (const pair of ctx.pairs) {
        if (pair.target === null)
            continue;
        const targetContents = new Set(ctx.adapter
            .codeBlocks(pair.target.text)
            .map((block) => block.content.replace(/\r\n/g, '\n').trim())
            .filter((content) => content.length > 0));
        const seen = new Set();
        for (const block of ctx.adapter.codeBlocks(pair.source.text)) {
            const content = block.content.replace(/\r\n/g, '\n').trim();
            if (content.length === 0 || seen.has(content))
                continue;
            seen.add(content);
            if (targetContents.has(content))
                continue;
            issues.push({
                code: 'TRANSLATE_CODE_CHANGED',
                severity: 'error',
                file: pair.file,
                line: block.line,
                message: `源文的代码块在译文中被改动或丢失：${preview(content)}`,
                hint: '代码不翻译，逐字保留（含缩进与换行）；确认译文原样粘贴',
            });
        }
    }
    return issues;
}
function citeIssues(ctx) {
    const issues = [];
    for (const pair of ctx.pairs) {
        if (pair.target === null)
            continue;
        const targetKeys = new Set(ctx.adapter.citations(readableText(pair.target, ctx.adapter)).flatMap((ref) => ref.keys));
        const reported = new Set();
        for (const ref of ctx.adapter.citations(readableText(pair.source, ctx.adapter))) {
            for (const key of ref.keys) {
                if (targetKeys.has(key) || reported.has(key))
                    continue;
                reported.add(key);
                issues.push({
                    code: 'TRANSLATE_CITE_MISSING',
                    severity: 'error',
                    file: pair.file,
                    line: ref.line,
                    message: `源文的引用键 ${key} 在译文中丢失`,
                    hint: '引用键不翻译，原样保留（@key、\\cite{key}、[@key]）；确认译文包含它',
                });
            }
        }
    }
    return issues;
}
function labelIssues(ctx) {
    const issues = [];
    for (const pair of ctx.pairs) {
        if (pair.target === null)
            continue;
        const targetKeys = ctx.adapter.definedLabelKeys([pair.target]);
        const missing = [...ctx.adapter.definedLabelKeys([pair.source])].filter((key) => !targetKeys.has(key)).sort();
        for (const key of missing) {
            issues.push({
                code: 'TRANSLATE_LABEL_MISSING',
                severity: 'error',
                file: pair.file,
                message: `源文定义的标签 ${key} 在译文中丢失`,
                hint: '标签不翻译，原样保留（\\label{key}、<key>、{#key}）；图表编号靠它，丢了正文引用会失效',
            });
        }
    }
    return issues;
}
/** 术语一致：术语表里登记的词出现在源文，规定的译法就必须出现在对应译文。 */
function termIssues(ctx) {
    if (ctx.glossary.length === 0)
        return [];
    const issues = [];
    for (const pair of ctx.pairs) {
        if (pair.target === null)
            continue;
        const source = chaptersOf(pair.source, ctx.adapter);
        const target = chaptersOf(pair.target, ctx.adapter);
        for (const entry of ctx.glossary) {
            for (let i = 0; i < Math.min(source.length, target.length); i += 1) {
                const sourceText = proseWithoutMath(source[i], ctx.adapter);
                if (!textHasTerm(sourceText, entry.term))
                    continue;
                const targetText = proseWithoutMath(target[i], ctx.adapter);
                if (textHasTerm(targetText, entry.translation))
                    continue;
                issues.push({
                    code: 'TRANSLATE_TERM_MISSING',
                    severity: 'warn',
                    file: pair.file,
                    line: source[i].line,
                    message: `术语「${entry.term}」出现在源文${where(source[i])}，规定的译法「${entry.translation}」没有出现在对应译文`,
                    hint: `按术语表译作「${entry.translation}」${entry.note ? `（${entry.note}）` : ''}；语义确实不同就先在 mma_glossary 里改词条`,
                });
                break;
            }
        }
    }
    return issues;
}
/** 未翻译残留：按文字体系判定——译英后仍有成片中文、译中后几乎见不到中文。 */
function leftoverIssues(ctx) {
    const issues = [];
    for (const pair of ctx.pairs) {
        if (pair.target === null)
            continue;
        const source = chaptersOf(pair.source, ctx.adapter);
        const target = chaptersOf(pair.target, ctx.adapter);
        for (let i = 0; i < Math.min(source.length, target.length); i += 1) {
            const sourceProse = source[i].prose;
            const targetProse = target[i].prose;
            if (ctx.config.targetLang === 'en') {
                if (nonWsLength(targetProse) >= 30 && cjkRatio(targetProse) > 0.05) {
                    issues.push({
                        code: 'TRANSLATE_LEFTOVER',
                        severity: 'warn',
                        file: pair.file,
                        line: target[i].line,
                        message: `译文${where(target[i])}残留未翻译的中文`,
                        hint: '把残留的中文译成英文；公式与代码里的内容除外',
                    });
                }
            }
            else if (nonWsLength(sourceProse) >= 60 &&
                letterFraction(sourceProse) >= 0.4 &&
                nonWsLength(targetProse) >= 30 &&
                cjkRatio(targetProse) < 0.1) {
                // 源文是成段的文字而译文几乎见不到中文：整段照抄了英文。数据表段落由 letterFraction 豁免。
                issues.push({
                    code: 'TRANSLATE_LEFTOVER',
                    severity: 'warn',
                    file: pair.file,
                    line: target[i].line,
                    message: `译文${where(target[i])}几乎没有中文，疑似整段未翻译`,
                    hint: '翻译这一节；确实无需翻译的数据表可以忽略本条',
                });
            }
        }
    }
    return issues;
}
function byLocation(a, b) {
    const fileA = a.file ?? '';
    const fileB = b.file ?? '';
    if (fileA !== fileB)
        return fileA < fileB ? -1 : 1;
    if ((a.line ?? 0) !== (b.line ?? 0))
        return (a.line ?? 0) - (b.line ?? 0);
    return a.code < b.code ? -1 : a.code > b.code ? 1 : 0;
}
/**
 * 跑全部翻译检查。源文/译文按章节顺序对齐；译文还没落盘的文件只报文件缺失。
 * 章节内数字、公式、术语、残留逐节核对，代码、引用键、标签按整份文件核对。
 */
export async function runTranslateChecks(root, config, glossary, options, signal) {
    const { adapter, pairs } = await loadPairs(root, config, signal);
    const context = { config, adapter, pairs, glossary, options };
    const groups = await Promise.all([
        segmentIssues(context),
        truncatedIssues(context),
        numberIssues(context),
        mathIssues(context),
        codeIssues(context),
        citeIssues(context),
        labelIssues(context),
        termIssues(context),
        leftoverIssues(context),
    ]);
    return groups.flat().sort(byLocation);
}
