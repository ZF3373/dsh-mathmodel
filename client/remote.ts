import { z } from 'zod'
import type { InvocationDescriptor, InvocationParameterDescriptor, TypertCodec, TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol'

const PACKAGE = 'dsh-mathmodel'
const NAMESPACE = 'mathmodel'

function codec(typeSymbol: string, schema: z.ZodType, jsonSchema: Record<string, unknown> = {}): TypertCodec {
  return { mode: 'strict', typeSymbol, create: () => schema, jsonSchema }
}

function parameter(name: string, schema: z.ZodType, jsonSchema: Record<string, unknown> = {}): InvocationParameterDescriptor {
  const value = codec(`${PACKAGE}#${name}`, schema, jsonSchema)
  return { name, wire: name, source: 'json', codec: value }
}

function endpoint(method: string, parameters: InvocationParameterDescriptor[]): InvocationDescriptor {
  return {
    id: `${PACKAGE}#${NAMESPACE}/${method}`,
    service: NAMESPACE,
    namespace: NAMESPACE,
    method,
    invocation: { kind: 'direct' },
    parameters,
    cancellation: { parameter: 'signal' },
    result: codec(`${PACKAGE}#${method}:result`, z.unknown()),
  }
}

const projectDir = () => parameter('projectDir', z.string(), { type: 'string' })
const input = () => parameter('input', z.record(z.string(), z.unknown()), { type: 'object' })
const entries = () => parameter('entries', z.array(z.unknown()), { type: 'array', items: {} })
const papers = () => parameter('papers', z.array(z.unknown()), { type: 'array', items: {} })
const text = (name: string) => parameter(name, z.string(), { type: 'string' })
const integer = (name: string) => parameter(name, z.number().int(), { type: 'integer' })

export const MATHMODEL_REMOTE: TypertRemoteContribution = {
  package: PACKAGE,
  descriptors: [
    endpoint('init', [projectDir(), input()]),
    endpoint('guide', [text('topic')]),
    endpoint('record', [projectDir(), entries()]),
    endpoint('check', [projectDir(), text('scope')]),
    endpoint('translateWorkspace', [projectDir(), input()]),
    endpoint('glossary', [projectDir(), entries()]),
    endpoint('library', [projectDir(), entries()]),
    endpoint('workflowStart', [projectDir(), text('template')]),
    endpoint('workflowStatus', [projectDir()]),
    endpoint('workflowApprove', [projectDir(), text('step'), text('decision'), text('comment')]),
    endpoint('reviewStatus', [projectDir()]),
    endpoint('reviewRecord', [projectDir(), input()]),
    endpoint('translateContinue', [projectDir()]),
    endpoint('reviewRun', [projectDir(), integer('round'), text('executor'), integer('ensemble')]),
    endpoint('figureReplan', [projectDir(), text('path'), text('instruction')]),
    endpoint('readText', [projectDir(), text('path')]),
    endpoint('writeText', [projectDir(), text('path'), text('content')]),
    endpoint('createFile', [projectDir(), text('path'), text('content')]),
    endpoint('deleteFile', [projectDir(), text('path')]),
    endpoint('renameFile', [projectDir(), text('from'), text('to')]),
    // 0.7.0：初始化前探测、生效配置回读
    endpoint('probe', [projectDir()]),
    endpoint('settings', []),
    // 0.7.0：想法生成与精炼
    endpoint('ideaBoard', [projectDir()]),
    endpoint('generateIdeas', [projectDir(), input()]),
    endpoint('refineIdea', [projectDir(), input()]),
    endpoint('removeIdea', [projectDir(), text('name')]),
    // 0.7.0：文献检索与新颖性判定
    endpoint('searchLiterature', [projectDir(), input()]),
    endpoint('registerPapers', [projectDir(), papers()]),
    endpoint('checkNovelty', [projectDir(), input()]),
    // 0.22.0：写作引用闭环 + 素材包 + 想法对擂（对标 AI-Scientist 的 writeup / rank_ideas）
    endpoint('citationCandidates', [projectDir(), input()]),
    endpoint('exportBib', [projectDir()]),
    endpoint('writeupBrief', [projectDir()]),
    endpoint('rankIdeas', [projectDir(), input()]),
    // 0.7.0：实验闭环
    endpoint('experimentBoard', [projectDir()]),
    endpoint('planExperiments', [projectDir(), input()]),
    endpoint('bindExperiment', [projectDir(), input()]),
    endpoint('stepExperiment', [projectDir(), input()]),
    endpoint('experimentNotes', [projectDir()]),
    endpoint('reopenExperiment', [projectDir()]),
    // 0.7.0：审稿意见转修改清单
    endpoint('reviewFixTasks', [projectDir(), input()]),
    // 0.11.0：RetainPDF 译文直读（不依赖它的后端进程）
    endpoint('retainPdfLibrary', [input()]),
    endpoint('retainPdfFile', [input()]),
    endpoint('retainPdfSideBySide', [input()]),
    // 0.15.0：本机文章翻译（自建 OCR + 块级翻译流水线，与上面的 RetainPDF 译文库无关）
    endpoint('paperFolder', [input()]),
    endpoint('paperConfigRead', [input()]),
    endpoint('paperConfigWrite', [input()]),
    endpoint('paperConfigProbe', [input()]),
    endpoint('paperTasks', [input()]),
    endpoint('paperResult', [input()]),
    endpoint('paperDelete', [input()]),
    endpoint('paperTranslate', [input()]),
    endpoint('paperPdfFile', [input()]),
    // 0.16.0：赛题/数据收件箱 + 本机环境自检（「文件」页顶部的上传条）
    endpoint('intakeFiles', [projectDir()]),
    endpoint('intakeUpload', [projectDir(), input()]),
    endpoint('intakeDelete', [projectDir(), text('path')]),
    endpoint('intakeProbe', [projectDir()]),
    // 0.19.0：编译论文主文件并解析报错（对齐 MathModelAgent 6verity 的编译硬门禁）
    endpoint('compileCheck', [projectDir()]),
    // 0.17.0：译文库的文件夹来源（RetainPDF 与本机翻译之外，第三方工具翻好的 PDF）
    endpoint('translationLibrary', [input()]),
    endpoint('translationLibraryAdd', [input()]),
    endpoint('translationLibraryRemove', [input()]),
    // 0.23.0：交稿打包 / 项目备份 / 图表历史版本 / 篇幅统计（对标 ModexAgent 的交付与版本能力）
    endpoint('packageProject', [projectDir(), text('mode')]),
    endpoint('exportsList', [projectDir()]),
    endpoint('figureVersions', [projectDir(), text('path')]),
    endpoint('figureRestore', [projectDir(), text('path'), text('version')]),
    endpoint('paperStats', [projectDir()]),
  ],
}

export type RemoteResult<T> = { ok: true; value: T } | { ok: false; error: { code: string; message: string; details?: Record<string, unknown> } }

export class RemoteCallError extends Error {
  constructor(readonly code: string, message: string, readonly details?: Record<string, unknown>) {
    super(message)
    this.name = 'RemoteCallError'
  }
}

type RemoteNamespace = Record<string, (...args: unknown[]) => Promise<RemoteResult<unknown>>>

export type MathModelGateway = {
  $mount?: (contribution: TypertRemoteContribution) => Promise<() => Promise<void>>
  mathmodel?: RemoteNamespace
}

export async function callRemote<T>(gateway: MathModelGateway, method: string, args: unknown[], signal?: AbortSignal): Promise<T> {
  const call = gateway.mathmodel?.[method]
  if (call === undefined) throw new RemoteCallError('mathmodel/unavailable', '面板直连不可用：请重启 dsh 后重试')
  const result = await call(...args, signal ?? new AbortController().signal)
  if (!result.ok) throw new RemoteCallError(result.error.code, result.error.message, result.error.details)
  return result.value as T
}

