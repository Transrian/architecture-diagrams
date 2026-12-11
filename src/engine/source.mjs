// @ts-check
// One source, two formats: v1 text passes through unchanged, a v2 outline is
// parsed and translated to LikeC4 with a per-line origin so every engine
// diagnostic remaps back to the file the agent wrote. Results are shared
// (memoized by text): callers must not mutate them, `remap` returns new items.
import { FORMATS, FORMAT } from '../core/vocab.js'
import { formatOf } from './vocabulary.mjs'
import { parseOutline } from '../core/outline.js'
import { translate } from '../core/translate.js'

/** @typedef {{message: string, line: number, character: number, file?: string}} Diagnostic */
/** @typedef {{format: number | null, likec4: string | null, origin: number[] | null,
 *   names: Record<string, string> | null, errors: Diagnostic[], notes: Diagnostic[],
 *   focus?: Record<string, {listed: string[], close: number}>}} Prepared */

const cache = new Map()

/** @param {Diagnostic[]} items */
const withFile = (items) => items.map((item) => ({ ...item, file: 'diagram.c4' }))

/** Unsupported header: one error, unchanged message for a missing header. */
function versionError(format) {
  return {
    message:
      format === null
        ? `first line must be \`// ${FORMAT}\``
        : `this format version is not supported: this viewer reads ${FORMATS.map((v) => `\`// diagram v${v}\``).join(' and ')}`,
    line: 0,
    character: 1,
    file: 'diagram.c4',
  }
}

/** @param {string} source @returns {Prepared} */
function prepareFresh(source) {
  const format = formatOf(source)
  if (!FORMATS.includes(format))
    return { format, likec4: null, origin: null, names: null, errors: [versionError(format)], notes: [] }
  if (format === 1) return { format: 1, likec4: source, origin: null, names: null, errors: [], notes: [] }
  const { graph, errors, notes } = parseOutline(source)
  if (errors.length) return { format: 2, likec4: null, origin: null, names: null, errors: withFile(errors), notes: [] }
  const translated = translate(graph)
  if (translated.errors.length)
    return { format: 2, likec4: null, origin: null, names: null, errors: withFile(translated.errors), notes: [] }
  return {
    format: 2,
    likec4: translated.likec4,
    origin: translated.origin,
    names: translated.names,
    focus: translated.focus,
    errors: [],
    notes: withFile([...notes, ...translated.notes]),
  }
}

/** @param {string} source @returns {Prepared} */
export function prepare(source) {
  let value = cache.get(source)
  if (value) {
    cache.delete(source)
    cache.set(source, value)
    return value
  }
  value = prepareFresh(source)
  cache.set(source, value)
  if (cache.size > 8) cache.delete(cache.keys().next().value)
  return value
}

/** @param {Diagnostic[]} items @param {Prepared} prepared
 * @returns {Diagnostic[]} - v1 sources unchanged; v2 lines remapped through the origin. */
export function remap(items, prepared) {
  if (!prepared.origin) return items
  const origin = prepared.origin
  return items.map((item) => ({ ...item, line: origin[item.line] ?? 0 }))
}

/** @param {Prepared} prepared
 * @returns {(id: string) => string} - the display name an engine message should print. */
export function nameOf(prepared) {
  if (prepared.format !== 2 || !prepared.names) return (id) => id
  const names = prepared.names
  return (id) => {
    const direct = names[id]
    if (direct) return direct
    // Generated view ids are `diagram_` + the scope FQN with `.` as `__`.
    if (id.startsWith('diagram_')) {
      const tail = id.slice(8)
      return names[tail] ?? names[tail.replace(/__/g, '.')] ?? id
    }
    return id
  }
}
