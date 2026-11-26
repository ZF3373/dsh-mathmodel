import { dirname } from 'node:path'
import { writeFile } from 'node:fs/promises'
import type {
  ProjectKind,
  StepRequirement,
  WorkflowDecision,
  WorkflowState,
  WorkflowStepId,
  WorkflowStepView,
  WorkflowTemplate,
  WorkflowTimeline,
} from '../types.js'
import { MMA_ERROR_CODES, MathModelError, toIoError } from '../errors.js'
import { ensureDir, readTextFile } from '../fs.js'
import { resolveInside } from '../paths.js'
import { STEP_TITLES, TEMPLATE_GATES, TEMPLATE_STEPS } from './steps.js'

export const WORKFLOW_FILE = '.mma/workflow.json'

export function defaultTemplate(kind: ProjectKind): WorkflowTemplate {
  return kind === 'contest' ? 'contest' : 'research'
}

function workflowPath(root: string): string {
  const target = resolveInside(root, WORKFLOW_FILE)
  if (target === null) {
    throw new MathModelError(MMA_ERROR_CODES.INVALID_PROJECT, `工作流路径超出项目目录：${WORKFLOW_FILE}`)
  }
  return target
}

function validateState(data: unknown): WorkflowState {
  // 显式标注 never 返回类型，让 TS 在 invalid() 调用后收窄类型。
  const invalid: (detail: string) => never = (detail) => {
    throw new MathModelError(MMA_ERROR_CODES.INVALID_PROJECT, `${WORKFLOW_FILE} ${detail}`)
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) invalid('不是一个对象')
  const record = data as Record<string, unknown>
  if (record.version !== 1) invalid('的 version 不是 1')
  const template = record.template
  if (template !== 'contest' && template !== 'research') invalid('的 template 只能是 contest 或 research')
  if (typeof record.startedAt !== 'string' || record.startedAt.length === 0) invalid('的 startedAt 缺失')
  if (!Array.isArray(record.decisions)) invalid('的 decisions 不是数组')
  const steps = TEMPLATE_STEPS[template]
  const decisions = record.decisions.map((item, index) => {
    if (typeof item !== 'object' || item === null) invalid(`的 decisions[${index}] 不是对象`)
    const decision = item as Record<string, unknown>
    if (typeof decision.step !== 'string' || !steps.includes(decision.step as WorkflowStepId)) {
      invalid(`的 decisions[${index}].step 不是模板 ${template} 的步骤`)
    }
    if (decision.decision !== 'approve' && decision.decision !== 'revise') {
      invalid(`的 decisions[${index}].decision 只能是 approve 或 revise`)
    }
    if (typeof decision.at !== 'string' || decision.at.length === 0) invalid(`的 decisions[${index}].at 缺失`)
    if (decision.comment !== undefined && typeof decision.comment !== 'string') {
      invalid(`的 decisions[${index}].comment 必须是字符串`)
    }
    const out: WorkflowDecision = {
      step: decision.step as WorkflowStepId,
      decision: decision.decision,
      at: decision.at,
    }
    if (typeof decision.comment === 'string') out.comment = decision.comment
    return out
  })
  return { version: 1, template, startedAt: record.startedAt, decisions }
}

/** 读工作流状态；未启动返回 null，损坏抛 INVALID_PROJECT。 */
export async function readWorkflow(root: string, signal?: AbortSignal): Promise<WorkflowState | null> {
  const path = workflowPath(root)
  let raw: string | null
  try {
    raw = await readTextFile(path, '读取工作流状态', signal)
  } catch (error) {
    throw toIoError(error, '读取工作流状态', path)
  }
  if (raw === null) return null
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch (error) {
    throw new MathModelError(MMA_ERROR_CODES.INVALID_PROJECT, `${WORKFLOW_FILE} 不是合法 JSON`, { cause: error })
  }
  return validateState(data)
}

async function writeState(root: string, state: WorkflowState, signal?: AbortSignal): Promise<void> {
  const path = workflowPath(root)
  try {
    await ensureDir(dirname(path))
    await writeFile(path, `${JSON.stringify(state, null, 2)}\n`, { encoding: 'utf8', signal })
  } catch (error) {
    throw toIoError(error, '写入工作流状态', path)
  }
}

/** 启动工作流；已启动且同模板时幂等返回，换模板由工具层拒绝。 */
export async function startWorkflow(
  root: string,
  template: WorkflowTemplate,
  now: () => string,
  signal?: AbortSignal,
): Promise<WorkflowState> {
  signal?.throwIfAborted()
  const existing = await readWorkflow(root, signal)
  if (existing !== null) return existing
  const state: WorkflowState = { version: 1, template, startedAt: now(), decisions: [] }
  await writeState(root, state, signal)
  return state
}

/** 追加一条审批事件。 */
export async function appendDecision(
  root: string,
  state: WorkflowState,
  decision: WorkflowDecision,
  signal?: AbortSignal,
): Promise<WorkflowState> {
  signal?.throwIfAborted()
  const next: WorkflowState = { ...state, decisions: [...state.decisions, decision] }
  await writeState(root, next, signal)
  return next
}

export function latestDecision(state: WorkflowState, step: WorkflowStepId): WorkflowDecision | undefined {
  for (let i = state.decisions.length - 1; i >= 0; i -= 1) {
    if (state.decisions[i].step === step) return state.decisions[i]
  }
  return undefined
}

/**
 * 时间线状态机：第一个产物不齐的步骤 active，其后 pending；
 * 产物齐的审批门看最近一次审批事件——approve 放行，无事件或 revise 停住等拍板。
 * state 为 null 时是预览模式（门不拦），仅供未启动时展示模板结构。
 */
export function buildTimeline(
  template: WorkflowTemplate,
  requirements: readonly StepRequirement[],
  state: WorkflowState | null,
): WorkflowTimeline {
  const gates = TEMPLATE_GATES[template]
  const byStep = new Map(requirements.map((req) => [req.step, req]))
  const views: WorkflowStepView[] = []
  let halted = false
  for (const step of TEMPLATE_STEPS[template]) {
    const req = byStep.get(step)
    const passed = req?.passed ?? false
    const missing = req?.missing ?? []
    const gate = gates.includes(step)
    const decision = state === null ? undefined : latestDecision(state, step)
    let status: WorkflowStepView['status']
    if (halted) {
      status = 'pending'
    } else if (!passed) {
      status = 'active'
      halted = true
    } else if (gate && state !== null && decision?.decision !== 'approve') {
      status = 'awaiting-approval'
      halted = true
    } else {
      status = 'done'
    }
    const view: WorkflowStepView = { step, title: STEP_TITLES[step], status, gate, missing }
    if (decision !== undefined && status === 'awaiting-approval') view.decision = decision
    views.push(view)
  }
  const current = views.find((view) => view.status !== 'done')
  const complete = current === undefined
  let next: string
  if (complete) {
    next = '工作流完成：编译 PDF、目检版式、整理提交材料'
  } else if (current.status === 'awaiting-approval') {
    next =
      `「${current.title}」等待用户拍板：向用户汇报产物并等表态。同意后用 mma_workflow(action="approve", decision="approve") 记录；` +
      '要改则 decision="revise" 并把用户意见原样写进 comment。未取得用户明确同意前不要调用 approve。'
  } else {
    next = `补齐「${current.title}」的产物：${current.missing.join('；')}`
  }
  const timeline: WorkflowTimeline = {
    template,
    started: state !== null,
    complete,
    steps: views,
    next,
  }
  if (current !== undefined) timeline.current = current.step
  return timeline
}