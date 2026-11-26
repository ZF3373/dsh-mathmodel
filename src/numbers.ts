/** 论文正文里扫到的一个数：写在纸面上的形式与解析出的数值。 */
export type ScannedNumber = {
  /** 正文里的原样写法，如 1,234.50 */
  text: string
  value: number
  /** 后面紧跟 % 号 */
  percent: boolean
  /** 写法里的有效数字位数 */
  digits: number
  /** 在所在行里的起始列 */
  index: number
  /** 1 起始的行号 */
  line: number
}

const NUMBER_SOURCE = String.raw`(?<![\w.])(\d+(?:,\d{3})*(?:\.\d+)?(?:[eE][+-]?\d+)?)(\s*%)?`
const NUMBER_PATTERN = new RegExp(NUMBER_SOURCE, 'g')

/**
 * 登记值自身的精度，按有效数字位数计：整数按写出的全部位数（100 记 3 位，容差 0.5），
 * 小数忽略前导零（0.05 记 1 位，容差 0.005），2.3456 记 4 位。
 */
export function sigDigits(value: number): number {
  if (!Number.isFinite(value) || value === 0) return 1
  const abs = Math.abs(value)
  if (Number.isInteger(abs) && abs < 1e15) return String(abs).length
  const mantissa = abs.toPrecision(15).split('e')[0]
  return Math.max(1, mantissa.replace('.', '').replace(/^0+/, '').replace(/0+$/, '').length)
}

/**
 * 论文里的数是否与登记值一致：两者四舍五入到 d 位有效数字后相同。
 * d 取 maxDigits 与登记值自身精度中较小的那个，避免把只记了两位小数的值放宽。
 */
export function matchesWithin(paper: number, registered: number, maxDigits: number): boolean {
  if (!Number.isFinite(paper) || !Number.isFinite(registered)) return false
  if (registered === 0) return paper === 0
  const digits = Math.max(1, Math.min(maxDigits, sigDigits(registered)))
  const exponent = Math.floor(Math.log10(Math.abs(registered)))
  const tolerance = 0.5 * 10 ** (exponent - digits + 1)
  return Math.abs(paper - registered) <= tolerance * (1 + 1e-9)
}

function writtenDigits(text: string): number {
  return text.replace(/,/g, '').split(/[eE]/)[0].replace('.', '').replace(/^0+/, '').length || 1
}

/** 扫描一行里的数。行号由调用方给出，便于保持与原文件的行号一致。 */
export function scanNumbers(line: string, lineNo: number): ScannedNumber[] {
  const out: ScannedNumber[] = []
  for (const match of line.matchAll(NUMBER_PATTERN)) {
    const text = match[1]
    const value = Number(text.replace(/,/g, ''))
    if (!Number.isFinite(value)) continue
    out.push({
      text,
      value,
      percent: match[2] !== undefined,
      digits: writtenDigits(text),
      index: match.index,
      line: lineNo,
    })
  }
  return out
}
