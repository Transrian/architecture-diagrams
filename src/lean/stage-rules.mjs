// @ts-check
// Rule dispatch for the lean element-view stages: one handler per expression
// shape, mirroring LikeC4's handler tables (wildcard, ref/selector, kind/tag,
// expanded, relation expressions).
import {
  findConnectionsBetween, findConnectionsWithin,
  isSameHierarchy, resolveAndInclude, resolveElements, resolveWildcard,
} from './model.mjs'

/**
 * Dispatch one expression on the stage (LikeC4 process_predicates).
 * Returns 'reset' when the expression replaces the memory (unscoped `exclude *`).
 */
export function applyRule(m, stage) {
  const { expr, mem } = stage
  const scope = mem.scope
  switch (expr.kind) {
    case 'star':
      if (stage.op !== 'include') {
        if (scope) stage.exclude([scope, ...m.elements.get(scope).descendantIds])
        else return 'reset'
      } else if (!scope) {
        const roots = m.roots
        if (!roots.length) break
        stage.addExplicit(roots)
        stage.addConnections(findConnectionsWithin(m, roots))
        stage.connectWithExisting(m, roots)
      } else applyScopedWildcard(m, stage, scope)
      break
    case 'ref':
    case 'children':
    case 'descendants':
    case 'tag':
      applyRef(m, stage)
      break
    case 'expanded': {
      const base = resolveElements(m, { kind: 'ref', ref: expr.ref })
      const id = base[0]
      if (stage.op === 'include' && id && m.elements.has(id)) {
        stage.addExplicit(id)
        stage.connectWithExisting(m, id)
        const wired = []
        for (const k of m.elements.get(id).children) {
          stage.addImplicit(k)
          if (stage.connectWithExisting(m, k)) wired.push(k)
        }
        stage.addConnections(findConnectionsWithin(m, wired))
      } else stage.exclude(base)
      break
    }
    case 'rel':
      applyRel(m, stage)
      break
  }
}

/** Scoped `include *`: the scope's children plus cross-connections with the context. */
function applyScopedWildcard(m, stage, scope) {
  const el = m.elements.get(scope)
  const kids = el.children
  let a = kids
  if (a.length === 0) {
    const cross = findConnectionsBetween(m, scope, el.siblingIds)
    if (cross.length === 0 && el.parent) stage.addExplicit(el.parent)
    a = [scope]
  }
  stage.addExplicit(scope)
  const ctx = new Set([...stage.mem.elements, ...el.descendingSiblingIds])
  for (const x of ctx) stage.addConnections(findConnectionsBetween(m, x, a, 'directed'))
  if (kids.length) {
    stage.addConnections(findConnectionsWithin(m, kids))
    stage.addExplicit(kids)
  }
  for (const x of a) stage.addConnections(findConnectionsBetween(m, x, [...ctx], 'directed'))
}

/** Plain element expressions: explicit + connect with the existing memory. */
function applyRef(m, stage) {
  const { expr } = stage
  const ids = resolveElements(m, expr)
  if (ids.length === 0 || !ids.every((id) => m.elements.has(id))) return
  if (stage.op === 'include') {
    stage.addExplicit(ids)
    stage.connectWithExisting(m, ids)
    stage.addConnections(findConnectionsWithin(m, ids))
  } else stage.exclude(ids)
}

/** Relation expressions `a -> b`, `a <-> b`, with star or fqn endpoints. */
function applyRel(m, stage) {
  const { expr, mem } = stage
  const resolve = (x) => (x.kind === 'star' ? null : resolveElements(m, x))
  const s = expr.source.kind === 'star' ? null : resolve(expr.source)
  const t = expr.target.kind === 'star' ? null : resolve(expr.target)
  const dir = expr.dir === 'both' ? 'both' : 'directed'
  const p = []
  if (s === null && t === null) {
    if (stage.op === 'include') p.push(...findConnectionsWithin(m, m.roots))
    else stage.excludeConnections([...mem.connections])
  } else if (s !== null && t === null) {
    if (stage.op === 'include') {
      const [ts, tsib] = resolveWildcard(m, expr.source, mem)
      for (const x of ts) p.push(...findConnectionsBetween(m, x, tsib, dir))
    } else excludeWitnessRels(m, stage, s, true, null, dir)
  } else if (s === null && t !== null) {
    if (stage.op === 'include') {
      const [ts, tsib] = resolveWildcard(m, expr.target, mem)
      for (const x of tsib) p.push(...findConnectionsBetween(m, x, ts, dir))
    } else excludeWitnessRels(m, stage, t, false, null, dir)
  } else {
    if (stage.op === 'include') {
      const rs = resolveAndInclude(m, expr.source, mem)
      const rt = resolveAndInclude(m, expr.target, mem)
      for (const x of rs) p.push(...findConnectionsBetween(m, x, rt, dir))
    } else excludeWitnessRels(m, stage, s, true, t, dir)
  }
  stage.addConnections(p)
}

/**
 * Exclude the witness relations of a relation expression (LikeC4 en.exclude):
 * `a -> *` (a-side relations), `* -> a` (a-side reverse), `a -> b` (the
 * connections' own witness relations); bidirectional adds both sides.
 */
function excludeWitnessRels(m, stage, ids, outgoing, other, dir) {
  const rels = new Set()
  const both = dir === 'both'
  const el = (id) => m.elements.get(id)
  if (other)
    for (const x of ids)
      for (const y of other) {
        if (x === y || isSameHierarchy(x, y)) continue
        const xe = el(x), ye = el(y)
        for (const r of xe.allOut) if (ye.allIn.has(r)) rels.add(r)
        if (both) for (const r of ye.allOut) if (xe.allIn.has(r)) rels.add(r)
      }
  else
    for (const id of ids) {
      const e = el(id)
      if (outgoing) for (const r of e.allOut) rels.add(r)
      else for (const r of e.allIn) rels.add(r)
      if (both) {
        if (outgoing) for (const r of e.allIn) rels.add(r)
        else for (const r of e.allOut) rels.add(r)
      }
    }
  stage.excludeRelations(stage.mem, rels)
}
