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
  assert.match(/** @type {any} */ (r.resolve('order-api')).error, /did you mean "B\/orders-api"/)
  assert.ok('id' in r.resolve('(A/config.ts -> orders-api)'))
  assert.match(/** @type {any} */ (r.resolve('(orders-api -> A/config.ts)')).error, /no link/)
})
