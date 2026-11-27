// 把 client/panel.tsx 的编译产物包成 dsh 客户端模块系统的 lazy-CJS factory。
//
// 协议（@deepseek-ai/dsh-client-modules）：lib/client.js 必须是单文件脚本，
// 向 window.__ModuleLoader__.load 登记包名与 factory(require)；factory 体是
// CJS 模块外壳，外部依赖（react 等）经 require 向页面基座模块表解析。
// 仓库外没有官方 clientBundle tsdown 预设可用，所以这里手工复刻同一格式
// （对照 dsh-client-ui-plugin-manager/lib/client.js 的产物）。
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

const allowMissingTypes = process.argv.includes('--allow-missing-types')

rmSync(buildDir, { recursive: true, force: true })
// 冷装环境没有 react 类型：--allow-missing-types 连类型检查一起跳过（emit 不受影响）。
const tscArgs = allowMissingTypes ? ['tsc', '-p', 'tsconfig.client.json', '--noCheck'] : ['tsc', '-p', 'tsconfig.client.json']
const result = spawnSync('npx', tscArgs, { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' })
const remotePath = join(buildDir, 'remote.js')
const compiled = join(buildDir, 'panel.js')
if (!existsSync(remotePath) || !existsSync(compiled)) {
  console.error('build-client: tsc 未产出 .client-build/remote.js 或 .client-build/panel.js')
  process.exit(1)
}
if (result.status !== 0 && !allowMissingTypes) {
  console.error('build-client: tsc 报错（冷装请用 --allow-missing-types，开发期请先 pnpm install 装 react 类型）')
  process.exit(result.status ?? 1)
}

const remoteBody = readFileSync(remotePath, 'utf8').trimEnd()
const panelBody = readFileSync(compiled, 'utf8').trimEnd().replace('require("./remote.js")', '__remote')
const banner = [
  '// 由 scripts/build-client.mjs 生成，勿手改；源码在 client/panel.tsx 与 client/remote.ts。',
  '// dsh 客户端模块系统 lazy-CJS factory：运行时只登记 factory，物化时才执行模块体。',
  `window.__ModuleLoader__.load({id:\`${PACKAGE_ID}\`,factory:require=>{`,
].join('\n')
const body = [
  `const __remote=(()=>{var module={exports:{}};var exports=module.exports;Object.defineProperty(exports,Symbol.toStringTag,{value:\`Module\`});${remoteBody}\nreturn module.exports})()`,
  `const __localRequire=(id)=>id==='./remote.js'?__remote:require(id)`,
  `const __panel=(()=>{var module={exports:{}};var exports=module.exports;Object.defineProperty(exports,Symbol.toStringTag,{value:\`Module\`});const require=__localRequire;${panelBody}\nreturn module.exports})()`,
  'return __panel',
].join('\n')
const footer = '\n}});\n'

mkdirSync(dirname(outFile), { recursive: true })
writeFileSync(outFile, `${banner}\n${body}${footer}`)
// 宿主按 <script> 解析本文件：语法错误 = factory 不登记 = 侧栏没有面板入口，且没有任何可见报错。
const checked = spawnSync(process.execPath, ['--check', outFile], { stdio: 'inherit' })
if (checked.status !== 0) {
  console.error('build-client: lib/client.js 语法不合法，宿主无法加载面板')
  process.exit(checked.status ?? 1)
}
rmSync(buildDir, { recursive: true, force: true })
console.log(`build-client: 已写出 ${outFile}（${PACKAGE_ID}，${body.length} 字节模块体）`)
