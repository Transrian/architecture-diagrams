// @ts-check
// Public entry for the layered layout: takes a computed view (no geometry) and
// a direction, and returns node boxes, routed edges and view bounds.
import { layoutView } from './sugiyama.mjs'
export { textWidth, leafWidth, labelWidth, LEAF_HEIGHT } from './text.mjs'

/**
 * Lay out one computed view.
 * @param {{nodes: any[], edges: any[]}} view - nodes with id/parent/children/title/description,
 *   edges with id/source/target/label.
 * @param {'TopBottom'|'LeftRight'|'BottomTop'|'RightLeft'} [direction]
 * @returns {{boxes: Map<string,{x:number,y:number,w:number,h:number}>, edges: any[], bounds: any}}
 */
export function layout(view, direction = 'TopBottom') {
  const { boxes, edges, bounds } = layoutView(view)
  if (direction === 'TopBottom') return { boxes, edges, bounds }
  return transform({ boxes, edges, bounds }, direction)
}

/** Transform a TopBottom result for LR/BT/RL. */
function transform({ boxes, edges, bounds }, direction) {
  const totalW = bounds.width
  const totalH = bounds.height
  const out = new Map()
  for (const [id, b] of boxes) out.set(id, mapBox(b, direction, totalW, totalH))
  const trEdges = edges.map((e) => ({ ...e, points: e.points.map((p) => mapPoint(p, direction, totalW, totalH)) }))
  return { boxes: out, edges: trEdges, bounds: mapBounds(bounds, direction) }
}

function mapBox(b, d, totalW, totalH) {
  if (d === 'LeftRight') return { x: b.y, y: b.x, w: b.h, h: b.w }
  if (d === 'BottomTop') return { x: b.x, y: totalH - b.y - b.h, w: b.w, h: b.h }
  // RightLeft: LeftRight rotated box, then mirrored horizontally.
  return { x: totalH - b.y - b.h, y: b.x, w: b.h, h: b.w }
}

function mapPoint(p, d, totalW, totalH) {
  if (d === 'LeftRight') return [p[1], p[0]]
  if (d === 'BottomTop') return [p[0], totalH - p[1]]
  return [totalH - p[1], p[0]]
}

function mapBounds(b, d) {
  if (d === 'LeftRight' || d === 'RightLeft') return { x: b.x, y: b.y, width: b.height, height: b.width }
  return { ...b }
}
