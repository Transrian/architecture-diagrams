import test from 'node:test'
import assert from 'node:assert/strict'
import { makeResolver, norm, splitPolarity } from '../lib/graph.mjs'
import { parseOutline } from '../lib/formats/outline.mjs'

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
  const { graph } = parseOutline(`A\n  config.ts\nB\n  config.ts\n  orders-api\nA/config.ts -> orders-api : x\n`)
  const r = makeResolver(graph)
  assert.ok('id' in r.resolve('ORDERS API'))
  assert.match(/** @type {any} */ (r.resolve('config.ts')).error, /ambiguous.*"A\/config.ts".*"B\/config.ts"/)
  assert.ok('id' in r.resolve('B/config.ts'))
  assert.match(/** @type {any} */ (r.resolve('ordrs-apii')).error, /did you mean "B\/orders-api"/)
  assert.ok('id' in r.resolve('(A/config.ts -> orders-api)'))
  assert.match(/** @type {any} */ (r.resolve('(orders-api -> A/config.ts)')).error, /no link/)
})

test('resolver: a unique shortened or one-typo name is accepted, an ambiguous one is not', () => {
  const { graph } = parseOutline(`Services\n  File SQS lumen-jobs\n  Service api\n  Service admin\n  PostgreSQL RDS\n`)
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
