// @ts-check
// Stable, readable LikeC4 ids and text pieces for the v2 → v1 translator.
// Pure: no Node or browser APIs, deterministic in both.
import { KINDS } from './vocab.js'
import { norm } from './graph.js'

/**
 * Lowercased words never used as an id: the LikeC4 keywords the engine refuses,
 * all element kinds, and `diagram` itself.
 * @type {Set<string>}
 */
export const RESERVED = new Set([
  'model', 'views', 'view', 'include', 'exclude', 'style', 'element', 'specification', 'extend', 'it', 'this',
  'dynamic', 'deployment', 'relationship', 'tag', 'kind', 'title', 'description', 'technology', 'metadata',
  'icon', 'link', 'with', 'parallel', 'par', 'global', 'where', 'and', 'or', 'not', 'is', 'instanceof',
  'color', 'shape', 'group', 'autolayout', 'navigateto', 'notes', 'true', 'false', 'opacity', 'border',
  'size', 'multiple', 'line', 'head', 'tail', 'notation',
  ...KINDS,
  'diagram',
])

/**
 * Id candidate from a title: NFD, marks stripped, every run of non-ASCII-alphanumeric
 * characters one underscore, trimmed, lowercased, at most 40 chars.
 * `''` when the title has no ASCII letter or digit.
 * @param {string} title
 * @returns {string}
 */
export function slug(title) {
  return String(title)
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toLowerCase()
    .slice(0, 40)
}

/**
 * `n_` + FNV-1a 32-bit over the UTF-16 code units of `norm(text)`, in base 36.
 * Stable for titles that slug to nothing (Chinese, emoji, …).
 * @param {string} text
 * @returns {string}
 */
export function hashId(text) {
  const normalized = norm(text)
  let h = 0x811c9dc5
  for (let i = 0; i < normalized.length; i++) h = Math.imul(h ^ normalized.charCodeAt(i), 0x01000193)
  return `n_${(h >>> 0).toString(36)}`
}

/**
 * Ids unique within one scope (one parent), in the order of the calls:
 * the first call wins the base, duplicates get `x_2`, `x_3`… with the base
 * truncated to 36 chars before the suffix.
 * @returns {(title: string) => string}
 */
export function idAllocator() {
  const taken = new Set()
  /** @param {string} title @returns {string} */
  return (title) => {
    let base = slug(title) || hashId(title)
    if (/^\d/.test(base) || RESERVED.has(base)) base = `e_${base}`
    let id = base
    for (let i = 2; taken.has(id); i++) id = `${base.slice(0, 36)}_${i}`
    taken.add(id)
    return id
  }
}

/**
 * A metadata key the LikeC4 parser accepts: ASCII identifier, never a keyword,
 * never starting with a digit. Keys starting with `diagram_` get `x_` prepended
 * so user data cannot collide with the translator's own `diagram_*` keys.
 * @param {string} key
 * @returns {string}
 */
export function metaKey(key) {
  const raw = String(key)
  const prefix = raw.toLowerCase().startsWith('diagram_') ? 'x_' : ''
  const base =
    raw.normalize('NFD').replace(/\p{M}/gu, '').replace(/[^A-Za-z0-9_]/g, '_').replace(/^(\d)/, 'k$1') || 'key'
  return prefix + (RESERVED.has(base.toLowerCase()) ? `${base}_` : base)
}

/** Single-quoted LikeC4 string; backslashes and quotes are escaped. @param {string} text */
export function quote(text) {
  return `'${String(text).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`
}
