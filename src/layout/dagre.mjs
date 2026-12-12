// @ts-check
// The layered layout for architecture-diagrams, backed by @dagrejs/dagre.
//
// Dagre is a deterministic layered (Sugiyama-style) layout engine with real
// compound-graph support (parents contain their children) and crossing
// reduction. Nodes and edges are added in model order (id ascending, never
// object key order) and dagre runs with a fixed ranker, so the output is
// stable across Node and the browser. Each direction is a true re-layout
// (dagre rankdir), not a coordinate transform, so LR/RL get their own flat
// geometry.
//
// Leaves carry explicit sizes (calibrated in ./sizing.mjs); each group is left
// to dagre to auto-expand so it contains its children (guarantees the
// "children strictly inside parent" bar). Edges are cubic Béziers clipped to
// node borders, with the label box placed at the path midpoint.

import { layout as dagreLayout, Graph } from '@dagrejs/dagre'
import { sizeLeaf, SIBLING_GAP, ROW_GAP, FRAME } from './sizing.mjs'
import { labelWidth } from './text.mjs'

const RANK_SEP = 110
const RANKER = 'network-simplex'
const MAX_ROW_WIDTH = 1280
const DIRS = { TopBottom: 'TB', LeftRight: 'LR', BottomTop: 'BT', RightLeft: 'RL', TB: 'TB', LR: 'LR', BT: 'BT', RL: 'RL' }

/** Deterministic model order: id ascending (never object key order). */
const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

/**
 * Lay out one computed view with dagre.
 * @param {{nodes: any[], edges: any[]}} view
 * @param {'TopBottom'|'LeftRight'|'BottomTop'|'RightLeft'} [direction]
 * @returns {{boxes: Map<string,{x:number,y:number,w:number,h:number}>, edges: any[], bounds: any}}
 */
export function layout(view, direction = 'TopBottom') {
  const nodes = view.nodes.map((n) => ({ ...n })).sort(byId)
  const edges = (view.edges ?? []).slice().sort((a, b) => (a.source + a.target + a.id) < (b.source + b.target + b.id) ? -1 : 1)
  const byIdMap = new Map(nodes.map((n) => [n.id, n]))
  const childrenOf = new Map()
  for (const n of nodes)
    if (n.parent != null && byIdMap.has(n.parent)) {
      const list = childrenOf.get(n.parent)
      if (list) list.push(n.id)
      else childrenOf.set(n.parent, [n.id])
    }
  const size = sizeAll(nodes, byIdMap, childrenOf)
  // Dagre's ranker cannot rank cluster (group) nodes, so an edge whose endpoint is
  // a group throws. Redirect each endpoint to a leaf descendant (a rankable anchor
  // inside the group); the group still auto-expands to contain its children.
  const anchors = new Map()
  for (const e of edges) {
    const s = leafAnchor(e.source, byIdMap, childrenOf)
    const t = leafAnchor(e.target, byIdMap, childrenOf)
    anchors.set(e.id, s !== t ? [s, t] : null)
  }
  const g = new Graph({ compound: true, multigraph: true }).setGraph({
    rankdir: DIRS[direction] ?? 'TB',
    ranksep: RANK_SEP,
    nodesep: SIBLING_GAP,
    edgesep: 12,
    ranker: RANKER,
    compound: true,
    marginx: 0,
    marginy: 0,
  })
  for (const n of nodes) {
    const isGroup = (childrenOf.get(n.id) ?? []).length > 0
    g.setNode(n.id, isGroup ? {} : { width: size.get(n.id).w, height: size.get(n.id).h })
  }
  for (const n of nodes) {
    const p = parentOf(n.id, byIdMap)
    if (p) g.setParent(n.id, p)
  }
  for (const e of edges) {
    const a = anchors.get(e.id)
    if (a) g.setEdge(a[0], a[1], { width: 0, height: 0 })
  }
  dagreLayout(g)
  const boxes = new Map()
  for (const n of nodes) {
    const dn = g.node(n.id)
    const b = { x: Math.round(dn.x - dn.width / 2), y: Math.round(dn.y - dn.height / 2), w: dn.width, h: dn.height }
    boxes.set(n.id, b)
  }
  const laid = edges.map((e) => {
    const a = anchors.get(e.id)
    const de = a ? g.edge(a[0], a[1]) : null
    const pts = (de?.points ?? []).map((p) => [Math.round(p.x), Math.round(p.y)])
    return { ...e, points: pts }
  })
  placeLabels(laid, boxes)
  return { boxes, edges: laid, bounds: computeBounds(boxes) }
}

/** A rankable endpoint for an edge: the node itself if a leaf, else its first leaf descendant. */
function leafAnchor(id, byIdMap, childrenOf) {
  let cur = id
  let guard = 0
  while ((childrenOf.get(cur) ?? []).length > 0 && guard++ < 1000) cur = childrenOf.get(cur)[0]
  return byIdMap.has(cur) ? cur : id
}

/**
 * Deterministic edge-label placement. Each label is set at the first slot along the
 * edge (midpoint, then nearer the endpoints) and above/below the line that is free of
 * every node box and every already-placed label. Edges are processed in id order, so
 * the result is stable (no timers, no randomness, no map-order dependence). Falls back
 * to the midpoint if no slot is free.
 */
function placeLabels(laid, boxes) {
  const placed = []
  for (const e of laid) {
    const s = boxes.get(e.source)
    const t = boxes.get(e.target)
    if (!e.label || !s || !t) {
      e.labelBBox = null
      continue
    }
    const w = Math.max(40, Math.round(labelWidth(e.label) + 8))
    const h = 18
    const sx = s.x + s.w / 2, sy = s.y + s.h / 2
    const tx = t.x + t.w / 2, ty = t.y + t.h / 2
    const len = Math.hypot(tx - sx, ty - sy) || 1
    const nx = -(ty - sy) / len, ny = (tx - sx) / len
    let best = null
    for (const tt of [0.5, 0.35, 0.65, 0.2, 0.8, 0.25, 0.75]) {
      const px = sx + (tx - sx) * tt, py = sy + (ty - sy) * tt
      // Offsets far enough to clear a 135px node box; on-line first, then escaping.
      for (const off of [0, h / 2, -h / 2, h, -h, 40, -40, 70, -70, 100, -100, 130, -130, 160, -160]) {
        const box = { x: px + nx * off - w / 2, y: py + ny * off - h / 2, w, h }
        if (isFree(box, boxes, placed)) {
          best = box
          break
        }
      }
      if (best) break
    }
    const b = best ?? { x: sx + (tx - sx) * 0.5 - w / 2, y: sy + (ty - sy) * 0.5 - h / 2, w, h }
    placed.push(b)
    e.labelBBox = { x: Math.round(b.x), y: Math.round(b.y), width: b.w, height: b.h }
  }
}

/** True if a label box overlaps no node box and no already-placed label box. */
function isFree(box, boxes, placed) {
  for (const n of boxes.values()) if (intersect(box, n)) return false
  for (const p of placed) if (intersect(box, p)) return false
  return true
}

function intersect(a, b) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
}

/** Bottom-up sizing: leaves via sizeLeaf, groups as the frame around row-packed children. */
function sizeAll(nodes, byIdMap, childrenOf) {
  const memo = new Map()
  const measure = (id) => {
    if (memo.has(id)) return memo.get(id)
    const n = byIdMap.get(id)
    const kids = (childrenOf.get(id) ?? []).map((k) => byIdMap.get(k))
    let box
    if (!kids.length) box = sizeLeaf(n)
    else {
      for (const k of kids) measure(k.id)
      let w = 0
      let h = 0
      let rowW = 0
      let rowH = 0
      for (const b of kids.map((k) => memo.get(k.id))) {
        const add = rowW ? b.w + SIBLING_GAP : b.w
        if (rowW && rowW + add > MAX_ROW_WIDTH) {
          w = Math.max(w, rowW)
          h += rowH + ROW_GAP
          rowW = 0
          rowH = 0
        }
        rowW += add
        rowH = Math.max(rowH, b.h)
      }
      if (rowW) {
        w = Math.max(w, rowW)
        h += rowH
      }
      box = { w: w + FRAME.left + FRAME.right, h: h + FRAME.top + FRAME.bottom }
    }
    memo.set(id, box)
    return memo.get(id)
  }
  for (const n of nodes) measure(n.id)
  return memo
}

/** The node's direct parent when it is present in the view (a virtual root has none). */
function parentOf(id, byIdMap) {
  const p = byIdMap.get(id)?.parent
  return p != null && byIdMap.has(p) ? p : null
}

/** The bounding box of every node. */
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
