// @ts-check
// StageFinal cleanup for LikeC4 element views: step1 drops redundant
// connection relations, step2 re-adds necessary intermediate elements,
// step3 drops single-child pass-through elements.
import {
  ascendingConns, byFqn, isAncestorFqn, isNested, intersectConn, mergeConnections,
} from './model.mjs'

const union = (...sets) => {
  const out = new Set()
  for (const s of sets) for (const x of s) out.add(x)
  return out
}
const diff = (a, b) => {
  const out = new Set(a)
  for (const x of b) out.delete(x)
  return out
}
const isDesc = (a, x) => isAncestorFqn(x, a)
/** A connection crosses x's boundary: one endpoint strictly inside x, the other outside. */
const isAnyInOutConn = (c, x) => isDesc(c.source, x) !== isDesc(c.target, x)
const isOutgoingRel = (rel, x) => isDesc(rel.source, x) && !isDesc(rel.target, x)
const isIncomingRel = (rel, x) => isDesc(rel.target, x) && !isDesc(rel.source, x)
const reverseConn = (c) => ({ ...c, source: c.target, target: c.source })
/** Relations of `c` with both ends exactly at c's endpoints. */
const directRels = (c) => new Set([...c.relations].filter((r) => r.source === c.source && r.target === c.target))

/** Deepest connection of `list` nested in `t`, or null. */
function deepestNested(list, t) {
  let n = t
  for (const x of list) if (x !== n && isNested(x, n)) n = x
  return n === t ? null : n
}

/**
 * LikeC4 findRedundantConnections (element views): the relations of each
 * connection that are implied by finer-grained connections.
 */
export function findRedundant(m, conns) {
  const list = mergeConnections(conns)
  const out = []
  for (let i = 0; i < list.length; i++) {
    const t = list[i]
    const nested = list.filter((x, j) => j !== i && isNested(x, t))
    let c = new Set()
    for (const x of nested) for (const r of x.relations) c.add(r)
    c = new Set([...t.relations].filter((r) => c.has(r)))
    if (nested.length > 0) for (const r of directRels(t)) c.add(r)
    if (deepestNested(list, reverseConn(t))) for (const r of directRels(t)) c.add(r)
    if (c.size < t.relations.size) {
      if (list.some((x) => isAnyInOutConn(x, t.source)))
        for (const r of t.relations) if (isOutgoingRel(r, t.source)) c.add(r)
      if (list.some((x) => isAnyInOutConn(x, t.target)))
        for (const r of t.relations) if (isIncomingRel(r, t.target)) c.add(r)
    }
    if (c.size > 0) out.push({ ...t, relations: c })
  }
  return out
}

/**
 * Subtract the given (reduced) connections, LikeC4's removeConnections.
 * @param {any} m @param {any[]} excluded
 */
export function removeConnections(m, excluded) {
  const map = new Map()
  for (const x of excluded) {
    const y = map.get(x.id)
    if (y) for (const r of x.relations) y.relations.add(r)
    else map.set(x.id, { ...x, relations: new Set(x.relations) })
  }
  const removed = new Set()
  m.connections = m.connections.flatMap((c) => {
    const x = map.get(c.id)
    if (!x) return [c]
    removed.add(c.source)
    removed.add(c.target)
    const d = new Set([...c.relations].filter((r) => !x.relations.has(r)))
    return d.size ? [{ ...c, relations: d }] : []
  })
  for (const c of m.connections) {
    removed.delete(c.source)
    removed.delete(c.target)
    if (c.boundary && m.elements.has(c.boundary)) removed.delete(c.boundary)
  }
  if (removed.size) {
    for (const x of [...removed]) if (m.explicits.has(x)) removed.delete(x)
    for (const x of removed) m.final.delete(x)
  }
  return m
}

/** Remove the given elements like a committed exclude stage. */
export function excludeElements(m, excl) {
  const direct = new Set()
  for (const id of excl) {
    const el = m.elements.get(id)
    for (const r of el.allOut) if (r.source === id) direct.add(r)
    for (const r of el.allIn) if (r.target === id) direct.add(r)
  }
  const conns = []
  for (const c of m.connections)
    if (direct.size && [...c.relations].some((r) => direct.has(r)))
      conns.push({ ...c, relations: new Set([...c.relations].filter((r) => !direct.has(r))) })
  for (const c of m.connections)
    if (excl.has(c.source) || excl.has(c.target)) {
      conns.push(c)
      for (const x of ascendingConns(m.connections, c)) conns.push(intersectConn(x, c))
    }
  const out = removeConnections(m, conns.filter((c) => c.relations.size > 0))
  for (const id of excl) {
    out.elements.delete(id)
    out.explicits.delete(id)
    out.final.delete(id)
  }
  return out
}

/** treeFromMemoryState: roots/children/hasInOut over the final set. */
function treeOf(mem) {
  const els = [...mem.final]
  const root = new Set(els)
  const children = new Map()
  for (let i = 0; i < els.length; i++) {
    const kids = []
    for (let j = i + 1; j < els.length; j++) {
      const y = els[j]
      if (!isAncestorFqn(els[i], y)) continue
      root.delete(y)
      if (kids.some((p) => isAncestorFqn(p, y))) continue
      kids.push(y)
    }
    children.set(els[i], kids)
  }
  const hasInOut = (x) => mem.connections.some((c) => isAnyInOutConn(c, x))
  return { root, children, hasInOut }
}

/** LikeC4 StageFinal: step1 clean connections, step2 implicits, step3 boundaries. */
export function stageFinal(m, orig) {
  let mem = step1(m, orig)
  mem = step2(m, mem)
  return step3(m, mem)
}

function step1(m, mem) {
  if (mem.connections.length < 2) return mem
  const t = findRedundant(m, mem.connections)
  if (t.length === 0) return mem
  return removeConnections(mem, t)
}

/** Re-add elements with >=2 final children, or 1 final child with a final sibling. */
function step2(m, mem) {
  const all = new Set(mem.elements)
  const n = new Set(union(mem.final, mem.explicits))
  const snapshot = new Set(n)
  const isFin = (x) => {
    for (const y of snapshot) if (x === y || isAncestorFqn(x, y)) return true
    return false
  }
  for (const x of [...diff(all, snapshot)].sort(byFqn)) {
    const el = m.elements.get(x)
    const count = el.children.filter(isFin).length
    if (count >= 2 || (count === 1 && el.siblingIds.some(isFin))) n.add(x)
  }
  mem.final = n
  return mem
}

function step3(m, mem) {
  const boundaries = new Set()
  for (const c of mem.connections)
    if (c.boundary && c.boundary !== c.source && c.boundary !== c.target) boundaries.add(c.boundary)
  const tree = treeOf(mem)
  const excl = new Set()
  const roots = [...tree.root]
  if (roots.length === 1 && !mem.explicits.has(roots[0])) excl.add(roots[0])
  for (const x of mem.final) {
    const kids = tree.children.get(x) ?? []
    if (kids.length !== 1) continue
    if (
      !tree.hasInOut(kids[0]) &&
      !boundaries.has(x) &&
      !mem.explicits.has(x) &&
      !tree.hasInOut(x) &&
      !tree.root.has(x)
    )
      excl.add(x)
  }
  return excl.size ? excludeElements(m, excl) : mem
}
