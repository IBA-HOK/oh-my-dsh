/**
 * Host half of Oh My DSH: makes each main chat an orchestrator and exposes
 * `delegate_role` for configured specialist roles. Every setting is a volatile
 * Config field so the browser settings page can update it in place.
 */
import z from '@deepseek-ai/schemastery'

export const name = 'oh-my-dsh'
export const inject = ['tools', 'subagents', 'systemPrompt', 'agents']

const ROLE_IDS = ['architect', 'implementer', 'reviewer', 'researcher']
const TOOL_NAME = 'delegate_role'
const PROVIDER = 'spawn'
const PROMPT_SECTION = 'oh-my-dsh:orchestrator'
const PROMPT_ORDER = 2750
const MAX_PARALLEL = 32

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
  + 'A subagent result is evidence to verify, not an answer to forward blindly.'

const ORCHESTRATOR_FLOW =
  'For each `delegate_role` call, write a self-contained task: context, scope, constraints, acceptance criteria, '
  + 'and exactly what the role should return. The child starts with an empty conversation and does not see this chat. '
  + 'Start independent delegations together in one assistant response and keep doing useful work while they run. '
  + 'When only waiting for their results remains, end your turn instead of polling; completion notices arrive in a later turn. '
  + 'Collect every result required for the final answer before finishing.'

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

  const buildPromptText = () => {
    if (!readEnabled()) return ''
    const active = readRoleStates().filter(role => role.enabled)
    if (active.length === 0) return ''
    const roleLines = active
      .map(role => `- \`${role.id}\`: ${ROLE_SUMMARIES[role.id]}`)
      .join('\n')
    const paragraphs = [
      ORCHESTRATOR_INTRO,
      `Available specialist roles for \`${TOOL_NAME}\`:\n${roleLines}`,
      ORCHESTRATOR_FLOW,
      `Concurrency budget: at most ${readMaxParallel()} role task(s) started through \`${TOOL_NAME}\` may be unsettled at once. `
        + 'When the budget is full, wait for a completion notice or continue useful work yourself.',
      delegationGuidance(readMode(), active),
    ]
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

  // Track the role tasks this plugin started until their activations settle.
  const liveByRoot = new Map()
  const releaseSlot = (rootId) => {
    const current = liveByRoot.get(rootId) ?? 0
    if (current <= 1) liveByRoot.delete(rootId)
    else liveByRoot.set(rootId, current - 1)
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
        if (!/^[a-z][a-z0-9-]{0,31}$/.test(childName) || childName === 'lead') {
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
      + 'Returns the child agent\'s name immediately; the final result arrives later in a completion notice. '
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
          description: 'Optional short name for the child, unique among your children: 1–32 lowercase letters, digits, or hyphens, starting with a letter; "lead" is reserved.',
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
          text: `started subagent ${value.name} as ${value.role} (${modelText}); it runs in the background and a completion notice will arrive when it finishes.`,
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

      const limit = readMaxParallel()
      const rootId = agent.id
      const live = liveByRoot.get(rootId) ?? 0
      if (live >= limit) {
        throw new Error(
          `delegate_role concurrency limit reached (${live}/${limit}) for this chat. `
          + 'Wait for a completion notice or raise "Concurrent role tasks" in Settings → Agent orchestration before starting more role tasks.',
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

      liveByRoot.set(rootId, live + 1)
      let released = false
      const release = () => {
        if (released) return
        released = true
        releaseSlot(rootId)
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
        const promptText = `${ROLE_PROMPTS[input.role]}\n\nTask:\n${input.task}`
        const activation = await ctx.subagents.startActivation({
          provider: PROVIDER,
          label: input.role,
          prompt: [{ type: 'text', text: promptText }],
          parent: agent,
          signal: exec.signal,
          delivery: 'parent',
          maxDepth: 1,
          ...(input.childName === undefined ? {} : { name: input.childName }),
          ...(route === null ? {} : {
            agentOptions: {
              provider: route.provider,
              model: route.model,
              ...(route.reasoningEffort === undefined ? {} : { reasoningEffort: route.reasoningEffort }),
            },
          }),
        })
        const settle = () => { release() }
        Promise.resolve(activation.result).then(settle, settle)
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
    for (const key of ['enabled', 'roles']) {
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
  // receive the configured orchestrator model. Child agents never do.
  ctx.effect(() => {
    const installed = new Map()
    const install = (agent) => {
      if (!isOrchestratorRoot(agent) || installed.has(agent)) return
      let disposeSection
      const release = agent.ctx.effect(() => {
        disposeSection = agent.ctx.systemPrompt.section({
          name: PROMPT_SECTION,
          order: PROMPT_ORDER,
          interpolate: false,
          text: buildPromptText,
        })
        return () => {
          installed.delete(agent)
          const dispose = disposeSection
          disposeSection = undefined
          if (typeof dispose !== 'function') return
          try {
            dispose()
          } catch (error) {
            ctx.logger.warn('oh-my-dsh: failed to remove the orchestrator prompt from an agent', error)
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
    }
    for (const agent of ctx.agents.list()) install(agent)
    const offCreated = ctx.on('agent/created', async ({ agent, source, signal }) => {
      if (!isOrchestratorRoot(agent)) return
      install(agent)
      if (source !== 'startup' || !readEnabled()) return
      const route = readOrchestratorRoute()
      if (route === null) return
      await applyOrchestratorModel(agent, route, signal)
    })
    return () => {
      try {
        offCreated()
      } catch (error) {
        ctx.logger.warn('oh-my-dsh: failed to stop watching new main chats', error)
      }
      for (const release of [...installed.values()]) release()
      installed.clear()
    }
  }, 'oh-my-dsh: root orchestrator agents')
}
