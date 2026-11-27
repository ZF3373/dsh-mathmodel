import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { Script } from 'node:vm'

// 编译产物在 .test-build/test/ 下，仓库根要多退一级。

/** 客户端模块系统（dsh-client-modules）对第三方包的硬契约。 */
test('client bundle 符合 lazy-CJS factory 格式，外部依赖只在基座模块表内', () => {
  const bundle = readFileSync(new URL('../../lib/client.js', import.meta.url), 'utf8')
  assert.ok(bundle.includes('window.__ModuleLoader__.load({id:`dsh-mathmodel`,factory:require=>{'), 'factory 头部格式不符')
  assert.ok(bundle.trimEnd().endsWith('return __panel\n}});'), 'factory 尾部格式不符')
  // 宿主把本文件当 <script> 解析：括号不配对时 factory 不登记，侧栏面板入口静默消失。
  assert.doesNotThrow(() => new Script(bundle), 'bundle 语法不合法，宿主无法加载')
  assert.ok(bundle.includes('exports.apply'), '缺 exports.apply')
  assert.ok(bundle.includes('exports.inject'), '缺 exports.inject')
  assert.ok(bundle.includes('$mount'), '面板必须挂载 Remote contribution')
  assert.ok(bundle.includes("endpoint('init'"), 'bundle 缺 Remote descriptor')
  // 客户端半侧必须自包含：require 只允许页面基座模块表的键（见 dsh-web-frontend 的 qJ()）。
  const requires = [...bundle.matchAll(/require\("([^"]+)"\)/g)].map((match) => match[1])
  const BASELINE = ['react', 'react/jsx-runtime', 'react-dom', 'react-dom/client', '@deepseek-ai/cordis', 'zod', '@tanstack/react-virtual', '@deepseek-ai/dsh-client-store', '@deepseek-ai/dsh-client-ui-slots', '@deepseek-ai/dsh-client-ui-primitives', '@deepseek-ai/dsh-client-ui-dockkit']
  for (const specifier of requires) {
    assert.ok(BASELINE.includes(specifier), `require("${specifier}") 不在基座模块表，需声明 dsh.client.external 或改用基座依赖`)
  }
  assert.ok(requires.includes('react'), '面板组件需要 react')
  assert.ok(requires.includes('zod'), 'Remote descriptor 需要 zod')
})

test('package.json 声明 dsh.client 与 ./client 导出，files 携带预构建产物', () => {
  const manifest = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'))
  assert.equal(manifest.dsh?.client?.platform, 'web')
  assert.equal(manifest.exports?.['./client'], './lib/client.js')
  assert.ok(manifest.files?.includes('lib/client.js'), 'lib/client.js 必须随包分发（安装期不跑构建）')
  assert.ok(manifest.files?.includes('dist'), 'dist/ 必须随包分发')
  assert.equal(manifest.dsh?.bundle?.patch, './cordis.patch.yml')
  // 面板注册的 slot 契约：main keyed slot 与侧边栏 panellist 同 id。
  assert.ok(bundleHasSlot('main', 'key'))
  assert.ok(bundleHasSlot('sidebar.panellist', 'id'))
})

/**
 * 「装完即用」的硬约束：安装期不能有任何需要授权的构建脚本，
 * 否则从 GitHub 装的人必须先改 pnpm-workspace.yaml 的 allowBuilds 才装得上。
 */
test('安装期不跑构建脚本，产物已入库', () => {
  const manifest = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'))
  for (const hook of ['prepare', 'preinstall', 'postinstall', 'prepublish']) {
    assert.equal(manifest.scripts?.[hook], undefined, `scripts.${hook} 会让安装需要 allowBuilds 授权`)
  }
  const gitignore = readFileSync(new URL('../../.gitignore', import.meta.url), 'utf8')
  const ignored = gitignore.split('\n').map((line) => line.trim()).filter((line) => line.length > 0 && !line.startsWith('#'))
  assert.ok(!ignored.includes('dist/'), 'dist/ 不能忽略，否则 GitHub 安装必须现构建')
  assert.ok(!ignored.includes('lib/') && !ignored.includes('lib'), 'lib/ 不能整体忽略，面板产物要入库')
  assert.ok(existsSync(new URL('../../dist/index.js', import.meta.url)), 'dist/index.js 缺失')
  assert.ok(existsSync(new URL('../../lib/client.js', import.meta.url)), 'lib/client.js 缺失')
})

/** descriptor 覆盖的端点数量随功能增长；这里锁住下限，防止漏登记客户端一侧。 */
test('client descriptor 覆盖全部面板端点', async () => {
  const { MATHMODEL_REMOTE } = await import('../client/remote.js')
  const methods = MATHMODEL_REMOTE.descriptors.map((descriptor: { method: string }) => descriptor.method)
  for (const required of [
    'init', 'probe', 'settings', 'check', 'record', 'glossary', 'library', 'guide',
    'workflowStart', 'workflowStatus', 'workflowApprove',
    'reviewStatus', 'reviewRecord', 'reviewRun', 'reviewFixTasks',
    'ideaBoard', 'generateIdeas', 'refineIdea', 'removeIdea',
    'searchLiterature', 'registerPapers', 'checkNovelty',
    'experimentBoard', 'planExperiments', 'bindExperiment', 'stepExperiment', 'experimentNotes', 'reopenExperiment',
    'translateWorkspace', 'translateContinue', 'figureReplan',
    'readText', 'writeText', 'createFile', 'deleteFile', 'renameFile',
  ]) {
    assert.ok(methods.includes(required), `descriptor 缺端点 ${required}`)
  }
  assert.equal(new Set(methods).size, methods.length, 'descriptor 有重复端点')
})

function bundleHasSlot(name: string, idField: 'key' | 'id'): boolean {
  const bundle = readFileSync(new URL('../../lib/client.js', import.meta.url), 'utf8')
  return bundle.includes(`name: '${name}'`) && bundle.includes(`${idField}: PANEL_ID`)
}
