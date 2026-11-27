/** 把 [start, end) 换成等长空白，只保留换行。 */
export function blankOut(text, start, end = text.length) {
    return text.slice(0, start) + text.slice(start, end).replace(/[^\n]/g, ' ') + text.slice(end);
}
/** 用 pattern 匹配到的片段整体抹白，保持长度与行号。 */
export function maskWith(text, pattern) {
    return text.replace(pattern, (matched) => matched.replace(/[^\n]/g, ' '));
}
export function lineOf(text, index) {
    let line = 1;
    for (let i = 0; i < index && i < text.length; i += 1)
        if (text.charCodeAt(i) === 10)
            line += 1;
    return line;
}
/** 找到 openIdx（指向开括号）对应的闭括号之后的位置；括号不配对返回 -1。 */
export function matchParen(text, openIdx) {
    const pairs = { '(': ')', '[': ']', '{': '}' };
    const stack = [];
    let quote = null;
    for (let i = openIdx; i < text.length; i += 1) {
        const char = text[i];
        if (quote) {
            if (char === '\\')
                i += 1;
            else if (char === quote)
                quote = null;
            continue;
        }
        if (char === '"' || char === "'")
            quote = char;
        else if (pairs[char])
            stack.push(pairs[char]);
        else if (char === ')' || char === ']' || char === '}') {
            if (stack.pop() !== char)
                return -1;
            if (stack.length === 0)
                return i + 1;
        }
    }
    return -1;
}
/**
 * 通用的按标题行切分：pattern 必须带一个「级别」捕获组，级别只用于取最高级，
 * 标题文字取 group 2。没有标题的文件整篇算一节，heading 为空串。
 */
export function splitByHeadings(text, pattern, levelOf, titleOf) {
    const heads = [];
    for (const match of text.matchAll(pattern)) {
        heads.push({ index: match.index, level: levelOf(match.slice(1)), heading: titleOf(match.slice(1)) });
    }
    if (heads.length === 0)
        return text.trim().length === 0 ? [] : [{ heading: '', line: 1, body: text }];
    const topLevel = Math.min(...heads.map((head) => head.level));
    const chosen = heads.filter((head) => head.level === topLevel);
    const sections = [];
    // 第一个标题之前的内容也要扫到：LaTeX 章节文件常有前置注释或导言片段。
    const preamble = text.slice(0, chosen[0].index);
    if (preamble.trim().length > 0)
        sections.push({ heading: '', line: 1, body: preamble, preamble: true });
    chosen.forEach((head, order) => {
        const nextIndex = order + 1 < chosen.length ? chosen[order + 1].index : text.length;
        const newline = text.indexOf('\n', head.index);
        const startOfBody = newline === -1 ? text.length : newline + 1;
        sections.push({
            heading: head.heading,
            line: lineOf(text, head.index),
            body: text.slice(startOfBody, Math.max(startOfBody, nextIndex)),
        });
    });
    return sections;
}
