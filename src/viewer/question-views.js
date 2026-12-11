// @ts-check
// Question views (`view:` blocks): which ones list an element, and what a view leaves out around it.
/**
 * @typedef {import('../core/types.js').Model} Model
 * @typedef {import('../core/types.js').View} View
 * @typedef {{view: string, title: string, type: string, description?: string}} Extra
 * @typedef {View & {focus?: string[]}} FocusView
 */

/**
 * The question views that list `id` itself (not through an ancestor or a descendant).
 * @param {{views: FocusView[], extras?: Extra[]} | null | undefined} result
 * @param {string} id
 * @returns {Extra[]}
 */
export function viewsListing(result, id) {
  if (!result) return []
  const byId = new Map(result.views.map((v) => [v.id, v]))
  return (result.extras ?? []).filter((x) => x.type === 'element' && !!byId.get(x.view)?.focus?.includes(id))
}

/**
 * Relations of a box drawn in `view` whose other end is drawn nowhere in it (neither as a box
 * nor inside a collapsed box). Context frames and elements absent from the view count nothing.
 * @param {Model} model
 * @param {View} view
 * @param {string} id
 */
export function outsideLinks(model, view, id) {
  const boxes = view.nodes.filter((n) => !n.children?.length).map((n) => n.id)
  if (!boxes.includes(id)) return 0
  const covers = (/** @type {string} */ box, /** @type {string} */ end) => end === box || end.startsWith(box + '.')
  let count = 0
  for (const r of Object.values(model.relations ?? {})) {
    const fromHere = covers(id, r.source)
    if (fromHere === covers(id, r.target)) continue
    const other = fromHere ? r.target : r.source
    if (!boxes.some((box) => covers(box, other))) count++
  }
  return count
}
