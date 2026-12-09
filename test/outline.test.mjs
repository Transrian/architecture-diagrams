import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseOutline } from '../src/core/outline.js'
import { serializeOutline } from '../src/core/outline-write.js'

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

test('a flow step written "B <- A" is resolved from A to B, the written arrow is kept', () => {
  const { graph, errors } = parseOutline('A\nB\nC\nflow: F\n  1. B <- A : back\n  2. A -> C : fwd\n  B <- A\n')
  assert.deepEqual(errors, [])
  const [s1, s2, s3] = graph.flows[0].steps
  assert.deepEqual([s1.from, s1.to], [graph.nodes[0].id, graph.nodes[1].id])
  assert.equal(s1.arrow, '<-')
  assert.deepEqual([s2.from, s2.to], [graph.nodes[0].id, graph.nodes[2].id])
  assert.equal(s2.arrow, '->')
  assert.equal(s3.arrow, '<-')
})

test('errors carry 0-based lines and suggest a fix', () => {
  const { errors } = parseOutline(`Shop\n  orders-api\nClient -> ordrs-apii : x\n  Child under link\n`)
  assert.ok(errors.some((e) => e.line === 2 && e.message.startsWith('"Client" does not name any element')))
  assert.ok(errors.some((e) => e.line === 2 && /did you mean "Shop\/orders-api"/.test(e.message)))
  assert.ok(errors.some((e) => e.line === 3 && e.message.startsWith('under a link')))
  assert.ok(errors.every((e) => e.character === 1 && !/^line \d+/.test(e.message)))
})

test('serialize → parse is lossless on tricky titles', () => {
  const N = (id, title, parents = []) => ({ id, title, parents, tags: [], attrs: {} })
  const g = {
    nodes: [
      N('r', 'Root'),
      N('a', 'why: not a key', ['r']),
      N('b', 'C# #1 build', ['r']),
      N('c', 'flow: x', ['r']),
      N('d', '"quoted"', ['r']),
      N('e', '1. first', ['r']),
    ],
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
  const r = parseOutline(
    [
      'Autour de Valjean',
      '  Jean Valjean',
      '  Cosette',
      'Valjean -> Cosette : adopte',
      '  détail: élève comme sa fille',
      '  #assumed',
      'flow: Fuite',
      '  1. Jean Valjean -> Cosette : emmène',
      '    when: 1823',
      '',
    ].join('\n'),
  )
  assert.deepEqual(r.errors, [])
  const [link] = r.graph?.edges ?? []
  assert.equal(r.graph?.nodes.find((n) => n.id === link.from)?.title, 'Jean Valjean')
  assert.equal(link.attrs['détail'], 'élève comme sa fille')
  assert.deepEqual(link.tags, ['assumed'])
  assert.deepEqual(r.notes, [{ message: '"Valjean" read as "Autour de Valjean/Jean Valjean"', line: 3, character: 1 }])
  const [step] = r.graph?.flows[0].steps ?? []
  assert.equal(r.graph?.flows[0].steps.length, 1)
  assert.equal(step.index, 1)
  assert.deepEqual(step.attrs, { when: '1823' })
})

test('positions: diagnostics and graph entries carry 0-based lines', () => {
  const r = parseOutline('A\nB\nflow: F\n  1. A -> B\nA -> Nope : x\nA -> B : back\n')
  assert.deepEqual(r.errors, [{ message: '"Nope" does not name any element', line: 4, character: 1 }])
  assert.ok(r.errors.every((e) => e.character === 1 && !/^line \d+/.test(e.message)))
  assert.deepEqual(r.notes, [])
  assert.deepEqual(r.graph.nodes.map((n) => n.line), [0, 1])
  assert.equal(r.graph.edges[0].line, 5)
  assert.equal(r.graph.flows[0].line, 2)
  const [step] = r.graph.flows[0].steps
  assert.equal(step.line, 3)
  assert.equal(step.index, 1)
  assert.deepEqual(step.attrs, {})
})

test('guessed names: tolerant reads become notes, exact reads do not', () => {
  const r = parseOutline('Services\n  File SQS lumen-jobs\n  Service api\nService api -> File SQS : publie\n')
  assert.deepEqual(r.errors, [])
  assert.deepEqual(r.notes, [{ message: '"File SQS" read as "Services/File SQS lumen-jobs"', line: 3, character: 1 }])
  const plain = parseOutline('File SQS lumen-jobs\nService api\nService api -> File SQS lumen-jobs : ok\n')
  assert.deepEqual(plain.errors, [])
  assert.deepEqual(plain.notes, [])
})

test('flow steps keep their written index; plain bullets get null', () => {
  const { graph, errors, notes } = parseOutline('A\nB\nC\nD\nflow: F\n  1. A -> B\n  2. B -> C\n  2. B -> D\n  - C -> D\n')
  assert.deepEqual(errors, [])
  assert.deepEqual(notes, [])
  const steps = graph.flows[0].steps
  assert.deepEqual(steps.map((s) => s.index), [1, 2, 2, null])
  assert.deepEqual(steps.map((s) => s.line), [5, 6, 7, 8])
  assert.ok(steps.every((s) => s.attrs))
})

test('round trip: serializeOutline(parseOutline(x).graph) re-parses to the same graph', () => {
  const x = `Shop
  orders-api [service, FastAPI] #planned "creates orders"
    why: needed
Client [person]
orders-api -> Client : - ships
Client -> orders-api [sync] #assumed : orders
flow: Checkout
  1. Client -> orders-api
  2. orders-api -> Client
  - Client -> orders-api
`
  const shape = (g) => ({
    titles: g.nodes.map((n) => n.title),
    parents: g.nodes.map((n) => n.parents.map((p) => g.nodes.find((m) => m.id === p)?.title)),
    edges: g.edges.map((e) => [
      g.nodes.find((n) => n.id === e.from)?.title,
      g.nodes.find((n) => n.id === e.to)?.title,
      e.label,
      e.dir,
      e.kind,
      e.tags,
    ]),
    steps: g.flows.flatMap((f) =>
      f.steps.map((s) => [
        g.nodes.find((n) => n.id === s.from)?.title,
        g.nodes.find((n) => n.id === s.to)?.title,
        s.index,
      ]),
    ),
  })
  const first = parseOutline(x)
  assert.deepEqual(first.errors, [])
  const second = parseOutline(serializeOutline(first.graph))
  assert.deepEqual(second.errors, [])
  assert.deepEqual(shape(second.graph), shape(first.graph))
})

test('purity: the v2 core modules import nothing outside src/core/', () => {
  for (const file of ['graph.js', 'outline.js', 'outline-write.js']) {
    const source = readFileSync(new URL(`../src/core/${file}`, import.meta.url), 'utf8')
    const imports = source.split('\n').filter((l) => /^\s*import\b/.test(l))
    for (const line of imports) {
      assert.doesNotMatch(line, /node:|https?:\/\/|'\.\.\//)
      assert.match(line, /^\s*import .+ from '\.\/[\w-]+\.js'\s*$/)
    }
  }
})
