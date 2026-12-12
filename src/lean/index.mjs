// @ts-check
// Lean engine entry: compact in-page computation for the architecture-diagrams
// skill. Parses the restricted LikeC4 subset, summarises the model and
// computes every view (element, dynamic, generated) with LikeC4 semantics,
// without the LikeC4 dependency. Geometry is not computed here.
import { prepare } from '../engine/source.mjs'
import { orient } from '../engine/vocabulary.mjs'
import { generateViews, unfoldFocus, decorate } from '../engine/views.mjs'
import { layout as layOut } from '../layout/dagre.mjs'
import { buildModel } from './model.mjs'
import { summarize } from './summary.mjs'
import { computeElementView, computeDynamicView } from './views.mjs'

let iconIndex = null

/** Replace the icon index used for model summaries (page shim injection). */
export function setIconIndex(index) {
  iconIndex = index ?? null
}

/** Model summary of one source (no view computation). @param {string} sourceText */
export function modelOf(sourceText) {
  const p = prepare(sourceText)
  if (p.errors.length) throw new Error(p.errors[0].message)
  return summarize(buildModel(p.likec4), iconIndex)
}

/**
 * Compute all views of one diagram source.
 * @param {string} sourceText
 * @param {{direction?: string, flowDirection?: string, expand?: string[]}} [options]
 *   direction is geometry-only (view computation is direction-invariant); the
 *   parser accepts `autoLayout` rules and the generated orientation text.
 * @returns {{errors: any[], problems: any[], advisories: any[], views: any[],
 *   schemas: any[], extras: any[], model: any, viewOfElement: Record<string, string>,
 *   notes: any[], format: number|null, names: Record<string, string>|null}}
 */
export function compute(sourceText, options = {}) {
  const p = prepare(sourceText)
  if (p.errors.length)
    return {
      errors: p.errors, problems: [], advisories: [], views: [], schemas: [],
      extras: [], model: null, viewOfElement: {}, notes: [],
      format: p.format, names: p.names,
    }
  const model = summarize(buildModel(p.likec4), iconIndex)
  const expand = new Set(options.expand ?? [])
  const gen = generateViews(model, expand, p.likec4)
  let full = unfoldFocus(p.likec4, p.focus ?? {}, model, expand) + gen.text
  if (options.direction || options.flowDirection) full = orient(full, options.direction, options.flowDirection)
  const views = buildAllViews(full, model)
  decorate(views, model, gen.viewOfElement, gen.generated, expand, p.focus ?? {})
  for (const v of views) applyLayout(v)
  const schemas =
    gen.schemas.length > 0 ? gen.schemas : views.some((v) => v.id === 'index') ? [{ view: 'index', element: null, title: '∗' }] : []
  return {
    errors: [],
    problems: [],
    advisories: [],
    views,
    schemas,
    extras: gen.extras,
    model,
    viewOfElement: gen.viewOfElement,
    notes: p.notes,
    format: p.format,
    names: p.names,
  }
}

/** Parse the full text (original + generated views) and compute each view. */
function buildAllViews(fullText) {
  const m = buildModel(fullText)
  const parsed = [...m.views]
  if (!parsed.some((v) => v.id === 'index'))
    parsed.push({
      id: 'index', type: 'element', viewOf: null, title: null, description: null,
      rules: [{ op: 'include', exprs: [{ kind: 'star' }] }],
    })
  // The full engine's diagrams() sorts views by id (src/engine/load.mjs); the
  // viewer renders in array order, so lean must match that order exactly.
  return parsed
    .map((v) => {
      const out = v.type === 'dynamic' ? computeDynamicView(m, v) : computeElementView(m, v)
      const title =
        v.title ??
        (v.id === 'index'
          ? 'Landscape view'
          : v.viewOf
            ? (m.elements.get(v.viewOf)?.title ?? null)
            : null)
      return {
        id: v.id,
        title,
        viewOf: v.viewOf ?? null,
        _type: v.type,
        direction: v.direction ?? null,
        nodes: out.nodes,
        edges: out.edges,
      }
    })
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

/**
 * The page's geometry: the same dagre layout the full engine runs
 * (src/layout/dagre.mjs), mapped onto the computed view — node boxes, edge
 * routes and view bounds. The full engine's extra `sequenceLayout` on dynamic
 * views is never read by the viewer, so this is the complete geometry contract.
 * @param {any} view
 */
function applyLayout(view) {
  const { boxes, edges: laid, bounds } = layOut({ nodes: view.nodes, edges: view.edges }, view.direction ?? 'TB')
  const laidById = new Map(laid.map((e) => [e.id, e]))
  for (const n of view.nodes) {
    const b = boxes.get(n.id)
    n.x = b.x
    n.y = b.y
    n.width = b.w
    n.height = b.h
    n.labelBBox = { x: b.x, y: b.y, width: b.w, height: b.h }
  }
  for (const e of view.edges) {
    const l = laidById.get(e.id)
    e.points = l ? l.points : []
    e.labelBBox = l ? l.labelBBox ?? null : null
  }
  view.bounds = bounds
}
