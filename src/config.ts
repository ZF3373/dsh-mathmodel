import Schema from '@deepseek-ai/schemastery'

export interface Config {
  /** VALUE_MISSING / NUMBER_UNTRACKED 的有效数字位数 */
  valueMatchDigits: number
  /** 单个文件允许的列表项上限，超过报 LIST_HEAVY */
  listLimit: number
  /** mma_check 一次最多返回的问题数 */
  maxIssues: number
  /** NUMBER_UNTRACKED 的最低有效数字位数，低于它的数不追踪 */
  untrackedMinDigits: number
  /** 对抗审稿的轮数上限 */
  maxReviewRounds: number
  /** 审稿达标评分（0–100），最新一轮达到它才算通过 */
  reviewPassScore: number
}

// 必须是 Schemastery Schema，不能是普通对象。默认值写进 schema，部署方可在 cordis.yml 覆盖。
export const Config: Schema<Config> = Schema.object({
  valueMatchDigits: Schema.number().min(2).max(10).default(4),
  listLimit: Schema.number().min(2).default(6),
  maxIssues: Schema.number().min(10).default(200),
  untrackedMinDigits: Schema.number().min(3).max(10).default(5),
  maxReviewRounds: Schema.number().min(1).max(10).default(4),
  reviewPassScore: Schema.number().min(0).max(100).default(80),
})
