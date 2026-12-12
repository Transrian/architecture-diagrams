// Offline regressions for question views (`view:` blocks): tabs, breadcrumb, unfolding,
// direction, explorer and the details' "In views" row.
// ARCHD_CHROMIUM=/path/to/chrome node --test test/browser/focus-views.mjs
import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { translator } from '../../src/viewer/translation.js'
import { playwright, watchErrors, denyNetwork, renderVersions, nodeText, unfoldChip, foldChip, frameClock, until, shown, settled }
  from '../support/browser.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const artifacts = path.join(root, '.local/focus-views-check')
const QUESTION = 'Why orders are late'
const ASKED = 'what runs between checkout and the oven'
const BAKERY = `// diagram v2
Customer [person]
Courier [external] "delivers parcels"

Bakery
  Storefront [system]
    Basket.tsx
    checkout.ts
  Kitchen [system]
    Services
      order-api [service]
      oven-scheduler [service]
    Jobs
      label-printer [service]
      stock-count [service]
  Ledger [data]

Customer -> Basket.tsx : orders
Basket.tsx -> checkout.ts : basket
checkout.ts -> order-api : POST /orders
order-api -> oven-scheduler : bake
oven-scheduler -> label-printer : print label
order-api -> Ledger : write
label-printer -> Courier : pickup
stock-count -> Ledger : counts

flow: Order to oven
  1. Customer -> Basket.tsx : orders
  2. checkout.ts -> order-api : POST /orders
  3. order-api -> oven-scheduler : bake

view: ${QUESTION} "${ASKED}"
  checkout.ts
  order-api
  oven-scheduler
  Jobs
  Courier
`
// Five views: more than the tab row keeps, so they go in a menu.
const MANY = BAKERY + `
view: Who writes the ledger "every writer of the ledger"
  order-api
  stock-count
  Ledger

view: Basket path "where a basket goes"
  Basket.tsx
  checkout.ts
  order-api

view: Labels "what prints a label"
  oven-scheduler
  label-printer
  Courier

view: Stock "stock counting"
  stock-count
  Ledger
`

async function stageReady(page) {
  await shown(page, page.locator('.archd-stage > svg'), { timeout: 30_000 })
  await page.locator('.archd-stage .archd-node').first().waitFor()
  await settled(page)
}
const crumbsTitle = (page) => page.locator('.archd-crumbs b').first().textContent()
const node = (page, id) => page.locator(`.archd-stage .archd-node[data-element$="${id}"]`).first()
const detail = (page) => page.locator('.archd-detail')

async function explore(page, text) {
  if (!(await page.locator('.archd-explorer').count())) await page.locator('.archd-tools button').filter({ hasText: /Explor/ }).click()
  const input = page.locator('.archd-explorer input')
  await shown(page, input)
  await input.fill(text)
  await shown(page, page.locator('.archd-explorer [role=option]').first())
  await input.press('Enter')
}

describe('question views', { skip: !process.env.ARCHD_CHROMIUM, concurrency: false }, () => {
  let temporary, browser
  const pages = {}
  const errors = [], blocked = []
  before(async () => {
    temporary = await mkdtemp(path.join(tmpdir(), 'archd-focus-views-'))
    for (const [name, source] of Object.entries({ bakery: BAKERY, many: MANY })) {
      const file = path.join(temporary, name + '.txt')
      pages[name] = { file, source, html: path.join(temporary, name + '.html') }
      await renderVersions(file, [source], { output: pages[name].html })
    }
    await mkdir(artifacts, { recursive: true })
    const { chromium } = await playwright()
    browser = await chromium.launch({ executablePath: process.env.ARCHD_CHROMIUM, args: ['--no-sandbox'] })
  }, { timeout: 60_000 })
  after(async () => {
    await browser?.close()
    try {
      assert.deepEqual(errors, [], 'Browser errors')
      assert.deepEqual(blocked, [], 'Question views stay offline')
      for (const { file, source } of Object.values(pages)) assert.equal(await readFile(file, 'utf8'), source, 'Views are display-only')
    } finally {
      if (temporary) await rm(temporary, { recursive: true, force: true })
    }
  })
  async function open(t, name, locale, scheme, motion) {
    const context = await browser.newContext({
      viewport: { width: 1200, height: 800 }, locale, colorScheme: scheme, reducedMotion: motion, serviceWorkers: 'block',
    })
    t.after(() => context.close())
    await denyNetwork(context, blocked)
    const page = await context.newPage()
    watchErrors(page, errors, `${name} ${locale}`)
    await frameClock(page)
    await page.goto(pathToFileURL(pages[name].html).href)
    await stageReady(page)
    return page
  }

  for (const [locale, scheme, motion] of [['en-US', 'light', 'reduce'], ['fr-FR', 'dark', 'no-preference']]) {
    const tr = translator(locale.slice(0, 2))
    test(`a view answers its question and leads back: ${locale}/${scheme}/${motion}`, { timeout: 120_000 }, async (t) => {
      const page = await open(t, 'bakery', locale, scheme, motion)
      const schemaTitle = await crumbsTitle(page)
      // Tabs: flows (▶) then views (◎), in separate groups; the tooltip asks the question.
      const labels = await page.locator('.archd-views > *').evaluateAll((items) =>
        items.map((el) => (el.classList.contains('archd-sep') ? '|' : el.textContent)))
      assert.deepEqual(labels.slice(-4), ['|', '▶ Order to oven', '|', '◎ ' + QUESTION])
      const tab = page.locator('.archd-view-tab')
      assert.equal(await tab.getAttribute('title'), ASKED)

      await tab.click()
      await until(page, () => document.querySelector('.archd-view-tab')?.getAttribute('aria-current') === 'true')
      await stageReady(page)
      assert.equal(await crumbsTitle(page), '◎ ' + QUESTION)
      assert.equal(await page.locator('.archd-crumbs-note').textContent(), ASKED)
      const leave = page.locator('.archd-crumbs').getByRole('button', { name: tr('view.leave'), exact: true })
      await shown(page, leave)
      await page.screenshot({ path: path.join(artifacts, `view-${locale}-${scheme}.png`) })

      // Direction: the schema direction (vertical by default), not the wide stage's flow direction.
      const toHorizontal = page.getByRole('button', { name: tr('direction.toHorizontal'), exact: true })
      await shown(page, toHorizontal)

      // Unfolding works as everywhere: chip, Fold all, details, double-click.
      await settled(page)
      await unfoldChip(page, 'Jobs').click()
      await shown(page, nodeText(page, 'label-printer'))
      assert.equal(await crumbsTitle(page), '◎ ' + QUESTION, 'unfolding stays in the view')
      const foldAll = page.locator('.archd-tools').getByRole('button', { name: tr('foldAll'), exact: true })
      await shown(page, foldAll)
      await foldAll.click()
      await until(page, () => ![...document.querySelectorAll('.archd-stage svg text')].some((x) => x.textContent === 'label-printer'))
      await settled(page)
      await node(page, 'jobs').click()
      await detail(page).getByRole('button', { name: '⊕ ' + tr('unfold'), exact: true }).click()
      await shown(page, nodeText(page, 'stock-count'))
      await settled(page)
      await foldChip(page, 'JOBS').click()
      await until(page, () => ![...document.querySelectorAll('.archd-stage svg text')].some((x) => x.textContent === 'stock-count'))
      await settled(page)
      await node(page, 'jobs').dblclick()
      await shown(page, nodeText(page, 'label-printer'))
      await foldAll.click()
      await settled(page)

      // Details: what the view leaves out, and the views listing the element.
      await node(page, 'order_api').click()
      await shown(page, detail(page))
      assert.match(await detail(page).textContent(), new RegExp(tr('view.outside', { n: 1 })))
      const inViews = detail(page).getByRole('group', { name: tr('view.in') })
      assert.equal(await inViews.getByRole('button').count(), 1)
      assert.ok(await inViews.getByRole('button').isDisabled(), 'the view on screen is not a link')

      // Explorer: an element drawn here is selected in place, any other leaves the view.
      await explore(page, 'oven-scheduler')
      await until(page, () => document.querySelector('.archd-detail h4')?.textContent.startsWith('oven-scheduler'))
      assert.equal(await crumbsTitle(page), '◎ ' + QUESTION, 'a drawn element keeps the view')
      await explore(page, 'Basket.tsx')
      await until(page, () => document.querySelector('.archd-detail h4')?.textContent.startsWith('Basket.tsx'))
      await until(page, () => !document.querySelector('.archd-crumbs-note'))
      assert.equal(await page.locator('.archd-view-tab').getAttribute('aria-current'), null)

      // From the schema, "In views" opens the view with the element selected.
      await explore(page, 'checkout.ts')
      await until(page, () => document.querySelector('.archd-detail h4')?.textContent.startsWith('checkout.ts'))
      await detail(page).getByRole('group', { name: tr('view.in') }).getByRole('button', { name: QUESTION, exact: true }).click()
      await until(page, (title) => document.querySelector('.archd-crumbs b')?.textContent === title, '◎ ' + QUESTION)
      await until(page, () => document.querySelector('.archd-detail h4')?.textContent.startsWith('checkout.ts'))

      // Leaving returns to the schema, which keeps its own direction control.
      await leave.click()
      await until(page, () => !document.querySelector('.archd-crumbs-note'))
      assert.notEqual(await crumbsTitle(page), '◎ ' + QUESTION)
      assert.ok((await crumbsTitle(page)).length > 0 && schemaTitle.length > 0)
      // Flipping in a view changes the schemas' direction, never the flows'.
      await tab.click()
      await stageReady(page)
      await toHorizontal.click()
      await until(page, () => localStorage.getItem('architecture-diagrams.direction') === 'LeftRight')
      assert.equal(await page.evaluate(() => localStorage.getItem('architecture-diagrams.flowDirection')), null)
      await page.locator('.archd-flow').click()
      await shown(page, page.locator('.archd-crumbs').getByRole('button', { name: tr('flow.leave'), exact: true }))
      assert.equal(await crumbsTitle(page), '▶ Order to oven')
    })
  }

  test('beyond four views, a menu lists them and the current one keeps a tab', { timeout: 90_000 }, async (t) => {
    const page = await open(t, 'many', 'en-US', 'light', 'reduce')
    const tr = translator('en')
    assert.equal(await page.locator('.archd-view-tab').count(), 0)
    const toggle = page.locator('.archd-view-menu-toggle')
    assert.equal(await toggle.textContent(), '◎ ' + tr('views.menu', { n: 5 }) + ' ▾')
    await toggle.click()
    const menu = page.locator('.archd-view-menu')
    await shown(page, menu)
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true')
    assert.equal(await menu.locator('button').count(), 5)
    assert.match(await menu.locator('button').first().textContent(), new RegExp(ASKED))
    await until(page, () => document.activeElement?.closest('.archd-view-menu') !== null)
    await page.keyboard.press('ArrowDown')
    assert.match(await page.evaluate(() => document.activeElement.textContent), /Who writes the ledger/)
    await page.keyboard.press('Escape')
    await until(page, () => !document.querySelector('.archd-view-menu'))
    assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('archd-view-menu-toggle')), true)

    await toggle.click()
    await menu.locator('button', { hasText: 'Labels' }).click()
    await until(page, () => document.querySelector('.archd-view-tab[aria-current=true]')?.textContent === '◎ Labels')
    assert.equal(await page.locator('.archd-view-tab').count(), 1, 'only the current view gets a tab')
    await stageReady(page)
    assert.equal(await crumbsTitle(page), '◎ Labels')
    await toggle.click()
    assert.equal(await menu.locator('button[aria-current=true]').textContent(), '◎ Labelswhat prints a label')
    await page.keyboard.press('Escape')
    await until(page, () => !document.querySelector('.archd-view-menu'))
    await page.screenshot({ path: path.join(artifacts, 'many-views.png') })
  })
})
