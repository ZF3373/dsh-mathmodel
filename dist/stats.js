import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { loadPaper } from './inspect.js';
/** 去掉注释行再数：LaTeX 的 % 与 Typst 的 // 注释不该计入字数。 */
function stripComments(text, engine) {
    if (engine === 'latex')
        return text.replace(/(^|[^\\])%[^\n]*/g, '$1');
    if (engine === 'typst')
        return text.replace(/(^|[^:])\/\/[^\n]*/g, '$1');
    return text;
}
export function countChars(text) {
    const cjk = (text.match(/[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g) ?? []).length;
    const latin = (text.match(/[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/g) ?? []).length;
    return { chars: cjk + latin, cjkChars: cjk, latinWords: latin };
}
/**
 * 从 PDF 字节里读页数：优先页树根对象的 /Count（typst / xelatex 产物都有），
 * 读不到再数 /Type /Page 对象；两者都失败返回 null，不硬猜。
 */
export function pdfPageCount(bytes) {
    const text = Buffer.from(bytes).toString('latin1');
    let best = 0;
    const patterns = [/\/Type\s*\/Pages\b[^>]{0,200}?\/Count\s+(\d+)/g, /\/Count\s+(\d+)[^>]{0,200}?\/Type\s*\/Pages\b/g];
    for (const pattern of patterns) {
        for (const match of text.matchAll(pattern)) {
            const count = Number(match[1]);
            if (Number.isFinite(count) && count > best)
                best = count;
        }
    }
    if (best > 0)
        return best;
    const pages = (text.match(/\/Type\s*\/Page\b/g) ?? []).length;
    return pages > 0 ? pages : null;
}
export async function paperStats(root, project, pageLimit, signal) {
    const base = {
        loaded: false,
        chars: 0,
        cjkChars: 0,
        latinWords: 0,
        files: [],
        pdfPath: null,
        pdfPages: null,
        pageLimit,
        overLimit: false,
    };
    const paper = await loadPaper(root, project, signal);
    if (paper === null)
        return base;
    const files = [];
    let chars = 0;
    let cjkChars = 0;
    let latinWords = 0;
    for (const file of paper.files) {
        const counted = countChars(stripComments(file.text, project.engine));
        files.push({ file: file.file, chars: counted.chars });
        chars += counted.chars;
        cjkChars += counted.cjkChars;
        latinWords += counted.latinWords;
    }
    const pdfRel = project.paperMain.replace(/\.(typ|tex|md)$/i, '.pdf');
    let pdfPages = null;
    let pdfPath = null;
    try {
        const bytes = await readFile(join(root, pdfRel), { signal });
        if (bytes.byteLength > 0) {
            pdfPath = pdfRel;
            pdfPages = pdfPageCount(bytes);
        }
    }
    catch {
        // 没编译过 / 读不了：页数留 null，面板提示先编译。
    }
    return {
        loaded: true,
        chars,
        cjkChars,
        latinWords,
        files,
        pdfPath,
        pdfPages,
        pageLimit,
        overLimit: project.kind === 'contest' && pdfPages !== null && pdfPages > pageLimit,
    };
}
