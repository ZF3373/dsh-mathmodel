import type { Context } from '@deepseek-ai/cordis'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    'mathmodel/model-unavailable': Record<string, never>
    'mathmodel/generation-failed': Record<string, never>
    'mathmodel/invalid-response': Record<string, never>
  }
}

type ModelSelection = { provider: string; model: string; reasoningEffort?: string }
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
    messages: Array<{ role: 'user'; content: Array<{ type: 'text'; text: string }> }>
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
      messages: [{ role: 'user', content: [{ type: 'text', text: user }] }],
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
