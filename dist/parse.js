/** 把模型输出的松散字段收敛成本包类型；越界一律夹到边界而不是报错丢弃。 */
export function asString(value, fallback = '') {
    return typeof value === 'string' ? value : typeof value === 'number' || typeof value === 'boolean' ? String(value) : fallback;
}
export function asStringList(value, max, maxLength) {
    if (!Array.isArray(value))
        return [];
    return value
        .map((item) => asString(item).trim())
        .filter((item) => item.length > 0)
        .map((item) => (item.length > maxLength ? item.slice(0, maxLength) : item))
        .slice(0, max);
}
export function asInteger(value, min, max, fallback) {
    const numeric = typeof value === 'number' ? value : Number(asString(value));
    if (!Number.isFinite(numeric))
        return fallback;
    return Math.min(max, Math.max(min, Math.round(numeric)));
}
export function asBoolean(value) {
    if (typeof value === 'boolean')
        return value;
    if (typeof value === 'string') {
        const lowered = value.trim().toLowerCase();
        if (['true', 'yes', '是'].includes(lowered))
            return true;
        if (['false', 'no', '否'].includes(lowered))
            return false;
    }
    return undefined;
}
/** 取末尾 maxChars 个字符，前面加省略号；回喂模型时只留错误现场。 */
export function tailText(text, maxChars) {
    const trimmed = text.trimEnd();
    return trimmed.length <= maxChars ? trimmed : `…${trimmed.slice(-maxChars)}`;
}
/** 取开头 maxChars 个字符。 */
export function headText(text, maxChars) {
    return text.length <= maxChars ? text : `${text.slice(0, maxChars)}…`;
}
