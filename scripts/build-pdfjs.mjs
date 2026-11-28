// 把 pdf.js 打成一个自包含的客户端资源模块。
//
// 为什么需要它：右栏用 <embed> 看 PDF 时，Chromium 内置查看器会在外面画一圈黑框
// （标题栏、页码、缩放、下载、打印）。那不是我们的 DOM，CSS 够不到，`#toolbar=0`
// 这类打开参数只有 Adobe 系查看器认（Chromium 忽略）。要做到「只有页面、没有黑框」，
// 只能自己把页面画到 canvas 上——也就是 pdf.js。
//
// 两个组成部分：
//   PDFJS_LIB                  pdf.js 核心，UMD 直接在包内求值（不用 new Function，CSP 友好）
//   PDFJS_WORKER_GZIP_BASE64   解析 worker，gzip 后 base64 内嵌，运行时解压成 Blob→Worker
//
// 为什么要压缩：worker 原样 1.06MB、base64 后 1.42MB；gzip 后 285KB、base64 后 380KB。
// 加上核心，整个资源模块约 0.7MB，随面板一起懒加载（面板不开就不会解析）。
//
// 用法：node scripts/build-pdfjs.mjs
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const distDir = join(root, 'node_modules', 'pdfjs-dist')
const outFile = join(root, 'client', 'pdfjs-asset.ts')

function readOrNull(path) {
  try {
    return readFileSync(path)
  } catch {
    return null
  }
}

const core = readOrNull(join(distDir, 'build', 'pdf.min.js'))
const worker = readOrNull(join(distDir, 'build', 'pdf.worker.min.js'))
if (core === null || worker === null) {
  console.error('build-pdfjs: 找不到 pdfjs-dist。它是 devDependency，先 npm/pnpm install。')
  process.exit(1)
}
// 版本写进注释：以后排查「渲染行为和内置查看器不一致」时先看这里。
const pkg = JSON.parse(readFileSync(join(distDir, 'package.json'), 'utf8'))
const rawCore = core.toString('utf8').trimEnd()
// pdf.js 的 build 产物里带着 Node 专用分支（`require("fs")` / `require("canvas")` /
// `require("http")` …）。它们在浏览器里永远走不到，但如果原样留在客户端产物里：
//   1. 打包出的 bundle 就带了非基座模块的 require，宿主按基座模块表解析会失败；
//   2. 万一真的执行到，报的是含糊的 ReferenceError，而不是「这是 Node 专用路径」。
// 所以统一改成 __nodeOnlyRequire，它是一个明确抛错的守卫（见下面生成的函数）。
const coreSource = rawCore.replace(/require\("([^"]+)"\)/g, '__nodeOnlyRequire("$1")')
// pdf.js 的 build 产物末尾可能没有分号；包进函数体前补一个，避免下一行被当成续接。
const safeCore = coreSource.endsWith(';') ? coreSource : `${coreSource};`
const workerB64 = gzipSync(worker, { level: 9 }).toString('base64')

const banner = [
  '// @ts-nocheck',
  '// 生成物，勿手改。源码脚本：scripts/build-pdfjs.mjs；来源：pdfjs-dist ' + String(pkg.version) + '。',
  '// 为什么要把 pdf.js 打进来见那个脚本顶部的注释（一句话：Chromium 内置 PDF 查看器的黑框去不掉）。',
  '',
].join('\n')

const body = [
  `export const PDFJS_VERSION = ${JSON.stringify(String(pkg.version))}`,
  '',
  '/** 解析 worker 的 gzip 字节，运行时解压成 Blob。体积 1.06MB → 285KB。 */',
  `export const PDFJS_WORKER_GZIP_BASE64 = ${JSON.stringify(workerB64)}`,
  '',
  '/** pdf.js 核心。UMD 就地求值：给它一个本地 module/exports 就能拿到导出对象。 */',
  'export const PDFJS_LIB = (function () {',
  '  const module = { exports: {} }',
  '  const exports = module.exports',
  '  /**',
  '   * pdf.js 里的 Node 分支（读文件、canvas、http）在浏览器里用不到。',
  '   * 走到这里说明调用方式错了，直接说清楚，别让它变成含糊的 ReferenceError。',
  '   */',
  '  function __nodeOnlyRequire(id) {',
  "    throw new Error('pdf.js 的 Node 专用模块在浏览器里不可用：' + id)",
  '  }',
  safeCore,
  '  return module.exports',
  '})()',
  '',
].join('\n')

mkdirSync(dirname(outFile), { recursive: true })
writeFileSync(outFile, banner + body)
console.log(
  `build-pdfjs: 已写出 ${outFile}（pdfjs ${String(pkg.version)}，`
  + `核心 ${(coreSource.length / 1024).toFixed(0)}KB，worker ${(worker.length / 1024).toFixed(0)}KB → gzip ${(workerB64.length / 1024).toFixed(0)}KB base64）`,
)
