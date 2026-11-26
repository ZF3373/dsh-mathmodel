import { dirname, join } from 'node:path'
import { writeFile } from 'node:fs/promises'
import type { Engine, Language, ProjectConfig, ProjectKind } from './types.js'
import { MMA_ERROR_CODES, MathModelError, toIoError } from './errors.js'
import { ensureDir, readTextFile, writeIfAbsent } from './fs.js'
import { resolveInside } from './paths.js'

export const PROJECT_FILE = '.mma/project.json'
export const MODELING_REPORT = 'ANALYSIS_MODELING_REPORT.md'
export const SECTIONS_DIR = 'sections'
export const MAX_SUB_PROBLEMS = 20

export const DEFAULT_DIRS = {
  reports: 'reports',
  code: 'code',
  figures: 'figures',
  results: 'results',
  paper: 'paper',
  library: 'library',
} as const

export type InitInput = {
  kind: ProjectKind
  title: string
  language: Language
  engine: Engine
  contest?: string
  subProblems?: number
}

export type InitResult = {
  config: ProjectConfig
  /** 本次新建的文件，相对项目根 */
  created: string[]
}

type SkeletonFile = { file: string; content: string }

export function projectFilePath(root: string): string {
  return join(root, PROJECT_FILE)
}

export function paperMainName(engine: Engine): string {
  if (engine === 'typst') return 'main.typ'
  if (engine === 'latex') return 'main.tex'
  return 'paper.md'
}

/** schema 表达不了的约束在这里检查；返回违规描述，空数组表示合法。 */
export function validateInitInput(input: InitInput): string[] {
  const violations: string[] = []
  if (input.title.trim().length === 0) violations.push('title 不能为空')
  if (input.title.length > 200) violations.push('title 不能超过 200 个字符')
  if (input.contest !== undefined && input.contest.trim().length === 0) {
    violations.push('contest 不能是空字符串，不填就省略')
  }
  if (input.subProblems !== undefined) {
    if (!Number.isInteger(input.subProblems)) violations.push('subProblems 必须是整数')
    else if (input.subProblems < 1 || input.subProblems > MAX_SUB_PROBLEMS) {
      violations.push(`subProblems 必须在 1 到 ${MAX_SUB_PROBLEMS} 之间`)
    }
  }
  return violations
}

function expectString(data: Record<string, unknown>, key: string): string {
  const value = data[key]
  if (typeof value !== 'string' || value.length === 0) {
    throw new MathModelError(MMA_ERROR_CODES.INVALID_PROJECT, `${PROJECT_FILE} 的 ${key} 缺失或不是非空字符串`)
  }
  return value
}

function readDirs(data: Record<string, unknown>): ProjectConfig['dirs'] {
  const raw = data.dirs
  if (raw === undefined) return { ...DEFAULT_DIRS }
  if (typeof raw !== 'object' || raw === null) {
    throw new MathModelError(MMA_ERROR_CODES.INVALID_PROJECT, `${PROJECT_FILE} 的 dirs 不是对象`)
  }
  const dirs = { ...DEFAULT_DIRS, ...(raw as Record<string, unknown>) }
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(dirs)) {
    if (typeof value !== 'string' || value.length === 0) {
      throw new MathModelError(MMA_ERROR_CODES.INVALID_PROJECT, `${PROJECT_FILE} 的 dirs.${key} 缺失或不是非空字符串`)
    }
    out[key] = value
  }
  return out as ProjectConfig['dirs']
}

const LANGUAGES: readonly Language[] = ['zh', 'en']
const ENGINES: readonly Engine[] = ['typst', 'latex', 'markdown']

function expectEnum<T extends string>(value: string, allowed: readonly T[], key: string): T {
  const found = allowed.find((item) => item === value)
  if (found === undefined) {
    throw new MathModelError(
      MMA_ERROR_CODES.INVALID_PROJECT,
      `${PROJECT_FILE} 的 ${key} 只能是 ${allowed.join('、')}，实际是「${value}」`,
    )
  }
  return found
}

function validateProject(data: unknown): ProjectConfig {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    throw new MathModelError(MMA_ERROR_CODES.INVALID_PROJECT, `${PROJECT_FILE} 不是一个对象`)
  }
  const record = data as Record<string, unknown>
  if (record.version !== 1) {
    throw new MathModelError(MMA_ERROR_CODES.INVALID_PROJECT, `${PROJECT_FILE} 的 version 不是 1`)
  }
  const kind = expectString(record, 'kind')
  if (kind !== 'contest' && kind !== 'paper') {
    throw new MathModelError(MMA_ERROR_CODES.INVALID_PROJECT, `${PROJECT_FILE} 的 kind 只能是 contest 或 paper`)
  }
  const config: ProjectConfig = {
    version: 1,
    title: expectString(record, 'title'),
    kind,
    language: expectEnum(expectString(record, 'language'), LANGUAGES, 'language'),
    engine: expectEnum(expectString(record, 'engine'), ENGINES, 'engine'),
    dirs: readDirs(record),
    paperMain: expectString(record, 'paperMain'),
  }
  if (typeof record.contest === 'string') config.contest = record.contest
  if (typeof record.subProblems === 'number') config.subProblems = record.subProblems
  return config
}

/** 读项目配置；未初始化、文件损坏都会抛带 code 的 MathModelError。 */
export async function readProject(root: string, signal?: AbortSignal): Promise<ProjectConfig> {
  const file = projectFilePath(root)
  let raw: string | null
  try {
    raw = await readTextFile(file, '读取项目配置', signal)
  } catch (error) {
    throw toIoError(error, '读取项目配置', file)
  }
  if (raw === null) {
    throw new MathModelError(
      MMA_ERROR_CODES.NOT_INITIALIZED,
      `项目未初始化：${PROJECT_FILE} 不存在。先调用 mma_init 初始化项目。`,
    )
  }
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch (error) {
    throw new MathModelError(MMA_ERROR_CODES.INVALID_PROJECT, `${PROJECT_FILE} 不是合法 JSON`, { cause: error })
  }
  return validateProject(data)
}

type SectionSpec = { name: string; title: string }

function sectionSpecs(config: Pick<ProjectConfig, 'kind' | 'language' | 'subProblems'>): SectionSpec[] {
  const zh = config.language === 'zh'
  const t = (name: string, zhTitle: string, enTitle: string): SectionSpec => ({ name, title: zh ? zhTitle : enTitle })
  const head = [t('abstract', '摘要', 'Abstract')]
  const tail = [t('references', '参考文献', 'References'), t('appendix', '附录', 'Appendix')]
  if (config.kind === 'paper') {
    return [
      ...head,
      t('introduction', '引言', 'Introduction'),
      t('related', '相关工作', 'Related Work'),
      t('method', '方法', 'Method'),
      t('results', '实验与结果', 'Experiments and Results'),
      t('discussion', '讨论', 'Discussion'),
      t('conclusion', '结论', 'Conclusion'),
      ...tail,
    ]
  }
  const models: SectionSpec[] = []
  if (config.subProblems) {
    for (let i = 1; i <= config.subProblems; i += 1) {
      models.push(t(`model_p${i}`, `问题${i}的模型建立与求解`, `Model and Solution for Problem ${i}`))
    }
  } else {
    models.push(t('model', '模型建立与求解', 'Model and Solution'))
  }
  return [
    ...head,
    t('restatement', '问题重述', 'Problem Restatement'),
    t('analysis', '问题分析', 'Problem Analysis'),
    t('assumptions', '模型假设', 'Model Assumptions'),
    t('notation', '符号说明', 'Notation'),
    ...models,
    t('validation', '模型检验与灵敏度分析', 'Model Validation and Sensitivity Analysis'),
    t('evaluation', '模型评价', 'Model Evaluation'),
    ...tail,
  ]
}

function texEscape(text: string): string {
  return text.replace(/[\\{}$&#^_%~]/g, (char) => `\\${char}`)
}

/** 生成论文骨架文件（路径相对项目根）。正文留空，由模型填写。 */
export function buildSkeleton(config: ProjectConfig): SkeletonFile[] {
  const specs = sectionSpecs(config)
  const zh = config.language === 'zh'
  if (config.engine === 'markdown') {
    const body = specs.map((spec) => `## ${spec.title}\n`).join('\n')
    return [{ file: config.paperMain, content: `# ${config.title}\n\n${body}` }]
  }
  const isTypst = config.engine === 'typst'
  const ext = isTypst ? 'typ' : 'tex'
  const files: SkeletonFile[] = []
  const includes: string[] = []
  specs.forEach((spec, index) => {
    const base = `${String(index + 1).padStart(2, '0')}_${spec.name}`
    const heading = isTypst ? `= ${spec.title}` : `\\section{${texEscape(spec.title)}}`
    files.push({ file: `${config.dirs.paper}/${SECTIONS_DIR}/${base}.${ext}`, content: `${heading}\n` })
    includes.push(isTypst ? `#include "${SECTIONS_DIR}/${base}.${ext}"` : `\\input{${SECTIONS_DIR}/${base}.${ext}}`)
  })
  const reference = files.find((file) => /_references\./.test(file.file))
  if (reference) {
    reference.content += isTypst
      ? `${zh ? '// 有文献后写 #bibliography("references.bib")，正文用 @key 引用。' : '// Add #bibliography("references.bib") and cite with @key.'}\n`
      : `${zh ? '% 有文献后写 \\bibliography{references} 并用 \\cite{key} 引用。' : '% Add \\bibliography{references} and cite with \\cite{key}.'}\n`
  }
  const generated = isTypst
    ? `// ${zh ? '由 dsh-mathmodel 生成' : 'Generated by dsh-mathmodel'}`
    : `% ${zh ? '由 dsh-mathmodel 生成' : 'Generated by dsh-mathmodel'}`
  const keep = isTypst
    ? `// ${zh ? '换成赛事模板时保留 sections/ 与下面的 include 顺序。' : 'To use a contest template, keep sections/ and the include order.'}`
    : `% ${zh ? '换成赛事模板时保留 sections/ 与下面的 \\input 顺序。' : 'To use a contest template, keep sections/ and the \\input order.'}`
  if (isTypst) {
    const head = [
      generated,
      keep,
      '#set page("a4", margin: 2.5cm)',
      zh ? '#set text(lang: "zh")' : '#set text(lang: "en")',
      '',
    ]
    files.push({ file: config.paperMain, content: [...head, ...includes, ''].join('\n') })
  } else {
    const head = [
      generated,
      keep,
      '\\documentclass[12pt]{article}',
      zh ? '\\usepackage[UTF8]{ctex}' : '\\usepackage[utf8]{inputenc}',
      '\\usepackage{graphicx}',
      '\\usepackage{amsmath, amssymb}',
      '\\usepackage{geometry}',
      '\\geometry{a4paper, margin=2.5cm}',
      '',
    ]
    files.push({
      file: config.paperMain,
      content: [...head, '\\begin{document}', ...includes, '\\end{document}', ''].join('\n'),
    })
  }
  return files
}

function resolveOrInvalid(root: string, rel: string, what: string): string {
  const target = resolveInside(root, rel)
  if (target === null) {
    throw new MathModelError(MMA_ERROR_CODES.INVALID_PROJECT, `${what} 超出项目目录：${rel}`)
  }
  return target
}

async function writeProjectFile(path: string, config: ProjectConfig): Promise<void> {
  try {
    await writeFile(path, `${JSON.stringify(config, null, 2)}\n`, 'utf8')
  } catch (error) {
    throw toIoError(error, '写入项目配置', path)
  }
}

/**
 * 初始化或更新项目。已存在的文件不覆盖，只合并配置，所以重复调用是安全的。
 * 输入不合法时抛 INVALID_PROJECT；工具层应在调用前用 validateInitInput 转成 ToolArgsError。
 */
export async function initProject(root: string, input: InitInput, signal?: AbortSignal): Promise<InitResult> {
  signal?.throwIfAborted()
  const violations = validateInitInput(input)
  if (violations.length > 0) {
    throw new MathModelError(MMA_ERROR_CODES.INVALID_PROJECT, violations.join('；'))
  }
  let existing: ProjectConfig | null = null
  try {
    existing = await readProject(root, signal)
  } catch (error) {
    if (!(error instanceof MathModelError && error.code === MMA_ERROR_CODES.NOT_INITIALIZED)) throw error
    // 未初始化是首次调用 mma_init 的正常路径，下面按全新项目处理。
  }
  const firstTime = existing === null
  const paperDir = existing?.dirs.paper ?? DEFAULT_DIRS.paper
  const engine = existing?.engine ?? input.engine
  const config: ProjectConfig = {
    version: 1,
    title: input.title.trim(),
    kind: input.kind,
    language: input.language,
    engine,
    dirs: existing?.dirs ?? { ...DEFAULT_DIRS },
    // 已初始化的项目保留原来的主文件路径：用户可能改过名（论文模板自带 main.tex），
    // 按默认名重算会让检查转去看一个不存在的文件。
    paperMain: existing?.paperMain ?? `${paperDir}/${paperMainName(engine)}`,
  }
  const contest = input.contest?.trim() || existing?.contest
  const subProblems = input.subProblems ?? existing?.subProblems
  if (contest) config.contest = contest
  if (subProblems) config.subProblems = subProblems

  const created: string[] = []
  await ensureDir(resolveOrInvalid(root, dirname(PROJECT_FILE), '配置目录'))
  for (const dir of Object.values(config.dirs)) await ensureDir(resolveOrInvalid(root, dir, 'dirs'))
  // 骨架只在首次初始化时生成。之后再调用只合并配置，不新增章节文件：
  // 子问题数或引擎变了就另起一套骨架，会与已写的正文并存成两份。
  if (firstTime) {
    for (const file of buildSkeleton(config)) {
      const target = resolveOrInvalid(root, file.file, '论文骨架路径')
      await ensureDir(dirname(target))
      if (await writeIfAbsent(target, file.content)) created.push(file.file)
    }
  }
  await writeProjectFile(projectFilePath(root), config)
  return { config, created }
}
