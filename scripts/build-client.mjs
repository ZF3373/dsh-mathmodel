// 把 client/*.tsx|ts 的编译产物包成 dsh 客户端模块系统的 lazy-CJS factory。
//
// 协议（@deepseek-ai/dsh-client-modules）：lib/client.js 必须是单文件脚本，
// 向 window.__ModuleLoader__.load 登记包名与 factory(require)；factory 体是
// CJS 模块外壳，外部依赖（react 等）经 require 向页面基座模块表解析。
// 仓库外没有官方 clientBundle tsdown 预设可用，所以这里手工复刻同一格式
// （对照 dsh-client-ui-plugin-manager/lib/client.js 的产物）。
//
// 本地模块（./remote.js、./pdf-reader.js、./pdfjs-asset.js）不打成外部依赖，
// 而是按依赖顺序内联成几个 IIFE，由 __localRequire 按 id 分派。内联顺序在这里
// 写死：项目只有这么几个模块，写死比实现一个图遍历更不容易出错；新增模块时
// 同时改 LOCAL_MODULES 即可（顺序要求：被依赖者在前）。
//
// 用法：node scripts/build-client.mjs [--allow-missing-types]
// --allow-missing-types 用于冷装环境（prepare）：react 的类型缺失时 tsc
// 报类型错误但 emit 仍然有效，脚本只要求产物存在且格式正确。
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const buildDir = join(root, '.client-build')
const outFile = join(root, 'lib', 'client.js')
const PACKAGE_ID = 'dsh-mathmodel'

/** 内联的本地模块，按依赖顺序：被依赖者排前面。 */
const LOCAL_MODULES = ['remote.js', 'pdfjs-asset.js', 'pdf-reader.js', 'format.js', 'paper-panel.js', 'translate-library.js', 'flow-model.js', 'flow-editor.js', 'panel.js']
/** factory 的出口模块。 */
const ENTRY = 'panel.js'

const allowMissingTypes = process.argv.includes('--allow-missing-types')

rmSync(buildDir, { recursive: true, force: true })
// 冷装环境没有 react 类型：--allow-missing-types 连类型检查一起跳过（emit 不受影响）。
const tscArgs = allowMissingTypes ? ['tsc', '-p', 'tsconfig.client.json', '--noCheck'] : ['tsc', '-p', 'tsconfig.client.json']
const result = spawnSync('npx', tscArgs, { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' })
for (const name of LOCAL_MODULES) {
  const path = join(buildDir, name)
  if (!existsSync(path)) {
    console.error(`build-client: tsc 未产出 .client-build/${name}`)
    process.exit(1)
  }
}
if (result.status !== 0 && !allowMissingTypes) {
  console.error('build-client: tsc 报错（冷装请用 --allow-missing-types，开发期请先 pnpm install 装 react 类型）')
  process.exit(result.status ?? 1)
}

/**
 * 把一个编译后的 CJS 模块体包成 IIFE，返回 `exports`。
 * 模块内部对本地模块的 require('./x.js') 会经由 __localRequire 换成已内联的那份。
 */
function wrapModule(name) {
  const id = `./${name}`
  const body = readFileSync(join(buildDir, name), 'utf8')
    .trimEnd()
    // 编译产物里对本地模块的引用一律改写成本地分派器，避免 require 到不存在的文件。
    .replaceAll('require("./remote.js")', '__localRequire("./remote.js")')
    .replaceAll('require("./pdf-reader.js")', '__localRequire("./pdf-reader.js")')
    .replaceAll('require("./paper-panel.js")', '__localRequire("./paper-panel.js")')
    .replaceAll('require("./pdfjs-asset.js")', '__localRequire("./pdfjs-asset.js")')
    .replaceAll('require("./format.js")', '__localRequire("./format.js")')
    .replaceAll('require("./translate-library.js")', '__localRequire("./translate-library.js")')
    .replaceAll('require("./flow-model.js")', '__localRequire("./flow-model.js")')
    .replaceAll('require("./flow-editor.js")', '__localRequire("./flow-editor.js")')
  return [
    `const __mod_${name.replace(/[^a-zA-Z0-9]/g, '_')}=(()=>{`,
    'var module={exports:{}};var exports=module.exports;',
    'Object.defineProperty(exports,Symbol.toStringTag,{value:`Module`});',
    body,
    '\nreturn module.exports})()',
    `__registry[${JSON.stringify(id)}]=__mod_${name.replace(/[^a-zA-Z0-9]/g, '_')}`,
  ].join('\n')
}

const banner = [
  '// 由 scripts/build-client.mjs 生成，勿手改；源码在 client/ 下的 .ts/.tsx。',
  '// dsh 客户端模块系统 lazy-CJS factory：运行时只登记 factory，物化时才执行模块体。',
  `window.__ModuleLoader__.load({id:\`${PACKAGE_ID}\`,factory:require=>{`,
].join('\n')

const parts = [
  // 本地模块登记表：先建好，后面每个模块体执行时按 id 取依赖。
  'const __registry={}',
  'const __localRequire=(id)=>__registry[id]===undefined?require(id):__registry[id]',
]
for (const name of LOCAL_MODULES) parts.push(wrapModule(name))
parts.push(`return __registry[${JSON.stringify(`./${ENTRY}`)}]`)

const footer = '\n}});\n'

mkdirSync(dirname(outFile), { recursive: true })
writeFileSync(outFile, `${banner}\n${parts.join('\n')}${footer}`)
// 宿主按 <script> 解析本文件：语法错误 = factory 不登记 = 侧栏没有面板入口，且没有任何可见报错。
const checked = spawnSync(process.execPath, ['--check', outFile], { stdio: 'inherit' })
if (checked.status !== 0) {
  console.error('build-client: lib/client.js 语法不合法，宿主无法加载面板')
  process.exit(checked.status ?? 1)
}
rmSync(buildDir, { recursive: true, force: true })
console.log(`build-client: 已写出 ${outFile}（${PACKAGE_ID}，${readFileSync(outFile, 'utf8').length} 字节）`)
