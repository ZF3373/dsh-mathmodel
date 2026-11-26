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

export type ReviewRound = {
  /** 1..maxReviewRounds，按 round upsert */
  round: number
  /** 评审者模型名，必须 ≠ executor */
  reviewer: string
  /** 执行者模型名 */
  executor: string
  /** 0–100 整数 */
  score: number
  issues: ReviewIssue[]
  summary?: string
  /** ISO 8601 */
  reviewedAt: string
}

/** `.mma/review.json`：对抗审稿轮次。 */
export type ReviewState = {
  version: 1
  rounds: ReviewRound[]
}
