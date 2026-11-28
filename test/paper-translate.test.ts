import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Context } from '@deepseek-ai/cordis'
import { parseResult, PaddleError } from '../src/paper/paddle.js'
import {
  buildSystemPrompt,
  buildUserPrompt,
  parseTranslatedArray,
  translatePages,
} from '../src/paper/translate.js'
import { DEFAULT_CONFIG } from '../src/paper/config.js'

const FORMULA = '$$ \\lambda^{(*)} = \\underset{\\lambda\\in\\Lambda}{argmin}\\;\\mathbb{E}_{x\\sim\\mathcal{G}}[\\mathcal{L}] $$'

/** 造一个假的宿主 ctx：llm.stream 依次吐出给定文本。 */
function fakeCtx(replies: string[]): { ctx: Context; calls: Array<{ system?: string; user: string }> } {
  const calls: Array<{ system?: string; user: string }> = []
  let index = 0
  const llm = {
    stream(options: {
      system?: string
      messages: Array<{ content: Array<{ text: string }> }>
    }) {
      const user = options.messages[0]?.content[0]?.text ?? ''
      calls.push({ ...(options.system === undefined ? {} : { system: options.system }), user })
      const reply = replies[index] ?? '[]'
      index += 1
      return (async function* () {
        yield { type: 'text-delta', text: reply }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    },
  }
  const ctx = { get: (name: string) => (name === 'llm' ? llm : undefined) } as unknown as Context
  return { ctx, calls }
}

test('translatePages：公式块不送模型、不被改写（这是「公式不乱码」的保证）', async () => {
  // 注意：模型返回的是一整个 JSON 数组的字符串，别在这里再包一层。
  const { ctx, calls } = fakeCtx([JSON.stringify(['这是摘要的译文'])])
  const result = await translatePages(
    [
      {
        page: 1,
        blocks: [
          { kind: 'text', text: 'This is the abstract.', subType: 'text' },
          { kind: 'formula', latex: FORMULA },
        ],
      },
    ],
    { ctx, model: { provider: 'p', model: 'm' }, config: DEFAULT_CONFIG },
  )
  const page = result.pages[0]
  assert.ok(page !== undefined)
  const formula = page.blocks.find((block) => block.kind === 'formula')
  assert.ok(formula !== undefined && formula.kind === 'formula')
  assert.equal(formula.latex, FORMULA, 'LaTeX 必须一字不差')
  assert.equal(formula.untranslated, true)

  const text = page.blocks.find((block) => block.kind === 'text')
  assert.ok(text !== undefined && text.kind === 'text')
  assert.equal(text.translated, '这是摘要的译文')

  // 关键断言：送给模型的内容里不能出现公式
  assert.equal(calls.length, 1)
  assert.ok(!calls[0]?.user.includes('argmin'), '公式不该进入提示词')
  assert.ok(calls[0]?.user.includes('This is the abstract.'))
})

test('translatePages：图块原样保留，不参与翻译', async () => {
  const { ctx, calls } = fakeCtx(['[]'])
  const result = await translatePages(
    [{ page: 1, blocks: [{ kind: 'image', caption: '' }] }],
    { ctx, model: { provider: 'p', model: 'm' }, config: DEFAULT_CONFIG },
  )
  assert.equal(result.pages[0]?.blocks[0]?.kind, 'image')
  assert.equal(calls.length, 0, '只有图时不该调模型')
})

test('translatePages：一批失败不让整篇失败，其余批次照常', async () => {
  let call = 0
  const ctx = {
    get: (name: string) => (name === 'llm'
      ? {
        stream: () => {
          call += 1
          const fail = call === 1
          return (async function* () {
            if (fail) {
              yield { type: 'finish', reason: { kind: 'error', failure: { message: '限流了' } } }
              return
            }
            yield { type: 'text-delta', text: JSON.stringify(['第二段译文']) }
            yield { type: 'finish', reason: { kind: 'stop' } }
          })()
        },
      }
      : undefined),
  } as unknown as Context
  const result = await translatePages(
    [
      { page: 1, blocks: [{ kind: 'text', text: 'first', subType: 'text' }] },
      { page: 2, blocks: [{ kind: 'text', text: 'second', subType: 'text' }] },
    ],
    {
      ctx,
      model: { provider: 'p', model: 'm' },
      // 批大小是「每批多少段」，两段塞得进一批就只会有一次调用——
      // 想验证「分批失败互不影响」就必须把段数撑过批大小，见下一个用例。
      config: { ...DEFAULT_CONFIG, blockBatchSize: 4, translateConcurrency: 1 },
    },
  )
  // 两段落在同一批：第一次调用失败 → 两段都保留原文，但整篇不算崩
  const first = result.pages[0]?.blocks[0]
  assert.ok(first !== undefined && first.kind === 'text')
  assert.equal(first.translated, 'first', '失败时保留原文')
  assert.ok(result.failures.length > 0, '失败要被记录，而不是静默吞掉')
})

test('translatePages：跨多批时，坏的那批不影响好的那批', async () => {
  // 6 段、批大小 2 → 3 批。让第 2 批抛错，验证第 1、3 批照常译出。
  let call = 0
  const ctx = {
    get: (name: string) => (name === 'llm'
      ? {
        stream: () => {
          call += 1
          const index = call
          return (async function* () {
            if (index === 2) {
              yield { type: 'finish', reason: { kind: 'error', failure: { message: '限流' } } }
              return
            }
            yield { type: 'text-delta', text: JSON.stringify([`译文${String(index)}a`, `译文${String(index)}b`]) }
            yield { type: 'finish', reason: { kind: 'stop' } }
          })()
        },
      }
      : undefined),
  } as unknown as Context
  const pages = Array.from({ length: 6 }, (_, index) => ({
    page: index + 1,
    blocks: [{ kind: 'text' as const, text: `s${String(index)}`, subType: 'text' }],
  }))
  const result = await translatePages(pages, {
    ctx,
    model: { provider: 'p', model: 'm' },
    config: { ...DEFAULT_CONFIG, blockBatchSize: 2, translateConcurrency: 1 },
  })
  assert.equal(call, 3, '6 段按 2 一批应当是 3 次调用')
  assert.equal(result.translatedCount, 4, '3 批里 2 批成功、每批 2 段')
  assert.equal(result.failures.length, 1, '只有一批失败')
  // 失败那批保留原文
  const untouched = result.pages.filter((page) => {
    const block = page.blocks[0]
    return block !== undefined && block.kind === 'text' && block.translated === block.source
  })
  assert.equal(untouched.length, 2)
})

test('parseTranslatedArray：能从「解释 + 围栏」里取出数组', () => {
  assert.deepEqual(parseTranslatedArray('好的，以下是译文：\n```json\n["甲","乙"]\n```', 2), ['甲', '乙'])
  assert.deepEqual(parseTranslatedArray('[ "只有裸数组" ]', 1), ['只有裸数组'])
  assert.deepEqual(parseTranslatedArray('{"not":"数组"}', 1), [])
  // 长度超出期望时截断
  assert.deepEqual(parseTranslatedArray('["a","b","c"]', 2), ['a', 'b'])
})

test('buildSystemPrompt：写明公式原样保留、引用不丢，并带上术语表', () => {
  const prompt = buildSystemPrompt({
    ...DEFAULT_CONFIG,
    targetLanguage: 'zh',
    glossary: 'belief space=信念空间',
    instructions: '语气正式',
  })
  assert.match(prompt, /简体中文/)
  assert.match(prompt, /LaTeX/)
  assert.match(prompt, /引用/)
  assert.match(prompt, /belief space= 信念空间/)
  assert.match(prompt, /语气正式/)
  // 英译时目标语言要跟着变
  assert.match(buildSystemPrompt({ ...DEFAULT_CONFIG, targetLanguage: 'en' }), /English/)
})

test('buildUserPrompt：JSON 数组进出，段落数写清楚', () => {
  const prompt = buildUserPrompt(
    [
      { kind: 'text', source: 'one', translated: 'one', subType: 'text' },
      { kind: 'text', source: 'two', translated: 'two', subType: 'text' },
    ],
    '第 3 页',
  )
  assert.match(prompt, /第 3 页/)
  assert.match(prompt, /2 个段落/)
  assert.match(prompt, /"one"/)
})

test('parseResult：解析 Paddle 的块结构，公式取 LaTeX，页眉页脚类保留但空块丢弃', () => {
  const payload = {
    dataInfo: {
      numPages: 1,
      pages: [
        {
          parsing_res_list: [
            { type: 'text', sub_type: 'title', text: 'A Paper' },
            { type: 'formula', sub_type: 'display_formula', text: FORMULA },
            { type: 'text', sub_type: 'text', text: '   ' },
            { type: 'image', sub_type: 'figure', text: '' },
          ],
        },
      ],
    },
  }
  const result = parseResult(payload, 1)
  assert.equal(result.pages.length, 1)
  const blocks = result.pages[0]?.blocks ?? []
  assert.equal(blocks.length, 3, '空文字块被丢弃')
  assert.deepEqual(blocks[0], { kind: 'text', text: 'A Paper', subType: 'title' })
  assert.deepEqual(blocks[1], { kind: 'formula', latex: FORMULA })
  assert.equal(blocks[2]?.kind, 'image')
})

test('parseResult：没有页面数据时报 invalid-response，而不是静默返回空', () => {
  assert.throws(() => parseResult({ dataInfo: { pages: [] } }), (error: unknown) => error instanceof PaddleError && error.code === 'invalid-response')
  assert.throws(() => parseResult(null), (error: unknown) => error instanceof PaddleError && error.code === 'invalid-response')
})

/**
 * 任务生命周期的集成验证：配置在**每次发起时重新读**，所以改了配置下一次就生效；
 * 失败也要落盘成可读的记录，而不是只抛个错就没了。
 *
 * 这里故意不配 token——它在真正联网之前就被拦下，所以这条测试不依赖网络，
 * 但走的是和真实翻译完全相同的建任务 / 写状态 / 收尾路径。
 */
test('runPaperTranslation：读当前配置、失败也落盘成可查看的任务记录', async () => {
  const { mkdtemp, mkdir, writeFile, readFile, rm } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { runPaperTranslation, listTasks, readTask } = await import('../src/paper/tasks.js')
  const { writeConfig, DEFAULT_CONFIG } = await import('../src/paper/config.js')

  const root = await mkdtemp(join(tmpdir(), 'paper-task-'))
  const env = { DSH_MATHMODEL_DATA_DIR: join(root, 'data') } as NodeJS.ProcessEnv
  const home = join(root, 'home')
  try {
    const pdf = join(root, 'paper.pdf')
    await writeFile(pdf, '%PDF-1.4 fake')

    // 没有 token → OCR 在联网前就被拦下，任务应当是 failed 且带可读原因
    await writeConfig({ ...DEFAULT_CONFIG, paddleToken: '' }, home, env)
    const task = await runPaperTranslation({
      ctx: { get: () => undefined } as unknown as Context,
      path: pdf,
      home,
      env,
      currentModel: () => ({ provider: 'p', model: 'm' }),
    })
    assert.equal(task.stage, 'failed')
    assert.match(task.message ?? '', /token/)

    // 记录真的落盘了，重新列出来能拿到
    const listed = await listTasks(home, env)
    assert.equal(listed.length, 1)
    assert.equal(listed[0]?.stage, 'failed')
    assert.equal((await readTask(home, env, task.id))?.id, task.id)

    // 同一份 PDF 再跑一次覆盖同一条记录（id 由路径+大小+mtime 决定），不堆同名任务
    const again = await runPaperTranslation({
      ctx: { get: () => undefined } as unknown as Context,
      path: pdf,
      home,
      env,
      currentModel: () => ({ provider: 'p', model: 'm' }),
    })
    assert.equal(again.id, task.id)
    assert.equal((await listTasks(home, env)).length, 1)

    // 配置文件确实在数据目录里
    const raw = await readFile(join(env.DSH_MATHMODEL_DATA_DIR ?? '', 'paper-translate.json'), 'utf8')
    assert.ok(raw.includes('paddleToken'))
    void mkdir
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

/**
 * 「改了配置就按新配置生效」：同一份 PDF，改完 token 与地址再跑，走的应当是新的分支。
 *
 * 用 127.0.0.1:1（本地必然连不上）当 OCR 地址：既能证明配置被重新读取，
 * 又不依赖外网、不会卡住。
 */
test('runPaperTranslation：改配置后下一次就用新配置', async () => {
  const { mkdtemp, writeFile, rm } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { runPaperTranslation } = await import('../src/paper/tasks.js')
  const { writeConfig, DEFAULT_CONFIG } = await import('../src/paper/config.js')

  const root = await mkdtemp(join(tmpdir(), 'paper-cfg-'))
  const env = { DSH_MATHMODEL_DATA_DIR: join(root, 'data') } as NodeJS.ProcessEnv
  const home = join(root, 'home')
  try {
    const pdf = join(root, 'p.pdf')
    await writeFile(pdf, '%PDF-1.4 fake')
    const ctx = { get: () => undefined } as unknown as Context
    const model = () => ({ provider: 'p', model: 'm' })

    // 第一次：没有 token
    await writeConfig({ ...DEFAULT_CONFIG, paddleToken: '' }, home, env)
    const first = await runPaperTranslation({ ctx, path: pdf, home, env, currentModel: model })
    assert.match(first.message ?? '', /token/)

    // 第二次：有 token，但地址指向一个连不上的本地端口
    await writeConfig(
      { ...DEFAULT_CONFIG, paddleToken: 'fake-token', paddleBaseUrl: 'http://127.0.0.1:1' },
      home,
      env,
    )
    const second = await runPaperTranslation({ ctx, path: pdf, home, env, currentModel: model })
    assert.equal(second.stage, 'failed')
    assert.ok(
      !/还没有配置 PaddleOCR token/.test(second.message ?? ''),
      `仍然在报「没有 token」，说明配置没有被重新读取：${String(second.message)}`,
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
