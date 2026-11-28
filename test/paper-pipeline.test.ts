import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { Context } from '@deepseek-ai/cordis'
import { runPaperTranslation, readResult } from '../src/paper/tasks.js'
import { writeConfig, DEFAULT_CONFIG } from '../src/paper/config.js'

const FORMULA = '$$ E = mc^2 $$'

/**
 * 端到端跑一遍真实流水线，但把 PaddleOCR 换成本地假服务、把模型换成本地桩。
 *
 * 这样不需要任何真实 token 或外网，就能证明「提交 → 轮询 → 取结果 → 块级翻译 →
 * 落盘 → 读回」这条链路真的串上了；单测只能证明各段自己没问题，串不串得上得靠这个。
 *
 * 假服务实现的是 Paddle v2 的真实契约（字段名照抄，见 src/paper/paddle.ts 的注释）。
 */
async function withFakePaddle(
  run: (baseUrl: string, hits: string[]) => Promise<void>,
): Promise<void> {
  const hits: string[] = []
  const server = createServer((request, response) => {
    const url = request.url ?? ''
    hits.push(`${request.method ?? ''} ${url}`)
    const json = (body: unknown) => {
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify(body))
    }
    // 1) 提交：吃掉 multipart 的 body，回一个 jobId
    if (request.method === 'POST' && url.startsWith('/api/v2/ocr/jobs')) {
      request.resume()
      request.on('end', () => json({ errorCode: 0, data: { jobId: 'fake-job-1' } }))
      return
    }
    // 2) 轮询：第一次 running，之后 done 并给出结果地址
    if (request.method === 'GET' && url.startsWith('/api/v2/ocr/jobs/')) {
      json({
        errorCode: 0,
        data: {
          jobId: 'fake-job-1',
          state: 'done',
          extractProgress: { totalPages: 1, extractedPages: 1 },
          resultUrl: { jsonUrl: `${baseUrl}/result.json` },
        },
      })
      return
    }
    // 3) 结果
    if (url === '/result.json') {
      json({
        dataInfo: {
          numPages: 1,
          pages: [
            {
              parsing_res_list: [
                { type: 'text', sub_type: 'title', text: 'On Things' },
                { type: 'formula', sub_type: 'display_formula', text: FORMULA },
                { type: 'text', sub_type: 'text', text: 'This paper studies things.' },
              ],
            },
          ],
        },
      })
      return
    }
    response.writeHead(404)
    response.end('{}')
  })
  const baseUrl = await new Promise<string>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address !== null ? address.port : 0
      resolve(`http://127.0.0.1:${String(port)}`)
    })
  })
  try {
    await run(baseUrl, hits)
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
}

test('端到端：假 Paddle + 桩模型，整条流水线跑通且公式原样保留', async () => {
  await withFakePaddle(async (baseUrl, hits) => {
    const root = await mkdtemp(join(tmpdir(), 'paper-e2e-'))
    const env = { DSH_MATHMODEL_DATA_DIR: join(root, 'data') } as NodeJS.ProcessEnv
    const home = join(root, 'home')
    try {
      const pdf = join(root, 'paper.pdf')
      await writeFile(pdf, '%PDF-1.4 fake')

      await writeConfig(
        { ...DEFAULT_CONFIG, paddleToken: 'tk', paddleBaseUrl: baseUrl, blockBatchSize: 12, translateConcurrency: 1 },
        home,
        env,
      )

      // 桩模型：只翻文字段，返回与输入等长的数组
      const prompts: string[] = []
      const ctx = {
        get: (name: string) =>
          name === 'llm'
            ? {
              stream: (options: { messages: Array<{ content: Array<{ text: string }> }> }) => {
                const user = options.messages[0]?.content[0]?.text ?? ''
                prompts.push(user)
                const count = (JSON.parse(/```json\n([\s\S]*?)\n```/.exec(user)?.[1] ?? '[]') as string[]).length
                return (async function* () {
                  yield { type: 'text-delta', text: JSON.stringify(Array.from({ length: count }, (_, i) => `译文${String(i)}`)) }
                  yield { type: 'finish', reason: { kind: 'stop' } }
                })()
              },
            }
            : undefined,
      } as unknown as Context

      const task = await runPaperTranslation({
        ctx,
        path: pdf,
        home,
        env,
        currentModel: () => ({ provider: 'p', model: 'm' }),
      })

      // 三个接口都真的被调到了
      assert.ok(hits.some((hit) => hit.startsWith('POST /api/v2/ocr/jobs')), '没有提交 OCR 任务')
      assert.ok(hits.some((hit) => hit.startsWith('GET /api/v2/ocr/jobs/')), '没有轮询 OCR 任务')
      assert.ok(hits.includes('GET /result.json'), '没有下载 OCR 结果')

      assert.equal(task.stage, 'done', `流水线没有跑完：${String(task.message)}`)
      assert.equal(task.stats?.formulas, 1)
      assert.equal(task.stats?.translated, 2, '两段文字被翻译')

      // 结果落盘并能读回
      const result = await readResult(home, env, task.id)
      assert.ok(result !== null)
      const blocks = result.pages[0]?.blocks ?? []
      const formula = blocks.find((block) => block.kind === 'formula')
      assert.ok(formula !== undefined && formula.kind === 'formula')
      assert.equal(formula.latex, FORMULA, '公式必须一字不差')
      const texts = blocks.filter((block) => block.kind === 'text')
      assert.equal(texts.length, 2)
      for (const block of texts) {
        if (block.kind !== 'text') continue
        assert.match(block.translated, /^译文/)
      }

      // 关键：公式没有进提示词
      assert.ok(prompts.length > 0)
      for (const prompt of prompts) assert.ok(!prompt.includes('mc^2'), '公式不该出现在提示词里')

      // raw 配置文件里也没有泄漏成明文 token 以外的意外内容
      const configRaw = await readFile(join(env.DSH_MATHMODEL_DATA_DIR ?? '', 'paper-translate.json'), 'utf8')
      assert.ok(configRaw.includes('paddleToken'))
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
