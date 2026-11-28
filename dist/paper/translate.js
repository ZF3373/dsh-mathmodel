import { parseGlossary } from './config.js';
const LANGUAGE_NAME = { zh: '简体中文', en: 'English' };
/**
 * 拼 system prompt。
 *
 * 写死几条硬约束（不要译公式、保留引用标记、不要加解释），因为模型最容易在这三处犯错：
 * 一加解释就会往正文里插「（注：…）」；一「理顺」就会把 [12] 这类引用编号吃掉。
 */
export function buildSystemPrompt(config) {
    const target = LANGUAGE_NAME[config.targetLanguage];
    const lines = [
        `你是学术论文翻译器。把用户给出的英文段落翻译成${target}。`,
        '',
        '硬性要求：',
        '1. 只输出译文本身，不要加任何解释、注释、前言或总结。',
        '2. 输入是 JSON 数组，输出也必须是同样长度、同样顺序的 JSON 数组，每项是对应段落的译文。',
        '3. 保留原文里的引用标记（如 [12]、(Smith et al., 2020)）、数字、单位、专有名词的缩写形式。',
        '4. 不要翻译 LaTeX 片段：输入里若出现 $...$ 或 $$...$$，原样保留，只翻译它周围的自然语言。',
        '5. 保持术语前后一致；有术语表时优先采用术语表给出的译法。',
        '6. 排版类短段（页眉、页码、作者单位、邮箱）如果没有实质内容可译，就原样返回。',
    ];
    const glossary = parseGlossary(config.glossary);
    if (glossary.length > 0) {
        lines.push('', '术语表（原文=译法）：');
        for (const entry of glossary.slice(0, 200))
            lines.push(`- ${entry.term}= ${entry.translation}`);
    }
    const extra = config.instructions.trim();
    if (extra.length > 0)
        lines.push('', '额外要求：', extra);
    return lines.join('\n');
}
/** 拼一次批翻译的 user prompt。JSON 进出，让「按顺序对应」这件事有结构可依。 */
export function buildUserPrompt(blocks, pageHint) {
    const payload = blocks.map((block) => block.source);
    return [
        `以下是${pageHint}的 ${String(payload.length)} 个段落，请逐段翻译：`,
        '```json',
        JSON.stringify(payload, null, 1),
        '```',
        `只返回长度 ${String(payload.length)} 的 JSON 数组。`,
    ].join('\n');
}
/**
 * 从模型输出里取出字符串数组。
 *
 * 模型经常先写一句「好的，以下是译文」再给 JSON，所以先找围栏、再找裸的 []。
 * 长度对不上时按「能对几个算几个、剩下的保留原文」处理，而不是整批失败——
 * 一批 12 段因为模型多返回一项就全废掉，用户会觉得这功能不可用。
 */
export function parseTranslatedArray(raw, expected) {
    const text = raw.trim();
    const candidates = [];
    for (const match of text.matchAll(/```(?:json)?[^\n]*\n([\s\S]*?)```/gi))
        candidates.push(match[1]);
    const firstBracket = text.indexOf('[');
    const lastBracket = text.lastIndexOf(']');
    if (firstBracket !== -1 && lastBracket > firstBracket)
        candidates.push(text.slice(firstBracket, lastBracket + 1));
    candidates.push(text);
    for (const candidate of candidates.reverse()) {
        try {
            const parsed = JSON.parse(candidate.trim());
            if (!Array.isArray(parsed))
                continue;
            const out = [];
            for (const item of parsed) {
                if (typeof item === 'string')
                    out.push(item);
                else if (typeof item === 'object' && item !== null && typeof item.text === 'string') {
                    out.push(item.text);
                }
            }
            if (out.length > 0)
                return out.slice(0, expected);
        }
        catch {
            // 换下一个候选
        }
    }
    return [];
}
/** 调一次模型，返回这一批的译文数组。 */
async function callModel(options, system, user) {
    const llm = options.ctx.get('llm');
    if (llm === undefined)
        throw new Error('宿主 LLM 服务不可用');
    let text = '';
    let finished = false;
    for await (const chunk of llm.stream({
        provider: options.model.provider,
        model: options.model.model,
        ...(options.model.reasoningEffort === undefined ? {} : { reasoningEffort: options.model.reasoningEffort }),
        system,
        messages: [{ role: 'user', content: [{ type: 'text', text: user }] }],
        ...(options.signal === undefined ? {} : { signal: options.signal }),
    })) {
        if (chunk.type === 'text-delta' && typeof chunk.text === 'string')
            text += chunk.text;
        if (chunk.type === 'finish') {
            finished = true;
            if (chunk.reason !== undefined && chunk.reason.kind !== 'stop') {
                throw new Error(chunk.reason.failure?.message ?? `模型生成失败：${chunk.reason.kind}`);
            }
        }
    }
    // 流没给出 finish 也接受：有些 provider 收尾时只发 text-delta。只要有文本就能用。
    if (text.trim().length === 0)
        throw new Error(finished ? '模型没有返回内容' : '模型调用中断，没有返回内容');
    return parseTranslatedArray(text, Number.MAX_SAFE_INTEGER);
}
/**
 * 翻译整篇。
 *
 * 单个批次失败不让整篇失败：记下失败的段落、保留原文、继续下一批，最后把错误一并
 * 汇报给面板。一篇 40 页的论文跑到第 9 批因为一次 429 全丢，用户体验是最差的。
 */
export async function translatePages(pages, options) {
    const system = buildSystemPrompt(options.config);
    const batchSize = options.config.blockBatchSize;
    const concurrency = options.config.translateConcurrency;
    const slots = [];
    const layout = pages.map((page, pageIndex) => ({
        page: page.page,
        blocks: page.blocks.map((block, blockIndex) => {
            if (block.kind === 'formula')
                return { kind: 'formula', latex: block.latex, untranslated: true };
            if (block.kind === 'image')
                return { kind: 'image', caption: block.caption };
            const entry = { kind: 'text', source: block.text, translated: block.text, subType: block.subType };
            slots.push({ pageIndex, blockIndex, block: entry });
            return entry;
        }),
    }));
    const failures = [];
    let translatedCount = 0;
    let done = 0;
    const batches = [];
    for (let index = 0; index < slots.length; index += batchSize)
        batches.push(slots.slice(index, index + batchSize));
    if (batches.length === 0)
        return { pages: layout, failures, translatedCount };
    // 有界并发：同时跑 concurrency 个批次，谁先完谁先补位。
    let cursor = 0;
    const workers = Array.from({ length: Math.min(concurrency, batches.length) }, async () => {
        for (;;) {
            const index = cursor;
            cursor += 1;
            const batch = batches[index];
            if (batch === undefined)
                return;
            const pageNumbers = [...new Set(batch.map((slot) => pages[slot.pageIndex]?.page ?? 0))];
            const pageHint = pageNumbers.length === 1 ? `第 ${String(pageNumbers[0])} 页` : `第 ${pageNumbers.join('、')} 页`;
            const user = buildUserPrompt(batch.map((slot) => slot.block), pageHint);
            try {
                const translated = await callModel(options, system, user);
                if (translated.length === 0) {
                    failures.push(`${pageHint}：模型返回的内容没法解析成译文数组，这一段保留原文`);
                }
                else {
                    batch.forEach((slot, offset) => {
                        const value = translated[offset];
                        if (typeof value !== 'string' || value.trim().length === 0)
                            return;
                        slot.block.translated = value;
                        translatedCount += 1;
                    });
                    if (translated.length < batch.length) {
                        failures.push(`${pageHint}：模型少返回了 ${String(batch.length - translated.length)} 段，这些段落保留原文`);
                    }
                }
            }
            catch (error) {
                options.signal?.throwIfAborted();
                failures.push(`${pageHint}：${error instanceof Error ? error.message : String(error)}（这一段保留原文）`);
            }
            done += batch.length;
            options.onProgress?.(done, slots.length);
        }
    });
    await Promise.all(workers);
    return { pages: layout, failures, translatedCount };
}
