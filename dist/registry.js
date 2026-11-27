import { join } from 'node:path';
import { MMA_ERROR_CODES, MathModelError, toIoError } from './errors.js';
import { readTextFile, writeTextAtomic } from './fs.js';
import { resolveInside } from './paths.js';
export const REGISTRY_FILE = 'registry.json';
export const KEY_PATTERN = /^[a-z0-9][a-z0-9_.-]{0,63}$/;
export const MAX_ENTRIES_PER_CALL = 100;
const registryQueues = new Map();
async function withRegistryLock(path, run, signal) {
    const previous = registryQueues.get(path) ?? Promise.resolve();
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const tail = previous.then(() => gate);
    registryQueues.set(path, tail);
    await previous;
    signal?.throwIfAborted();
    try {
        return await run();
    }
    finally {
        release();
        if (registryQueues.get(path) === tail)
            registryQueues.delete(path);
    }
}
function registryPath(root, project) {
    const target = resolveInside(root, join(project.dirs.results, REGISTRY_FILE));
    if (target === null) {
        throw new MathModelError(MMA_ERROR_CODES.INVALID_PROJECT, `登记表路径超出项目目录：${project.dirs.results}`);
    }
    return target;
}
/** 校验一条登记输入；返回违规描述，空数组表示合法。 */
export function validateEntryInput(entry, where) {
    const violations = [];
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
        return [`${where} 不是对象`];
    }
    const record = entry;
    if (typeof record.key !== 'string' || !KEY_PATTERN.test(record.key)) {
        violations.push(`${where}.key 必须匹配 ${KEY_PATTERN}（小写字母、数字、_ . -，如 p1.rmse）`);
    }
    if (typeof record.label !== 'string' || record.label.trim().length === 0) {
        violations.push(`${where}.label 不能为空`);
    }
    const value = record.value;
    if (typeof value === 'number' ? !Number.isFinite(value) : typeof value !== 'string' || value.trim().length === 0) {
        violations.push(`${where}.value 必须是有限数字或非空字符串`);
    }
    if (record.unit !== undefined && typeof record.unit !== 'string') {
        violations.push(`${where}.unit 必须是字符串`);
    }
    if (record.subProblem !== undefined && (typeof record.subProblem !== 'number' || !Number.isInteger(record.subProblem))) {
        violations.push(`${where}.subProblem 必须是整数`);
    }
    if (typeof record.source !== 'string' || record.source.trim().length === 0) {
        violations.push(`${where}.source 不能为空，填产生该值的脚本路径`);
    }
    if (record.note !== undefined && typeof record.note !== 'string') {
        violations.push(`${where}.note 必须是字符串`);
    }
    return violations;
}
function parseRegistry(raw, path) {
    let data;
    try {
        data = JSON.parse(raw);
    }
    catch (error) {
        throw new MathModelError(MMA_ERROR_CODES.INVALID_PROJECT, `登记表不是合法 JSON：${path}`, { cause: error });
    }
    if (typeof data !== 'object' || data === null || !Array.isArray(data.entries)) {
        throw new MathModelError(MMA_ERROR_CODES.INVALID_PROJECT, `登记表缺少 entries 数组：${path}`);
    }
    // 登记表常被手工编辑；坏条目要在读取时变成带 code 的领域错误，
    // 否则缺 key 或缺 value 的条目会让检查项抛 TypeError。
    const entries = data.entries;
    entries.forEach((entry, index) => {
        const violations = validateEntryInput(entry, `entries[${index}]`);
        if (violations.length > 0) {
            throw new MathModelError(MMA_ERROR_CODES.INVALID_PROJECT, `登记表条目不合法（${path}）：${violations.join('；')}`);
        }
    });
    return data;
}
/** 读登记表；尚未登记过返回空表。 */
export async function readRegistry(root, project, signal) {
    const path = registryPath(root, project);
    let raw;
    try {
        raw = await readTextFile(path, '读取登记表', signal);
    }
    catch (error) {
        throw toIoError(error, '读取登记表', path);
    }
    if (raw === null)
        return { version: 1, entries: [] };
    return parseRegistry(raw, path);
}
export function formatValue(entry) {
    const unit = entry.unit ? ` ${entry.unit}` : '';
    if (typeof entry.value === 'number') {
        return `${Object.is(entry.value, -0) ? 0 : entry.value}${unit}`;
    }
    return `${entry.value}${unit}`;
}
/** 按 key 覆盖写入；返回本次写入的条数、登记表总数与写入的 key。 */
export async function upsertEntries(root, project, inputs, now, signal) {
    signal?.throwIfAborted();
    const path = registryPath(root, project);
    return withRegistryLock(path, async () => {
        const registry = await readRegistry(root, project, signal);
        const byKey = new Map(registry.entries.map((entry) => [entry.key, entry]));
        const keys = [];
        for (const input of inputs) {
            const entry = { ...input, recordedAt: now() };
            byKey.set(entry.key, entry);
            keys.push(entry.key);
        }
        const next = {
            version: 1,
            entries: [...byKey.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)),
        };
        try {
            await writeTextAtomic(path, `${JSON.stringify(next, null, 2)}\n`, signal);
        }
        catch (error) {
            throw toIoError(error, '写入登记表', path);
        }
        return { stored: inputs.length, total: next.entries.length, keys };
    }, signal);
}
