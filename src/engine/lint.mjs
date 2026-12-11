import { RULES, ROOT_LEAF_KINDS } from '../core/vocab.js'
import { sourceIndex } from './scanner.mjs'
const identity = (id) => id
function diagnostics(source) {
  const out = []
  const positions = sourceIndex(source)
  const add = (id, message) =>
    out.push({
      message,
      line: id ? positions.lineOf(id) : 0,
      character: 1,
      file: 'diagram.c4',
      element: id,
    })
  return { out, positions, add }
}

/**
 * Readability problems: the CLI refuses a diagram that has any.
 * @param {object} model @param {string} source - the LikeC4 text, for positions.
 * @param {{nameOf?: (id: string) => string, format?: number}} [opts] - v2 prints titles, not ids.
 */
export function lint(model, source, opts = {}) {
  const nameOf = opts.nameOf ?? identity
  const v2 = opts.format === 2
  const { out, positions, add } = diagnostics(source)
  for (const id of model.order) {
    const e = model.elements[id]
    const label = nameOf(id)
    if (e.parent === null && e.children.length === 0 && !ROOT_LEAF_KINDS.has(e.kind))
      add(
        e.id,
        v2
          ? `\`${label}\` sits alone at the root: indent it under a group (only [person] and [external] may stay at the root).`
          : `\`${label}\` sits alone at the root: put it inside a schema group (only person/external may stay at the root).`,
      )
    if (e.title.length > RULES.title)
      add(
        e.id,
        `title of \`${label}\` is ${e.title.length} chars: at most ${RULES.title}. ` +
          (v2 ? 'Move the detail to a "description" or a key: value line.' : 'Move the detail to description or metadata.'),
      )
    if (e.description.length > RULES.description)
      add(
        e.id,
        `description of \`${label}\` is ${e.description.length} chars: at most ${RULES.description}. ` +
          'Long detail goes in metadata (shown on click).',
      )
    if (e.technology.length > RULES.technology)
      add(e.id, `technology of \`${label}\` is ${e.technology.length} chars: at most ${RULES.technology}.`)
  }
  for (const r of Object.values(model.relations)) {
    if (r.title.length > RULES.relation) {
      out.push({
        message:
          `label '${r.title.slice(0, 40)}…' (${nameOf(r.source)} -> ${nameOf(r.target)}) ` +
          `is ${r.title.length} chars: at most ${RULES.relation}.`,
        line: positions.relationLine(r),
        character: 1,
        file: 'diagram.c4',
      })
    }
  }
  return out
}

/**
 * Size targets: reported in the verdict, never a reason to refuse.
 * @param {object} model @param {any[]} views @param {string} source
 * @param {{nameOf?: (id: string) => string, format?: number, focus?: Record<string, {listed: string[], close: number}>}} [opts]
 */
export function advise(model, views, source, opts = {}) {
  const nameOf = opts.nameOf ?? identity
  const v2 = opts.format === 2
  const { out, add } = diagnostics(source)
  const els = model.order.map((id) => model.elements[id])
  const roots = els.filter((e) => e.parent === null)
  if (roots.length > RULES.roots) add(null, `${roots.length} top-level elements: target ${RULES.roots}. Group them into schemas.`)
  const deepest = (e) => Math.max(e.depth, ...e.children.map((id) => deepest(model.elements[id])))
  for (const e of els) {
    if (e.children.length > RULES.children)
      add(e.id, `\`${nameOf(e.id)}\` has ${e.children.length} children: target ${RULES.children}. Add an intermediate group by function.`)
    // Named once at the last allowed level, not once per deeper element.
    if (e.depth === RULES.depth && e.children.length)
      add(e.id, `\`${nameOf(e.id)}\` nests ${deepest(e)} levels deep: target ${RULES.depth}.`)
  }
  const focus = opts.focus ?? {}
  adviseFocus(focus, nameOf, out)
  for (const v of views) {
    if (focus[v.id]) continue
    const boxes = v.nodes.length
    if (boxes > RULES.viewNodes)
      add(
        null,
        v2
          ? `view \`${nameOf(v.id)}\` draws ${boxes} boxes: target ${RULES.viewNodes}. Split the group into sub-groups.`
          : `view \`${nameOf(v.id)}\` draws ${boxes} boxes: target ${RULES.viewNodes}. ` +
            'Do not write views that expand everything (`include *, x.*`); the viewer makes one view per group.',
      )
  }
  return out
}

/** Focus views answer one question each: a few elements, a few views. */
function adviseFocus(focus, nameOf, out) {
  const at = (close, message) => out.push({ message, line: close, character: 1, file: 'diagram.c4' })
  const entries = Object.entries(focus)
  if (entries.length > RULES.views)
    at(entries[0][1].close, `${entries.length} views: target ${RULES.views}. Delete the views whose question is settled.`)
  for (const [id, { listed, close }] of entries) {
    if (listed.length > RULES.viewNodes)
      at(close, `view \`${nameOf(id)}\` lists ${listed.length} elements: target ${RULES.viewNodes}. Split the question into two views.`)
    if (listed.length === 1)
      at(close, `view \`${nameOf(id)}\` lists a single element: give the user a link to it instead (render --focus).`)
  }
}
