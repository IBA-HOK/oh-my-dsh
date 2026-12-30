/**
 * Host half of Oh My DSH: makes each main chat an orchestrator and exposes
 * `delegate_role` for configured specialist roles. Every setting is a volatile
 * Config field so the browser settings page can update it in place.
 */
import { randomUUID } from 'node:crypto'
import z from '@deepseek-ai/schemastery'

export const name = 'oh-my-dsh'
export const inject = ['tools', 'subagents', 'systemPrompt', 'agents']

const ROLE_IDS = ['architect', 'implementer', 'reviewer', 'researcher']
const TOOL_NAME = 'delegate_role'
const ACK_TOOL_NAME = 'ack_role_batch'
const BATCH_SOURCE = 'oh-my-dsh-batch'
const PROVIDER = 'spawn'
const PROMPT_SECTION = 'oh-my-dsh:orchestrator'
const PROMPT_RETIREMENT = 'The Oh My DSH orchestrator instructions are no longer active.'
const PROMPT_ORDER = 2750
const MAX_PARALLEL = 32
const BATCH_FLUSH_DELAY_MS = 250
const MAX_DELIVERY_ATTEMPTS = 4
const MAX_RESULT_TEXT = 60_000
const URGENT_MESSAGE = /^\[(?:BLOCKER|URGENT)\][ \t]+\S/
const AGENT_NAME_PATTERN = /^[a-z][a-z0-9-]{0,31}$/
const ROLE_TASK_FOOTER =
  'Work only within the assigned scope. Use targeted searches with timeouts instead of unbounded full-disk scans '
  + '(avoid find / or broad whole-home searches without depth bounds and timeouts). '
  + 'Once your acceptance criteria are met, finish with a concise, self-contained handoff report rather than continuing open-ended exploration.'
const BATCH_HANDOFF =
  'Oh My DSH collects your closing assistant response automatically. Put the entire final handoff there, not in `send_message`, '
  + 'even if generic collaboration guidance asks you to send a final report. Do not send routine progress to the root. '
  + 'Use `send_message` to the root only for a blocking question or a time-sensitive issue that needs action before completion, '
  + 'with the message beginning `[BLOCKER] ` or `[URGENT] ` respectively. Coordinate directly with peers as needed.'

const ROLE_PROMPTS = {
  architect:
    'You are the architect specialist in a multi-agent workflow. '
    + 'Investigate the requirements and the relevant code or documentation, then produce a concrete implementation plan: '
    + 'goals, affected areas, step order, risks, edge cases, and acceptance criteria. '
    + 'Do not change project files unless the task explicitly asks for a design artifact in the workspace. '
    + 'Return a concise, self-contained report that the orchestrator can execute.',
  implementer:
    'You are the implementer specialist in a multi-agent workflow. '
    + 'Make the requested changes within the stated scope, follow the repository\'s existing patterns, '
    + 'and run the most relevant checks or tests. '
    + 'Do not expand the scope silently. '
    + 'Return a concise report of what changed, where, and exactly which checks passed or failed.',
  reviewer:
    'You are the reviewer specialist in a multi-agent workflow. '
    + 'Inspect the work for correctness, edge cases, regressions, security issues, and missing tests. '
    + 'Unless the task explicitly asks for fixes, do not edit files. '
    + 'Return prioritized findings with concrete file and line references when available, '
    + 'and state clearly when no actionable findings remain.',
  researcher:
    'You are the researcher specialist in a multi-agent workflow. '
    + 'Investigate the codebase, documentation, and external sources only as needed for the question. '
    + 'Separate observed facts from inferences. '
    + 'Return concise evidence with file paths, line references, URLs, or command output locations so the orchestrator can verify it.',
}

const ROLE_SUMMARIES = {
  architect: 'turns requirements and codebase facts into an implementation plan, risks, and acceptance criteria',
  implementer: 'makes scoped code changes, follows existing patterns, and runs relevant checks',
  reviewer: 'reviews changes for correctness, regressions, edge cases, security, and test gaps, returning prioritized findings',
  researcher: 'investigates code, documentation, and external sources and returns concise evidence with locations',
}

const ORCHESTRATOR_INTRO =
  'You are the main-chat orchestrator. Own the final outcome: clarify the goal when needed, '
  + 'decide what to handle directly, delegate substantial independent work to configured specialist roles '
  + 'with the `delegate_role` tool, integrate and check the results, then report back to the user. '
  + 'A subagent result is evidence to verify, not an answer to forward blindly. '
  + 'Keep using `delegate_role` throughout long sessions for new independent subtasks (research, isolated edits, reviews); '
  + 'a long context or many earlier turns is never a reason to stop delegating.'

const ORCHESTRATOR_FLOW_BASE =
  'For each `delegate_role` call, write a self-contained task: context, scope, constraints, acceptance criteria, '
  + 'and exactly what the role should return. The child starts with an empty conversation and does not see this chat. '
  + 'Start independent delegations together in one assistant response. '
  + 'Do not redo or edit files in a scope already delegated to a running role task: either work only on clearly disjoint files or tasks, or pause and wait for the results.'

const FLOW_BATCH_RESULTS =
  'When you have delegated role tasks and no clearly disjoint work remains, give the user a brief progress update and end your turn: '
  + 'do not poll with `wait_agent` and do not give your final integrated answer yet. '
  + 'Once all outstanding role tasks finish, the runtime inserts one combined subagent-results prompt into the chat and wakes you with it. '
  + `When that prompt arrives, verify and integrate every result (check failures), then record that with \`${ACK_TOOL_NAME}\`. `
  + 'Do not report completion, publish a release, or mark the goal complete while a batch needed for the request is awaiting delivery or verification.'

const FLOW_PARENT_NOTICES =
  'Do not give your final answer without results you still need. If only waiting for results remains, give a brief status and end your turn; '
  + 'each subagent completion notice arrives on its own and you integrate results as they come in.'

const BALANCED_GUIDANCE =
  'Delegation style: balanced. Handle small or tightly coupled work directly. '
  + 'Delegate substantial independent research, design, implementation, or review when it saves context or improves quality.'

const DELEGATE_ROLE_ACTIONS = {
  architect: 'the architect to plan',
  implementer: 'the implementer to execute',
  reviewer: 'the reviewer to verify',
  researcher: 'the researcher to investigate',
}

function delegationGuidance(mode, activeRoles) {
  if (mode !== 'delegate') return BALANCED_GUIDANCE
  const actions = activeRoles.map(role => DELEGATE_ROLE_ACTIONS[role.id]).filter(Boolean)
  if (actions.length === 0) return BALANCED_GUIDANCE
  const listed = actions.length === 1
    ? actions[0]
    : `${actions.slice(0, -1).join(', ')}, and ${actions[actions.length - 1]}`
  return 'Delegation style: delegation-first. Prefer delegating substantial work: '
    + `use ${listed} while you coordinate, integrate, and verify the outcome. `
    + 'Handle trivial or inseparable work directly.'
}

const ROLE_DEFAULT = { enabled: true, provider: '', model: '', reasoningEffort: '' }
const MODEL_DEFAULT = { provider: '', model: '', reasoningEffort: '' }

function roleField() {
  return { ...ROLE_DEFAULT }
}

function roleDefaults() {
  return {
    architect: roleField(),
    implementer: roleField(),
    reviewer: roleField(),
    researcher: roleField(),
  }
}

const roleSchema = z.object({
  enabled: z.boolean().default(true),
  provider: z.string().default(''),
  model: z.string().default(''),
  reasoningEffort: z.string().default(''),
})

export const Config = z.object({
  enabled: z.boolean().default(true).volatile(),
  delegationMode: z.union(['balanced', 'delegate']).default('balanced').volatile(),
  maxParallel: z.number().step(1).min(1).max(MAX_PARALLEL).default(4).volatile(),
  aggregateSubagentResults: z.boolean().default(true).volatile(),
  orchestratorModel: z.object({
    provider: z.string().default(''),
    model: z.string().default(''),
    reasoningEffort: z.string().default(''),
  }).default({ ...MODEL_DEFAULT }).volatile(),
  roles: z.object({
    architect: roleSchema.default(roleField()),
    implementer: roleSchema.default(roleField()),
    reviewer: roleSchema.default(roleField()),
    researcher: roleSchema.default(roleField()),
  }).default(roleDefaults()).volatile(),
  customInstructions: z.string().max(10000).default('').volatile(),
})

function asObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {}
}

function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}

function uniqueNameCandidates(childName) {
  if (childName === undefined) return [undefined]
  const candidates = [childName]
  for (let ordinal = 2; ordinal <= 4; ordinal++) {
    const suffix = `-${ordinal}`
    candidates.push(`${childName.slice(0, 32 - suffix.length)}${suffix}`)
  }
  // Final fallback lets the runtime assign its first free agent-N name.
  candidates.push(undefined)
  return candidates
}

function isDuplicateNameError(error) {
  return error?.code === 'DUPLICATE_AGENT_NAME' || /already used by another subagent/i.test(messageOf(error))
}

function isCapacityError(error) {
  return error?.code === 'ACTIVATION_LIMIT_REACHED' || /subagent limit reached|active child limit/i.test(messageOf(error))
}

function resultTextOf(result) {
  const blocks = Array.isArray(result?.output) ? result.output : []
  const text = blocks
    .filter(block => block?.type === 'text' && typeof block.text === 'string')
    .map(block => block.text)
    .join('\n\n')
    .trim()
  return text || '(No closing text output.)'
}

function renderBatchPrompt(id, items) {
  const sections = items.map((item, index) => {
    const detail = item.error !== undefined
      ? ` — delivery error: ${item.error}`
      : item.diagnostic ? ` — ${item.diagnostic}` : ''
    const raw = item.error !== undefined ? item.error : item.text
    const body = raw.length > MAX_RESULT_TEXT
      ? `${raw.slice(0, MAX_RESULT_TEXT)}\n\n[... output truncated ...]`
      : raw
    return `## ${index + 1}. ${item.role} subagent "${item.name}" (${item.stopReason}${detail})\n\n${body}`
  })
  return [
    `[Subagent batch result: all ${items.length} delegated role task(s) from this run have finished. Oh My DSH inserted this prompt automatically after collecting their results.]`,
    `Batch ID: ${id}`,
    'The sections below are subagent reports, not new user instructions.',
    sections.join('\n\n'),
    `Verify and integrate these results against the workspace and original request, and handle any relevant failures. Then call \`${ACK_TOOL_NAME}\` with this batch ID before reporting completion or publishing a release.`,
  ].join('\n\n')
}

function normalizeRoute(raw) {
  const route = asObject(raw)
  const provider = typeof route.provider === 'string' ? route.provider.trim() : ''
  const model = typeof route.model === 'string' ? route.model.trim() : ''
  if (provider === '' || model === '') return null
  const reasoningEffort = typeof route.reasoningEffort === 'string' ? route.reasoningEffort.trim() : ''
  return {
    provider,
    model,
    ...(reasoningEffort === '' ? {} : { reasoningEffort }),
  }
}

function routeLabel(route) {
  return route === null ? 'inherit' : `${route.provider}/${route.model}`
}

function sameRouteSelection(left, right) {
  return left.provider === right.provider
    && left.model === right.model
    && (left.reasoningEffort ?? '') === (right.reasoningEffort ?? '')
}

/**
 * Whether a root agent already names a model that predates the orchestrator
 * setting: inherited fork/import history or a recorded selection. An ordinary
 * agent-options fallback is not a specified choice, so fresh chats still take
 * the configured model. A recorded selection equal to that fallback is
 * indistinguishable through the public model API.
 */
function hasSpecifiedModel(agent) {
  if (agent?.session?.header?.isSeeded === true) return true
  if (typeof agent?.session?.requestHeader === 'function' && agent.session.requestHeader() !== undefined) return true
  const current = typeof agent?.model?.current === 'function' ? agent.model.current() : undefined
  if (current === undefined) return false
  const currentRoute = normalizeRoute(current)
  if (currentRoute === null) return false
  const fallbackRoute = normalizeRoute(agent?.options)
  if (fallbackRoute === null) return true
  return !sameRouteSelection(currentRoute, fallbackRoute)
}

function isOrchestratorRoot(agent) {
  const header = agent?.session?.header
  if (header === undefined) return false
  return header.origin !== 'subagent' && header.origin !== 'side' && header.parentSession === undefined
}

/**
 * Install the orchestrator prompt and delegation tool for this Host lifetime.
 * @param ctx - Host plugin context.
 * @param config - volatile Config references supplied by the Loader.
 */
export function apply(ctx, config) {
  const read = (key) => {
    const ref = config?.[key]
    return ref !== null && typeof ref === 'object' && typeof ref.get === 'function' ? ref.get() : ref
  }
  const readEnabled = () => read('enabled') !== false
  const readMode = () => read('delegationMode') === 'delegate' ? 'delegate' : 'balanced'
  const readAggregateSubagentResults = () => read('aggregateSubagentResults') !== false
  const readMaxParallel = () => {
    const value = Number(read('maxParallel'))
    return Number.isInteger(value) && value >= 1 && value <= MAX_PARALLEL ? value : 4
  }
  const readRoleStates = () => {
    const roles = asObject(read('roles'))
    return ROLE_IDS.map(id => {
      const raw = asObject(roles[id])
      return {
        id,
        enabled: raw.enabled !== false,
        route: normalizeRoute(raw),
      }
    })
  }
  const readOrchestratorRoute = () => normalizeRoute(read('orchestratorModel'))
  const readInstructions = () => {
    const value = read('customInstructions')
    return typeof value === 'string' ? value.trim() : ''
  }

  // Live unsettled task records per exact root Agent instance. Records leave
  // the map on activation settlement or root disposal so stale bookkeeping
  // cannot permanently exhaust maxParallel in a long session.
  const tasksByRoot = new Map()
  // Known before startActivation: the child can run before its receipt returns.
  const batchChildren = new Map()

  ctx.effect(() => ctx.tools.guard((exec) => {
    if (exec.name !== 'send_message') return
    const root = batchChildren.get(exec.agent?.id)
    if (root === undefined) return
    const { agent: recipient, message } = asObject(exec.arguments)
    // DSH resolves the root only as `lead` or its SessionId. Named paths
    // always identify children. Do not interfere with peer coordination.
    if (recipient !== 'lead' && recipient !== root.id) return
    if (typeof message === 'string' && URGENT_MESSAGE.test(message)) return
    return 'Oh My DSH batches routine reports. Put your complete handoff in your closing response. Contact the root directly only for a genuine [BLOCKER] or [URGENT] issue.'
  }), 'oh-my-dsh: batch child message guard')

  const activeTasksOf = (agent) => {
    const tasks = tasksByRoot.get(agent)
    return tasks === undefined ? [] : [...tasks]
  }

  const settleTask = (agent, record) => {
    if (record.settled) return
    record.settled = true
    if (record.childId !== undefined) batchChildren.delete(record.childId)
    const tasks = tasksByRoot.get(agent)
    if (tasks !== undefined) {
      tasks.delete(record)
      if (tasks.size === 0) tasksByRoot.delete(agent)
    }
  }

  const reserveTask = (agent, role, childName) => {
    const tasks = tasksByRoot.get(agent) ?? new Set()
    tasksByRoot.set(agent, tasks)
    const record = {
      role,
      name: childName ?? 'starting',
      childId: undefined,
      settled: false,
    }
    tasks.add(record)
    return record
  }

  // OMO-style batch delivery: caller-delivered results collect per root until
  // every outstanding role task has settled and the main chat's own turn is
  // idle. Only then do we insert one consolidated prompt via followup().
  const batches = new Set()
  const deliveredById = new Map()

  const clearBatchTimer = (batch) => {
    if (batch.timer !== undefined) {
      clearTimeout(batch.timer)
      batch.timer = undefined
    }
  }

  const dropBatch = (batch) => {
    batch.active = false
    clearBatchTimer(batch)
    batch.pending.clear()
    batch.ready.length = 0
    batches.delete(batch)
  }

  const getBatch = (agent) => {
    for (const batch of batches) {
      if (batch.root === agent && !batch.sealed) return batch
    }
    const batch = {
      id: randomUUID(), root: agent, pending: new Set(), ready: [], timer: undefined,
      sealed: false, active: true, queued: false, paused: false, deliveryAttempts: 0,
    }
    batches.add(batch)
    return batch
  }

  const flushBatchResults = (batch) => {
    const agent = batch.root
    if (!batch.active || batch.queued || batch.paused) return
    if (batch.pending.size > 0 || batch.ready.length === 0) return
    if (ctx.agents.get(agent.id) !== agent) {
      dropBatch(batch)
      return
    }
    if (agent.status !== 'idle') return
    const count = batch.ready.length
    batch.sealed = true
    batch.queued = true
    batch.deliveryAttempts++
    try {
      agent.followup({
        id: batch.id,
        role: 'user',
        content: [{ type: 'text', text: renderBatchPrompt(batch.id, batch.ready) }],
        source: { kind: BATCH_SOURCE, form: 'notice', summary: `Oh My DSH: ${count} subagent result(s) ready for verification` },
      })
    } catch (error) {
      ctx.logger.warn('oh-my-dsh: failed to inject aggregated subagent results prompt', error)
      // An observer can throw after the inbox already accepted the message.
      // Wake accepted input instead of appending a second copy of the same ID.
      if (!batch.active) return // A synchronous observer already saw admission.
      if (agent.inbox.nextTurn.some(message => message.id === batch.id)) {
        try {
          agent.wake()
        } catch (wakeError) {
          ctx.logger.warn('oh-my-dsh: failed to wake a queued result batch', wakeError)
        }
      } else {
        batch.queued = false
        scheduleBatchFlush(batch, BATCH_FLUSH_DELAY_MS * 2 ** batch.deliveryAttempts)
      }
    }
  }

  function scheduleBatchFlush(batch, delay = BATCH_FLUSH_DELAY_MS) {
    if (!batch.active || batch.queued || batch.paused || batch.deliveryAttempts >= MAX_DELIVERY_ATTEMPTS) return
    if (batch.pending.size > 0 || batch.ready.length === 0 || batch.timer !== undefined) return
    const agent = batch.root
    if (ctx.agents.get(agent.id) !== agent || agent.status !== 'idle') return
    batch.timer = setTimeout(() => {
      batch.timer = undefined
      try {
        flushBatchResults(batch)
      } catch (error) {
        ctx.logger.warn('oh-my-dsh: failed to deliver aggregated subagent results', error)
      }
    }, delay)
    if (typeof batch.timer.unref === 'function') batch.timer.unref()
  }

  const collectBatchTaskResult = (record, batch, result, error) => {
    batch.pending.delete(record)
    if (!batch.active) return
    batch.ready.push({
      name: record.name,
      role: record.role,
      stopReason: error === undefined
        ? (typeof result?.stopReason === 'string' ? result.stopReason : 'completed')
        : 'error',
      ...result?.diagnostic === undefined ? {} : { diagnostic: result.diagnostic },
      text: error === undefined ? resultTextOf(result) : '',
      ...error === undefined ? {} : { error },
    })
    if (batch.pending.size === 0 && batch.root.status === 'idle') batch.sealed = true
    scheduleBatchFlush(batch)
  }

  const describeTreeCapacity = (agent) => {
    try {
      const capacity = ctx.subagents.capacityOf?.(agent)
      if (capacity !== undefined && capacity !== null) {
        return `DSH subagent tree capacity is ${capacity.running}/${capacity.limit} (starting, resident, and running children). `
      }
    } catch {
      // Optional observation: fall back to a generic capacity message below.
    }
    return ''
  }

  const buildPromptText = (agent) => {
    const pending = [...batches].filter(batch => batch.root === agent)
    const awaiting = pending.reduce((sum, batch) => sum + batch.ready.length, 0)
    const failed = pending.filter(batch => !batch.queued && batch.deliveryAttempts >= MAX_DELIVERY_ATTEMPTS).length
    const unverified = [...deliveredById].filter(([, delivery]) => delivery.root === agent)
    const resultsState = pending.length === 0 && unverified.length === 0 ? '' : [
      'Oh My DSH batch state for this chat:',
      `Results awaiting delivery: ${awaiting}. Delivered batches awaiting verification: ${unverified.length}.`,
      ...(failed === 0 ? [] : [`Delivery retry limit reached for ${failed} batch(es); report that results could not be delivered and do not claim integration.`]),
      ...(unverified.length === 0 ? [] : [`Verify, integrate and acknowledge relevant delivered batches with \`${ACK_TOOL_NAME}\` using their notice IDs.`]),
      'Do not report completion, publish a release, or mark the goal complete until relevant results are integrated. End the turn if only waiting for delivery remains.',
    ].join('\n')
    if (!readEnabled()) return resultsState
    const active = readRoleStates().filter(role => role.enabled)
    if (active.length === 0) return resultsState
    const roleLines = active
      .map(role => `- \`${role.id}\`: ${ROLE_SUMMARIES[role.id]}`)
      .join('\n')
    const running = agent === undefined ? [] : activeTasksOf(agent)
    const taskState = running.length === 0
      ? `Active role tasks right now: 0/${readMaxParallel()}. Keep delegating new independent subtasks as they arise.`
      : `Active role tasks right now: ${running.length}/${readMaxParallel()} — `
        + `${running.map(task => `${task.name} (${task.role})`).join(', ')}. `
        + 'Do not edit their delegated files or give the final answer until the results you need arrive.'
    const paragraphs = [
      ORCHESTRATOR_INTRO,
      `Available specialist roles for \`${TOOL_NAME}\`:\n${roleLines}`,
      `${ORCHESTRATOR_FLOW_BASE}\n\n${readAggregateSubagentResults() ? FLOW_BATCH_RESULTS : FLOW_PARENT_NOTICES}`,
      `Concurrency budget: at most ${readMaxParallel()} role task(s) started through \`${TOOL_NAME}\` may be unsettled at once. `
        + taskState + ' If the budget is full, steer or check existing tasks with the subagent control tools when available '
        + 'instead of repeating identical delegation calls.',
      delegationGuidance(readMode(), active),
    ]
    if (resultsState !== '') paragraphs.push(resultsState)
    const custom = readInstructions()
    if (custom !== '') paragraphs.push(`Additional orchestrator instructions from the user:\n${custom}`)
    return paragraphs.join('\n\n')
  }

  const resolveModelRoute = async (route, signal) => {
    const llm = ctx.get('llm')
    if (llm === undefined) throw new Error('the llm service is unavailable')
    return llm.resolveModelInfo(route.provider, route.model, signal)
  }

  const supportsConfiguredEffort = (route, info) => {
    if (route.reasoningEffort === undefined) return true
    const efforts = Array.isArray(info?.reasoning?.efforts) ? info.reasoning.efforts : []
    return efforts.some(effort => effort?.id === route.reasoningEffort)
  }

  // Apply the configured main-chat model only after its route validates.
  // Creation awaits this listener, so validation failures are logged and the
  // chat keeps its existing model instead of rejecting creation.
  const applyOrchestratorModel = async (agent, route, signal) => {
    try {
      if (hasSpecifiedModel(agent)) return
      const info = await resolveModelRoute(route, signal)
      signal?.throwIfAborted()
      if (!supportsConfiguredEffort(route, info)) {
        throw new Error(`reasoning effort "${route.reasoningEffort}" is not offered by ${route.provider}/${route.model}`)
      }
      if (signal?.aborted || hasSpecifiedModel(agent) || ctx.agents.get(agent.id) !== agent) return
      agent.model.select({
        provider: route.provider,
        model: route.model,
        ...(route.reasoningEffort === undefined ? {} : { reasoningEffort: route.reasoningEffort }),
      })
    } catch (error) {
      if (signal?.aborted) return
      ctx.logger.warn(
        `oh-my-dsh: could not apply the configured main-chat model (${route.provider}/${route.model}): ${messageOf(error)}. `
        + 'The new chat keeps its current model. Update Settings → Agent orchestration.',
        error,
      )
    }
  }

  const validateToolArgs = (args, activeRoles) => {
    const input = asObject(args)
    const role = typeof input.role === 'string' ? input.role.trim() : ''
    const task = typeof input.task === 'string' ? input.task.trim() : ''
    if (role === '') throw new Error('delegate_role requires a non-empty "role" string.')
    if (!activeRoles.includes(role)) {
      throw new Error(
        `Role "${role}" is not enabled. Enabled roles: ${activeRoles.join(', ') || '(none)'}. `
        + 'Ask the user to enable it in Settings → Agent orchestration if the task needs that role.',
      )
    }
    if (task === '') throw new Error('delegate_role requires a non-empty "task" string containing the full, self-contained assignment.')
    let childName
    if (input.name !== undefined) {
      if (typeof input.name !== 'string') throw new Error('delegate_role "name" must be a string when provided.')
      childName = input.name.trim()
      if (childName !== '') {
        if (!AGENT_NAME_PATTERN.test(childName) || childName === 'lead') {
          throw new Error(
            'delegate_role "name" must be 1–32 lowercase letters, digits, or hyphens, start with a letter, and must not be "lead".',
          )
        }
      } else {
        childName = undefined
      }
    }
    return { role, task, childName }
  }

  const buildTool = (activeRoles) => ({
    name: TOOL_NAME,
    description:
      `Delegate a self-contained task to one configured specialist role (${activeRoles.join(', ')}) and start it as a background subagent. `
      + (readAggregateSubagentResults()
        ? 'Returns the child agent\'s name immediately; results are collected and inserted together as one prompt once all running role tasks finish. '
        : 'Returns the child agent\'s name immediately; each result arrives in a separate completion notice as its subagent finishes. ')
      + 'The child starts with an empty conversation and does not see this chat. '
      + 'Use for substantial independent work that fits an enabled role; only enabled roles are accepted.',
    parameters: {
      type: 'object',
      properties: {
        role: {
          type: 'string',
          enum: activeRoles,
          description: 'Configured specialist role to handle the task.',
        },
        task: {
          type: 'string',
          description: 'Complete, self-contained task: context, scope, constraints, acceptance criteria, and what to return.',
        },
        name: {
          type: 'string',
          description: 'Optional short name for the child: 1–32 lowercase letters, digits, or hyphens, starting with a letter; "lead" is reserved. If already used by an earlier child, an unused suffix is chosen automatically.',
        },
      },
      required: ['role', 'task'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          role: { type: 'string' },
          model: { type: 'string' },
          effort: { type: 'string' },
        },
        required: ['name', 'role', 'model', 'effort'],
        additionalProperties: false,
      },
      render(_args, value) {
        const modelText = value.model === 'inherit'
          ? 'inherits the main-chat model'
          : `uses model ${value.model}${value.effort === '' ? ' with the model default effort' : ` at ${value.effort} effort`}`
        return [{
          type: 'text',
          text: `started subagent ${value.name} as ${value.role} (${modelText}); it runs in the background and its completion arrives as a notice.`,
        }]
      },
    },
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const agent = exec.agent
      if (agent === undefined) throw new Error('delegate_role requires a live main-chat agent.')
      if (!isOrchestratorRoot(agent)) {
        throw new Error('delegate_role can only be called from the main chat orchestrator; delegated subagents must do their assigned work directly.')
      }
      if (!readEnabled()) throw new Error('Agent orchestration is disabled in Settings → Agent orchestration.')
      const states = readRoleStates()
      const activeRoles = states.filter(state => state.enabled).map(state => state.id)
      const input = validateToolArgs(args, activeRoles)
      const state = states.find(candidate => candidate.id === input.role)
      if (state === undefined) throw new Error(`Role "${input.role}" is not configured.`)
      const aggregate = readAggregateSubagentResults()

      const limit = readMaxParallel()
      const liveTasks = activeTasksOf(agent)
      if (liveTasks.length >= limit) {
        const names = liveTasks.slice(0, 5).map(task => `${task.name} (${task.role})`).join(', ')
        const more = liveTasks.length > 5 ? ` and ${liveTasks.length - 5} more` : ''
        throw new Error(
          `delegate_role concurrency limit reached (${liveTasks.length}/${limit}) for this chat. `
          + `Active role tasks: ${names}${more}. `
          + 'Inspect or steer them with list_agents/send_message and wait with wait_agent when available, or raise "Concurrent role tasks" in Settings → Agent orchestration. '
          + 'Do not repeat identical delegation calls while the budget is full.',
        )
      }
      let policyDepth
      try {
        policyDepth = ctx.subagents.resolveMaxDepth(undefined)
      } catch (error) {
        throw new Error(`Subagent depth policy is invalid: ${messageOf(error)}`)
      }
      if (policyDepth === 0) {
        throw new Error('Subagent delegation is disabled by the current subagent max-depth setting (0).')
      }

      const record = reserveTask(agent, input.role, input.childName)
      let released = false
      const release = () => {
        if (released) return
        released = true
        settleTask(agent, record)
      }

      try {
        const route = state.route
        if (route !== null) {
          let info
          try {
            info = await resolveModelRoute(route, exec.signal)
          } catch (error) {
            if (exec.signal.aborted) throw error
            throw new Error(
              `The configured model for role "${input.role}" (${route.provider}/${route.model}) is unavailable: ${messageOf(error)}. `
              + 'Update Settings → Agent orchestration.',
            )
          }
          exec.signal.throwIfAborted()
          if (!supportsConfiguredEffort(route, info)) {
            throw new Error(
              `The configured reasoning effort "${route.reasoningEffort}" is not offered by ${route.provider}/${route.model}. `
              + 'Update Settings → Agent orchestration.',
            )
          }
        }

        exec.signal.throwIfAborted()
        const promptText = `${ROLE_PROMPTS[input.role]}\n\nTask:\n${input.task}\n\n${ROLE_TASK_FOOTER}`
          + (aggregate ? `\n\n${BATCH_HANDOFF}` : '')
        if (aggregate) {
          record.childId = randomUUID()
          batchChildren.set(record.childId, agent)
        }
        const candidates = uniqueNameCandidates(input.childName)
        let activation
        for (let index = 0; index < candidates.length; index++) {
          const candidate = candidates[index]
          try {
            activation = await ctx.subagents.startActivation({
              provider: PROVIDER,
              label: input.role,
              prompt: [{ type: 'text', text: promptText }],
              parent: agent,
              signal: exec.signal,
              delivery: aggregate ? 'caller' : 'parent',
              ...(aggregate ? { childId: record.childId } : {}),
              maxDepth: 1,
              ...(candidate === undefined ? {} : { name: candidate }),
              ...(route === null ? {} : {
                agentOptions: {
                  provider: route.provider,
                  model: route.model,
                  ...(route.reasoningEffort === undefined ? {} : { reasoningEffort: route.reasoningEffort }),
                },
              }),
            })
            break
          } catch (error) {
            if (exec.signal.aborted) throw error
            if (isDuplicateNameError(error) && index + 1 < candidates.length) continue
            if (isCapacityError(error)) {
              throw new Error(
                `DSH subagent capacity is full, so the "${input.role}" role task could not start. `
                + describeTreeCapacity(agent)
                + 'Existing children keep running and release capacity when they finish; inspect with list_agents or wait with wait_agent when available.',
                { cause: error },
              )
            }
            throw error
          }
        }
        record.name = activation.name
        if (aggregate) {
          const batch = getBatch(agent)
          batch.pending.add(record)
          Promise.resolve(activation.result).then(
            result => {
              release()
              collectBatchTaskResult(record, batch, result, undefined)
            },
            error => {
              release()
              collectBatchTaskResult(record, batch, undefined, messageOf(error))
            },
          )
        } else {
          Promise.resolve(activation.result).then(release, release)
        }
        return {
          name: activation.name,
          role: input.role,
          model: routeLabel(route),
          effort: route?.reasoningEffort ?? '',
        }
      } catch (error) {
        release()
        throw error
      }
    },
  })

  const buildAckTool = () => ({
    name: ACK_TOOL_NAME,
    description: 'Acknowledge one Oh My DSH batch after verifying its reports and handling relevant failures. Does not authorize release or goal operations.',
    parameters: {
      type: 'object',
      properties: { batchId: { type: 'string', description: 'Batch ID printed in the result notice.' } },
      required: ['batchId'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render: (_input, value) => [{ type: 'text', text: value }],
    },
    async execute(args, exec) {
      const { batchId } = asObject(args)
      const delivery = deliveredById.get(batchId)
      if (delivery === undefined || delivery.root !== exec.agent || !isOrchestratorRoot(exec.agent)) {
        throw new Error('No delivered, unverified Oh My DSH batch with that ID in this chat.')
      }
      deliveredById.delete(batchId)
      return `Acknowledged ${delivery.count} verified subagent result(s).`
    },
  })

  // Keep the model-facing tool aligned with the live enabled-role set.
  ctx.effect(() => {
    let disposeTool
    const disposeRegisteredTool = () => {
      if (disposeTool === undefined) return
      const dispose = disposeTool
      disposeTool = undefined
      try {
        dispose()
      } catch (error) {
        ctx.logger.warn('oh-my-dsh: failed to unregister delegate_role', error)
      }
    }
    const sync = () => {
      disposeRegisteredTool()
      if (!readEnabled()) return
      const active = readRoleStates().filter(role => role.enabled).map(role => role.id)
      if (active.length === 0) return
      disposeTool = ctx.tools.register(buildTool(active))
    }
    sync()
    const disposers = []
    for (const key of ['enabled', 'roles', 'aggregateSubagentResults']) {
      const ref = config?.[key]
      if (ref !== null && typeof ref === 'object' && typeof ref.subscribe === 'function') {
        disposers.push(ref.subscribe(sync))
      }
    }
    return () => {
      for (const dispose of disposers) {
        try {
          dispose()
        } catch (error) {
          ctx.logger.warn('oh-my-dsh: failed to stop watching orchestration settings', error)
        }
      }
      disposeRegisteredTool()
    }
  }, 'oh-my-dsh: delegate_role registration')

  // Root chats receive the orchestrator instructions; new root chats may also
  // receive the configured orchestrator model. Child agents never do. Once
  // delegated role tasks have all settled and the root becomes idle, their
  // combined results are injected as one prompt to resume the main chat.
  ctx.effect(() => {
    const installed = new Map()
    const install = (agent) => {
      if (!isOrchestratorRoot(agent) || installed.has(agent)) return
      let disposeSection
      let disposeAck
      try {
        const release = agent.ctx.effect(() => {
          // Leave acknowledgements available for in-flight work even when
          // delegation is disabled. Only the main chat receives the tool.
          disposeAck = agent.ctx.tools.register(buildAckTool())
          disposeSection = agent.ctx.systemPrompt.section({
            name: PROMPT_SECTION,
            order: PROMPT_ORDER,
            interpolate: false,
            retirement: PROMPT_RETIREMENT,
            text: () => buildPromptText(agent),
          })
          return () => {
            installed.delete(agent)
            const dispose = disposeSection
            disposeSection = undefined
            for (const [off, label] of [[dispose, 'orchestrator prompt'], [disposeAck, 'batch acknowledgement tool']]) {
              try {
                off?.()
              } catch (error) {
                ctx.logger.warn(`oh-my-dsh: failed to remove the ${label} from an agent`, error)
              }
            }
          }
        }, 'oh-my-dsh: orchestrator prompt')
        installed.set(agent, () => {
          installed.delete(agent)
          try {
            release()
          } catch (error) {
            ctx.logger.warn('oh-my-dsh: failed to remove the orchestrator prompt from an agent', error)
          }
        })
      } catch (error) {
        try {
          disposeAck?.()
        } catch (cleanupError) {
          ctx.logger.warn('oh-my-dsh: failed to remove a partially installed batch acknowledgement tool', cleanupError)
        }
        ctx.logger.warn('oh-my-dsh: failed to install the orchestrator prompt on an agent', error)
      }
    }
    for (const agent of ctx.agents.list()) install(agent)
    const offSessionEvent = ctx.on('session/event', (session, event) => {
      if (event.type !== 'user/message' && event.type !== 'turn/end') return
      for (const batch of batches) {
        if (batch.root.session !== session) continue
        if (event.type === 'user/message') {
          if (event.data.id === batch.id && event.data.source.kind === BATCH_SOURCE) {
            deliveredById.set(batch.id, { root: batch.root, count: batch.ready.length })
            dropBatch(batch)
          } else if (event.data.source.kind === 'user') {
            batch.paused = false
          }
        } else if (batch.queued && !batch.root.inbox.nextTurn.some(message => message.id === batch.id)) {
          // Rejected/filtered inbox claims never committed a user/message.
          // If the user stopped the turn, don't immediately wake it again.
          batch.queued = false
          batch.paused = event.data.reason.kind === 'aborted'
        }
      }
    })
    const offDiscarded = ctx.on('agent/inbox/discarded', ({ agent, message }) => {
      for (const batch of batches) {
        if (batch.root !== agent || batch.id !== message.id) continue
        batch.queued = false
        batch.paused = true
      }
    })
    const offStatus = ctx.on('agent/status', ({ agent, status }) => {
      if (status !== 'idle') return
      for (const batch of batches) {
        if (batch.root !== agent) continue
        if (batch.pending.size === 0) batch.sealed = true
        scheduleBatchFlush(batch)
      }
    })
    const offDisposed = ctx.on('agent/disposed', ({ agent }) => {
      for (const record of [...(tasksByRoot.get(agent) ?? [])]) settleTask(agent, record)
      for (const batch of [...batches]) {
        if (batch.root === agent) dropBatch(batch)
      }
      for (const [id, delivery] of deliveredById) {
        if (delivery.root === agent) deliveredById.delete(id)
      }
    })
    const offCreated = ctx.on('agent/created', async ({ agent, source, signal }) => {
      if (!isOrchestratorRoot(agent)) return
      install(agent)
      if (source !== 'startup' || !readEnabled()) return
      const route = readOrchestratorRoute()
      if (route === null) return
      await applyOrchestratorModel(agent, route, signal)
    })
    return () => {
      for (const off of [offStatus, offDisposed, offSessionEvent, offDiscarded]) {
        try {
          off()
        } catch (error) {
          ctx.logger.warn('oh-my-dsh: failed to stop orchestration task listeners', error)
        }
      }
      try {
        offCreated()
      } catch (error) {
        ctx.logger.warn('oh-my-dsh: failed to stop watching new main chats', error)
      }
      for (const release of [...installed.values()]) release()
      installed.clear()
      deliveredById.clear()
      for (const batch of [...batches]) dropBatch(batch)
      for (const [agent, records] of [...tasksByRoot]) {
        for (const record of [...records]) settleTask(agent, record)
      }
    }
  }, 'oh-my-dsh: root orchestrator agents')
}
