import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { MathModelRemote } from '../src/remote/index.js'
import { initProject, readProject } from '../src/project.js'
import { readIdeas, upsertIdeas } from '../src/ideation/state.js'
import { readLibrary } from '../src/library/registry.js'
import { deriveCiteKey, dedupePapers, reconstructAbstract } from '../src/literature/search.js'
import { withTempDir } from './helpers.js'

const OPTIONS = {
  valueMatchDigits: 4, listLimit: 6, maxIssues: 200, untrackedMinDigits: 5, maxReviewRounds: 4, reviewPassScore: 80,
  noveltyRounds: 3, searchLimit: 5, literatureEngine: 'semanticscholar' as const, s2ApiKey: '', reviewEnsemble: 1, reviewReflections: 1,
}
const signal = () => new AbortController().signal

const S2_PAYLOAD = {
  total: 2,
  data: [
    {
      paperId: 'p1',
      title: 'Layer-wise Learning Rates for Transformer Generalization',
      authors: [{ name: 'Ada Smith' }, { name: 'Bob Lee' }],
      venue: 'NeurIPS',
      year: 2024,
      abstract: 'We study per-layer learning rates.',
      citationCount: 42,
      citationStyles: { bibtex: '@inproceedings{smith2024layer, title={Layer-wise...}}' },
      externalIds: { DOI: '10.1234/abcd.5678' },
    },
    {
      paperId: 'p2',
      title: 'Layer-wise Learning Rates for Transformer Generalization',
      authors: [{ name: 'Ada Smith' }],
      venue: 'arXiv',
      year: 2024,
      abstract: null,
      citationCount: 1,
      citationStyles: {},
      externalIds: {},
    },
  ],
}

const OPENALEX_PAYLOAD = {
  results: [
    {
      display_name: 'Grokking Through Compression',
      authorships: [{ author: { display_name: 'Chen Wang' } }, { author: { display_name: 'Yuki Sato' } }],
      publication_year: 2023,
      cited_by_count: 7,
      doi: 'https://doi.org/10.5555/xyz',
      locations: [{ source: { display_name: 'ICLR' } }],
      primary_location: { url: 'https://openalex.org/W1' },
      abstract_inverted_index: { Grokking: [0], emerges: [2], suddenly: [1] },
    },
  ],
}

/** 装一个假的 global.fetch，按 URL 返回不同引擎的响应。 */
function stubFetch(impl: (url: string, init?: { headers?: Record<string, string> }) => { ok: boolean; status: number; json: () => Promise<unknown> }): { urls: string[]; restore: () => void } {
  const original = globalThis.fetch
  const urls: string[] = []
  globalThis.fetch = (async (input: unknown, init?: { headers?: Record<string, string> }) => {
    const url = String(input)
    urls.push(url)
    return impl(url, init)
  }) as unknown as typeof fetch
  return { urls, restore: () => { globalThis.fetch = original } }
}

test('deriveCiteKey 生成稳定可读的 bib 键', () => {
  assert.equal(deriveCiteKey('Layer-wise Learning Rates for Transformers', ['Ada Smith'], 2024), 'smith2024layer')
  assert.equal(deriveCiteKey('The Art of War', ['Sun Tzu'], 1910), 'tzu1910art')
  // 标题全是停用词也不产空键
  assert.match(deriveCiteKey('the a and of', [], 2020), /^anon2020/)
})

test('reconstructAbstract 按倒排索引还原正文', () => {
  assert.equal(reconstructAbstract({ Grokking: [0], suddenly: [1], emerges: [2] }), 'Grokking suddenly emerges')
  assert.equal(reconstructAbstract(null), undefined)
  assert.equal(reconstructAbstract({}), undefined)
})

test('dedupePapers 按归一化标题去重', () => {
  const papers = [
    { key: 'a', title: 'Same Title!', authors: ['X'], year: 2020 },
    { key: 'b', title: 'same  title', authors: ['Y'], year: 2020 },
    { key: 'c', title: 'Other', authors: ['Z'], year: 2021 },
  ]
  assert.deepEqual(dedupePapers(papers).map((paper) => paper.key), ['a', 'c'])
})

test('searchLiterature 走 Semantic Scholar 并标出已在库的键', async () => {
  await withTempDir(async (dir) => {
    await initProject(dir, { kind: 'paper', title: '检索', language: 'zh', engine: 'markdown' }, signal())
    const key = deriveCiteKey(S2_PAYLOAD.data[0].title, ['Ada Smith', 'Bob Lee'], 2024)
    await upsertLibrary(dir, key)
    const { restore } = stubFetch((url) => {
      assert.match(url, /api\.semanticscholar\.org\/graph\/v1\/paper\/search/)
      assert.ok(url.includes('query=layer'))
      return { ok: true, status: 200, json: async () => S2_PAYLOAD }
    })
    try {
      const service = remote(new Context())
      const result = await service.searchLiterature(dir, { query: 'layer wise lr' }, signal()) as {
        papers: Array<{ key: string; title: string; registered: boolean; doi?: string; bibtex?: string; citationCount?: number }>
        engine: string
      }
      assert.equal(result.engine, 'semanticscholar')
      // 同题的第二条被去掉
      assert.equal(result.papers.length, 1)
      assert.equal(result.papers[0].registered, true)
      assert.equal(result.papers[0].doi, '10.1234/abcd.5678')
      assert.equal(result.papers[0].citationCount, 42)
      assert.match(result.papers[0].bibtex ?? '', /smith2024layer/)
    } finally {
      restore()
    }
  })
})

test('searchLiterature 切 OpenAlex 时用错引擎域名会立刻暴露；429 重试后报不可用', async () => {
  await withTempDir(async (dir) => {
    await initProject(dir, { kind: 'paper', title: '切引擎', language: 'zh', engine: 'markdown' }, signal())
    const first = stubFetch((url) => {
      assert.match(url, /api\.openalex\.org\/works/)
      assert.ok(url.includes('per-page=5'))
      return { ok: true, status: 200, json: async () => OPENALEX_PAYLOAD }
    })
    try {
      const result = await remote(new Context()).searchLiterature(dir, { query: 'grokking', engine: 'openalex', limit: 5 }, signal()) as { papers: Array<{ title: string; authors: string[]; venue?: string; abstract?: string; url?: string }> }
      assert.equal(result.papers.length, 1)
      assert.deepEqual(result.papers[0].authors, ['Chen Wang', 'Yuki Sato'])
      assert.equal(result.papers[0].venue, 'ICLR')
      assert.equal(result.papers[0].abstract, 'Grokking suddenly emerges')
      assert.equal(result.papers[0].url, 'https://openalex.org/W1')
    } finally {
      first.restore()
    }

    const busy = stubFetch(() => ({ ok: false, status: 429, json: async () => ({}) }))
    try {
      await assert.rejects(
        remote(new Context()).searchLiterature(dir, { query: 'x', engine: 'openalex' }, signal()),
        (error: unknown) => (error as { code?: string }).code === 'mathmodel/search-unavailable',
      )
    } finally {
      busy.restore()
    }
  })
})

test('宿主没有 fetch 时给出 search-unavailable，而不是崩在调用点', async () => {
  await withTempDir(async (dir) => {
    await initProject(dir, { kind: 'paper', title: '无网络', language: 'zh', engine: 'markdown' }, signal())
    const original = globalThis.fetch
    delete (globalThis as { fetch?: unknown }).fetch
    try {
      await assert.rejects(
        remote(new Context()).searchLiterature(dir, { query: 'x' }, signal()),
        (error: unknown) => (error as { code?: string }).code === 'mathmodel/search-unavailable',
      )
    } finally {
      globalThis.fetch = original
    }
  })
})

test('registerPapers 写进 library/papers.json，字段对齐可被 mma_library 复用', async () => {
  await withTempDir(async (dir) => {
    await initProject(dir, { kind: 'paper', title: '入库', language: 'zh', engine: 'markdown' }, signal())
    const result = await remote(new Context()).registerPapers(dir, [
      { key: 'smith2024layer', title: 'Layer-wise LR', authors: ['Ada Smith'], year: 2024, venue: 'NeurIPS', doi: '10.1234/a', abstract: '摘要', registered: false },
    ], signal()) as { stored: number; keys: string[] }
    assert.deepEqual(result.keys, ['smith2024layer'])
    const project = await readProject(dir, signal())
    const library = await readLibrary(dir, project.dirs.library, signal())
    assert.equal(library.entries[0].title, 'Layer-wise LR')
    assert.equal(library.entries[0].note, '摘要')
    assert.equal(library.entries[0].status, 'unread')
    await assert.rejects(remote(new Context()).registerPapers(dir, [], signal()), (error: unknown) => (error as { code?: string }).code === 'mathmodel/invalid-args')
  })
})

test('checkNovelty 检索到重叠工作后判撞车，写报告并把命中文献入库', async () => {
  await withTempDir(async (dir) => {
    await initProject(dir, { kind: 'paper', title: '新颖性', language: 'zh', engine: 'markdown' }, signal())
    await mkdir(join(dir, 'code'), { recursive: true })
    await writeFile(join(dir, 'code/experiment.py'), 'PASS\n')
    await upsertIdeas(dir, [{ name: 'layer_wise_lr', title: '分层学习率', experiment: '扫三组倍率', interestingness: 7, feasibility: 7, novelty: 8, createdAt: '2026-01-01T00:00:00.000Z' }], undefined, signal())

    const ctx = new Context()
    ctx.reflect.provide('agentDefaultModel', { currentSelection: () => ({ provider: 'p', model: 'novelty-a' }) })
    ctx.reflect.provide('llm', {
      async *stream(options: { messages: Array<{ content: Array<{ text: string }> }> }) {
        const last = options.messages[options.messages.length - 1].content[0].text
        // 第一轮只给检索词；拿到检索结果（正文里出现命中标题）后才下结论
        const text = last.includes('Layer-wise Learning Rates')
          ? 'THOUGHT: 已有工作显著重叠。 Decision made: not novel.'
          : 'THOUGHT: 需要查一下分层学习率。\n\nRESPONSE:\n```json\n{"Query": "layer-wise learning rate"}\n```'
        yield { type: 'text-delta', index: 0, text }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    })
    const fetchStub = stubFetch(() => ({ ok: true, status: 200, json: async () => S2_PAYLOAD }))
    try {
      const result = await remote(ctx).checkNovelty(dir, { name: 'layer_wise_lr' }, signal()) as {
        verdict: { novel: boolean; queries: string[]; evidence: string[]; engine: string }
        report: string
        registered: string[]
      }
      assert.equal(result.verdict.novel, false)
      assert.deepEqual(result.verdict.queries, ['layer-wise learning rate'])
      assert.equal(result.report, 'reports/NOVELTY_REPORT.md')
      assert.equal(result.registered.length, 1)
      const archive = await readIdeas(dir, signal())
      assert.equal(archive.ideas[0].novel, false)
      assert.deepEqual(archive.ideas[0].evidence, result.registered)
      const report = await readFile(join(dir, 'reports/NOVELTY_REPORT.md'), 'utf8')
      assert.match(report, /与已有工作显著重叠/)
      assert.match(report, /Layer-wise Learning Rates/)
    } finally {
      fetchStub.restore()
    }
  })
})

test('checkNovelty 提前判定 novel 时不再发起检索', async () => {
  await withTempDir(async (dir) => {
    await initProject(dir, { kind: 'paper', title: '新颖通过', language: 'zh', engine: 'markdown' }, signal())
    await upsertIdeas(dir, [{ name: 'odd_one', title: '少见方向', experiment: 'E', interestingness: 8, feasibility: 8, novelty: 9, createdAt: '2026-01-01T00:00:00.000Z' }], undefined, signal())
    const ctx = new Context()
    ctx.reflect.provide('agentDefaultModel', { currentSelection: () => ({ provider: 'p', model: 'novelty-b' }) })
    ctx.reflect.provide('llm', {
      async *stream() {
        yield { type: 'text-delta', index: 0, text: 'THOUGHT: 充分检索后没有发现显著重叠。 Decision made: novel.' }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    })
    const stub = stubFetch(() => { throw new Error('不该发起检索') })
    try {
      const result = await remote(ctx).checkNovelty(dir, { name: 'odd_one' }, signal()) as { verdict: { novel: boolean; queries: string[] } }
      assert.equal(result.verdict.novel, true)
      assert.deepEqual(result.verdict.queries, [])
      assert.equal((await readIdeas(dir, signal())).ideas[0].novel, true)
    } finally {
      stub.restore()
    }
  })
})

test('checkNovelty 想法不存在时报 invalid-args', async () => {
  await withTempDir(async (dir) => {
    await initProject(dir, { kind: 'paper', title: '缺失想法', language: 'zh', engine: 'markdown' }, signal())
    await assert.rejects(
      remote(new Context()).checkNovelty(dir, { name: 'nope' }, signal()),
      (error: unknown) => (error as { code?: string }).code === 'mathmodel/invalid-args',
    )
  })
})

async function upsertLibrary(dir: string, key: string): Promise<void> {
  const project = await readProject(dir, signal())
  const { upsertLibraryEntries } = await import('../src/library/registry.js')
  await upsertLibraryEntries(dir, project.dirs.library, [{ key, title: 'Layer-wise Learning Rates for Transformers', authors: ['Ada Smith'], year: 2024 }], () => new Date().toISOString(), signal())
}

function remote(ctx: Context): MathModelRemote {
  return new MathModelRemote(ctx, { tools: {}, options: OPTIONS, guidesDir: fileURLToPath(new URL('../../guides/', import.meta.url)) })
}
