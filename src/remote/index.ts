import type { Context } from '@deepseek-ai/cordis'
import { ToolArgsError, type ToolDefinition, type ToolRunContext } from '@deepseek-ai/dsh-tools'
import { principalOf, Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { MathModelError } from '../errors.js'
import type { ToolOptions } from '../tools/shared.js'
import { createWorkspaceFile, deleteWorkspaceFile, readWorkspaceText, renameWorkspaceFile, writeWorkspaceText } from './files.js'
import { continueTranslation } from './translate.js'
import { runReview } from './review.js'
import { replanFigure } from './figure.js'

const NAMESPACE = 'mathmodel'
const DEFAULT_OPTIONS: ToolOptions = {
  valueMatchDigits: 4,
  listLimit: 6,
  maxIssues: 200,
  untrackedMinDigits: 5,
  maxReviewRounds: 4,
  reviewPassScore: 80,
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

  @Remote
  reviewRun(projectDir: string, round: number, executor: string, signal: AbortSignal): Promise<unknown> {
    return this.fileOperation((current) => runReview(this.ctx, projectDir, round, executor, this.config.options ?? DEFAULT_OPTIONS, this.config.guidesDir, current), signal)
  }

  @Remote
  figureReplan(projectDir: string, path: string, instruction: string, signal: AbortSignal): Promise<unknown> {
    return this.fileOperation((current) => replanFigure(this.ctx, projectDir, path, instruction, current), signal)
  }

  @Remote
  readText(projectDir: string, path: string, signal: AbortSignal): Promise<unknown> {
    return this.fileOperation((current) => readWorkspaceText(projectDir, path, current), signal)
  }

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
}
