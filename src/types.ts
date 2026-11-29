export type ProjectKind = 'contest' | 'paper'
export type Language = 'zh' | 'en'
export type Engine = 'typst' | 'latex' | 'markdown'
export type Stage = 'modeling' | 'coding' | 'writing' | 'verify'

export const STAGES: readonly Stage[] = ['modeling', 'coding', 'writing', 'verify']

export type ProjectDirs = {
  reports: string
  code: string
  figures: string
  results: string
  paper: string
  /** 文献库：PDF 与 papers.json。旧版 project.json 没有这一项，读取时补默认值。 */
  library: string
}

/** `.mma/project.json` 的内容。项目目录即状态，阶段不在这里存。 */
export type ProjectConfig = {
  version: 1
  title: string
  kind: ProjectKind
  contest?: string
  language: Language
  engine: Engine
  subProblems?: number
  dirs: ProjectDirs
  /** 相对项目根，如 paper/main.typ */
  paperMain: string
}

export type RegistryValue = number | string

export type RegistryEntry = {
  /** 形如 p1.rmse，匹配 KEY_PATTERN */
  key: string
  /** 论文里的叫法，如「问题一 RMSE」 */
  label: string
  value: RegistryValue
  unit?: string
  subProblem?: number
  /** 产生该值的脚本，相对项目根 */
  source: string
  note?: string
  /** ISO 8601 */
  recordedAt: string
}

export type RegistryEntryInput = Omit<RegistryEntry, 'recordedAt'>

export type Registry = {
  version: 1
  entries: RegistryEntry[]
}

export type LibraryStatus = 'unread' | 'reading' | 'read'

export type LibraryEntry = {
  /** 文献键，同时作为 bib 键使用，匹配 KEY_PATTERN，如 smith2024deep */
  key: string
  title: string
  /** 每位作者一项 */
  authors: string[]
  year: number
  venue?: string
  doi?: string
  url?: string
  /** 文献文件（PDF 等），相对项目根，通常在 library/ 下 */
  file?: string
  tags?: string[]
  status?: LibraryStatus
  note?: string
  /** ISO 8601 */
  registeredAt: string
}

export type LibraryEntryInput = Omit<LibraryEntry, 'registeredAt'>

export type Library = {
  version: 1
  entries: LibraryEntry[]
}

export type GlossaryEntry = {
  /** 源文里的术语 */
  term: string
  /** 译文里必须使用的译法 */
  translation: string
  note?: string
  /** ISO 8601 */
  recordedAt: string
}

export type GlossaryEntryInput = Pick<GlossaryEntry, 'term' | 'translation'> & { note?: string }

export type Glossary = {
  version: 1
  entries: GlossaryEntry[]
}

/** 翻译工作区配置。源文与译文可以是文件或目录（目录时按相对路径逐文件配对）。 */
export type TranslateConfig = {
  version: 1
  /** 相对项目根 */
  source: string
  /** 相对项目根 */
  target: string
  /** 译文语言 */
  targetLang: Language
  /** 源文与译文共用的排版引擎 */
  engine: Engine
  /** ISO 8601 */
  createdAt: string
}

export type Severity = 'error' | 'warn'

export type IssueCode =
  | 'PLACEHOLDER'
  | 'INTERNAL_LEAK'
  | 'LIST_HEAVY'
  | 'SECTION_EMPTY'
  | 'FIG_MISSING'
  | 'FIG_UNREFERENCED'
  | 'CAPTION_MISSING'
  | 'VALUE_MISSING'
  | 'NUMBER_UNTRACKED'
  | 'CITE_UNRESOLVED'
  | 'CITE_UNUSED'
  | 'LABEL_UNRESOLVED'
  | 'INCLUDE_MISSING'
  | 'ABSTRACT_NO_VALUE'
  | 'ABSTRACT_MISSING'
  | 'SENSITIVITY_MISSING'
  | 'STAGE_INCOMPLETE'
  | 'TRANSLATE_SEGMENT_MISSING'
  | 'TRANSLATE_TRUNCATED'
  | 'TRANSLATE_NUMBER_CHANGED'
  | 'TRANSLATE_MATH_CHANGED'
  | 'TRANSLATE_CODE_CHANGED'
  | 'TRANSLATE_CITE_MISSING'
  | 'TRANSLATE_LABEL_MISSING'
  | 'TRANSLATE_TERM_MISSING'
  | 'TRANSLATE_LEFTOVER'
  | 'LIT_FILE_MISSING'
  | 'LIT_DUPLICATE'
  | 'LIT_BIB_UNTRACKED'
  | 'REVIEW_SCORE_DROP'
  | 'REVIEW_STALE'
  | 'REVIEW_ETHICS'
  | 'IDEA_THIN'
  | 'IDEA_NOT_NOVEL'
  | 'NOVELTY_UNCHECKED'
  | 'EXPERIMENT_FAILED'
  | 'EXPERIMENT_UNRECORDED'
  | 'AI_DISCLOSURE_MISSING'

export type Issue = {
  code: IssueCode
  severity: Severity
  /** 相对项目根，正斜杠分隔 */
  file?: string
  line?: number
  message: string
  /** 怎么修 */
  hint: string
}

export type StageRequirement = {
  stage: Stage
  passed: boolean
  missing: string[]
}

export type StageStatus = {
  current: Stage
  passed: boolean
  missing: string[]
}

// ── 工作流与对抗审稿（0.5.0） ────────────────────────────────────────────────

export type WorkflowTemplate = 'contest' | 'research'

export type WorkflowStepId =
  | 'modeling'
  | 'coding'
  | 'writing'
  | 'verify'
  | 'survey'
  | 'idea'
  | 'novelty'
  | 'experiment'
  | 'review'

export type GateDecision = 'approve' | 'revise'

export type WorkflowDecision = {
  step: WorkflowStepId
  decision: GateDecision
  /** revise 必填：用户的修改意见，原样记录 */
  comment?: string
  /** ISO 8601 */
  at: string
}

/** `.mma/workflow.json`：模板选择与审批事件。步骤完成度不存这里，由产物推导。 */
export type WorkflowState = {
  version: 1
  template: WorkflowTemplate
  /** ISO 8601 */
  startedAt: string
  decisions: WorkflowDecision[]
}

export type StepStatus = 'done' | 'active' | 'awaiting-approval' | 'pending'

export type StepRequirement = {
  step: WorkflowStepId
  passed: boolean
  missing: string[]
}

export type WorkflowStepView = {
  step: WorkflowStepId
  title: string
  status: StepStatus
  gate: boolean
  missing: string[]
  /** 最近一次审批事件（revise 时带用户意见） */
  decision?: WorkflowDecision
}

export type WorkflowTimeline = {
  template: WorkflowTemplate
  started: boolean
  complete: boolean
  /** 第一个未 done 的步骤；complete 时省略 */
  current?: WorkflowStepId
  steps: WorkflowStepView[]
  next: string
}

export type ReviewIssue = {
  severity: Severity
  message: string
}

/** NeurIPS 审稿表的数值维度；范围与 AI-Scientist 的 template_instructions 一致。 */
export type ReviewDimensions = {
  /** 1–4 */
  originality: number
  /** 1–4 */
  quality: number
  /** 1–4 */
  clarity: number
  /** 1–4 */
  significance: number
  /** 1–4 */
  soundness: number
  /** 1–4 */
  presentation: number
  /** 1–4 */
  contribution: number
  /** 1–10 */
  overall: number
  /** 1–5 */
  confidence: number
}

export const REVIEW_DIMENSION_LIMITS = {
  originality: [1, 4],
  quality: [1, 4],
  clarity: [1, 4],
  significance: [1, 4],
  soundness: [1, 4],
  presentation: [1, 4],
  contribution: [1, 4],
  overall: [1, 10],
  confidence: [1, 5],
} as const satisfies Record<keyof ReviewDimensions, readonly [number, number]>

export type ReviewDimensionId = keyof ReviewDimensions

export const REVIEW_DIMENSION_LABELS: Record<ReviewDimensionId, string> = {
  originality: '原创性',
  quality: '质量',
  clarity: '清晰度',
  significance: '重要性',
  soundness: '可靠性',
  presentation: '呈现',
  contribution: '贡献',
  overall: '总评',
  confidence: '置信度',
}

export type ReviewDecision = 'accept' | 'reject'

/** 一路审稿人的完整意见（ensemble 中的单个 reviewer，或单审时的本身）。 */
export type ReviewOpinion = {
  /** 产生该意见的模型名 */
  reviewer: string
  dimensions: ReviewDimensions
  decision: ReviewDecision
  summary?: string
  strengths: string[]
  weaknesses: string[]
  questions: string[]
  limitations: string[]
  ethicalConcerns: boolean
  /** 第几轮反思后收敛 */
  reflections?: number
}

export type ReviewRound = {
  /** 1..maxReviewRounds，按 round upsert */
  round: number
  /** 评审者模型名，必须 ≠ executor；ensemble 时为元审（Area Chair）所用模型 */
  reviewer: string
  /** 执行者模型名 */
  executor: string
  /** 0–100 整数，由 Overall(1–10) 折算；单审时沿用模型直接给的分数 */
  score: number
  issues: ReviewIssue[]
  summary?: string
  /** ISO 8601 */
  reviewedAt: string
  /** 0.7.0 起：元审后的维度分 */
  dimensions?: ReviewDimensions
  decision?: ReviewDecision
  strengths?: string[]
  weaknesses?: string[]
  questions?: string[]
  limitations?: string[]
  ethicalConcerns?: boolean
  /** ensemble 中每一路的原始意见；单审时省略 */
  opinions?: ReviewOpinion[]
  /** 实际执行的反思轮数 */
  reflections?: number
}

/** `.mma/review.json`：对抗审稿轮次。 */
export type ReviewState = {
  version: 1
  rounds: ReviewRound[]
}

// ── 想法生成与新颖性（0.7.0，参考 AI-Scientist） ─────────────────────────────

/** 1–10 的自评维度；模型被要求「谨慎且现实」。 */
export type Idea = {
  /** 短标识：小写、无空格、可用下划线，如 layer_wise_lr */
  name: string
  /** 想法标题，报告与论文标题用它 */
  title: string
  /** 实现 outline：改哪些函数、结果怎么取 */
  experiment: string
  interestingness: number
  feasibility: number
  novelty: number
  /** 动机与高层计划，对应 THOUGHT 段 */
  motivation?: string
  /** 新颖性判定结论；未判定省略 */
  novel?: boolean
  /** 判定依据的文献键（library/papers.json 的 key） */
  evidence?: string[]
  /** 专家评审分 1–10；0 表示实验、撰写或审稿失败 */
  score?: number
  /** 第几轮反思后收敛 */
  reflections?: number
  /** 对擂胜场（平局记 0.5）；面板「对擂排序」产出 */
  duelWins?: number
  /** 对擂总场次；胜率 = duelWins / duelBattles */
  duelBattles?: number
  /** ISO 8601 */
  createdAt: string
}

export type IdeaInput = Omit<Idea, 'createdAt'>

/** `.mma/ideas.json`：想法档案。archive 会整体回喂给模型，防止重复出题。 */
export type IdeaArchive = {
  version: 1
  /** 本轮研究方向（面板填写） */
  direction?: string
  ideas: Idea[]
  updatedAt: string
}

// ── 实验闭环（0.7.0，参考 AI-Scientist 的 perform_experiments） ───────────────

export type ExperimentRunStatus = 'passed' | 'failed' | 'timeout'

export type ExperimentRun = {
  /** 第几次运行，1 起 */
  run: number
  /** 实验脚本，相对项目根 */
  script: string
  /** 实际执行的命令 */
  command: string
  /** 输出目录，相对项目根 */
  outDir: string
  status: ExperimentRunStatus
  exitCode: number | null
  startedAt: string
  durationMs: number
  /** stdout 末尾片段，用于回喂模型 */
  stdoutTail: string
  /** stderr 末尾片段，用于回喂模型 */
  stderrTail: string
  /** 本次从结果文件登记进 registry 的键 */
  recordedKeys: string[]
  /** 本轮让模型改代码的诉求摘要 */
  change?: string
}

/** `.mma/experiment.json`：实验闭环的运行档案。 */
export type ExperimentState = {
  version: 1
  /** 绑定的想法（Idea.name）；不绑定省略 */
  idea?: string
  script: string
  /** 模型规划出的实验清单，面板可编辑 */
  plan: string[]
  runs: ExperimentRun[]
  /** 连续失败次数；达到 experimentMaxIters 即停止自动重试 */
  consecutiveFailures: number
  /** 模型答复 ALL_COMPLETED 后置 true */
  completed: boolean
  updatedAt: string
}
