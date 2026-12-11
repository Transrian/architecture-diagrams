// @ts-check
// Page links: `page.html#view=<title>` opens a schema, flow or focus view; `#el=<path>` flies to an element
// and opens its details; both together open the view, then select the element in it. Names are the
// titles and `Group/Title` paths written in the diagram (generated ids also work), resolved like link
// endpoints. Shared by the CLI (`render --focus`) and the viewer (address bar, copy as view). Pure.
import { makeResolver, norm } from './graph.js'

/** @typedef {{view?: string, el?: string}} Target */
/** @typedef {{elements: Record<string, {id: string, title: string, parent: string | null}>, order: string[]}} ModelLike */
/** @typedef {{view: string, title: string}} ViewLike */

/** `#view=…&el=…` → its parts; anything else → {}. @param {string} hash @returns {Target} */
export function parseHash(hash) {
  const text = String(hash ?? '').replace(/^#/, '')
  if (!/(^|&)(view|el)=/.test(text)) return {}
  const params = new URLSearchParams(text)
  const out = /** @type {Target} */ ({})
  const view = params.get('view')?.trim()
  const el = params.get('el')?.trim()
  if (view) out.view = view
  if (el) out.el = el
  return out
}

/** The hash for a target, '' for none. @param {Target} target */
export function formatHash({ view, el } = {}) {
  const parts = []
  if (view) parts.push(`view=${encodeURIComponent(view)}`)
  if (el) parts.push(`el=${encodeURIComponent(el)}`)
  return parts.length ? `#${parts.join('&')}` : ''
}

const graphs = new WeakMap()

/** The model as a v2 graph (first parents only), for the shared resolver. @param {ModelLike} model */
function resolverOf(model) {
  let hit = graphs.get(model)
  if (!hit) {
    const nodes = model.order.map((id) => {
      const el = model.elements[id]
      return { id, title: el.title, parents: el.parent ? [el.parent] : [], tags: [], attrs: {}, line: 0 }
    })
    hit = makeResolver({ nodes, edges: [], flows: [], views: [] })
    graphs.set(model, hit)
  }
  return hit
}

/** An element by title, path or id. @param {ModelLike} model @param {string} ref
 * @returns {{id: string, guessed?: string} | {error: string}} */
export function findElement(model, ref) {
  if (Object.hasOwn(model.elements, ref)) return { id: ref }
  const found = resolverOf(model).resolve(ref)
  return 'id' in found && !Object.hasOwn(model.elements, found.id) ? { error: `"${ref}" does not name any element` } : found
}

/** The shortest name that resolves to `id` exactly: its title, or a path with as few groups as needed.
 * @param {ModelLike} model @param {string} id */
export function elementPath(model, id) {
  const resolver = resolverOf(model)
  const chain = []
  for (let cur = model.elements[id]; cur; cur = cur.parent ? model.elements[cur.parent] : undefined) chain.unshift(cur.title)
  for (let k = chain.length - 1; k >= 0; k--) {
    const name = chain.slice(k).join('/')
    const found = resolver.resolve(name)
    if ('id' in found && found.id === id && !found.guessed) return name
  }
  return chain.join('/')
}

/** A view by title (case/accent-insensitive) or id, among schemas and extras (flows, focus views).
 * @param {ViewLike[]} views @param {string} ref @returns {string | null} the view id */
export function findView(views, ref) {
  const exact = views.find((v) => v.view === ref)
  if (exact) return exact.view
  const key = norm(ref)
  const hits = views.filter((v) => norm(v.title) === key)
  return hits.length === 1 ? hits[0].view : null
}

/**
 * The hash that opens `ref`: a view title first, then an element. Used by `render --focus`.
 * @param {{model: ModelLike, schemas: ViewLike[], extras: ViewLike[]}} result @param {string} ref
 * @returns {{hash: string} | {error: string}}
 */
export function targetHash(result, ref) {
  const views = [...result.extras, ...result.schemas.filter((s) => s.view)]
  const view = findView(views, ref)
  if (view) return { hash: formatHash({ view: views.find((v) => v.view === view)?.title ?? view }) }
  const found = findElement(result.model, ref)
  if ('error' in found) return { error: `${found.error} (nor any view)` }
  return { hash: formatHash({ el: elementPath(result.model, found.id) }) }
}
