// @ts-check
// A pure, deterministic layered (Sugiyama-style) layout for compound graphs.
// Ranks top-level units by longest path, orders them by barycenter sweeps,
// assigns coordinates with compaction, recurses into groups, and routes edges
// as cubic Béziers clipped to node borders. Lays out top-to-bottom; the
// caller transforms for LR/BT/RL.

import { sizeLeaf, sizeGroup, arrangeRows } from './sizing.mjs'
import { labelWidth } from './text.mjs'
import { byId, orderUnits, positionUnits, placeChildren } from './ordering.mjs'

const REFINE = 1

/**
 * Lay out one computed view top-to-bottom.
 * @param {any} view - a computed view (no geometry): {nodes, edges}.
 * @returns {{boxes: Map<string, any>, edges: any[], bounds: any}}
 */
export function layoutView(view) {
  const nodes = view.nodes.map((n) => ({ ...n }))
  const edges = (view.edges ?? []).map((e) => ({ ...e }))
  nodes.sort(byId)
  const ekey = (e) => [e.source, e.target, e.id]
  edges.sort((a, b) => {
    for (let i = 0; i < 3; i++) {
      if (ekey(a)[i] !== ekey(b)[i]) return ekey(a)[i] < ekey(b)[i] ? -1 : 1
    }
    return 0
  })
  const byIdMap = new Map(nodes.map((n) => [n.id, n]))
  const childrenOf = new Map()
  for (const n of nodes)
    if (n.parent != null && byIdMap.has(n.parent)) {
      const list = childrenOf.get(n.parent)
      if (list) list.push(n.id)
      else childrenOf.set(n.parent, [n.id])
    }
  // A unit is a node whose parent is absent from the view (scoped views have a
  // virtual root: e.g. azure.prod shown without its parent azure).
  const units = nodes.filter((n) => n.parent == null || !byIdMap.has(n.parent))
  const size = sizeAll(units, byIdMap, childrenOf)
  for (const n of nodes) {
    const s = size.get(n.id)
    n._w = s.w
    n._h = s.h
  }
  const boxes = new Map(nodes.map((n) => [n.id, { x: 0, y: 0, w: n._w, h: n._h }]))
  const graph = unitGraphOf(nodes, edges, byIdMap)
  const ranks = assignRanks(units, graph)
  const ordered = orderUnits(units, ranks, graph)
  positionUnits(ordered, ranks)
  for (const u of ordered) {
    const b = boxes.get(u.id)
    b.x = u._x
    b.y = u._y
    b.placed = true
  }
  // Place, then refine: re-order each group's children by barycenter of their
  // neighbours' current positions and re-place, bottom-up, for a few sweeps.
  for (let iter = 0; iter < REFINE; iter++) for (const unit of units) placeChildren(unit, byIdMap, childrenOf, boxes, edges)
  normalize(boxes)
  for (const e of edges) {
    e.points = routeEdge(e, boxes)
    e.labelBBox = labelBox(e, boxes)
  }
  return { boxes, edges, bounds: computeBounds(boxes) }
}

/** Bottom-up sizing of every node; returns a Map of id -> {w,h}. */
function sizeAll(units, byIdMap, childrenOf) {
  const memo = new Map()
  const measure = (id) => {
    if (memo.has(id)) return memo.get(id)
    const n = byIdMap.get(id)
    const kids = (childrenOf.get(id) ?? []).map((k) => byIdMap.get(k))
    let box
    if (!kids.length) box = sizeLeaf(n)
    else {
      for (const k of kids) measure(k.id)
      box = sizeGroup(arrangeRows(kids.map((k) => memo.get(k.id))))
    }
    memo.set(id, box)
    return box
  }
  for (const u of units) measure(u.id)
  for (const n of byIdMap.values()) if (!memo.has(n.id)) memo.set(n.id, sizeLeaf(n))
  return memo
}

/** Map each node to its top-level unit and build the unit-level edge graph. */
function unitGraphOf(nodes, edges, byIdMap) {
  const top = new Map()
  for (const n of nodes) {
    let cur = n
    let guard = 0
    while (cur.parent != null && guard++ < 1000) {
      const p = byIdMap.get(cur.parent)
      if (!p) break
      cur = p
    }
    top.set(n.id, cur.id)
  }
  const unitSet = new Set(nodes.filter((n) => n.parent == null || !byIdMap.has(n.parent)).map((n) => n.id))
  const adj = new Map()
  for (const e of edges) {
    const a = top.get(e.source)
    const b = top.get(e.target)
    if (a === b || !unitSet.has(a) || !unitSet.has(b)) continue
    if (!adj.has(a)) adj.set(a, new Set())
    adj.get(a).add(b)
  }
  return { top, adj }
}

/** Longest-path ranking on the unit graph; cyclic nodes fall back to rank 0. */
function assignRanks(units, graph) {
  const indeg = new Map(units.map((u) => [u.id, 0]))
  for (const u of units) for (const t of graph.adj.get(u.id) ?? []) indeg.set(t, (indeg.get(t) ?? 0) + 1)
  const rank = new Map(units.map((u) => [u.id, 0]))
  const queue = units.filter((u) => (indeg.get(u.id) ?? 0) === 0)
  const byUnitId = new Map(units.map((u) => [u.id, u]))
  for (let head = 0; head < queue.length; head++) {
    const u = queue[head]
    if (!u) continue
    for (const t of graph.adj.get(u.id) ?? []) {
      const tu = byUnitId.get(t)
      if (!tu) continue
      rank.set(t, Math.max(rank.get(t) ?? 0, (rank.get(u.id) ?? 0) + 1))
      indeg.set(t, (indeg.get(t) ?? 1) - 1)
      if (indeg.get(t) === 0) queue.push(tu)
    }
  }
  return rank
}

/** Shift all boxes so the minimum corner is (0,0). */
function normalize(boxes) {
  let minX = Infinity
  let minY = Infinity
  for (const b of boxes.values()) {
    minX = Math.min(minX, b.x)
    minY = Math.min(minY, b.y)
  }
  for (const b of boxes.values()) {
    b.x -= minX
    b.y -= minY
  }
}

/** Cubic Bézier points (1 + 3) from source border to target border. */
function routeEdge(e, boxes) {
  const s = boxes.get(e.source)
  const t = boxes.get(e.target)
  if (!s || !t) return []
  const [x0, y0] = borderPoint(s, t)
  const [x1, y1] = borderPoint(t, s)
  const vertical = Math.abs(y1 - y0) >= Math.abs(x1 - x0)
  const bend = Math.max(24, Math.abs(vertical ? y1 - y0 : x1 - x0) / 2)
  const c1 = vertical ? [x0, y0 + (y1 > y0 ? bend : -bend)] : [x0 + (x1 > x0 ? bend : -bend), y0]
  const c2 = vertical ? [x1, y1 - (y1 > y0 ? bend : -bend)] : [x1 - (x1 > x0 ? bend : -bend), y1]
  return [
    [x0, y0],
    c1,
    c2,
    [x1, y1],
  ]
}

/** Point on `from`'s border facing `to` (vertical preferred, then horizontal). */
function borderPoint(from, to) {
  const cx = from.x + from.w / 2
  const cy = from.y + from.h / 2
  const tcx = to.x + to.w / 2
  const tcy = to.y + to.h / 2
  if (Math.abs(tcy - cy) >= Math.abs(tcx - cx)) return tcy >= cy ? [cx, from.y + from.h] : [cx, from.y]
  return tcx >= cx ? [from.x + from.w, cy] : [from.x, cy]
}

/** Edge label box near the midpoint of the path. */
function labelBox(e, boxes) {
  const label = e.label
  if (!label) return null
  const s = boxes.get(e.source)
  const t = boxes.get(e.target)
  if (!s || !t) return null
  const w = Math.max(40, Math.round(labelWidth(label) + 8))
  const h = 18
  const mx = (s.x + s.w / 2 + t.x + t.w / 2) / 2
  const my = (s.y + s.h / 2 + t.y + t.h / 2) / 2
  return { x: mx - w / 2, y: my - h / 2, width: w, height: h }
}

/** View bounds: the union of all node boxes. */
function computeBounds(boxes) {
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (const b of boxes.values()) {
    x0 = Math.min(x0, b.x)
    y0 = Math.min(y0, b.y)
    x1 = Math.max(x1, b.x + b.w)
    y1 = Math.max(y1, b.y + b.h)
  }
  if (!isFinite(x0)) return { x: 0, y: 0, width: 0, height: 0 }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }
}
