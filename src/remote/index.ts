import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import type { Context } from '@deepseek-ai/cordis'
import { ToolArgsError, type ToolDefinition, type ToolRunContext } from '@deepseek-ai/dsh-tools'
import { principalOf, Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { MathModelError } from '../errors.js'
import { readProject } from '../project.js'
import { probeWorkspace } from '../probe.js'
import { RESEARCH_DEFAULTS, researchOptions, type ResearchOptions, type ToolOptions } from '../tools/shared.js'
import { createWorkspaceFile, deleteWorkspaceFile, readWorkspaceText, renameWorkspaceFile, writeWorkspaceText } from './files.js'
import { ensureRetainPdfSideBySide, listRetainPdfLibrary, readRetainPdfFile } from '../retainpdf.js'
import { DEFAULT_CONFIG, readConfig, writeConfig, type PaperTranslateConfig } from '../paper/config.js'
import { FolderError, listFolder, resolvePaperFile } from '../paper/folder.js'
import { probePaddleToken } from '../paper/paddle.js'
import { deleteTask, listTasks, readResult, readTask, runPaperTranslation, taskIdFor } from '../paper/tasks.js'
import { addFolder, readLibrary, removeFolder } from '../paper/library.js'
import { continueTranslation } from './translate.js'
import { runReview, reviewFixTasks } from './review.js'
import { listFigureVersions, replanFigure, restoreFigureVersion } from './figure.js'
import { listExports, packageProject, type PackageMode } from './package.js'
import { paperStats } from '../stats.js'
import { compileCheck } from './compile.js'
import { generateIdeas, readIdeaBoard, refineIdea, removeIdea, rankIdeas } from './ideation.js'
import { checkNovelty, registerPapers, searchLiterature } from './novelty.js'
import { citationCandidates, exportBib, writeupBrief } from './writeup.js'
import { bindExperiment, experimentBoard, experimentNotes, planExperiments, reopenExperiment, stepExperiment } from './experiment.js'
import { deleteIntake, IntakeError, listIntake, saveIntake } from '../intake/upload.js'
import { probeEnvironment } from '../intake/probe.js'

const NAMESPACE = 'mathmodel'

/** 正在跑的翻译任务（按 taskId）。防止连点两下把同一篇翻两遍。 */
const runningPapers = new Map<string, Promise<unknown>>()

/** 配置与任务数据落在用户主目录下（见 src/paper/config.ts 的 dataDir）。 */
function homeDir(): string {
  return process.env.USERPROFILE ?? process.env.HOME ?? homedir()
}
const DEFAULT_OPTIONS: ToolOptions = {
  valueMatchDigits: 4,
  listLimit: 6,
  maxIssues: 200,
  untrackedMinDigits: 5,
  maxReviewRounds: 4,
  reviewPassScore: 80,
  contestPageLimit: 20,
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

/** 收件箱的拒绝原因要能被面板区分（格式不支持 / 太大 / 命名非法），所以带 code 出去。 */
function intakeRemoteError(error: unknown): RemoteError {
  if (error instanceof IntakeError) {
    return new RemoteError('mathmodel/failed', error.message, { code: `INTAKE_${error.code.toUpperCase().replace(/-/g, '_')}` })
  }
  return remoteError(error)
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

  /**
   * 「本机文章」：列出一个文件夹里的 PDF。
   * 与 RetainPDF 译文库完全独立——那边读它自己的数据目录，这边读用户选的任意文件夹。
   */
  @Remote
  paperFolder(input: unknown, signal: AbortSignal): Promise<unknown> {
    const options = objectInput(input)
    const path = options.path
    if (typeof path !== 'string') {
      throw new RemoteError('mathmodel/invalid-args', 'path 必须是字符串', { violations: ['path 必须是字符串'] })
    }
    return this.fileOperation(async (current) => {
      signal.throwIfAborted()
      try {
        return await listFolder(path)
      } catch (error) {
        if (error instanceof FolderError) {
          // 把 code 带出去：面板要区分「不存在 / 没权限 / 不是文件夹」给不同提示。
          throw new RemoteError('mathmodel/failed', error.message, { code: `FOLDER_${error.code.toUpperCase().replace(/-/g, '_')}` })
        }
        throw error
      }
    }, signal)
  }

  /** 读翻译配置（含 token 是否已填，但**不回传 token 明文**给面板以外的调用方）。 */
  @Remote
  paperConfigRead(input: unknown, signal: AbortSignal): Promise<unknown> {
    void input
    return this.fileOperation(async (current) => {
      current.throwIfAborted()
      const config = await readConfig()
      // token 只回一个「填了没有」的布尔：面板不需要看到它，避免日志/截图里泄漏。
      const { paddleToken, ...rest } = config
      return { ...rest, paddleTokenSet: paddleToken.trim().length > 0 }
    }, signal)
  }

  /** 写翻译配置。只覆盖传进来的字段，没传的保持原值。 */
  @Remote
  paperConfigWrite(input: unknown, signal: AbortSignal): Promise<unknown> {
    const options = objectInput(input)
    return this.fileOperation(async (current) => {
      current.throwIfAborted()
      const existing = await readConfig()
      const next: PaperTranslateConfig = { ...existing }
      const strings: Array<keyof PaperTranslateConfig> = [
        'paddleBaseUrl', 'paddleModel', 'provider', 'model', 'reasoningEffort',
        'glossary', 'instructions', 'lastFolder',
      ]
      for (const key of strings) {
        const value = options[key]
        if (typeof value === 'string') (next[key] as string) = value
      }
      // token 用 null 表示「不要动」，空串表示「清掉」。
      if (typeof options.paddleToken === 'string') next.paddleToken = options.paddleToken
      if (options.targetLanguage === 'zh' || options.targetLanguage === 'en') next.targetLanguage = options.targetLanguage
      if (typeof options.blockBatchSize === 'number') next.blockBatchSize = options.blockBatchSize
      if (typeof options.translateConcurrency === 'number') next.translateConcurrency = options.translateConcurrency
      // 文件夹清单整表替换：增删由面板在当前清单上算好再传，writeConfig 里统一规范（去重/截断）。
      if (Array.isArray(options.folders)) {
        next.folders = options.folders.filter((row): row is string => typeof row === 'string' && row.trim().length > 0)
      }
      const saved = await writeConfig(next)
      const { paddleToken, ...rest } = saved
      return { ...rest, paddleTokenSet: paddleToken.trim().length > 0 }
    }, signal)
  }

  /** 试一下 Paddle token 能不能用。设置页的「测试连接」。 */
  @Remote
  paperConfigProbe(input: unknown, signal: AbortSignal): Promise<unknown> {
    const options = objectInput(input)
    return this.fileOperation(async (current) => {
      current.throwIfAborted()
      const config = await readConfig()
      const token = typeof options.paddleToken === 'string' && options.paddleToken.length > 0
        ? options.paddleToken
        : config.paddleToken
      const baseUrl = typeof options.paddleBaseUrl === 'string' && options.paddleBaseUrl.length > 0
        ? options.paddleBaseUrl
        : config.paddleBaseUrl
      return await probePaddleToken({ baseUrl, token, signal: current })
    }, signal)
  }

  /**
   * 读一篇待翻译/正在看的 PDF 的字节（面板预览用）。
   *
   * 不复用 workspaceFiles：那是按工作区作用域读盘的，而用户选的文件夹通常在工作区之外。
   * 这里自己校验路径（必须是存在的 .pdf），把字节以 base64 走线。
   */
  @Remote
  paperPdfFile(input: unknown, signal: AbortSignal): Promise<unknown> {
    const options = objectInput(input)
    const path = options.path
    if (typeof path !== 'string') {
      throw new RemoteError('mathmodel/invalid-args', 'path 必须是字符串', { violations: ['path 必须是字符串'] })
    }
    return this.fileOperation(async (current) => {
      current.throwIfAborted()
      const file = await resolvePaperFile(path)
      const data = await readFile(file.path)
      return { name: file.name, base64: Buffer.from(data).toString('base64') }
    }, signal)
  }

  /** 现有翻译任务列表（最新在前）。 */
  @Remote
  paperTasks(input: unknown, signal: AbortSignal): Promise<unknown> {
    void input
    return this.fileOperation(async (current) => {
      current.throwIfAborted()
      return { tasks: await listTasks(homeDir(), process.env) }
    }, signal)
  }

  /** 读一条任务的译文结果。 */
  @Remote
  paperResult(input: unknown, signal: AbortSignal): Promise<unknown> {
    const options = objectInput(input)
    const id = options.id
    if (typeof id !== 'string') {
      throw new RemoteError('mathmodel/invalid-args', 'id 必须是字符串', { violations: ['id 必须是字符串'] })
    }
    return this.fileOperation(async (current) => {
      current.throwIfAborted()
      return await readResult(homeDir(), process.env, id)
    }, signal)
  }

  /** 删一条任务记录（不动源 PDF）。 */
  @Remote
  paperDelete(input: unknown, signal: AbortSignal): Promise<unknown> {
    const options = objectInput(input)
    const id = options.id
    if (typeof id !== 'string') {
      throw new RemoteError('mathmodel/invalid-args', 'id 必须是字符串', { violations: ['id 必须是字符串'] })
    }
    return this.fileOperation(async (current) => {
      current.throwIfAborted()
      return { deleted: await deleteTask(homeDir(), process.env, id) }
    }, signal)
  }

  /**
   * 发起翻译。**立刻返回任务记录，翻译在后台跑**。
   *
   * 为什么不在这个调用里同步等到翻完：一篇 20 页的论文 OCR 加翻译要好几分钟，
   * 而 Remote 调用在这期间既没有进度也不返回——面板只能干等，用户不知道是否卡住，
   * 更不知道能不能关掉面板。改成「立刻返回 + 状态落盘」，面板用 paperTasks 轮询进度，
   * 关掉面板翻译照样继续。
   *
   * 并发保护：同一个文件同时只允许一条任务在跑，避免连点两下白烧两遍 token。
   */
  @Remote
  paperTranslate(input: unknown, signal: AbortSignal): Promise<unknown> {
    const options = objectInput(input)
    const path = options.path
    if (typeof path !== 'string' || path.trim().length === 0) {
      throw new RemoteError('mathmodel/invalid-args', 'path 必须是字符串', { violations: ['path 必须是字符串'] })
    }
    return this.fileOperation(async (current) => {
      current.throwIfAborted()
      // 先确认文件本身没问题，避免把错误拖到 OCR 才暴露。
      const file = await resolvePaperFile(path)
      const id = taskIdFor(file.path, file.bytes, file.modifiedAt)
      const running = runningPapers.get(id)
      if (running !== undefined) return running
      const promise = (async () => {
        try {
          return await runPaperTranslation({
            ctx: this.ctx,
            path: file.path,
            currentModel: () => {
              const service = this.ctx.get('agentDefaultModel') as
                | { currentSelection?: () => { provider: string; model: string; reasoningEffort?: string } }
                | undefined
              return service?.currentSelection?.()
            },
          })
        } finally {
          runningPapers.delete(id)
        }
      })()
      runningPapers.set(id, promise)
      // 立刻给一条「排队中」的记录，面板马上就能显示进度条。
      const initial = await readTask(homeDir(), process.env, id)
      return initial ?? { id, path: file.path, name: file.name, bytes: file.bytes, stage: 'pending', progress: 0, detail: '排队中', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), targetLanguage: 'zh' }
    }, signal)
  }

  /**
   * 译文库的「文件夹」来源：已添加目录 + 扫出来的 PDF。
   *
   * 译文库原先只读 RetainPDF 一处产物；用别的工具翻好的 PDF 往往躺在任意目录里，
   * 这条端点让那些成品也能进同一个库。单个目录扫不动只记进 problems，不影响其它来源。
   */
  @Remote
  translationLibrary(input: unknown, signal: AbortSignal): Promise<unknown> {
    void input
    return this.fileOperation(async (current) => {
      current.throwIfAborted()
      try {
        return await readLibrary(homeDir(), process.env)
      } catch (error) {
        throw intakeRemoteError(error)
      }
    }, signal)
  }

  /** 把一个目录加进译文库（幂等）。校验完顺手把整份清单回给面板，省一次往返。 */
  @Remote
  translationLibraryAdd(input: unknown, signal: AbortSignal): Promise<unknown> {
    const options = objectInput(input)
    const folder = options.path
    if (typeof folder !== 'string') {
      throw new RemoteError('mathmodel/invalid-args', 'path 必须是字符串', { violations: ['path 必须是字符串'] })
    }
    return this.fileOperation(async (current) => {
      current.throwIfAborted()
      try {
        await addFolder(folder, homeDir(), process.env)
        return await readLibrary(homeDir(), process.env)
      } catch (error) {
        throw intakeRemoteError(error)
      }
    }, signal)
  }

  @Remote
  translationLibraryRemove(input: unknown, signal: AbortSignal): Promise<unknown> {
    const options = objectInput(input)
    const folder = options.path
    if (typeof folder !== 'string') {
      throw new RemoteError('mathmodel/invalid-args', 'path 必须是字符串', { violations: ['path 必须是字符串'] })
    }
    return this.fileOperation(async (current) => {
      current.throwIfAborted()
      await removeFolder(folder, homeDir(), process.env)
      return await readLibrary(homeDir(), process.env)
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

  /**
   * 赛题/数据收件箱：列出 projects 里的 problems/ 与 data/。
   * 只读，未初始化或目录不存在都返回空列表，不抛错。
   */
  @Remote
  intakeFiles(projectDir: string, signal: AbortSignal): Promise<unknown> {
    return this.fileOperation((current) => listIntake(projectDir, current), signal)
  }

  /** 上传一个赛题或数据文件。字节以 base64 走线，落盘后回传相对路径。 */
  @Remote
  intakeUpload(projectDir: string, input: unknown, signal: AbortSignal): Promise<unknown> {
    const options = objectInput(input)
    return this.fileOperation(async (current) => {
      current.throwIfAborted()
      try {
        return await saveIntake(projectDir, { kind: options.kind, name: options.name, base64: options.base64 }, current)
      } catch (error) {
        throw intakeRemoteError(error)
      }
    }, signal)
  }

  /** 删收件箱里的文件（进 .mma/trash，可恢复）；problems/ 与 data/ 之外一律拒。 */
  @Remote
  intakeDelete(projectDir: string, path: string, signal: AbortSignal): Promise<unknown> {
    if (typeof path !== 'string' || path.trim().length === 0) {
      throw new RemoteError('mathmodel/invalid-args', 'path 必须是字符串', { violations: ['path 必须是字符串'] })
    }
    return this.fileOperation(async (current) => {
      current.throwIfAborted()
      try {
        return await deleteIntake(projectDir, path, current)
      } catch (error) {
        throw intakeRemoteError(error)
      }
    }, signal)
  }

  /** 本机工具链自检：xelatex / typst / pandoc / python / pandas / matplotlib。 */
  @Remote
  intakeProbe(projectDir: string, signal: AbortSignal): Promise<unknown> {
    return this.fileOperation((current) => probeEnvironment(this.ctx, projectDir, current), signal)
  }

  /** 编译论文主文件并解析报错；编译器缺失返回 compiler=null，不抛内部错误。 */
  @Remote
  compileCheck(projectDir: string, signal: AbortSignal): Promise<unknown> {
    return this.fileOperation((current) => compileCheck(this.ctx, projectDir, current), signal)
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

  /** 写作期引用候选：按检索词取文献并全部入库，键可直接引用；报告落 reports/CITATION_CANDIDATES.md。 */
  @Remote
  citationCandidates(projectDir: string, input: unknown, signal: AbortSignal): Promise<unknown> {
    return this.fileOperation((current) => citationCandidates(projectDir, objectInput(input) as { queries?: unknown; limit?: number }, this.research(current), current), signal)
  }

  /** 把文献库导出成论文主文件同目录的 references.bib。 */
  @Remote
  exportBib(projectDir: string, signal: AbortSignal): Promise<unknown> {
    return this.fileOperation((current) => exportBib(projectDir, current), signal)
  }

  /** 写作素材包：想法、新颖性结论、登记数值、图表、实验报告节选、文献库汇总成一页。 */
  @Remote
  writeupBrief(projectDir: string, signal: AbortSignal): Promise<unknown> {
    return this.fileOperation((current) => writeupBrief(projectDir, current), signal)
  }

  /** 想法对擂：未撞车的候选两两对战，胜率写回档案并重渲染 IDEA_REPORT。 */
  @Remote
  rankIdeas(projectDir: string, input: unknown, signal: AbortSignal): Promise<unknown> {
    return this.fileOperation((current) => rankIdeas(this.ctx, projectDir, objectInput(input) as { maxCandidates?: number }, current), signal)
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

  // ── 0.23.0：交稿打包 / 项目备份 / 图表历史版本 / 篇幅统计 ─────────────────

  /** 打包参赛材料或备份整个项目，产物落 exports/，面板文件树可见。 */
  @Remote
  packageProject(projectDir: string, mode: string, signal: AbortSignal): Promise<unknown> {
    if (mode !== 'submission' && mode !== 'backup') {
      return Promise.reject(new RemoteError('mathmodel/invalid-args', 'mode 必须是 submission 或 backup', { violations: ['mode 必须是 submission 或 backup'] }))
    }
    return this.fileOperation((current) => packageProject(projectDir, mode as PackageMode, current), signal)
  }

  /** exports/ 里已有的压缩包，新到旧。 */
  @Remote
  exportsList(projectDir: string, signal: AbortSignal): Promise<unknown> {
    return this.fileOperation((current) => listExports(projectDir, current), signal)
  }

  /** 某张图的历史备份列表（「换画法」留下的原图原代码）。 */
  @Remote
  figureVersions(projectDir: string, path: string, signal: AbortSignal): Promise<unknown> {
    return this.fileOperation((current) => listFigureVersions(projectDir, path, current), signal)
  }

  /** 恢复图表到某个历史版本；当前状态先再备份一份，恢复可反悔。 */
  @Remote
  figureRestore(projectDir: string, path: string, version: string, signal: AbortSignal): Promise<unknown> {
    return this.fileOperation((current) => restoreFigureVersion(projectDir, path, version, current), signal)
  }

  /** 论文篇幅：源文件字数 + 编译产物页数 + 竞赛页数上限提醒。 */
  @Remote
  paperStats(projectDir: string, signal: AbortSignal): Promise<unknown> {
    const limit = (this.config.options ?? DEFAULT_OPTIONS).contestPageLimit ?? 20
    return this.fileOperation(async (current) => {
      const project = await readProject(projectDir, current)
      return paperStats(projectDir, project, limit, current)
    }, signal)
  }
}
