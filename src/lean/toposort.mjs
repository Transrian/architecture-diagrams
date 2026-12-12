// @ts-check
// Display order of a computed element view: a lean port of LikeC4's
// topologicalSort (compute-view chunk), which the full engine applies after
// node/edge computation. The viewer renders in array order, so the lean
// output must match the full engine's order exactly: Kahn topological order
// over a cycle-guarded frame DAG, stably merged with the memory-final order,
// parents re-anchored first, children arrays recomputed in the final order,
// and leaf-edges (both endpoints childless) before the other edges.

/** Kahn topological order: FIFO queue, neighbours in edge insertion order. */
function topoOrder(g) {
  const indeg = new Map()
  for (const id of g.nodes.keys()) indeg.set(id, 0)
  for (const u of g.nodes.keys()) for (const v of g.nodes.get(u).out) indeg.set(v, indeg.get(v) + 1)
  const queue = [...g.nodes.keys()].filter((id) => indeg.get(id) === 0)
  const out = []
  while (queue.length) {
    const u = queue.shift()
    out.push(u)
    for (const v of g.nodes.get(u).out) {
      const n = indeg.get(v) - 1
      indeg.set(v, n)
      if (n === 0) queue.push(v)
    }
  }
  return out
}

/**
 * Directed graph with the cycle guard graphology-dag's willCreateCycle uses:
 * one edge per pair, an edge is refused when it self-loops or completes a
 * cycle (directly or through a path back to its source).
 */
class FrameGraph {
  constructor() {
    this.nodes = new Map()
  }
  addNode(id) {
    if (!this.nodes.has(id)) this.nodes.set(id, { out: [] })
  }
  hasNode(id) {
    return this.nodes.has(id)
  }
  hasEdge(u, v) {
    return this.nodes.get(u).out.includes(v)
  }
  willCycle(u, v) {
    if (u === v) return true
    if (!this.hasNode(u) || this.hasEdge(u, v)) return false
    if (this.hasEdge(v, u)) return true
    const stack = [...this.nodes.get(v).out]
    while (stack.length) {
      const x = stack.pop()
      if (x === u) return true
      for (const y of this.nodes.get(x).out) stack.push(y)
    }
    return false
  }
  addEdge(u, v) {
    this.addNode(u)
    this.addNode(v)
    // graphology's mergeDirectedEdge is a no-op when the pair exists.
    if (!this.hasEdge(u, v) && !this.willCycle(u, v)) this.nodes.get(u).out.push(v)
  }
}

/** Ancestor chain above `node`: [parent, ..., root], as node objects. */
function ancestors(node, byId) {
  const out = []
  for (let p = node.parent; p; p = byId.get(p).parent) out.push(byId.get(p))
  return out
}

/** LikeC4 ensureParentsFirst: each node follows its still-unplaced parent chain. */
export function ensureParentsFirst(nodes) {
  const out = []
  const rest = [...nodes]
  for (;;) {
    const x = rest.shift()
    if (!x) break
    let p = x.parent
    const prep = []
    while (p) {
      const i = rest.findIndex((n) => n.id === p)
      if (i < 0) break
      const [n] = rest.splice(i, 1)
      prep.unshift(n)
      p = n.parent
    }
    out.push(...prep, x)
  }
  return out
}

/** LikeC4 updateChildren: children arrays follow the final node order. */
function updateChildren(nodes) {
  for (const n of nodes)
    if (n.children.length > 0) n.children = nodes.filter((m) => m.parent === n.id).map((m) => m.id)
  return nodes
}

/**
 * Reorder one element view's nodes and edges like LikeC4's topologicalSort:
 * `nodes` is the view tree in memory-final order (parent pointers set),
 * `edges` in memory connection order (parent set, in/out edge ids linked).
 * @param {any[]} nodes @param {any[]} edges
 */
export function orderView(nodes, edges) {
  const base = ensureParentsFirst(nodes)
  if (base.length < 2 || edges.length === 0) return { nodes: base, edges: [...edges] }
  const byId = new Map(base.map((n) => [n.id, n]))
  const g = new FrameGraph()
  const added = []
  const isLeaf = (e) => byId.get(e.source).children.length === 0 && byId.get(e.target).children.length === 0
  const leafEdges = edges.filter(isLeaf)
  for (const e of leafEdges) {
    added.push(e)
    const s = byId.get(e.source), t = byId.get(e.target)
    g.addEdge(s.id, t.id)
    if (t.parent && t.parent !== e.parent)
      for (const a of ancestors(t, byId))
        if (a.inEdges.includes(e.id)) {
          g.addEdge(s.id, a.id)
          g.addEdge(a.id, t.id)
        }
    if (s.parent) {
      g.addEdge(s.parent, s.id)
      if (t.parent && t.parent !== s.parent) g.addEdge(s.parent, t.parent)
    }
  }
  for (const e of edges.filter((x) => !isLeaf(x))) {
    added.push(e)
    g.addEdge(e.source, e.target)
  }
  const order = topoOrder(g)
  let placed = []
  const rest = base.slice()
  for (const id of order) {
    const i = rest.findIndex((n) => n.id === id)
    if (i >= 0) placed.push(...rest.splice(i, 1))
  }
  if (rest.length && placed.length)
    placed = placed.flatMap((node) => {
      if (!rest.length) return node
      const before = base.slice(0, base.indexOf(node)).filter((n) => rest.includes(n))
      if (!before.length) return node
      for (const n of before) {
        const j = rest.findIndex((m) => m === n)
        if (j >= 0) rest.splice(j, 1)
      }
      return [...before, node]
    })
  placed.push(...rest)
  return { nodes: updateChildren(ensureParentsFirst(placed)), edges: added }
}
