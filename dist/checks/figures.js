import { existsSync } from 'node:fs';
import { basename, extname, resolve } from 'node:path';
import { listFiles } from '../fs.js';
import { relFromRoot, resolveInside } from '../paths.js';
import { readableText } from './types.js';
export const IMAGE_EXTENSIONS = ['.pdf', '.png', '.jpg', '.jpeg', '.svg', '.eps', '.gif'];
/** 列出 figures 目录下的图文件（绝对路径）；目录不存在返回空数组。 */
export async function listFigureFiles(root, project, signal) {
    const dir = resolveInside(root, project.dirs.figures);
    if (dir === null)
        return [];
    const files = await listFiles(dir, '列出图表目录', signal);
    return files.filter((file) => IMAGE_EXTENSIONS.includes(extname(file).toLowerCase())).sort();
}
function resolveImage(paper, file, target) {
    const names = extname(target) === ''
        ? IMAGE_EXTENSIONS.map((ext) => target + ext)
        : [target, ...IMAGE_EXTENSIONS.map((ext) => target + ext)];
    for (const dir of paper.adapter.imageSearchDirs(file, paper.main)) {
        for (const name of names) {
            const candidate = resolve(dir, name);
            if (existsSync(candidate))
                return candidate;
        }
    }
    return null;
}
function stem(target) {
    return basename(target.replace(/\\/g, '/')).replace(/\.[^.]+$/, '').toLowerCase();
}
export const figureCheck = {
    code: 'FIG_MISSING',
    severity: 'error',
    run: (paper) => {
        const issues = [];
        const referenced = new Set();
        const where = paper.adapter.engine === 'typst' ? '当前源文件所在目录' : '论文主文件所在目录';
        for (const file of paper.files) {
            for (const ref of paper.adapter.imageRefs(readableText(file, paper.adapter))) {
                referenced.add(stem(ref.target));
                if (resolveImage(paper, file, ref.target) === null) {
                    issues.push({
                        code: 'FIG_MISSING',
                        severity: 'error',
                        file: file.file,
                        line: ref.line,
                        message: `引用的图不存在：${ref.target}`,
                        hint: `路径相对${where}；把图放进 ${paper.project.dirs.figures}/ 或改成正确路径`,
                    });
                }
                else if (!ref.hasCaption) {
                    issues.push({
                        code: 'CAPTION_MISSING',
                        severity: 'warn',
                        file: file.file,
                        line: ref.line,
                        message: `图 ${ref.target} 没有 caption`,
                        hint: '放进 figure 环境并写 caption，标题说清图意而不是复述坐标轴',
                    });
                }
            }
        }
        for (const figure of paper.figureFiles) {
            if (referenced.has(stem(figure)))
                continue;
            issues.push({
                code: 'FIG_UNREFERENCED',
                severity: 'warn',
                file: relFromRoot(paper.root, figure),
                message: 'figures 目录下的图未被论文引用',
                hint: '在正文相应的结果章节引用它，或把它移出 figures 目录',
            });
        }
        return issues;
    },
};
