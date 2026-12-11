// Focus views (`view:` blocks) end to end: outline, translation, engine layout/unfolding/advice, page links.
// Needs the built engine.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseOutline } from '../src/core/outline.js'
import { serializeOutline } from '../src/core/outline-write.js'
import { translate } from '../src/core/translate.js'
import { elementPath, findElement, findView, formatHash, parseHash, targetHash } from '../src/core/links.js'
import { RULES } from '../src/core/vocab.js'
import * as engine from '../skills/architecture-diagrams/assets/engine.mjs'

const SHOP = `// diagram v2
Customer [person]
Card network [external]
Shop
  Front
    Checkout
      payment form
      payments.ts
    Catalog
  Back
    APIs
      orders-api
      payments-api
    Workers
      mailer
      stock-sync
  Storage
    orders db [data]

Customer -> payment form : pays
payment form -> payments.ts : token
payments.ts -> orders-api : POST /orders
orders-api -> payments-api : charge
payments-api -> Card network : authorize
payments-api -> mailer : paid
orders-api -> orders db : orders
stock-sync -> orders db : stock
`

const VIEW = `
view: Why checkout is slow "what runs between a tap and a paid order"
  payments.ts
  orders-api
  APIs/payments-api
  Workers
  Card network
`

const parse = (text) => parseOutline(text)
const focusOf = (result) => result.views.find((v) => v.id.startsWith('focus_'))

test('a view block lists element names resolved like link endpoints, with an optional description', () => {
  const { graph, errors, notes } = parse(SHOP + VIEW + '\nvue: Stock\n  - stock\n  orders db\n')
  assert.deepEqual(errors, [])
  assert.equal(graph.views.length, 2)
  const [why, stock] = graph.views
  assert.equal(why.title, 'Why checkout is slow')
  assert.equal(why.description, 'what runs between a tap and a paid order')
  assert.deepEqual(why.ids.map((id) => graph.nodes.find((n) => n.id === id).title),
    ['payments.ts', 'orders-api', 'payments-api', 'Workers', 'Card network'])
  assert.equal(stock.description, undefined)
  assert.deepEqual(notes.map((n) => n.message), ['"stock" read as "Shop/Back/Workers/stock-sync"'])
  // A view is not a group: none of its lines became an element.
  assert.equal(graph.nodes.some((n) => /view|vue/i.test(n.title)), false)
})

test('view lines that are links, attributes, unknown names or link references are errors', () => {
  const bad = SHOP + '\nview: Bad\n  orders-api -> payments-api\n  why: because\n  nowhere\n  (orders-api -> payments-api)\n'
  const { errors } = parse(bad)
  const lines = bad.split('\n')
  const start = lines.indexOf('view: Bad')
  const at = (needle) => lines.findIndex((l, i) => i > start && l.includes(needle))
  assert.deepEqual(errors.map((e) => e.line), [at('orders-api -> payments-api'), at('why:'), at('nowhere'), at('(orders-api')])
  assert.match(errors[0].message, /element names, one per line/)
  assert.match(errors[2].message, /does not name any element/)
  assert.match(errors[3].message, /not links/)
})

test('serializing a graph with views reads back the same views', () => {
  const { graph } = parse(SHOP + VIEW)
  const again = parse(serializeOutline(graph))
  assert.deepEqual(again.errors, [])
  assert.deepEqual(again.graph.views.map(({ title, description, ids }) => ({ title, description, ids })),
    graph.views.map(({ title, description, ids }) => ({ title, description, ids })))
})

test('translation: listed elements and ancestor frames, no relation but those between listed pairs', () => {
  const t = translate(parse(SHOP + VIEW).graph)
  assert.deepEqual(t.errors, [])
  const text = t.likec4.split('\n')
  const open = text.findIndex((l) => l.startsWith('  view focus_why_checkout_is_slow {'))
  assert.ok(open > 0)
  assert.deepEqual(text.slice(open + 1, open + 5), [
    "    title 'Why checkout is slow'",
    "    description 'what runs between a tap and a paid order'",
    '    include shop, shop.front, shop.front.checkout, shop.front.checkout.payments_ts, shop.back, shop.back.apis, ' +
      'shop.back.apis.orders_api, shop.back.apis.payments_api, shop.back.workers, card_network',
    '    exclude * -> *',
  ])
  assert.equal(text[open + 5].split(', ').length, 10, 'one include per pair of the 5 listed elements')
  assert.deepEqual(t.focus.focus_why_checkout_is_slow, {
    listed: ['shop.front.checkout.payments_ts', 'shop.back.apis.orders_api', 'shop.back.apis.payments_api', 'shop.back.workers',
      'card_network'],
    close: open + 6,
  })
  assert.equal(text[open + 6], '  }')
  assert.equal(t.names.focus_why_checkout_is_slow, 'Why checkout is slow')
})

test('translation refuses duplicate flow/view titles, empty views and long descriptions; notes a listed frame', () => {
  const long = 'x'.repeat(RULES.description + 1)
  const dup = translate(parse(SHOP + '\nflow: Pay\n  payments.ts -> orders-api : go\n\nview: pay\n  mailer\n').graph)
  assert.match(dup.errors[0].message, /another flow or view is titled "pay"/)
  const empty = translate(parse(SHOP + '\nview: Nothing\n').graph)
  assert.match(empty.errors[0].message, /lists no element/)
  const desc = translate(parse(SHOP + `\nview: Long "${long}"\n  mailer\n`).graph)
  assert.match(desc.errors[0].message, new RegExp(`at most ${RULES.description}`))
  const frame = translate(parse(SHOP + '\nview: Frame\n  Back\n  orders-api\n').graph)
  assert.deepEqual(frame.errors, [])
  assert.match(frame.notes.at(-1).message, /"Shop\/Back" contains listed "Shop\/Back\/APIs\/orders-api", so it is drawn as a frame/)
})

test('engine: frames, exact links, a listed group unfolds in place inside the focus view only', async () => {
  const source = SHOP + VIEW
  const plain = await engine.compute(source)
  assert.deepEqual(plain.errors, [])
  assert.deepEqual(plain.extras.at(-1), {
    view: 'focus_why_checkout_is_slow', title: 'Why checkout is slow', type: 'element',
    description: 'what runs between a tap and a paid order',
  })
  const view = focusOf(plain)
  const frames = view.nodes.filter((n) => n.children.length).map((n) => n.id)
  assert.deepEqual(frames, ['shop', 'shop.front', 'shop.front.checkout', 'shop.back', 'shop.back.apis'])
  assert.deepEqual(view.nodes.filter((n) => n.unfold).map((n) => n.id), ['shop.back.workers'])
  assert.deepEqual(view.edges.map((e) => `${e.source} -> ${e.target}`).sort(), [
    'shop.back.apis.orders_api -> shop.back.apis.payments_api',
    'shop.back.apis.payments_api -> card_network',
    'shop.back.apis.payments_api -> shop.back.workers',
    'shop.front.checkout.payments_ts -> shop.back.apis.orders_api',
  ])
  const open = await engine.compute(source, { expand: ['shop.back.workers'] })
  const unfolded = focusOf(open)
  assert.ok(unfolded.nodes.some((n) => n.id === 'shop.back.workers.stock_sync'))
  assert.ok(unfolded.edges.some((e) => e.target === 'shop.back.workers.mailer'))
  assert.equal(unfolded.nodes.find((n) => n.id === 'shop.back.workers').expanded, true)
  // stock-sync -> orders db stays hidden: orders db is not listed.
  assert.equal(unfolded.nodes.some((n) => n.id === 'shop.storage.orders_db'), false)
})

test('engine advice: single-element views, oversized views and too many views; never a refusal', async () => {
  const many = Array.from({ length: RULES.views + 1 }, (_, i) => `\nview: Q${i}\n  orders-api\n  payments-api\n`).join('')
  const r = await engine.compute(SHOP + many + '\nview: Lonely\n  mailer\n')
  assert.deepEqual(r.errors, [])
  assert.deepEqual(r.problems, [])
  const advice = r.advisories.map((a) => a.message)
  assert.ok(advice.includes(`${RULES.views + 2} views: target ${RULES.views}. Delete the views whose question is settled.`))
  assert.ok(advice.some((m) => m.startsWith('view `Lonely` lists a single element')))
  const lonely = r.advisories.find((a) => a.message.startsWith('view `Lonely`'))
  assert.equal(lonely.line, (SHOP + many).split('\n').length, 'advice points at the view: line')
})

test('page links: hashes, exact element names and view lookup', async () => {
  assert.deepEqual(parseHash('#view=Why%20slow&el=Back%2FAPIs'), { view: 'Why slow', el: 'Back/APIs' })
  assert.deepEqual(parseHash('#section-2'), {})
  assert.equal(formatHash({ view: 'A & B', el: 'x+y' }), '#view=A%20%26%20B&el=x%2By')
  const dup = await engine.compute(`// diagram v2
Shop
  Front
    api
  Back
    api
    worker
api -> worker : x
`.replace('api -> worker', 'Back/api -> worker'))
  assert.deepEqual(dup.errors, [])
  assert.equal(elementPath(dup.model, 'shop.back.api'), 'Back/api')
  assert.equal(elementPath(dup.model, 'shop.back.worker'), 'worker')
  assert.deepEqual(findElement(dup.model, 'Front/api'), { id: 'shop.front.api' })
  assert.ok('error' in findElement(dup.model, 'api'))
  const shop = await engine.compute(SHOP + VIEW)
  const views = [...shop.extras, ...shop.schemas]
  assert.equal(findView(views, 'why checkout is SLOW'), 'focus_why_checkout_is_slow')
  assert.deepEqual(targetHash(shop, 'Why checkout is slow'), { hash: '#view=Why%20checkout%20is%20slow' })
  assert.deepEqual(targetHash(shop, 'payments-api'), { hash: '#el=payments-api' })
  assert.match(targetHash(shop, 'nowhere').error, /nor any view/)
})
