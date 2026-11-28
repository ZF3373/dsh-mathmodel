import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
export class PaddleError extends Error {
    code;
    constructor(code, message) {
        super(message);
        this.code = code;
        this.name = 'PaddleError';
    }
}
function baseOf(raw) {
    return raw.trim().replace(/\/+$/, '');
}
function authHeader(token) {
    return `bearer ${token.trim()}`;
}
/**
 * Paddle 的 optionalPayload。和 retain-pdf 用同一套开关：
 *   useFormulaRecognition  —— 公式识别成 LaTeX（这是本功能存在的理由）
 *   useTableRecognition    —— 表格转 HTML
 *   markdownIgnoreLabels   —— 页眉页脚页码直接丢掉，不要混进正文
 */
function optionalPayload() {
    return {
        max_num_input_imgs: 1,
        useRegionDetection: true,
        useDocOrientationClassify: false,
        useDocUnwarping: false,
        useTextlineOrientation: false,
        useSealRecognition: false,
        useFormulaRecognition: true,
        useTableRecognition: true,
        useChartRecognition: false,
        markdownIgnoreLabels: ['header', 'header_image', 'footer', 'footer_image', 'number', 'footnote', 'aside_text'],
        layoutThreshold: 0.5,
        layoutNms: true,
        textDetLimitType: 'min',
        textDetLimitSideLen: 64,
        textDetThresh: 0.3,
        textDetBoxThresh: 0.6,
        textDetUnclipRatio: 1.5,
        textRecScoreThresh: 0,
        visualize: false,
    };
}
function readEnvelope(raw, what) {
    if (typeof raw !== 'object' || raw === null) {
        throw new PaddleError('invalid-response', `${what}：返回的不是 JSON 对象`);
    }
    return raw;
}
/** 提交一份 PDF，返回 Paddle 的 jobId。 */
async function submit(options, bytes, fileName) {
    const form = new FormData();
    form.append('model', options.model);
    form.append('optionalPayload', JSON.stringify(optionalPayload()));
    form.append('file', new Blob([bytes], { type: 'application/pdf' }), fileName);
    const response = await fetch(`${baseOf(options.baseUrl)}/api/v2/ocr/jobs`, {
        method: 'POST',
        headers: { authorization: authHeader(options.token) },
        body: form,
        ...(options.signal === undefined ? {} : { signal: options.signal }),
    });
    if (response.status === 401 || response.status === 403) {
        throw new PaddleError('unauthorized', 'PaddleOCR token 无效或已过期，请在翻译设置里更新');
    }
    const raw = await response.json().catch(() => null);
    const envelope = readEnvelope(raw, '提交 OCR 任务');
    if (!response.ok || (envelope.errorCode ?? 0) !== 0) {
        throw new PaddleError('submit-failed', `提交 OCR 任务失败：${envelope.errorMsg ?? `HTTP ${String(response.status)}`}`);
    }
    const data = envelope.data;
    const jobId = typeof data?.jobId === 'string' ? data.jobId : '';
    if (jobId.length === 0)
        throw new PaddleError('invalid-response', '提交 OCR 任务没有返回 jobId');
    return jobId;
}
async function poll(options, jobId) {
    const response = await fetch(`${baseOf(options.baseUrl)}/api/v2/ocr/jobs/${encodeURIComponent(jobId)}`, {
        headers: { authorization: authHeader(options.token) },
        ...(options.signal === undefined ? {} : { signal: options.signal }),
    });
    if (response.status === 401 || response.status === 403) {
        throw new PaddleError('unauthorized', 'PaddleOCR token 无效或已过期，请在翻译设置里更新');
    }
    const raw = await response.json().catch(() => null);
    const envelope = readEnvelope(raw, '查询 OCR 任务');
    if (!response.ok || (envelope.errorCode ?? 0) !== 0) {
        throw new PaddleError('task-failed', `查询 OCR 任务失败：${envelope.errorMsg ?? `HTTP ${String(response.status)}`}`);
    }
    return (envelope.data ?? { state: '' });
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** 把 Paddle 的块结果翻成我们自己的结构。只留翻译会用到的三种。 */
function toBlocks(raw) {
    if (!Array.isArray(raw))
        return [];
    const out = [];
    for (const item of raw) {
        if (typeof item !== 'object' || item === null)
            continue;
        const block = item;
        const type = typeof block.type === 'string' ? block.type : '';
        const subType = typeof block.sub_type === 'string' ? block.sub_type : '';
        const text = typeof block.text === 'string' ? block.text : '';
        if (type === 'formula') {
            const latex = text.trim();
            // 空公式块没有信息量，留着只会在译文中戳个空行。
            if (latex.length > 0)
                out.push({ kind: 'formula', latex });
            continue;
        }
        if (type === 'image') {
            out.push({ kind: 'image', caption: '' });
            continue;
        }
        const trimmed = text.trim();
        if (trimmed.length === 0)
            continue;
        out.push({ kind: 'text', text: trimmed, subType });
    }
    return out;
}
/**
 * 完整跑一次 OCR：提交 → 轮询 → 拉结果。
 *
 * 轮询用固定间隔而不是指数退避：一件 PDF 通常几十秒到几分钟，固定 3 秒既不会压垮
 * 服务端也能让进度看起来在动。
 */
export async function runPaddleOcr(options, pdfPath) {
    if (options.token.trim().length === 0) {
        throw new PaddleError('no-token', '还没有配置 PaddleOCR token，请在翻译设置里填写');
    }
    const bytes = new Uint8Array(await readFile(pdfPath));
    if (bytes.length === 0)
        throw new PaddleError('submit-failed', `文件是空的：${pdfPath}`);
    const jobId = await submit(options, bytes, basename(pdfPath));
    const interval = options.pollIntervalMs ?? 3000;
    const deadline = Date.now() + (options.timeoutMs ?? 20 * 60_000);
    let resultUrl = '';
    let totalPages = 0;
    for (;;) {
        options.signal?.throwIfAborted();
        if (Date.now() > deadline)
            throw new PaddleError('timeout', 'OCR 超时（20 分钟）：文件太大或服务繁忙，可以换个小一点的 PDF 再试');
        const data = await poll(options, jobId);
        const extracted = data.extractProgress?.extractedPages;
        const total = data.extractProgress?.totalPages;
        if (typeof total === 'number')
            totalPages = total;
        options.onProgress?.({ state: data.state, ...(typeof extracted === 'number' ? { extracted } : {}), ...(typeof total === 'number' ? { total } : {}) });
        if (data.state === 'failed') {
            throw new PaddleError('task-failed', `OCR 失败：${data.errorMsg ?? '服务端没有给出原因'}`);
        }
        if (data.state === 'done') {
            const url = data.resultUrl?.jsonUrl ?? '';
            if (url.length === 0)
                throw new PaddleError('invalid-response', 'OCR 完成但没有返回结果地址');
            resultUrl = url;
            break;
        }
        await sleep(interval);
    }
    // 结果地址是带签名的；附上鉴权头也不影响（签名优先）。
    const resultResponse = await fetch(resultUrl, {
        headers: { authorization: authHeader(options.token) },
        ...(options.signal === undefined ? {} : { signal: options.signal }),
    });
    if (!resultResponse.ok) {
        throw new PaddleError('invalid-response', `下载 OCR 结果失败：HTTP ${String(resultResponse.status)}`);
    }
    const payload = await resultResponse.json().catch(() => null);
    return parseResult(payload, totalPages);
}
/**
 * 解析 Paddle 的结果 JSON。
 *
 * 它的形状是 dataInfo.pages[].parsing_res_list[]；不同模型版本字段名会漂，
 * 所以这里按几个可能的名字依次尝试，全都没有就报 invalid-response 而不是静默返回空。
 */
export function parseResult(payload, reportedPages = 0) {
    if (typeof payload !== 'object' || payload === null) {
        throw new PaddleError('invalid-response', 'OCR 结果不是 JSON 对象');
    }
    const root = payload;
    const dataInfo = (root.dataInfo ?? root.data ?? root);
    const pagesRaw = Array.isArray(dataInfo.pages) ? dataInfo.pages : [];
    if (pagesRaw.length === 0) {
        throw new PaddleError('invalid-response', 'OCR 结果里没有页面数据');
    }
    const pages = [];
    pagesRaw.forEach((item, index) => {
        if (typeof item !== 'object' || item === null)
            return;
        const page = item;
        // 三种可能的块字段名，按新版到旧版依次尝试。
        const blocksRaw = page.parsing_res_list ?? page.parsingResList ?? page.layoutParsingResults ?? page.blocks;
        const blocks = toBlocks(blocksRaw);
        if (blocks.length > 0)
            pages.push({ page: index + 1, blocks });
    });
    if (pages.length === 0) {
        throw new PaddleError('invalid-response', 'OCR 结果里识别不出任何内容（可能是扫描件或空页）');
    }
    return { pages, reportedPages: reportedPages > 0 ? reportedPages : pages.length };
}
/** 试一次 token 是否可用。设置页的「测试连接」用。 */
export async function probePaddleToken(options) {
    if (options.token.trim().length === 0)
        return { ok: false, message: '还没有填写 token' };
    try {
        // 查一个一定不存在的 job：401/403 说明 token 无效，404 说明 token 是好的。
        const response = await fetch(`${baseOf(options.baseUrl)}/api/v2/ocr/jobs/mathmodel-token-probe-${String(Date.now())}`, {
            headers: { authorization: authHeader(options.token) },
            ...(options.signal === undefined ? {} : { signal: options.signal }),
        });
        if (response.status === 401 || response.status === 403)
            return { ok: false, message: 'token 无效或已过期' };
        return { ok: true, message: 'token 可用' };
    }
    catch (error) {
        return { ok: false, message: `连不上 PaddleOCR：${error instanceof Error ? error.message : String(error)}` };
    }
}
