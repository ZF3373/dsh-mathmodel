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
