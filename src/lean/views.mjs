// @ts-check
// View computation: turn the staged memory of an element view (or the steps
// of a dynamic view) into the lean view contract: a node tree and edges,
// geometry-free. Node/edge shapes mirror LikeC4's computed views.
import { textOf } from '../core/shared.js'
import { findConnection, parentFqn } from './model.mjs'
import { computeMemory } from './stage.mjs'
import { ensureParentsFirst, orderView } from './toposort.mjs'

/** Default shape per kind, as declared by the engine prelude. */
const SHAPE_BY_KIND = { data: 'storage', doc: 'document', person: 'person' }

/** One node of the view tree (contract fields only; decorations added later). */
function nodeSource(m, id) {
  const el = m.elements.get(id)
  return {
    id,
    title: el.title,
    description: textOf(el.summary || el.description),
    shape: el.style.shape ?? SHAPE_BY_KIND[el.kind] ?? 'rectangle',
    kind: el.kind,
    technology: el.technology,
    tags: [...el.tags],
  }
}

/**
 * LikeC4 buildComputedNodes: each node hangs off its nearest visible ancestor;
 * level = parent level + 1. LikeC4 resolves parents through a depth-sorted
 * pass, which is the same as resolving against the full node set; the returned
 * map keeps the input order (memory-final for element views, actor order for
 * dynamic views) — that order is the base the full engine reorders from.
 * @param {any} m @param {string[]} ids
 */
function buildNodes(m, ids) {
  const present = new Set(ids)
  const parentOf = new Map()
  for (const id of ids) {
    let n = parentFqn(id)
    while (n && !present.has(n)) n = parentFqn(n)
    parentOf.set(id, n ?? null)
  }
  const levelOf = new Map()
  for (const id of ids) {
    if (levelOf.has(id)) continue
    const chain = []
    let p = id
    while (p && !levelOf.has(p)) {
      chain.push(p)
      p = parentOf.get(p)
    }
    let level = p ? levelOf.get(p) + 1 : 0
    for (let i = chain.length - 1; i >= 0; i--) {
      levelOf.set(chain[i], level)
      level++
    }
  }
  const nodes = new Map()
  for (const id of ids)
    nodes.set(id, {
      ...nodeSource(m, id),
      parent: parentOf.get(id),
      level: levelOf.get(id),
      children: [],
      inEdges: [],
      outEdges: [],
    })
  for (const id of ids) {
    const p = parentOf.get(id)
    if (p) nodes.get(p).children.push(id)
  }
  return nodes
}

/** Ancestor chain of a view node: [self, nearest, ..., root]. */
function chain(nodes, id) {
  const out = []
  for (let p = id; p; p = nodes.get(p).parent) out.push(p)
  return out
}

/**
 * LikeC4 linkNodesWithEdges: each edge joins its endpoints and the ancestor
 * frames between them and their common frame.
 */
function linkNodes(nodes, edges) {
  for (const e of edges) {
    const s = nodes.get(e.source), t = nodes.get(e.target)
    if (!s || !t) throw new Error(`view edge endpoint missing: ${e.source} -> ${e.target}`)
    const cs = chain(nodes, e.source), ct = new Set(chain(nodes, e.target))
    let common = null
    for (const id of cs)
      if (ct.has(id)) {
        common = id
        break
      }
    s.outEdges.push(e.id)
    t.inEdges.push(e.id)
    e.parent = common ?? null
    for (const id of cs.slice(1)) {
      if (id === common) break
      nodes.get(id).outEdges.push(e.id)
    }
    for (const id of chain(nodes, e.target).slice(1)) {
      if (id === common) break
      nodes.get(id).inEdges.push(e.id)
    }
  }
}

/** One relation's props that mergeProps considers. */
const PROPS = ['title', 'technology', 'kind', 'color', 'line', 'head', 'tail']

/**
 * LikeC4 mergePropsFromRelationships (subset: no description/navigateTo/tail
 * colors). `base` is the connection's sole direct relation — LikeC4 only
 * passes it when exactly one direct relation exists (its "first-if-single"
 * helper) — and its props override the merged ones. Merged title is the
 * single distinct title, else `[...]`.
 */
function mergeProps(rels, base) {
  const acc = { title: [], technology: [], kind: [], color: [], line: [], head: [], tags: [] }
  for (const r of rels) {
    for (const k of PROPS) if (r[k] && !acc[k].includes(r[k])) acc[k].push(r[k])
    for (const t of r.tags ?? []) acc.tags.push(t)
  }
  const single = (xs) => (xs.length === 1 ? xs[0] : undefined)
  const out = {
    title: single(acc.title) ?? (acc.title.length > 1 ? '[...]' : undefined),
    technology: single(acc.technology),
    kind: single(acc.kind),
    color: single(acc.color),
    line: single(acc.line),
    head: single(acc.head),
  }
  const tags = [...new Set(acc.tags)]
  if (tags.length) out.tags = tags
  if (base)
    for (const k of PROPS) if (base[k]) out[k] = base[k]
  if (out.title == null && out.technology) {
    out.title = `[${out.technology}]`
    delete out.technology
  }
  return out
}

/** LikeC4 `G`: the direct relation only when it is the sole one, else null. */
function directBase(source, target, rels) {
  const direct = rels.filter((r) => r.source === source && r.target === target)
  return direct.length === 1 ? direct[0] : null
}

/** LikeC4 toComputedEdges: one edge per surviving connection. */
function toComputedEdges(m, mem) {
  return mem.connections.map((c) => {
    const rels = [...c.relations]
    const props = mergeProps(rels, directBase(c.source, c.target, rels))
    return {
      id: c.id,
      source: c.source,
      target: c.target,
      label: props.title ?? null,
      relations: rels.map((r) => r.id),
      tags: props.tags ?? [],
      parent: c.boundary ?? null,
    }
  })
}

/**
 * One element (scoped, index, question or generated) view.
 * @param {any} m @param {any} view
 * @returns {{nodes: any[], edges: any[]}}
 */
export function computeElementView(m, view) {
  const scope = view.viewOf ? m.elements.get(view.viewOf) : null
  if (view.viewOf && !scope) throw new Error(`view '${view.id}' is scoped to unknown element '${view.viewOf}'`)
  const mem = computeMemory(m, scope?.id ?? null, view.rules)
  if (scope && mem.final.size === 0) mem.final = new Set([scope.id])
  const nodes = buildNodes(m, [...mem.final])
  const edges = toComputedEdges(m, mem)
  linkNodes(nodes, edges)
  // LikeC4 orders the computed view topologically before layout; the viewer
  // renders in array order, so the lean output applies the same ordering.
  const ordered = orderView([...nodes.values()], edges)
  return { nodes: ordered.nodes, edges: ordered.edges }
}

/** Dynamic view: actor nodes (all frames stay closed) plus one edge per step. */
export function computeDynamicView(m, view) {
  const actors = []
  for (const st of view.steps)
    for (const id of [st.source, st.target])
      if (!actors.includes(id)) {
        if (!m.elements.has(id)) throw new Error(`dynamic view step references unknown element '${id}'`)
        actors.push(id)
      }
  const nodes = buildNodes(m, actors)
  const edges = view.steps.map((st) => {
    // LikeC4 wires a step through the subtree connection, not just direct links.
    const conn = findConnection(m, st.source, st.target, 'directed')[0]
    const rels = conn ? [...conn.relations] : []
    const props = mergeProps(rels, directBase(st.source, st.target, rels))
    return {
      id: stepId(st),
      source: st.source,
      target: st.target,
      label: st.title || props.title || null,
      relations: rels.map((r) => r.id),
      tags: props.tags ?? [],
      parent: null,
    }
  })
  linkNodes(nodes, edges)
  // LikeC4's dynamic views keep step order for edges but anchor each node
  // after its parent frame (ensureParentsFirst over the actor order).
  return { nodes: ensureParentsFirst([...nodes.values()]), edges }
}

/** `step-NN`, or `step-NN:par.MM` for members of a parallel block. */
function stepId(st) {
  return 'step-' + String(st.index).padStart(2, '0') + (st.par ? ':par.' + String(st.par).padStart(2, '0') : '')
}
