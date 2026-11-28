// 一条命令跑完三段构建：服务端 TS → 客户端 TS → 面板 bundle。
// package.json 的 build 与 check-built 都调它，避免两处命令各写一份、慢慢跑偏。
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx'

const steps = [
  [npx, ['tsc', '-p', 'tsconfig.build.json']],
  // pdf.js 资源（核心 + gzip 后的 worker）也是生成物：client/pdfjs-asset.ts。
  // 它入库、又被 lib/client.js 内联，必须在打包前刷新，否则改了 pdfjs 版本却用着旧资源。
  ['node', ['scripts/build-pdfjs.mjs']],
  [npx, ['tsc', '-p', 'tsconfig.client.json']],
  ['node', ['scripts/build-client.mjs']],
]

for (const [command, args] of steps) {
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' })
  if (result.status !== 0) {
    console.error(`build-all: ${command} ${args.join(' ')} 失败（exit ${String(result.status)}）`)
    process.exit(result.status ?? 1)
  }
}
console.log('build-all: dist/ 与 lib/client.js 已就绪')
