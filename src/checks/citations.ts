import type { Issue } from '../types.js'
import { stripComments, type Check, type PaperContext } from './types.js'

/** 正文引用的键必须在文献表里定义。 */
export const citationCheck: Check = {
  code: 'CITE_UNRESOLVED',
  severity: 'error',
  run: async (paper) => {
    const defined = await paper.adapter.definedCitationKeys(paper.files, paper.main)
    const issues: Issue[] = []
    const reported = new Set<string>()
    for (const file of paper.files) {
      for (const ref of paper.adapter.citations(stripComments(file.text, paper.adapter))) {
        for (const key of ref.keys) {
          if (defined.has(key) || reported.has(`${file.file}:${key}`)) continue
          reported.add(`${file.file}:${key}`)
          issues.push({
            code: 'CITE_UNRESOLVED',
            severity: 'error',
            file: file.file,
            line: ref.line,
            message: `引用的文献键没有定义：${key}`,
            hint: '在参考文献文件里补上这条文献，或改成已有的键；不要引用没读过的文献',
          })
        }
      }
    }
    return issues
  },
}

/** 文献表里定义了、正文一次都没引用的键。 */
export const unusedCitationCheck: Check = {
  code: 'CITE_UNUSED',
  severity: 'warn',
  run: async (paper) => {
    const defined = await paper.adapter.definedCitationKeys(paper.files, paper.main)
    if (defined.size === 0) return []
    const used = new Set<string>()
    for (const file of paper.files) {
      for (const ref of paper.adapter.citations(stripComments(file.text, paper.adapter))) {
        for (const key of ref.keys) used.add(key)
      }
    }
    const issues: Issue[] = []
    for (const key of [...defined].sort()) {
      if (used.has(key)) continue
      issues.push({
        code: 'CITE_UNUSED',
        severity: 'warn',
        file: paper.main.file,
        message: `文献表里的 ${key} 没有被正文引用`,
        hint: '在正文相应位置引用它，或从文献表删掉；列了不引的文献会被视为凑数',
      })
    }
    return issues
  },
}
