import assert from 'node:assert/strict'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** 仓库根目录下的示例项目。 */
export const SAMPLE_PROJECT = fileURLToPath(new URL('../../examples/sample-project/', import.meta.url))

/** 建一个临时目录，用完删除。 */
export async function withTempDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-mathmodel-'))
  try {
    return await fn(dir)
  } finally {
    // 临时目录由本函数创建，其中没有调用方之外的数据，整体删除是安全的。
    await rm(dir, { recursive: true, force: true })
  }
}

/** 把示例项目复制到临时目录再改动，避免污染仓库里的样例。 */
export async function copySample(dir: string): Promise<string> {
  const project = join(dir, 'project')
  await cp(SAMPLE_PROJECT, project, { recursive: true })
  return project
}

export { readFile, writeFile }
