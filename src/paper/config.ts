import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

/**
 * 「本机文章」翻译功能的配置：存在插件自己的数据目录里，面板内改完立刻生效。
 *
 * 为什么不放 DSH 的插件 Config（cordis.yml）：那份配置要重载插件才生效，而翻译选项
 * （模型、语言、分块大小…）是用户会边试边调的东西，每次改都要重启插件没法用。
 *
 * 为什么不把 api_key 也放这里：模型走 DSH 已有的 provider（见 readEffectiveModel），
 * 密钥由 DSH 的凭据体系管，插件不碰。唯一需要单独配的是 PaddleOCR 的 token——
 * 那是 OCR 服务商的密钥，DSH 里没有对应的存放位置。
 *
 * 文件位置：<插件数据目录>/paper-translate.json。默认用 DSH 的 profile 目录，
 * 可用 DSH_MATHMODEL_DATA_DIR 覆盖（测试与多实例用）。
 */

/** 翻译目标语言。PaddleOCR 只负责把版面识别出来，语言是翻译阶段的事。 */
export type TargetLanguage = 'zh' | 'en'

export const TARGET_LANGUAGES: readonly TargetLanguage[] = ['zh', 'en']

export const TARGET_LANGUAGE_LABEL: Record<TargetLanguage, string> = {
  zh: '中文',
  en: '英文',
}

/**
 * 分块大小（以 OCR 块个数计）。
 *
 * 太小会让模型失去上下文、术语前后不一致；太大则超出上下文窗口、单块失败代价高。
 * 12 是 RetainPDF 自己的默认（classify_batch_size），跟着它走。
 */
export const BLOCK_BATCH_MIN = 4
export const BLOCK_BATCH_MAX = 40

/** OCR 并发页数上限。Paddle 那边有速率限制，开太大只会拿回 429。 */
export const OCR_CONCURRENCY_MIN = 1
export const OCR_CONCURRENCY_MAX = 4

/**
 * 「文章」页记住的文件夹数量上限。
 *
 * 这是「最近在用的论文目录」清单，不是全量文献库——译文库的文件夹来源没有上限
 * （那是长期收藏），这里的清单只服务「今天翻哪个目录」的切换。12 个足够在多个
 * 项目之间来回跳；再多的目录该去译文库挂。
 */
export const PAPER_FOLDERS_MAX = 12

export type PaperTranslateConfig = {
  /** PaddleOCR 的访问 token；空表示还没配，发起翻译时会被拦下并提示。 */
  paddleToken: string
  /** PaddleOCR 的服务地址；默认官方 aistudio 端点。 */
  paddleBaseUrl: string
  /**
   * OCR 模型。PaddleOCR-VL 系列能直接输出公式与表格的结构化结果，
   * 这是「公式不乱码」的前提，所以默认用它而不是纯检测模型。
   */
  paddleModel: string
  /** 翻译目标语言。 */
  targetLanguage: TargetLanguage
  /** DSH 的 provider id；空表示「跟随宿主当前模型」。 */
  provider: string
  /** 模型 id；空表示跟随宿主当前模型。 */
  model: string
  /** 推理强度；空表示跟随宿主当前模型。 */
  reasoningEffort: string
  /** 每批翻多少块。 */
  blockBatchSize: number
  /** 并行翻几批。 */
  translateConcurrency: number
  /** 术语表：原文 → 指定译法，按行「原文=译法」写在面板里。 */
  glossary: string
  /** 额外的翻译要求（口吻、格式偏好等），会拼进 system prompt。 */
  instructions: string
  /** 当前浏览的文件夹（上次选过的），下次打开面板直接列出来。 */
  lastFolder: string
  /**
   * 「文章」页添加过的文件夹清单（0.20.0 起，可加多个，chips 切换）。
   * lastFolder 是其中当前打开的一个；清单只存路径，不校验存在性——
   * 目录被删了面板在打开时自然会报 not-found，列表本身不该因此消失。
   */
  folders: string[]
}

export const DEFAULT_CONFIG: PaperTranslateConfig = {
  paddleToken: '',
  paddleBaseUrl: 'https://paddleocr.aistudio-app.com',
  paddleModel: 'PaddleOCR-VL-1.6',
  targetLanguage: 'zh',
  provider: '',
  model: '',
  reasoningEffort: '',
  blockBatchSize: 12,
  translateConcurrency: 2,
  glossary: '',
  instructions: '',
  lastFolder: '',
  folders: [],
}

/**
 * 插件数据目录。
 *
 * 优先 DSH_MATHMODEL_DATA_DIR（测试与多实例）；否则用 DSH profile 下的目录——
 * 同一个 profile 的会话共享一份配置，符合「这是这台机器上的偏好」的直觉。
 */
export function dataDir(home: string = homedir(), env: NodeJS.ProcessEnv = process.env): string {
  const override = env.DSH_MATHMODEL_DATA_DIR
  if (typeof override === 'string' && override.trim().length > 0) return override.trim()
  return join(home, '.dsh', 'mathmodel')
}

export function configPath(home: string = homedir(), env: NodeJS.ProcessEnv = process.env): string {
  return join(dataDir(home, env), 'paper-translate.json')
}

function clampInteger(raw: unknown, min: number, max: number, fallback: number): number {
  const value = typeof raw === 'number' ? raw : Number(raw)
  if (!Number.isFinite(value)) return fallback
  return Math.min(max, Math.max(min, Math.round(value)))
}

function text(raw: unknown, fallback: string): string {
  return typeof raw === 'string' ? raw : fallback
}

/**
 * 收敛文件夹清单：只要非空字符串，去空白、去重（Windows 上路径大小写不敏感）、
 * 戳着 PAPER_FOLDERS_MAX 截断、保持加入顺序。坏行跳过不报错——清单是顺手维护的，
 * 一条写坏不该让整页打不开。
 */
export function normalizeFolderList(raw: unknown): string[] {
  const rows = Array.isArray(raw) ? raw : []
  const out: string[] = []
  for (const row of rows) {
    if (typeof row !== 'string') continue
    const trimmed = row.trim()
    if (trimmed.length === 0) continue
    const duplicate = out.some((existing) =>
      process.platform === 'win32'
        ? existing.toLowerCase() === trimmed.toLowerCase()
        : existing === trimmed,
    )
    if (duplicate) continue
    out.push(trimmed)
    if (out.length >= PAPER_FOLDERS_MAX) break
  }
  return out
}

/**
 * 把任意读进来的对象收敛成合法配置。
 *
 * 每一处都回退到默认值而不是抛错：配置文件是用户手也能改的，写坏一个字不该让整个
 * 「译文」页打不开——报错留到真正用的时候（比如 token 为空时发起翻译）。
 */
export function normalizeConfig(raw: unknown): PaperTranslateConfig {
  const source = typeof raw === 'object' && raw !== null && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {}
  const language = text(source.targetLanguage, DEFAULT_CONFIG.targetLanguage)
  return {
    paddleToken: text(source.paddleToken, DEFAULT_CONFIG.paddleToken),
    paddleBaseUrl: text(source.paddleBaseUrl, DEFAULT_CONFIG.paddleBaseUrl).trim() || DEFAULT_CONFIG.paddleBaseUrl,
    paddleModel: text(source.paddleModel, DEFAULT_CONFIG.paddleModel).trim() || DEFAULT_CONFIG.paddleModel,
    targetLanguage: (TARGET_LANGUAGES as readonly string[]).includes(language)
      ? (language as TargetLanguage)
      : DEFAULT_CONFIG.targetLanguage,
    provider: text(source.provider, '').trim(),
    model: text(source.model, '').trim(),
    reasoningEffort: text(source.reasoningEffort, '').trim(),
    blockBatchSize: clampInteger(source.blockBatchSize, BLOCK_BATCH_MIN, BLOCK_BATCH_MAX, DEFAULT_CONFIG.blockBatchSize),
    translateConcurrency: clampInteger(
      source.translateConcurrency,
      OCR_CONCURRENCY_MIN,
      OCR_CONCURRENCY_MAX,
      DEFAULT_CONFIG.translateConcurrency,
    ),
    glossary: text(source.glossary, ''),
    instructions: text(source.instructions, ''),
    lastFolder: text(source.lastFolder, ''),
    folders: normalizeFolderList(source.folders),
  }
}

/** 读配置；文件不存在或坏了都返回默认值（见 normalizeConfig 的取舍）。 */
export async function readConfig(home: string = homedir(), env: NodeJS.ProcessEnv = process.env): Promise<PaperTranslateConfig> {
  try {
    const raw = await readFile(configPath(home, env), 'utf8')
    return normalizeConfig(JSON.parse(raw))
  } catch {
    return { ...DEFAULT_CONFIG }
  }
}

/**
 * 写配置。先写临时文件再改名：面板里连续改几个选项时，写到一半崩掉不该留下半个 JSON。
 */
export async function writeConfig(
  next: PaperTranslateConfig,
  home: string = homedir(),
  env: NodeJS.ProcessEnv = process.env,
): Promise<PaperTranslateConfig> {
  const normalized = normalizeConfig(next)
  const path = configPath(home, env)
  await mkdir(dirname(path), { recursive: true })
  const temporary = `${path}.${process.pid}.tmp`
  await writeFile(temporary, `${JSON.stringify(normalized, null, 2)}\n`, 'utf8')
  await rename(temporary, path)
  return normalized
}

/**
 * 解析出这次翻译实际要用的模型。
 *
 * 配置里留空表示「跟随宿主当前模型」——这是默认，也是最省心的：用户在 DSH 里换模型，
 * 插件跟着换，不用再维护第二份模型清单。
 */
export async function resolveModel(
  config: PaperTranslateConfig,
  current: () => { provider: string; model: string; reasoningEffort?: string } | undefined,
): Promise<{ provider: string; model: string; reasoningEffort?: string }> {
  if (config.provider.length > 0 && config.model.length > 0) {
    return {
      provider: config.provider,
      model: config.model,
      ...(config.reasoningEffort.length === 0 ? {} : { reasoningEffort: config.reasoningEffort }),
    }
  }
  const fallback = current()
  if (fallback === undefined || fallback.provider.trim().length === 0 || fallback.model.trim().length === 0) {
    throw new Error('没有可用的翻译模型：请先在 DSH 里选择模型，或在翻译设置里指定 provider 与 model')
  }
  return fallback
}

/**
 * 解析术语表。「原文=译法」一行一条，# 开头是注释。
 * 解不出等号的整行忽略，不报错——术语表是顺手写的，不该因为一行打错就翻不了。
 */
export function parseGlossary(raw: string): Array<{ term: string; translation: string }> {
  const entries: Array<{ term: string; translation: string }> = []
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (trimmed.length === 0 || trimmed.startsWith('#')) continue
    const index = trimmed.indexOf('=')
    if (index <= 0) continue
    const term = trimmed.slice(0, index).trim()
    const translation = trimmed.slice(index + 1).trim()
    if (term.length === 0 || translation.length === 0) continue
    entries.push({ term, translation })
  }
  return entries
}
