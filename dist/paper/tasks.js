import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { dataDir, readConfig, resolveModel } from './config.js';
import { resolvePaperFile } from './folder.js';
import { PaddleError, runPaddleOcr } from './paddle.js';
import { translatePages } from './translate.js';
export const STAGE_LABEL = {
    pending: '排队中',
    ocr: '正在识别版面',
    translate: '正在翻译',
    done: '已完成',
    failed: '失败',
};
function taskDir(home, env, id) {
    return join(dataDir(home, env), 'papers', id);
}
/** 任务 id：路径 + 大小 + mtime 的短哈希。 */
export function taskIdFor(path, bytes, modifiedAt) {
    return createHash('sha1').update(`${path}\u0000${String(bytes)}\u0000${modifiedAt}`).digest('hex').slice(0, 16);
}
async function writeJson(path, value) {
    await mkdir(join(path, '..'), { recursive: true });
    // 临时名必须唯一：进度回调里的写是不等待的（`void push(...)`），两次连续回调
    // 若用同一个临时名，先完成的那次 rename 会把文件拿走，后一次 rename 直接 ENOENT。
    // 这个竞态在开发时看不出来（只在进度刷新密集时冒头），是端到端测试抓到的。
    const temporary = `${path}.${String(process.pid)}.${randomUUID().slice(0, 8)}.tmp`;
    await writeFile(temporary, `${JSON.stringify(value, null, 1)}\n`, 'utf8');
    await rename(temporary, path);
}
async function readJson(path) {
    try {
        return JSON.parse(await readFile(path, 'utf8'));
    }
    catch {
        return null;
    }
}
/** 列出所有任务，最近更新的排前面。坏掉的 task.json 跳过而不是让整个列表失败。 */
export async function listTasks(home, env) {
    const root = join(dataDir(home, env), 'papers');
    let ids;
    try {
        ids = await readdir(root);
    }
    catch {
        return [];
    }
    const tasks = [];
    for (const id of ids) {
        const task = await readJson(join(root, id, 'task.json'));
        if (task !== null && typeof task.id === 'string')
            tasks.push(task);
    }
    tasks.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));
    return tasks;
}
export async function readTask(home, env, id) {
    if (!/^[0-9a-f]{16}$/.test(id))
        return null;
    return readJson(join(taskDir(home, env, id), 'task.json'));
}
export async function readResult(home, env, id) {
    if (!/^[0-9a-f]{16}$/.test(id))
        return null;
    return readJson(join(taskDir(home, env, id), 'result.json'));
}
export async function deleteTask(home, env, id) {
    if (!/^[0-9a-f]{16}$/.test(id))
        return false;
    const dir = taskDir(home, env, id);
    const existing = await readJson(join(dir, 'task.json'));
    if (existing === null)
        return false;
    await rm(dir, { recursive: true, force: true });
    return true;
}
/**
 * 跑一次完整翻译。
 *
 * 顺序：校验文件 → 建任务 → OCR（45%）→ 翻译（55%）→ 落盘。
 * 每个阶段都把 task.json 更新一次：面板刷新就能看到进度，插件崩溃也能看到卡在哪一步。
 */
export async function runPaperTranslation(options) {
    const home = options.home ?? (process.env.USERPROFILE ?? process.env.HOME ?? '');
    const env = options.env ?? process.env;
    const file = await resolvePaperFile(options.path);
    const config = await readConfig(home, env);
    const model = await resolveModel(config, options.currentModel ?? (() => undefined));
    const id = taskIdFor(file.path, file.bytes, file.modifiedAt);
    const now = new Date().toISOString();
    const task = {
        id,
        path: file.path,
        name: file.name,
        bytes: file.bytes,
        stage: 'pending',
        progress: 0,
        detail: '准备中',
        createdAt: now,
        updatedAt: now,
        targetLanguage: config.targetLanguage,
    };
    const dir = taskDir(home, env, id);
    // 写盘串行化：进度回调可能同时触发多次 push，并发写同一个文件即使临时名不冲突，
    // 落地顺序也可能乱掉（较旧的状态覆盖较新的）。串成一条链，后写的自然在后。
    let writeChain = Promise.resolve();
    const push = async (patch) => {
        Object.assign(task, patch, { updatedAt: new Date().toISOString() });
        // 快照：await 期间 task 可能被下一次 push 改掉，写进去的必须是这一次的值。
        const snapshot = { ...task };
        writeChain = writeChain
            .then(() => writeJson(join(dir, 'task.json'), snapshot))
            // 写状态失败不该打断翻译本身：进度少一格比整篇崩掉好。
            .catch(() => undefined);
        await writeChain;
        options.onUpdate?.({ ...snapshot });
        return task;
    };
    try {
        await push({ stage: 'ocr', progress: 0.02, detail: '提交 OCR 任务' });
        const ocr = await runPaddleOcr({
            baseUrl: config.paddleBaseUrl,
            token: config.paddleToken,
            model: config.paddleModel,
            ...(options.signal === undefined ? {} : { signal: options.signal }),
            onProgress: (state) => {
                const total = state.total ?? 0;
                const done = state.extracted ?? 0;
                const ratio = total > 0 ? Math.min(1, done / total) : 0;
                // OCR 占前 45%，避免进度条一开始就冲到 100% 然后卡住不动。
                void push({
                    progress: 0.02 + ratio * 0.43,
                    detail: total > 0 ? `OCR 第 ${String(done)}/${String(total)} 页` : `OCR ${state.state}`,
                });
            },
        }, file.path);
        const blockCount = ocr.pages.reduce((sum, page) => sum + page.blocks.length, 0);
        const formulaCount = ocr.pages.reduce((sum, page) => sum + page.blocks.filter((block) => block.kind === 'formula').length, 0);
        await push({
            progress: 0.45,
            stage: 'translate',
            detail: `识别到 ${String(ocr.pages.length)} 页 / ${String(blockCount)} 个块（公式 ${String(formulaCount)} 个）`,
        });
        const translated = await translatePages(ocr.pages, {
            ctx: options.ctx,
            model,
            config,
            ...(options.signal === undefined ? {} : { signal: options.signal }),
            onProgress: (done, total) => {
                const ratio = total > 0 ? done / total : 1;
                void push({ progress: 0.45 + ratio * 0.55, detail: `翻译 ${String(done)}/${String(total)} 段` });
            },
        });
        await writeJson(join(dir, 'result.json'), { task, pages: translated.pages });
        return await push({
            stage: 'done',
            progress: 1,
            detail: `完成：${String(translated.translatedCount)} 段已翻译`,
            stats: {
                pages: ocr.pages.length,
                blocks: blockCount,
                translated: translated.translatedCount,
                formulas: formulaCount,
            },
            ...(translated.failures.length === 0
                ? {}
                : { message: `${String(translated.failures.length)} 处有问题的段落保留了原文`, warnings: translated.failures.slice(0, 50) }),
        });
    }
    catch (error) {
        options.signal?.throwIfAborted();
        const message = error instanceof PaddleError
            ? error.message
            : error instanceof Error
                ? error.message
                : String(error);
        return await push({ stage: 'failed', detail: '失败', message });
    }
}
