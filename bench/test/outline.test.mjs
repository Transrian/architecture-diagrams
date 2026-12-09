import test from 'node:test'
import assert from 'node:assert/strict'
import { parseOutline } from '../../src/core/outline.js'
import { serializeOutline } from '../../src/core/outline-write.js'

const titles = (g) => g.nodes.map((n) => n.title)

test('elements: nesting, type, technology, tags, description, details', () => {
  const { graph, errors } = parseOutline(`// diagram v2
Shop
  orders-api [service, FastAPI] #planned #new "creates orders"
    why: needed for checkout
    Source: README.md
Client [person]
`)
  assert.deepEqual(errors, [])
  const api = graph.nodes.find((n) => n.title === 'orders-api')
  assert.equal(api.type, 'service')
  assert.deepEqual(api.tags, ['planned', 'new'])
  assert.equal(api.description, 'creates orders')
  assert.deepEqual(api.attrs, { tech: 'FastAPI', why: 'needed for checkout', source: 'README.md' })
  assert.deepEqual(api.parents, [graph.nodes[0].id])
  assert.deepEqual(graph.nodes.find((n) => n.title === 'Client').parents, [])
})

test('tolerance: bullets, tabs, no header, odd indentation', () => {
  const { graph, errors } = parseOutline(`- Root\n\t- Child one\n   * Child two\n- Other\n`)
  assert.deepEqual(errors, [])
  assert.deepEqual(titles(graph), ['Root', 'Child one', 'Child two', 'Other'])
  assert.equal(graph.nodes[2].parents[0], graph.nodes[0].id)
})

test('links: arrows, polarity, kind, tags, details, link to link', () => {
  const { graph, errors } = parseOutline(`Stress
Sleep
Coffee
Friend
Stress -> Sleep : - disturbs
  source: diary
Sleep <- Coffee [async] #assumed : + keeps awake
Friend -- Stress
Friend <-> Coffee : shares
Friend -> (Stress -> Sleep) : - softens
`)
  assert.deepEqual(errors, [])
  const [a, b, c, d, e] = graph.edges
  assert.deepEqual([a.polarity, a.label, a.attrs.source, a.dir], ['-', 'disturbs', 'diary', 'forward'])
  assert.equal(graph.nodes.find((n) => n.id === b.from).title, 'Coffee')
  assert.deepEqual([b.kind, b.tags, b.polarity], ['async', ['assumed'], '+'])
  assert.equal(c.dir, 'none')
  assert.equal(d.dir, 'both')
  assert.equal(e.to, a.id)
})

test('also: adds groups; quoted titles keep arrows and colons', () => {
  const { graph, errors } = parseOutline(`Union
  Jean
    also: Parish
Parish
"A -> B : C"
Jean -> "A -> B : C" : knows
`)
  assert.deepEqual(errors, [])
  assert.equal(graph.nodes.find((n) => n.title === 'Jean').parents.length, 2)
  assert.ok(titles(graph).includes('A -> B : C'))
  assert.equal(graph.edges.length, 1)
})

test('flows and their steps', () => {
  const { graph, errors } = parseOutline(`A\nB\nFlux de trésorerie\n\nflow: Payment\n  1. A -> B : pays\n  2. B -> A\n`)
  assert.deepEqual(errors, [])
  assert.ok(titles(graph).includes('Flux de trésorerie'), 'a title starting with "Flux" is an element')
  assert.equal(graph.flows[0].title, 'Payment')
  assert.equal(graph.flows[0].steps.length, 2)
})

test('errors carry their 0-based line and suggest a fix', () => {
  const { errors } = parseOutline(`Shop\n  orders-api\nClient -> ordrs-apii : x\n  Child under link\n`)
  const has = (line, re) => errors.some((e) => e.line === line && re.test(e.message))
  assert.ok(has(2, /^"Client" does not name any element/))
  assert.ok(has(2, /"ordrs-apii" .*did you mean "Shop\/orders-api"/))
  assert.ok(has(3, /^under a link/))
})

test('serialize → parse is lossless on tricky titles', () => {
  const N = (id, title, parents = []) => ({ id, title, parents, tags: [], attrs: {} })
  const g = {
    nodes: [N('r', 'Root'), N('a', 'why: not a key', ['r']), N('b', 'C# #1 build', ['r']), N('c', 'flow: x', ['r']), N('d', '"quoted"', ['r']), N('e', '1. first', ['r'])],
    edges: [{ id: 'x', from: 'a', to: 'b', label: 'uses: it', dir: 'forward', tags: [], attrs: {} }],
    flows: [],
  }
  const { graph, errors } = parseOutline(serializeOutline(g))
  assert.deepEqual(errors, [])
  assert.deepEqual(titles(graph), g.nodes.map((n) => n.title))
  assert.equal(graph.edges[0].label, 'uses: it')
})

test('a title that only starts with quotes stays whole', () => {
  const r = parseOutline('Edge\n  "quoted" gateway [service]\nUsers\nUsers -> Edge/"quoted" gateway : calls\nUsers -> "quoted" gateway : again\n')
  assert.deepEqual(r.errors, [])
  assert.deepEqual(r.graph?.nodes.map((n) => n.title), ['Edge', '"quoted" gateway', 'Users'])
  assert.equal(r.graph?.nodes[1].type, 'service')
  assert.equal(r.graph?.edges.length, 2)
})

test('tolerated slips: accented keys, tag-only lines, details under flow steps, closest name', () => {
  const r = parseOutline([
    'Autour de Valjean', '  Jean Valjean', '  Cosette',
    'Valjean -> Cosette : adopte', '  détail: élève comme sa fille', '  #assumed',
    'flow: Fuite', '  1. Jean Valjean -> Cosette : emmène', '    when: 1823', '',
  ].join('\n'))
  assert.deepEqual(r.errors, [])
  const [link] = r.graph?.edges ?? []
  assert.equal(r.graph?.nodes.find((n) => n.id === link.from)?.title, 'Jean Valjean')
  assert.equal(link.attrs['détail'], 'élève comme sa fille')
  assert.deepEqual(link.tags, ['assumed'])
  assert.equal(r.graph?.flows[0].steps.length, 1)
  // A tolerant read is a note, never an error.
  assert.ok(r.notes.some((n) => n.line === 3 && /"Valjean" read as "Autour de Valjean\/Jean Valjean"/.test(n.message)))
})
