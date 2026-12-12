// @ts-check
// Barycenter ordering and coordinate placement for the layered layout.
// Pure and deterministic: seeded by model order (id ascending, never object
// key order), so the result is stable across Node and browsers.

import { arrangeRows, SIBLING_GAP, ROW_GAP, FRAME } from './sizing.mjs'

const RANK_GAP = 110

/** Deterministic model order: id ascending (never object key order). */
export const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

/** Barycenter ordering: seeded by model order, 6 alternating sweeps. */
export function orderUnits(units, rank, graph) {
  const byRank = new Map()
  for (const u of units) {
    const r = rank.get(u.id) ?? 0
    if (!byRank.has(r)) byRank.set(r, [])
    byRank.get(r).push(u)
  }
  for (const list of byRank.values()) list.sort(byId)
  const pos = new Map()
  const setPos = () => {
    for (const list of byRank.values()) list.forEach((u, i) => pos.set(u.id, i))
  }
  setPos()
  const pred = new Map()
  const succ = new Map()
  for (const [a, set] of graph.adj) {
    if (!pred.has(a)) pred.set(a, [])
    for (const b of set) {
      pred.get(a).push(b)
      if (!succ.has(b)) succ.set(b, [])
      succ.get(b).push(a)
    }
  }
  const keys = [...byRank.keys()].sort((a, b) => a - b)
  for (let s = 0; s < 6; s++) {
    const order = s % 2 === 0 ? keys : [...keys].reverse()
    for (const r of order) {
      const list = byRank.get(r)
      const score = new Map()
      for (const u of list) {
        const neigh = (s % 2 === 0 ? pred.get(u.id) : succ.get(u.id)) ?? []
        let sum = 0
        let cnt = 0
        for (const v of neigh) {
          const p = pos.get(v)
          if (p != null) {
            sum += p
            cnt++
          }
        }
        score.set(u.id, cnt ? sum / cnt : (pos.get(u.id) ?? 0) + 1e6)
      }
      list.sort((a, b) => (score.get(a.id) ?? 0) - (score.get(b.id) ?? 0) || byId(a, b))
      list.forEach((u, i) => pos.set(u.id, i))
    }
  }
  const ordered = []
  for (const r of keys) ordered.push(...byRank.get(r))
  return ordered
}

/** Assign x (left-to-right within a rank) and y (by rank) to each unit. */
export function positionUnits(ordered, rank) {
  const byRank = new Map()
  for (const u of ordered) {
    const r = rank.get(u.id) ?? 0
    if (!byRank.has(r)) byRank.set(r, [])
    byRank.get(r).push(u)
  }
  const rows = [...byRank.keys()].sort((a, b) => a - b)
  const widthOf = new Map()
  let maxH = 0
  let y = 0
  for (const r of rows) {
    const list = byRank.get(r)
    let x = 0
    for (const u of list) {
      u._x = x
      u._y = y
      x += u._w + SIBLING_GAP
    }
    widthOf.set(r, x - SIBLING_GAP)
    maxH = Math.max(maxH, ...list.map((u) => u._h))
    y += maxH + RANK_GAP
  }
  let widest = 0
  for (const w of widthOf.values()) widest = Math.max(widest, w)
  for (const r of rows) {
    const offset = (widest - widthOf.get(r)) / 2
    for (const u of byRank.get(r)) u._x += offset
  }
}

/** Recursively place a group's children inside its box, ordered by barycenter. */
export function placeChildren(unit, byIdMap, childrenOf, boxes, edges) {
  let kids = (childrenOf.get(unit.id) ?? []).map((id) => byIdMap.get(id)).sort(byId)
  if (!kids.length) return
  kids = orderKids(kids, boxes, edges)
  const items = kids.map((k) => ({ k, w: k._w, h: k._h }))
  const rows = arrangeRows(items)
  let cx = unit._x + FRAME.left
  let cy = unit._y + FRAME.top
  for (const row of rows) {
    const rowH = Math.max(...row.map((b) => b.h))
    let x = cx
    for (const item of row) {
      const b = boxes.get(item.k.id)
      b.x = x
      b.y = cy
      b.placed = true
      item.k._x = x
      item.k._y = cy
      placeChildren(item.k, byIdMap, childrenOf, boxes, edges)
      x += item.w + SIBLING_GAP
    }
    cy += rowH + ROW_GAP
  }
}

/** Order `kids` by the mean x-center of their already-placed edge neighbours. */
function orderKids(kids, boxes, edges) {
  const neigh = new Map(kids.map((k) => [k.id, []]))
  for (const e of edges) {
    const push = (a, b) => {
      const list = neigh.get(a)
      if (list) list.push(b)
    }
    push(e.source, e.target)
    push(e.target, e.source)
  }
  const score = new Map()
  for (const k of kids) {
    let sum = 0
    let cnt = 0
    for (const nid of neigh.get(k.id) ?? []) {
      const b = boxes.get(nid)
      if (!b || !b.placed) continue
      sum += b.x + b.w / 2
      cnt++
    }
    score.set(k.id, cnt ? sum / cnt : Infinity)
  }
  return [...kids].sort((a, b) => {
    const sa = score.get(a.id)
    const sb = score.get(b.id)
    if (sa === Infinity && sb === Infinity) return byId(a, b)
    if (sa === Infinity) return 1
    if (sb === Infinity) return -1
    return sa - sb || byId(a, b)
  })
}
