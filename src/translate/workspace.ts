import { basename, dirname, extname, isAbsolute, join, relative, sep } from 'node:path'
import { realpath, stat, writeFile } from 'node:fs/promises'
import type { Engine, Language, ProjectConfig, TranslateConfig } from '../types.js'
import { MMA_ERROR_CODES, MathModelError, toIoError } from '../errors.js'
import { listFiles, readTextFile } from '../fs.js'
import { relFromRoot, resolveInside } from '../paths.js'
import { adapterFor } from '../paper/adapters.js'
import type { PaperAdapter, PaperFile } from '../paper/adapter.js'

export const TRANSLATE_FILE = '.mma/translate.json'

const LANGUAGES: readonly Language[] = ['zh', 'en']
const ENGINES: readonly Engine[] = ['typst', 'latex', 'markdown']

/** 校验翻译工作区输入（参数手查的一部分）；返回违规描述，空数组表示合法。 */
export function validateTranslateInput(input: {
  source?: string
  target?: string
  targetLang?: Language
  engine?: Engine
}): string[] {
  const violations: string[] = []
  const provided = [input.source, input.target, input.targetLang].filter((value) => value !== undefined).length
  if (provided > 0 && provided < 3) {
    violations.push('source、target、targetLang 必须同时提供（或不提供以查询进度）')
  }
  if (input.source !== undefined && input.source.trim().length === 0) violations.push('source 不能为空')
  if (input.target !== undefined && input.target.trim().length === 0) violations.push('target 不能为空')
  if (input.targetLang !== undefined && !LANGUAGES.includes(input.targetLang)) {
    violations.push(`targetLang 只能是 ${LANGUAGES.join('、')}`)
  }
  if (input.engine !== undefined && !ENGINES.includes(input.engine)) {
    violations.push(`engine 只能是 ${ENGINES.join('、')}`)
  }
  return violations
}

function validateConfig(data: unknown): TranslateConfig {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    throw new MathModelError(MMA_ERROR_CODES.INVALID_PROJECT, `${TRANSLATE_FILE} 不是一个对象`)
  }
  const record = data as Record<string, unknown>
  if (record.version !== 1) {
    throw new MathModelError(MMA_ERROR_CODES.INVALID_PROJECT, `${TRANSLATE_FILE} 的 version 不是 1`)
  }
  for (const key of ['source', 'target'] as const) {
    if (typeof record[key] !== 'string' || (record[key] as string).length === 0) {
      throw new MathModelError(MMA_ERROR_CODES.INVALID_PROJECT, `${TRANSLATE_FILE} 的 ${key} 缺失或不是非空字符串`)
    }
  }
  const targetLang = record.targetLang
  if (typeof targetLang !== 'string' || !LANGUAGES.includes(targetLang as Language)) {
    throw new MathModelError(MMA_ERROR_CODES.INVALID_PROJECT, `${TRANSLATE_FILE} 的 targetLang 只能是 ${LANGUAGES.join('、')}`)
  }
  const engine = record.engine
  if (typeof engine !== 'string' || !ENGINES.includes(engine as Engine)) {
    throw new MathModelError(MMA_ERROR_CODES.INVALID_PROJECT, `${TRANSLATE_FILE} 的 engine 只能是 ${ENGINES.join('、')}`)
  }
  return {
    version: 1,
    source: record.source as string,
    target: record.target as string,
    targetLang: targetLang as Language,
    engine: engine as Engine,
    createdAt: typeof record.createdAt === 'string' ? record.createdAt : '',
  }
}

/** 读翻译工作区配置；尚未建立返回 null，文件损坏抛带 code 的领域错误。 */
export async function readTranslateConfig(root: string, signal?: AbortSignal): Promise<TranslateConfig | null> {
  const path = resolveInside(root, TRANSLATE_FILE)
  if (path === null) {
    throw new MathModelError(MMA_ERROR_CODES.INVALID_PROJECT, `工作区路径超出项目目录：${TRANSLATE_FILE}`)
  }
  let raw: string | null
  try {
    raw = await readTextFile(path, '读取翻译工作区配置', signal)
  } catch (error) {
    throw toIoError(error, '读取翻译工作区配置', path)
  }
  if (raw === null) return null
  try {
    return validateConfig(JSON.parse(raw))
  } catch (error) {
    if (error instanceof MathModelError) throw error
    throw new MathModelError(MMA_ERROR_CODES.INVALID_PROJECT, `${TRANSLATE_FILE} 不是合法 JSON`, { cause: error })
  }
}

/** 写翻译工作区配置（覆盖）。 */
export async function writeTranslateConfig(root: string, config: TranslateConfig, signal?: AbortSignal): Promise<void> {
  const path = resolveInside(root, TRANSLATE_FILE)
  if (path === null) {
    throw new MathModelError(MMA_ERROR_CODES.INVALID_PROJECT, `工作区路径超出项目目录：${TRANSLATE_FILE}`)
  }
  try {
    await writeFile(path, `${JSON.stringify(config, null, 2)}\n`, { encoding: 'utf8', signal })
  } catch (error) {
    throw toIoError(error, '写入翻译工作区配置', path)
  }
}

/** 工作区里的一个路径条目：单文件或目录。 */
type WorkspacePath = { kind: 'file' | 'dir'; abs: string; rel: string }

async function resolvePath(root: string, rel: string, what: string): Promise<WorkspacePath> {
  const abs = resolveInside(root, rel)
  if (abs === null) {
    throw new MathModelError(MMA_ERROR_CODES.INVALID_PROJECT, `${what} 超出项目目录：${rel}`)
  }
  try {
    const info = await stat(abs)
    return { kind: info.isDirectory() ? 'dir' : 'file', abs, rel }
  } catch (error) {
    // 源文不存在是配置错误（路径写错），不是运行时的 IO 故障，报 INVALID_PROJECT 让模型改配置。
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new MathModelError(MMA_ERROR_CODES.INVALID_PROJECT, `${what}不存在：${rel}`)
    }
    throw toIoError(error, `${what}不可访问`, abs)
  }
}

/** 译文一侧允许尚不存在（还没开始翻译）；存在时返回形态，不存在返回 null。 */
async function statOrNull(root: string, rel: string): Promise<WorkspacePath | null> {
  const abs = resolveInside(root, rel)
  if (abs === null) {
    throw new MathModelError(MMA_ERROR_CODES.INVALID_PROJECT, `翻译译文超出项目目录：${rel}`)
  }
  try {
    const info = await stat(abs)
    return { kind: info.isDirectory() ? 'dir' : 'file', abs, rel }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw toIoError(error, '翻译译文不可访问', abs)
  }
}

/** 工作区的一对源文/译文。target 为 null 表示译文还没有落盘。 */
export type TranslatePair = {
  /** 相对项目根的文件路径（目录模式）或源文件路径（单文件模式） */
  file: string
  source: PaperFile
  target: PaperFile | null
}

/** 列出一个工作区路径下要翻译的文件，键是「相对该路径自身的路径」（目录模式跨根配对用）。 */
async function collect(path: WorkspacePath, what: string, adapter: PaperAdapter, signal?: AbortSignal): Promise<Map<string, PaperFile>> {
  const files = new Map<string, PaperFile>()
  const paths: string[] = []
  if (path.kind === 'file') {
    paths.push(path.abs)
  } else {
    for (const abs of (await listFiles(path.abs, `列出${what}目录`, signal)).sort()) {
      if (!adapter.sourceExtensions.includes(extname(abs).toLowerCase())) continue
      paths.push(abs)
    }
  }
  for (const abs of paths) {
    const text = await readTextFile(abs, `读取${what}`, signal)
    if (text !== null) {
      const rel = relFromRoot(path.abs, abs)
      files.set(rel, { file: rel, abs, text })
    }
  }
  return files
}

async function canonicalPath(path: string): Promise<string> {
  const missing: string[] = []
  let current = path
  while (true) {
    try {
      return join(await realpath(current), ...missing.reverse())
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      const parent = dirname(current)
      if (parent === current) return path
      missing.push(basename(current))
      current = parent
    }
  }
}

function containsPath(parent: string, child: string): boolean {
  const rel = relative(parent, child)
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
}

/** source 与 target 同路径或目录互相包含时，翻译会覆盖源文或递归配对，必须在配置期拒绝。 */
function assertSeparatePaths(source: string, target: string, sourceRel: string, targetRel: string): void {
  if (containsPath(source, target) || containsPath(target, source)) {
    throw new MathModelError(
      MMA_ERROR_CODES.INVALID_PROJECT,
      `source 与 target 不能相同或互相包含：${sourceRel} / ${targetRel}`,
    )
  }
}

/** 把工作区的源文/译文加载成配对。文件模式按单文件配对；目录模式按相对路径逐文件配对。 */
export async function loadPairs(
  root: string,
  config: TranslateConfig,
  signal?: AbortSignal,
): Promise<{ adapter: PaperAdapter; pairs: TranslatePair[] }> {
  const adapter = adapterFor(config.engine)
  const sourcePath = await resolvePath(root, config.source, '翻译源文件')
  const targetAbs = resolveInside(root, config.target)
  if (targetAbs === null) {
    throw new MathModelError(MMA_ERROR_CODES.INVALID_PROJECT, `翻译译文超出项目目录：${config.target}`)
  }
  const canonicalRoot = await canonicalPath(root)
  const canonicalSource = await canonicalPath(sourcePath.abs)
  const canonicalTarget = await canonicalPath(targetAbs)
  if (!containsPath(canonicalRoot, canonicalSource) || !containsPath(canonicalRoot, canonicalTarget)) {
    throw new MathModelError(MMA_ERROR_CODES.INVALID_PROJECT, `翻译源文或译文通过符号链接越出项目目录：${config.source} / ${config.target}`)
  }
  assertSeparatePaths(canonicalSource, canonicalTarget, config.source, config.target)
  // 译文还没有落盘是正常状态：按「与源文同形态」处理，所有配对的 target 都为 null。
  const targetPath = await statOrNull(root, config.target)
  if (targetPath !== null && targetPath.kind !== sourcePath.kind) {
    throw new MathModelError(
      MMA_ERROR_CODES.INVALID_PROJECT,
      `source 与 target 必须同为文件或同为目录：${config.source} 是${sourcePath.kind === 'dir' ? '目录' : '文件'}，${config.target} 是${targetPath.kind === 'dir' ? '目录' : '文件'}`,
    )
  }

  const sources = await collect(sourcePath, '源文', adapter, signal)
  const targets = targetPath === null ? new Map<string, PaperFile>() : await collect(targetPath, '译文', adapter, signal)
  if (sources.size === 0) {
    throw new MathModelError(
      MMA_ERROR_CODES.INVALID_PROJECT,
      `翻译源文件不存在或没有 ${adapter.sourceExtensions.join('/')} 文件：${config.source}`,
    )
  }

  const pairs: TranslatePair[] = []
  if (sourcePath.kind === 'file') {
    // 单文件模式的源文与译文路径必然不同，按唯一文件配对。
    const source = [...sources.values()][0]
    const target = [...targets.values()][0] ?? null
    pairs.push({ file: relFromRoot(root, sourcePath.abs), source, target })
  } else {
    // 目录模式按相对路径逐文件配对：译文缺哪个文件，哪份源文没有对应物。
    for (const [rel, source] of sources) {
      pairs.push({ file: rel, source, target: targets.get(rel) ?? null })
    }
  }
  pairs.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0))
  return { adapter, pairs }
}

/** 工作区配置的项目路径默认继承项目引擎；工具层用它计算 engine 缺省值。 */
export function defaultEngine(project: Pick<ProjectConfig, 'engine'>, engine?: Engine): Engine {
  return engine ?? project.engine
}

/** 供工具层构造配置对象。 */
export function buildTranslateConfig(input: {
  source: string
  target: string
  targetLang: Language
  engine: Engine
}): TranslateConfig {
  return {
    version: 1,
    source: input.source.replace(/\\/g, '/'),
    target: input.target.replace(/\\/g, '/'),
    targetLang: input.targetLang,
    engine: input.engine,
    createdAt: new Date().toISOString(),
  }
}

/** 校验源文件扩展名与引擎匹配；不匹配返回违规描述。 */
export function checkExtensionMatchesEngine(rel: string, engine: Engine): string[] {
  const expected: Record<Engine, string[]> = { typst: ['.typ'], latex: ['.tex'], markdown: ['.md'] }
  const actual = extname(rel).toLowerCase()
  if (actual.length === 0) return []
  return expected[engine].includes(actual) ? [] : [`源文件扩展名 ${actual} 与 engine=${engine} 不匹配（应为 ${expected[engine].join('/')}）`]
}

/** 判断一个相对路径指向的是文件还是目录；不存在返回 null。供工具层预检 source/target。 */
export async function pathKind(root: string, rel: string): Promise<'file' | 'dir' | null> {
  const abs = resolveInside(root, rel)
  if (abs === null) return null
  try {
    const info = await stat(abs)
    return info.isDirectory() ? 'dir' : 'file'
  } catch {
    return null
  }
}

/** 目录模式下的目标根目录（用于提示模型往哪里写译文）。 */
export function targetParentDir(targetRel: string): string {
  const normalized = targetRel.replace(/\\/g, '/')
  const index = normalized.lastIndexOf('/')
  return index === -1 ? '.' : normalized.slice(0, index)
}
