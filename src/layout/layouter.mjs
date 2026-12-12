// @ts-check
// The LikeC4 layouter used by the engine instead of the Graphviz one.
//
// LikeC4 computes each view's *structure* (nodes, edges, decorations) and then
// asks a layouter to position it. The default layouter shells out to Graphviz
// (a multi-megabyte WASM binary). This module swaps in a pure dagre-based
// layouter: it runs the dagre layout (./dagre.mjs) on the computed view, maps
// the geometry back onto LikeC4's computed nodes/edges with the library's own
// `applyCachedLayout`, and adds the sequence layout that dynamic (flow) views
// need. The view's direction comes from its `autoLayout.direction` rule.
//
// It is wired in by the engine (src/engine/load.mjs) through the language
// services' `likec4.Layouter` slot, so `instance.diagrams()` uses it and the
// Graphviz binary is never loaded.

import { layout } from './dagre.mjs'
import { applyCachedLayout, isDynamicView } from '@likec4/core'
import { calcSequenceLayout } from '@likec4/layouts/sequence'

const directionOf = (view) => view.autoLayout?.direction ?? 'TB'

/**
 * Run the dagre layout on one computed view and map the geometry onto it.
 *
 * Dagre returns its edges in an internal (source+target+id) order, but LikeC4's
 * downstream consumers take the view's own edge order: `calcSequenceLayout`
 * assigns sequence rows and subflow areas in diagram-edge order, and the
 * pre-merge Graphviz pipeline passed it the computed view's order. Map the
 * laid geometry back into the view's edge order so the sequence solver sees
 * the same input as before the layouter swap (its constraint set is only
 * satisfiable in that order: a role flip across steps is unsatisfiable when
 * the rows disagree with the flow's subflow order).
 */
function layOutView(view) {
  const { boxes, edges: laid, bounds } = layout({ nodes: view.nodes, edges: view.edges }, directionOf(view))
  const laidNodes = view.nodes.map((n) => {
    const b = boxes.get(n.id)
    return { id: n.id, x: b.x, y: b.y, width: b.w, height: b.h, labelBBox: { x: b.x, y: b.y, width: b.w, height: b.h } }
  })
  const laidById = new Map(laid.map((e) => [e.id, e]))
  const laidEdges = view.edges.map((e) => {
    const l = laidById.get(e.id)
    return { id: e.id, points: l.points, label: l.label ?? null, labelBBox: l.labelBBox ?? null }
  })
  const diagram = applyCachedLayout(view, { nodes: laidNodes, edges: laidEdges, bounds })
  if (isDynamicView(diagram)) Object.assign(diagram, { sequenceLayout: calcSequenceLayout(diagram) })
  return diagram
}

/**
 * A layouter with the shape LikeC4 expects (`.layout`, `.batchLayout`,
 * `.graphvizPort`, `.dispose`, `.changePort`). Only `layout`/`batchLayout` run.
 */
export function createLayouter() {
  const layouter = {
    get graphvizPort() {
      return { name: 'dagre', concurrency: 1 }
    },
    async layout(params) {
      const diagram = layOutView(params.view)
      return { diagram, dot: '' }
    },
    async batchLayout({ batch, onSuccess, onError }) {
      const out = []
      for (const task of batch) {
        try {
          const result = await layouter.layout(task)
          onSuccess?.(task, result)
          out.push(result)
        } catch (error) {
          if (onError) out.push(onError(task, error))
        }
      }
      return out
    },
    changePort() {},
    dispose() {},
  }
  return layouter
}
