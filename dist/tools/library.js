import { defineTool, ToolArgsError } from '@deepseek-ai/dsh-tools';
import { readProject } from '../project.js';
import { MAX_ENTRIES_PER_CALL, upsertLibraryEntries, validateLibraryInput, LIBRARY_STATUSES } from '../library/registry.js';
import { requireDir } from './shared.js';
export function libraryTool(now = () => new Date().toISOString()) {
    return defineTool({
        name: 'mma_library',
        description: '登记文献到 library/papers.json（按 key 覆盖写入）：题名、作者、年份、出处、DOI、文件路径、阅读状态。' +
            '开始读一篇文献就登记；写论文引用的每条文献都应先在这里登记过，mma_check 会核对文献表与文献库是否对得上。',
        parameters: {
            projectDir: { type: 'string', required: true, description: '项目根目录的绝对路径' },
            entries: {
                type: 'array',
                required: true,
                description: '要登记的文献，一次可登记多项',
                items: {
                    type: 'object',
                    additionalProperties: false,
                    properties: {
                        key: { type: 'string', required: true, description: '文献键，同时用作 bib 键，如 smith2024deep' },
                        title: { type: 'string', required: true, description: '文献题名（原样照抄，不翻译）' },
                        authors: { type: 'array', required: true, items: { type: 'string' }, description: '作者，每位一项' },
                        year: { type: 'integer', required: true, description: '发表年份' },
                        venue: { type: 'string', description: '期刊/会议名' },
                        doi: { type: 'string', description: 'DOI，如 10.1234/abcd.5678；不确定就不填' },
                        url: { type: 'string', description: '链接（没有 DOI 时填）' },
                        file: { type: 'string', description: '文献文件路径，相对项目根，如 library/smith2024deep.pdf' },
                        tags: { type: 'array', items: { type: 'string' }, description: '标签，如 [「优化」,「综述」]' },
                        status: { type: 'string', enum: LIBRARY_STATUSES, description: '阅读状态：unread=未读，reading=在读，read=读完' },
                        note: { type: 'string', description: '一句话笔记，如与本题的关系' },
                    },
                },
            },
        },
        output: {
            schema: {
                type: 'object',
                additionalProperties: false,
                properties: {
                    stored: { type: 'integer', required: true, description: '本次登记的条数' },
                    total: { type: 'integer', required: true, description: '文献库总条数' },
                    keys: { type: 'array', required: true, items: { type: 'string' } },
                },
            },
            render: (_args, value) => [
                { type: 'text', text: `已登记 ${value.stored} 篇文献，文献库共 ${value.total} 篇：${value.keys.join('、')}` },
            ],
        },
        async execute(args, exec) {
            const violations = requireDir(args.projectDir);
            if (args.entries.length === 0)
                violations.push('entries 不能为空');
            if (args.entries.length > MAX_ENTRIES_PER_CALL)
                violations.push(`一次最多登记 ${MAX_ENTRIES_PER_CALL} 篇`);
            const inputs = [];
            args.entries.forEach((raw, index) => {
                const entryViolations = validateLibraryInput(raw, `entries[${index}]`);
                violations.push(...entryViolations);
                if (entryViolations.length > 0)
                    return;
                const entry = raw;
                inputs.push({
                    key: entry.key,
                    title: entry.title,
                    authors: entry.authors,
                    year: entry.year,
                    ...(typeof entry.venue === 'string' ? { venue: entry.venue } : {}),
                    ...(typeof entry.doi === 'string' ? { doi: entry.doi } : {}),
                    ...(typeof entry.url === 'string' ? { url: entry.url } : {}),
                    ...(typeof entry.file === 'string' ? { file: entry.file } : {}),
                    ...(Array.isArray(entry.tags) ? { tags: entry.tags } : {}),
                    ...(typeof entry.status === 'string' ? { status: entry.status } : {}),
                    ...(typeof entry.note === 'string' ? { note: entry.note } : {}),
                });
            });
            if (violations.length > 0)
                throw new ToolArgsError(violations);
            const project = await readProject(args.projectDir, exec.signal);
            return upsertLibraryEntries(args.projectDir, project.dirs.library, inputs, now, exec.signal);
        },
    });
}
