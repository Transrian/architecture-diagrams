// Inline HTML assets are deflate-raw + base64: the page inflates them with
// the browser's own DecompressionStream('deflate-raw') (no network, no
// decoder shipped) and the base64 alphabet cannot terminate the script
// element holding it. deflate-raw saves the 18-20 B gzip header per stream.
// The compressor is zopfli (a WebAssembly port, Node only, never on the
// page): static assets are packed once per build and the result is cached
// next to the asset; the per-page data section is packed at render time.
import './zopfli-global.mjs' // defines the global __dirname the wasm loader reads
import { deflateRawSync, inflateRawSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

// A few iterations, not unlimited: the later zopfli passes buy a fraction
// of a percent here, while the first render of a new build already pays for
// the static assets.
const ZOPFLI = { numiterations: 5 }

// The zopfli module lives in the build toolchain (build/node_modules) and is
// bundled into the CLI; it is imported lazily so that unbuilt source contexts
// (the test suites) still load this module and fall back to node:zlib, whose
// deflate-raw streams inflate identically.
let deflate = null
const getDeflate = async () => {
  if (deflate === null) {
    try {
      deflate = (await import('@gfx/zopfli')).deflateAsync
    } catch {
      deflate = (input) => Promise.resolve(deflateRawSync(input, { level: 9 }))
    }
  }
  return deflate
}

/** deflate-raw + base64 (zopfli in the CLI, zlib elsewhere). @param {string} text */
export const pack = async (text) => {
  const out = await (await getDeflate())(Buffer.from(String(text), 'utf8'), ZOPFLI)
  return Buffer.from(out).toString('base64') // zopfli returns a plain Uint8Array
}

/** Reverse of `pack`: base64 → inflate-raw → utf8. @param {string} packed */
export const unpack = (packed) => inflateRawSync(Buffer.from(String(packed), 'base64')).toString('utf8')

// One compressor pass per asset per build: the first render after a build pays
// it and stores the result next to the asset (a git-ignored generated file,
// like the asset itself). A changed asset content invalidates the entry.
export async function packStatic(root, name, text) {
  const sha = createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex')
  const cacheFile = path.join(root, `${name}.zopfli.b64`)
  const expect = `sha256:${sha}\n`
  try {
    const cached = await readFile(cacheFile, 'utf8')
    if (cached.startsWith(expect)) return cached.slice(expect.length).trim()
  } catch {}
  const b64 = await pack(text)
  try {
    await writeFile(cacheFile, expect + b64)
  } catch {} // read-only skill directory: use the value, skip the cache
  return b64
}
