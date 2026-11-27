import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { listRetainPdfLibrary, readRetainPdfFile, readRetainPdfParagraphs, resolveRetainPdfFile } from '../src/retainpdf.js'

/** 造一个最小的 RetainPDF 数据目录：<root>/jobs/<job>/rendered/<name>-translated.pdf。 */
async function makeVault(): Promise<{ root: string; home: string; cleanup: () => Promise<void> }> {
  const root = await mkdtemp(join(tmpdir(), 'retainpdf-'))
  const home = join(root, 'home')
  const data = join(root, 'data')
  await mkdir(join(data, 'jobs', '20260101000000-aaaaaa', 'rendered'), { recursive: true })
  await mkdir(join(data, 'jobs', '20260101000000-aaaaaa', 'source'), { recursive: true })
  await mkdir(join(data, 'jobs', '20260101000001-bbbbbb', 'rendered'), { recursive: true })
  await mkdir(join(data, 'jobs', '20260101000002-cccccc', 'rendered'), { recursive: true })
  await mkdir(home, { recursive: true })
  // 有原文的作业
  await writeFile(join(data, 'jobs', '20260101000000-aaaaaa', 'source', 'paper one.pdf'), '%PDF-1.4 source')
  await writeFile(join(data, 'jobs', '20260101000000-aaaaaa', 'rendered', 'paper one-translated.pdf'), '%PDF-1.4 translated')
  // 复用 OCR：自己 source/ 为空，靠 pipeline_summary 指回别的作业
  await writeFile(join(data, 'jobs', '20260101000001-bbbbbb', 'rendered', 'paper two-translated.pdf'), '%PDF-1.4 two')
  await mkdir(join(data, 'jobs', '20260101000001-bbbbbb', 'artifacts'), { recursive: true })
  await writeFile(
    join(data, 'jobs', '20260101000001-bbbbbb', 'artifacts', 'pipeline_summary.json'),
    JSON.stringify({ source_pdf: join(data, 'jobs', '20260101000000-aaaaaa', 'source', 'paper one.pdf') }),
  )
  // 0 字节的译文是渲染失败半成品，应当被跳过
  await writeFile(join(data, 'jobs', '20260101000002-cccccc', 'rendered', 'half-translated.pdf'), '')
  // 没有译文的作业目录也不该炸
  await mkdir(join(data, 'jobs', '20260101000003-dddddd'), { recursive: true })
  return {
    root: data,
    home,
    cleanup: async () => {
      await rm(root, { recursive: true, force: true })
    },
  }
}

test('listRetainPdfLibrary：显式目录优先，只列有译文的作业', async () => {
  const vault = await makeVault()
  try {
    const library = await listRetainPdfLibrary({ dataDir: vault.root, home: vault.home, defaults: [] })
    assert.equal(library.dataDir, vault.root)
    const ids = library.pages.map((page) => page.jobId).sort()
    assert.deepEqual(ids, ['20260101000000-aaaaaa', '20260101000001-bbbbbb'])
    // 0 字节译文不算一本
    assert.ok(!ids.includes('20260101000002-cccccc'))
    assert.equal(library.jobCount, 4, 'jobCount 数的是作业目录数，不是译文数')
  } finally {
    await vault.cleanup()
  }
})

test('listRetainPdfLibrary：书名从 -translated.pdf 反推，原文靠 pipeline_summary 接回', async () => {
  const vault = await makeVault()
  try {
    const library = await listRetainPdfLibrary({ dataDir: vault.root, home: vault.home, defaults: [] })
    const byId = new Map(library.pages.map((page) => [page.jobId, page]))
    const own = byId.get('20260101000000-aaaaaa')
    assert.equal(own?.title, 'paper one')
    assert.ok(own?.sourcePath?.endsWith('paper one.pdf'))
    // 自己 source/ 为空时，靠 artifacts/pipeline_summary.json 里的 source_pdf 找回原文
    const reused = byId.get('20260101000001-bbbbbb')
    assert.equal(reused?.title, 'paper two')
    assert.ok(reused?.sourcePath?.endsWith('paper one.pdf'), `pipeline_summary 未生效：${String(reused?.sourcePath)}`)
    assert.ok((own?.bytes ?? 0) > 0)
    assert.match(own?.modifiedAt ?? '', /^\d{4}-\d{2}-\d{2}T/)
  } finally {
    await vault.cleanup()
  }
})

test('listRetainPdfLibrary：没有数据目录时返回 not-found 并带上找过的位置', async () => {
  const root = await mkdtemp(join(tmpdir(), 'retainpdf-empty-'))
  try {
    // defaults: [] 把生产用的默认位置关掉，否则本机装了 RetainPDF 就会真的找到它。
    const library = await listRetainPdfLibrary({ home: join(root, 'nohome'), defaults: [] })
    assert.equal(library.dataDir, null)
    assert.deepEqual(library.pages, [])
    // 生产默认下必须把找过的位置报出来（面板要列给用户排查），
    // 所以这里不用空 defaults，而是确认默认列表本身非空。
    const production = await listRetainPdfLibrary({ home: join(root, 'nohome') })
    if (production.dataDir === null) {
      assert.ok(production.searched.length > 0, '没找到时必须报告找过哪些位置')
    } else {
      // 本机确实装了 RetainPDF：这也说明探测生效了。
      assert.ok(production.searched.includes(production.dataDir))
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('listRetainPdfLibrary：从 run/backend.json 读桌面版数据目录，并剥掉 Windows 长路径前缀', async () => {
  const vault = await makeVault()
  try {
    await mkdir(join(vault.home, '.retainpdf', 'run'), { recursive: true })
    const longPath = process.platform === 'win32' ? `\\\\?\\${vault.root}` : vault.root
    await writeFile(
      join(vault.home, '.retainpdf', 'run', 'backend.json'),
      JSON.stringify({ api_base: 'http://127.0.0.1:41000', data_dir: longPath }),
    )
    const library = await listRetainPdfLibrary({ home: vault.home, defaults: [] })
    assert.equal(library.dataDir, vault.root, '长路径前缀必须先剥掉')
    assert.equal(library.pages.length, 2)
  } finally {
    await vault.cleanup()
  }
})

test('resolveRetainPdfFile：只放行 jobs/<id>/(rendered|source)/*.pdf', async () => {
  const vault = await makeVault()
  try {
    const good = join(vault.root, 'jobs', '20260101000000-aaaaaa', 'rendered', 'paper one-translated.pdf')
    const resolved = await resolveRetainPdfFile({ dataDir: vault.root, home: vault.home, defaults: [] }, good)
    assert.equal(resolved.kind, 'translated')

    const evil = [
      // 数据目录之外
      join(dirname(vault.root), 'secret.pdf'),
      // 数据目录之内但不在允许的层级
      join(vault.root, 'jobs', '20260101000000-aaaaaa', 'artifacts', 'pipeline_summary.json'),
      join(vault.root, 'db', 'jobs.db'),
      // 目录穿越
      join(vault.root, 'jobs', '..', '..', 'etc', 'passwd.pdf'),
      // 不是 PDF
      join(vault.root, 'jobs', '20260101000000-aaaaaa', 'rendered', 'note.txt'),
    ]
    for (const path of evil) {
      await assert.rejects(
        () => resolveRetainPdfFile({ dataDir: vault.root, home: vault.home, defaults: [] }, path),
        `应当拒绝：${path}`,
      )
    }
    // 空路径与 NUL
    for (const path of ['', '   ', `${good}\0`]) {
      await assert.rejects(() => resolveRetainPdfFile({ dataDir: vault.root, home: vault.home, defaults: [] }, path))
    }
  } finally {
    await vault.cleanup()
  }
})

test('readRetainPdfFile：读出的是原始字节', async () => {
  const vault = await makeVault()
  try {
    const path = join(vault.root, 'jobs', '20260101000000-aaaaaa', 'rendered', 'paper one-translated.pdf')
    const file = await readRetainPdfFile({ dataDir: vault.root, home: vault.home, defaults: [] }, path)
    assert.equal(Buffer.from(file.bytes).toString('utf8'), '%PDF-1.4 translated')
    assert.match(file.name, /20260101000000-aaaaaa\/paper one-translated\.pdf$/)
  } finally {
    await vault.cleanup()
  }
})

test('没有数据目录时读文件报 RETAINPDF_NOT_FOUND', async () => {
  const root = await mkdtemp(join(tmpdir(), 'retainpdf-none-'))
  try {
    await assert.rejects(
      () => readRetainPdfFile({ home: join(root, 'nohome'), defaults: [] }, join(root, 'x.pdf')),
      (error: unknown) => {
        const failure = error as { code?: string; details?: { code?: string } }
        assert.equal(failure.details?.code, 'RETAINPDF_NOT_FOUND')
        return true
      },
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
// ── 段落级双语对照 ──────────────────────────────────────────────────────────

/** 给一个作业写逐页译文 JSON；blocks 就是 RetainPDF 的 block 数组。 */
async function writePage(
  vault: { root: string },
  jobId: string,
  page: number,
  blocks: unknown[],
  provider = 'deepseek',
): Promise<void> {
  const dir = join(vault.root, 'jobs', jobId, 'translated')
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, `page-${String(page).padStart(3, '0')}-${provider}.json`), JSON.stringify(blocks))
}

function block(input: Record<string, unknown>): Record<string, unknown> {
  return { source_text: '', translated_text: '', block_type: 'text', layout_role: 'paragraph', ...input }
}

test('readRetainPdfParagraphs：逐页读出双语块，按 reading_order 排序', async () => {
  const vault = await makeVault()
  const jobId = '20260101000000-aaaaaa'
  try {
    await writePage(vault, jobId, 1, [
      block({ reading_order: 2, source_text: 'second', translated_text: '第二' }),
      block({ reading_order: 1, source_text: 'first', translated_text: '第一', layout_role: 'title', block_class: 'title' }),
    ])
    await writePage(vault, jobId, 2, [block({ reading_order: 1, source_text: 'third', translated_text: '第三' })])

    const path = join(vault.root, 'jobs', jobId, 'rendered', 'paper one-translated.pdf')
    const doc = await readRetainPdfParagraphs({ dataDir: vault.root, home: vault.home, defaults: [] }, path)
    assert.equal(doc.jobId, jobId)
    assert.deepEqual(doc.pages.map((page) => page.page), [1, 2], '页码就是文件名里的序号')
    assert.deepEqual(
      doc.pages[0]?.blocks.map((item) => item.translated),
      ['第一', '第二'],
      'reading_order 小的排前面，否则标题会跑到正文后面',
    )
    assert.equal(doc.pages[0]?.blocks[0]?.role, 'title')
    assert.equal(doc.blockCount, 3)
    assert.equal(doc.truncated, false)
  } finally {
    await vault.cleanup()
  }
})

test('readRetainPdfParagraphs：页码按数字排，page-10 不能排到 page-2 前面', async () => {
  const vault = await makeVault()
  const jobId = '20260101000000-aaaaaa'
  try {
    // 故意先写第 10 页，readdir 顺序不可靠
    await writePage(vault, jobId, 10, [block({ source_text: 'ten', translated_text: '第十' })])
    await writePage(vault, jobId, 2, [block({ source_text: 'two', translated_text: '第二' })])

    const path = join(vault.root, 'jobs', jobId, 'rendered', 'paper one-translated.pdf')
    const doc = await readRetainPdfParagraphs({ dataDir: vault.root, home: vault.home, defaults: [] }, path)
    assert.deepEqual(doc.pages.map((page) => page.page), [2, 10])
  } finally {
    await vault.cleanup()
  }
})

test('readRetainPdfParagraphs：公式块标 kept 而且只显示一份', async () => {
  const vault = await makeVault()
  const jobId = '20260101000000-aaaaaa'
  try {
    await writePage(vault, jobId, 1, [
      block({ source_text: '$$v=w v$$', translated_text: '', block_type: 'formula', layout_role: 'unknown' }),
      block({ source_text: 'kept as is', translated_text: 'keep me', final_status: 'kept_origin' }),
      block({ source_text: 'normal', translated_text: '正常' }),
    ])
    const path = join(vault.root, 'jobs', jobId, 'rendered', 'paper one-translated.pdf')
    const doc = await readRetainPdfParagraphs({ dataDir: vault.root, home: vault.home, defaults: [] }, path)
    const blocks = doc.pages[0]?.blocks ?? []
    assert.equal(blocks[0]?.role, 'formula')
    assert.equal(blocks[0]?.kept, true, '没有译文=本来就不翻译，面板只显示原文')
    assert.equal(blocks[1]?.kept, true, 'kept_origin 同样只显示一份')
    assert.equal(blocks[2]?.kept, false)
  } finally {
    await vault.cleanup()
  }
})

test('readRetainPdfParagraphs：空块与坏 JSON 被跳过，不让整本书打不开', async () => {
  const vault = await makeVault()
  const jobId = '20260101000000-aaaaaa'
  try {
    await writePage(vault, jobId, 1, [
      block({ source_text: '   ', translated_text: '  ' }),
      block({ source_text: 'kept', translated_text: '留下' }),
    ])
    // 第 2 页文件坏掉
    const dir = join(vault.root, 'jobs', jobId, 'translated')
    await writeFile(join(dir, 'page-002-deepseek.json'), '{ not json')
    await writePage(vault, jobId, 3, [block({ source_text: 'three', translated_text: '第三' })])

    const path = join(vault.root, 'jobs', jobId, 'rendered', 'paper one-translated.pdf')
    const doc = await readRetainPdfParagraphs({ dataDir: vault.root, home: vault.home, defaults: [] }, path)
    assert.deepEqual(doc.pages.map((page) => page.page), [1, 3], '坏掉的那页跳过，其他页照常')
    assert.equal(doc.blockCount, 2)
  } finally {
    await vault.cleanup()
  }
})

test('readRetainPdfParagraphs：没有逐页译文时报 RETAINPDF_NO_BLOCKS', async () => {
  const vault = await makeVault()
  try {
    const path = join(vault.root, 'jobs', '20260101000001-bbbbbb', 'rendered', 'paper two-translated.pdf')
    await assert.rejects(
      () => readRetainPdfParagraphs({ dataDir: vault.root, home: vault.home, defaults: [] }, path),
      (error: unknown) => {
        const failure = error as { details?: { code?: string } }
        assert.equal(failure.details?.code, 'RETAINPDF_NO_BLOCKS')
        return true
      },
    )
  } finally {
    await vault.cleanup()
  }
})

test('readRetainPdfParagraphs：路径白名单同样生效，越界读不到 JSON', async () => {
  const vault = await makeVault()
  const jobId = '20260101000000-aaaaaa'
  try {
    await writePage(vault, jobId, 1, [block({ source_text: 'a', translated_text: '甲' })])
    const outside = join(vault.root, 'jobs', jobId, 'translated', 'page-001-deepseek.json')
    await assert.rejects(
      () => readRetainPdfParagraphs({ dataDir: vault.root, home: vault.home, defaults: [] }, outside),
      '传 JSON 自己的路径也要被白名单挡住（只收 PDF）',
    )
  } finally {
    await vault.cleanup()
  }
})

test('listRetainPdfLibrary：pageCount 数出逐页译文份数，文件名弱时用标题块当书名', async () => {
  const vault = await makeVault()
  const jobId = '20260101000001-bbbbbb'
  try {
    await writePage(vault, jobId, 1, [
      block({ source_text: 'A Study of Things', translated_text: '事物研究', block_class: 'title', layout_role: 'title' }),
    ])
    await writePage(vault, jobId, 2, [block({ source_text: 'body', translated_text: '正文' })])

    const library = await listRetainPdfLibrary({ dataDir: vault.root, home: vault.home, defaults: [] })
    const page = library.pages.find((item) => item.jobId === jobId)
    assert.ok(page !== undefined)
    assert.equal(page.pageCount, 2)
    // 文件名 "paper two" 有字母有空格，weakTitle 认它够用，不会去读 JSON
    assert.equal(page.title, 'paper two')
    assert.equal(page.sourceTitle, null)
  } finally {
    await vault.cleanup()
  }
})

test('listRetainPdfLibrary：文件名只有编号时用第 1 页标题块，英文原题一并带出', async () => {
  const vault = await makeVault()
  const jobId = '20260101000002-cccccc'
  try {
    // 换成一个有内容的 "05-translated.pdf"——编号名，单看文件名等于没名字
    await writeFile(
      join(vault.root, 'jobs', jobId, 'rendered', '05-translated.pdf'),
      '%PDF-1.4 translated',
    )
    await writePage(vault, jobId, 1, [
      block({
        source_text: 'Belief space-guided PSO',
        translated_text: '信念空间引导的粒子群优化',
        block_class: 'title',
        layout_role: 'title',
      }),
    ])
    const library = await listRetainPdfLibrary({ dataDir: vault.root, home: vault.home, defaults: [] })
    const page = library.pages.find((item) => item.jobId === jobId)
    assert.ok(page !== undefined, '原来是 0 字节被跳过，现在有内容应当列出来')
    assert.equal(page.title, '信念空间引导的粒子群优化')
    assert.equal(page.sourceTitle, 'Belief space-guided PSO')
    assert.equal(page.pageCount, 1)
  } finally {
    await vault.cleanup()
  }
})
