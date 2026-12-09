// @ts-check
// Common graph: every format parses into it, every serializer starts from it, and the
// scorer compares it with a case's reference (gold) graph.
// One source of truth: all the helpers are the skill's own src/core/graph.js (the bench
// imports them, never copies them). What the bench adds is only `graphErrors`, a
// structural check no parser performs.
import { indexGraph } from '../../src/core/graph.js'
export { emptyGraph, norm, words, splitPolarity, indexGraph, distance, makeResolver, idMaker } from '../../src/core/graph.js'

/** @typedef {import('../../src/core/graph.js').Graph} Graph */
/** @typedef {import('../../src/core/graph.js').Node} Node */
/** @typedef {import('../../src/core/graph.js').Edge} Edge */
/** @typedef {import('../../src/core/graph.js').Flow} Flow */
/** @typedef {import('../../src/core/graph.js').Dir} Dir */

/** Structural problems shared by every format (dangling references, parent cycles). */
export function graphErrors(graph) {
  const errors = []
  const { byId, edgeById, ancestors } = indexGraph(graph)
  for (const n of graph.nodes) {
    for (const p of n.parents) if (!byId.has(p)) errors.push(`"${n.title}": unknown parent ${p}`)
    if (ancestors(n.id).includes(n.id)) errors.push(`"${n.title}" contains itself`)
  }
  for (const e of graph.edges) {
    for (const end of [e.from, e.to]) {
      if (!byId.has(end) && !edgeById.has(end)) errors.push(`link ${e.from} -> ${e.to}: unknown endpoint ${end}`)
    }
  }
  return errors
}
