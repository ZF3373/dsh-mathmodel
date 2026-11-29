import type { ParameterPropertySpec } from '@deepseek-ai/dsh-tools'
import type { LiteratureEngine } from '../config.js'

/** 由插件配置带入各工具的可调参数。 */
export type ToolOptions = {
  valueMatchDigits: number
  listLimit: number
  maxIssues: number
  untrackedMinDigits: number
  maxReviewRounds: number
  reviewPassScore: number
  /** 以下 0.7.0 参数全部可省略：面板与远程端点在缺省时取 RESEARCH_DEFAULTS，旧调用方无需改动。 */
  ideaCount?: number
  ideaReflections?: number
  literatureEngine?: LiteratureEngine
  noveltyRounds?: number
  searchLimit?: number
  experimentMaxRuns?: number
  experimentMaxIters?: number
  experimentTimeoutMs?: number
  reviewEnsemble?: number
  reviewReflections?: number
  s2ApiKey?: string
  /** 竞赛论文参考页数上限；缺省 20，仅提醒。 */
  contestPageLimit?: number
}

export type ResearchOptions = {
  ideaCount: number
  ideaReflections: number
  literatureEngine: LiteratureEngine
  noveltyRounds: number
  searchLimit: number
  experimentMaxRuns: number
  experimentMaxIters: number
  experimentTimeoutMs: number
  reviewEnsemble: number
  reviewReflections: number
  s2ApiKey: string
}

export const RESEARCH_DEFAULTS: ResearchOptions = {
  ideaCount: 6,
  ideaReflections: 3,
  literatureEngine: 'semanticscholar',
  noveltyRounds: 6,
  searchLimit: 10,
  experimentMaxRuns: 5,
  experimentMaxIters: 4,
  experimentTimeoutMs: 600_000,
  reviewEnsemble: 3,
  reviewReflections: 2,
  s2ApiKey: '',
}

/** 把可选的研究参数补齐成确定值；所有新能力的零配置依赖这里。 */
export function researchOptions(options: ToolOptions): ResearchOptions {
  return {
    ideaCount: options.ideaCount ?? RESEARCH_DEFAULTS.ideaCount,
    ideaReflections: options.ideaReflections ?? RESEARCH_DEFAULTS.ideaReflections,
    literatureEngine: options.literatureEngine ?? RESEARCH_DEFAULTS.literatureEngine,
    noveltyRounds: options.noveltyRounds ?? RESEARCH_DEFAULTS.noveltyRounds,
    searchLimit: options.searchLimit ?? RESEARCH_DEFAULTS.searchLimit,
    experimentMaxRuns: options.experimentMaxRuns ?? RESEARCH_DEFAULTS.experimentMaxRuns,
    experimentMaxIters: options.experimentMaxIters ?? RESEARCH_DEFAULTS.experimentMaxIters,
    experimentTimeoutMs: options.experimentTimeoutMs ?? RESEARCH_DEFAULTS.experimentTimeoutMs,
    reviewEnsemble: options.reviewEnsemble ?? RESEARCH_DEFAULTS.reviewEnsemble,
    reviewReflections: options.reviewReflections ?? RESEARCH_DEFAULTS.reviewReflections,
    s2ApiKey: options.s2ApiKey ?? RESEARCH_DEFAULTS.s2ApiKey,
  }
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
