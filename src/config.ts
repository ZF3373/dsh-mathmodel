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
  /** 一次「生成想法」产出多少个想法 */
  ideaCount: number
  /** 每个想法的反思精炼轮数上限，模型可提前收敛 */
  ideaReflections: number
  /** 新颖性检索引擎 */
  literatureEngine: LiteratureEngine
  /** 单个想法的新颖性判定最多检索几轮 */
  noveltyRounds: number
  /** 每轮检索取回多少篇文献 */
  searchLimit: number
  /** 实验闭环最多跑几次 */
  experimentMaxRuns: number
  /** 实验连续失败几次后停止自动重试 */
  experimentMaxIters: number
  /** 单次实验执行的超时毫秒数 */
  experimentTimeoutMs: number
  /** 一轮审稿跑几路 reviewer（1 即不启用 ensemble） */
  reviewEnsemble: number
  /** ensemble 之后额外反思几轮 */
  reviewReflections: number
  /** Semantic Scholar API key，可选；没有也能用（限速更严） */
  s2ApiKey: string
  /** 竞赛论文参考页数上限；超出仅提醒，不当错误（各赛事规则不同，部署方可覆盖） */
  contestPageLimit: number
}

export type LiteratureEngine = 'semanticscholar' | 'openalex'

export const LITERATURE_ENGINES: readonly LiteratureEngine[] = ['semanticscholar', 'openalex']

// 必须是 Schemastery Schema，不能是普通对象。默认值写进 schema，部署方可在 cordis.yml 覆盖。
// 所有字段都有默认值：不写任何 config 也能装完即用，面板会把生效值读出来展示。
export const Config: Schema<Config> = Schema.object({
  valueMatchDigits: Schema.number().min(2).max(10).default(4),
  listLimit: Schema.number().min(2).default(6),
  maxIssues: Schema.number().min(10).default(200),
  untrackedMinDigits: Schema.number().min(3).max(10).default(5),
  maxReviewRounds: Schema.number().min(1).max(10).default(4),
  reviewPassScore: Schema.number().min(0).max(100).default(80),
  ideaCount: Schema.number().min(1).max(20).default(6),
  ideaReflections: Schema.number().min(1).max(6).default(3),
  literatureEngine: Schema.transform(Schema.string().default('semanticscholar'), (value) => {
    return (LITERATURE_ENGINES as readonly string[]).includes(value) ? (value as LiteratureEngine) : 'semanticscholar'
  }),
  noveltyRounds: Schema.number().min(1).max(10).default(6),
  searchLimit: Schema.number().min(1).max(50).default(10),
  experimentMaxRuns: Schema.number().min(1).max(10).default(5),
  experimentMaxIters: Schema.number().min(1).max(10).default(4),
  experimentTimeoutMs: Schema.number().min(5_000).max(3_600_000).default(600_000),
  reviewEnsemble: Schema.number().min(1).max(5).default(3),
  reviewReflections: Schema.number().min(1).max(5).default(2),
  s2ApiKey: Schema.string().default(''),
  contestPageLimit: Schema.number().min(5).max(100).default(20),
})
