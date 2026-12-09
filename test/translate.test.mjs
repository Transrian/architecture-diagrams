import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseOutline } from '../src/core/outline.js'
import { translate } from '../src/core/translate.js'
import { hashId, idAllocator, metaKey, quote, RESERVED, slug } from '../src/core/translate-ids.js'

// Every v2 snippet of this file: the unit tests read them, the engine group translates them all.
const SNIP = {
  ids: `// diagram v2
Échéancier
2024 plan
Model
Service
Backend
  API
  API
Edge
  API
Client [person]
配送状态组件
`,
  shop: `// diagram v2
Shop
  orders-api [service]
    why: needed
Client [person]
`,
  kinds: `// diagram v2
Shop
  Widget [factor]
Hub
Leaf
  also: Shop
  also: Hub
Thing #Done #wip
`,
  relations: `// diagram v2
Client [person]
Server [service]
Legacy [external]
Cache [data]
Queue [data]
Client -> Server : + reads
  weight: 4
Server <-> Client : echo
Legacy -- Cache
Client -> Queue [async] : publish
Server -> Legacy [custom] : legacy api
`,
  badlinks: `// diagram v2
Shop
  Child
Shop -> Shop : self
Shop -> Child : down
Child -> Shop : up
`,
  linkToLink: `// diagram v2
A
B
C
A -> B : core
C -> (A -> B) : - depends
`,
  flows: `// diagram v2
A [person]
B [service]
C [data]
D [service]
flow: Payment
  1. A -> B : pays
  2. B -> C : stores
  2. B -> D : copies
  - D -> A : reports
  - C -> D : again
flow: Payment
`,
  backstep: `// diagram v2
A [person]
B [service]
flow: Back
  1. B <- A : arrives
`,
  origin15: `// diagram v2
Shop
  orders-api [service, FastAPI] #planned #wip "creates orders"
    why: needed for checkout
Client [person]
Carrier [external]
orders-api -> Client : + ships
  weight: 3
Client <-> Carrier : tracks
Carrier -- orders-api
flow: Delivery
  1. Client -> orders-api : click
  2. orders-api -> Carrier : notify
  2. orders-api -> Client : confirm
  - Client -> orders-api : again
`,
  rich: `// diagram v2
Shop
  Platform
    Core
      api [service] "entry point"
        why: routes orders
        icon: none
      db [data] #planned #wip "orders store"
      queue [data] #doing
  Mobile [person]
Customer [person]
Partner [external]
Customer -> Mobile : uses
Mobile -> api : + orders
api -> db [async] #new : writes
api -> queue [data] : drains
db <-> queue : syncs
Partner -- api : batch
Customer -> (api -> db) : - depends
flow: Order journey
  1. Customer -> Mobile : asks
  2. Mobile -> api : submit
  2. api -> db : check
  - api -> queue : queue
`,
}

const t = (text) => {
  const parsed = parseOutline(text)
  assert.deepEqual(parsed.errors, [], `parser errors: ${JSON.stringify(parsed.errors)}`)
  const tr = translate(parsed.graph)
  return { ...tr, graph: parsed.graph }
}

test('translate-ids: slug, hashId, idAllocator, metaKey, quote', () => {
  assert.equal(slug('Échéancier'), 'echeancier')
  assert.equal(slug('2024 plan'), '2024_plan')
  assert.equal(slug('配送状态组件'), '')
  assert.equal(slug('a'.repeat(50)), 'a'.repeat(40))
  assert.match(hashId('x'), /^n_[0-9a-z]+$/)
  const alloc = idAllocator()
  assert.equal(alloc('API'), 'api')
  assert.equal(alloc('API'), 'api_2')
  assert.equal(alloc('API'), 'api_3')
  assert.equal(alloc('Model'), 'e_model')
  assert.equal(alloc('Service'), 'e_service')
  assert.equal(alloc('2024 plan'), 'e_2024_plan')
  assert.equal(alloc('配送状态组件'), hashId('配送状态组件'))
  const long = idAllocator()
  assert.equal(long('a'.repeat(40)), 'a'.repeat(40))
  assert.equal(long('a'.repeat(40)), `${'a'.repeat(36)}_2`)
  for (const word of RESERVED) assert.equal(idAllocator()(word), `e_${word}`)
  assert.equal(metaKey('diagram_foo'), 'x_diagram_foo')
  assert.equal(metaKey('diagram'), 'diagram_')
  assert.equal(metaKey('title'), 'title_')
  assert.equal(metaKey('1abc'), 'k1abc')
  assert.equal(metaKey(''), 'key')
  assert.equal(metaKey('why'), 'why')
  assert.equal(quote('plain'), "'plain'")
  assert.equal(quote("it's"), "'it\\'s'")
  assert.equal(quote('a\\b'), "'a\\\\b'")
})

test('ids: accents, digits, reserved, duplicates, same title under two parents, stable Chinese', () => {
  const tr = t(SNIP.ids)
  const [n1, n2, n3, n4, n5, n6, n7, n8, n9, n10, n11] = tr.graph.nodes
  assert.equal(tr.fqnOf[n1.id], 'echeancier')
  assert.equal(tr.fqnOf[n2.id], 'e_2024_plan')
  assert.equal(tr.fqnOf[n3.id], 'e_model')
  assert.equal(tr.fqnOf[n4.id], 'e_service')
  assert.equal(tr.fqnOf[n5.id], 'backend')
  assert.equal(tr.fqnOf[n6.id], 'backend.api')
  assert.equal(tr.fqnOf[n7.id], 'backend.api_2')
  assert.equal(tr.fqnOf[n8.id], 'edge')
  assert.equal(tr.fqnOf[n9.id], 'edge.api')
  assert.equal(tr.fqnOf[n10.id], 'client')
  assert.equal(tr.fqnOf[n11.id], hashId('配送状态组件'))
  assert.match(tr.likec4, /^\/\/ diagram v1\n/)
  assert.match(tr.likec4, /\n\s*echeancier = component 'Échéancier'\n/)
  assert.match(tr.likec4, /\n\s*api_2 = component 'API'\n/)
  assert.match(tr.likec4, new RegExp(`\\n\\s*${tr.fqnOf[n11.id]} = component '配送状态组件'\\n`))
  assert.equal(tr.names['backend.api'], 'Backend/API')
  assert.equal(tr.names['edge.api'], 'Edge/API')
  const again = t(SNIP.ids)
  assert.equal(again.likec4, tr.likec4)
  assert.deepEqual(again.origin, tr.origin)
  assert.deepEqual(again.names, tr.names)
  assert.deepEqual(again.fqnOf, tr.fqnOf)
})

test('stability: a description, a tag and a new unrelated element never change previous FQNs', () => {
  const first = t(SNIP.shop)
  const secondGraph = structuredClone(first.graph)
  secondGraph.nodes.find((n) => n.title === 'orders-api').attrs.why = 'needed badly'
  secondGraph.nodes.find((n) => n.title === 'Client').tags.push('done')
  secondGraph.nodes.push({ id: 'n99', title: 'New thing', parents: [], tags: [], attrs: {}, line: 9 })
  const second = translate(secondGraph)
  for (const [id, fqn] of Object.entries(first.fqnOf)) assert.equal(second.fqnOf[id], fqn)
  assert.equal(second.fqnOf.n99, 'new_thing')
  assert.deepEqual(second.names, { ...first.names, new_thing: 'New thing' })
  assert.match(second.likec4, /#done/)
})

test('kinds and metadata: unknown type, typeless group, state vs other tags, diagram_also', () => {
  const tr = t(SNIP.kinds)
  assert.match(tr.likec4, /widget = component 'Widget' \{\n\s*metadata \{\n\s*diagram_type 'factor'\n/)
  assert.match(tr.likec4, /shop = system 'Shop' \{/)
  assert.match(tr.likec4, /  hub = component 'Hub'\n/)
  assert.match(tr.likec4, /#done/)
  assert.match(tr.likec4, /diagram_tags 'wip'/)
  assert.match(tr.likec4, /leaf = component 'Leaf' \{[\s\S]*diagram_also 'Hub'/)
  assert.ok(!/#wip/.test(tr.likec4))
})

test('relations: polarity, weight, both, none, async and custom kinds', () => {
  const tr = t(SNIP.relations)
  assert.deepEqual(tr.errors, [])
  assert.match(
    tr.likec4,
    /client -> server '\+ reads' \{\n\s*metadata \{\n\s*diagram_polarity '\+'\n\s*diagram_weight '4'\n/,
  )
  assert.match(tr.likec4, /client -> server 'echo' \{[\s\S]*diagram_direction 'both'/)
  assert.match(tr.likec4, /server -> client 'echo' \{[\s\S]*diagram_direction 'both'/)
  assert.match(tr.likec4, /legacy -> cache \{[\s\S]*diagram_direction 'none'/)
  assert.match(tr.likec4, /client -\[async\]-> queue 'publish'/)
  assert.match(tr.likec4, /server -> legacy 'legacy api' \{[\s\S]*diagram_type 'custom'/)
})

test('unrepresentable links: self-link and group to its own content, exact messages and lines', () => {
  const tr = t(SNIP.badlinks)
  assert.deepEqual(tr.errors, [
    { message: '"Shop" links to itself', line: 3, character: 1 },
    {
      message: '"Shop" contains "Shop/Child": a group cannot link to its own content; link the parts instead',
      line: 4,
      character: 1,
    },
    {
      message: '"Shop" contains "Shop/Child": a group cannot link to its own content; link the parts instead',
      line: 5,
      character: 1,
    },
  ])
  assert.match(tr.likec4, /shop = system 'Shop' \{\n\s*child = component 'Child'/)
  assert.ok(!/-> shop\b/.test(tr.likec4) && !/shop -> shop/.test(tr.likec4))
  assert.ok(!/shop -> shop\.child/.test(tr.likec4))
  assert.ok(!/shop\.child -> shop/.test(tr.likec4))
})

test('links to links: diagram_refs on the target relation and one note', () => {
  const tr = t(SNIP.linkToLink)
  assert.deepEqual(tr.errors, [])
  assert.deepEqual(tr.notes, [
    {
      message: '1 link(s) point at other links: they are listed in the details of the link they point at, not drawn.',
      line: 5,
      character: 1,
    },
  ])
  assert.match(tr.likec4, /a -> b 'core' \{\n\s*metadata \{\n\s*diagram_refs 'C -> \(A -> B\) : - depends'\n/)
  assert.ok(!/c -> a\.b|c -> \(/.test(tr.likec4))
})

test('flows: view ids, duplicates, parallel by index, plain single blocks', () => {
  const tr = t(SNIP.flows)
  assert.deepEqual(tr.errors, [])
  assert.match(tr.likec4, /  dynamic view flow_payment \{\n\s+title 'Payment'/)
  assert.match(tr.likec4, /  dynamic view flow_payment_2 \{\n\s+title 'Payment'/)
  assert.match(tr.likec4, /a -> b 'pays'/)
  assert.match(tr.likec4, /parallel \{\n\s+b -> c 'stores'\n\s+b -> d 'copies'\n\s+\}/)
  assert.match(tr.likec4, /d -> a 'reports'/)
  assert.equal(tr.names.flow_payment, 'Payment')
  assert.equal(tr.names.flow_payment_2, 'Payment')
})

test('flows: a "<-" step is swapped by the parser and emitted forward', () => {
  const tr = t(SNIP.backstep)
  assert.deepEqual(tr.errors, [])
  assert.match(tr.likec4, /a -> b 'arrives'/)
  assert.ok(!/b -> a/.test(tr.likec4))
})

test('origin: every LikeC4 line maps to its v2 line in the 15-line sample', () => {
  const { likec4, origin, names } = t(SNIP.origin15)
  const lines = likec4.split('\n')
  assert.equal(likec4.startsWith('// diagram v1\n'), true)
  assert.equal(likec4.endsWith('\n'), true)
  assert.equal(origin.length, lines.length - 1)
  const at = (text) => lines.findIndex((l) => l === text)
  assert.equal(origin[0], 0)
  assert.equal(origin[1], 0)
  assert.equal(origin[at("  shop = system 'Shop' {")], 1)
  assert.equal(origin[at('      #planned')], 2)
  assert.equal(origin[at("      description 'creates orders'")], 2)
  assert.equal(origin[at("      technology 'FastAPI'")], 2)
  assert.equal(origin[at('        diagram_tags \'wip\'')], 2)
  assert.equal(origin[at("        why 'needed for checkout'")], 2)
  assert.equal(origin[at("  client = person 'Client'")], 4)
  assert.equal(origin[at("  carrier = external 'Carrier'")], 5)
  assert.equal(origin[at("  shop.orders_api -> client '+ ships' {")], 6)
  assert.equal(origin[at("      diagram_weight '3'")], 6)
  assert.equal(origin[at('  client -> carrier \'tracks\' {')], 8)
  assert.equal(origin[at('      diagram_direction \'both\'')], 8)
  assert.equal(origin[at('  carrier -> shop.orders_api {')], 9)
  assert.equal(origin[at("      diagram_direction 'none'")], 9)
  assert.equal(origin[lines.indexOf('}')], 0)
  assert.equal(origin[at('views {')], 10)
  assert.equal(origin[at('  dynamic view flow_delivery {')], 10)
  assert.equal(origin[at("    title 'Delivery'")], 10)
  assert.equal(origin[at("    client -> shop.orders_api 'click'")], 11)
  assert.equal(origin[at('    parallel {')], 12)
  assert.equal(origin[at("      shop.orders_api -> carrier 'notify'")], 12)
  assert.equal(origin[at("      shop.orders_api -> client 'confirm'")], 13)
  const par = at('    parallel {')
  assert.equal(lines[par + 3], '    }')
  assert.equal(origin[par + 3], 12)
  assert.equal(origin[at("    client -> shop.orders_api 'again'")], 14)
  assert.equal(origin[lines.length - 2], 10)
  assert.equal(names['shop.orders_api'], 'Shop/orders-api')
  assert.equal(names.flow_delivery, 'Delivery')
})

test('purity: the v2 translator imports nothing outside src/core/', () => {
  for (const file of ['translate.js', 'translate-ids.js']) {
    const source = readFileSync(new URL(`../src/core/${file}`, import.meta.url), 'utf8')
    for (const line of source.split('\n').filter((l) => /^\s*import\b/.test(l))) {
      assert.doesNotMatch(line, /node:|https?:\/\/|'\.\.\//)
      assert.match(line, /^\s*import .+ from '\.\/[\w-]+\.js'\s*$/)
    }
  }
})

test('the built engine accepts every translated snippet', async () => {
  const { compute } = await import('../skills/architecture-diagrams/assets/engine.mjs')
  for (const [name, text] of Object.entries(SNIP)) {
    const { graph, errors } = parseOutline(text)
    assert.deepEqual(errors, [], `${name}: parse errors`)
    const tr = translate(graph)
    assert.equal(tr.origin.length, tr.likec4.split('\n').length - 1, `${name}: origin length`)
    const result = await compute(tr.likec4)
    assert.deepEqual(result.errors, [], `${name}: engine errors ${JSON.stringify(result.errors)}`)
  }
})
