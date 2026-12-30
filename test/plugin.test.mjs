import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Config, apply } from '../index.js'

const OK_MODEL_INFO = {
  id: 'model-1',
  name: 'Model One',
  reasoning: { efforts: [{ id: 'high', name: 'High' }, { id: 'max', name: 'Max' }], defaultEffort: 'high' },
}

function createRef(value, options = {}) {
  const listeners = new Set()
  return {
    get: () => value,
    set(next) {
      value = next
      for (const listener of [...listeners]) listener()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
        if (options.failUnsubscribe === true) throw new Error(`unsubscribe failed for ${options.label ?? 'ref'}`)
      }
    },
  }
}

function createRole(enabled = true) {
  return { enabled, provider: '', model: '', reasoningEffort: '' }
}

function createConfig(options = {}) {
  const ref = (value, label) => createRef(value, {
    failUnsubscribe: options.failUnsubscribe === true,
    label,
  })
  return {
    enabled: ref(true, 'enabled'),
    delegationMode: ref('balanced', 'delegationMode'),
    maxParallel: ref(4, 'maxParallel'),
    aggregateSubagentResults: ref(options.aggregateSubagentResults ?? true, 'aggregateSubagentResults'),
    orchestratorModel: ref({ provider: '', model: '', reasoningEffort: '' }, 'orchestratorModel'),
    roles: ref({
      architect: createRole(),
      implementer: createRole(),
      reviewer: createRole(),
      researcher: createRole(),
    }, 'roles'),
    customInstructions: ref('', 'customInstructions'),
  }
}

function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

function flush() {
  return new Promise(resolve => setImmediate(resolve))
}

function hasWarning(host, pattern) {
  return host.warnings.some(args => pattern.test(args.map(value => (
    value instanceof Error ? value.message : String(value)
  )).join(' ')))
}

function createAgent(id = 'root-1', header = { origin: undefined, parentSession: undefined }, options = {}) {
  const sections = new Map()
  const tools = new Map()
  const selected = []
  const followups = []
  const disposers = []
  const sessionHeader = { isSeeded: false, ...header }
  const agentOptions = options.agentOptions ?? {}
  const requestHeader = options.requestHeader
  let recordedSelection = options.selectedModel
  const optionsRoute = () => {
    const provider = typeof agentOptions.provider === 'string' ? agentOptions.provider : ''
    const model = typeof agentOptions.model === 'string' ? agentOptions.model : ''
    if (provider === '' || model === '') return undefined
    const reasoningEffort = typeof agentOptions.reasoningEffort === 'string' ? agentOptions.reasoningEffort : ''
    return { provider, model, ...(reasoningEffort === '' ? {} : { reasoningEffort }) }
  }
  const agent = {
    id,
    options: agentOptions,
    status: options.status ?? 'running',
    inbox: { nextStep: [], nextTurn: [] },
    followup(message) {
      options.beforeFollowup?.(message)
      followups.push(message)
      agent.inbox.nextTurn.push(message)
      options.afterFollowup?.(message)
    },
    wake() { options.onWake?.() },
    session: {
      header: sessionHeader,
      requestHeader() {
        return typeof requestHeader === 'function' ? requestHeader() : requestHeader
      },
    },
    ctx: {
      tools: {
        register(definition) {
          tools.set(definition.name, definition)
          return () => tools.delete(definition.name)
        },
      },
      effect(callback) {
        const dispose = callback()
        let done = false
        const off = () => {
          if (done) return
          done = true
          if (typeof dispose === 'function') dispose()
        }
        disposers.push(off)
        return off
      },
      systemPrompt: {
        section(definition) {
          sections.set(definition.name, definition)
          return () => {
            sections.delete(definition.name)
            if (options.failSectionDispose === true) throw new Error('section dispose failed')
          }
        },
      },
    },
    model: {
      current() {
        if (recordedSelection !== undefined) return { ...recordedSelection }
        return optionsRoute()
      },
      select(selection) {
        recordedSelection = { ...selection }
        selected.push(selection)
      },
    },
  }
  return {
    agent,
    sections,
    tools,
    selected,
    followups,
    dispose() { for (const off of [...disposers].reverse()) off() },
  }
}

function createHost(options = {}) {
  const tools = new Map()
  const guards = new Set()
  const listeners = new Map()
  const cleanups = []
  const starts = []
  const pending = []
  const agents = []
  const modelCalls = []
  const warnings = []
  let failNextStart = false
  let failNextToolUnregister = false
  const llm = options.llm === false ? undefined : {
    async resolveModelInfo(provider, model, ...rest) {
      modelCalls.push({ provider, model })
      if (options.resolveModelInfo) return options.resolveModelInfo(provider, model, ...rest)
      if (provider === 'missing' || model === 'missing') throw new Error('route not registered')
      return OK_MODEL_INFO
    },
  }
  const ctx = {
    logger: { warn(...args) { warnings.push(args) } },
    agents: {
      list: () => agents.map(entry => entry.agent),
      get: id => agents.map(entry => entry.agent).find(agent => agent.id === id),
    },
    tools: {
      guard(check) {
        guards.add(check)
        return () => guards.delete(check)
      },
      register(definition) {
        if (tools.has(definition.name)) throw new Error(`duplicate tool ${definition.name}`)
        tools.set(definition.name, definition)
        return () => {
          tools.delete(definition.name)
          if (failNextToolUnregister) {
            failNextToolUnregister = false
            throw new Error('tool unregister failed')
          }
        }
      },
    },
    subagents: {
      resolveMaxDepth(configured) {
        assert.equal(configured, undefined)
        return options.maxDepth ?? 1
      },
      async startActivation(spec) {
        starts.push(spec)
        if (typeof options.beforeStart === 'function') {
          const custom = await options.beforeStart(spec, starts.length)
          if (custom instanceof Error) throw custom
          if (custom !== undefined) return custom
        }
        if (failNextStart) {
          failNextStart = false
          throw new Error('start failed')
        }
        const result = options.deferredStarts === false ? Promise.resolve({ status: 'completed' }) : deferred()
        if (options.deferredStarts !== false) pending.push(result)
        return {
          childId: spec.childId ?? `child-${starts.length}`,
          name: spec.name ?? `${spec.label}-${starts.length}`,
          messageId: `message-${starts.length}`,
          result: result.promise,
          dispose: async () => {},
        }
      },
      capacityOf() {
        return options.capacityOf?.() ?? { running: 0, limit: 8 }
      },
    },
    get(service) {
      return service === 'llm' ? llm : undefined
    },
    effect(callback) {
      const dispose = callback()
      if (typeof dispose === 'function') cleanups.push(dispose)
      return dispose
    },
    on(event, listener) {
      const list = listeners.get(event) ?? []
      list.push(listener)
      listeners.set(event, list)
      return () => {
        const index = list.indexOf(listener)
        if (index >= 0) list.splice(index, 1)
      }
    },
  }
  const config = createConfig(options)
  apply(ctx, config)
  return {
    ctx,
    config,
    tools,
    checkGuards(exec) {
      for (const guard of guards) {
        const denial = guard(exec)
        if (denial !== undefined) return denial
      }
    },
    starts,
    pending,
    agents,
    modelCalls,
    warnings,
    failNextStart() { failNextStart = true },
    failNextToolUnregister() { failNextToolUnregister = true },
    async emit(event, ...args) {
      for (const listener of [...(listeners.get(event) ?? [])]) await listener(...args)
    },
    dispose() {
      for (const cleanup of [...cleanups].reverse()) cleanup()
      cleanups.length = 0
      for (const entry of agents) entry.dispose()
    },
  }
}

function signal() {
  return new AbortController().signal
}

test('Config declares the expected defaults and volatile fields', () => {
  const resolved = Config({})
  assert.equal(resolved.enabled.get(), true)
  assert.equal(resolved.delegationMode.get(), 'balanced')
  assert.equal(resolved.maxParallel.get(), 4)
  assert.equal(resolved.aggregateSubagentResults.get(), true)
  assert.deepEqual(resolved.orchestratorModel.get(), { provider: '', model: '', reasoningEffort: '' })
  const roles = resolved.roles.get()
  assert.deepEqual(Object.keys(roles).sort(), ['architect', 'implementer', 'researcher', 'reviewer'])
  assert.equal(roles.reviewer.enabled, true)
  assert.equal(resolved.customInstructions.get(), '')
})

test('main-chat prompt is installed only for roots and follows configuration', async () => {
  const host = createHost()
  const root = createAgent()
  host.agents.push(root)
  await host.emit('agent/created', { agent: root.agent, source: 'startup' })
  const section = root.sections.get('oh-my-dsh:orchestrator')
  assert.ok(section)
  assert.equal(section.order, 2750)
  assert.equal(section.interpolate, false)
  const text = section.text()
  assert.match(text, /main-chat orchestrator/)
  assert.match(text, /`architect`/)
  assert.match(text, /at most 4 role task/)
  assert.match(text, /Delegation style: balanced/)
  assert.match(text, /Do not redo or edit files/)
  assert.match(text, /end your turn/)
  assert.match(text, /combined subagent-results prompt/)
  assert.match(text, /Active role tasks right now: 0\/4/)
  assert.match(text, /throughout long sessions/)

  host.config.aggregateSubagentResults.set(false)
  assert.match(root.sections.get('oh-my-dsh:orchestrator').text(), /each subagent completion notice/)
  host.config.aggregateSubagentResults.set(true)

  host.config.delegationMode.set('delegate')
  host.config.maxParallel.set(2)
  host.config.customInstructions.set('Keep {{literal}} braces.')
  const updated = root.sections.get('oh-my-dsh:orchestrator').text()
  assert.match(updated, /Delegation style: delegation-first/)
  assert.match(updated, /at most 2 role task/)
  assert.match(updated, /Keep \{\{literal\}\} braces\./)

  const child = createAgent('child-1', { origin: 'subagent', parentSession: 'root-1' })
  await host.emit('agent/created', { agent: child.agent, source: 'startup' })
  assert.equal(child.sections.has('oh-my-dsh:orchestrator'), false)

  const side = createAgent('side-1', { origin: 'side', parentSession: undefined })
  await host.emit('agent/created', { agent: side.agent, source: 'startup' })
  assert.equal(side.sections.has('oh-my-dsh:orchestrator'), false)
})

test('orchestrator model is applied only to new main chats', async () => {
  const host = createHost()
  const route = { provider: 'opencode-go', model: 'deepseek-v4.1-flash', reasoningEffort: 'max' }
  host.config.orchestratorModel.set(route)
  const fresh = createAgent('fresh')
  host.agents.push(fresh)
  await host.emit('agent/created', { agent: fresh.agent, source: 'startup' })
  assert.deepEqual(fresh.selected, [route])
  assert.deepEqual(host.modelCalls, [{ provider: 'opencode-go', model: 'deepseek-v4.1-flash' }])

  const resumed = createAgent('resumed')
  host.agents.push(resumed)
  await host.emit('agent/created', { agent: resumed.agent, source: 'resume' })
  assert.deepEqual(resumed.selected, [])

  const child = createAgent('child', { origin: 'subagent', parentSession: 'fresh' })
  host.agents.push(child)
  await host.emit('agent/created', { agent: child.agent, source: 'startup' })
  assert.deepEqual(child.selected, [])

  host.config.orchestratorModel.set({ provider: '', model: 'ignored', reasoningEffort: '' })
  const incomplete = createAgent('incomplete')
  host.agents.push(incomplete)
  await host.emit('agent/created', { agent: incomplete.agent, source: 'startup' })
  assert.deepEqual(incomplete.selected, [])
  assert.equal(host.modelCalls.length, 1)
})

test('delegate_role starts a role subagent with its configured route', async () => {
  const host = createHost()
  const root = createAgent()
  host.agents.push(root)
  await host.emit('agent/created', { agent: root.agent, source: 'startup' })
  host.config.roles.set({
    architect: { enabled: true, provider: 'opencode-go', model: 'deepseek-v4.1-flash', reasoningEffort: 'max' },
    implementer: createRole(),
    reviewer: createRole(false),
    researcher: createRole(),
  })
  const tool = host.tools.get('delegate_role')
  assert.ok(tool)
  assert.deepEqual(tool.parameters.properties.role.enum, ['architect', 'implementer', 'researcher'])
  const value = await tool.execute(
    { role: 'architect', task: 'Design the cache invalidation fix.', name: 'planner' },
    { agent: root.agent, signal: signal() },
  )
  assert.deepEqual(value, {
    name: 'planner',
    role: 'architect',
    model: 'opencode-go/deepseek-v4.1-flash',
    effort: 'max',
  })
  assert.equal(host.starts.length, 1)
  const spec = host.starts[0]
  assert.equal(spec.provider, 'spawn')
  assert.equal(spec.parent, root.agent)
  assert.equal(spec.label, 'architect')
  assert.equal(spec.name, 'planner')
  assert.equal(spec.delivery, 'caller')
  assert.equal(spec.maxDepth, 1)
  assert.deepEqual(spec.agentOptions, {
    provider: 'opencode-go',
    model: 'deepseek-v4.1-flash',
    reasoningEffort: 'max',
  })
  assert.match(spec.prompt[0].text, /architect specialist/)
  assert.match(spec.prompt[0].text, /Design the cache invalidation fix\./)
  assert.equal(tool.output.render({}, value)[0].type, 'text')
  assert.match(tool.output.render({}, value)[0].text, /started subagent planner as architect/)
  host.pending[0].resolve({ status: 'completed' })
})

test('inherited role model omits agentOptions and render explains inheritance', async () => {
  const host = createHost()
  const root = createAgent()
  host.agents.push(root)
  await host.emit('agent/created', { agent: root.agent, source: 'startup' })
  const tool = host.tools.get('delegate_role')
  const value = await tool.execute(
    { role: 'researcher', task: 'Find the documented configuration path.' },
    { agent: root.agent, signal: signal() },
  )
  assert.equal(value.model, 'inherit')
  assert.equal('agentOptions' in host.starts[0], false)
  assert.match(tool.output.render({}, value)[0].text, /inherits the main-chat model/)
  host.pending[0].resolve({ status: 'completed' })
})

test('invalid roles, names, models, and reasoning efforts are rejected', async () => {
  const host = createHost()
  const root = createAgent()
  host.agents.push(root)
  await host.emit('agent/created', { agent: root.agent, source: 'startup' })
  host.config.roles.set({
    architect: { enabled: true, provider: 'missing', model: 'route', reasoningEffort: '' },
    implementer: { enabled: true, provider: 'opencode-go', model: 'model-1', reasoningEffort: 'low' },
    reviewer: createRole(false),
    researcher: createRole(),
  })
  const tool = host.tools.get('delegate_role')
  const exec = { agent: root.agent, signal: signal() }
  await assert.rejects(tool.execute({ role: 'reviewer', task: 'Review.' }, exec), /Role "reviewer" is not enabled/)
  await assert.rejects(tool.execute({ role: 'architect', task: '   ' }, exec), /non-empty "task"/)
  await assert.rejects(tool.execute({ role: 'architect', task: 'Plan.' }, exec), /is unavailable: route not registered/)
  await assert.rejects(tool.execute({ role: 'implementer', task: 'Build.' }, exec), /reasoning effort "low" is not offered/)
  await assert.rejects(tool.execute({ role: 'architect', task: 'Plan.', name: 'Bad_Name' }, exec), /lowercase letters/)
  await assert.rejects(tool.execute({ role: 'architect', task: 'Plan.', name: 'lead' }, exec), /must not be "lead"/)
  assert.equal(host.starts.length, 0)

  // Every pre-start rejection released its concurrency reservation.
  host.config.maxParallel.set(1)
  host.config.roles.set({
    architect: createRole(),
    implementer: createRole(),
    reviewer: createRole(),
    researcher: createRole(),
  })
  const first = await tool.execute({ role: 'architect', task: 'First.' }, exec)
  assert.equal(first.name, 'architect-1')
  await assert.rejects(tool.execute({ role: 'reviewer', task: 'Second.' }, exec), /concurrency limit reached \(1\/1\)/)
  host.pending[0].resolve({ status: 'completed' })
  await Promise.resolve()
  await Promise.resolve()
  const second = await tool.execute({ role: 'reviewer', task: 'Second.' }, exec)
  assert.equal(second.name, 'reviewer-2')
  host.pending[1].resolve({ status: 'completed' })
})

test('delegate_role refuses child agents and disabled max-depth policy', async () => {
  const host = createHost()
  const root = createAgent()
  const child = createAgent('child-1', { origin: 'subagent', parentSession: 'root-1' })
  host.agents.push(root, child)
  await host.emit('agent/created', { agent: root.agent, source: 'startup' })
  const tool = host.tools.get('delegate_role')
  await assert.rejects(
    tool.execute({ role: 'architect', task: 'Nested work.' }, { agent: child.agent, signal: signal() }),
    /only be called from the main chat orchestrator/,
  )

  const blocked = createHost({ maxDepth: 0 })
  const blockedRoot = createAgent()
  blocked.agents.push(blockedRoot)
  await blocked.emit('agent/created', { agent: blockedRoot.agent, source: 'startup' })
  await assert.rejects(
    blocked.tools.get('delegate_role').execute(
      { role: 'architect', task: 'Plan.' },
      { agent: blockedRoot.agent, signal: signal() },
    ),
    /max-depth setting \(0\)/,
  )
  assert.equal(blocked.starts.length, 0)
})

test('live configuration updates add and remove delegate_role and prompt guidance', async () => {
  const host = createHost()
  const root = createAgent()
  host.agents.push(root)
  await host.emit('agent/created', { agent: root.agent, source: 'startup' })
  assert.ok(host.tools.has('delegate_role'))

  host.config.enabled.set(false)
  assert.equal(host.tools.has('delegate_role'), false)
  assert.equal(root.sections.get('oh-my-dsh:orchestrator').text(), '')

  host.config.enabled.set(true)
  assert.ok(host.tools.has('delegate_role'))
  assert.match(root.sections.get('oh-my-dsh:orchestrator').text(), /main-chat orchestrator/)

  host.config.roles.set({
    architect: createRole(false),
    implementer: createRole(false),
    reviewer: createRole(false),
    researcher: createRole(false),
  })
  assert.equal(host.tools.has('delegate_role'), false)
  assert.equal(root.sections.get('oh-my-dsh:orchestrator').text(), '')

  host.dispose()
  assert.equal(root.sections.has('oh-my-dsh:orchestrator'), false)
  assert.equal(host.tools.has('delegate_role'), false)
})

test('delegation-first guidance names only enabled roles', async () => {
  const host = createHost()
  const root = createAgent()
  host.agents.push(root)
  await host.emit('agent/created', { agent: root.agent, source: 'startup' })
  host.config.delegationMode.set('delegate')
  let text = root.sections.get('oh-my-dsh:orchestrator').text()
  assert.match(text, /Delegation style: delegation-first/)
  assert.match(
    text,
    /use the architect to plan, the implementer to execute, the reviewer to verify, and the researcher to investigate/,
  )

  host.config.roles.set({
    architect: createRole(true),
    implementer: createRole(false),
    reviewer: createRole(true),
    researcher: createRole(false),
  })
  text = root.sections.get('oh-my-dsh:orchestrator').text()
  assert.match(text, /use the architect to plan, and the reviewer to verify/)
  assert.doesNotMatch(text, /implementer|researcher/)

  host.config.roles.set({
    architect: createRole(false),
    implementer: createRole(true),
    reviewer: createRole(false),
    researcher: createRole(false),
  })
  text = root.sections.get('oh-my-dsh:orchestrator').text()
  assert.match(text, /use the implementer to execute while/)
  assert.doesNotMatch(text, /architect|reviewer|researcher/)
})

test('explicit role routes require the llm service and release their slot', async () => {
  const host = createHost({ llm: false })
  const root = createAgent()
  host.agents.push(root)
  await host.emit('agent/created', { agent: root.agent, source: 'startup' })
  host.config.maxParallel.set(1)
  host.config.roles.set({
    architect: { enabled: true, provider: 'opencode-go', model: 'deepseek-v4.1-flash', reasoningEffort: 'max' },
    implementer: createRole(),
    reviewer: createRole(),
    researcher: createRole(),
  })
  const exec = { agent: root.agent, signal: signal() }
  await assert.rejects(
    host.tools.get('delegate_role').execute({ role: 'architect', task: 'Plan.' }, exec),
    /llm service is unavailable/,
  )
  assert.equal(host.starts.length, 0)

  host.config.roles.set({
    architect: createRole(),
    implementer: createRole(),
    reviewer: createRole(),
    researcher: createRole(),
  })
  const value = await host.tools.get('delegate_role').execute({ role: 'architect', task: 'Plan again.' }, exec)
  assert.equal(value.model, 'inherit')
  assert.equal(host.starts.length, 1)
  host.pending[0].resolve({ status: 'completed' })
  await flush()
})

test('maxParallel caps concurrent role tasks at 32 and reopens after settlement', async () => {
  const host = createHost()
  const root = createAgent()
  host.agents.push(root)
  await host.emit('agent/created', { agent: root.agent, source: 'startup' })
  host.config.maxParallel.set(32)
  assert.match(root.sections.get('oh-my-dsh:orchestrator').text(), /at most 32 role task/)
  const tool = host.tools.get('delegate_role')
  const exec = { agent: root.agent, signal: signal() }
  const values = await Promise.all(Array.from({ length: 32 }, (_, index) => (
    tool.execute({ role: 'architect', task: `Task ${index}.` }, exec)
  )))
  assert.equal(values.length, 32)
  assert.equal(host.starts.length, 32)
  await assert.rejects(
    tool.execute({ role: 'architect', task: 'Over budget.' }, exec),
    /concurrency limit reached \(32\/32\)/,
  )
  assert.equal(host.starts.length, 32)

  host.pending[0].resolve({ status: 'completed' })
  await flush()
  const after = await tool.execute({ role: 'architect', task: 'After settlement.' }, exec)
  assert.equal(after.name, 'architect-33')
  assert.equal(host.starts.length, 33)
  for (const entry of host.pending.slice(1)) entry.resolve({ status: 'completed' })
  await flush()
})

test('failed, rejected, and aborted starts release their concurrency slots', async () => {
  const host = createHost()
  const root = createAgent()
  host.agents.push(root)
  await host.emit('agent/created', { agent: root.agent, source: 'startup' })
  host.config.maxParallel.set(1)
  const tool = host.tools.get('delegate_role')
  const exec = { agent: root.agent, signal: signal() }

  await tool.execute({ role: 'architect', task: 'First.' }, exec)
  host.pending[0].reject(new Error('child failed'))
  await flush()

  host.failNextStart()
  await assert.rejects(tool.execute({ role: 'architect', task: 'Second.' }, exec), /start failed/)

  const aborted = new AbortController()
  aborted.abort()
  await assert.rejects(
    tool.execute({ role: 'architect', task: 'Third.' }, { agent: root.agent, signal: aborted.signal }),
    /abort/i,
  )
  assert.equal(host.starts.length, 2)

  const value = await tool.execute({ role: 'architect', task: 'Fourth.' }, exec)
  assert.equal(value.name, 'architect-3')
  assert.equal(host.starts.length, 3)
  host.pending[1].resolve({ status: 'completed' })
  await flush()
})

test('cancellation during route validation releases the concurrency slot', async () => {
  const validation = deferred()
  const host = createHost({ resolveModelInfo: () => validation.promise })
  const root = createAgent()
  host.agents.push(root)
  await host.emit('agent/created', { agent: root.agent, source: 'startup' })
  host.config.maxParallel.set(1)
  host.config.roles.set({
    architect: { enabled: true, provider: 'opencode-go', model: 'deepseek-v4.1-flash', reasoningEffort: 'max' },
    implementer: createRole(),
    reviewer: createRole(),
    researcher: createRole(),
  })
  const controller = new AbortController()
  const pending = host.tools.get('delegate_role').execute(
    { role: 'architect', task: 'Plan slowly.' },
    { agent: root.agent, signal: controller.signal },
  )
  const rejected = assert.rejects(pending, /abort/i)
  await Promise.resolve()
  assert.equal(host.starts.length, 0)
  controller.abort()
  validation.resolve(OK_MODEL_INFO)
  await rejected
  assert.equal(host.starts.length, 0)

  const value = await host.tools.get('delegate_role').execute(
    { role: 'architect', task: 'Plan now.' },
    { agent: root.agent, signal: signal() },
  )
  assert.equal(value.name, 'architect-1')
  assert.equal(host.starts.length, 1)
  host.pending[0].resolve({ status: 'completed' })
  await flush()
})

test('main-chat model validation failures warn and keep the default model', async () => {
  const host = createHost()
  host.config.orchestratorModel.set({ provider: 'opencode-go', model: 'deepseek-v4.1-flash', reasoningEffort: 'low' })
  const badEffort = createAgent('bad-effort')
  host.agents.push(badEffort)
  await host.emit('agent/created', { agent: badEffort.agent, source: 'startup' })
  assert.deepEqual(badEffort.selected, [])
  assert.ok(hasWarning(host, /reasoning effort "low" is not offered/))

  host.config.orchestratorModel.set({ provider: 'missing', model: 'route', reasoningEffort: '' })
  const missingProvider = createAgent('missing-provider')
  host.agents.push(missingProvider)
  await host.emit('agent/created', { agent: missingProvider.agent, source: 'startup' })
  assert.deepEqual(missingProvider.selected, [])
  assert.ok(hasWarning(host, /could not apply the configured main-chat model \(missing\/route\): route not registered/))

  const noLlm = createHost({ llm: false })
  noLlm.config.orchestratorModel.set({ provider: 'opencode-go', model: 'deepseek-v4.1-flash', reasoningEffort: 'max' })
  const fallback = createAgent('fallback')
  noLlm.agents.push(fallback)
  await noLlm.emit('agent/created', { agent: fallback.agent, source: 'startup' })
  assert.deepEqual(fallback.selected, [])
  assert.ok(hasWarning(noLlm, /llm service is unavailable/))
})

test('main-chat model waits for validation and respects fresh default options', async () => {
  const validation = deferred()
  const host = createHost({ resolveModelInfo: () => validation.promise })
  const route = { provider: 'opencode-go', model: 'deepseek-v4.1-flash', reasoningEffort: 'max' }
  host.config.orchestratorModel.set(route)
  const fresh = createAgent('fresh', undefined, {
    agentOptions: { provider: 'default-provider', model: 'default-model', reasoningEffort: 'high' },
  })
  host.agents.push(fresh)
  const emission = host.emit('agent/created', { agent: fresh.agent, source: 'startup' })
  await Promise.resolve()
  assert.equal(host.modelCalls.length, 1)
  assert.deepEqual(fresh.selected, [])
  validation.resolve(OK_MODEL_INFO)
  await emission
  assert.deepEqual(fresh.selected, [route])
})

test('main-chat model is not applied over an already specified chat model', async () => {
  const host = createHost()
  const route = { provider: 'opencode-go', model: 'deepseek-v4.1-flash', reasoningEffort: 'max' }
  host.config.orchestratorModel.set(route)
  const seeded = createAgent('seeded', { isSeeded: true })
  const recorded = createAgent('recorded', undefined, {
    agentOptions: { provider: 'base', model: 'base-model' },
    selectedModel: { provider: 'chosen', model: 'chosen-model' },
  })
  const requested = createAgent('requested', undefined, {
    requestHeader: { config: { provider: 'base', model: 'base-model' } },
  })
  host.agents.push(seeded, recorded, requested)
  await host.emit('agent/created', { agent: seeded.agent, source: 'startup' })
  await host.emit('agent/created', { agent: recorded.agent, source: 'startup' })
  await host.emit('agent/created', { agent: requested.agent, source: 'startup' })
  assert.deepEqual(seeded.selected, [])
  assert.deepEqual(recorded.selected, [])
  assert.deepEqual(requested.selected, [])
  assert.equal(host.modelCalls.length, 0)
})

test('delegate_role unregisters and re-registers on live configuration changes', async () => {
  const host = createHost()
  const root = createAgent()
  host.agents.push(root)
  await host.emit('agent/created', { agent: root.agent, source: 'startup' })
  const initial = host.tools.get('delegate_role')
  host.config.enabled.set(false)
  assert.equal(host.tools.has('delegate_role'), false)
  host.config.enabled.set(true)
  const reenabled = host.tools.get('delegate_role')
  assert.ok(reenabled)
  assert.notEqual(reenabled, initial)

  host.config.roles.set({
    architect: createRole(false),
    implementer: createRole(),
    reviewer: createRole(false),
    researcher: createRole(false),
  })
  const narrowed = host.tools.get('delegate_role')
  assert.notEqual(narrowed, reenabled)
  assert.deepEqual(narrowed.parameters.properties.role.enum, ['implementer'])
  const value = await narrowed.execute({ role: 'implementer', task: 'Do the work.' }, { agent: root.agent, signal: signal() })
  assert.equal(value.name, 'implementer-1')
  host.pending[0].resolve({ status: 'completed' })
  await flush()

  host.config.roles.set({
    architect: createRole(false),
    implementer: createRole(false),
    reviewer: createRole(false),
    researcher: createRole(false),
  })
  assert.equal(host.tools.has('delegate_role'), false)
  host.config.roles.set({
    architect: createRole(false),
    implementer: createRole(),
    reviewer: createRole(false),
    researcher: createRole(false),
  })
  assert.ok(host.tools.has('delegate_role'))
  assert.deepEqual(host.tools.get('delegate_role').parameters.properties.role.enum, ['implementer'])

  host.dispose()
  assert.equal(host.tools.has('delegate_role'), false)
  host.config.enabled.set(false)
  host.config.enabled.set(true)
  assert.equal(host.tools.has('delegate_role'), false)
})

test('cleanup failures are logged and do not stop remaining cleanup', async () => {
  const watchers = createHost({ failUnsubscribe: true })
  const watchedRoot = createAgent('watched')
  watchers.agents.push(watchedRoot)
  await watchers.emit('agent/created', { agent: watchedRoot.agent, source: 'startup' })
  assert.doesNotThrow(() => watchers.dispose())
  assert.ok(hasWarning(watchers, /failed to stop watching orchestration settings/))
  assert.equal(watchers.tools.has('delegate_role'), false)

  const sectionHost = createHost()
  const sectionRoot = createAgent('section', undefined, { failSectionDispose: true })
  sectionHost.agents.push(sectionRoot)
  await sectionHost.emit('agent/created', { agent: sectionRoot.agent, source: 'startup' })
  assert.doesNotThrow(() => sectionHost.dispose())
  assert.ok(hasWarning(sectionHost, /failed to remove the orchestrator prompt from an agent/))
  assert.equal(sectionRoot.sections.has('oh-my-dsh:orchestrator'), false)

  const toolHost = createHost()
  const toolRoot = createAgent('tool')
  toolHost.agents.push(toolRoot)
  await toolHost.emit('agent/created', { agent: toolRoot.agent, source: 'startup' })
  toolHost.failNextToolUnregister()
  toolHost.config.roles.set({
    architect: createRole(true),
    implementer: createRole(),
    reviewer: createRole(false),
    researcher: createRole(),
  })
  assert.ok(hasWarning(toolHost, /failed to unregister delegate_role/))
  assert.deepEqual(
    toolHost.tools.get('delegate_role').parameters.properties.role.enum,
    ['architect', 'implementer', 'researcher'],
  )
  toolHost.dispose()
})

async function waitUntil(predicate, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error('condition was not met before timeout')
    await new Promise(resolve => setTimeout(resolve, 15))
  }
}

const completedResult = text => ({ output: [{ type: 'text', text }], stopReason: 'completed' })

test('OMO batch mode collects all role results and injects one prompt only after main output ends', async () => {
  const host = createHost()
  const root = createAgent('batch-root', undefined, { status: 'running' })
  host.agents.push(root)
  await host.emit('agent/created', { agent: root.agent, source: 'startup' })
  const tool = host.tools.get('delegate_role')
  const exec = { agent: root.agent, signal: signal() }

  await tool.execute({ role: 'researcher', task: 'First.', name: 'first-task' }, exec)
  await tool.execute({ role: 'reviewer', task: 'Second.', name: 'second-task' }, exec)
  await tool.execute({ role: 'architect', task: 'Third.', name: 'third-task' }, exec)
  assert.equal(host.starts.length, 3)
  for (const spec of host.starts) assert.equal(spec.delivery, 'caller')

  // Turn-stopping is not intercepted: main output is allowed to finish normally.
  await host.emit('agent/turn-stopping', { agent: root.agent, turn: 1, signal: signal() })

  host.pending[0].resolve(completedResult('alpha findings'))
  await flush()
  await new Promise(resolve => setTimeout(resolve, 280))
  assert.equal(root.followups.length, 0)

  host.pending[1].resolve(completedResult('beta findings'))
  await flush()
  await new Promise(resolve => setTimeout(resolve, 280))
  assert.equal(root.followups.length, 0)

  // Last result arrives while main is still running: do not inject mid-turn.
  host.pending[2].resolve(completedResult('gamma findings'))
  await flush()
  await new Promise(resolve => setTimeout(resolve, 300))
  assert.equal(root.followups.length, 0)
  assert.match(root.sections.get('oh-my-dsh:orchestrator').text(), /Active role tasks right now: 0\/4/)
  assert.match(root.sections.get('oh-my-dsh:orchestrator').text(), /Results awaiting delivery: 3/)

  // Main finishes its turn -> agent/status idle triggers one consolidated prompt.
  root.agent.status = 'idle'
  await host.emit('agent/status', { agent: root.agent, status: 'idle' })
  await waitUntil(() => root.followups.length === 1)
  assert.equal(root.followups.length, 1)
  const message = root.followups[0]
  assert.equal(message.role, 'user')
  assert.equal(message.source.kind, 'oh-my-dsh-batch')
  assert.equal(message.source.form, 'notice')
  assert.equal(typeof message.id, 'string')
  const text = message.content[0].text
  assert.match(text, /all 3 delegated role task\(s\)/)
  assert.match(text, /first-task/)
  assert.match(text, /second-task/)
  assert.match(text, /third-task/)
  assert.match(text, /alpha findings/)
  assert.match(text, /beta findings/)
  assert.match(text, /gamma findings/)
  assert.ok(text.includes(`Batch ID: ${message.id}`))
  const ack = root.tools.get('ack_role_batch')
  const args = { batchId: message.id }
  await assert.rejects(ack.execute(args, exec), /No delivered/)
  root.agent.inbox.nextTurn.shift()
  await assert.rejects(ack.execute(args, exec), /No delivered/)
  await host.emit('session/event', root.agent.session, { type: 'user/message', data: message })
  assert.match(root.sections.get('oh-my-dsh:orchestrator').text(), /Delivered batches awaiting verification: 1/)
  await assert.rejects(ack.execute(args, { agent: createAgent('another-root').agent }), /No delivered/)
  host.config.enabled.set(false)
  assert.match(root.sections.get('oh-my-dsh:orchestrator').text(), /Delivered batches awaiting verification: 1/)
  assert.match(await ack.execute(args, exec), /3 verified/)
  assert.equal(root.sections.get('oh-my-dsh:orchestrator').text(), '')
  await assert.rejects(ack.execute(args, exec), /No delivered/)
  host.dispose()
})

test('aggregate child guard runs before the activation receipt and protects only ordinary root messages', async () => {
  const root = createAgent('guard-root')
  const call = (childId, agent, message) => ({
    name: 'send_message', agent: { id: childId }, arguments: { agent, message },
  })
  const host = createHost({ beforeStart(spec) {
    assert.ok(spec.childId)
    assert.match(spec.prompt[0].text, /closing assistant response automatically/)
    assert.match(host.checkGuards(call(spec.childId, 'lead', 'Finished.')), /batches routine reports/)
    assert.match(host.checkGuards(call(spec.childId, root.agent.id, 'Working.')), /batches routine reports/)
    assert.match(host.checkGuards(call(spec.childId, 'lead', '[URGENT] ')), /batches routine reports/)
    assert.equal(host.checkGuards(call(spec.childId, 'lead', '[BLOCKER] Need the API contract.')), undefined)
    assert.equal(host.checkGuards(call(spec.childId, root.agent.id, '[URGENT] Stop using this branch.')), undefined)
    assert.equal(host.checkGuards(call(spec.childId, 'sibling', 'Can we agree on the API?')), undefined)
    assert.equal(host.checkGuards(call('normal-child', 'lead', 'Finished.')), undefined)
  } })
  host.agents.push(root)
  await host.tools.get('delegate_role').execute({ role: 'researcher', task: 'Example' }, { agent: root.agent, signal: signal() })
  const [{ childId }] = host.starts
  host.pending[0].resolve(completedResult('Closing report'))
  await flush()
  assert.equal(host.checkGuards(call(childId, 'lead', 'Follow-up on a later turn.')), undefined)
  host.dispose()
})

test('batch delivery retries before admission with a stable ID', async () => {
  const attempted = []
  const host = createHost()
  const root = createAgent('retry-root', undefined, {
    status: 'idle',
    beforeFollowup(message) {
      attempted.push(message.id)
      if (attempted.length === 1) throw new Error('temporary persistence failure')
    },
  })
  host.agents.push(root)
  await host.tools.get('delegate_role').execute({ role: 'researcher', task: 'Example' }, { agent: root.agent, signal: signal() })
  host.pending[0].resolve(completedResult('retained after failure'))
  await waitUntil(() => root.followups.length === 1)
  assert.deepEqual(attempted, [root.followups[0].id, root.followups[0].id])
  assert.match(root.followups[0].content[0].text, /retained after failure/)
  assert.ok(hasWarning(host, /failed to inject/))
  host.dispose()
})

test('a throw after inbox admission wakes the queued batch without duplicating it', async () => {
  let wakes = 0
  const host = createHost()
  const root = createAgent('accepted-root', undefined, {
    status: 'idle',
    afterFollowup() { throw new Error('inbox observer failed') },
    onWake() { wakes++ },
  })
  host.agents.push(root)
  await host.tools.get('delegate_role').execute({ role: 'researcher', task: 'Example' }, { agent: root.agent, signal: signal() })
  host.pending[0].resolve(completedResult('already accepted'))
  await waitUntil(() => wakes === 1)
  assert.equal(root.followups.length, 1)
  assert.equal(root.agent.inbox.nextTurn.length, 1)
  host.dispose()
})

test('cancelling before message admission retains the batch without automatically waking the chat', async () => {
  const host = createHost()
  const root = createAgent('cancel-root', undefined, { status: 'idle' })
  host.agents.push(root)
  await host.emit('agent/created', { agent: root.agent, source: 'startup' })
  const exec = { agent: root.agent, signal: signal() }
  await host.tools.get('delegate_role').execute({ role: 'researcher', task: 'Example' }, exec)
  host.pending[0].resolve(completedResult('retained after stop'))
  await waitUntil(() => root.followups.length === 1)
  const [message] = root.followups
  const args = { batchId: message.id }
  root.agent.inbox.nextTurn.shift()
  await host.emit('session/event', root.agent.session, { type: 'turn/end', data: { reason: { kind: 'aborted' } } })
  await host.emit('agent/status', { agent: root.agent, status: 'idle' })
  await new Promise(resolve => setTimeout(resolve, 280))
  assert.equal(root.followups.length, 1)
  await assert.rejects(root.tools.get('ack_role_batch').execute(args, exec), /No delivered/)
  await host.emit('session/event', root.agent.session, { type: 'user/message', data: { source: { kind: 'user' } } })
  await host.emit('agent/status', { agent: root.agent, status: 'idle' })
  await waitUntil(() => root.followups.length === 2)
  assert.equal(root.followups[1].id, message.id)
  assert.match(root.followups[1].content[0].text, /retained after stop/)
  host.dispose()
})

test('OMO batch mode delivers from a timer when root already ended its turn before results settle', async () => {
  const host = createHost()
  const root = createAgent('idle-root', undefined, { status: 'running' })
  host.agents.push(root)
  await host.emit('agent/created', { agent: root.agent, source: 'startup' })
  const tool = host.tools.get('delegate_role')
  const exec = { agent: root.agent, signal: signal() }
  await tool.execute({ role: 'researcher', task: 'Quick A.' }, exec)
  await tool.execute({ role: 'researcher', task: 'Quick B.' }, exec)

  // Main ends turn early; agent/status idle arrives before any task result.
  root.agent.status = 'idle'
  await host.emit('agent/status', { agent: root.agent, status: 'idle' })
  host.pending[0].resolve(completedResult('early result'))
  await flush()
  await new Promise(resolve => setTimeout(resolve, 300))
  assert.equal(root.followups.length, 0)

  host.pending[1].resolve(completedResult('late result'))
  await waitUntil(() => root.followups.length === 1)
  assert.equal(root.followups.length, 1)
  assert.match(root.followups[0].content[0].text, /early result/)
  assert.match(root.followups[0].content[0].text, /late result/)
  host.dispose()
})

test('aggregateSubagentResults false uses parent delivery and injects no batch prompts', async () => {
  const host = createHost({ aggregateSubagentResults: false })
  const root = createAgent('parent-delivery-root', undefined, { status: 'idle' })
  host.agents.push(root)
  await host.emit('agent/created', { agent: root.agent, source: 'startup' })
  const tool = host.tools.get('delegate_role')
  assert.match(tool.description, /separate completion notice/)
  await tool.execute({ role: 'researcher', task: 'Standard delivery.' }, { agent: root.agent, signal: signal() })
  assert.equal(host.starts[0].delivery, 'parent')
  assert.equal(host.starts[0].childId, undefined)
  assert.doesNotMatch(host.starts[0].prompt[0].text, /closing assistant response automatically/)
  host.pending[0].resolve(completedResult('native notice result'))
  await flush()
  await new Promise(resolve => setTimeout(resolve, 300))
  assert.equal(root.followups.length, 0)
  host.dispose()
})

test('a finished batch ready for an idle chat is not held back by a newly started task wave', async () => {
  const host = createHost()
  const root = createAgent('waves-root', undefined, { status: 'running' })
  host.agents.push(root)
  await host.emit('agent/created', { agent: root.agent, source: 'startup' })
  const tool = host.tools.get('delegate_role')
  const exec = { agent: root.agent, signal: signal() }

  await tool.execute({ role: 'researcher', task: 'Wave 1.' }, exec)
  // Main turn ends and wave 1 settles before any new task arrives.
  root.agent.status = 'idle'
  host.pending[0].resolve(completedResult('wave one output'))
  await flush()

  // Within the coalescing window, a new user turn delegates a slow wave-2 task.
  root.agent.status = 'running'
  await tool.execute({ role: 'implementer', task: 'Wave 2.' }, exec)
  // Main then finishes its output again while wave-2 task is still running.
  root.agent.status = 'idle'
  await host.emit('agent/status', { agent: root.agent, status: 'idle' })

  await waitUntil(() => root.followups.length === 1)
  assert.match(root.followups[0].content[0].text, /wave one output/)
  assert.doesNotMatch(root.followups[0].content[0].text, /wave two output/)

  // Wave 2 settles later and is delivered in its own follow-up prompt.
  host.pending[1].resolve(completedResult('wave two output'))
  await waitUntil(() => root.followups.length === 2)
  assert.match(root.followups[1].content[0].text, /wave two output/)
  host.dispose()
})

test('a partial result while idle does not split outstanding work into separate batches', async () => {
  const host = createHost()
  const root = createAgent('partial-root')
  host.agents.push(root)
  const tool = host.tools.get('delegate_role')
  const exec = { agent: root.agent, signal: signal() }
  await tool.execute({ role: 'researcher', task: 'First' }, exec)
  await tool.execute({ role: 'implementer', task: 'Second' }, exec)
  root.agent.status = 'idle'
  host.pending[0].resolve(completedResult('first part'))
  await flush()
  root.agent.status = 'running'
  await tool.execute({ role: 'reviewer', task: 'Also review' }, exec)
  root.agent.status = 'idle'
  host.pending[1].resolve(completedResult('second part'))
  await flush()
  host.pending[2].resolve(completedResult('review part'))
  await waitUntil(() => root.followups.length === 1)
  assert.match(root.followups[0].content[0].text, /all 3 delegated role task/)
  host.dispose()
})

test('rejected caller activation results are reported in the batch and release slots', async () => {
  const host = createHost()
  host.config.maxParallel.set(2)
  const root = createAgent('error-batch-root', undefined, { status: 'idle' })
  host.agents.push(root)
  await host.emit('agent/created', { agent: root.agent, source: 'startup' })
  const tool = host.tools.get('delegate_role')
  await tool.execute({ role: 'researcher', task: 'Fails.' }, { agent: root.agent, signal: signal() })
  await tool.execute({ role: 'researcher', task: 'Succeeds.' }, { agent: root.agent, signal: signal() })

  host.pending[0].reject(new Error('capture boom'))
  await flush()
  assert.match(root.sections.get('oh-my-dsh:orchestrator').text(), /Active role tasks right now: 1\/2/)
  host.pending[1].resolve(completedResult('good output'))
  await waitUntil(() => root.followups.length === 1)
  const text = root.followups[0].content[0].text
  assert.match(text, /capture boom/)
  assert.match(text, /good output/)
  assert.match(text, /\(error — delivery error: capture boom\)/)
  host.dispose()
})

test('root disposal and plugin unload cancel scheduled batch prompt delivery', async () => {
  const host = createHost()
  const root = createAgent('dispose-batch-root', undefined, { status: 'idle' })
  host.agents.push(root)
  await host.emit('agent/created', { agent: root.agent, source: 'startup' })
  await host.tools.get('delegate_role').execute({ role: 'researcher', task: 'Dispose test.' }, { agent: root.agent, signal: signal() })
  host.pending[0].resolve(completedResult('late result'))
  await flush()
  await host.emit('agent/disposed', { agent: root.agent })
  await new Promise(resolve => setTimeout(resolve, 320))
  assert.equal(root.followups.length, 0)
  host.dispose()

  const unloadHost = createHost()
  const unloadRoot = createAgent('unload-batch-root', undefined, { status: 'idle' })
  unloadHost.agents.push(unloadRoot)
  await unloadHost.emit('agent/created', { agent: unloadRoot.agent, source: 'startup' })
  await unloadHost.tools.get('delegate_role').execute(
    { role: 'researcher', task: 'Unload test.' },
    { agent: unloadRoot.agent, signal: signal() },
  )
  unloadHost.pending[0].resolve(completedResult('never delivered'))
  await flush()
  unloadHost.dispose()
  await new Promise(resolve => setTimeout(resolve, 320))
  assert.equal(unloadRoot.followups.length, 0)
})

test('duplicate child names retry with unused suffixes and runtime fallback', async () => {
  const duplicate = () => {
    const error = new Error('agent name is already used by another subagent you created; choose another name')
    error.code = 'DUPLICATE_AGENT_NAME'
    return error
  }
  const host = createHost({
    beforeStart(spec) {
      if (spec.name === 'reviewer') return duplicate()
      return undefined
    },
  })
  const root = createAgent()
  host.agents.push(root)
  await host.emit('agent/created', { agent: root.agent, source: 'startup' })
  const tool = host.tools.get('delegate_role')
  const exec = { agent: root.agent, signal: signal() }
  const first = await tool.execute({ role: 'reviewer', task: 'First review.', name: 'reviewer' }, exec)
  assert.equal(first.name, 'reviewer-2')
  assert.equal(host.starts[0].name, 'reviewer')
  assert.equal(host.starts[1].name, 'reviewer-2')
  host.pending[0].resolve({ status: 'completed' })
  await flush()
  host.dispose()

  const fallback = createHost({
    beforeStart(spec) {
      if (spec.name !== undefined) return duplicate()
      return undefined
    },
  })
  const fallbackRoot = createAgent()
  fallback.agents.push(fallbackRoot)
  await fallback.emit('agent/created', { agent: fallbackRoot.agent, source: 'startup' })
  const fallbackValue = await fallback.tools.get('delegate_role').execute(
    { role: 'researcher', task: 'Investigate.', name: 'taken' },
    { agent: fallbackRoot.agent, signal: signal() },
  )
  assert.equal(fallbackValue.name, 'researcher-5')
  assert.equal('name' in fallback.starts.at(-1), false)
  fallback.pending[0].resolve({ status: 'completed' })
  await flush()
  fallback.dispose()
})

test('DSH activation capacity failures report tree capacity and release reserved slot', async () => {
  let failOnce = true
  const host = createHost({
    capacityOf: () => ({ running: 8, limit: 8 }),
    beforeStart() {
      if (failOnce) {
        failOnce = false
        const error = new Error('subagent limit reached (active child limit: 8)')
        error.code = 'ACTIVATION_LIMIT_REACHED'
        return error
      }
      return undefined
    },
  })
  host.config.maxParallel.set(1)
  const root = createAgent()
  host.agents.push(root)
  await host.emit('agent/created', { agent: root.agent, source: 'startup' })
  const tool = host.tools.get('delegate_role')
  const exec = { agent: root.agent, signal: signal() }
  await assert.rejects(
    tool.execute({ role: 'researcher', task: 'First attempt.' }, exec),
    /DSH subagent capacity is full.*DSH subagent tree capacity is 8\/8/,
  )
  const value = await tool.execute({ role: 'researcher', task: 'Second attempt.' }, exec)
  assert.equal(value.role, 'researcher')
  host.pending[0].resolve({ status: 'completed' })
  await flush()
  host.dispose()
})
