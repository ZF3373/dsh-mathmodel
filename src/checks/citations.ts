import type { Issue } from '../types.js'
import { stripComments, type Check, type PaperContext } from './types.js'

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
