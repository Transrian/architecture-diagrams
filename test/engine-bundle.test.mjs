// The engine bundles leave out LikeC4 dependencies they never run (build/stubs).
// Needs a build: run `cd build && node build.mjs` first.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import picomatchStub from '../build/stubs/picomatch.mjs'
import { LikeC4ProjectConfigOps, isLikeC4JsonConfig } from '../build/stubs/likec4-config.mjs'
import { generate, print, ops } from '../build/stubs/likec4-generators.mjs'
import { getLogger, getConsoleSink } from '../build/stubs/logtape.mjs'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const assets = path.join(root, 'skills/architecture-diagrams/assets')
const ENGINES = ['engine.mjs', 'engine.js', 'engine-offline.js']

// A string only each removed package contains (error messages, class names).
const REMOVED = {
  zod: 'ZodError',
  json5: 'JSON5: invalid',
  picomatch: 'Expected pattern to be a non-empty string',
  '@logtape/logtape': 'LogTape',
  '@likec4/generators': 'Guard failed',
  '@likec4/config': 'likec4.config.mjs',
  // C0: markdown/highlight/colour chunks the engine never runs (build/stubs C0).
  '@likec4/core mdast': 'codeIndented',
  '@likec4/core refractor': 'markupTemplating',
  '@likec4/core remark': 'gfmFootnoteCallLabelMarker',
  '@likec4/core unified': 'VFileMessage.prototype.message=',
  '@likec4/core hast-util-to-html': 'v-mathematical',
  '@likec4/core rehype-prism-plus': 'showlinenumbers',
  '@likec4/core hast-util-sanitize': 'contains-task-list',
  '@likec4/core chroma-js': 'brewer',
  // C2: the Graphviz WASM binary. The dagre layouter (src/layout/layouter.mjs) means
  // the Graphviz service is never loaded (build/stubs/wasm-graphviz.mjs).
  '@hpcc-js/wasm-graphviz': 'both async and sync fetching of the wasm failed',
}

for (const file of ENGINES) {
  test(`${file} leaves out the LikeC4 dependencies the engine never runs`, () => {
    const code = readFileSync(path.join(assets, file), 'utf8')
    for (const [pkg, marker] of Object.entries(REMOVED))
      assert.ok(!code.includes(marker), `${pkg} is back in ${file} (found ${JSON.stringify(marker)}); stub it in build/build.mjs`)
    assert.ok(code.includes('not available in architecture-diagrams'), `${file} was built without build/stubs`)
  })
}

test('the offline engine stays below its size budget', () => {
  // 3.17 MB with all the removed packages, ~2.55 MB after the C0 markdown/highlight/
  // colour chunks, ~1.4 MB after the Graphviz WASM binary (C2, dagre layouter).
  const bytes = statSync(path.join(assets, 'engine-offline.js')).size
  assert.ok(bytes < 1_500_000, `engine-offline.js is ${bytes} bytes`)
})

test('the lean engine bundled into the viewer stays below its size budget', async () => {
  // The lean engine (src/lean/*, including the dagre layout it now runs) is
  // published by the viewer entry (src/viewer/entry.js, lean-bridge.js). Measure
  // its real in-viewer cost: the viewer bundle built from the lean entry minus
  // the identical bundle built from main.js (the pre-lean entry). The standalone
  // IIFE of src/lean/index.mjs is NOT a fair measure: terser's toplevel pass
  // shakes every export of a bare IIFE, so the delta of the real entries is the
  // number that lands in the page.
  const require = createRequire(path.join(root, 'build/package.json'))
  const { buildSync } = require('esbuild')
  const { minify: terser } = require('terser')
  const size = async (entry) => {
    const r = buildSync({
      entryPoints: [path.join(root, 'src/viewer', entry)],
      bundle: true,
      minify: true,
      platform: 'browser',
      target: 'es2022',
      format: 'iife',
      write: false,
      charset: 'utf8',
      define: { 'process.env.NODE_ENV': '"production"' },
      alias: { react: 'preact/compat', 'react-dom/client': 'preact/compat/client' },
    })
    const t = await terser(r.outputFiles[0].text, {
      compress: { passes: 3, toplevel: true },
      mangle: { toplevel: true },
      format: { ecma: 2022, comments: false },
    })
    return Buffer.byteLength(Buffer.from(t.code))
  }
  const [withLean, without] = await Promise.all([size('entry.js'), size('main.js')])
  assert.ok(without > 100_000, 'the baseline viewer bundle looks wrong')
  assert.ok(withLean > without, 'the lean entry must grow the viewer')
  assert.ok(withLean - without <= 120_000, `lean in the viewer is ${withLean - without} bytes`)
})

test('the picomatch stub matches the default exclusion like picomatch and refuses anything else', () => {
  const picomatch = createRequire(path.join(root, 'build/package.json'))('picomatch')
  const real = picomatch('**/node_modules/**', { dot: true })
  const stub = picomatchStub('**/node_modules/**', { dot: true })
  for (const p of [
    '/workspace/diagram.c4',
    '/workspace/prelude.c4',
    '/node_modules/a.c4',
    '/a/node_modules/b/c.c4',
    'node_modules/x.c4',
    '/a/node_modules',
    '/a/my_node_modules/b.c4',
    '/a/node_modules_x/b.c4',
    '/a/.node_modules/b.c4',
    '/.hidden/node_modules/.c4',
  ]) {
    assert.equal(stub(p), real(p), p)
  }
  assert.throws(() => picomatchStub('**/dist/**', { dot: true }), /not available in architecture-diagrams/)
  assert.throws(() => picomatchStub('**/node_modules/**', { dot: true, contains: true }), /not available in architecture-diagrams/)
})

test('stubbed functions the engine must never call throw loudly', () => {
  assert.equal(isLikeC4JsonConfig('/workspace/likec4.config.json'), true)
  assert.equal(isLikeC4JsonConfig('/workspace/diagram.c4'), false)
  assert.throws(() => LikeC4ProjectConfigOps.validate({ name: 'x' }), /not available in architecture-diagrams/)
  assert.throws(() => LikeC4ProjectConfigOps.parse('{}'), /not available in architecture-diagrams/)
  assert.throws(() => generate({}), /not available in architecture-diagrams/)
  assert.throws(() => print('x'), /not available in architecture-diagrams/)
  assert.throws(() => ops.views, /not available in architecture-diagrams/)
  assert.throws(() => getConsoleSink()({}), /not available in architecture-diagrams/)
  const logger = getLogger('likec4').getChild('lang')
  assert.deepEqual(logger.category, ['likec4', 'lang'])
  assert.equal(logger.warn`dropped`, undefined)
})
