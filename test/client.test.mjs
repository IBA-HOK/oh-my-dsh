import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import React from 'react'
import TestRenderer, { act } from 'react-test-renderer'
import vm from 'node:vm'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')
let module
const window = { __ModuleLoader__: { load(definition) { module = definition.factory(id => { if (id === 'react') return React; throw new Error(id) }) } } }
vm.runInNewContext(source, { window, console })

function createHarness(initial = {}) {
  let value = structuredClone({
    enabled: true, delegationMode: 'balanced', maxParallel: 4, aggregateSubagentResults: true,
    orchestratorModel: { provider: '', model: '', reasoningEffort: '' },
    roles: Object.fromEntries(['architect', 'implementer', 'reviewer', 'researcher'].map(id =>
      [id, { enabled: true, provider: '', model: '', reasoningEffort: '' }])),
    customInstructions: '',
    ...initial,
  })
  const listeners = new Set()
  const writes = []
  let snapshot
  const update = next => {
    value = next
    snapshot = { status: 'ready', value, writable: true }
    for (const listener of listeners) listener()
  }
  const store = {
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    getSnapshot: () => snapshot,
    set: (field, next) => {
      update({ ...value, [field]: typeof next === 'function' ? next(value[field]) : next })
      return Promise.resolve(true)
    },
    mutate: async ops => {
      const next = structuredClone(value)
      for (const { path, value: leaf } of ops) {
        let node = next
        for (const key of path.slice(0, -1)) node = node[key]
        node[path.at(-1)] = leaf
      }
      writes.push(structuredClone(ops))
      update(next)
      return true
    },
  }
  update(value)
  let Page
  const ctx = {
    locale: {
      bind: () => (key, params) => params && params.fields ? `${key}: ${params.fields}` : key,
      register: () => () => {}, getSnapshot: () => 'ja', subscribe: () => () => {},
    },
    remote: { models: { catalog: async () => ({ ok: true, value: { groups: [
      { id: 'p', models: [{ id: 'm', reasoning: { efforts: [{ id: 'high', name: 'High' }] } }] },
    ] } }) } },
    configForms: { get: () => store },
    effect: callback => callback(),
    slots: { inject: (_name, factory) => factory(), register: (options, component) => { if (options.name === 'settings.section') Page = component; return () => {} } },
  }
  module.apply(ctx)
  return {
    Page, values: () => value, writes, listeners, update,
    async mount() {
      let renderer
      await act(async () => { renderer = TestRenderer.create(React.createElement(Page)) })
      await act(async () => {})
      return renderer
    },
  }
}

const byLabel = (renderer, label) => renderer.root.find(n =>
  (n.type === 'select' || n.type === 'input') && n.props['aria-label'] === label)

test('unrelated external role edits are preserved while saving local edits', async () => {
  const h = createHarness()
  const renderer = await h.mount()
  await act(async () => {
    byLabel(renderer, 'roleArchitect: modelLabel').props.onChange({ target: { value: '["p","m"]' } })
  })
  await act(async () => {})
  const external = structuredClone(h.values())
  external.roles.reviewer.provider = 'external'
  external.roles.reviewer.model = 'r'
  await act(async () => { h.update(external) })
  await act(async () => {})
  assert.equal(byLabel(renderer, 'roleReviewer: modelLabel').props.value, '["external","r"]')
  await act(async () => { await renderer.root.find(n => n.type === 'form').props.onSubmit({ preventDefault() {} }) })
  await act(async () => {})
  assert.equal(h.writes.length, 1)
  assert.deepEqual(h.writes[0], [
    { op: 'set', path: ['roles', 'architect', 'provider'], value: 'p' },
    { op: 'set', path: ['roles', 'architect', 'model'], value: 'm' },
  ])
  assert.equal(h.values().roles.architect.provider, 'p')
  assert.equal(h.values().roles.reviewer.provider, 'external')
  assert.equal(h.values().roles.reviewer.model, 'r')
})

test('overlapping external edits require a choice before saving', async () => {
  const h = createHarness()
  const renderer = await h.mount()
  await act(async () => {
    byLabel(renderer, 'roleArchitect: modelLabel').props.onChange({ target: { value: '["p","m"]' } })
  })
  await act(async () => {})
  const external = structuredClone(h.values())
  external.roles.architect.provider = 'external'
  external.roles.architect.model = 'r'
  await act(async () => { h.update(external) })
  await act(async () => {})
  await act(async () => { await renderer.root.find(n => n.type === 'form').props.onSubmit({ preventDefault() {} }) })
  await act(async () => {})
  const alert = renderer.root.findByProps({ role: 'alert' })
  assert.ok(alert.props.children[0].props.children.includes('roles.architect.provider'))
  assert.equal(h.writes.length, 0)

  await act(async () => { alert.findAll(n => n.type === 'button')[0].props.onClick() })
  await act(async () => {})
  await act(async () => { await renderer.root.find(n => n.type === 'form').props.onSubmit({ preventDefault() {} }) })
  assert.equal(h.writes.length, 1)
  assert.deepEqual(h.writes[0], [
    { op: 'set', path: ['roles', 'architect', 'provider'], value: 'p' },
    { op: 'set', path: ['roles', 'architect', 'model'], value: 'm' },
  ])
  assert.equal(h.values().roles.architect.provider, 'p')
})

test('disabling orchestration permits saving a stale role effort without saving the role', async () => {
  const h = createHarness({ roles: { architect: { enabled: true, provider: 'p', model: 'm', reasoningEffort: 'old' } } })
  const renderer = await h.mount()
  assert.equal(renderer.root.find(n => n.type === 'button' && n.props.type === 'submit').props.disabled, true)
  const checkbox = renderer.root.findAll(n => n.type === 'input' && n.props.type === 'checkbox')[0]
  await act(async () => { checkbox.props.onChange({ target: { checked: false } }) })
  await act(async () => {})
  assert.equal(renderer.root.find(n => n.type === 'button' && n.props.type === 'submit').props.disabled, false)
  await act(async () => { await renderer.root.find(n => n.type === 'form').props.onSubmit({ preventDefault() {} }) })
  await act(async () => {})
  assert.deepEqual(h.writes[0], [{ op: 'set', path: ['enabled'], value: false }])
  assert.equal(h.values().roles.architect.reasoningEffort, 'old')
})

test('disabling a role permits saving its stale effort while orchestration stays enabled', async () => {
  const h = createHarness({ roles: { architect: { enabled: true, provider: 'p', model: 'm', reasoningEffort: 'old' } } })
  const renderer = await h.mount()
  assert.equal(renderer.root.find(n => n.type === 'button' && n.props.type === 'submit').props.disabled, true)
  const architectCheckbox = renderer.root.findAll(n =>
    n.type === 'input' && n.props['aria-label'] === 'roleArchitect: roleEnabled')[0]
  await act(async () => { architectCheckbox.props.onChange({ target: { checked: false } }) })
  await act(async () => {})
  assert.equal(renderer.root.find(n => n.type === 'button' && n.props.type === 'submit').props.disabled, false)
  await act(async () => { await renderer.root.find(n => n.type === 'form').props.onSubmit({ preventDefault() {} }) })
  await act(async () => {})
  assert.deepEqual(h.writes[0], [{ op: 'set', path: ['roles', 'architect', 'enabled'], value: false }])
  assert.equal(h.values().enabled, true)
  assert.equal(h.values().roles.architect.reasoningEffort, 'old')
})

test('aggregateSubagentResults can be toggled and defaults to true for external values', async () => {
  const h = createHarness()
  const renderer = await h.mount()
  const external = structuredClone(h.values())
  delete external.aggregateSubagentResults
  await act(async () => { h.update(external) })
  await act(async () => {})
  const checkbox = byLabel(renderer, 'aggregateSubagentResultsLabel')
  assert.equal(checkbox.props.checked, true)
  await act(async () => { checkbox.props.onChange({ target: { checked: false } }) })
  await act(async () => {})
  assert.equal(byLabel(renderer, 'aggregateSubagentResultsLabel').props.checked, false)
  await act(async () => { await renderer.root.find(n => n.type === 'form').props.onSubmit({ preventDefault() {} }) })
  await act(async () => {})
  assert.equal(h.writes.length, 1)
  assert.deepEqual(h.writes[0], [{ op: 'set', path: ['aggregateSubagentResults'], value: false }])
})

test('reset to defaults on an already-default form keeps Save disabled', async () => {
  const h = createHarness()
  const renderer = await h.mount()
  const submitButton = () => renderer.root.find(n => n.type === 'button' && n.props.type === 'submit')
  const resetButton = renderer.root.findAll(n => n.type === 'button')
    .find(n => n.props.children === 'resetDefaults')
  assert.ok(resetButton)
  assert.equal(submitButton().props.disabled, true)
  await act(async () => { resetButton.props.onClick() })
  await act(async () => {})
  assert.equal(submitButton().props.disabled, true)
  assert.equal(h.writes.length, 0)
})
