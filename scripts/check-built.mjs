// 构建产物入库了，就必须有人保证它和 src/ 一致。
// 用法：node scripts/check-built.mjs
// 做法：跑一遍完整构建，然后看 git 里 dist/ 与 lib/ 有没有出现改动。
// 有改动 = 提交里的产物是旧的，装它的人会拿到跑不起来或行为不符的代码。
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const run = (command, args) => spawnSync(command, args, { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' })

const build = run('node', ['scripts/build-all.mjs'])
if (build.status !== 0) {
  console.error('check-built: 构建失败，先修构建再谈产物一致性')
  process.exit(build.status ?? 1)
}

// client/pdfjs-asset.ts 也是生成物（scripts/build-pdfjs.mjs），一并纳入检查：
// 它被 lib/client.js 内联，只查 dist 与 lib 会漏掉「资源换了但没重建」的情况。
const status = spawnSync('git', ['status', '--porcelain', '--', 'dist', 'lib', 'client/pdfjs-asset.ts'], { cwd: root, encoding: 'utf8' })
if (status.status !== 0) {
  console.error('check-built: git status 执行失败（不在 git 仓库里？），无法判定产物新鲜度')
  process.exit(1)
}
const dirty = status.stdout.trim()
if (dirty.length > 0) {
  const untracked = dirty.split('\n').filter((line) => line.startsWith('??'))
  const changed = dirty.split('\n').filter((line) => !line.startsWith('??'))
  if (untracked.length > 0) console.error('check-built: 构建产物还没入库（首次提交产物时 git add dist lib 即可）：\n' + untracked.join('\n'))
  if (changed.length > 0) console.error('check-built: 已提交的产物与源码不一致，请把重新构建的结果一起提交：\n' + changed.join('\n'))
  process.exit(1)
}
console.log('check-built: dist/ 与 lib/client.js 与源码一致')
