import type { Context } from '@deepseek-ai/cordis'
import { ToolArgsError, type ToolDefinition, type ToolRunContext } from '@deepseek-ai/dsh-tools'
import { principalOf, Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { MathModelError } from '../errors.js'
import { probeWorkspace } from '../probe.js'
import { RESEARCH_DEFAULTS, researchOptions, type ResearchOptions, type ToolOptions } from '../tools/shared.js'
import { createWorkspaceFile, deleteWorkspaceFile, readWorkspaceText, renameWorkspaceFile, writeWorkspaceText } from './files.js'
import { ensureRetainPdfSideBySide, listRetainPdfLibrary, readRetainPdfFile } from '../retainpdf.js'
import { continueTranslation } from './translate.js'
import { runReview, reviewFixTasks } from './review.js'
import { replanFigure } from './figure.js'
import { generateIdeas, readIdeaBoard, refineIdea, removeIdea } from './ideation.js'
import { checkNovelty, registerPapers, searchLiterature } from './novelty.js'
import { bindExperiment, experimentBoard, experimentNotes, planExperiments, reopenExperiment, stepExperiment } from './experiment.js'

const NAMESPACE = 'mathmodel'
const DEFAULT_OPTIONS: ToolOptions = {
  valueMatchDigits: 4,
  listLimit: 6,
  maxIssues: 200,
  untrackedMinDigits: 5,
  maxReviewRounds: 4,
  reviewPassScore: 80,
  ...RESEARCH_DEFAULTS,
}

export type RemoteTools = Readonly<Record<string, ToolDefinition>>
export type RemoteConfig = { tools: RemoteTools; options?: ToolOptions; guidesDir?: string }

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    'mathmodel/owner-only': Record<string, never>
    'mathmodel/invalid-args': { readonly violations: string[] }
    'mathmodel/failed': { readonly code: string }
    'mathmodel/internal': Record<string, never>
  }
}

function objectInput(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new RemoteError('mathmodel/invalid-args', 'input 必须是对象', { violations: ['input 必须是对象'] })
  }
  return value as Record<string, unknown>
}

function remoteError(error: unknown): RemoteError {
  if (error instanceof RemoteError) return error
  if (error instanceof ToolArgsError) {
    return new RemoteError('mathmodel/invalid-args', error.message, { violations: error.violations })
  }
  if (error instanceof MathModelError) {
    return new RemoteError('mathmodel/failed', error.message, { code: error.code })
  }
  return new RemoteError('mathmodel/internal', error instanceof Error ? error.message : String(error), {})
}

export class MathModelRemote extends TypertRemoteService {
  constructor(ctx: Context, private readonly config: RemoteConfig) {
    super(ctx, NAMESPACE, { namespace: NAMESPACE })
  }

  private authorize(signal: AbortSignal): void {
    signal.throwIfAborted()
    if (principalOf(this.ctx.invocation) !== undefined) {
      throw new RemoteError('mathmodel/owner-only', '只有本地所有者可以操作数模论文面板', {})
    }
  }

  private async invoke(name: string, args: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
    this.authorize(signal)
    try {
      return await this.config.tools[name].execute(args, { signal } as unknown as ToolRunContext)
    } catch (error) {
      throw remoteError(error)
    }
  }

  private async fileOperation<T>(operation: (signal: AbortSignal) => Promise<T>, signal: AbortSignal): Promise<T> {
    this.authorize(signal)
    try {
      return await operation(signal)
    } catch (error) {
      throw remoteError(error)
    }
  }

  @Remote
  init(projectDir: string, input: unknown, signal: AbortSignal): Promise<unknown> {
    return this.invoke('mma_init', { projectDir, ...objectInput(input) }, signal)
  }

  @Remote
  guide(topic: string, signal: AbortSignal): Promise<unknown> {
    return this.invoke('mma_guide', { topic }, signal)
  }

  @Remote
  record(projectDir: string, entries: unknown, signal: AbortSignal): Promise<unknown> {
    return this.invoke('mma_record', { projectDir, entries }, signal)
  }

  @Remote
  check(projectDir: string, scope: string, signal: AbortSignal): Promise<unknown> {
    return this.invoke('mma_check', { projectDir, scope }, signal)
  }

  @Remote
  translateWorkspace(projectDir: string, input: unknown, signal: AbortSignal): Promise<unknown> {
    return this.invoke('mma_translate', { projectDir, ...objectInput(input) }, signal)
  }

  @Remote
  glossary(projectDir: string, entries: unknown, signal: AbortSignal): Promise<unknown> {
    return this.invoke('mma_glossary', { projectDir, entries }, signal)
  }

  @Remote
  library(projectDir: string, entries: unknown, signal: AbortSignal): Promise<unknown> {
    return this.invoke('mma_library', { projectDir, entries }, signal)
  }

  @Remote
  workflowStart(projectDir: string, template: string, signal: AbortSignal): Promise<unknown> {
    return this.invoke('mma_workflow', {
      projectDir,
      action: 'start',
      ...(template.length > 0 ? { template } : {}),
    }, signal)
  }

  @Remote
  workflowStatus(projectDir: string, signal: AbortSignal): Promise<unknown> {
    return this.invoke('mma_workflow', { projectDir, action: 'status' }, signal)
  }

  @Remote
  workflowApprove(projectDir: string, step: string, decision: string, comment: string, signal: AbortSignal): Promise<unknown> {
    return this.invoke('mma_workflow', {
      projectDir,
      action: 'approve',
      step,
      decision,
      ...(comment.length > 0 ? { comment } : {}),
    }, signal)
  }

  @Remote
  reviewStatus(projectDir: string, signal: AbortSignal): Promise<unknown> {
    return this.invoke('mma_review', { projectDir, action: 'status' }, signal)
  }

  @Remote
  reviewRecord(projectDir: string, input: unknown, signal: AbortSignal): Promise<unknown> {
    return this.invoke('mma_review', { projectDir, action: 'record', ...objectInput(input) }, signal)
  }

  @Remote
  translateContinue(projectDir: string, signal: AbortSignal): Promise<unknown> {
    return this.fileOperation((current) => continueTranslation(this.ctx, projectDir, current), signal)
  }

  /** ensemble=0 表示用 profile 配置的默认路数；面板可在发起审稿时临时改档。 */
  @Remote
  reviewRun(projectDir: string, round: number, executor: string, ensemble: number, signal: AbortSignal): Promise<unknown> {
    const base = this.config.options ?? DEFAULT_OPTIONS
    const options = Number.isInteger(ensemble) && ensemble >= 1 ? { ...base, reviewEnsemble: Math.min(ensemble, 5) } : base
    return this.fileOperation((current) => runReview(this.ctx, projectDir, round, executor, options, this.config.guidesDir, current), signal)
  }

  @Remote
  figureReplan(projectDir: string, path: string, instruction: string, signal: AbortSignal): Promise<unknown> {
    return this.fileOperation((current) => replanFigure(this.ctx, projectDir, path, instruction, current), signal)
  }

  /**
   * RetainPDF 书库：列出所有已翻译的书（作业）与它们的译文 PDF。
   * 不依赖 RetainPDF 后端进程——产物就在盘上（见 src/retainpdf.ts）。
   * @param input - retainpdfDataDir 可覆盖数据目录；省略则按约定位置探测。
   */
  @Remote
  retainPdfLibrary(input: unknown, signal: AbortSignal): Promise<unknown> {
    const options = objectInput(input)
    const dataDir = typeof options.retainpdfDataDir === 'string' ? options.retainpdfDataDir : undefined
    return this.fileOperation((current) => listRetainPdfLibrary({ dataDir }, current), signal)
  }

  /** 读一份 RetainPDF 的译文或原文 PDF（字节由面板自己渲染，不走浏览器 HTTP）。 */
  @Remote
  retainPdfFile(input: unknown, signal: AbortSignal): Promise<unknown> {
    const options = objectInput(input)
    const path = options.path
    if (typeof path !== 'string') {
      throw new RemoteError('mathmodel/invalid-args', 'path 必须是字符串', { violations: ['path 必须是字符串'] })
    }
    const dataDir = typeof options.retainpdfDataDir === 'string' ? options.retainpdfDataDir : undefined
    return this.fileOperation(async (current) => {
      const file = await readRetainPdfFile({ dataDir }, path, current)
      // 字节走 base64：Remote 的 JSON 线格式不传裸二进制。
      return { path: file.path, name: file.name, base64: Buffer.from(file.bytes).toString('base64') }
    }, signal)
  }

  /**
   * 让 RetainPDF 排一份左右对照 PDF 并读回原件（无水印那份）。
   * 盘上已有缓存就直接读，不碰后端；后端没跑返回 null，面板退回单栏译文。
   */
  @Remote
  retainPdfSideBySide(input: unknown, signal: AbortSignal): Promise<unknown> {
    const options = objectInput(input)
    const jobId = options.jobId
    if (typeof jobId !== 'string') {
      throw new RemoteError('mathmodel/invalid-args', 'jobId 必须是字符串', { violations: ['jobId 必须是字符串'] })
    }
    const dataDir = typeof options.retainpdfDataDir === 'string' ? options.retainpdfDataDir : undefined
    return this.fileOperation(async (current) => {
      const file = await ensureRetainPdfSideBySide({ dataDir }, jobId, current)
      if (file === null) return null
      return { path: file.path, base64: Buffer.from(file.bytes).toString('base64') }
    }, signal)
  }

  @Remote
  readText(projectDir: string, path: string, signal: AbortSignal): Promise<unknown> {
    return this.fileOperation((current) => readWorkspaceText(projectDir, path, current), signal)  }

  @Remote
  writeText(projectDir: string, path: string, content: string, signal: AbortSignal): Promise<unknown> {
    return this.fileOperation((current) => writeWorkspaceText(projectDir, path, content, current), signal)
  }

  @Remote
  createFile(projectDir: string, path: string, content: string, signal: AbortSignal): Promise<unknown> {
    return this.fileOperation((current) => createWorkspaceFile(projectDir, path, content, current), signal)
  }

  @Remote
  deleteFile(projectDir: string, path: string, signal: AbortSignal): Promise<unknown> {
    return this.fileOperation((current) => deleteWorkspaceFile(projectDir, path, current), signal)
  }

  @Remote
  renameFile(projectDir: string, from: string, to: string, signal: AbortSignal): Promise<unknown> {
    return this.fileOperation((current) => renameWorkspaceFile(projectDir, from, to, current), signal)
  }

  /** 初始化前就能调：探测工作区形态，面板据此把初始化变成一次确认。 */
  @Remote
  probe(projectDir: string, signal: AbortSignal): Promise<unknown> {
    return this.fileOperation((current) => probeWorkspace(projectDir, current), signal)
  }

  /** 生效配置回读，面板不再硬编码达标线与各上限。 */
  @Remote
  settings(signal: AbortSignal): Promise<unknown> {
    this.authorize(signal)
    return Promise.resolve({ options: { ...DEFAULT_OPTIONS, ...(this.config.options ?? {}) }, guidesDir: this.config.guidesDir ?? '' })
  }

  @Remote
  ideaBoard(projectDir: string, signal: AbortSignal): Promise<unknown> {
    return this.fileOperation((current) => readIdeaBoard(projectDir, current), signal)
  }

  @Remote
  generateIdeas(projectDir: string, input: unknown, signal: AbortSignal): Promise<unknown> {
    return this.fileOperation((current) => generateIdeas(this.ctx, projectDir, objectInput(input), this.research(current), current), signal)
  }

  @Remote
  refineIdea(projectDir: string, input: unknown, signal: AbortSignal): Promise<unknown> {
    return this.fileOperation((current) => refineIdea(this.ctx, projectDir, objectInput(input) as { name: string; instruction?: string }, current), signal)
  }

  @Remote
  removeIdea(projectDir: string, name: string, signal: AbortSignal): Promise<unknown> {
    return this.fileOperation((current) => removeIdea(projectDir, name, current), signal)
  }

  @Remote
  searchLiterature(projectDir: string, input: unknown, signal: AbortSignal): Promise<unknown> {
    return this.fileOperation((current) => searchLiterature(projectDir, objectInput(input) as { query: string; engine?: string; limit?: number }, this.research(current), current), signal)
  }

  @Remote
  registerPapers(projectDir: string, papers: unknown, signal: AbortSignal): Promise<unknown> {
    return this.fileOperation((current) => registerPapers(projectDir, (Array.isArray(papers) ? papers : []) as never, current), signal)
  }

  @Remote
  checkNovelty(projectDir: string, input: unknown, signal: AbortSignal): Promise<unknown> {
    return this.fileOperation((current) => checkNovelty(this.ctx, projectDir, objectInput(input) as { name: string; rounds?: number; engine?: string }, this.research(current), current), signal)
  }

  @Remote
  experimentBoard(projectDir: string, signal: AbortSignal): Promise<unknown> {
    return this.fileOperation((current) => experimentBoard(projectDir, this.config.options ?? DEFAULT_OPTIONS, current), signal)
  }

  @Remote
  planExperiments(projectDir: string, input: unknown, signal: AbortSignal): Promise<unknown> {
    return this.fileOperation((current) => planExperiments(this.ctx, projectDir, objectInput(input) as { idea?: string; script?: string }, this.config.options ?? DEFAULT_OPTIONS, current), signal)
  }

  @Remote
  bindExperiment(projectDir: string, input: unknown, signal: AbortSignal): Promise<unknown> {
    return this.fileOperation((current) => bindExperiment(projectDir, objectInput(input) as { idea?: string; script?: string; plan?: string[] }, current), signal)
  }

  @Remote
  stepExperiment(projectDir: string, input: unknown, signal: AbortSignal): Promise<unknown> {
    return this.fileOperation((current) => stepExperiment(this.ctx, projectDir, objectInput(input) as { note?: string; skipCodeChange?: boolean; force?: boolean }, this.config.options ?? DEFAULT_OPTIONS, current), signal)
  }

  @Remote
  experimentNotes(projectDir: string, signal: AbortSignal): Promise<unknown> {
    return this.fileOperation((current) => experimentNotes(this.ctx, projectDir, current), signal)
  }

  @Remote
  reopenExperiment(projectDir: string, signal: AbortSignal): Promise<unknown> {
    return this.fileOperation((current) => reopenExperiment(projectDir, current), signal)
  }

  @Remote
  reviewFixTasks(projectDir: string, input: unknown, signal: AbortSignal): Promise<unknown> {
    return this.fileOperation((current) => reviewFixTasks(this.ctx, projectDir, objectInput(input) as { round?: number; maxTasks?: number }, current), signal)
  }

  /** 每次调用重新取配置，profile 里改了研究参数不用重启面板。 */
  private research(signal: AbortSignal): ResearchOptions {
    signal.throwIfAborted()
    return researchOptions(this.config.options ?? DEFAULT_OPTIONS)
  }
}
