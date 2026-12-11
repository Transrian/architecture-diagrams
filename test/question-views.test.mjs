import { test } from 'node:test'
import assert from 'node:assert/strict'
import { viewsListing, outsideLinks } from '../src/viewer/question-views.js'

const box = (id, children = []) => ({ id, children, x: 0, y: 0, width: 1, height: 1 })
const relation = (id, source, target) => ({ id, source, target })
const model = {
  elements: {},
  relations: Object.fromEntries([
    relation('r1', 'shop.web.cart', 'shop.api.orders'),
    relation('r2', 'shop.api.orders', 'shop.db'),
    relation('r3', 'shop.api.orders', 'shop.jobs.mailer'),
    relation('r4', 'shop.web.form', 'shop.web.cart'),
    relation('r5', 'shop.jobs.mailer', 'shop.jobs.stock'),
  ].map((r) => [r.id, r])),
}
// A question view listing cart, orders and the collapsed jobs group, inside context frames.
const view = {
  id: 'focus_q', bounds: { x: 0, y: 0, width: 1, height: 1 }, edges: [],
  nodes: [box('shop', ['shop.web', 'shop.api', 'shop.jobs']), box('shop.web', ['shop.web.cart']),
    box('shop.web.cart'), box('shop.api', ['shop.api.orders']), box('shop.api.orders'), box('shop.jobs')],
  focus: ['shop.web.cart', 'shop.api.orders', 'shop.jobs'],
}

test('views listing an element: only question views naming it directly', () => {
  const result = {
    views: [view, { ...view, id: 'flow', focus: undefined }, { ...view, id: 'other', focus: ['shop.api'] }],
    extras: [
      { view: 'flow', title: 'Flow', type: 'dynamic' },
      { view: 'focus_q', title: 'Question', type: 'element', description: 'why' },
      { view: 'other', title: 'Other', type: 'element' },
    ],
  }
  assert.deepEqual(viewsListing(result, 'shop.api.orders').map((x) => x.title), ['Question'])
  assert.deepEqual(viewsListing(result, 'shop.api').map((x) => x.title), ['Other'], 'an ancestor is not listed through a child')
  assert.deepEqual(viewsListing(result, 'shop.db'), [])
  assert.deepEqual(viewsListing(null, 'shop.db'), [])
})

test('links leaving a question view: other end drawn nowhere, collapsed boxes cover their content', () => {
  assert.equal(outsideLinks(model, view, 'shop.api.orders'), 1, 'orders → db is outside; orders → mailer lands in jobs')
  assert.equal(outsideLinks(model, view, 'shop.web.cart'), 1, 'form → cart is outside')
  assert.equal(outsideLinks(model, view, 'shop.jobs'), 0, 'links inside the collapsed group do not count')
  assert.equal(outsideLinks(model, view, 'shop.web'), 0, 'context frames count nothing')
  assert.equal(outsideLinks(model, view, 'shop.db'), 0, 'an element absent from the view counts nothing')
})
