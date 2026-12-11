import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolveLink, shownHash, traceViewIds, viewBlock } from '../src/viewer/share.js'
import { trace } from '../src/viewer/trace.js'
import { parseHash } from '../src/core/links.js'
import { parseOutline } from '../src/core/outline.js'

const el = (id, title, parent = null) => ({ id, title, parent })
const model = {
  elements: Object.fromEntries([
    el('shop', 'Shop'),
    el('shop.api', 'APIs', 'shop'),
    el('shop.api.orders', 'orders-api', 'shop.api'),
    el('shop.api.pay', 'payments-api', 'shop.api'),
    el('shop.front', 'Front', 'shop'),
    el('shop.front.form', 'PaymentForm.tsx', 'shop.front'),
    el('shop.front.pay', 'payments.ts', 'shop.front'),
    el('shop.workers', 'Workers', 'shop'),
    el('shop.workers.mail', 'mailer', 'shop.workers'),
    el('ops', 'Ops'),
    el('ops.mail', 'mailer', 'ops'),
    el('risky', 'Billing: v2'),
  ].map((e) => [e.id, e])),
  order: ['shop', 'shop.api', 'shop.api.orders', 'shop.api.pay', 'shop.front', 'shop.front.form', 'shop.front.pay',
    'shop.workers', 'shop.workers.mail', 'ops', 'ops.mail', 'risky'],
  relations: {
    r1: { source: 'shop.front.form', target: 'shop.front.pay' },
    r2: { source: 'shop.front.pay', target: 'shop.api.orders' },
    r3: { source: 'shop.api.orders', target: 'shop.api.pay' },
    r4: { source: 'risky', target: 'shop.api.orders' },
  },
}
const result = {
  model,
  schemas: [{ view: 'index', title: 'Overview' }, { view: 'shop', title: 'Shop' }],
  extras: [{ view: 'flow1', title: 'Wallet payment', type: 'dynamic' }, { view: 'q1', title: 'Why checkout is slow', type: 'element' }],
}

test('a link opens views by title or id and elements by name, path or id', () => {
  assert.deepEqual(resolveLink(result, parseHash('#view=why%20CHECKOUT%20is%20slow')), { view: { id: 'q1', extra: true }, missing: [] })
  assert.deepEqual(resolveLink(result, { view: 'Shop' }), { view: { id: 'shop', extra: false }, missing: [] })
  assert.deepEqual(resolveLink(result, { el: 'orders-api' }), { el: 'shop.api.orders', missing: [] })
  assert.deepEqual(resolveLink(result, { el: 'Ops/mailer' }), { el: 'ops.mail', missing: [] })
  assert.deepEqual(resolveLink(result, { el: 'shop.workers.mail' }), { el: 'shop.workers.mail', missing: [] })
  assert.deepEqual(resolveLink(result, { view: 'Wallet payment', el: 'payments.ts' }),
    { view: { id: 'flow1', extra: true }, el: 'shop.front.pay', missing: [] })
  // Tolerant like link endpoints.
  assert.equal(resolveLink(result, { el: 'orders' }).el, 'shop.api.orders')
})

test('names a link cannot open are reported, ambiguous ones apart; the rest still opens', () => {
  assert.deepEqual(resolveLink(result, { el: 'mailer' }).missing, [{ what: 'el', name: 'mailer', ambiguous: true }])
  assert.deepEqual(resolveLink(result, { view: 'Nowhere', el: 'orders-api' }),
    { el: 'shop.api.orders', missing: [{ what: 'view', name: 'Nowhere', ambiguous: false }] })
  const twice = { ...result, extras: [...result.extras, { view: 'q2', title: 'Why checkout is slow', type: 'element' }] }
  assert.deepEqual(resolveLink(twice, { view: 'Why checkout is slow' }).missing,
    [{ what: 'view', name: 'Why checkout is slow', ambiguous: true }])
  assert.deepEqual(resolveLink({ ...result, model: null }, { el: 'orders-api' }), { missing: [] })
})

test('the address bar names the open flow or focus view and the selected element, never a schema', () => {
  assert.equal(shownHash(result, { flowView: null, selectedId: null }), '')
  assert.equal(shownHash(result, { flowView: null, selectedId: 'shop.api.pay' }), '#el=payments-api')
  assert.equal(shownHash(result, { flowView: null, selectedId: 'ops.mail' }), '#el=Ops%2Fmailer')
  assert.equal(shownHash(result, { flowView: 'q1', selectedId: 'shop.front.pay' }), '#view=Why%20checkout%20is%20slow&el=payments.ts')
  // A selection absent from the displayed version (timeline) is left out.
  assert.equal(shownHash(result, { flowView: 'flow1', selectedId: 'gone' }), '#view=Wallet%20payment')
  assert.equal(shownHash(null, { flowView: 'q1', selectedId: 'x' }), '')
  // What the page writes opens the same thing again.
  const hash = shownHash(result, { flowView: 'q1', selectedId: 'ops.mail' })
  assert.deepEqual(resolveLink(result, parseHash(hash)), { view: { id: 'q1', extra: true }, el: 'ops.mail', missing: [] })
})

test('a trace becomes a view block: seed first, then depth, then model order, with exact names', () => {
  const up = trace(model, 'shop.api.orders', 'upstream')
  const ids = traceViewIds(model, up.elements, 'shop.api.orders')
  assert.deepEqual(ids, ['shop.api.orders', 'shop.front.pay', 'risky', 'shop.front.form'])
  const block = viewBlock(model, ids, 'Upstream of orders-api')
  assert.equal(block, 'view: Upstream of orders-api\n  orders-api\n  payments.ts\n  "Billing: v2"\n  PaymentForm.tsx\n')
  // A group seed lists the group, not its descendants (the group draws them).
  const group = trace(model, 'shop.api', 'neighbours')
  assert.deepEqual(traceViewIds(model, group.elements, 'shop.api'), ['shop.api', 'shop.front.pay', 'risky'])
  // Ambiguous titles get their shortest exact path; quotes cannot turn the title into a question.
  assert.equal(viewBlock(model, ['ops.mail'], 'Neighbours of "mailer"'), "view: Neighbours of 'mailer'\n  Ops/mailer\n")
})

test('the copied block is a valid view section of a v2 outline', () => {
  const source = '// diagram v2\nShop\n  APIs\n    orders-api\n  Front\n    payments.ts\nBilling: v2\n\npayments.ts -> orders-api\n'
  const block = viewBlock(model, ['shop.api.orders', 'shop.front.pay', 'risky'], 'Upstream of orders-api')
  const parsed = parseOutline(`${source}\n${block}`)
  assert.deepEqual(parsed.errors ?? [], [])
  assert.equal(parsed.graph.views[0].title, 'Upstream of orders-api')
  assert.equal(parsed.graph.views[0].ids.length, 3)
})
