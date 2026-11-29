/**
 * 零依赖 ZIP 写入器（STORE，不压缩）。
 *
 * 交稿打包与项目备份用。不引第三方压缩库：安装期零构建是本包的硬约束，
 * 而参赛材料里的大头（PDF / PNG）本身已压缩，STORE 的体积代价可以接受。
 * 产物是标准 ZIP：资源管理器、7-Zip、`unzip`、Python zipfile 都能解。
 */
const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
        let c = n;
        for (let k = 0; k < 8; k += 1) {
            c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        }
        table[n] = c >>> 0;
    }
    return table;
})();
export function crc32(data) {
    let crc = 0xffffffff;
    for (let i = 0; i < data.length; i += 1) {
        crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
}
/** DOS 时间/日期（ZIP 头部的本地时间字段）。 */
function dosDateTime(now) {
    const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (Math.floor(now.getSeconds() / 2) & 0x1f);
    const date = ((Math.max(0, now.getFullYear() - 1980) & 0x7f) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
    return { time: time & 0xffff, date: date & 0xffff };
}
const MAX_ENTRIES = 50_000;
const MAX_TOTAL_BYTES = 512 * 1024 * 1024;
/**
 * 把若干文件打成 ZIP 字节。条目名重复、总量超限直接抛错，
 * 由调用方（remote/package.ts）转成面板可读的 RemoteError。
 */
export function createZip(entries, now = new Date()) {
    if (entries.length > MAX_ENTRIES)
        throw new Error(`打包文件数超过上限 ${MAX_ENTRIES}`);
    const total = entries.reduce((sum, entry) => sum + entry.data.byteLength, 0);
    if (total > MAX_TOTAL_BYTES)
        throw new Error(`打包总体积超过上限 ${Math.round(MAX_TOTAL_BYTES / 1048576)} MB`);
    const { time, date } = dosDateTime(now);
    const encoder = new TextEncoder();
    const locals = [];
    const centrals = [];
    const seen = new Set();
    let offset = 0;
    for (const entry of entries) {
        const name = entry.name.replaceAll('\\', '/');
        if (name.length === 0 || name.startsWith('/') || name.split('/').includes('..')) {
            throw new Error(`非法的包内路径：${entry.name}`);
        }
        if (seen.has(name))
            throw new Error(`包内路径重复：${name}`);
        seen.add(name);
        const nameBytes = encoder.encode(name);
        const crc = crc32(entry.data);
        const size = entry.data.byteLength;
        const local = new Uint8Array(30 + nameBytes.length);
        const lv = new DataView(local.buffer);
        lv.setUint32(0, 0x04034b50, true);
        lv.setUint16(4, 20, true); // version needed
        lv.setUint16(6, 0x0800, true); // UTF-8 名称
        lv.setUint16(8, 0, true); // STORE
        lv.setUint16(10, time, true);
        lv.setUint16(12, date, true);
        lv.setUint32(14, crc, true);
        lv.setUint32(18, size, true);
        lv.setUint32(22, size, true);
        lv.setUint16(26, nameBytes.length, true);
        lv.setUint16(28, 0, true);
        local.set(nameBytes, 30);
        locals.push(local, entry.data);
        const central = new Uint8Array(46 + nameBytes.length);
        const cv = new DataView(central.buffer);
        cv.setUint32(0, 0x02014b50, true);
        cv.setUint16(4, 20, true); // version made by
        cv.setUint16(6, 20, true); // version needed
        cv.setUint16(8, 0x0800, true);
        cv.setUint16(10, 0, true);
        cv.setUint16(12, time, true);
        cv.setUint16(14, date, true);
        cv.setUint32(16, crc, true);
        cv.setUint32(20, size, true);
        cv.setUint32(24, size, true);
        cv.setUint16(28, nameBytes.length, true);
        // extra / comment / disk / internal attrs 全 0
        cv.setUint32(38, 0, true); // external attrs
        cv.setUint32(42, offset, true);
        central.set(nameBytes, 46);
        centrals.push(central);
        offset += local.length + size;
    }
    const centralSize = centrals.reduce((sum, part) => sum + part.length, 0);
    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, entries.length, true);
    ev.setUint16(10, entries.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, offset, true);
    const out = new Uint8Array(offset + centralSize + 22);
    let at = 0;
    for (const part of [...locals, ...centrals, eocd]) {
        out.set(part, at);
        at += part.length;
    }
    return out;
}
