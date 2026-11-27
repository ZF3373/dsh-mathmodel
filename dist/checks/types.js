/** 去掉全文的行内注释；长度与行号不变。 */
export function stripComments(text, adapter) {
    return text
        .split('\n')
        .map((line) => adapter.stripComment(line))
        .join('\n');
}
/**
 * 引用、标签、图这些「正文里写出来的引用」只看这份文本：
 * 代码块先掩成空白，再去注释。照抄在代码块里的 `\cite{}` 或 `image()` 不算引用。
 */
export function readableText(file, adapter) {
    return stripComments(adapter.maskCode(file.text), adapter);
}
/** 掩掉代码块与注释后，逐行交给回调；行号与原文件一致。 */
export function eachCleanLine(file, adapter, visit) {
    const masked = adapter.maskCode(file.text);
    const lines = masked.split('\n');
    for (let i = 0; i < lines.length; i += 1) {
        const line = adapter.stripComment(lines[i]);
        if (line.trim().length > 0)
            visit(line, i + 1);
    }
}
/**
 * 把每个源文件切成节。独立章节文件整体算一节（标题行去掉），
 * 单文件论文（Markdown、或把章节写进主文件的 Typst / LaTeX）按标题切。
 */
export function sectionSlices(paper) {
    const slices = [];
    for (const file of paper.files) {
        const sections = paper.adapter.sections(paper.adapter.maskCode(file.text));
        for (const section of sections) {
            // 标题占一行，正文从标题行的下一行开始；无标题时从第 1 行开始。
            const bodyStart = section.heading.length > 0 ? section.line + 1 : section.line;
            slices.push({
                file,
                heading: section.heading,
                bodyStart,
                body: section.body,
                ...(section.preamble ? { preamble: true } : {}),
            });
        }
    }
    return slices;
}
/**
 * 是否是「章节」：有标题的块都算，Markdown 单文件论文里没有标题的块也算。
 * Typst / LaTeX 主文件里没有标题的块只是 `#include` / `\input` 骨架，不要求正文。
 */
export function isChapterSlice(slice, paper) {
    if (slice.preamble)
        return false;
    if (slice.heading.length > 0)
        return true;
    return paper.adapter.engine === 'markdown';
}
