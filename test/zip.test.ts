import assert from 'node:assert/strict'
import test from 'node:test'
import { crc32, createZip } from '../src/zip.js'

/** 极简 ZIP 读取：顺着本地头走，核对名称与字节，验证写入器产物可解。 */
function readZip(bytes: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const out = new Map<string, Uint8Array>()
  let at = 0
  const decoder = new TextDecoder()
  while (at + 4 <= bytes.length && view.getUint32(at, true) === 0x04034b50) {
    const size = view.getUint32(at + 18, true)
    const nameLen = view.getUint16(at + 26, true)
    const extraLen = view.getUint16(at + 28, true)
    const name = decoder.decode(bytes.slice(at + 30, at + 30 + nameLen))
    const start = at + 30 + nameLen + extraLen
    out.set(name, bytes.slice(start, start + size))
    at = start + size
  }
  // 走完本地头应正好落在中央目录签名上。
  assert.equal(view.getUint32(at, true), 0x02014b50, '本地头结束后应是中央目录')
  return out
}

test('crc32 标准向量', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926)
  assert.equal(crc32(new Uint8Array(0)), 0)
})

test('createZip  roundtrip：名称、字节、中文路径', () => {
  const entries = [
    { name: 'paper/main.typ', data: new TextEncoder().encode('= 标题\n你好') },
    { name: 'figures/图一.pdf', data: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x00, 0xff]) },
    { name: 'code/main.py', data: new TextEncoder().encode('print(1)\n') },
  ]
  const zip = createZip(entries)
  const read = readZip(zip)
  assert.equal(read.size, 3)
  for (const entry of entries) {
    assert.deepEqual(read.get(entry.name), entry.data, entry.name)
  }
})

test('createZip 拒绝重复与非法路径', () => {
  const data = new Uint8Array([1])
  assert.throws(() => createZip([{ name: 'a.txt', data }, { name: 'a.txt', data }]), /重复/)
  assert.throws(() => createZip([{ name: '../escape.txt', data }]), /非法/)
  assert.throws(() => createZip([{ name: '/abs.txt', data }]), /非法/)
})

test('createZip 空包也是合法 ZIP', () => {
  const zip = createZip([])
  const view = new DataView(zip.buffer)
  assert.equal(view.getUint32(0, true), 0x06054b50)
  assert.equal(view.getUint16(10, true), 0)
})