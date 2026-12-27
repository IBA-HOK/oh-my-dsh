import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Config, apply } from '../index.js'

function createRef(value) {
  const listeners = new Set()
  return {
    get: () => value,
    set(next) {
      value = next
      for (const listener of [...listeners]) listener()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
}

function createRole(enabled = true) {
  return { enabled, provider: '', model: '', reasoningEffort: '' }
}

function createConfig() {
  return {
    enabled: createRef(true),
    delegationMode: createRef('balanced'),
    maxParallel: createRef(4),
    orchestratorModel: createRef({ provider: '', model: '', reasoningEffort: '' }),
    roles: createRef({
      architect: createRole(),
      implementer: createRole(),
      reviewer: createRole(),
      researcher: createRole(),
    }),
    customInstructions: createRef(''),
  }
}

function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

function createAgent(id = 'root-1', header = { origin: undefined, parentSession: undefined }) {
  const sections = new Map()
  const selected = []
  const disposers = []
  const agent = {
    id,
    session: { header },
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
          return () => { sections.delete(definition.name) }
        },
      },
    },
    model: {
      select(selection) { selected.push(selection) },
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
  const okInfo = {
    id: 'model-1',
    name: 'Model One',
    reasoning: { efforts: [{ id: 'high', name: 'High' }, { id: 'max', name: 'Max' }], defaultEffort: 'high' },
  }
  const llm = {
    async resolveModelInfo(provider, model) {
      modelCalls.push({ provider, model })
      if (options.resolveModelInfo) return options.resolveModelInfo(provider, model)
      if (provider === 'missing' || model === 'missing') throw new Error('route not registered')
      return okInfo
    },
  }
  const ctx = {
    logger: { warn() {} },
    agents: { list: () => agents.map(entry => entry.agent) },
    tools: {
      register(definition) {
        if (tools.has(definition.name)) throw new Error(`duplicate tool ${definition.name}`)
        tools.set(definition.name, definition)
        return () => { tools.delete(definition.name) }
      },
    },
    subagents: {
      resolveMaxDepth(configured) {
        assert.equal(configured, undefined)
        return options.maxDepth ?? 1
      },
      async startActivation(spec) {
        starts.push(spec)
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
  const config = createConfig()
  apply(ctx, config)
  return {
    ctx,
    config,
    tools,
    starts,
    pending,
    agents,
    modelCalls,
    emit(event, payload) {
      for (const listener of [...(listeners.get(event) ?? [])]) listener(payload)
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
  assert.deepEqual(resolved.orchestratorModel.get(), { provider: '', model: '', reasoningEffort: '' })
  const roles = resolved.roles.get()
  assert.deepEqual(Object.keys(roles).sort(), ['architect', 'implementer', 'researcher', 'reviewer'])
  assert.equal(roles.reviewer.enabled, true)
  assert.equal(resolved.customInstructions.get(), '')
})

test('main-chat prompt is installed only for roots and follows configuration', () => {
  const host = createHost()
  const root = createAgent()
  host.agents.push(root)
  host.emit('agent/created', { agent: root.agent, source: 'startup' })
  const section = root.sections.get('oh-my-dsh:orchestrator')
  assert.ok(section)
  assert.equal(section.order, 2750)
  assert.equal(section.interpolate, false)
  const text = section.text()
  assert.match(text, /main-chat orchestrator/)
  assert.match(text, /`architect`/)
  assert.match(text, /at most 4 role task/)
  assert.match(text, /Delegation style: balanced/)

  host.config.delegationMode.set('delegate')
  host.config.maxParallel.set(2)
  host.config.customInstructions.set('Keep {{literal}} braces.')
  const updated = root.sections.get('oh-my-dsh:orchestrator').text()
  assert.match(updated, /Delegation style: delegation-first/)
  assert.match(updated, /at most 2 role task/)
  assert.match(updated, /Keep \{\{literal\}\} braces\./)

  const child = createAgent('child-1', { origin: 'subagent', parentSession: 'root-1' })
  host.emit('agent/created', { agent: child.agent, source: 'startup' })
  assert.equal(child.sections.has('oh-my-dsh:orchestrator'), false)

  const side = createAgent('side-1', { origin: 'side', parentSession: undefined })
  host.emit('agent/created', { agent: side.agent, source: 'startup' })
  assert.equal(side.sections.has('oh-my-dsh:orchestrator'), false)
})

test('orchestrator model is applied only to new main chats', () => {
  const host = createHost()
  const route = { provider: 'opencode-go', model: 'deepseek-v4.1-flash', reasoningEffort: 'max' }
  host.config.orchestratorModel.set(route)
  const fresh = createAgent('fresh')
  host.emit('agent/created', { agent: fresh.agent, source: 'startup' })
  assert.deepEqual(fresh.selected, [route])

  const resumed = createAgent('resumed')
  host.emit('agent/created', { agent: resumed.agent, source: 'resume' })
  assert.deepEqual(resumed.selected, [])

  const child = createAgent('child', { origin: 'subagent', parentSession: 'fresh' })
  host.emit('agent/created', { agent: child.agent, source: 'startup' })
  assert.deepEqual(child.selected, [])

  host.config.orchestratorModel.set({ provider: '', model: 'ignored', reasoningEffort: '' })
  const incomplete = createAgent('incomplete')
  host.emit('agent/created', { agent: incomplete.agent, source: 'startup' })
  assert.deepEqual(incomplete.selected, [])
})

test('delegate_role starts a role subagent with its configured route', async () => {
  const host = createHost()
  const root = createAgent()
  host.agents.push(root)
  host.emit('agent/created', { agent: root.agent, source: 'startup' })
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
  host.emit('agent/created', { agent: root.agent, source: 'startup' })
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
  host.emit('agent/created', { agent: root.agent, source: 'startup' })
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
  host.emit('agent/created', { agent: root.agent, source: 'startup' })
  const tool = host.tools.get('delegate_role')
  await assert.rejects(
    tool.execute({ role: 'architect', task: 'Nested work.' }, { agent: child.agent, signal: signal() }),
    /only be called from the main chat orchestrator/,
  )

  const blocked = createHost({ maxDepth: 0 })
  const blockedRoot = createAgent()
  blocked.agents.push(blockedRoot)
  blocked.emit('agent/created', { agent: blockedRoot.agent, source: 'startup' })
  await assert.rejects(
    blocked.tools.get('delegate_role').execute(
      { role: 'architect', task: 'Plan.' },
      { agent: blockedRoot.agent, signal: signal() },
    ),
    /max-depth setting \(0\)/,
  )
  assert.equal(blocked.starts.length, 0)
})

test('live configuration updates add and remove delegate_role and prompt guidance', () => {
  const host = createHost()
  const root = createAgent()
  host.agents.push(root)
  host.emit('agent/created', { agent: root.agent, source: 'startup' })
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
