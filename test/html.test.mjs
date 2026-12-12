import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir, homedir } from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'
import { assembleHtml, PACKED_TYPE, buildHtml, escapeScript, selectIcons, readHistory, snapshotName } from '../src/cli/html.mjs'
import { ASSETS } from '../src/cli/assets.mjs'
import { compute } from '../skills/architecture-diagrams/assets/engine.mjs'
import { loadEngine } from '../src/cli/verdict.mjs'
import { gateEngine } from '../src/cli/render.mjs'
import { shardOf, shardFile } from '../src/core/iconrules.js'
import { unpack } from '../src/cli/pack.mjs'

const source = await readFile(new URL('../examples/reference.c4', import.meta.url), 'utf8')
const result = await compute(source)
const history = { '0001-20260101T000000Z.c4': source }
let embedded
async function dataOf(html) {
  // The data section is deflate-raw + base64, inflated before the viewer runs.
  const b64 = /<script type="application\/x-archd-deflate-base64" id="archd-data">([\s\S]*?)<\/script>/.exec(html)[1]
  return JSON.parse(unpack(b64))
}
async function pageVerdict(eng, src, hist) {
  // The verdict is computed on the full icon index (as render's report sees it),
  // before the gate reduces the index on this shared engine instance.
  eng.setIconIndex(null)
  const res = await eng.compute(src)
  const { engineMode, iconIndex } = await gateEngine(eng, src, hist)
  return {
    engineMode,
    iconIndex,
    verdict: { errors: res.errors, problems: res.problems, advisories: res.advisories },
  }
}

test('packed pages use the architecture diagrams namespace', async () => {
  assert.equal(PACKED_TYPE, 'application/x-archd-deflate-base64')
  const html = await assembleHtml()
  for (const id of ['app', 'data', 'engine', 'viewer']) assert.ok(html.includes(`id="archd-${id}"`), id)
  assert.match(html, /window\.__ARCHD__ = /)
})

test('the reference page passes the parity gate and ships the lean engine', async () => {
  // The render-time gate (src/cli/render.mjs) must accept the reference on every
  // page source; the page then embeds no engine chunk (the engine section is the
  // empty stream) and carries the verdict the full engine computed at render.
  const eng = await loadEngine()
  const { engineMode, iconIndex, verdict } = await pageVerdict(eng, source, history)
  assert.equal(engineMode, 'lean')
  const lean = await buildHtml({ mode: 'embedded', name: 'reference', source, history, engineMode, iconIndex, verdict })
  const data = await dataOf(lean)
  assert.equal(data.v, 1)
  assert.equal(data.source, source)
  assert.deepEqual(data.history, history)
  assert.equal(data.mode, 'embedded')
  assert.equal(data.engine, 'lean')
  assert.deepEqual(data.verdict, verdict)
  assert.ok(Object.keys(data.iconIndex).length > 0, 'the page carries the reduced icon index')
  assert.equal(unpack(/id="archd-engine">([^<]*)</.exec(lean)[1]), '')
  assert.equal(unpack(/id="archd-viewer">([^<]*)</.exec(lean)[1]), await readFile(path.join(ASSETS, 'viewer.js'), 'utf8'))
  assert.ok(Buffer.byteLength(lean) <= 200_000, `lean reference page is ${Buffer.byteLength(lean)} bytes`)
  assert.ok(!lean.includes(homedir()))
  assert.ok(!lean.includes(ASSETS))
  assert.equal((lean.match(/<script\b/g) ?? []).length, (lean.match(/<\/script>/g) ?? []).length)
  assert.doesNotMatch(lean, /<script\b[^>]*\bsrc=/i)
})

test('every shipped example passes the parity gate', async () => {
  // The gate decides per render; all three bundled examples must stay on the
  // lean engine (a failure here means the full-engine page comes back).
  const eng = await loadEngine()
  for (const example of ['reference', 'web-shop', 'web-shop-v2']) {
    const ext = example === 'web-shop-v2' ? '.txt' : '.c4'
    const src = await readFile(new URL(`../examples/${example}${ext}`, import.meta.url), 'utf8')
    eng.setIconIndex(null) // the gate ends on a reduced index; the next starts full
    const { engineMode } = await gateEngine(eng, src, {})
    assert.equal(engineMode, 'lean', example)
  }
})

test('a source the lean parser rejects gets the full engine', async () => {
  // test/fixtures/unsupported-v1.c4 uses a bidirectional link: the full engine
  // accepts it, the lean parser throws Unsupported, and the gate falls back to
  // the full engine (the larger page, which still passes the offline checks).
  const fixture = await readFile(new URL('./fixtures/unsupported-v1.c4', import.meta.url), 'utf8')
  const eng = await loadEngine()
  const { engineMode, iconIndex, verdict } = await pageVerdict(eng, fixture, {})
  assert.equal(engineMode, 'full')
  const full = await buildHtml({ mode: 'embedded', name: 'unsupported-v1', source: fixture, history: {}, engineMode, iconIndex, verdict })
  const data = await dataOf(full)
  assert.equal(data.mode, 'embedded')
  assert.equal(data.engine, 'full')
  assert.deepEqual(data.verdict, verdict)
  assert.ok(Buffer.byteLength(full) <= 700_000, `fallback page is ${Buffer.byteLength(full)} bytes`)
  assert.equal(unpack(/id="archd-engine">([^<]*)</.exec(full)[1]), await readFile(path.join(ASSETS, 'engine-offline.js'), 'utf8'))
  assert.ok(!full.includes(homedir()))
  assert.ok(!full.includes(ASSETS))
  assert.doesNotMatch(full, /<script\b[^>]*\bsrc=/i)
})

test('embedded full-mode HTML is bounded, offline and private', async () => {
  // Explicit full mode (the pre-gate path and any forced fallback) still assembles.
  const eng = await loadEngine()
  const { iconIndex, verdict } = await pageVerdict(eng, source, history)
  embedded = await buildHtml({ mode: 'embedded', name: 'reference', source, history, engineMode: 'full', iconIndex, verdict })
  const data = await dataOf(embedded)
  assert.equal(data.v, 1)
  assert.equal(data.source, source)
  assert.deepEqual(data.history, history)
  assert.equal(data.mode, 'embedded')
  assert.equal(data.engine, 'full')
  assert.equal(unpack(/id="archd-engine">([^<]*)</.exec(embedded)[1]), await readFile(path.join(ASSETS, 'engine-offline.js'), 'utf8'))
  assert.ok(Buffer.byteLength(embedded) <= 700_000, `full reference page is ${Buffer.byteLength(embedded)} bytes`)
  assert.ok(!embedded.includes(homedir()))
  assert.ok(!embedded.includes(ASSETS))
  assert.equal((embedded.match(/<script\b/g) ?? []).length, (embedded.match(/<\/script>/g) ?? []).length)
  assert.doesNotMatch(embedded, /<script\b[^>]*\bsrc=/i)
})

test('all icons in every reference view are embedded', async () => {
  const data = await dataOf(embedded ?? (await buildHtml({ source, history })))
  const present = new Set(Object.values(data.icons).flatMap((shard) => Object.keys(shard)))
  for (const v of result.views)
    for (const n of v.nodes)
      if (n.icon) {
        const pack = await readFile(path.join(ASSETS, shardFile(shardOf(n.icon))), 'utf8').catch(() => '')
        if (pack.includes(JSON.stringify(n.icon))) assert.ok(present.has(n.icon), `missing ${n.icon}`)
      }
})

test('remote HTML omits data and inline engine but retains the loader', async () => {
  const html = await buildHtml({ mode: 'remote', name: '/not/published/reference', lang: 'fr' })
  const data = await dataOf(html)
  assert.equal(data.name, 'reference')
  assert.equal(data.mode, 'remote')
  assert.equal(data.lang, 'fr')
  for (const key of ['source', 'history', 'icons', 'iconIndex']) assert.equal(data[key], undefined, key)
  assert.match(html, /window\.__ARCHD__ = /)
  assert.doesNotMatch(html, /id="archd-engine"/)
  assert.ok(Buffer.byteLength(html) < 1_000_000)
  assert.equal((html.match(/<script\b/g) ?? []).length, 3)
})

test('inline JavaScript and JSON escaping cannot break out of their script', async () => {
  const js = 'return ["</script>", "</ScRiPt>", "<!--", `</script> <!--`, /<\\/script/.source]'
  const opening = 'const script = 2; return [1<script, "<script>", "<ScRiPt>", /<script/.test("<script")]'
  assert.deepEqual(new Function(escapeScript(opening))(), new Function(opening)())
  assert.doesNotMatch(escapeScript(opening), /<script/i)
  const escaped = escapeScript(js)
  assert.doesNotMatch(escaped, /<\/script|<!--/i)
  assert.deepEqual(new Function(escaped)(), new Function(js)())
  const root = await mkdtemp(path.join(tmpdir(), 'archd-html-'))
  try {
    await writeFile(path.join(root, 'viewer.js'), js)
    await writeFile(path.join(root, 'engine-offline.js'), js)
    const html = await buildHtml({
      root,
      name: '"<&>',
      lang: '"<&>',
      source: '</script><!--',
      history: { '0001-x.c4': '<!--</script>' },
      icons: {},
      iconIndex: {},
    })
    assert.equal((html.match(/<script\b/g) ?? []).length, (html.match(/<\/script>/g) ?? []).length)
    const data = await dataOf(html)
    assert.equal(data.source, '</script><!--')
    assert.equal(data.history['0001-x.c4'], '<!--</script>')
    assert.equal(unpack(/id="archd-viewer">([^<]*)</.exec(html)[1]), js)
    assert.equal(unpack(/id="archd-engine">([^<]*)</.exec(html)[1]), js)
    assert.match(html, /<title>&quot;&lt;&amp;&gt;<\/title>/)
    assert.ok(!html.includes(root))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('the page shim runs packed code without inserting script elements', async () => {
  // SharePoint's HTML viewer allows eval but refuses <script> elements added at runtime.
  const root = await mkdtemp(path.join(tmpdir(), 'archd-shim-'))
  try {
    await writeFile(path.join(root, 'viewer.js'), 'var viewerRan = true; window.ran.push("viewer")')
    await writeFile(
      path.join(root, 'engine-offline.js'),
      'window.__ARCHD__.define("engine.js", () => ({ ok: 1 })); window.ran.push("engine")',
    )
    const html = await buildHtml({ root, source, history: {}, icons: {}, iconIndex: {} })
    const nodes = Object.fromEntries(
      [...html.matchAll(/<script\b[^>]*\bid="([^"]+)">([^<]*)<\/script>/g)].map((m) => [m[1], { textContent: m[2] }]),
    )
    const listeners = {}
    const blocked = () => {
      throw new Error('runtime script elements are blocked')
    }
    const errors = []
    const context = vm.createContext({
      ran: [],
      atob,
      Uint8Array,
      Blob,
      Response,
      DecompressionStream,
      console: { error: (e) => errors.push(e) },
      document: {
        getElementById: (id) => nodes[id] ?? null,
        addEventListener: (type, fn) => {
          listeners[type] = fn
        },
        createElement: blocked,
        head: { appendChild: blocked },
      },
    })
    context.window = context
    vm.runInContext(/<script>([\s\S]*?)<\/script>/.exec(html)[1], context)
    listeners.DOMContentLoaded()
    await context.__ARCHD__.engine()
    for (let i = 0; i < 50 && !context.ran.includes('viewer'); i++) await new Promise((resolve) => setTimeout(resolve, 10))
    assert.deepEqual(errors, [])
    assert.deepEqual([...context.ran].sort(), ['engine', 'viewer'])
    // Global scope, like a classic script: top-level declarations stay visible.
    assert.equal(vm.runInContext('viewerRan', context), true)
    assert.deepEqual({ ...context.__ARCHD__.chunks.get('engine.js') }, { ok: 1 })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('missing builds have a clear diagnostic', async () => {
  await assert.rejects(
    buildHtml({ root: '/nonexistent-archd-build', source, history, icons: {}, iconIndex: {} }),
    /run "cd build && node build\.mjs" first/,
  )
})

test('a missing icon shard is harmless', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'archd-icons-'))
  try {
    assert.deepEqual(await selectIcons([source], { root }), {})
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('icons unique to the oldest of twelve snapshots are embedded', async () => {
  const diagram = (technology) =>
    `// diagram v1\nmodel {\n app = system 'App' {\n node = service 'Node' {\n technology '${technology}'\n }\n }\n}`
  const current = diagram('React')
  const old = diagram('Redis')
  const history = {}
  for (let i = 1; i <= 12; i++) history[`${String(i).padStart(4, '0')}-x.c4`] = i === 1 ? old : current + `\n// Version ${i}`
  const oldestIcon = (await compute(old)).model.icons['app.node'].icon
  assert.ok(oldestIcon)
  const data = await dataOf(await buildHtml({ source: current, history }))
  assert.ok(data.icons[shardOf(oldestIcon)]?.[oldestIcon], 'icon from a snapshot older than the former ten-version window')
  assert.equal(Object.keys(data.history).length, 12)
})

test('HTML history selects the numerically newest snapshots of either extension', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'archd-html-history-'))
  try {
    await writeFile(path.join(dir, '9999-x.c4'), 'old')
    await writeFile(path.join(dir, '10000-y.c4'), 'new')
    await writeFile(path.join(dir, '0002-20260102T000000Z.txt'), 'mid')
    assert.deepEqual(await readHistory(dir, 1), { '10000-y.c4': 'new' })
    assert.deepEqual(await readHistory(dir, 2), { '9999-x.c4': 'old', '10000-y.c4': 'new' })
    assert.deepEqual(await readHistory(dir, 3), { '0002-20260102T000000Z.txt': 'mid', '9999-x.c4': 'old', '10000-y.c4': 'new' })
  } finally {
    assert.equal(path.dirname(dir), path.resolve(tmpdir()))
    assert.match(path.basename(dir), /^archd-html-history-/)
    await rm(dir, { recursive: true, force: true })
  }
})

test('snapshot names accept .c4 and .txt and refuse traversal or other extensions', () => {
  assert.ok(snapshotName.test('0001-20260101T000000Z.c4'))
  assert.ok(snapshotName.test('0002-20260101T000000Z.txt'))
  for (const name of ['../x.txt', 'x.txt.html', 'x.md', 'x.c4.js']) assert.ok(!snapshotName.test(name), name)
})


test('export shell declares a local colour scheme before any viewer code runs', async () => {
  for (const mode of ['embedded', 'remote']) {
    const html = await assembleHtml({ mode })
    const head = html.split('</head>')[0]
    assert.match(head, /<meta name="color-scheme" content="light dark">/)
    assert.match(head, /<style>[\s\S]*prefers-color-scheme:dark[\s\S]*<\/style>/)
    assert.doesNotMatch(head, /<link|@import|url\(/i, 'the first-paint shell has no external dependencies')
  }
})

// The self-contained CLI packs with zopfli: the WebAssembly decoder (base64
// of the wasm, starting with the \0asm magic "AGFzbQ") and the bounded
// iteration option must be embedded in the bundle, never fetched. This pins
// the compressor so a bundling change cannot silently drop it to the zlib
// fallback.
test('the CLI bundle embeds the zopfli compressor', async () => {
  const root = fileURLToPath(new URL('../', import.meta.url))
  const bundle = await readFile(path.join(root, 'skills/architecture-diagrams/scripts/diagram.mjs'), 'utf8')
  assert.match(bundle, /AGFzbQ/, 'the zopfli wasm (base64) is embedded in the CLI')
  assert.match(bundle, /numiterations/, 'zopfli runs at bounded iterations')
  assert.doesNotMatch(bundle, /(?:from|import\()\s*['"]@gfx\/zopfli['"]/, 'zopfli is bundled, not imported at runtime')
})
