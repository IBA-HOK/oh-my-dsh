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
    waitForSubagents: ref(options.waitForSubagents ?? true, 'waitForSubagents'),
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
  const selected = []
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
    inbox: { nextStep: [], nextTurn: [] },
    session: {
      header: sessionHeader,
      requestHeader() {
        return typeof requestHeader === 'function' ? requestHeader() : requestHeader
      },
    },
    ctx: {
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
    selected,
    dispose() { for (const off of [...disposers].reverse()) off() },
  }
}

function createHost(options = {}) {
  const tools = new Map()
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
          childId: `child-${starts.length}`,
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
    starts,
    pending,
    agents,
    modelCalls,
    warnings,
    failNextStart() { failNextStart = true },
    failNextToolUnregister() { failNextToolUnregister = true },
    async emit(event, payload) {
      for (const listener of [...(listeners.get(event) ?? [])]) await listener(payload)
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
  assert.equal(resolved.waitForSubagents.get(), true)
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
  assert.match(text, /Never give your final answer/)
  assert.match(text, /Active role tasks right now: 0\/4/)
  assert.match(text, /throughout long sessions/)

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
  assert.equal(spec.delivery, 'parent')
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

async function settlesWithin(promise, ms = 1000) {
  let timer
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('promise did not settle within timeout')), ms)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

test('turn-stopping holds a root turn with running role tasks and releases on completion notices', async () => {
  const host = createHost()
  const root = createAgent()
  host.agents.push(root)
  await host.emit('agent/created', { agent: root.agent, source: 'startup' })
  const tool = host.tools.get('delegate_role')
  await tool.execute({ role: 'researcher', task: 'Investigate APIs.' }, { agent: root.agent, signal: signal() })
  assert.match(root.sections.get('oh-my-dsh:orchestrator').text(), /Active role tasks right now: 1\/4 — researcher-1 \(researcher\)/)

  let holdDone = false
  const holding = host.emit('agent/turn-stopping', { agent: root.agent, turn: 1, signal: signal() })
    .then(() => { holdDone = true })
  await flush()
  assert.equal(holdDone, false)

  const notice = {
    id: 'notice-1',
    role: 'user',
    content: [{ type: 'text', text: 'research finished' }],
    source: { kind: 'subagent-settled' },
  }
  root.agent.inbox.nextStep.push(notice)
  const inboxEvent = host.emit('agent/inbox/inserted', { agent: root.agent, message: notice })
  host.pending[0].resolve({ status: 'completed' })
  await inboxEvent
  await holding
  assert.equal(holdDone, true)
  assert.equal(root.agent.inbox.nextStep.length, 1)
  await flush()
  assert.match(root.sections.get('oh-my-dsh:orchestrator').text(), /Active role tasks right now: 0\/4/)
  host.dispose()
})

test('human user input bypasses the interrupted and next follow-up hold and abort releases immediately', async () => {
  const host = createHost()
  const root = createAgent()
  host.agents.push(root)
  await host.emit('agent/created', { agent: root.agent, source: 'startup' })
  const tool = host.tools.get('delegate_role')
  await tool.execute({ role: 'implementer', task: 'Build feature.' }, { agent: root.agent, signal: signal() })

  const holding = host.emit('agent/turn-stopping', { agent: root.agent, turn: 1, signal: signal() })
  await flush()
  const userMessage = {
    id: 'user-msg-1',
    role: 'user',
    content: [{ type: 'text', text: 'Change of plan.' }],
    source: { kind: 'user' },
  }
  root.agent.inbox.nextStep.push(userMessage)
  const inboxEvent = host.emit('agent/inbox/inserted', { agent: root.agent, message: userMessage })
  await settlesWithin(Promise.all([holding, inboxEvent]))
  assert.equal(host.pending.length, 1) // task is still running

  // Neither the interrupted turn nor the next (queued follow-up) turn is held
  // again for unrelated background children after user input.
  root.agent.inbox.nextStep.length = 0
  await settlesWithin(host.emit('agent/turn-stopping', { agent: root.agent, turn: 1, signal: signal() }))

  root.agent.inbox.nextTurn.push({ ...userMessage, id: 'user-msg-2' })
  await settlesWithin(host.emit('agent/turn-stopping', { agent: root.agent, turn: 2, signal: signal() }))
  root.agent.inbox.nextTurn.length = 0

  // Once past the user-interruption window, later turns still hold until abort.
  const controller = new AbortController()
  let abortedHoldDone = false
  const laterHold = host.emit('agent/turn-stopping', { agent: root.agent, turn: 3, signal: controller.signal })
    .then(() => { abortedHoldDone = true })
  await flush()
  assert.equal(abortedHoldDone, false)
  controller.abort()
  await settlesWithin(laterHold)
  host.pending[0].resolve({ status: 'completed' })
  await flush()
  host.dispose()
})

test('disabling waitForSubagents or orchestration mid-hold releases the active hold immediately', async () => {
  const host = createHost()
  const root = createAgent('toggle-root')
  host.agents.push(root)
  await host.emit('agent/created', { agent: root.agent, source: 'startup' })
  await host.tools.get('delegate_role').execute({ role: 'researcher', task: 'Research.' }, { agent: root.agent, signal: signal() })

  const firstHold = host.emit('agent/turn-stopping', { agent: root.agent, turn: 1, signal: signal() })
  await flush()
  host.config.waitForSubagents.set(false)
  await settlesWithin(firstHold)
  assert.equal(root.agent.inbox.nextStep.length, 0)

  host.config.waitForSubagents.set(true)
  const secondHold = host.emit('agent/turn-stopping', { agent: root.agent, turn: 2, signal: signal() })
  await flush()
  host.config.enabled.set(false)
  await settlesWithin(secondHold)
  host.pending[0].resolve({ status: 'completed' })
  await flush()
  host.dispose()
})

test('rejected activation.result also releases an active hold and its slot', async () => {
  const host = createHost()
  host.config.maxParallel.set(1)
  const root = createAgent('reject-root')
  host.agents.push(root)
  await host.emit('agent/created', { agent: root.agent, source: 'startup' })
  const tool = host.tools.get('delegate_role')
  await tool.execute({ role: 'reviewer', task: 'Review.' }, { agent: root.agent, signal: signal() })
  const holding = host.emit('agent/turn-stopping', { agent: root.agent, turn: 1, signal: signal() })
  await flush()
  host.pending[0].reject(new Error('capture failed'))
  await settlesWithin(holding)
  const next = await tool.execute({ role: 'reviewer', task: 'Retry.' }, { agent: root.agent, signal: signal() })
  assert.equal(next.role, 'reviewer')
  host.pending[1].resolve({ status: 'completed' })
  await flush()
  host.dispose()
})

test('turn hold respects waitForSubagents, orchestration enabled flag, and root-only scope', async () => {
  const unheld = createHost({ waitForSubagents: false })
  const root = createAgent()
  unheld.agents.push(root)
  await unheld.emit('agent/created', { agent: root.agent, source: 'startup' })
  await unheld.tools.get('delegate_role').execute({ role: 'reviewer', task: 'Review.' }, { agent: root.agent, signal: signal() })
  await settlesWithin(unheld.emit('agent/turn-stopping', { agent: root.agent, turn: 1, signal: signal() }))
  unheld.pending[0].resolve({ status: 'completed' })
  await flush()
  unheld.dispose()

  const host = createHost()
  const mainRoot = createAgent('main')
  const child = createAgent('child', { origin: 'subagent', parentSession: 'main' })
  host.agents.push(mainRoot, child)
  await host.emit('agent/created', { agent: mainRoot.agent, source: 'startup' })
  await host.emit('agent/created', { agent: child.agent, source: 'startup' })
  await settlesWithin(host.emit('agent/turn-stopping', { agent: child.agent, turn: 1, signal: signal() }))

  await host.tools.get('delegate_role').execute({ role: 'reviewer', task: 'Review main.' }, { agent: mainRoot.agent, signal: signal() })
  host.config.enabled.set(false)
  await settlesWithin(host.emit('agent/turn-stopping', { agent: mainRoot.agent, turn: 1, signal: signal() }))
  host.pending[0].resolve({ status: 'completed' })
  await flush()
  host.dispose()
})

test('root disposal clears live task records and concurrency reservations', async () => {
  const host = createHost()
  host.config.maxParallel.set(1)
  const rootA = createAgent('root-a')
  const rootB = createAgent('root-b')
  host.agents.push(rootA, rootB)
  await host.emit('agent/created', { agent: rootA.agent, source: 'startup' })
  await host.emit('agent/created', { agent: rootB.agent, source: 'startup' })
  const tool = host.tools.get('delegate_role')
  const execA = { agent: rootA.agent, signal: signal() }
  await tool.execute({ role: 'researcher', task: 'Long scan.' }, execA)
  await assert.rejects(tool.execute({ role: 'researcher', task: 'Another.' }, execA), /concurrency limit reached \(1\/1\).*Active role tasks:/)

  const holding = host.emit('agent/turn-stopping', { agent: rootA.agent, turn: 1, signal: signal() })
  await host.emit('agent/disposed', { agent: rootA.agent })
  await settlesWithin(holding)
  assert.match(rootA.sections.get('oh-my-dsh:orchestrator').text(), /Active role tasks right now: 0\/1/)
  const forB = await tool.execute({ role: 'researcher', task: 'Other root.' }, { agent: rootB.agent, signal: signal() })
  assert.equal(forB.role, 'researcher')
  host.pending[0].resolve({ status: 'completed' })
  host.pending[1].resolve({ status: 'completed' })
  await flush()
  host.dispose()
})

test('realistic agent-scope unwind before agent/disposed still releases an in-flight hold', async () => {
  const host = createHost()
  const root = createAgent('unwinding-root')
  host.agents.push(root)
  await host.emit('agent/created', { agent: root.agent, source: 'startup' })
  await host.tools.get('delegate_role').execute({ role: 'researcher', task: 'Scan.' }, { agent: root.agent, signal: signal() })

  const holding = host.emit('agent/turn-stopping', { agent: root.agent, turn: 1, signal: signal() })
  await flush()
  // AgentLoop unwinds agent.ctx registrations before emitting agent/disposed.
  root.dispose()
  host.agents.splice(host.agents.indexOf(root), 1)
  await host.emit('agent/disposed', { agent: root.agent })
  await settlesWithin(holding)
  assert.equal(root.sections.size, 0)
  // Task results settling afterwards are harmless no-ops.
  host.pending[0].resolve({ status: 'completed' })
  await flush()
  host.dispose()
})

test('unloading the plugin while a hold is active releases the hold and removes listeners', async () => {
  const host = createHost()
  const root = createAgent('unload-root')
  host.agents.push(root)
  await host.emit('agent/created', { agent: root.agent, source: 'startup' })
  await host.tools.get('delegate_role').execute({ role: 'reviewer', task: 'Review.' }, { agent: root.agent, signal: signal() })
  const holding = host.emit('agent/turn-stopping', { agent: root.agent, turn: 1, signal: signal() })
  await flush()
  host.dispose()
  await settlesWithin(holding)
  host.pending[0].resolve({ status: 'completed' })
  await flush()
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
