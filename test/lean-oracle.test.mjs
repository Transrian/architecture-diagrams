// @ts-check
// Oracle parity: the lean in-page engine must compute the same views as the
// full LikeC4 engine. Both sides are projected onto the geometry-free
// contract (nodes, edges, their structural fields) with canonical ids, then
// compared with deepStrictEqual. `canonical` sorts arrays (order-independent
// content check); `canonicalOrdered` keeps the engines' array order — the
// display-order contract, including per-node icon/iconHow, since both engines
// run here on the same reduced icon index.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { canonical, canonicalModel, canonicalOrdered } from './lean-canonical.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const full = await import(root + '/skills/architecture-diagrams/assets/engine.mjs')
const lean = await import(root + '/src/lean/index.mjs')
const fullCompute = full.compute
const leanCompute = lean.compute
const modelOf = lean.modelOf

function assertParity(name, text, options) {
  test(name, async () => {
    const A = canonical(await fullCompute(text, options))
    const B = canonical(leanCompute(text, options))
    assert.deepStrictEqual(B, A)
  })
}

function assertModelParity(name, text) {
  test(name + ' (model)', async () => {
    const A = canonicalModel((await fullCompute(text)).model)
    const B = canonicalModel(modelOf(text))
    assert.deepStrictEqual(B, A)
  })
}

const read = (p) => readFileSync(root + '/' + p, 'utf8')
const reference = read('examples/reference.c4')
const webShop = read('examples/web-shop.c4')
const webShopV2 = read('examples/web-shop-v2.txt')
const linksShop = read('test/fixtures/links-shop.txt')
const scopes = read('test/fixtures/scopes.c4')

for (const [name, text] of [
  ['reference.c4', reference],
  ['web-shop.c4', webShop],
  ['web-shop-v2.txt', webShopV2],
  ['links-shop.txt', linksShop],
]) {
  assertParity(name, text)
  assertModelParity(name, text)
}

for (const dir of ['TopBottom', 'LeftRight', 'BottomTop', 'RightLeft'])
  assertParity(`scopes.c4 ${dir}`, scopes, { direction: dir })

// Expansion sets: none, each top-level group, all (scopes.c4 roots: shop).
for (const expand of [[], ['shop'], ['shop.front', 'shop.backend'], ['shop.front', 'shop.backend', 'shop']]) {
  const label = expand.length ? 'expand ' + expand.join(',') : 'no-expand'
  assertParity(`scopes.c4 ${label}`, scopes, { expand })
}

// Hand-written v1 of the same restricted shape, using both head forms
// (form A `id = kind 'title'`, form B `kind id`) and async/data arrows.
const handV1 = `// diagram v1
model {
  site = system 'Shop site' {
    web = service 'Web'
    api = service 'API'
    db = data 'Orders db'
    web -> api 'requests'
    api -> db 'reads'
  }
  person visitor
  queue = data 'Jobs'
  visitor -> site.web 'browses'
  site.api -[async]-> queue 'enqueues'
}
views {
  dynamic view checkout {
    title 'Checkout'
    visitor -> site.web 'opens the site'
    site.web -> site.api 'validates'
    site.api -> site.db 'reserves'
  }
  view overview of site {
    include *
  }
}
`
assertParity('hand-written v1 (form B)', handV1)
assertModelParity('hand-written v1 (form B)', handV1)

// --- Order-sensitive parity (display order) ---------------------------------
// These run after the canonical tests: they replace both engines' icon index
// with the reduced index of the source under test, which is what the page
// embeds, so per-node icon/iconHow are compared on identical inputs.
function assertOrderParity(name, text, options) {
  test(name + ' (order)', async () => {
    const idx = await full.iconIndexFor([text])
    full.setIconIndex(idx)
    lean.setIconIndex(idx)
    const A = canonicalOrdered(await fullCompute(text, options))
    const B = canonicalOrdered(leanCompute(text, options))
    assert.deepStrictEqual(B, A)
  })
}

for (const dir of ['TopBottom', 'LeftRight']) {
  assertOrderParity(`reference.c4 ${dir}`, reference, { direction: dir })
  assertOrderParity(`scopes.c4 ${dir}`, scopes, { direction: dir })
  assertOrderParity(`hand v1 ${dir}`, handV1, { direction: dir })
}
assertOrderParity('web-shop.c4 TopBottom', webShop)
assertOrderParity('web-shop-v2.txt TopBottom', webShopV2)
assertOrderParity('links-shop.txt TopBottom', linksShop)
assertOrderParity('scopes.c4 expand shop TopBottom', scopes, { direction: 'TopBottom', expand: ['shop'] })
assertOrderParity('scopes.c4 expand shop.front,shop.backend TopBottom', scopes, { direction: 'TopBottom', expand: ['shop.front', 'shop.backend'] })
assertOrderParity('scopes.c4 expand all TopBottom', scopes, { direction: 'TopBottom', expand: ['shop.front', 'shop.backend', 'shop'] })
