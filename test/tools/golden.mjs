#!/usr/bin/env node
// Golden baseline for the size-reduction effort.
//
//   node test/tools/golden.mjs            capture semantic dumps + layout metrics + raw geometry
//                                         into test/fixtures/golden/ (committed)
//   node test/tools/golden.mjs check      recompute and diff against the committed fixtures
//   node test/tools/golden.mjs screens    render the standalone pages and capture screenshots,
//                                         the icon sheet and the manifest into .local/golden-check/
//
// The engine is loaded exactly like the CLI (src/cli/verdict.mjs loadEngine pattern): the built
// skills/architecture-diagrams/assets/engine.mjs, which needs a prior `npm run build`.
//
// What is captured, per source (examples/reference.c4, examples/web-shop.c4,
// examples/web-shop-v2.txt), per direction the engine accepts (TopBottom, LeftRight,
// BottomTop, RightLeft — the viewer UI only offers the first two) and per expansion set
// (none, each top-level group unfolded one by one, all groups unfolded):
//   - <name>/<TB|LR|BT|RL>.json         semantic view dumps, no geometry
//   - <name>/metrics-<dir>.json         layout quality metrics per view
//   - reference.geometry.json           full raw geometry for reference.c4, TopBottom,
//                                       expansion "none" and "all"
//
// Canonical ids: LikeC4's internal ids are cache/order dependent, so edge and relation ids are
// normalized to fnv1a(source \u0000 target \u0000 ordinal) with a deterministic ordinal, so the dumps
// are comparable across engines. LikeC4's raw ids are recorded separately in the sidecar field
// `rawIds`, for reference only (see test/fixtures/golden/README.md).

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const FIX = path.join(ROOT, 'test', 'fixtures', 'golden')
const OUT = path.join(ROOT, '.local', 'golden-check')
const TMP = '/tmp'
const CLI = path.join(ROOT, 'skills', 'architecture-diagrams', 'scripts', 'diagram.mjs')
const CHROMIUM =
  process.env.ARCHD_CHROMIUM || path.join(process.env.HOME, '.cache', 'ms-playwright', 'chromium-1234', 'chrome-linux64', 'chrome')

const SOURCES = [
  { file: 'examples/reference.c4', name: 'reference' },
  { file: 'examples/web-shop.c4', name: 'web-shop' },
  { file: 'examples/web-shop-v2.txt', name: 'web-shop-v2' },
]
const DIRECTIONS = ['TopBottom', 'LeftRight', 'BottomTop', 'RightLeft']
const DIR_TAG = { TopBottom: 'TB', LeftRight: 'LR', BottomTop: 'BT', RightLeft: 'RL' }

// ── canonical ids ──────────────────────────────────────────────────────────

/** FNV-1a 32-bit, hex. Small and deterministic across Node and browsers. */
function fnv1a(s) {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16).padStart(8, '0')
}
/** Canonical id of an edge or a relation: hash of (source, target, ordinal). */
const canonId = (source, target, ordinal) => fnv1a(`${source}\u0000${target}\u0000${ordinal}`)

/** Model-level relation canonical ids: ordinal within each (source, target) pair, pairs by raw id. */
function relationCanon(model) {
  const pairs = new Map()
  for (const id of Object.keys(model.relations)) {
    const r = model.relations[id]
    const key = `${r.source}\u0000${r.target}`
    const list = pairs.get(key)
    if (list) list.push(id)
    else pairs.set(key, [id])
  }
  const toCanon = new Map()
  const raw = {}
  for (const list of pairs.values()) {
    const sorted = [...list].sort()
    sorted.forEach((id, ordinal) => {
      const r = model.relations[id]
      const c = canonId(r.source, r.target, ordinal)
      toCanon.set(id, c)
      raw[c] = id
    })
  }
  return { toCanon, raw }
}

/** View-level edge canonical ids: ordinal within each (source, target) pair, edges sorted by raw id. */
export function edgeCanon(view) {
  const sorted = [...view.edges].sort((a, b) =>
    a.source < b.source ? -1 : a.source > b.source ? 1 : a.target < b.target ? -1 : a.target > b.target ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  )
  const counts = new Map()
  const map = new Map() // raw id -> canonical id
  for (const e of sorted) {
    const key = `${e.source}\u0000${e.target}`
    const ordinal = counts.get(key) ?? 0
    counts.set(key, ordinal + 1)
    map.set(e.id, canonId(e.source, e.target, ordinal))
  }
  return { sorted, map }
}

/** Sort an object's own keys (stable layout-invariant serialization for id→raw maps). */
function sortKeys(obj) {
  const out = {}
  for (const k of Object.keys(obj).sort()) out[k] = obj[k]
  return out
}

// ── semantic dumps ─────────────────────────────────────────────────────────

function dumpNode(node, model, canon) {
  const rel = (ids) => (ids ?? []).map((id) => canon.get(id) ?? id)
  const n = model.elements[node.id] ?? {}
  return {
    id: node.id,
    parent: node.parent ?? n.parent ?? null,
    children: node.children ?? [],
    level: node.level ?? null,
    title: node.title ?? n.title ?? null,
    description: node.description ?? n.description ?? null,
    shape: node.shape ?? null,
    kind: node.kind ?? n.kind ?? null,
    tags: node.tags ?? [],
    inEdges: rel(node.inEdges),
    outEdges: rel(node.outEdges),
    // Decorations added by src/engine/views.mjs (decorate + groupSummary).
    state: node.state ?? null,
    marks: node.marks ?? [],
    metadataPlain: node.metadataPlain ?? {},
    type: node.type ?? null,
    freeTags: node.freeTags ?? [],
    also: node.also ?? [],
    icon: node.icon ?? null,
    iconHow: node.iconHow ?? null,
    drill: node.drill ?? null,
    unfold: node.unfold ?? false,
    expanded: node.expanded ?? false,
    hidden: node.hidden ?? null,
    assumedCount: node.assumedCount ?? null,
    rollup: node.rollup ?? null,
    internalLinks: node.internalLinks ?? null,
    externalLinks: node.externalLinks ?? null,
  }
}

function dumpEdge(edge, relCanon, canon) {
  return {
    id: canon.get(edge.id),
    source: edge.source,
    target: edge.target,
    label: edge.label ?? null,
    relations: (edge.relations ?? []).map((id) => relCanon.toCanon.get(id) ?? id),
    count: edge.count ?? null,
    state: edge.state ?? null,
    mixed: edge.mixed ?? null,
    marks: edge.marks ?? [],
    assumedCount: edge.assumedCount ?? null,
    kind: edge.kind ?? null,
    relationList: (edge.relationList ?? []).map((r) => ({
      id: relCanon.toCanon.get(r.id) ?? r.id,
      sourceId: r.sourceId,
      targetId: r.targetId,
      title: r.title ?? null,
      kind: r.kind ?? null,
      state: r.state ?? null,
      marks: r.marks ?? [],
      metadata: r.metadata ?? {},
      type: r.type ?? null,
      freeTags: r.freeTags ?? [],
      direction: r.direction ?? null,
      polarity: r.polarity ?? null,
      weight: r.weight ?? null,
      refs: r.refs ?? [],
    })),
  }
}

/** Semantic dump of one view: no geometry, no colors, no LikeC4 ids. */
function dumpView(view, model, relCanon) {
  const { sorted, map } = edgeCanon(view)
  const canon = map
  return {
    id: view.id,
    title: view.title ?? null,
    viewOf: view.viewOf ?? null,
    _type: view._type ?? null,
    generated: view.generated ?? false,
    focus: view.focus ?? null,
    nodes: view.nodes.map((n) => dumpNode(n, model, canon)).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
    edges: sorted.map((e) => dumpEdge(e, relCanon, map)),
  }
}

// ── layout quality metrics ─────────────────────────────────────────────────

export const overlap = (a, b) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

const crossSign = (a, b, c) => {
  const v = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
  return v > 1e-9 ? 1 : v < -1e-9 ? -1 : 0
}
/** Strict straight-line crossing of the two center-to-center segments; shared endpoints do not count. */
function segmentsCross(a, b, c, d) {
  const same = (p, q) => p[0] === q[0] && p[1] === q[1]
  if (same(a, c) || same(a, d) || same(b, c) || same(b, d)) return false
  return crossSign(c, d, a) !== crossSign(c, d, b) && crossSign(a, b, c) !== crossSign(a, b, d)
}
/** Distance from point p to box b (0 when inside or on the border). */
function distToBox(p, b) {
  const dx = p[0] < b.x ? b.x - p[0] : p[0] > b.x + b.width ? p[0] - (b.x + b.width) : 0
  const dy = p[1] < b.y ? b.y - p[1] : p[1] > b.y + b.height ? p[1] - (b.y + b.height) : 0
  return Math.hypot(dx, dy)
}

/**
 * Layout quality metrics for one computed view (geometry in, geometry-free out).
 * borderTouch: strict — every endpoint within 2 px of its node's border.
 * borderTouchArrow: the start within 2 px, the end within 14 px (LikeC4 stops the line
 * short of the target border by the arrowhead length; a future layout should do the same).
 */
export function viewMetrics(view) {
  const nodes = view.nodes
  const boxes = new Map(nodes.map((n) => [n.id, n]))
  const edgeId = edgeCanon(view).map
  // Sibling overlap: nodes sharing a parent whose boxes intersect with positive area.
  const byParent = new Map()
  for (const n of nodes) {
    const key = n.parent ?? '\u0000'
    const list = byParent.get(key)
    if (list) list.push(n)
    else byParent.set(key, [n])
  }
  let overlappingSiblingPairs = 0
  const overlappingSiblings = []
  for (const group of byParent.values())
    for (let i = 0; i < group.length; i++)
      for (let j = i + 1; j < group.length; j++)
        if (overlap(group[i], group[j])) {
          overlappingSiblingPairs++
          if (overlappingSiblings.length < 10) overlappingSiblings.push([group[i].id, group[j].id])
        }
  // Edge crossings: straight lines between node centers, proper crossings only.
  const lines = view.edges.map((e) => {
    const s = boxes.get(e.source)
    const t = boxes.get(e.target)
    return [
      [s.x + s.width / 2, s.y + s.height / 2],
      [t.x + t.width / 2, t.y + t.height / 2],
    ]
  })
  let edgeCrossings = 0
  for (let i = 0; i < lines.length; i++)
    for (let j = i + 1; j < lines.length; j++) if (segmentsCross(lines[i][0], lines[i][1], lines[j][0], lines[j][1])) edgeCrossings++
  // Edge-label boxes overlapping node boxes.
  let labelBoxOverlapEdges = 0
  let labelBoxOverlapPairs = 0
  const labelBoxOverlapDetail = []
  for (const e of view.edges) {
    if (!e.labelBBox) continue
    const hit = nodes.filter((n) => overlap(e.labelBBox, n)).map((n) => n.id)
    if (!hit.length) continue
    labelBoxOverlapEdges++
    labelBoxOverlapPairs += hit.length
    if (labelBoxOverlapDetail.length < 20) labelBoxOverlapDetail.push({ edge: edgeId.get(e.id), nodes: hit })
  }
  // Edge endpoints near the border of their node boxes (strict and arrow-tolerant).
  let endpoints = 0
  let onBorderCount = 0
  let onBorderArrowCount = 0
  for (const e of view.edges) {
    const s = boxes.get(e.source)
    const t = boxes.get(e.target)
    const pts = e.points ?? []
    if (!s || !t || pts.length < 2) continue
    endpoints += 2
    const d0 = distToBox(pts[0], s)
    const d1 = distToBox(pts[pts.length - 1], t)
    if (d0 <= 2 && d1 <= 2) onBorderCount += 2
    else if (d0 <= 2) onBorderCount++
    else if (d1 <= 2) onBorderCount++
    if (d0 <= 2 && d1 <= 14) onBorderArrowCount += 2
    else if (d0 <= 2) onBorderArrowCount++
    else if (d1 <= 14) onBorderArrowCount++
  }
  const b = view.bounds ?? { x: 0, y: 0, width: 0, height: 0 }
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (const n of nodes) {
    x0 = Math.min(x0, n.x)
    y0 = Math.min(y0, n.y)
    x1 = Math.max(x1, n.x + n.width)
    y1 = Math.max(y1, n.y + n.height)
  }
  const contentWidth = nodes.length ? x1 - x0 : 0
  const contentHeight = nodes.length ? y1 - y0 : 0
  return {
    view: view.id,
    bounds: { x: b.x, y: b.y, width: b.width, height: b.height },
    width: b.width,
    height: b.height,
    area: b.width * b.height,
    contentWidth,
    contentHeight,
    contentArea: contentWidth * contentHeight,
    nodes: nodes.length,
    edges: view.edges.length,
    overlappingSiblingPairs,
    overlappingSiblings,
    edgeCrossings,
    labelBoxOverlapEdges,
    labelBoxOverlapPairs,
    labelBoxOverlapDetail,
    borderTouch: { endpoints, onBorder: onBorderCount, ratio: endpoints ? Number((onBorderCount / endpoints).toFixed(4)) : null },
    borderTouchArrow: { onBorder: onBorderArrowCount, ratio: endpoints ? Number((onBorderArrowCount / endpoints).toFixed(4)) : null },
  }
}

// ── capture (engine) ───────────────────────────────────────────────────────

function groupsOf(model) {
  const top = []
  const all = []
  for (const id of model.order) {
    const e = model.elements[id]
    if (e.children.length) all.push(id)
    if (e.parent === null && e.children.length) top.push(id)
  }
  return { top, all }
}

async function captureSource(eng, src) {
  const text = readFileSync(path.join(ROOT, src.file), 'utf8')
  const probe = await eng.compute(text, { direction: 'TopBottom', expand: [] })
  if (probe.errors.length) throw new Error(`${src.file}: ${JSON.stringify(probe.errors)}`)
  const { top, all } = groupsOf(probe.model)
  const sets = [{ key: 'none', expand: [] }, ...top.map((id) => ({ key: `single:${id}`, expand: [id] })), { key: 'all', expand: all }]
  const relCanon = relationCanon(probe.model)
  const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  const files = {}
  let geometry
  for (const dir of DIRECTIONS) {
    const semanticFile = {
      source: src.file,
      direction: dir,
      flowDirection: null,
      expansions: {},
      rawIds: { relations: sortKeys(relCanon.raw), edges: {} },
    }
    const metricsFile = { source: src.file, direction: dir, flowDirection: null, expansions: {} }
    // reference.c4 only: full raw geometry for TopBottom, expansion "none" and "all".
    const geometryFile = src.name === 'reference' && dir === 'TopBottom' ? { none: [], all: [] } : null
    for (const set of sets) {
      const r = await eng.compute(text, { direction: dir, expand: set.expand, flowDirection: null })
      if (r.errors.length) throw new Error(`${src.file} ${dir} ${set.key}: ${JSON.stringify(r.errors)}`)
      const views = [...r.views].sort(byId)
      semanticFile.expansions[set.key] = views.map((v) => dumpView(v, r.model, relCanon))
      metricsFile.expansions[set.key] = views.map(viewMetrics)
      for (const v of views) {
        const { map } = edgeCanon(v)
        for (const e of v.edges) semanticFile.rawIds.edges[map.get(e.id)] = e.id
        if (geometryFile && (set.key === 'none' || set.key === 'all'))
          geometryFile[set.key].push({
            view: v.id,
            bounds: v.bounds,
            nodes: v.nodes.map((n) => ({ id: n.id, x: n.x, y: n.y, width: n.width, height: n.height, level: n.level ?? null })),
            edges: v.edges.map((e) => ({ id: map.get(e.id), rawId: e.id, source: e.source, target: e.target, points: e.points ?? [] })),
          })
      }
    }
    // The raw-id maps are laid down in the view's edge order (layout-dependent);
    // sort them by canonical key so the semantic dump is layout-invariant.
    semanticFile.rawIds.edges = sortKeys(semanticFile.rawIds.edges)
    files[DIR_TAG[dir]] = { semantic: semanticFile, metrics: metricsFile }
    if (geometryFile)
      geometry = {
        source: src.file,
        direction: 'TopBottom',
        flowDirection: null,
        expansions: geometryFile,
      }
  }
  return { files, geometry }
}

// ── write / check ──────────────────────────────────────────────────────────

function writeJson(file, obj) {
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(obj, null, 1) + '\n')
}

async function capture() {
  const eng = await import(pathToFileURL(path.join(ROOT, 'skills', 'architecture-diagrams', 'assets', 'engine.mjs')).href)
  for (const src of SOURCES) {
    const { files, geometry } = await captureSource(eng, src)
    for (const tag of DIRECTIONS.map((d) => DIR_TAG[d])) {
      writeJson(path.join(FIX, src.name, `${tag}.json`), files[tag].semantic)
      writeJson(path.join(FIX, src.name, `metrics-${tag}.json`), files[tag].metrics)
    }
    if (src.name === 'reference') writeJson(path.join(FIX, 'reference.geometry.json'), geometry)
    const sets = Object.keys(files.TB.metrics.expansions).length
    console.log(`golden: ${src.name} done (${sets} expansion sets × ${DIRECTIONS.length} directions)`)
  }
}

async function check(semanticOnly = false) {
  const eng = await import(pathToFileURL(path.join(ROOT, 'skills', 'architecture-diagrams', 'assets', 'engine.mjs')).href)
  let bad = 0
  for (const src of SOURCES) {
    const { files, geometry } = await captureSource(eng, src)
    const pairs = DIRECTIONS.flatMap((dir) => {
      const p = [[path.join(FIX, src.name, `${DIR_TAG[dir]}.json`), files[DIR_TAG[dir]].semantic]]
      // The metrics and raw geometry depend on the layout engine, so they drift
      // when the layout changes; --semantic checks only the layout-invariant dumps.
      if (!semanticOnly) p.push([path.join(FIX, src.name, `metrics-${DIR_TAG[dir]}.json`), files[DIR_TAG[dir]].metrics])
      return p
    })
    if (src.name === 'reference' && !semanticOnly) pairs.push([path.join(FIX, 'reference.geometry.json'), geometry])
    for (const [file, fresh] of pairs) {
      if (!existsSync(file))
        console.log(`golden check: MISSING ${path.relative(ROOT, file)}`)
      else {
        const committed = JSON.parse(readFileSync(file, 'utf8'))
        if (JSON.stringify(committed) === JSON.stringify(fresh)) continue
        bad++
        console.log(`golden check: DRIFT ${path.relative(ROOT, file)}`)
      }
    }
  }
  if (bad) {
    console.log(`golden check: ${bad} fixture(s) drifted`)
    process.exit(1)
  }
  console.log('golden check: all fixtures match')
}

// ── screenshots (browser) ──────────────────────────────────────────────────

const LOCALES = { en: 'en-US', fr: 'fr-FR', zh: 'zh-CN' }
const PAGES = [
  { source: 'reference', lang: 'en', out: '/tmp/ref-ws0.html', file: 'examples/reference.c4' },
  { source: 'reference', lang: 'fr', out: '/tmp/ref-ws0-fr.html', file: 'examples/reference.c4' },
  { source: 'reference', lang: 'zh', out: '/tmp/ref-ws0-zh.html', file: 'examples/reference.c4' },
  { source: 'shop', lang: 'en', out: '/tmp/shop-ws0-en.html', file: 'test/fixtures/links-shop.txt' },
  { source: 'shop', lang: 'fr', out: '/tmp/shop-ws0-fr.html', file: 'test/fixtures/links-shop.txt' },
  { source: 'shop', lang: 'zh', out: '/tmp/shop-ws0-zh.html', file: 'test/fixtures/links-shop.txt' },
]
const hashOf = (params) => '#' + new URLSearchParams(params).toString()
const SHOTS = [
  // Reference page: root schema views at top level.
  ...['Azure', 'AWS', 'Data & analytics', 'Operations'].map((title) => ({
    kind: 'schema',
    view: title,
    page: 'reference',
    hash: hashOf({ view: title }),
  })),
  // The two dynamic (flow) views (examples/REFERENCE.md §6).
  { kind: 'flow', view: 'A scan, from depot to customer', page: 'reference', hash: hashOf({ view: 'A scan, from depot to customer' }) },
  { kind: 'flow', view: 'Register and plan a delivery', page: 'reference', hash: hashOf({ view: 'Register and plan a delivery' }) },
  // One trace: Cosmos DB (#deviation, examples/REFERENCE.md), upstream mode, via the details panel.
  { kind: 'trace', view: 'Cosmos DB (upstream)', page: 'reference', hash: hashOf({ el: 'Cosmos DB' }) },
  // One question view (test/fixtures/links-shop.txt).
  { kind: 'question', view: 'Why checkout is slow', page: 'shop', hash: hashOf({ view: 'Why checkout is slow' }) },
]
const slug = (s) =>
  s
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/\(.*\)/, '')
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')

async function playwrightCore() {
  const require = createRequire(path.join(ROOT, 'build', 'package.json'))
  return require('playwright-core')
}

async function renderPages() {
  for (const p of PAGES) {
    const args = [CLI, 'render', p.file, '-o', p.out, '--no-history', '--lang', p.lang]
    const r = spawnSync(process.execPath, args, { cwd: ROOT, encoding: 'utf8' })
    if (r.status !== 0) throw new Error(`render ${p.file}: ${r.stderr}`)
    console.log(`golden: rendered ${p.out} (${Buffer.byteLength(readFileSync(p.out, 'utf8'))} bytes)`)
  }
}

async function screenshot(page, file) {
  await page.locator('.archd-stage').screenshot({ path: file })
}

async function settle(page, extra) {
  await page.waitForSelector('.archd-stage .archd-node', { timeout: 30_000 })
  if (extra) await extra(page)
  await page.waitForTimeout(400) // last morph frame with reduced motion disabled
}

async function traceUpstream(page) {
  await page.waitForSelector('.archd-detail', { timeout: 30_000 })
  const mode = page.locator('.archd-trace-modes .archd-segmented button').nth(1) // neighbours, upstream, downstream
  await mode.click()
  await page.waitForSelector('.archd-trace', { timeout: 10_000 })
}

/** Icon sheet: the rendered page's own #archd-data, all embedded icons at 2× display size (76 px = 2× the 38 px leaf icon). */
async function iconSheet(browser, dataFile, pngFile, theme) {
  const html = readFileSync(dataFile, 'utf8')
  const m = /<script type="application\/json" id="archd-data">([\s\S]*?)<\/script>/.exec(html)
  if (!m) throw new Error('no #archd-data in the rendered page')
  const data = JSON.parse(m[1])
  const icons = Object.values(data.icons ?? {}).flatMap((shard) => Object.entries(shard))
  const label = theme === 'light' ? '#61666b' : '#cfd3d6'
  const text = theme === 'light' ? '#0f1115' : '#f9fafb'
  const bg = theme === 'light' ? '#ffffff' : '#151517'
  const cell = ([id, entry]) => {
    const [viewBox, body, mode, colour] = entry
    const colour_ = mode === 'g' ? label : mode === 'm' ? (colour || label) : undefined
    const style = colour_ ? `style="color:${colour_};${mode === 'm' ? 'fill:currentColor;' : ''}"` : ''
    return `<div class="cell"><svg viewBox="${viewBox}" width="76" height="76" ${style} preserveAspectRatio="xMidYMid meet" overflow="visible">${body}</svg><code>${id}</code></div>`
  }
  const sheet = `<!doctype html><html><head><meta charset="utf-8"><style>
body{margin:0;background:${bg};color:${text};font-family:system-ui}
.grid{display:grid;grid-template-columns:repeat(8,120px);gap:8px;padding:12px}
.cell{width:120px;display:flex;flex-direction:column;align-items:center;gap:4px}
.code,code{font:10px ui-monospace,monospace;color:${label};max-width:116px;overflow:hidden;text-overflow:ellipsis}
svg{background:${theme === 'light' ? '#fff' : '#232324'};border:1px solid ${theme === 'light' ? '#ddd' : '#444'};border-radius:8px}
</style></head><body><div class="grid">${icons.map(cell).join('')}</div></body></html>`
  const file = path.join(TMP, 'archd-golden-icon-sheet-' + theme + '.html')
  writeFileSync(file, sheet)
  const ctx = await browser.newContext({ colorScheme: theme, viewport: { width: 1000, height: 800 } })
  const page = await ctx.newPage()
  await page.goto(pathToFileURL(file).href)
  await page.waitForSelector('.cell')
  await page.locator('body').screenshot({ path: pngFile, fullPage: true })
  await ctx.close()
  return icons.length
}

async function screens() {
  mkdirSync(OUT, { recursive: true })
  await renderPages()
  const { chromium } = await playwrightCore()
  const browser = await chromium.launch({ executablePath: CHROMIUM, args: ['--no-sandbox'] })
  const manifest = { generatedAt: new Date().toISOString(), chromium: CHROMIUM, pages: {}, screenshots: {} }
  try {
    for (const p of PAGES) {
      for (const scheme of ['light', 'dark']) {
        const ctx = await browser.newContext({ colorScheme: scheme, locale: LOCALES[p.lang], reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } })
        const page = await ctx.newPage()
        for (const shot of SHOTS.filter((s) => s.page === p.source)) {
          const file = `${p.source}__${shot.kind}__${slug(shot.view)}__${scheme}__${LOCALES[p.lang]}.png`
          await page.goto(pathToFileURL(p.out).href + shot.hash)
          await settle(page, shot.kind === 'trace' ? traceUpstream : null)
          await screenshot(page, path.join(OUT, file))
          manifest.screenshots[file] = { source: p.source, view: shot.view, theme: scheme, locale: LOCALES[p.lang], kind: shot.kind, page: p.out }
          console.log(`golden: ${file}`)
        }
        await ctx.close()
      }
      manifest.pages[p.out] = { source: p.source, file: p.file, lang: p.lang, locale: LOCALES[p.lang], bytes: Buffer.byteLength(readFileSync(p.out, 'utf8')) }
    }
    // Icon sheet from the English reference page's #archd-data (all embedded icons).
    for (const theme of ['light', 'dark']) {
      const file = `icon-sheet__icon-sheet__all-embedded-icons__${theme}__en-US.png`
      const count = await iconSheet(browser, PAGES[0].out, path.join(OUT, file), theme)
      manifest.screenshots[file] = { source: 'reference', view: 'icons', theme, locale: 'en-US', kind: 'icon-sheet', page: PAGES[0].out, icons: count }
      console.log(`golden: ${file} (${count} icons)`)
    }
    writeJson(path.join(OUT, 'manifest.json'), manifest)
    console.log(`golden: manifest at ${path.join(OUT, 'manifest.json')} (${Object.keys(manifest.screenshots).length} screenshots)`)
  } finally {
    await browser.close()
  }
}

const [command, ...rest] = process.argv.slice(2)
const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href
if (isMain) {
  if (command === 'check') await check(rest.includes('--semantic'))
  else if (command === 'screens') await screens()
  else await capture()
}
