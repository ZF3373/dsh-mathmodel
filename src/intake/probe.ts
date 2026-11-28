import type { Context } from '@deepseek-ai/cordis'

/**
 * 本机环境自检。
 *
 * 数模流水线跑到底最容易翻车的地方不在建模，而在「论文编不出 PDF」「图画不出来」——
 * 那通常发生在跑了几个小时之后。所以开赛前先探一遍本机工具链，缺什么当场说清楚。
 * 探测走宿主 shell 服务（与图表重绘同一条通路），不自己 spawn 进程。
 */

export type ProbeItem = {
  id: string
  label: string
  ok: boolean
  /** 能跑时取版本行首行；跑不了是 null。 */
  version: string | null
  /** 这一项是干什么用的。 */
  hint: string
}

export type ProbeReport = {
  shellAvailable: boolean
  items: ProbeItem[]
  checkedAt: string
}

type Probe = { id: string; label: string; command: string; hint: string }

const PROBES: readonly Probe[] = [
  { id: 'xelatex', label: 'xelatex', command: 'xelatex --version', hint: '论文 PDF 编译（LaTeX 引擎）' },
  { id: 'typst', label: 'typst', command: 'typst --version', hint: '论文 PDF 编译（Typst 引擎）' },
  { id: 'pandoc', label: 'pandoc', command: 'pandoc --version', hint: '格式转换（Word / Markdown / LaTeX）' },
  { id: 'python', label: 'python', command: 'python -c "import sys; print(sys.version.split()[0])"', hint: '求解代码与绘图' },
  { id: 'pandas', label: 'pandas', command: 'python -c "import pandas; print(pandas.__version__)"', hint: 'Excel / CSV 数据读取' },
  { id: 'matplotlib', label: 'matplotlib', command: 'python -c "import matplotlib; print(matplotlib.__version__)"', hint: '数据图与图表重绘' },
]

type ShellSpec = { command: string; workdir: string; timeoutMs: number; signal?: AbortSignal }
type ShellService = {
  resolve(request: ShellSpec): ShellSpec
  execute(spec: ShellSpec): Promise<{
    result(): Promise<{ exitCode: number | null; stdout?: { text: string }; stderr?: { text: string } }>
  }>
}

function firstLine(text: string | undefined): string {
  const line = (text ?? '').split(/\r?\n/).find((row) => row.trim().length > 0) ?? ''
  return line.trim().slice(0, 80)
}

async function runProbe(shell: ShellService, probe: Probe, workdir: string, signal?: AbortSignal): Promise<ProbeItem> {
  const base = { id: probe.id, label: probe.label, hint: probe.hint }
  try {
    const spec = shell.resolve({ command: probe.command, workdir, timeoutMs: 8000, ...(signal === undefined ? {} : { signal }) })
    const result = await (await shell.execute(spec)).result()
    if (result.exitCode !== 0) {
      const detail = firstLine(result.stderr?.text)
      return { ...base, ok: false, version: null, hint: `${probe.hint}；未通过：${detail.length > 0 ? detail : `退出码 ${String(result.exitCode)}`}` }
    }
    const version = firstLine(result.stdout?.text)
    return { ...base, ok: true, version: version.length > 0 ? version : null }
  } catch (error) {
    // 探测本身失败（超时、命令不存在被 shell 拒）也算「没这一项」，不该把整个自检打成错误。
    return { ...base, ok: false, version: null, hint: `${probe.hint}；探测失败：${error instanceof Error ? error.message : String(error)}` }
  }
}

/** 六项并行探，最坏等一个超时；宿主没有 shell 服务时如实返回 shellAvailable=false。 */
export async function probeEnvironment(ctx: Context, workdir: string, signal?: AbortSignal): Promise<ProbeReport> {
  const checkedAt = new Date().toISOString()
  const shell = ctx.get('shell') as ShellService | undefined
  if (shell === undefined) {
    return {
      shellAvailable: false,
      checkedAt,
      items: PROBES.map((probe) => ({ id: probe.id, label: probe.label, ok: false, version: null, hint: `${probe.hint}；宿主 shell 服务不可用，无法探测` })),
    }
  }
  const items = await Promise.all(PROBES.map((probe) => runProbe(shell, probe, workdir, signal)))
  return { shellAvailable: true, items, checkedAt }
}
