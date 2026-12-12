// Assemble one viewer page from the built viewer, engine and icon pack.
import { readFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import vm from 'node:vm'
import { groupByShard, shardFile } from '../core/iconrules.js'
import { bySnapshotIndex } from '../core/shared.js'
import { ASSETS, buildHint } from './assets.mjs'
import { loadEngine } from './verdict.mjs'
import { pack, packStatic } from './pack.mjs'

export const snapshotName = /^[\w.-]+\.(c4|txt)$/

export const escapeHtml = (text) => String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
export const escapeScript = (text) =>
  String(text)
    .replace(/<\/script/gi, (match) => match.replace('</', '<\\/'))
    .replace(/<!--/g, '<\\!--')
    // React includes an opening script tag in a string. Escape its first letter
    // too, preserving string/regex/identifier semantics and unambiguous tag counts.
    .replace(/<script/gi, (match) => '<\\u' + match.charCodeAt(1).toString(16).padStart(4, '0') + match.slice(2))

export const PACKED_TYPE = 'application/x-archd-deflate-base64'
const PACKED = /^[A-Za-z0-9+/]*={0,2}$/

// Chunks (engine, icon shards) register through window.__ARCHD__.define. The
// packed viewer and engine are inflated with the browser's own
// DecompressionStream (no network, no decoder shipped), then run by a global
// (indirect) eval. Never inject them as <script> elements: SharePoint's HTML
// viewer runs eval but refuses scripts inserted at runtime. The page data
// (source, history, icons) is packed the same way and is decoded before the
// viewer runs: the viewer reads window.__ARCHD__.data, not the DOM element.
const shim = `(() => {
  const chunks = new Map();
  const unpack = async (id) => {
    const node = document.getElementById(id);
    if (!node) return null;
    const bytes = Uint8Array.from(atob(node.textContent.trim()), c => c.charCodeAt(0));
    return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
  };
  // Indirect eval: global scope, like a classic script; sourceURL names it in stack traces.
  const run = (code, name) => { (0, eval)(code + '\\n//# sourceURL=' + name); };
  const fail = error => {
    const app = document.getElementById('archd-app');
    if (app) app.textContent = 'This diagram cannot open in this browser: ' + (error && error.message || error);
    console.error(error);
  };
  let engine;
  // Embedded mode only; in remote mode the viewer loads /engine.js and /icons-NNN.js.
  // Lean pages ship an empty engine section (the engine is the lean bridge in the viewer).
  const loadEngine = () => engine ??= unpack('archd-engine').then((code) => { if (code) run(code, 'archd-engine.js'); });
  // The page data (embedded or remote) is decoded before the viewer runs.
  const loadData = async () => {
    const data = await unpack('archd-data');
    if (data === null) throw new Error('Missing diagram data');
    window.__ARCHD__.data = JSON.parse(data);
  };
  window.__ARCHD__ = { chunks, define: (name, factory) => chunks.set(name, factory()), engine: loadEngine };
  document.addEventListener('DOMContentLoaded', async () => {
    if (typeof DecompressionStream !== 'function') {
      return fail(new Error('DecompressionStream is missing (Chrome 80, Firefox 113, Safari 16.4 or later)'));
    }
    loadEngine().catch(() => {});
    try {
      await loadData();
    } catch (error) {
      return fail(error);
    }
    unpack('archd-viewer').then((code) => run(code, 'archd-viewer.js')).catch(fail);
  });
})();`

/**
 * Pure page assembly. Embedded pages carry the source, its history, the icons
 * and icon-index entries they use; remote pages fetch everything from `serve`.
 * The page data is deflate-raw + base64 (like the assets): the shim decodes it
 * into window.__ARCHD__.data before the viewer runs.
 */
export async function assembleHtml({
  mode = 'embedded',
  name = 'diagram',
  source = '',
  history = {},
  lang = null,
  icons = {},
  iconIndex = null,
  bundle = '',
  engine = '',
  engineMode = 'full',
  verdict = null,
  generatedAt = new Date().toISOString(),
} = {}) {
  if (!['embedded', 'remote'].includes(mode)) throw new Error(`Unknown HTML mode: ${mode}`)
  if (!['lean', 'full'].includes(engineMode)) throw new Error(`Unknown engine mode: ${engineMode}`)
  // Base64 cannot close a script element; anything else is a caller bug.
  if (!PACKED.test(bundle) || !PACKED.test(engine)) throw new Error('HTML assets must be packed (deflate-raw + base64)')
  // Publish only a display name, never a source path (POSIX or Windows).
  const data = { v: 1, mode, name: String(name).split(/[\\/]/).pop(), generatedAt, lang }
  if (mode === 'embedded')
    Object.assign(data, { source, history, icons, iconIndex, engine: engineMode, verdict })
  const packedData = await pack(JSON.stringify(data))
  return `<!doctype html>
<html lang="${escapeHtml(lang ?? 'en')}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark">
<style>html,body{margin:0;background:#fff}@media(prefers-color-scheme:dark){html,body{background:#151517}}</style>
<title>${escapeHtml(data.name)}</title>
<script>${escapeScript(shim)}</script>
</head><body><div id="archd-app"></div>
<!-- The page data, the viewer (React license included) and the LikeC4/Graphviz engine below are deflate-raw + base64. -->

<script type="${PACKED_TYPE}" id="archd-data">${packedData}</script>
${mode === 'embedded' ? `<script type="${PACKED_TYPE}" id="archd-engine">${engine}</script>` : ''}
<script type="${PACKED_TYPE}" id="archd-viewer">${bundle}</script>
</body></html>
`
}

export async function readAsset(root, name) {
  try {
    return await readFile(path.join(root, name), 'utf8')
  } catch (error) {
    throw new Error(`Cannot read built asset ${name}; ${buildHint}`, { cause: error })
  }
}

const shards = new Map()
const sourcesOf = (source, history) => new Set([source, ...Object.values(history)])

export async function selectIcons(sources, { root = ASSETS } = {}) {
  const ids = new Set()
  const eng = await loadEngine()
  for (const source of sources) for (const id of await eng.iconIds(source)) ids.add(id)
  const out = {}
  for (const [n, needed] of groupByShard(ids)) {
    const key = path.join(root, shardFile(n))
    if (!shards.has(key)) {
      shards.set(
        key,
        (async () => {
          try {
            let value = {}
            const src = await readFile(key, 'utf8')
            vm.runInNewContext(
              src,
              {
                window: {
                  __ARCHD__: {
                    define: (_name, factory) => {
                      value = factory()
                    },
                  },
                },
              },
              { timeout: 1000 },
            )
            return value
          } catch (error) {
            if (error.code === 'ENOENT') return {}
            throw error
          }
        })(),
      )
    }
    const pack = await shards.get(key)
    for (const id of needed) if (pack[id]) (out[n] ??= {})[id] = pack[id]
  }
  return out
}

/** The newest `max` snapshots, by name. */
export async function readHistory(historyDir, max = 50) {
  if (max === 0) return {}
  let entries
  try {
    entries = await readdir(historyDir, { withFileTypes: true })
  } catch (error) {
    if (error.code === 'ENOENT') return {}
    throw error
  }
  const names = entries
    .filter((e) => e.isFile() && snapshotName.test(e.name))
    .map((e) => e.name)
    .sort(bySnapshotIndex)
    .slice(-max)
  const history = {}
  for (const name of names) history[name] = await readFile(path.join(historyDir, name), 'utf8')
  return history
}

export async function buildHtml({
  mode = 'embedded',
  name = 'diagram',
  source = '',
  history = {},
  lang = null,
  icons,
  iconIndex,
  engineMode = 'full',
  verdict = null,
  root = ASSETS,
  generatedAt = new Date().toISOString(),
} = {}) {
  if (!['embedded', 'remote'].includes(mode)) throw new Error(`Unknown HTML mode: ${mode}`)
  if (!['lean', 'full'].includes(engineMode)) throw new Error(`Unknown engine mode: ${engineMode}`)
  const embedded = mode === 'embedded'
  // Static assets are zopfli-packed once per build (cached next to the asset).
  const bundle = await packStatic(root, 'viewer.js', await readAsset(root, 'viewer.js'))
  if (!embedded) return assembleHtml({ mode, name, lang, bundle, generatedAt })
  // Lean pages embed no engine chunk: the lean engine is bundled into the viewer.
  // The section stays (the shim unpacks every archd-* node); an empty stream unpacks to ''.
  const engine = engineMode === 'lean' ? await pack('') : await packStatic(root, 'engine-offline.js', await readAsset(root, 'engine-offline.js'))
  const sources = sourcesOf(source, history)
  icons ??= await selectIcons(sources, { root })
  iconIndex ??= await (await loadEngine()).iconIndexFor(sources)
  return assembleHtml({ mode, name, source, history, lang, icons, iconIndex, engineMode, verdict, bundle, engine, generatedAt })
}
