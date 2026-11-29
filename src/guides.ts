import { readdir, readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { MMA_ERROR_CODES, MathModelError, toIoError } from './errors.js'

/** 规范主题 → 包内文件。顺序即返回给模型的清单顺序。 */
export const GUIDE_TOPICS = [
  'workflow',
  'problem-analysis',
  'modeling',
  'model-selection',
  'ideation',
  'novelty',
  'experiment',
  'coding',
  'figure',
  'flowchart',
  'result-analysis',
  'paper-structure',
  'writing',
  'references',
  'translation',
  'literature',
  'review',
] as const

export type GuideTopic = (typeof GUIDE_TOPICS)[number]

/** 构建产物平铺在 dist/ 下，所以规范目录是它的上一级里的 guides/；不依赖 cwd。 */
export function defaultGuidesDir(): string {
  return fileURLToPath(new URL('../guides/', import.meta.url))
}

export function isGuideTopic(value: unknown): value is GuideTopic {
  return typeof value === 'string' && (GUIDE_TOPICS as readonly string[]).includes(value)
}

/** 读取一个主题的规范正文；主题或文件不存在时抛 UNKNOWN_TOPIC。 */
export async function readGuide(topic: GuideTopic, guidesDir: string, signal?: AbortSignal): Promise<string> {
  const path = `${guidesDir.replace(/[\\/]+$/, '')}/${topic}.md`
  try {
    return await readFile(path, { encoding: 'utf8', signal })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new MathModelError(MMA_ERROR_CODES.UNKNOWN_TOPIC, `规范文件缺失：${topic}（${path}）`, { cause: error })
    }
    throw toIoError(error, '读取规范', path)
  }
}

/** 列出包内实际存在的规范文件名，供自检与测试使用。 */
export async function listGuides(guidesDir: string): Promise<string[]> {
  try {
    return (await readdir(guidesDir)).filter((name) => name.endsWith('.md')).sort()
  } catch (error) {
    throw toIoError(error, '列出规范目录', guidesDir)
  }
}
