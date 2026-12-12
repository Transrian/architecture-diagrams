// Optional offline browser smoke test; not collected by test/*.test.mjs.
// ARCHD_CHROMIUM=/path/to/chrome node --test test/browser/standalone.mjs
// Playwright comes from pinned build dependencies (ARCHD_PLAYWRIGHT overrides it).
import { test, describe, before, after } from 'node:test'
import { contrast } from '../support/contrast.mjs'
import { STATES } from '../../src/viewer/theme.js'
import { childCam, frac, geom, phi } from '../../src/viewer/zoom.js'
import assert from 'node:assert/strict'
import { readFile, mkdir, mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir, availableParallelism } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  playwright,
  ready,
  focused,
  settled,
  nodeText,
  unfoldChip,
  watchErrors,
  denyNetwork,
  frameClock,
  clockOf,
  advance,
  until,
  shown,
  renderVersions,
} from '../support/browser.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const artifacts = path.join(root, '.local/standalone-check')

const labels = {
  en: { fit: 'Fit', theme: 'Theme', snapshot: 'Snapshot of reference', empty: 'No diagram yet' },
  fr: { fit: 'Ajuster', theme: 'Thème', snapshot: 'Instantané de reference', empty: 'Pas encore de schéma' },
  zh: { fit: '适应窗口', theme: '主题', snapshot: 'reference 的快照', empty: '还没有架构图' },
}

async function hitTargets(page) {
  const targets = await page.locator(
    '.archd-header button, .archd-tools button, .archd-time input, .archd-crumbs button, .archd-legend-toggle, button.archd-tree-toggle',
  ).evaluateAll((items) => items.map((el) => {
    const box = el.getBoundingClientRect()
    return { name: el.getAttribute('aria-label') ?? el.textContent, width: box.width, height: box.height }
  }))
  assert.ok(targets.length > 0)
  assert.deepEqual(targets.filter(({ width, height }) => width < 24 || height < 24), [], 'HTML hit targets are at least 24×24 CSS px')
}

async function shortChrome(page) {
  const toggle = page.locator('.archd-legend-toggle')
  await until(page, () => document.querySelector('.archd-legend-toggle')?.getAttribute('aria-pressed') === 'false')
  assert.equal(await toggle.getAttribute('aria-pressed'), 'false', 'short windows start with the legend collapsed')
  assert.ok((await page.locator('.archd-stage').boundingBox()).height >= 350, 'short windows keep most height for the stage')
  const row = page.locator('.archd-views')
  const cue = await row.evaluate((el) => {
    el.scrollLeft = el.scrollWidth
    const tab = el.querySelector('button:last-child').getBoundingClientRect(), box = el.getBoundingClientRect()
    return { overflows: el.scrollWidth > el.clientWidth, cue: !!el.parentElement.querySelector('.archd-tabs-overflow'),
      accessible: tab.left >= box.left - 0.5 && tab.right <= box.right + 0.5 }
  })
  assert.ok(cue.overflows && cue.cue, 'overflowing tabs have a visible sideways-scroll cue')
  assert.ok(cue.accessible, 'the full last flow label can be scrolled into view')
  await row.evaluate((el) => { el.scrollLeft = 0 })
  await toggle.click()
  await page.setViewportSize({ width: 700, height: 480 })
  assert.equal(await toggle.getAttribute('aria-pressed'), 'true', 'a saved open legend overrides the short-window default')
  await toggle.click()
  await page.setViewportSize({ width: 700, height: 500 })
}

async function boundedChanges(page, height, locale) {
  const changes = page.getByRole('button', { name: locale === 'fr-FR' ? 'Changements' : locale === 'zh-CN' ? '变更' : 'Changes', exact: true })
  await changes.click()
  const panel = page.locator('.archd-changes')
  await shown(page, panel.locator('details'))
  await panel.locator('details').evaluateAll((items) => items.forEach((item) => { item.open = true }))
  assert.ok((await panel.boundingBox()).height <= height / 4 + 0.5, 'Changes is bounded to a quarter of the viewport')
  const status = panel.locator('[role=status]')
  const before = await status.boundingBox()
  const scrolled = await panel.evaluate((el) => {
    const scroller = [el, ...el.querySelectorAll('*')].find((node) => node.scrollHeight > node.clientHeight + 1)
    if (!scroller) return false
    scroller.scrollTop = scroller.scrollHeight
    return scroller.scrollTop > 0
  })
  if (height === 500) assert.ok(scrolled, 'expanded disclosures scroll in the short panel')
  assert.deepEqual(await status.boundingBox(), before, 'summary stays visible while disclosures scroll')
  assert.ok(before.y + before.height <= (await panel.boundingBox()).y + (await panel.boundingBox()).height)
  await changes.click()
}

async function background(page, expected) {
  await until(page, (value) => getComputedStyle(document.body).backgroundColor === value, expected)
}

async function watchContext(page, id) {
  await page.evaluate((id) => {
    const token = { active: true, samples: [] }
    window.__archdContextWatch = token
    const sample = () => {
      const node = document.querySelector(`[data-element="${id}"]`)
      if (node) {
        let opacity = 1
        for (let p = node; p instanceof Element; p = p.parentElement) opacity *= Number(getComputedStyle(p).opacity)
        token.samples.push(opacity)
      }
      if (token.active) requestAnimationFrame(sample)
    }
    requestAnimationFrame(sample)
  }, id)
}
async function contextSamples(page) {
  return page.evaluate(() => {
    const token = window.__archdContextWatch
    token.active = false
    return { samples: token.samples, reduce: matchMedia('(prefers-reduced-motion: reduce)').matches }
  })
}

async function zoomUnfolded(page, group, title, children, { leave = true } = {}) {
  const sample = () =>
    page.evaluate(
      ({ group, children }) => {
        const rectOf = (id) =>
          [...document.querySelectorAll('.archd-node')]
            .filter((node) => node.dataset.element === id)
            .map((node) => {
              let opacity = 1
              for (let p = node; p instanceof Element; p = p.parentElement) opacity *= Number(getComputedStyle(p).opacity)
              const r = node.querySelector('.archd-shape').getBoundingClientRect()
              return { x: r.x, y: r.y, width: r.width, height: r.height, opacity }
            })
            .sort((a, b) => b.opacity - a.opacity)[0]
        const frame = rectOf(group)
        return {
          focus: document.querySelector('.archd-crumbs b')?.textContent,
          frame,
          linkOpacity: Math.max(
            0,
            ...[...document.querySelectorAll('.archd-edge')]
              .filter((edge) => edge.textContent === 'filters')
              .map((edge) => {
                let opacity = 1
                for (let p = edge; p instanceof Element; p = p.parentElement) opacity *= Number(getComputedStyle(p).opacity)
                return opacity
              }),
          ),
          children: children.map((id) => {
            const r = rectOf(id)
            return [(r.x - frame.x) / frame.width, (r.y - frame.y) / frame.height, r.width / frame.width, r.height / frame.height]
          }),
        }
      },
      { group, children },
    )
  await advance(page, 550)
  const before = await sample()
  let after = before
  const wheel = async (delta) => {
    const stage = await page.locator('.archd-stage').boundingBox()
    const x = Math.max(stage.x + 5, Math.min(stage.x + stage.width - 5, after.frame.x + after.frame.width / 2))
    const y = Math.max(stage.y + 5, Math.min(stage.y + stage.height - 5, after.frame.y + after.frame.height / 2))
    await page.mouse.move(x, y)
    await page.mouse.wheel(0, delta)
    await advance(page, 100)
    after = await sample()
    assert.ok(after.linkOpacity > 0.99, 'an unchanged routed link never blinks during zoom')
    after.children.forEach((rect, index) =>
      rect.forEach((value, axis) => {
        assert.ok(Math.abs(value - before.children[index][axis]) < 0.0001, `${children[index]} keeps its place during zoom`)
      }),
    )
  }
  for (let i = 0; i < 20 && after.focus !== title; i++) await wheel(-90)
  assert.equal(after.focus, title, 'wheel zoom enters the unfolded group')
  if (leave) {
    await watchContext(page, 'azure.prod.shared')
    for (let i = 0; i < 20 && after.focus !== before.focus; i++) await wheel(90)
    assert.equal(after.focus, before.focus, 'zooming out returns to the parent without rearranging boxes')
    await settled(page)
    const transition = await contextSamples(page)
    assert.ok(
      transition.samples.some((opacity) => opacity > 0.99),
      'parent context becomes fully visible',
    )
    if (!transition.reduce)
      assert.ok(
        transition.samples.some((opacity) => opacity > 0 && opacity < 0.99),
        'new parent context fades in rather than popping',
      )
  }
}

async function scopedNeighbours(page, fitLabel, enterLabel) {
  await unfoldChip(page, 'rg-tracking').click()
  await shown(page, nodeText(page, 'vnet-tracking'))
  await zoomUnfolded(page, 'azure.prod.edge', 'rg-edge', ['azure.prod.edge.frontdoor', 'azure.prod.edge.waf', 'azure.prod.edge.dns'], {
    leave: false,
  })
  const fit = async () => {
    await page.getByRole('button', { name: fitLabel, exact: true }).click()
    await settled(page)
    await focused(page, 'rg-edge')
  }
  await fit()
  for (const id of ['ops', 'azure.prod.shared', 'azure.prod.tracking.vault']) {
    assert.equal(await page.locator(`[data-element="${id}"]`).count(), 0, `${id} is not part of this scope's context`)
  }
  const outside = page.locator('[data-element="azure.prod.tracking"]')
  assert.equal(await outside.locator('[data-chip="fly"]').count(), 1, 'an outside frame has its navigation chip')
  const clipped = await page.evaluate(() => {
    const stage = document.querySelector('.archd-stage').getBoundingClientRect()
    return [...document.querySelectorAll('.archd-node')]
      .filter((node) => {
        const r = node.querySelector('.archd-shape').getBoundingClientRect()
        return r.left < stage.left - 1 || r.top < stage.top - 1 || r.right > stage.right + 1 || r.bottom > stage.bottom + 1
      })
      .map((node) => node.dataset.element)
  })
  assert.deepEqual(clipped, [], 'Fit includes the frame and every visible neighbour')
  await watchContext(page, 'azure.prod.shared')
  await outside.locator('[data-chip="fly"]').click()
  await focused(page, 'rg-tracking')
  await settled(page)
  const ascent = await contextSamples(page)
  if (!ascent.reduce)
    assert.ok(ascent.samples.find((opacity) => opacity > 0) < 0.99, 'scripted ascents fade in their new parent context too')
  await page.locator('.archd-crumbs').getByRole('button', { name: 'sub-contoso-prod', exact: true }).click()
  await focused(page, 'sub-contoso-prod')
  await settled(page)
  await nodeText(page, 'RG-EDGE').click()
  await page.locator('.archd-detail').getByRole('button', { name: enterLabel, exact: true }).click()
  await focused(page, 'rg-edge')
  await fit()
  await nodeText(page, 'RG-TRACKING').dblclick()
  await focused(page, 'rg-tracking')
  await settled(page)
  await page.locator('.archd-crumbs').getByRole('button', { name: 'sub-contoso-prod', exact: true }).click()
  await focused(page, 'sub-contoso-prod')
  await page.locator('.archd-stage').click({ position: { x: 10, y: 10 } })
  await nodeText(page, 'RG-EDGE').click()
  await until(page, () => document.querySelector('.archd-detail h4')?.textContent === 'rg-edge')
  await focused(page, 'sub-contoso-prod')
  await shown(page, nodeText(page, 'vnet-tracking'))
}

async function interruptOpening(page, enterLabel, mode) {
  await page.locator('nav').getByRole('button', { name: 'Azure', exact: true }).click()
  await focused(page, 'Azure')
  await settled(page)
  await page.locator('.archd-stage').focus()
  await page.keyboard.press('Escape')
  await nodeText(page, 'sub-contoso-prod').click()
  // Layout in another renderer must not skip the short interruption window.
  const clock = clockOf(page)
  const sampling = page.evaluate(
    ({ enterLabel, mode }) =>
      new Promise((resolve) => {
        const stage = document.querySelector('.archd-stage'),
          r = stage.getBoundingClientRect()
        const x = r.left + 30,
          y = r.bottom - 30
        const samples = []
        let fired = false
        const sample = () => {
          const node = document.querySelector('[data-element="azure.dev"]')
          let opacity = node ? 1 : 0
          for (let p = node; p instanceof Element; p = p.parentElement) opacity *= Number(getComputedStyle(p).opacity)
          samples.push({ opacity, after: fired })
          if (!fired && opacity > 0.05 && opacity < 0.75) {
            fired = true
            if (mode === 'wheel-in') {
              const box = document.querySelector('[data-element="azure.prod"] .archd-shape').getBoundingClientRect()
              stage.dispatchEvent(
                new WheelEvent('wheel', {
                  deltaY: -30,
                  clientX: box.x + box.width / 2,
                  clientY: box.y + box.height / 2,
                  bubbles: true,
                  cancelable: true,
                }),
              )
            } else if (mode === 'wheel-out' || mode === 'wheel-away')
              stage.dispatchEvent(
                new WheelEvent('wheel', {
                  deltaY: mode === 'wheel-out' ? 30 : -30,
                  clientX: x,
                  clientY: y,
                  bubbles: true,
                  cancelable: true,
                }),
              )
            else {
              stage.dispatchEvent(new PointerEvent('pointerdown', { button: 0, clientX: x, clientY: y, bubbles: true, pointerId: 1 }))
              stage.dispatchEvent(new PointerEvent('pointerup', { button: 0, clientX: x, clientY: y, bubbles: true, pointerId: 1 }))
            }
          }
          if (samples.length < 45) requestAnimationFrame(sample)
          else resolve({ fired, samples })
        }
        const button = [...document.querySelectorAll('.archd-detail button')].find((button) => button.textContent === enterLabel)
        if (!button) throw new Error('Missing Zoom in button before interruption test')
        button.click()
        requestAnimationFrame(sample)
      }),
    { enterLabel, mode },
  )
  await clock.advance(800)
  const result = await sampling
  assert.equal(
    result.fired,
    true,
    `${mode} flight was interrupted while partly open: ${JSON.stringify(result.samples.map((sample) => sample.opacity))}`,
  )
  assert.ok(result.samples.find((sample) => sample.after).opacity < 0.99, `${mode} interruption does not snap its visible context back`)
  if (mode === 'pointer' || mode === 'wheel-away')
    assert.ok(result.samples.at(-1).opacity > 0.99, 'the interruption itself finishes releasing the group')
  if (mode === 'wheel-in')
    assert.ok(
      result.samples.at(-1).opacity < result.samples.findLast((sample) => !sample.after).opacity,
      'scrolling into the opening group continues opening rather than releasing it',
    )
  const target = mode === 'wheel-in' ? 'sub-contoso-prod' : 'Azure'
  if (mode !== 'pointer' && mode !== 'wheel-away') {
    let completed = false
    for (let i = 0; i < 20; i++) {
      const state = await page.evaluate(() => {
        const node = document.querySelector('[data-element="azure.dev"]')
        let opacity = node ? 1 : 0
        for (let p = node; p instanceof Element; p = p.parentElement) opacity *= Number(getComputedStyle(p).opacity)
        const box = document.querySelector('[data-element="azure.prod"] .archd-shape').getBoundingClientRect()
        const stage = document.querySelector('.archd-stage').getBoundingClientRect()
        return {
          opacity,
          focus: document.querySelector('.archd-crumbs b')?.textContent,
          inside: [box.x + box.width / 2, box.y + box.height / 2],
          outside: [stage.x + 30, stage.bottom - 30],
        }
      })
      if (mode === 'wheel-in' ? state.focus === target : state.opacity > 0.99) {
        completed = true
        break
      }
      await page.mouse.move(...(mode === 'wheel-in' ? state.inside : state.outside))
      await page.mouse.wheel(0, mode === 'wheel-in' ? -90 : 90)
      await advance(page, 100)
    }
    assert.ok(completed, `${mode} retains control until the gesture completes`)
  }
  await focused(page, target)
}

describe('standalone browser regressions', { skip: !process.env.ARCHD_CHROMIUM, concurrency: false }, () => {
  let temporary, html, browser
  before(
    async () => {
      temporary = await mkdtemp(path.join(tmpdir(), 'archd-browser-'))
      await mkdir(artifacts, { recursive: true })
      const diagramDir = path.join(temporary, '.diagram')
      await mkdir(diagramDir)
      const file = path.join(diagramDir, 'reference.c4')
      html = path.join(diagramDir, 'reference.html')
      const source = await readFile(path.join(root, 'examples/reference.c4'), 'utf8')
      const previous = source.replace("ops = system 'Operations'", "ops = system 'Operations before'")
        .replace("'POST /scans'", "'POST /events'")
      assert.notEqual(previous, source)
      await renderVersions(file, [previous, source])
      assert.ok((await stat(html)).size <= 5_000_000, 'HTML with two history versions stays within budget')
      const { chromium } = await playwright()
      browser = await chromium.launch({ executablePath: process.env.ARCHD_CHROMIUM, args: ['--no-sandbox'] })
    },
    { timeout: 120_000 },
  )
  after(async () => {
    if (browser) await browser.close()
    if (temporary) {
      assert.equal(path.dirname(temporary), path.resolve(tmpdir()))
      assert.match(path.basename(temporary), /^archd-browser-/)
      await rm(temporary, { recursive: true, force: true })
    }
  })
  async function open(
    t,
    locale = 'en-US',
    colorScheme = 'light',
    reducedMotion = 'reduce',
    { direction = 'TopBottom', controlled = false, file = html, hasTouch = false } = {},
  ) {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 1000 },
      locale,
      colorScheme,
      reducedMotion,
      acceptDownloads: true,
      hasTouch,
      serviceWorkers: 'block',
    })
    const errors = [],
      blocked = []
    t.after(async () => {
      await context.close()
      assert.deepEqual(errors, [], 'Browser errors')
      assert.deepEqual(blocked, [], 'Standalone attempted network access')
    })
    await denyNetwork(context, blocked)
    await context.addInitScript((direction) => {
      if (!localStorage.getItem('architecture-diagrams.direction')) localStorage.setItem('architecture-diagrams.direction', direction)
    }, direction)
    const page = await context.newPage()
    page.setDefaultTimeout(15_000)
    watchErrors(page, errors, locale)
    await frameClock(page, { controlled })
    await page.goto(pathToFileURL(file).href)
    await ready(page)
    return page
  }
  async function unfoldedEdge(page, enterLabel) {
    await nodeText(page, 'sub-contoso-prod').click()
    await page.locator('.archd-detail').getByRole('button', { name: enterLabel, exact: true }).click()
    await focused(page, 'sub-contoso-prod')
    await unfoldChip(page, 'rg-edge').click()
    await shown(page, nodeText(page, 'Front Door'))
    await settled(page)
  }

  describe('isolated contexts', { concurrency: Math.min(6, Math.ceil(availableParallelism() * 1.5)) }, () => {
    for (const locale of ['en-US', 'fr-FR'])
      for (const scheme of ['light', 'dark'])
        test(`chrome interaction states have visible cues: ${locale}/${scheme}`, { timeout: 45_000 }, async (t) => {
          const page = await open(t, locale, scheme)
          const explorer = page.getByRole('button', { name: 'Explorer', exact: true })
          await explorer.click()
          await hitTargets(page)
          const pressed = await explorer.evaluate((el) => {
            const s = getComputedStyle(el)
            return { border: s.borderTopColor, background: s.backgroundColor }
          })
          assert.ok(contrast(pressed.border, pressed.background) >= 3, 'pressed boundary has 3:1 contrast')
          const input = page.locator('.archd-explorer input')
          await input.press('ArrowDown')
          const focus = await page.locator('[role=treeitem]:focus').locator(':scope > .archd-tree-row').evaluate((el) => {
            const s = getComputedStyle(el)
            return { outline: s.outlineStyle, color: s.outlineColor, background: s.backgroundColor }
          })
          assert.equal(focus.outline, 'solid', 'tree focus is not suppressed')
          assert.ok(contrast(focus.color, focus.background) >= 3, 'tree focus has 3:1 contrast')
          await input.fill('a')
          const selected = await page.locator('[role=option][aria-selected=true]').evaluate((el) => {
            const s = getComputedStyle(el)
            return { shadow: s.boxShadow, color: s.color, background: s.backgroundColor }
          })
          assert.notEqual(selected.shadow, 'none', 'selected result has a non-colour position cue')
          assert.ok(contrast(selected.color, selected.background) >= 4.5, 'selected text remains readable')
          const close = page.locator('.archd-explorer .archd-x')
          const before = await close.evaluate((el) => getComputedStyle(el).backgroundColor)
          await close.hover()
          assert.notEqual(await close.evaluate((el) => getComputedStyle(el).backgroundColor), before, 'hover is visible')
        })

    for (const locale of ['en-US', 'fr-FR', 'zh-CN'])
      for (const scheme of ['light', 'dark'])
        test(`help stays bounded with a visible scroll cue: ${locale}/${scheme}`, { timeout: 45_000 }, async (t) => {
          const page = await open(t, locale, scheme, scheme === 'light' ? 'reduce' : 'no-preference')
          await page.setViewportSize({ width: 700, height: 500 })
          const name = locale === 'fr-FR' ? 'Aide' : locale === 'zh-CN' ? '帮助' : 'Help'
          await page.getByRole('button', { name, exact: true }).click()
          const panel = page.locator('.archd-help'), stage = await page.locator('.archd-stage').boundingBox()
          const box = await panel.boundingBox()
          assert.ok(box.y >= stage.y && box.y + box.height <= stage.y + stage.height, 'help fits inside the stage')
          const cue = panel.locator('.archd-help-more')
          assert.equal(await cue.count(), 1, 'cut-off rows have an explicit visible scroll cue')
          await page.screenshot({ path: path.join(artifacts, `help-${locale}-${scheme}.png`) })
          await page.keyboard.press('PageDown')
          await until(page, () => document.querySelector('.archd-help-scroll').scrollTop > 0)
          await page.keyboard.press('End')
          await until(page, () => !document.querySelector('.archd-help-more'))
          const last = await panel.locator('dd').last().boundingBox()
          assert.ok(last.y >= box.y && last.y + last.height <= box.y + box.height, 'the final shortcut is fully reachable')
          await page.keyboard.press('Escape')
          assert.equal(await panel.count(), 0)
          assert.equal(await page.getByRole('button', { name, exact: true }).evaluate((el) => el === document.activeElement), true)
        })

    for (const scheme of ['light', 'dark'])
      test(`state colours and panel text meet WCAG contrast: ${scheme}`, { timeout: 45_000 }, async (t) => {
        const page = await open(t, 'en-US', scheme)
        const samples = await page.evaluate((states) => {
          const samples = []
          const probe = document.createElement('span')
          document.body.appendChild(probe)
          for (const surface of ['bg-base', 'bg-overlay', 'bg-interactive']) {
            probe.style.background = `var(--archd-${surface})`
            for (const [state, color] of [...states, ['secondary', 'var(--archd-label-secondary)']]) {
              probe.style.color = color
              const s = getComputedStyle(probe)
              samples.push({ state, surface, color: s.color, background: s.backgroundColor })
            }
          }
          probe.remove()
          return samples
        }, STATES)
        for (const sample of samples)
          assert.ok(contrast(sample.color, sample.background) >= 4.5,
            `${sample.state} on ${sample.surface}: ${contrast(sample.color, sample.background).toFixed(2)}:1`)
        const chips = await page.locator('.archd-count-chip').evaluateAll((chips) => chips.map((chip) => ({
          color: getComputedStyle(chip.querySelector('text')).fill,
          background: getComputedStyle(chip.querySelector('rect')).fill,
        })))
        assert.ok(chips.length > 0)
        for (const chip of chips) assert.ok(contrast(chip.color, chip.background) >= 4.5, 'group count text is readable')
      })

    test('search keyboard navigation ignores rows scrolling under a parked pointer', { timeout: 45_000 }, async (t) => {
      const page = await open(t)
      await page.setViewportSize({ width: 1280, height: 420 })
      await page.getByRole('button', { name: 'Explorer', exact: true }).click()
      const input = page.locator('.archd-explorer input')
      await input.fill('a')
      const parkedBox = await page.locator('[role=option]').nth(2).boundingBox()
      await page.mouse.move(parkedBox.x + parkedBox.width / 2, parkedBox.y + parkedBox.height / 2)
      await advance(page, 150)
      const active = () => page.locator('[role=option][aria-selected=true]').getAttribute('id')
      let previous = Number((await active()).split('-').at(-1))
      for (let i = 0; i < 14; i++) {
        await input.press('ArrowDown')
        await advance(page, 80)
        const next = Number((await active()).split('-').at(-1))
        assert.equal(next, previous + 1, 'each ArrowDown advances exactly one result')
        previous = next
      }
      const result = await page.locator('[role=option][aria-selected=true] strong').textContent()
      await input.press('Enter')
      await shown(page, page.locator('.archd-detail h4'))
      assert.ok((await page.locator('.archd-detail h4').textContent()).startsWith(result), 'Enter reveals the keyboard result')
      const first = page.locator('[role=option]').first()
      await first.scrollIntoViewIfNeeded()
      const firstBox = await first.boundingBox()
      await page.mouse.move(firstBox.x + firstBox.width / 2, firstBox.y + firstBox.height / 2)
      await advance(page, 80)
      assert.equal(await first.getAttribute('aria-selected'), 'true', 'real pointer movement can still select a row')
    })

    for (const direction of ['LR', 'unknown', 'BottomTop'])
      test(`unknown saved schema direction falls back safely: ${direction}`, { timeout: 45_000 }, async (t) => {
        const page = await open(t, 'en-US', 'light', 'reduce', { direction })
        assert.equal(await page.locator('.archd-err').count(), 0, 'an unknown preference does not cause parse errors')
        await shown(page, page.getByRole('button', { name: 'Layout: vertical — switch to horizontal', exact: true }))
        await page.getByRole('button', { name: 'Layout: vertical — switch to horizontal', exact: true }).click()
        assert.equal(await page.evaluate(() => localStorage.getItem('architecture-diagrams.direction')), 'LeftRight')
      })

    test('details margins belong to action rows and standalone buttons, not nested controls', { timeout: 45_000 }, async (t) => {
      const page = await open(t)
      await page.locator('[data-element="azure.dev"]').click()
      const margins = await page.locator('.archd-detail .archd-btn').evaluateAll((buttons) =>
        buttons.map((el) => getComputedStyle(el).marginTop))
      assert.ok(margins.length > 0)
      assert.ok(margins.every((value) => value === '0px'), 'nested buttons have no extra top margin')
      const segment = await page.locator('.archd-segmented').boundingBox()
      const button = await page.locator('.archd-segmented .archd-btn').first().boundingBox()
      assert.equal(segment.height - button.height, 2, 'segmented control only adds its two border pixels')
      await page.locator('.archd-edge').filter({ hasText: '6 links' }).click()
      const endpoints = page.locator('.archd-detail > .archd-btn')
      await shown(page, endpoints)
      assert.equal(await endpoints.evaluate((el) => getComputedStyle(el).marginTop), '8px', 'standalone endpoint action retains spacing')
    })

    test('view tab focus ring stays inside its scroll clip', { timeout: 45_000 }, async (t) => {
      const page = await open(t)
      for (const width of [1440, 360]) {
        await page.setViewportSize({ width, height: 800 })
        await page.locator('.archd-header button').focus()
        await page.keyboard.press('Tab')
        const ring = await page.locator('.archd-tab:focus-visible').evaluate((el) => {
          const s = getComputedStyle(el), tab = el.getBoundingClientRect(), row = el.parentElement.getBoundingClientRect()
          const reach = parseFloat(s.outlineWidth) + parseFloat(s.outlineOffset)
          return { style: s.outlineStyle, top: tab.top - reach, bottom: tab.bottom + reach,
            clipTop: row.top, clipBottom: row.bottom, color: s.outlineColor, background: getComputedStyle(document.body).backgroundColor }
        })
        assert.equal(ring.style, 'solid')
        assert.ok(ring.top >= ring.clipTop && ring.bottom <= ring.clipBottom, 'all four sides stay within the tab row')
        assert.ok(contrast(ring.color, ring.background) >= 3, 'focus ring contrast')
      }
    })

    for (const locale of ['en-US', 'fr-FR'])
      test(`deep outline pills stay on one line: ${locale}`, { timeout: 45_000 }, async (t) => {
        const page = await open(t, locale)
        await page.getByRole('button', { name: 'Explorer', exact: true }).click()
        const input = page.locator('.archd-explorer input')
        await input.fill('SignalR')
        await input.press('Enter')
        await shown(page, page.locator('.archd-detail h4'))
        await input.fill('')
        const failures = await page.locator('.archd-outline .archd-pill').evaluateAll((pills) => pills.flatMap((pill) => {
          const box = pill.getBoundingClientRect(), panel = pill.closest('.archd-explorer').getBoundingClientRect()
          // 22 px: one line is 18-20 px tall across common font metrics; a wrapped pill is two lines (~32 px+).
          return box.height > 22 || box.right > panel.right - 7 ? [pill.textContent] : []
        }))
        assert.deepEqual(failures, [], 'state and mark pills never wrap or reach the panel edge')
        const title = page.locator('.archd-outline [data-element="azure.prod.tracking.vnet.app.signalr"] .archd-tree-title')
        assert.equal(await title.getAttribute('title'), await title.textContent(), 'full truncated title remains available')
      })

    for (const [locale, result, theme] of [
      ['en-US', '1 result', 'Theme: Auto'], ['fr-FR', '1 résultat', 'Thème\u202f: Auto'], ['zh-CN', '1 个结果', '主题：自动'],
    ])
      test(`search placeholder fits the dock and status/theme labels are localised: ${locale}`, { timeout: 45_000 }, async (t) => {
        const page = await open(t, locale)
        const header = page.locator('.archd-header button')
        assert.equal(await header.textContent(), theme)
        assert.equal(await header.getAttribute('aria-label'), theme)
        await page.getByRole('button', { name: locale === 'zh-CN' ? '探索器' : 'Explorer', exact: true }).click()
        const panelWidth = (await page.locator('.archd-explorer.archd-docked').boundingBox()).width
        assert.ok(panelWidth >= 320 && panelWidth <= 321, 'the placeholder is measured in the 320px dock')
        const placeholder = await page.locator('.archd-explorer input').evaluate((el) => {
          const style = getComputedStyle(el), text = document.createElement('span')
          Object.assign(text.style, { position: 'absolute', whiteSpace: 'pre', font: getComputedStyle(el, '::placeholder').font })
          text.textContent = el.placeholder
          el.parentElement.appendChild(text)
          const width = text.getBoundingClientRect().width
          text.remove()
          return { width, available: el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
            scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }
        })
        assert.ok(placeholder.width <= placeholder.available, `the whole placeholder fits: ${JSON.stringify(placeholder)}`)
        assert.ok(placeholder.scrollWidth <= placeholder.clientWidth, 'the empty search field has no horizontal overflow')
        await page.screenshot({ path: path.join(artifacts, `search-placeholder-${locale}.png`) })
        await page.locator('.archd-explorer input').fill('sub-contoso-dev')
        assert.equal(await page.locator('.archd-explorer [role=status]').textContent(), result)
        assert.equal(await page.locator('.archd-search [role=listbox]').getAttribute('aria-label'), result)
      })

    test('slash opens Explorer page-wide but stays literal in editable fields', { timeout: 45_000 }, async (t) => {
      const page = await open(t)
      const panel = page.locator('.archd-explorer'), field = panel.locator('input')
      for (const selector of ['.archd-header button', 'body', '.archd-tools > button:last-child', '.archd-crumbs button', '.archd-legend-toggle']) {
        const target = page.locator(selector)
        await target.evaluate((el) => { if (el === document.body) el.tabIndex = -1; el.focus() })
        await page.keyboard.press('/')
        assert.equal(await panel.count(), 1, `slash opens Explorer from ${selector}`)
        assert.equal(await field.evaluate((el) => el === document.activeElement), true)
        await field.press('/')
        assert.equal(await field.inputValue(), '/', 'slash in search remains literal')
        await field.press('Escape')
        assert.equal(await panel.count(), 0)
      }
      await page.evaluate(() => {
        const controls = document.createElement('aside')
        controls.id = 'editable-shortcut-probes'
        controls.innerHTML = '<input><textarea></textarea><select><option>one</option></select>'
          + '<div contenteditable="true"><span tabindex="0">inherited</span></div>'
          + '<div contenteditable tabindex="0">empty attribute</div><div contenteditable="plaintext-only">plain</div>'
        document.body.appendChild(controls)
      })
      for (const selector of ['input', 'textarea', 'select', 'span', '[contenteditable=""]', '[contenteditable="plaintext-only"]']) {
        const target = page.locator(`#editable-shortcut-probes ${selector}`)
        await target.focus()
        await page.keyboard.press('/')
        assert.equal(await panel.count(), 0, `slash does not leave editable ${selector}`)
        assert.equal(await target.evaluate((el) => el === document.activeElement), true)
      }
      await page.locator('#editable-shortcut-probes').evaluate((el) => el.remove())
      await page.locator('.archd-header button').focus()
      for (const key of ['Control+/', 'Alt+/', 'Meta+/']) {
        await page.keyboard.press(key)
        assert.equal(await panel.count(), 0, `${key} is not the shortcut`)
      }
      await page.locator('.archd-header button').evaluate((el) => el.dispatchEvent(
        new KeyboardEvent('keydown', { key: '/', bubbles: true, isComposing: true }),
      ))
      assert.equal(await panel.count(), 0, 'IME composition is not intercepted')
    })

    test('reopening Explorer before the next frame keeps search focus', { timeout: 45_000 }, async (t) => {
      const page = await open(t, 'en-US', 'light', 'reduce', { controlled: true })
      const header = page.locator('.archd-header button')
      await header.focus()
      await page.keyboard.press('/')
      await until(page, () => document.activeElement?.matches('.archd-explorer input'))
      await page.locator('.archd-explorer input').press('Escape')
      await header.focus()
      await page.keyboard.press('/')
      await advance(page, 32)
      assert.equal(await page.locator('.archd-explorer input').evaluate((el) => el === document.activeElement), true,
        'a deferred canvas focus from the previous close must not steal the reopened search field')
      await page.screenshot({ path: path.join(artifacts, 'explorer-reopened-focus.png') })
      await page.locator('.archd-explorer input').press('Escape')
      await advance(page, 32)
      assert.equal(await page.locator('.archd-stage').evaluate((el) => el === document.activeElement), true,
        'closing without reopening still returns focus to the canvas')
    })

    for (const [locale, clear, close] of [
      ['en-US', 'Clear search', 'Close explorer'],
      ['fr-FR', 'Effacer la recherche', 'Fermer l’explorateur'],
      ['zh-CN', '清除搜索', '关闭探索器'],
    ])
      test(`Explorer cross clears text before closing: ${locale}`, { timeout: 45_000 }, async (t) => {
        const page = await open(t, locale, locale === 'fr-FR' ? 'dark' : 'light')
        for (const width of [1440, 700]) {
          await page.setViewportSize({ width, height: 800 })
          await page.getByRole('button', { name: locale === 'zh-CN' ? '探索器' : 'Explorer', exact: true }).click()
          const explorer = page.locator('.archd-explorer'), input = explorer.locator('input')
          assert.equal(await explorer.getByRole('button', { name: close, exact: true }).count(), 1)
          for (const query of ['SignalR', '   ']) {
            await input.fill(query)
            const button = explorer.getByRole('button', { name: clear, exact: true })
            assert.equal(await button.getAttribute('title'), clear)
            await page.screenshot({ path: path.join(artifacts, `clear-search-${locale}-${width}.png`) })
            await button.focus()
            await button.press('Enter')
            assert.equal(await input.inputValue(), '', 'the cross clears even whitespace without closing')
            assert.equal(await input.evaluate((el) => el === document.activeElement), true, 'clearing returns focus to search')
            assert.equal(await explorer.locator('[role=tree]').count(), 1, 'clearing restores the outline')
          }
          await explorer.getByRole('button', { name: close, exact: true }).click()
          assert.equal(await explorer.count(), 0)
          await until(page, () => document.activeElement?.classList.contains('archd-stage'))
        }
      })

    for (const scheme of ['light', 'dark'])
      test(`export first paint matches the mounted background without JavaScript: ${scheme}`, { timeout: 45_000 }, async (t) => {
        const mounted = await open(t, 'en-US', scheme)
        const expected = await mounted.evaluate(() => getComputedStyle(document.body).backgroundColor)
        const context = await browser.newContext({ colorScheme: scheme, javaScriptEnabled: false })
        t.after(() => context.close())
        const blocked = []
        await denyNetwork(context, blocked)
        const page = await context.newPage()
        await page.goto(pathToFileURL(html).href)
        assert.equal(await page.locator('.archd-header').count(), 0, 'the viewer has not mounted')
        assert.equal(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), expected)
        assert.equal(await page.locator('meta[name=color-scheme]').getAttribute('content'), 'light dark')
        assert.deepEqual(blocked, [], 'pre-mount rendering stays offline')
      })

    for (const locale of ['en-US', 'fr-FR', 'zh-CN'])
      test(`timeline accessible value follows its visible version: ${locale}`, { timeout: 45_000 }, async (t) => {
        const page = await open(t, locale, locale === 'fr-FR' ? 'dark' : 'light')
        for (const [width, height] of [[1920, 900], [1440, 900], [1024, 700], [700, 500]]) {
          await page.setViewportSize({ width, height })
          if (height === 500) await shortChrome(page)
          await hitTargets(page)
          const stageTop = (await page.locator('.archd-stage').boundingBox()).y
          const tabs = await page.locator('.archd-views').boundingBox()
          const tools = await page.locator('.archd-tools').boundingBox()
          assert.ok(tools.y >= tabs.y + tabs.height, 'toolbar always owns a row below the tabs')
          assert.ok(tools.x + tools.width <= width, 'toolbar row stays within the viewport')
          const slider = page.locator('.archd-time input')
          const last = Number(await slider.getAttribute('max'))
          for (const index of [last, 0, last]) {
            await slider.fill(String(index))
            const visible = await page.locator('.archd-time > span').textContent()
            assert.equal(await slider.getAttribute('aria-valuetext'), visible, 'assistive value matches the label')
            assert.equal((await page.locator('.archd-stage').boundingBox()).y, stageTop, 'versions never move the stage')
            assert.equal(visible, index === last ? (locale === 'fr-FR' ? 'dernière' : locale === 'zh-CN' ? '最新' : 'latest') : 'v1')
            if (width === 1440 && index === last)
              await page.screenshot({ path: path.join(artifacts, `timeline-${locale}.png`) })
          }
          await boundedChanges(page, height, locale)
        }
      })

    // Long animations start first; short locale checks fill the tail.
    for (const motion of ['no-preference', 'reduce'])
      for (const [locale, scheme] of [
        ['en-US', 'light'],
        ['fr-FR', 'dark'],
      ]) {
        const enter = locale === 'fr-FR' ? 'Zoomer dedans' : 'Zoom in'
        const fit = locale === 'fr-FR' ? 'Ajuster' : 'Fit'
        test(`scoped Fit, stable routes and outside navigation: ${locale}/${motion}`, { timeout: 90_000 }, async (t) => {
          const page = await open(t, locale, scheme, motion, { controlled: motion !== 'reduce' })
          await unfoldedEdge(page, enter)
          await zoomUnfolded(page, 'azure.prod.edge', 'rg-edge', [
            'azure.prod.edge.frontdoor',
            'azure.prod.edge.waf',
            'azure.prod.edge.dns',
          ])
          await scopedNeighbours(page, fit, enter)
          await page.getByRole('button', { name: locale === 'fr-FR' ? 'Tout replier' : 'Fold all', exact: true }).click()
          await until(
            page,
            () =>
              !document.querySelector('[data-element="azure.prod.edge.frontdoor"]') &&
              !document.querySelector('[data-element="azure.prod.tracking.vnet"]'),
          )
          await focused(page, 'sub-contoso-prod')
        })
      }

    for (const motion of ['no-preference', 'reduce'])
      test(`keyboard focus pans into view without changing zoom: ${motion}`, { timeout: 45_000 }, async (t) => {
        const page = await open(t, 'en-US', 'light', motion, { controlled: true })
        await settled(page)
        const stage = page.locator('.archd-stage')
        const box = await stage.boundingBox()
        const shape = page.locator('[data-element="azure.prod"] .archd-shape')
        const initial = await shape.boundingBox()
        await page.mouse.move(box.x + 10, box.y + 10)
        await page.mouse.down()
        await page.mouse.move(box.x + 1010, box.y + 10)
        await page.mouse.up()
        await advance(page, 32)
        await stage.press('ArrowRight')
        await advance(page, 500)
        const id = decodeURIComponent((await stage.getAttribute('aria-activedescendant')).split('-box-')[1])
        const focusedBox = await page.locator(`[data-element="${id}"] .archd-shape`).boundingBox()
        assert.ok(focusedBox.x >= box.x && focusedBox.x + focusedBox.width <= box.x + box.width,
          `${id} is brought horizontally into view`)
        assert.ok(focusedBox.y >= box.y && focusedBox.y + focusedBox.height <= box.y + box.height,
          `${id} is brought vertically into view`)
        assert.ok(Math.abs((await shape.boundingBox()).width - initial.width) < 0.01, 'keyboard reveal pans only')
        assert.equal(await page.locator('.archd-detail').count(), 0, 'focus does not select or open details')
      })

    test('keyboard pan stays above a details bottom sheet', { timeout: 45_000 }, async (t) => {
      const page = await open(t, 'en-US', 'light', 'no-preference', { controlled: true })
      await page.setViewportSize({ width: 480, height: 800 })
      await settled(page)
      await nodeText(page, 'sub-contoso-prod').click()
      await settled(page)
      const stage = page.locator('.archd-stage')
      const box = await stage.boundingBox()
      await page.mouse.move(box.x + 10, box.y + 10)
      await page.mouse.down()
      await page.mouse.move(box.x + 10, box.y + 610)
      await page.mouse.up()
      await advance(page, 32)
      await stage.press('ArrowRight')
      await advance(page, 500)
      const id = decodeURIComponent((await stage.getAttribute('aria-activedescendant')).split('-box-')[1])
      const focusedBox = await page.locator(`[data-element="${id}"] .archd-shape`).boundingBox()
      const panel = await page.locator('.archd-detail').boundingBox()
      assert.ok(focusedBox.y >= box.y && focusedBox.y + focusedBox.height < panel.y, 'keyboard box stays clear of the sheet')
      assert.match(await page.locator('.archd-detail h4').textContent(), /sub-contoso-prod/, 'focus pan keeps the existing selection')
    })

    for (const input of ['arrow', 'horizontal wheel'])
      test(`${input} does not abort a camera flight`, { timeout: 45_000 }, async (t) => {
        const page = await open(t, 'en-US', 'light', 'no-preference', { controlled: true })
        await settled(page)
        await nodeText(page, 'sub-contoso-prod').click()
        await page.locator('.archd-detail').getByRole('button', { name: 'Zoom in', exact: true }).click()
        await advance(page, 112)
        if (input === 'arrow') await page.locator('.archd-stage').press('ArrowRight')
        else {
          const box = await page.locator('.archd-stage').boundingBox()
          await page.mouse.move(box.x + 10, box.y + 10)
          await page.mouse.wheel(100, 0)
        }
        await advance(page, 2000)
        assert.equal(await page.locator('.archd-crumbs b').textContent(), 'sub-contoso-prod', 'the original flight lands')
        await shown(page, nodeText(page, 'Dispatch application'))
      })

    test('stage focus ring follows keyboard rather than mouse interaction', { timeout: 45_000 }, async (t) => {
      const page = await open(t)
      await settled(page)
      const stage = page.locator('.archd-stage')
      const ring = () => stage.evaluate((el) => getComputedStyle(el).outlineStyle)
      await stage.click({ position: { x: 10, y: 10 } })
      assert.equal(await ring(), 'none', 'mouse focus has no stage ring')
      await page.getByRole('button', { name: 'Fit', exact: true }).focus()
      for (let i = 0; i < 15 && !(await stage.evaluate((el) => el === document.activeElement)); i++)
        await page.keyboard.press('Tab')
      assert.ok(await stage.evaluate((el) => el === document.activeElement), 'Tab reaches the stage')
      assert.equal(await ring(), 'solid', 'keyboard focus keeps its visible ring')
      await stage.click({ position: { x: 10, y: 10 } })
      assert.equal(await ring(), 'none', 'mouse interaction clears the ring even on an already-focused stage')
      await page.keyboard.press('ArrowRight')
      assert.equal(await ring(), 'solid', 'keyboard navigation restores the ring')
    })

    test('flows use their final direction from the first frame', { timeout: 45_000 }, async (t) => {
      const { compute } = await import('../../skills/architecture-diagrams/assets/engine.mjs')
      const source = await readFile(path.join(root, 'examples/reference.c4'), 'utf8')
      const expected = (await compute(source, { direction: 'LeftRight' })).views.find((v) => v.title === 'A scan, from depot to customer')
      const nodes = expected.nodes.filter((node) => node.shape === 'rectangle' && !node.children.length)
      const page = await open(t, 'en-US', 'light', 'no-preference', { controlled: true })
      await settled(page)
      await page.getByRole('button', { name: expected.title, exact: true }).click()
      await until(page, (title) => document.querySelector('.archd-stage')?.getAttribute('aria-label') === title, expected.title)
      for (let frame = 0; frame < 48; frame++) {
        const actual = await page.evaluate((ids) => ids.map((id) => {
          const shape = document.querySelector(`[data-element="${id}"] .archd-shape`)
          const r = shape.getBBox()
          return [r.x, r.y]
        }), nodes.map((node) => node.id))
        actual.forEach((point, i) => {
          assert.ok(Math.abs(point[0] - nodes[i].x) < 0.5 && Math.abs(point[1] - nodes[i].y) < 0.5,
            `frame ${frame}: ${nodes[i].id} starts in its horizontal layout`)
        })
        await advance(page, 16)
      }
    })

    test('automatic flow direction changes do not refit a panned schema', { timeout: 45_000 }, async (t) => {
      const page = await open(t, 'en-US', 'light', 'no-preference', { controlled: true })
      await settled(page)
      const box = await page.locator('.archd-stage').boundingBox()
      const shape = page.locator('[data-element="azure.prod"] .archd-shape')
      await page.mouse.move(box.x + 10, box.y + 10)
      await page.mouse.down()
      await page.mouse.move(box.x + 110, box.y + 10)
      await page.mouse.up()
      await advance(page, 32)
      const before = await shape.boundingBox()
      await page.setViewportSize({ width: 900, height: 1000 })
      const resized = await page.locator('.archd-stage').boundingBox()
      const expected = { x: before.x + resized.x - box.x + (resized.width - box.width) / 2,
        y: before.y + resized.y - box.y + (resized.height - box.height) / 2 }
      for (let frame = 0; frame < 50; frame++) {
        await advance(page, 32)
        const after = await shape.boundingBox()
        assert.ok(Math.abs(after.width - before.width) < 0.5, 'schema scale stays unchanged throughout flow recomputation')
        assert.ok(Math.abs(after.x - expected.x) < 0.5 && Math.abs(after.y - expected.y) < 0.5,
          'schema keeps its panned centre with no direction-change flicker')
      }
    })

    for (const operation of ['flight', 'morph'])
      test(`resize during a ${operation} lands fitted to the new stage`, { timeout: 45_000 }, async (t) => {
        const page = await open(t, 'en-US', 'light', 'no-preference', { controlled: true })
        await settled(page)
        if (operation === 'flight') {
          const box = await page.locator('.archd-stage').boundingBox()
          await page.mouse.move(box.x + 10, box.y + 10)
          await page.mouse.wheel(0, 100)
          await advance(page, 32)
          await page.getByRole('button', { name: 'Fit', exact: true }).click()
        } else {
          await page.locator('[data-element="azure.prod"] .archd-count-chip').click()
          await until(page, () => !!document.querySelector('[data-element="azure.prod"] [data-chip="fold"]'))
        }
        await advance(page, 96)
        await page.setViewportSize({ width: 900, height: 600 })
        await advance(page, 2000)
        await settled(page)
        const rectangles = () => page.locator('.archd-node .archd-shape').evaluateAll((nodes) => nodes.map((node) => {
          const r = node.getBoundingClientRect()
          return [r.x, r.y, r.width, r.height]
        }))
        const landed = await rectangles()
        await page.getByRole('button', { name: 'Fit', exact: true }).click()
        await settled(page)
        const fitted = await rectangles()
        assert.equal(landed.length, fitted.length)
        landed.forEach((rect, i) => rect.forEach((value, j) => {
          assert.ok(Math.abs(value - fitted[i][j]) < 0.5, `${operation} landing matches Fit after resize: ${value} vs ${fitted[i][j]}`)
        }))
      })

    for (const motion of ['reduce', 'no-preference'])
      test(`Zoom in landing equals Fit with scope details: ${motion}`, { timeout: 60_000 }, async (t) => {
        const page = await open(t, 'en-US', 'light', motion, { controlled: true })
        await page.setViewportSize({ width: 1200, height: 800 })
        for (const title of ['sub-contoso-prod', 'rg-tracking', 'vnet-tracking', 'snet-app']) {
          await settled(page)
          await nodeText(page, title).click()
          await page.locator('.archd-detail').getByRole('button', { name: 'Zoom in', exact: true }).click()
          await focused(page, title)
          await advance(page, 3000)
          await settled(page)
          const landing = await page.locator('.archd-stage > svg > g').first().getAttribute('transform')
          await page.getByRole('button', { name: 'Fit', exact: true }).click()
          await advance(page, 3000)
          await settled(page)
          assert.equal(await page.locator('.archd-stage > svg > g').first().getAttribute('transform'), landing,
            `${title}: retained scope details do not move the Fit camera or clip its context`)
        }
      })

    for (const progress of [0.3, 0.7])
      test(`wheel pause settles only the cross-fade: ${progress}`, { timeout: 45_000 }, async (t) => {
        const page = await open(t, 'en-US', 'light', 'no-preference', { controlled: true })
        await settled(page)
        const box = await page.locator('[data-element="azure.prod"] .archd-shape').boundingBox()
        const delta = -Math.log(1.08 * (1.9 / 1.08) ** progress) / 0.0015
        for (let i = 0; i < 12; i++) {
          await page.evaluate(({ box, delta }) => {
            document.querySelector('.archd-stage').dispatchEvent(new WheelEvent('wheel', { deltaY: delta / 12,
              clientX: box.x + box.width / 2, clientY: box.y + box.height / 2, bubbles: true, cancelable: true }))
          }, { box, delta })
          await advance(page, 8)
        }
        await advance(page, 100)
        assert.ok(await page.locator('[data-element="azure.prod.tracking"]').count(), 'the gesture stopped inside the fade')
        await advance(page, 1000)
        if (progress > 0.5) await focused(page, 'sub-contoso-prod')
        else {
          await focused(page, 'Azure')
          assert.equal(await page.locator('[data-element="azure.prod.tracking"]').count(), 0, 'nearest parent closes the opening')
        }
        const stage = await page.locator('.archd-stage').boundingBox()
        await page.mouse.move(stage.x + 5, stage.y + 5)
        await page.mouse.wheel(0, -10)
        await advance(page, 64)
        const free = await page.locator('.archd-stage > svg').innerHTML()
        await advance(page, 1000)
        assert.equal(await page.locator('.archd-stage > svg').innerHTML(), free, 'free zoom outside the fade stays untouched')
      })

    test('wheel level round trip restores exact Fit and resize refitting', { timeout: 45_000 }, async (t) => {
      const page = await open(t, 'en-US', 'light', 'no-preference', { controlled: true })
      await settled(page)
      const camera = () => page.locator('.archd-stage > svg > g').first().getAttribute('transform')
      const initial = await camera()
      const box = await page.locator('[data-element="azure.prod"] .archd-shape').boundingBox()
      const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
      const wheel = async (delta) => {
        await page.evaluate(({ point, delta }) => document.querySelector('.archd-stage').dispatchEvent(
          new WheelEvent('wheel', { deltaY: delta, clientX: point.x, clientY: point.y, bubbles: true, cancelable: true })),
        { point, delta })
        await advance(page, 8)
      }
      for (let i = 0; i < 16; i++) await wheel(-30)
      await focused(page, 'sub-contoso-prod')
      for (let i = 0; i < 40; i++) {
        await wheel(30)
        await advance(page, 16) // observe the scope report before sending another notch
        if (await page.locator('.archd-crumbs b').textContent() === 'Azure') break
      }
      await focused(page, 'Azure')
      await advance(page, 1000)
      assert.equal(await camera(), initial, 'return to the original level restores the exact Fit, not a threshold camera')
      await page.setViewportSize({ width: 1100, height: 800 })
      await until(page, (before) => document.querySelector('.archd-stage > svg > g')?.getAttribute('transform') !== before, initial)
      await advance(page, 1000)
      const resized = await camera()
      await page.getByRole('button', { name: 'Fit', exact: true }).click()
      await advance(page, 2000)
      assert.equal(await camera(), resized, 'the restored fitted flag makes resize refit')
    })

    test('CDP touch pinches at the midpoint, pans with two fingers and continues with one', { timeout: 45_000 }, async (t) => {
      const page = await open(t, 'en-US', 'light', 'reduce', { controlled: true, hasTouch: true })
      await settled(page)
      const cdp = await page.context().newCDPSession(page)
      const stage = await page.locator('.archd-stage').boundingBox()
      const shape = page.locator('[data-element="azure.prod"] .archd-shape')
      const initial = await shape.boundingBox()
      const touch = async (type, points) => {
        await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([id, x, y]) => ({ id, x, y })) })
        await advance(page, 32)
      }
      const x = stage.x + 300, y = stage.y + 170
      await touch('touchStart', [[1, x - 100, y], [2, x + 100, y]])
      await touch('touchMove', [[1, x - 120, y], [2, x + 120, y]])
      const pinched = await shape.boundingBox()
      assert.ok(Math.abs(pinched.width / initial.width - 1.2) < 0.01, 'pinch changes scale by the finger distance ratio')
      assert.ok(Math.abs(pinched.x - (x + (initial.x - x) * 1.2)) < 1, 'pinch is centred on the midpoint x')
      assert.ok(Math.abs(pinched.y - (y + (initial.y - y) * 1.2)) < 1, 'pinch is centred on the midpoint y')
      await touch('touchMove', [[1, x - 80, y + 30], [2, x + 160, y + 30]])
      const panned = await shape.boundingBox()
      assert.ok(Math.abs(panned.x - pinched.x - 40) < 1 && Math.abs(panned.y - pinched.y - 30) < 1, 'two fingers pan 1:1')
      assert.ok(Math.abs(panned.width - pinched.width) < 0.01, 'two-finger pan does not zoom')
      const beforeStranger = await page.locator('.archd-stage > svg').innerHTML()
      await page.locator('.archd-stage').dispatchEvent('pointermove', { pointerId: 999, pointerType: 'touch', clientX: 900, clientY: 600 })
      await advance(page, 32)
      assert.equal(await page.locator('.archd-stage > svg').innerHTML(), beforeStranger, 'untracked pointer moves are ignored')
      await touch('touchEnd', [[2, x + 160, y + 30]])
      await touch('touchMove', [[1, x - 55, y + 45]])
      const single = await shape.boundingBox()
      assert.ok(Math.abs(single.x - panned.x - 25) < 1 && Math.abs(single.y - panned.y - 15) < 1,
        'lifting one finger rebases the remaining drag without ending it or jumping')
      assert.ok(Math.abs(single.width - panned.width) < 0.01)
      await touch('touchEnd', [])
      assert.equal(await page.locator('.archd-detail').count(), 0, 'a touch gesture does not select a box')
    })

    for (const action of ['unfold', 'handover'])
      test(`busy feedback is visible in the first frame of ${action}`, { timeout: 45_000 }, async (t) => {
        const page = await open(t, 'en-US', 'light', 'no-preference', { controlled: true })
        await settled(page)
        if (action === 'handover') {
          await nodeText(page, 'sub-contoso-prod').click()
          await advance(page, 500)
        }
        await page.evaluate((action) => {
          window.textLayoutReads = 0
          const measure = SVGTextContentElement.prototype.getComputedTextLength
          SVGTextContentElement.prototype.getComputedTextLength = function () {
            window.textLayoutReads++
            return measure.call(this)
          }
          window.firstBusyFrame = null
          requestAnimationFrame(() => { window.firstBusyFrame = !!document.querySelector('.archd-busy') })
          const button = action === 'unfold' ? document.querySelector('[data-element="azure.prod"] .archd-count-chip')
            : [...document.querySelectorAll('.archd-detail button')].find((item) => item.textContent === 'Zoom in')
          button.dispatchEvent(new MouseEvent('click', { bubbles: true }))
        }, action)
        await advance(page, 16)
        assert.equal(await page.evaluate(() => window.firstBusyFrame), true, 'busy status appears before the first post-click paint')
        await advance(page, 3000)
        await settled(page)
        assert.equal(await page.locator('.archd-busy').count(), 0, 'busy feedback ends when the operation finishes')
        assert.equal(await page.evaluate(() => window.textLayoutReads), 0, 'new text uses cached font metrics, not live SVG layout')
      })

    // ── Mid-fade arrive motion model ────────────────────────────────────────
    // From the pick (the wheel notch that crosses the opening threshold, here
    // the 3rd, t=16ms) for 300 ms (ARRIVE_MS in stage-transitions.js, ease in
    // zoom-path.js) the open level's camera is childCam(geom, cam, size,
    // blend, pullOffset) from zoom.js. The screen motion of its child nodes
    // over that window is exactly two terms of that transform (computed from
    // the engine geometry + zoom.js — layout-independent):
    //   Δk·(n − F.c) — the arrive scale growth (k = f/frac(1, F), f easing
    //     from rho·b to phi(b) with the blend) pivots the child about the
    //     frame centre F.c; a child far from that centre (tracking sits
    //     hundreds of px to the left of it) drifts as k grows;
    //   PULL·Δblend·(C − boxC) — the level centre drifts PULL·u toward the
    //     stage centre C, weighted by the blend progress u, pulling the
    //     child from where the parent camera would place it (boxC).
    // The parent camera adds no extra child motion beyond a 1:1 drag pan:
    // panOpening (zoom-scope.js) keeps the pull target with the drag, so the
    // pan passes through childCam unchanged. The wheel path itself is not
    // modelled: the model reads the page's actual L0/L1 cameras (the viewer's
    // runtime camera state, composed from the rendered transform chain),
    // solves the arrive blend from the open level's drawn scale, and predicts
    // each node bbox with the same childCam at the blend drawn at that very
    // moment — under any layout the prediction uses the same geometry the
    // viewer uses. The open level is committed to the DOM on the 60 fps frame
    // grid, so every check reads the cameras of the frame actually drawn at
    // that moment; the frame schedule itself stays runtime state.
    let arriveModel = null
    function arriveModelFor(size) {
      arriveModel ??= (async () => {
        const eng = await import(pathToFileURL(path.join(root, 'skills', 'architecture-diagrams', 'assets', 'engine.mjs')).href)
        const r = await eng.compute(await readFile(path.join(root, 'examples/reference.c4'), 'utf8'), { direction: 'TopBottom', expand: [] })
        assert.equal(r.errors.length, 0, 'reference.c4 computes cleanly for the arrive model')
        const byId = new Map(r.views.map((v) => [v.id, v]))
        const isGroup = (n) => n.children && n.children.length > 0
        const az = byId.get('diagram_azure'), prod = byId.get('diagram_azure__prod')
        const entries = new Map([
          [
            'diagram_azure',
            {
              id: 'diagram_azure', view: az, parent: 'index',
              frame: az.nodes.find((n) => n.id === 'azure' && isGroup(n)),
              box: byId.get('index').nodes.find((n) => n.id === 'azure'), kids: new Map(),
            },
          ],
          [
            'diagram_azure__prod',
            {
              id: 'diagram_azure__prod', view: prod, parent: 'diagram_azure',
              frame: prod.nodes.find((n) => n.id === 'azure.prod' && isGroup(n)),
              box: az.nodes.find((n) => n.id === 'azure.prod'), kids: new Map(),
            },
          ],
        ])
        return { size, tree: { entries, geoms: new Map() }, node: prod.nodes.find((n) => n.id === 'azure.prod.tracking') }
      })()
      return arriveModel
    }
    /** Arrive blend the open level was drawn with, solved from its scale (childCam k = f/frac(1, F)). */
    function arriveBlend(model, l0, l1) {
      const g = geom(model.tree, 'diagram_azure__prod', model.size)
      const b = frac(l0.s, g.N, model.size)
      const lo = g.rho * b, hi = phi(g, b)
      if (hi - lo < 1e-9) return 0 // not open yet (b ≤ b0): no arrive motion
      const f = l1.s * frac(1, g.F, model.size)
      return Math.min(1, Math.max(0, Math.log(f / lo) / Math.log(hi / lo)))
    }
    /**
     * Open-level node bbox for the cameras as drawn at the read time: the
     * arrive blend is solved from the open level's drawn scale, then the
     * viewer's own childCam (zoom.js) places the node —
     * X = (1−w)·(l0·boxC) + w·(C + pull), w = PULL·u — so a Δ over the
     * window is Δk·(n − F.c) + PULL·Δblend·(C − boxC), plus the shared l0
     * pan. l0 is the parent camera as drawn (pan included); pull is the
     * accumulated drag pan, which childCam receives separately (panOpening).
     * The box is stroke-inclusive (k·sw/2 per side), matching how the
     * measured bbox includes the stroke extent.
     */
    function arriveBbox(model, l0, l1, stroke, pull = [0, 0]) {
      const g = geom(model.tree, 'diagram_azure__prod', model.size)
      const T = childCam(g, l0, model.size, arriveBlend(model, l0, l1), pull)
      const n = model.node, sw = stroke * T.s
      return { x: T.s * n.x + T.tx - sw / 2, y: T.s * n.y + T.ty - sw / 2, width: T.s * n.width + sw, height: T.s * n.height + sw }
    }

    for (const wheelDuringDrag of [false, true])
      test(`mid-fade drag keeps both levels together: wheel ${wheelDuringDrag ? 'during' : 'before'} drag`,
        { timeout: 45_000 }, async (t) => {
        const page = await open(t, 'en-US', 'light', 'no-preference', { controlled: true })
        await settled(page)
        const stage = await page.locator('.archd-stage').boundingBox()
        if (wheelDuringDrag) {
          await page.mouse.move(stage.x + 20, stage.y + 300)
          await page.mouse.down()
        }
        const box = await page.locator('[data-element="azure.prod"] .archd-shape').boundingBox()
        const delta = -Math.log(1.08 * (1.9 / 1.08) ** 0.55) / 0.0015
        for (let i = 0; i < 12; i++) {
          await page.evaluate(({ box, delta }) => document.querySelector('.archd-stage').dispatchEvent(
            new WheelEvent('wheel', { deltaY: delta / 12, clientX: box.x + box.width / 2,
              clientY: box.y + box.height / 2, bubbles: true, cancelable: true })), { box, delta })
          await advance(page, 8)
        }
        await advance(page, 48)
        const parentEdge = page.locator('.archd-stage > svg > g').first().locator('.archd-edge-line').first()
        const childNode = page.locator('[data-element="azure.prod.tracking"] .archd-shape').first()
        const before = { edge: await parentEdge.boundingBox(), node: await childNode.boundingBox() }
        // The open level is still arriving at t=144: predict its motion with the model.
        const model = await arriveModelFor({ w: stage.width, h: stage.height })
        const readCams = () => page.evaluate(() => {
          const tfs = (el) => {
            const out = []
            for (let cur = el; cur && cur.tagName !== 'svg'; cur = cur.parentElement) {
              const t = cur.getAttribute?.('transform')
              if (t) out.push(t)
            }
            return out
          }
          const cam = (chain) => {
            let s = 1, tx = 0, ty = 0
            for (const t of chain) {
              const m = /translate\(([-\d.e]+),([-\d.e]+)\) scale\(([-\d.e]+)\)/.exec(t)
              if (!m) throw new Error('unexpected transform: ' + t)
              tx = +m[3] * tx + +m[1]
              ty = +m[3] * ty + +m[2]
              s *= +m[3]
            }
            return { s, tx, ty }
          }
          // l0: the stage camera group (always present, pan included as drawn);
          // l1: the camera ∘ open-level chain above the tracking node — its
          // scale carries the arrive blend.
          const camera = document.querySelector('.archd-stage > svg > g')
          if (!camera || !/translate\(/.test(camera.getAttribute('transform') || ''))
            throw new Error('no stage camera group')
          const shape = document.querySelector('[data-element="azure.prod.tracking"] .archd-shape')
          return {
            l0: cam(tfs(camera)),
            l1: cam(tfs(shape)),
            stroke: parseFloat(shape.style.strokeWidth || getComputedStyle(shape).strokeWidth) || 0,
          }
        })
        const cams = await readCams()
        const p144 = arriveBbox(model, cams.l0, cams.l1, cams.stroke)
        const toStage = (b) => ({ x: b.x - stage.x, y: b.y - stage.y, width: b.width, height: b.height })
        for (const k of ['x', 'y', 'width', 'height'])
          assert.ok(Math.abs(toStage(before.node)[k] - p144[k]) <= 0.5, `arrive model reproduces the open level at t=144 (${k})`)
        if (!wheelDuringDrag) {
          await page.mouse.move(stage.x + 20, stage.y + 300)
          await page.mouse.down()
        }
        await advance(page, 16)
        assert.deepEqual(await parentEdge.boundingBox(), before.edge, 'pointerdown never snaps the parent')
        const at160 = toStage(await childNode.boundingBox())
        const cams160 = await readCams()
        const p160 = arriveBbox(model, cams160.l0, cams160.l1, cams160.stroke)
        for (const k of ['x', 'y', 'width', 'height'])
          assert.ok(Math.abs(at160[k] - p160[k]) <= 0.5, `pointerdown never snaps the child: ${k} matches the model-predicted arrive motion`)
        for (let i = 1; i <= 10; i++) {
          await page.mouse.move(stage.x + 20 + 8 * i, stage.y + 300 + 4 * i)
          await advance(page, 32)
          const edge = await parentEdge.boundingBox(), node = await childNode.boundingBox()
          assert.ok(Math.abs(edge.x - before.edge.x - 8 * i) < 1 && Math.abs(edge.y - before.edge.y - 4 * i) < 1)
          const camsI = await readCams()
          const pi = arriveBbox(model, camsI.l0, camsI.l1, camsI.stroke, [8 * i, 4 * i])
          assert.ok(Math.abs((node.x - before.node.x) - (pi.x - p144.x)) <= 0.5, 'L0/L1 dx agree: node extra motion is the arrive residual')
          assert.ok(Math.abs((node.y - before.node.y) - (pi.y - p144.y)) <= 0.5, 'L0/L1 dy agree: node extra motion is the arrive residual')
        }
        await page.mouse.up()
        const after = await childNode.boundingBox()
        await advance(page, 500)
        assert.deepEqual(await childNode.boundingBox(), after, 'release does not snap the dragged scene back')
        assert.equal(await page.locator('.archd-busy').count(), 0, 'a stationary opening is not an active navigation')
        await page.screenshot({ path: path.join(artifacts, `mid-fade-wheel-${wheelDuringDrag ? 'during' : 'before'}-drag.png`) })
      })

    test('navigating double-click closes its first-click details', { timeout: 45_000 }, async (t) => {
      const page = await open(t)
      await settled(page)
      await nodeText(page, 'Operations').dblclick()
      await focused(page, 'Operations')
      await settled(page)
      assert.equal(await page.locator('.archd-detail').count(), 0, 'the arrival is not covered by first-click details')
    })

    test('wheel over details scrolls the panel without zooming', { timeout: 45_000 }, async (t) => {
      const page = await open(t)
      await page.setViewportSize({ width: 1000, height: 500 })
      await settled(page)
      await page.locator('.archd-edge').filter({ hasText: /^6 links$/ }).first().locator('text').click()
      await shown(page, page.locator('.archd-detail'))
      await settled(page)
      const panel = page.locator('.archd-detail')
      assert.ok(await panel.evaluate((el) => el.scrollHeight > el.clientHeight), 'reference links make a scrollable panel')
      const before = await page.locator('.archd-stage > svg').innerHTML()
      const rect = await panel.boundingBox()
      await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2)
      await page.mouse.wheel(0, 120)
      await until(page, () => document.querySelector('.archd-detail').scrollTop > 0)
      assert.equal(await page.locator('.archd-stage > svg').innerHTML(), before, 'wheel leaves the camera unchanged')
    })

    test('dragging preserves a wheel change to the live camera', { timeout: 45_000 }, async (t) => {
      const page = await open(t, 'en-US', 'light', 'no-preference', { controlled: true })
      await settled(page)
      const stage = await page.locator('.archd-stage').boundingBox()
      const shape = page.locator('[data-element="azure.prod"] .archd-shape')
      await page.mouse.move(stage.x + 10, stage.y + 10)
      await page.mouse.down()
      await page.mouse.move(stage.x + 20, stage.y + 20)
      await advance(page, 32)
      await page.mouse.wheel(0, 60)
      await advance(page, 32)
      const zoomed = await shape.boundingBox()
      await page.mouse.move(stage.x + 21, stage.y + 20)
      await advance(page, 32)
      const panned = await shape.boundingBox()
      await page.mouse.up()
      assert.ok(Math.abs(panned.width - zoomed.width) < 0.01, 'the next drag move does not undo wheel zoom')
      assert.ok(Math.abs(panned.x - zoomed.x - 1) < 0.01, 'the delta applies to the current camera')
    })

    test('stable card and edge labels are not remeasured while panning or zooming', { timeout: 45_000 }, async (t) => {
      const page = await open(t, 'en-US', 'light', 'no-preference', { controlled: true })
      await settled(page)
      await page.evaluate(() => {
        window.__textMeasures = 0
        const measure = SVGTextContentElement.prototype.getComputedTextLength
        SVGTextContentElement.prototype.getComputedTextLength = function () {
          window.__textMeasures++
          return measure.call(this)
        }
      })
      const box = await page.locator('.archd-stage').boundingBox()
      await page.mouse.move(box.x + 10, box.y + 10)
      for (let i = 0; i < 5; i++) {
        await page.mouse.wheel(0, 10)
        await advance(page, 32)
      }
      await page.mouse.down()
      await page.mouse.move(box.x + 30, box.y + 30, { steps: 3 })
      await page.mouse.up()
      await advance(page, 32)
      assert.equal(await page.evaluate(() => window.__textMeasures), 0, 'unchanged text inputs need no SVG layout reads')
    })

    test('only the selected edge has an on-canvas halo', { timeout: 45_000 }, async (t) => {
      const page = await open(t)
      const merged = page.locator('.archd-edge').filter({ hasText: /^6 links$/ }).first()
      const single = page.locator('.archd-edge').filter({ hasText: /^webhooks$/ }).first()
      assert.equal(await page.locator('.archd-edge-halo').count(), 0)
      await merged.locator('text').click()
      await shown(page, page.locator('.archd-detail h4'))
      assert.equal(await merged.locator('.archd-edge-halo').count(), 1, 'a merged link is visibly selected')
      const halo = await merged.locator('.archd-edge-halo').evaluate((path) => ({
        stroke: getComputedStyle(path).stroke,
        foreground: getComputedStyle(path.parentElement.querySelector('text')).fill,
        width: parseFloat(getComputedStyle(path).strokeWidth),
        lineWidth: parseFloat(getComputedStyle(path.parentElement.querySelector('.archd-edge-line')).strokeWidth),
        points: path.getAttribute('d'),
      }))
      assert.equal(halo.stroke, halo.foreground, 'edge halo uses the node selection foreground')
      assert.ok(halo.width > halo.lineWidth && halo.points.length > 0)
      await single.locator('text').click()
      assert.equal(await merged.locator('.archd-edge-halo').count(), 0, 'previous edge is cleared')
      assert.equal(await single.locator('.archd-edge-halo').count(), 1, 'single link is visibly selected')
      await page.locator('.archd-detail').getByRole('button', { name: 'Close', exact: true }).click()
      assert.equal(await page.locator('.archd-edge-halo').count(), 0, 'closing details clears the halo')
    })

    for (const label of ['webhooks', 'retry after\nbackoff', 'iiiiiiiiiiiiiiiiiiii'])
      test(`edge labels fit their reserved box: ${JSON.stringify(label)}`, { timeout: 45_000 }, async (t) => {
        const { compute } = await import('../../skills/architecture-diagrams/assets/engine.mjs')

        const multiline = label.includes('\n')
        const input = `// diagram v1
model {
  parcels = system 'Parcel processing' {
    worker = service 'Retry worker'
    queue = data 'Redis'
    worker -> queue '${label}'
  }
}`
        const result = await compute(input)
        assert.deepEqual(result.errors, [])
        const box = result.views.find((view) => view.id === 'diagram_parcels').edges.find((edge) => edge.label === label).labelBBox
        const file = path.join(temporary, `labels-${label.length}.c4`)
        await renderVersions(file, [input])
        const page = await open(t, 'en-US', 'light', 'reduce', { file: file.replace(/\.c4$/, '.html') })
        await settled(page)
        const drawing = await page.locator('.archd-edge text').evaluateAll((texts, label) => {
          const text = texts.find((text) => (text.getAttribute('aria-label') ?? text.textContent) === label)
          const r = text.getBBox()
          const compression = [...text.querySelectorAll('tspan')].map((line) => {
            const adjusted = line.getAttribute('textLength')
            if (!adjusted) return 1
            line.removeAttribute('textLength')
            const ratio = Number(adjusted) / line.getComputedTextLength()
            line.setAttribute('textLength', adjusted)
            return ratio
          })
          return { x: r.x, y: r.y, width: r.width, height: r.height, compression,
            title: text.parentElement.querySelector('title')?.textContent,
            rows: [...text.querySelectorAll('tspan')].map((line) => ({ text: line.textContent, y: line.getBBox().y })) }
        }, label)
        assert.ok(drawing.x >= box.x - 0.5 && drawing.x + drawing.width <= box.x + box.width + 0.5,
          `label width ${JSON.stringify(drawing)} fits ${JSON.stringify(box)}`)
        assert.ok(drawing.y >= box.y - 0.5 && drawing.y + drawing.height <= box.y + box.height + 0.5)
        assert.ok(Math.abs(drawing.x + drawing.width / 2 - box.x - box.width / 2) < 0.5, 'label is centred')
        assert.ok(drawing.compression.every((ratio) => ratio >= 0.849), 'compression stays readable')
        if (label.startsWith('iiii')) {
          assert.match(drawing.rows[0].text, /…$/)
          assert.equal(drawing.title, label, 'the full label remains in its tooltip')
        }
        if (multiline) {
          assert.deepEqual(drawing.rows.map((row) => row.text), ['retry after', 'backoff'])
          assert.ok(drawing.rows[1].y > drawing.rows[0].y, 'newlines create separate SVG rows')
        }
      })

    test('merged edge counts keep their natural readable width', { timeout: 30_000 }, async (t) => {
      const page = await open(t)
      await settled(page)
      const count = page.locator('.archd-edge').filter({ hasText: /^6 links$/ }).first()
      assert.equal(await count.locator('tspan').getAttribute('textLength'), null, 'merged counts retain their natural width')
    })

    test('open-group titles keep clear of chips throughout unfolding', { timeout: 45_000 }, async (t) => {
      const page = await open(t, 'en-US', 'light', 'no-preference', { controlled: true })
      await page.locator('[data-element="azure.prod"] .archd-count-chip').click()
      await until(page, () => !!document.querySelector('[data-element="azure.prod"] [data-chip="fold"]'))
      for (let frame = 0; frame < 35; frame++) {
        const overlap = await page.locator('[data-element="azure.prod"]').evaluate((node) => {
          const title = node.querySelector(':scope > text').getBoundingClientRect()
          const chip = node.querySelector('[data-chip="fold"] rect').getBoundingClientRect()
          const box = node.querySelector('.archd-shape').getBoundingClientRect()
          return title.right > chip.left + 0.5 || title.right > box.right + 0.5
        })
        assert.equal(overlap, false, `frame ${frame}: the title stays to the left of Fold`)
        await advance(page, 16)
      }
      assert.match(await page.locator('[data-element="azure.prod"] > title').textContent(), /SUB-CONTOSO-PROD/)
    })

    test('card text fits even with a wide fallback font', { timeout: 45_000 }, async (t) => {
      const page = await open(t)
      await page.addStyleTag({ content: '.archd-stage text { font-family: "DejaVu Sans Mono", monospace !important; }' })
      await page.getByRole('button', { name: 'AWS', exact: true }).click()
      await focused(page, 'AWS')
      await page.getByRole('button', { name: 'Azure', exact: true }).click()
      await focused(page, 'Azure')
      await settled(page)
      const overflow = await page.evaluate(() => {
        const failures = []
        for (const node of document.querySelectorAll('.archd-node')) {
          const box = node.querySelector('.archd-shape').getBoundingClientRect()
          for (const text of node.querySelectorAll(':scope > text')) {
            if (![19, 28].includes(parseFloat(getComputedStyle(text).fontSize))) continue
            const rect = text.getBoundingClientRect()
            if (rect.left < box.left - 0.5 || rect.right > box.right + 0.5)
              failures.push(`${node.dataset.element}: ${text.textContent}`)
          }
        }
        return failures
      })
      assert.deepEqual(overflow, [], 'measured card labels stay within the box')
    })

    test('card labels stay above the bottom border and group footer', { timeout: 45_000 }, async (t) => {
      const page = await open(t)
      const check = async () => {
        const overflow = await page.evaluate(() => {
          const failures = []
          for (const node of document.querySelectorAll('.archd-node')) {
            const box = node.querySelector('.archd-shape').getBoundingClientRect()
            const footer = node.querySelector('.archd-count-chip rect')?.getBoundingClientRect()
            for (const text of node.querySelectorAll(':scope > text')) {
              if (![19, 28].includes(parseFloat(getComputedStyle(text).fontSize))) continue
              const rect = text.getBoundingClientRect()
              if (rect.bottom > (footer?.top ?? box.bottom) + 0.5)
                failures.push(`${node.dataset.element}: ${text.textContent}`)
            }
          }
          return failures
        })
        assert.deepEqual(overflow, [], 'card text never enters the footer or crosses the border')
      }
      await settled(page)
      await check()
      await page.locator('[data-element="azure.prod"]').click()
      await page.locator('.archd-detail').getByRole('button', { name: 'Zoom in', exact: true }).click()
      await focused(page, 'sub-contoso-prod')
      await settled(page)
      await check()
    })

    test('navigation, unfolding, history, flows and persistent theme', { timeout: 90_000 }, async (t) => {
      const page = await open(t)
      assert.equal(await page.title(), 'reference')
      assert.equal(await page.locator('html').getAttribute('lang'), 'en')
      assert.match(await page.locator('.archd-header-status').textContent(), /^Snapshot of reference · /)
      await page.getByRole('button', { name: 'AWS', exact: true }).click()
      await focused(page, 'AWS')
      await page.getByRole('button', { name: 'Azure', exact: true }).click()
      await focused(page, 'Azure')

      await nodeText(page, 'sub-contoso-prod').click()
      await shown(page, page.locator('.archd-detail h4'))
      assert.match(await page.locator('.archd-detail').textContent(), /azure\.prod/)
      await page.locator('.archd-detail').getByRole('button', { name: 'Zoom in', exact: true }).click()
      await focused(page, 'sub-contoso-prod')
      const beforeUnfold = await page.locator('.archd-stage > svg').innerHTML()
      await unfoldChip(page, 'rg-edge').click()
      await shown(page, page.getByRole('button', { name: 'Fold all', exact: true }))
      await shown(page, nodeText(page, 'Front Door'))
      await until(page, () =>
        [...document.querySelectorAll('.archd-stage svg text')].some(
          (text) => text.textContent === 'Front Door' && text.closest('.archd-node')?.querySelector('.archd-ico'),
        ),
      )
      assert.notEqual(await page.locator('.archd-stage > svg').innerHTML(), beforeUnfold)
      await focused(page, 'sub-contoso-prod') // Unfolding must not navigate into the group.
      await page.screenshot({ path: path.join(artifacts, 'standalone-light.png') })

      await page.getByRole('button', { name: 'Fold all', exact: true }).click()
      await until(page, () => document.querySelector('button[aria-label="Fold all"]')?.disabled)
      await page.locator('.archd-crumbs').getByRole('button', { name: 'Azure', exact: true }).click()
      await focused(page, 'Azure')

      await page.getByRole('button', { name: 'Previous version', exact: true }).click()
      await shown(page, page.getByRole('button', { name: 'Operations before', exact: true }))
      assert.match(await page.locator('.archd-time').textContent(), /v1/)
      await page.getByRole('button', { name: 'Next version', exact: true }).click()
      await shown(page, page.getByRole('button', { name: 'Operations', exact: true }))
      assert.match(await page.locator('.archd-time').textContent(), /latest/)

      const beforeDirection = await page.locator('.archd-stage > svg').innerHTML()
      await page.getByRole('button', { name: 'Layout: vertical — switch to horizontal', exact: true }).click()
      await until(
        page,
        (before) =>
          localStorage.getItem('architecture-diagrams.direction') === 'LeftRight' &&
          document.querySelector('.archd-stage > svg')?.innerHTML !== before,
        beforeDirection,
      )
      await page.getByRole('button', { name: 'A scan, from depot to customer', exact: true }).click()
      await until(page, () => document.querySelector('.archd-flow[aria-current=true]'))
      await shown(page, page.locator('.archd-crumbs').getByRole('button', { name: 'Leave flow' }))
      await page.getByRole('button', { name: 'Azure', exact: true }).click()
      await focused(page, 'Azure')

      await background(page, 'rgb(255, 255, 255)')
      await page.getByRole('button', { name: 'Theme: Auto', exact: true }).click()
      assert.equal(await page.locator('html').getAttribute('data-theme'), 'light')
      await page.getByRole('button', { name: 'Theme: Light', exact: true }).click()
      await background(page, 'rgb(21, 21, 23)')
      await page.getByRole('button', { name: 'Theme: Dark', exact: true }).click()
      await background(page, 'rgb(255, 255, 255)')
      await page.getByRole('button', { name: 'Theme: Auto', exact: true }).click()
      await page.getByRole('button', { name: 'Theme: Light', exact: true }).click()
      await page.reload()
      await ready(page)
      await background(page, 'rgb(21, 21, 23)')
      assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark')
      await shown(page, page.getByRole('button', { name: 'Layout: horizontal — switch to vertical', exact: true }))
      assert.equal(await page.evaluate(() => localStorage.getItem('architecture-diagrams.direction')), 'LeftRight')
    })

    for (const direction of ['TopBottom', 'LeftRight'])
      for (const exit of ['breadcrumb', 'Backspace']) {
        test(`scope exit matrix: ${direction}/${exit}`, { timeout: 45_000 }, async (t) => {
          const page = await open(t, 'en-US', 'light', 'no-preference', { direction, controlled: true })
          await unfoldedEdge(page, 'Zoom in')
          await zoomUnfolded(
            page,
            'azure.prod.edge',
            'rg-edge',
            ['azure.prod.edge.frontdoor', 'azure.prod.edge.waf', 'azure.prod.edge.dns'],
            { leave: false },
          )
          await watchContext(page, 'azure.prod.shared')
          if (exit === 'breadcrumb')
            await page.locator('.archd-crumbs').getByRole('button', { name: 'sub-contoso-prod', exact: true }).click()
          else await page.locator('.archd-stage').press('Backspace')
          await focused(page, 'sub-contoso-prod')
          await settled(page)
          const fade = await contextSamples(page)
          assert.ok(
            fade.samples.some((opacity) => opacity > 0 && opacity < 0.99),
            'parent context fades in',
          )
          assert.ok(
            fade.samples.some((opacity) => opacity > 0.99),
            'parent context finishes appearing',
          )
        })
      }
    test('scoped Fit remains complete after resizing to a narrow pane', { timeout: 45_000 }, async (t) => {
      const page = await open(t)
      await unfoldedEdge(page, 'Zoom in')
      await page.locator('.archd-stage').press('Escape')
      await page.setViewportSize({ width: 480, height: 800 })
      await settled(page)
      await zoomUnfolded(page, 'azure.prod.edge', 'rg-edge', ['azure.prod.edge.frontdoor', 'azure.prod.edge.waf', 'azure.prod.edge.dns'], {
        leave: false,
      })
      await page.getByRole('button', { name: 'Fit', exact: true }).click()
      await settled(page)
      await focused(page, 'rg-edge')
      assert.equal(
        await page.locator('.archd-stage').evaluate((stage) => {
          const box = stage.getBoundingClientRect()
          return [...stage.querySelectorAll('.archd-node .archd-shape')].every((node) => {
            const r = node.getBoundingClientRect()
            return r.left >= box.left - 1 && r.top >= box.top - 1 && r.right <= box.right + 1 && r.bottom <= box.bottom + 1
          })
        }),
        true,
      )
    })

    test('repeated interruptions remain usable in the same context', { timeout: 45_000 }, async (t) => {
      const page = await open(t, 'en-US', 'light', 'no-preference', { controlled: true })
      for (const mode of ['wheel-out', 'wheel-in', 'wheel-away', 'pointer']) await interruptOpening(page, 'Zoom in', mode)
    })
    for (const [locale, scheme] of [
      ['en-US', 'light'],
      ['fr-FR', 'dark'],
    ]) {
      const enter = locale === 'fr-FR' ? 'Zoomer dedans' : 'Zoom in'
      for (const mode of ['wheel-out', 'wheel-in', 'wheel-away', 'pointer']) {
        test(`interrupt opening: ${locale}/${mode}`, { timeout: 45_000 }, async (t) => {
          const page = await open(t, locale, scheme, 'no-preference', { controlled: true })
          await interruptOpening(page, enter, mode)
        })
      }
    }
    for (const [locale, expected, scheme] of [
      ['fr-FR', 'fr', 'dark'],
      ['zh-CN', 'zh', 'light'],
      ['de-DE', 'en', 'dark'],
    ]) {
      test(`locale ${locale} and ${scheme} theme`, { timeout: 30_000 }, async (t) => {
        const page = await open(t, locale, scheme)
        assert.equal(await page.locator('html').getAttribute('lang'), expected)
        await shown(page, page.getByRole('button', { name: labels[expected].fit, exact: true }))
        assert.ok((await page.locator('.archd-header-status').textContent()).startsWith(labels[expected].snapshot))
        await shown(page, page.getByRole('button', { name: new RegExp('^' + labels[expected].theme + '\\s*[:：]') }))
        await background(page, scheme === 'dark' ? 'rgb(21, 21, 23)' : 'rgb(255, 255, 255)')
        await page.screenshot({ path: path.join(artifacts, `standalone-${expected}.png`) })
      })
    }
  })

  test('real-time wheel animation keeps routes stable and fades parent context', { timeout: 45_000 }, async (t) => {
    const page = await open(t, 'en-US', 'light', 'no-preference', { controlled: false })
    await unfoldedEdge(page, 'Zoom in')
    await zoomUnfolded(page, 'azure.prod.edge', 'rg-edge', ['azure.prod.edge.frontdoor', 'azure.prod.edge.waf', 'azure.prod.edge.dns'])
  })
})
