import assert from 'node:assert/strict'
import { test } from 'node:test'
import { matchesNumber, matchesWithin, normalizeTypographic, scanNumbers, sigDigits } from '../src/numbers.js'

test('数值按有效数字位数比对，位数取登记值精度与配置的较小者', () => {
  assert.equal(sigDigits(100), 3)
  assert.equal(sigDigits(2.3456), 5)
  assert.equal(sigDigits(0.05), 1)

  assert.equal(matchesWithin(2.001, 2.001048951, 4), true)
  assert.equal(matchesWithin(0.01818, 0.018181818, 4), true)
  assert.equal(matchesWithin(0.1479, 0.14785766, 4), true)
  assert.equal(matchesWithin(2.01, 2.001048951, 4), false, '只对到 3 位有效数字不算一致')
  assert.equal(matchesWithin(100.4, 100, 4), true, '整数按写出的位数 3 位比对')
  assert.equal(matchesWithin(100.6, 100, 4), false)
  assert.equal(matchesWithin(0, 0, 4), true)
  assert.equal(matchesWithin(0.001, 0, 4), false)
  assert.equal(matchesWithin(0.05, 0.05, 4), true)
  assert.equal(matchesWithin(0.048, 0.05, 4), true, '0.05 只记了一位有效数字，容差是半个末位')
  assert.equal(matchesWithin(0.04, 0.05, 4), false)
})

test('扫描一行里的数：千分位、百分号、指数、有效位数与行号', () => {
  const found = scanNumbers('成本为 1,234.50 元，误差 3.2%，系数 1.5e-3，年份 2024', 7)
  assert.deepEqual(
    found.map((item) => [item.text, item.value, item.percent, item.digits, item.line]),
    [
      ['1,234.50', 1234.5, false, 6, 7],
      ['3.2', 3.2, true, 2, 7],
      ['1.5e-3', 0.0015, false, 2, 7],
      ['2024', 2024, false, 4, 7],
    ],
  )
  assert.deepEqual(scanNumbers('变量 x1 与 p2.rmse 不是数字', 1), [])
})

test('负数带符号扫出来，排版减号与全角减号归一化成 ASCII', () => {
  assert.deepEqual(scanNumbers('相关系数 -0.8721。', 1).map((item) => [item.text, item.value, item.digits]), [
    ['-0.8721', -0.8721, 4],
  ])
  assert.equal(normalizeTypographic('\u22120.5'), '-0.5')
  assert.equal(normalizeTypographic('\uff0d0.5'), '-0.5')
  assert.deepEqual(scanNumbers('写作 \u22120.8721 或者 \uff0d0.8721', 1).map((item) => item.value), [-0.8721, -0.8721])
  assert.equal(scanNumbers('变量 a-1 不是负数运算', 1).length, 1, 'a-1 里的 1 照常扫出，不做符号推断')
})

test('全角数字与全角标点归一化成半角后再扫描', () => {
  assert.deepEqual(normalizeTypographic('１２３．４５％＋－，'), '123.45%+-,')
  assert.deepEqual(scanNumbers('覆盖率为 ９５％，斜率为 １２３．４５', 3).map((item) => [item.text, item.value, item.percent, item.digits, item.line]), [
    ['95', 95, true, 2, 3],
    ['123.45', 123.45, false, 5, 3],
  ])
  // 归一化保持长度，行号与列号不受影响。
  assert.equal(scanNumbers('　１２３　与 456', 8)[0].line, 8)
})

test('百分数与登记值比对时两种口径都试：登记成 95 或 0.95', () => {
  const [percent] = scanNumbers('覆盖率为 95%', 1)
  assert.equal(matchesNumber(percent, 95, 4), true)
  assert.equal(matchesNumber(percent, 0.95, 4), true)
  assert.equal(matchesNumber(percent, 90, 4), false)

  const [plain] = scanNumbers('覆盖率为 0.95', 1)
  assert.equal(matchesNumber(plain, 0.95, 4), true)
  assert.equal(matchesNumber(plain, 95, 4), false, '不带百分号时不按百分比解释')
})
