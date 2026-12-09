// @ts-check
// Draft "diagram v2" format: an indented list of elements, then one line per link.
// Deliberately tolerant: bullets, tabs, a missing header and accent/case slips are accepted.
// The parser and serializer are the skill's own (src/core/outline.js, src/core/outline-write.js):
// one source of truth. This module only adapts their diagnostics to the bench's
// `line N: message` strings (N 1-based). A tolerant name read is a note, not an error.
import { parseOutline } from '../../../src/core/outline.js'
import { serializeOutline } from '../../../src/core/outline-write.js'

/** @param {{message: string, line: number, character: number}} d @returns {string} */
const lineOf = (d) => `line ${d.line + 1}: ${d.message}`

export default {
  name: 'outline',
  label: 'Liste indentée (brouillon v2)',
  fence: 'text',
  async parse(text) {
    const { graph, errors, notes } = parseOutline(text)
    return { graph, errors: errors.map(lineOf), notes: notes.map(lineOf) }
  },
  serialize: serializeOutline,
}
