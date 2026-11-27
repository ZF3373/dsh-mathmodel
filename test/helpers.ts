import assert from 'node:assert/strict'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** 仓库根目录下的示例项目。 */
export const SAMPLE_PROJECT = fileURLToPath(new URL('../../examples/sample-project/', import.meta.url))

/**
 * 建一个临时目录，用完删除。
 * Windows 上刚写完的文件句柄可能还没释放，recursive rm 会偶发 ENOTEMPTY / EBUSY；
 * 这是清理环节的竞态，不是被测代码的问题，所以重试几次后放弃而不是让测试失败。
 */
export async function withTempDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-mathmodel-'))
  try {
    return await fn(dir)
  } finally {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        await rm(dir, { recursive: true, force: true })
        break
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        if (code !== 'ENOTEMPTY' && code !== 'EBUSY' && code !== 'EPERM') throw error
        if (attempt === 4) console.warn(`withTempDir: 临时目录未能删除，留给系统清理：${dir}`)
        else await new Promise((resolve) => setTimeout(resolve, 50 * (attempt + 1)))
      }
    }
  }
}

/** 把示例项目复制到临时目录再改动，避免污染仓库里的样例。 */
export async function copySample(dir: string): Promise<string> {
  const project = join(dir, 'project')
  await cp(SAMPLE_PROJECT, project, { recursive: true })
  return project
}

export { readFile, writeFile }
