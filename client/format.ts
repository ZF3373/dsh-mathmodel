/**
 * 面板里共用的格式化：体积与日期。
 *
 * 单独成一个模块是因为「文件」页、「译文库」、「文章」页都要显示同样的体积，
 * 三份各写一个 `Math.round(bytes / 104857.6) / 10` 迟早有一份把除数写成 10485.76
 * （0.16.0 之前就是那样：1.29MB 显示成 12.9MB）。
 */

export function bytesLabel(bytes: number | null): string {
  if (bytes === null) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 102.4) / 10} KB`
  return `${Math.round(bytes / 104857.6) / 10} MB`
}

/** 只到天：译文库列表里精确到秒没有意义，还会把行撑长。 */
export function dayLabel(iso: string): string {
  const time = Date.parse(iso)
  if (Number.isNaN(time)) return ''
  const date = new Date(time)
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}
