import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { dataDir } from './config.js';
import { FolderError, listFolder } from './folder.js';
export function libraryPath(home = homedir(), env = process.env) {
    return join(dataDir(home, env), 'library.json');
}
function normalize(folder) {
    return resolve(folder.trim());
}
/** Windows 上路径大小写不敏感，去重要按同名处理，否则同一个目录能被加两遍。 */
function samePath(left, right) {
    return process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right;
}
export async function readFolders(home = homedir(), env = process.env) {
    let raw;
    try {
        raw = await readFile(libraryPath(home, env), 'utf8');
    }
    catch (error) {
        if (error.code === 'ENOENT')
            return [];
        throw error;
    }
    let data;
    try {
        data = JSON.parse(raw);
    }
    catch {
        // 配置文件坏了不该让译文库整个打不开：退化成「还没添加过目录」。
        return [];
    }
    const folders = data.folders;
    if (!Array.isArray(folders))
        return [];
    const out = [];
    for (const row of folders) {
        if (typeof row !== 'object' || row === null)
            continue;
        const path = row.path;
        const addedAt = row.addedAt;
        if (typeof path !== 'string' || path.trim().length === 0)
            continue;
        out.push({ path, addedAt: typeof addedAt === 'string' ? addedAt : new Date(0).toISOString() });
    }
    return out;
}
async function writeFolders(folders, home, env) {
    const target = libraryPath(home, env);
    await mkdir(dirname(target), { recursive: true });
    const temp = `${target}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
    try {
        await writeFile(temp, `${JSON.stringify({ folders }, null, 2)}\n`, 'utf8');
        await rename(temp, target);
    }
    catch (error) {
        await unlink(temp).catch(() => undefined);
        throw error;
    }
    return folders;
}
/** 加目录：先确认它真的存在且是目录，再按路径去重（重复添加是幂等的，不报错）。 */
export async function addFolder(folder, home = homedir(), env = process.env) {
    if (typeof folder !== 'string' || folder.trim().length === 0) {
        throw new FolderError('not-found', '文件夹路径不能为空');
    }
    const path = normalize(folder);
    let info;
    try {
        info = await stat(path);
    }
    catch (error) {
        const code = error.code;
        if (code === 'ENOENT')
            throw new FolderError('not-found', `文件夹不存在：${path}`);
        if (code === 'EACCES' || code === 'EPERM')
            throw new FolderError('no-permission', `没有权限读取：${path}`);
        throw new FolderError('unreadable', `读取文件夹失败：${path}`);
    }
    if (!info.isDirectory())
        throw new FolderError('not-a-directory', `这不是一个文件夹：${path}`);
    const folders = await readFolders(home, env);
    if (folders.some((row) => samePath(row.path, path)))
        return folders;
    folders.push({ path, addedAt: new Date().toISOString() });
    return await writeFolders(folders, home, env);
}
export async function removeFolder(folder, home = homedir(), env = process.env) {
    const path = normalize(folder);
    const folders = await readFolders(home, env);
    const next = folders.filter((row) => !samePath(row.path, path));
    if (next.length === folders.length)
        return folders;
    return await writeFolders(next, home, env);
}
/**
 * 读整个文件夹来源：已添加的目录 + 扫出来的 PDF。
 * 单个目录扫失败（被删掉、权限变了）只记进 problems，不影响其它目录。
 */
export async function readLibrary(home = homedir(), env = process.env) {
    const folders = await readFolders(home, env);
    const files = [];
    const problems = [];
    for (const folder of folders) {
        try {
            const listing = await listFolder(folder.path);
            for (const file of listing.files) {
                files.push({ root: folder.path, path: file.path, name: file.name, bytes: file.bytes, modifiedAt: file.modifiedAt });
            }
        }
        catch (error) {
            problems.push({
                folder: folder.path,
                message: error instanceof FolderError ? error.message : error instanceof Error ? error.message : String(error),
            });
        }
    }
    files.sort((left, right) => right.modifiedAt.localeCompare(left.modifiedAt));
    return { folders, files, problems };
}
