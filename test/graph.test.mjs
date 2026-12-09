import { test } from 'node:test'
import assert from 'node:assert/strict'
import { makeResolver, norm, splitPolarity } from '../src/core/graph.js'
import { parseOutline } from '../src/core/outline.js'

test('norm ignores case, accents and punctuation', () => {
  assert.equal(norm('  Équipe-Ops (bureau) '), 'equipe ops bureau')
  assert.equal(norm('C#/.NET'), 'c net')
})

test('splitPolarity reads a leading or trailing sign', () => {
  assert.deepEqual(splitPolarity('+ entretient'), { polarity: '+', label: 'entretient' })
  assert.deepEqual(splitPolarity('− freine'), { polarity: '-', label: 'freine' })
  assert.deepEqual(splitPolarity('augmente (+)'), { polarity: '+', label: 'augmente' })
  assert.deepEqual(splitPolarity('HTTP 2-way'), { polarity: undefined, label: 'HTTP 2-way' })
  assert.deepEqual(splitPolarity('-'), { polarity: '-', label: '' })
})

test('resolver: titles, paths, ambiguity, typos and links', () => {
  const { graph } = parseOutline(`A
  config.ts
B
  config.ts
  orders-api
A/config.ts -> orders-api : x
`)
  const r = makeResolver(graph)
  assert.ok('id' in r.resolve('ORDERS API'))
  assert.match(/** @type {any} */ (r.resolve('config.ts')).error, /ambiguous.*"A\/config.ts".*"B\/config.ts"/)
  assert.ok('id' in r.resolve('B/config.ts'))
  assert.match(/** @type {any} */ (r.resolve('ordrs-apii')).error, /did you mean "B\/orders-api"/)
  assert.ok('id' in r.resolve('(A/config.ts -> orders-api)'))
  assert.match(/** @type {any} */ (r.resolve('(orders-api -> A/config.ts)')).error, /no link/)
})

test('resolver: a unique shortened or one-typo name is accepted, an ambiguous one is not', () => {
  const { graph } = parseOutline(`Services
  File SQS lumen-jobs
  Service api
  Service admin
  PostgreSQL RDS
`)
  const r = makeResolver(graph)
  const title = (ref) => {
    const hit = r.resolve(ref)
    return 'id' in hit ? graph.nodes.find((n) => n.id === hit.id)?.title : hit.error
  }
  assert.equal(title('File SQS'), 'File SQS lumen-jobs')
  assert.equal(title('lumen-jobs'), 'File SQS lumen-jobs')
  assert.equal(title('PostgreSQL'), 'PostgreSQL RDS')
  assert.equal(title('Service apis'), 'Service api')
  assert.match(String(title('Service')), /does not name any element/) // two services: no guess
  assert.match(String(title('DB')), /does not name any element/) // too short to guess
})

test('resolver: tolerant reads report the read path as guessed, exact and path reads do not', () => {
  const { graph } = parseOutline(`Services
  File SQS lumen-jobs
  Service api
`)
  const r = makeResolver(graph)
  assert.deepEqual(r.resolve('File SQS'), { id: graph.nodes[1].id, guessed: 'Services/File SQS lumen-jobs' })
  assert.deepEqual(r.resolve('File SQS lumen-jobs'), { id: graph.nodes[1].id })
  assert.deepEqual(r.resolve('Services/Service api'), { id: graph.nodes[2].id })
})
