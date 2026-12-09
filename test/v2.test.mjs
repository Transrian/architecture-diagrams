// Engine reads `// diagram v2` outlines: prepare → translate → unchanged v1 pipeline.
// Needs the built engine.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as engine from '../skills/architecture-diagrams/assets/engine.mjs'

const FULL = `// diagram v2
Shop [system] "the storefront"
  Orders [system] "order handling"
    api [service] "order intake"
    db [data, PostgreSQL] "order database"
  Payments [service] "payment capture"
Ops [system]
  queue [data, RabbitMQ] "job queue"
Buyer [person]
Buyer -> api : places
api -> db : stores
api -> queue [async] : enqueues
flow: Order journey
  1. Buyer -> api : asks
  2. api -> queue : hand off
  2. api -> db : persist
  - db -> Buyer : confirms
`

test('a valid v2 outline computes: groups, nested group, root person, async link, parallel flow', async () => {
  const result = await engine.compute(FULL)
  assert.deepEqual(result.errors, [], JSON.stringify(result.errors))
  assert.deepEqual(result.problems, [], JSON.stringify(result.problems))
  assert.deepEqual(result.advisories, [])
  assert.equal(result.format, 2)
  assert.deepEqual(result.schemas.map((s) => s.title), ['Shop', 'Ops'])
  assert.ok(result.extras.some((extra) => extra.title === 'Order journey'), 'the flow is an extra view')
  assert.deepEqual(
    Object.keys(result.model.elements).sort(),
    ['buyer', 'ops', 'ops.queue', 'shop', 'shop.orders', 'shop.orders.api', 'shop.orders.db', 'shop.payments'],
  )
})

test('an unknown name on v2 line 7 is one error at line 6 with the parser message', async () => {
  const source = `// diagram v2
Shop [system]
  api [service]
  db [data]
Buyer [person]
Buyer -> api : asks
api -> ghost : missing
`
  const result = await engine.compute(source)
  assert.equal(result.errors.length, 1)
  assert.equal(result.errors[0].line, 6, 'v2 lines are 0-based in results')
  assert.equal(result.errors[0].character, 1)
  assert.equal(result.errors[0].file, 'diagram.c4')
  assert.equal(result.errors[0].message, '"ghost" does not name any element')
})

test('a lint problem on a v2 line prints the title path, not the LikeC4 id', async () => {
  const long = 'x'.repeat(40)
  const source = `// diagram v2
Group [system]
  Child [service]
  ${long}
`
  const result = await engine.compute(source)
  assert.deepEqual(result.errors, [])
  assert.equal(result.problems.length, 1)
  assert.equal(result.problems[0].line, 3, 'v2 line 4 (0-based 3)')
  assert.ok(result.problems[0].message.includes(`Group/${long}`), 'the title path is in the message')
  assert.doesNotMatch(result.problems[0].message, /group\./, 'no LikeC4 id')
  assert.match(result.problems[0].message, /Move the detail to a "description" or a key: value line\./)
})

test('a root-level leaf is refused with the v2 wording', async () => {
  const result = await engine.compute(`// diagram v2
Widget [factor]
`)
  assert.deepEqual(result.errors, [])
  assert.equal(result.problems.length, 1)
  assert.equal(result.problems[0].line, 1)
  assert.equal(
    result.problems[0].message,
    '`Widget` sits alone at the root: indent it under a group (only [person] and [external] may stay at the root).',
  )
})

test('a tolerant name read is a note on the link line, not an error', async () => {
  const source = `// diagram v2
Services [system]
  File SQS jobs [service]
  Worker [service]
File SQS -> Worker : hands off
`
  const result = await engine.compute(source)
  assert.deepEqual(result.errors, [])
  assert.deepEqual(result.advisories, [])
  assert.equal(result.notes.length, 1)
  assert.equal(result.notes[0].line, 4, 'the link line')
  assert.equal(result.notes[0].message, '"File SQS" read as "Services/File SQS jobs"')
})

test('a rejected icon lands on the element v2 line, not a LikeC4 line', async () => {
  const source = `// diagram v2
Services [system]
  Lambda [service, Node.js]
    icon: aws:does-not-exist
`
  const result = await engine.compute(source)
  assert.ok(result.errors.length > 0)
  assert.ok(result.errors.every((error) => error.line === 2), JSON.stringify(result.errors))
  assert.ok(result.errors.some((error) => /aws:does-not-exist/.test(error.message)), JSON.stringify(result.errors))
})

test('modelOf and iconIds accept v2 through the same parse cache', async () => {
  const computed = await engine.compute(FULL)
  assert.equal(await engine.modelOf(FULL), computed.model, 'same cached model object')
  assert.equal(await engine.modelOf(`// diagram v2
Shop [system]
  api [service]
api -> ghost : missing
`), null)
  const iconV2 = `// diagram v2
Stack [system]
  api [service]
    icon: none
  db [data, PostgreSQL]
`
  const iconV1 = `// diagram v1
model {
  stack = system 'Stack' {
    api = service 'API' { icon none }
    db = data 'DB' { technology 'PostgreSQL' }
  }
}
`
  const v2ids = await engine.iconIds(iconV2)
  const v1ids = await engine.iconIds(iconV1)
  assert.ok(v2ids.has('tech:postgresql'), 'the v2 file keeps its technology icon')
  assert.deepEqual([...v2ids].sort(), [...v1ids].sort(), 'same icons as the equivalent v1 diagram')
})

test('v1 sources keep their exact verdict and format 1', async () => {
  const source = readFileSync(new URL('../examples/web-shop.c4', import.meta.url), 'utf8')
  const result = await engine.compute(source)
  assert.deepEqual(result.errors, [])
  assert.deepEqual(result.problems, [])
  assert.deepEqual(result.advisories, [])
  assert.equal(result.format, 1)
  assert.equal(result.names, null)
})
