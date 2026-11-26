import { HarnessError } from '@deepseek-ai/dsh-error'

/** 本包的全部错误码。调用方按 code 路由，不要解析 message。 */
export const MMA_ERROR_CODES = {
  NOT_INITIALIZED: 'MMA_NOT_INITIALIZED',
  INVALID_PROJECT: 'MMA_INVALID_PROJECT',
  UNKNOWN_TOPIC: 'MMA_UNKNOWN_TOPIC',
  PAPER_MAIN_MISSING: 'MMA_PAPER_MAIN_MISSING',
  NO_WORKSPACE: 'MMA_NO_WORKSPACE',
  NO_WORKFLOW: 'MMA_NO_WORKFLOW',
  FS_IO: 'MMA_FS_IO_ERROR',
} as const

export type MmaErrorCode = (typeof MMA_ERROR_CODES)[keyof typeof MMA_ERROR_CODES]

/**
 * 本包唯一的错误类：一个领域一个类，用 code 区分失败种类。
 * 只有 HarnessError 子类能让工具结果保留 name 与 code。
 */
export class MathModelError extends HarnessError {
  constructor(code: MmaErrorCode, message: string, options?: ErrorOptions) {
    super(message, code, options)
    this.name = 'MathModelError'
  }
}

/** 把 Node errno 失败转换成本包的错误，原错误留在 cause 里。 */
export function toIoError(error: unknown, what: string, path: string): MathModelError {
  const code = (error as NodeJS.ErrnoException | null)?.code
  const detail = typeof code === 'string' ? code : error instanceof Error ? error.message : String(error)
  return new MathModelError(MMA_ERROR_CODES.FS_IO, `${what}失败：${path}（${detail}）`, { cause: error })
}
