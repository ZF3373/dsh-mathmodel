import { isAbsolute, relative, resolve, sep } from 'node:path'

/** 把相对路径解析到 root 之下；会越界的输入返回 null。 */
export function resolveInside(root: string, rel: string): string | null {
  const target = resolve(root, rel)
  const back = relative(root, target)
  if (back.startsWith('..') || isAbsolute(back)) return null
  return target
}

export function toPosix(p: string): string {
  return p.split(sep).join('/')
}

/** 绝对路径 → 相对项目根的正斜杠路径。 */
export function relFromRoot(root: string, abs: string): string {
  return toPosix(relative(root, abs))
}
