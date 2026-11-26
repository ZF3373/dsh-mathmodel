import { existsSync } from 'node:fs'
import { dirname, extname, resolve } from 'node:path'
import type { Issue } from '../types.js'
import type { PaperAdapter } from '../paper/adapter.js'
import { readableText, type Check } from './types.js'

/** LaTeX 的 \input 可以省略扩展名，Typst 的 #include 必须写全。 */
const OPTIONAL_EXTENSIONS = ['.tex']

function targetExists(dir: string, target: string, engine: PaperAdapter['engine']): boolean {
  const names = engine === 'latex' && extname(target) === '' ? [target, ...OPTIONAL_EXTENSIONS.map((ext) => target + ext)] : [target]
  return names.some((name) => existsSync(resolve(dir, name)))
}

/**
 * 引入的源文件必须存在：#include / \input 指向一个不存在的文件，编译直接失败，
 * 而这条错误在论文正文里看不出来，只有编译器会报。
 */
export const includeCheck: Check = {
  code: 'INCLUDE_MISSING',
  severity: 'error',
  run: (paper) => {
    const latex = paper.adapter.engine === 'latex'
    const where = latex ? '论文主文件所在目录' : '当前源文件所在目录'
    const issues: Issue[] = []
    for (const file of paper.files) {
      const base = dirname(latex ? paper.main.abs : file.abs)
      for (const ref of paper.adapter.includeRefs(readableText(file, paper.adapter))) {
        if (targetExists(base, ref.target, paper.adapter.engine)) continue
        issues.push({
          code: 'INCLUDE_MISSING',
          severity: 'error',
          file: file.file,
          line: ref.line,
          message: `引入的源文件不存在：${ref.target}`,
          hint: `路径相对${where}；补上这个章节文件，或从主文件里删掉这行引入`,
        })
      }
    }
    return issues
  },
}
