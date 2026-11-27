import { defineTool, ToolArgsError } from '@deepseek-ai/dsh-tools';
import { readProject } from '../project.js';
import { readGlossary, matchedTerms } from '../glossary.js';
import { MMA_ERROR_CODES, MathModelError } from '../errors.js';
import { readTranslateConfig, writeTranslateConfig, loadPairs, validateTranslateInput, checkExtensionMatchesEngine, defaultEngine, buildTranslateConfig } from '../translate/workspace.js';
import { chaptersOf, segmentsOf } from '../translate/segments.js';
import { requireDir } from './shared.js';
const NEXT_HINT = '按语义单元翻译：一次译完一整段，不把一句话拆进两个单元；公式、代码、数字、引用键、标签原样保留。' +
    '译完一批后用 mma_check(scope="translate") 检查。规范见 mma_guide(topic="translation")';
/** 节在译文里的正文字数：判断「这一节译完了没有」。 */
function translatedLength(adapter, segment, target) {
    if (target === null)
        return 0;
    const counterpart = chaptersOf(target, adapter)[segment.sectionIndex - 1];
    return counterpart === undefined ? 0 : counterpart.prose.replace(/\s+/g, '').length;
}
/** 下一个未翻译的节：译文对应章节不存在或没有实质正文。 */
function nextSection(adapter, pairs, segments) {
    for (const segment of segments) {
        const pair = pairs.find((item) => item.file === segment.file);
        if (pair === undefined)
            continue;
        if (translatedLength(adapter, segment, pair.target) < 10) {
            return {
                file: segment.file,
                index: segment.sectionIndex,
                heading: segment.heading,
                line: segment.line,
                paragraphs: segment.paragraphs,
                terms: [],
            };
        }
    }
    return undefined;
}
export function translateTool() {
    return defineTool({
        name: 'mma_translate',
        description: '建立或查看翻译工作区：指定源文与译文（文件或目录）、译文语言与排版引擎；' +
            '不带 source/target 调用时返回翻译进度与下一个未译章节的段落级计划（语义单元，附本节命中的术语）。' +
            '翻译一致性检查用 mma_check(scope="translate")。',
        parameters: {
            projectDir: { type: 'string', required: true, description: '项目根目录的绝对路径' },
            source: { type: 'string', description: '源文路径，相对项目根；文件或目录（目录时按相对路径逐文件配对）' },
            target: { type: 'string', description: '译文路径，相对项目根；与 source 同为文件或同为目录' },
            targetLang: { type: 'string', enum: ['zh', 'en'], description: '译文语言。源文与译文语言不同才需要翻译' },
            engine: {
                type: 'string',
                enum: ['typst', 'latex', 'markdown'],
                description: '源文与译文的排版引擎；默认继承项目配置（PDF 转出的 Markdown 用 markdown）',
            },
        },
        output: {
            schema: {
                type: 'object',
                additionalProperties: false,
                properties: {
                    source: { type: 'string', required: true },
                    target: { type: 'string', required: true },
                    targetLang: { type: 'string', enum: ['zh', 'en'], required: true },
                    engine: { type: 'string', required: true },
                    configured: { type: 'boolean', required: true, description: '本次调用是否写入/更新了工作区配置' },
                    totalSections: { type: 'integer', required: true, description: '源文章节总数' },
                    doneSections: { type: 'integer', required: true, description: '译文已有正文的章节数' },
                    next: {
                        type: 'object',
                        additionalProperties: false,
                        description: '下一个待翻译的章节及其语义单元',
                        properties: {
                            file: { type: 'string', required: true },
                            index: { type: 'integer', required: true },
                            heading: { type: 'string', required: true },
                            line: { type: 'integer', required: true },
                            paragraphs: {
                                type: 'array',
                                required: true,
                                items: {
                                    type: 'object',
                                    additionalProperties: false,
                                    properties: {
                                        id: { type: 'string', required: true },
                                        line: { type: 'integer', required: true },
                                        lines: { type: 'integer', required: true },
                                    },
                                },
                            },
                            terms: {
                                type: 'array',
                                required: true,
                                items: {
                                    type: 'object',
                                    additionalProperties: false,
                                    properties: {
                                        term: { type: 'string', required: true },
                                        translation: { type: 'string', required: true },
                                    },
                                },
                            },
                        },
                    },
                    nextHint: { type: 'string', required: true },
                },
            },
            render: (_args, value) => {
                const next = value.next;
                const units = next === undefined ? '' : `，共 ${next.paragraphs.length} 段`;
                const terms = next === undefined || next.terms.length === 0 ? '' : `\n本节术语：${next.terms.map((item) => `${item.term} → ${item.translation}`).join('；')}`;
                return [
                    {
                        type: 'text',
                        text: `${value.configured ? '已更新' : '查看'}翻译工作区：${value.source} → ${value.target}（${value.targetLang}，${value.engine}）\n` +
                            `进度：${value.doneSections}/${value.totalSections} 节` +
                            (next === undefined ? '，全部译完' : `，下一节 ${next.file} 第 ${next.index} 节${next.heading ? `「${next.heading}」` : ''}${units}${terms}`) +
                            `\n下一步：${value.nextHint}`,
                    },
                ];
            },
        },
        async execute(args, exec) {
            const violations = requireDir(args.projectDir);
            const input = {
                ...(args.source !== undefined ? { source: args.source } : {}),
                ...(args.target !== undefined ? { target: args.target } : {}),
                ...(args.targetLang !== undefined ? { targetLang: args.targetLang } : {}),
                ...(args.engine !== undefined ? { engine: args.engine } : {}),
            };
            for (const violation of validateTranslateInput(input))
                violations.push(violation);
            if (violations.length > 0)
                throw new ToolArgsError(violations);
            const project = await readProject(args.projectDir, exec.signal);
            let configured = false;
            let config = await readTranslateConfig(args.projectDir, exec.signal);
            const wantsConfigure = input.source !== undefined;
            if (wantsConfigure) {
                const engine = defaultEngine(project, input.engine);
                for (const violation of checkExtensionMatchesEngine(input.source, engine))
                    violations.push(violation);
                if (violations.length > 0)
                    throw new ToolArgsError(violations);
                config = buildTranslateConfig({
                    source: input.source,
                    target: input.target,
                    targetLang: input.targetLang,
                    engine,
                });
                await writeTranslateConfig(args.projectDir, config, exec.signal);
                configured = true;
            }
            if (config === null) {
                throw new MathModelError(MMA_ERROR_CODES.NO_WORKSPACE, '翻译工作区未建立：先提供 source、target、targetLang 调用 mma_translate');
            }
            // 配置阶段先校验源文存在与源/译文形态一致（loadPairs 内部抛领域错误）。
            const { adapter, pairs } = await loadPairs(args.projectDir, config, exec.signal);
            const glossary = (await readGlossary(args.projectDir, exec.signal)).entries;
            const segments = pairs.flatMap((pair) => segmentsOf(pair, adapter));
            let doneSections = 0;
            for (const segment of segments) {
                const pair = pairs.find((item) => item.file === segment.file);
                if (pair === undefined)
                    continue;
                if (translatedLength(adapter, segment, pair.target) >= 10)
                    doneSections += 1;
            }
            const pending = nextSection(adapter, pairs, segments);
            if (pending !== undefined) {
                const source = pairs.find((item) => item.file === pending.file)?.source;
                const counterpart = source === undefined ? undefined : chaptersOf(source, adapter)[pending.index - 1];
                if (counterpart !== undefined) {
                    pending.terms = matchedTerms(glossary, counterpart.prose).map((entry) => ({
                        term: entry.term,
                        translation: entry.translation,
                    }));
                }
            }
            return {
                source: config.source,
                target: config.target,
                targetLang: config.targetLang,
                engine: config.engine,
                configured,
                totalSections: segments.length,
                doneSections,
                ...(pending !== undefined ? { next: pending } : {}),
                nextHint: pending === undefined ? '全部章节都有译文；跑 mma_check(scope="translate") 做一致性检查' : NEXT_HINT,
            };
        },
    });
}
