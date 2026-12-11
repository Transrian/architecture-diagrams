// @ts-check
// What a page link opens and what the page can share, pure: the target of a `#view=…&el=…` hash in
// a computed result, the hash describing what is shown, and a trace written as a `view:` block the
// human pastes to their agent. Names resolve through core/links.js, exactly like `render --focus`.
import { findElement, findView, elementPath, formatHash } from '../core/links.js'
import { quoteTitle } from '../core/outline-write.js'
import { norm } from '../core/graph.js'

/** @typedef {import('../core/links.js').Target} Target */
/** @typedef {import('../core/links.js').ModelLike} ModelLike */
/** @typedef {{view: string, title: string, type?: string}} ViewLike */
/** @typedef {{model: ModelLike | null, schemas?: ViewLike[], extras?: ViewLike[]}} ResultLike */
/** @typedef {{what: 'view' | 'el', name: string, ambiguous: boolean}} Missing */
/** @typedef {{view?: {id: string, extra: boolean}, el?: string, missing: Missing[]}} Resolved */

/** Views a link can name: flows and focus views first (as `render --focus`), then the schemas. @param {ResultLike} result */
function linkViews(result) {
  return [...(result.extras ?? []), ...(result.schemas ?? []).filter((s) => s.view)]
}

/**
 * What `target` opens in `result`; names it cannot resolve are reported, the rest still opens.
 * @param {ResultLike} result @param {Target} target @returns {Resolved}
 */
export function resolveLink(result, target) {
  /** @type {Resolved} */
  const out = { missing: [] }
  if (target.view) {
    const id = findView(linkViews(result), target.view)
    if (id) out.view = { id, extra: (result.extras ?? []).some((x) => x.view === id) }
    else out.missing.push({ what: 'view', name: target.view, ambiguous: ambiguousView(result, target.view) })
  }
  if (target.el && result.model) {
    const found = findElement(result.model, target.el)
    if ('id' in found) out.el = found.id
    else out.missing.push({ what: 'el', name: target.el, ambiguous: /ambiguous/.test(found.error) })
  }
  return out
}

/** @param {ResultLike} result @param {string} ref */
function ambiguousView(result, ref) {
  return linkViews(result).filter((v) => norm(v.title) === norm(ref)).length > 1
}

/**
 * The hash for what is shown: the open flow or focus view (by title) and the selected element.
 * Schemas are left out: the element already says where to look.
 * @param {ResultLike | null} result @param {{flowView?: string | null, selectedId?: string | null}} shown
 */
export function shownHash(result, { flowView, selectedId }) {
  if (!result?.model) return ''
  const view = flowView ? ((result.extras ?? []).find((x) => x.view === flowView)?.title ?? flowView) : undefined
  const el = selectedId && Object.hasOwn(result.model.elements, selectedId) ? elementPath(result.model, selectedId) : undefined
  return formatHash({ view, el })
}

/**
 * The elements of a trace in view order: the seed first, then by trace depth, then in model order.
 * Descendants of a group seed are left out: listing the group already draws them.
 * @param {ModelLike} model @param {Record<string, number>} depths @param {string} seed @returns {string[]}
 */
export function traceViewIds(model, depths, seed) {
  const rank = new Map(model.order.map((id, i) => [id, i]))
  return Object.keys(depths)
    .filter((id) => id === seed || !id.startsWith(seed + '.'))
    .filter((id) => Object.hasOwn(model.elements, id))
    .sort((a, b) => (a === seed ? -1 : b === seed ? 1 : depths[a] - depths[b] || (rank.get(a) ?? 0) - (rank.get(b) ?? 0)))
}

/**
 * A ready-to-paste `view:` block listing `ids` under `title`.
 * @param {ModelLike} model @param {string[]} ids @param {string} title
 */
export function viewBlock(model, ids, title) {
  // A trailing quoted part would read as the view's question: keep the title plain.
  const header = `view: ${title.replace(/"/g, "'").replace(/\s+/g, ' ').trim()}`
  return [header, ...ids.map((id) => `  ${quoteTitle(elementPath(model, id))}`)].join('\n') + '\n'
}
