import type { ParameterPropertySpec } from '@deepseek-ai/dsh-tools'

/** 由插件配置带入各工具的可调参数。 */
export type ToolOptions = {
  valueMatchDigits: number
  listLimit: number
  maxIssues: number
  untrackedMinDigits: number
  maxReviewRounds: number
  reviewPassScore: number
}

/** 各工具共用的参数手查。 */
export function requireDir(projectDir: string): string[] {
  return projectDir.trim().length === 0 ? ['projectDir 不能为空'] : []
}

/** 阶段对象的字段。mma_init 里必填，mma_check 的输出里可选（scope=translate 不返回）。 */
export const STAGE_PROPERTIES = {
  current: { type: 'string', enum: ['modeling', 'coding', 'writing', 'verify'], required: true },
  passed: { type: 'boolean', required: true },
  missing: { type: 'array', required: true, items: { type: 'string' } },
} as const satisfies Record<string, ParameterPropertySpec>

export const STAGE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: true,
  properties: STAGE_PROPERTIES,
} as const satisfies ParameterPropertySpec

export const ISSUE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    code: { type: 'string', required: true },
    severity: { type: 'string', enum: ['error', 'warn'], required: true, description: 'error 必须修；warn 建议处理' },
    file: { type: 'string', description: '相对项目根' },
    line: { type: 'integer' },
    message: { type: 'string', required: true },
    hint: { type: 'string', required: true, description: '怎么修' },
  },
} as const satisfies ParameterPropertySpec
