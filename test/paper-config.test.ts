import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  DEFAULT_CONFIG,
  normalizeConfig,
  readConfig,
  writeConfig,
  resolveModel,
  parseGlossary,
  configPath,
  dataDir,
  BLOCK_BATCH_MAX,
  BLOCK_BATCH_MIN,
} from '../src/paper/config.js'

async function withHome(run: (home: string, env: NodeJS.ProcessEnv) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'paper-config-'))
  const home = join(root, 'home')
  const env = { DSH_MATHMODEL_DATA_DIR: join(root, 'data') } as NodeJS.ProcessEnv
  try {
    await run(home, env)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

test('配置文件落在插件数据目录，读不到时给默认值', async () => {
  await withHome(async (home, env) => {
    assert.equal(configPath(home, env), join(env.DSH_MATHMODEL_DATA_DIR ?? '', 'paper-translate.json'))
    const fresh = await readConfig(home, env)
    assert.deepEqual(fresh, DEFAULT_CONFIG)
    // 没有 DSH_MATHMODEL_DATA_DIR 时退回 ~/.dsh/mathmodel
    assert.ok(dataDir('/home/me', {} as NodeJS.ProcessEnv).endsWith(join('.dsh', 'mathmodel')))
  })
})

test('写配置会落盘，再读回来一致；并且是原子写（不留下临时文件）', async () => {
  await withHome(async (home, env) => {
    const saved = await writeConfig({ ...DEFAULT_CONFIG, paddleToken: 'tk', targetLanguage: 'en' }, home, env)
    assert.equal(saved.paddleToken, 'tk')
    const reloaded = await readConfig(home, env)
    assert.equal(reloaded.paddleToken, 'tk')
    assert.equal(reloaded.targetLanguage, 'en')
    const raw = await readFile(configPath(home, env), 'utf8')
    assert.ok(raw.endsWith('\n'), 'JSON 文件以换行结尾')
    assert.ok(!raw.includes('.tmp'))
  })
})

test('normalizeConfig：坏值逐项回退到默认，不抛错（配置文件用户也可能手改）', () => {
  const config = normalizeConfig({
    paddleToken: 123,
    targetLanguage: 'fr',
    blockBatchSize: 999,
    translateConcurrency: -5,
    paddleBaseUrl: '   ',
    model: undefined,
  })
  assert.equal(config.paddleToken, DEFAULT_CONFIG.paddleToken)
  assert.equal(config.targetLanguage, 'zh')
  assert.equal(config.blockBatchSize, BLOCK_BATCH_MAX)
  assert.equal(config.translateConcurrency, 1)
  assert.equal(config.paddleBaseUrl, DEFAULT_CONFIG.paddleBaseUrl)
  assert.equal(config.model, '')
  // 非对象整体回退
  assert.deepEqual(normalizeConfig(null), DEFAULT_CONFIG)
})

test('normalizeConfig：批量大小被夹在合法区间内', () => {
  assert.equal(normalizeConfig({ blockBatchSize: 1 }).blockBatchSize, BLOCK_BATCH_MIN)
  assert.equal(normalizeConfig({ blockBatchSize: '20' }).blockBatchSize, 20)
  assert.equal(normalizeConfig({ blockBatchSize: 'abc' }).blockBatchSize, DEFAULT_CONFIG.blockBatchSize)
})

test('resolveModel：配置留空时跟随宿主当前模型；填了就用填的', async () => {
  const current = () => ({ provider: 'workbuddy', model: 'deepseek-v4.1-flash' })
  const followed = await resolveModel({ ...DEFAULT_CONFIG }, current)
  assert.deepEqual(followed, { provider: 'workbuddy', model: 'deepseek-v4.1-flash' })

  const explicit = await resolveModel(
    { ...DEFAULT_CONFIG, provider: 'p', model: 'm', reasoningEffort: 'high' },
    current,
  )
  assert.deepEqual(explicit, { provider: 'p', model: 'm', reasoningEffort: 'high' })

  // 宿主也没有模型时要说清楚，而不是拿空 provider 去调
  await assert.rejects(() => resolveModel({ ...DEFAULT_CONFIG }, () => undefined), /没有可用的翻译模型/)
})

test('parseGlossary：一行一条，支持注释与空行，坏行跳过', () => {
  const entries = parseGlossary(
    ['# 注释', 'particle swarm optimization = 粒子群优化', '', 'belief space=信念空间', '没有等号的一行', '=只有右边', 'a='].join('\n'),
  )
  assert.deepEqual(entries, [
    { term: 'particle swarm optimization', translation: '粒子群优化' },
    { term: 'belief space', translation: '信念空间' },
  ])
})
