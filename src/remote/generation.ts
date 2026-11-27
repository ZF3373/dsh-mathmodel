import type { Context } from '@deepseek-ai/cordis'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { asBoolean, asInteger, asString, asStringList, headText, tailText } from '../parse.js'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    'mathmodel/model-unavailable': Record<string, never>
    'mathmodel/generation-failed': Record<string, never>
    'mathmodel/invalid-response': Record<string, never>
  }
}

type ModelSelection = { provider: string; model: string; reasoningEffort?: string }
export type GenerationMessage = { role: 'user' | 'assistant'; text: string }
type StreamChunk =
  | { type: 'text-delta'; text: string }
  | { type: 'finish'; reason: { kind: string; failure?: { message?: string } } }
  | { type: 'block-start' | 'reasoning-delta' | 'tool-call-delta' | 'block-end' | 'usage'; [key: string]: unknown }

type LlmService = {
  stream(options: {
    provider: string
    model: string
    reasoningEffort?: string
    system?: string
    messages: Array<{ role: GenerationMessage['role']; content: Array<{ type: 'text'; text: string }> }>
    signal?: AbortSignal
  }): AsyncIterable<StreamChunk>
}

export type GeneratedText = { provider: string; model: string; text: string }

function currentSelection(ctx: Context): ModelSelection {
  const service = ctx.get('agentDefaultModel') as { currentSelection?: () => ModelSelection } | undefined
  const selection = service?.currentSelection?.()
  if (selection === undefined || selection.provider.trim().length === 0 || selection.model.trim().length === 0) {
    throw new RemoteError('mathmodel/model-unavailable', '宿主当前模型不可用：请先配置并选择模型', {})
  }
  return selection
}

export async function generateText(ctx: Context, system: string, user: string, signal?: AbortSignal): Promise<GeneratedText> {
  return generateConversation(ctx, system, [{ role: 'user', text: user }], signal)
}

/**
 * 多轮生成：反思与新颖性判定要把上一轮的 JSON 连同模型自己的思考一起带回去。
 * 仍然不开工具、不读会话上下文，消息历史只活在这一次调用里。
 */
export async function generateConversation(
  ctx: Context,
  system: string,
  messages: GenerationMessage[],
  signal?: AbortSignal,
): Promise<GeneratedText> {
  signal?.throwIfAborted()
  const selection = currentSelection(ctx)
  const llm = ctx.get('llm') as LlmService | undefined
  if (llm === undefined) throw new RemoteError('mathmodel/model-unavailable', '宿主 LLM 服务不可用', {})
  let text = ''
  let finished = false
  try {
    for await (const chunk of llm.stream({
      provider: selection.provider,
      model: selection.model,
      ...(selection.reasoningEffort === undefined ? {} : { reasoningEffort: selection.reasoningEffort }),
      system,
      messages: messages.map((message) => ({ role: message.role, content: [{ type: 'text' as const, text: message.text }] })),
      ...(signal === undefined ? {} : { signal }),
    })) {
      if (chunk.type === 'text-delta') text += chunk.text
      if (chunk.type === 'finish') {
        finished = true
        if (chunk.reason.kind !== 'stop') {
          throw new RemoteError('mathmodel/generation-failed', chunk.reason.failure?.message ?? `模型生成失败：${chunk.reason.kind}`, {})
        }
      }
    }
  } catch (error) {
    if (error instanceof RemoteError) throw error
    throw new RemoteError('mathmodel/generation-failed', error instanceof Error ? error.message : String(error), {})
  }
  if (!finished || text.trim().length === 0) {
    throw new RemoteError('mathmodel/invalid-response', '模型没有返回可用文本', {})
  }
  return { provider: selection.provider, model: selection.model, text: text.trim() }
}

export function stripCodeFence(text: string): string {
  const trimmed = text.trim()
  const match = /^```[^\n]*\n([\s\S]*?)\n?```$/.exec(trimmed)
  return match === null ? trimmed : match[1].trim()
}

/**
 * 从「思考 + ```json 块」混排的输出里取出对象。
 * 模型经常先写一段分析再给 JSON，整段 JSON.parse 会失败，所以按围栏 → 裸括号依次尝试。
 */
export function extractJsonObject(text: string): Record<string, unknown> {
  const candidates: string[] = []
  const fences = [...text.matchAll(/```(?:json)?[^\n]*\n([\s\S]*?)```/gi)].map((match) => match[1])
  candidates.push(...fences.reverse())
  const bare = balanceObject(text)
  if (bare !== null) candidates.push(bare)
  for (const candidate of candidates) {
    try {
      const value: unknown = JSON.parse(candidate.trim())
      if (typeof value === 'object' && value !== null && !Array.isArray(value)) return value as Record<string, unknown>
    } catch {
      // 换下一个候选
    }
  }
  throw invalidJson(text)
}

export function extractJsonArray(text: string): unknown[] {
  const candidates: string[] = []
  const fences = [...text.matchAll(/```(?:json)?[^\n]*\n([\s\S]*?)```/gi)].map((match) => match[1])
  candidates.push(...fences.reverse())
  const bare = balanceArray(text)
  if (bare !== null) candidates.push(bare)
  for (const candidate of candidates) {
    try {
      const value: unknown = JSON.parse(candidate.trim())
      if (Array.isArray(value)) return value
    } catch {
      // 换下一个候选
    }
  }
  throw invalidJson(text)
}

function invalidJson(text: string): RemoteError {
  return new RemoteError(
    'mathmodel/invalid-response',
    `模型输出里没有可解析的 JSON；原文末尾：${tailText(text, 300) || '(空)'}`,
    {},
  )
}

/** 从第一个 `{` 起找到配对的 `}`，跳过字符串内的括号。 */
function balanceObject(text: string): string | null {
  return balanced(text, '{', '}')
}

function balanceArray(text: string): string | null {
  return balanced(text, '[', ']')
}

function balanced(text: string, open: string, close: string): string | null {
  const start = text.indexOf(open)
  if (start < 0) return null
  let depth = 0
  let inString = false
  let escaped = false
  for (let i = start; i < text.length; i += 1) {
    const char = text[i]
    if (inString) {
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === '"') inString = false
      continue
    }
    if (char === '"') inString = true
    else if (char === open) depth += 1
    else if (char === close) {
      depth -= 1
      if (depth === 0) return text.slice(start, i + 1)
    }
  }
  return null
}

/** 整段文本本身就是 JSON 对象时的严格路径，保留给已有调用方。 */
export function parseJsonObject(text: string): Record<string, unknown> {
  const candidate = stripCodeFence(text)
  try {
    const value: unknown = JSON.parse(candidate)
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('not an object')
    return value as Record<string, unknown>
  } catch (error) {
    throw new RemoteError('mathmodel/invalid-response', `模型返回的不是合法 JSON 对象：${error instanceof Error ? error.message : String(error)}`, {})
  }
}

/** 取模型「思考」段：第一个围栏之前的内容，去掉 THOUGHT: 之类的段名。 */
export function extractThought(text: string): string {
  const cut = text.indexOf('```')
  const head = cut < 0 ? text : text.slice(0, cut)
  return head
    .split('\n')
    .filter((line) => !/^(THOUGHT|RESPONSE|NEW IDEA JSON|REVIEW JSON)\s*:?\s*$/i.test(line.trim()))
    .join('\n')
    .trim()
}

/** 模型用来提前结束迭代的哨兵词。 */
export function saysDone(text: string, phrase = 'i am done'): boolean {
  return text.toLowerCase().includes(phrase)
}

export { asBoolean, asInteger, asString, asStringList, headText, tailText }
