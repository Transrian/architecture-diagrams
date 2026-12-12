// @ts-check
// Internal model of the lean engine: explicit elements and relations with the
// traversal and connection primitives the LikeC4 element-view algorithm uses
// (ancestors, siblings, subtree relations, findConnection trio, wildcards).
import { hashId } from '../core/translate-ids.js'
import { parseDiagram } from './parse.mjs'

// LikeC4's MergedSpecification infers the technology from a built-in icon
// when the element declares none (inferTechnologyFromIcon is on by default):
// only aws:/azure:/gcp:/tech: prefixed icons derive a title-cased name.
const iconTechPrefix = /^(aws|azure|gcp|tech):(.+)$/
export function deriveTechnologyFromIcon(icon) {
  if (!icon) return null
  const m = iconTechPrefix.exec(icon)
  if (!m) return null
  return m[2].replace(/-icon$/, '').split('-').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')
}

/** Strict fqn ancestry. */
export const isAncestorFqn = (a, b) => b.startsWith(a + '.')
export const isSameHierarchy = (a, b) => a === b || isAncestorFqn(a, b) || isAncestorFqn(b, a)
export const parentFqn = (id) => (id.includes('.') ? id.slice(0, id.lastIndexOf('.')) : null)

/** Shared fqn prefix of two ids, or null. The prefix of two model elements is always an element. */
export function commonFqn(a, b) {
  const pa = a.split('.'), pb = b.split('.')
  let i = 0
  while (i < pa.length && i < pb.length && pa[i] === pb[i]) i++
  return i === 0 ? null : pa.slice(0, i).join('.')
}

/** Numeric-aware fqn comparison: parents before children, natural part order. */
export function byFqn(a, b) {
  const pa = a.split('.'), pb = b.split('.')
  for (let i = 0; i < Math.min(pa.length, pb.length); i++) {
    if (pa[i] === pb[i]) continue
    const na = Number(pa[i]), nb = Number(pb[i])
    if (Number.isInteger(na) && Number.isInteger(nb)) return na - nb
    return pa[i] < pb[i] ? -1 : 1
  }
  return pa.length - pb.length
}

/**
 * Resolve a relation endpoint (LikeC4 scope resolution): the innermost scope
 * wins, then each outer scope, then the global fqn.
 * @param {string} ref @param {string|null} scope @param {Set<string>} ids
 */
function resolveEndpoint(ref, scope, ids) {
  for (let s = scope; s; s = parentFqn(s)) if (ids.has(s + '.' + ref)) return s + '.' + ref
  if (ids.has(ref)) return ref
  throw new Error(`no visible element '${ref}'`)
}

/**
 * Parse a diagram source and precompute the traversal sets.
 * @param {string} source
 * @returns {{elements: Map<string, any>, list: any[], relations: any[], views: any[], roots: string[]}}
 */
export function buildModel(source) {
  const { elements, relations, views } = parseDiagram(source)
  const byId = new Map()
  for (const el of elements) byId.set(el.id, el)
  for (const el of elements) {
    el.parent = parentFqn(el.id)
    el.children = []
    if (!el.technology) el.technology = deriveTechnologyFromIcon(el.icon ?? el.style?.icon) ?? ''
  }
  for (const el of elements) if (el.parent && byId.has(el.parent)) byId.get(el.parent).children.push(el.id)
  const allDesc = (id, out = []) => {
    for (const c of byId.get(id).children) {
      allDesc(c, out)
      out.push(c)
    }
    return out
  }
  const roots = elements.map((e) => e.id).filter((id) => !byId.get(id).parent)
  const siblingsOf = (id) => {
    const el = byId.get(id)
    const all = el.parent ? byId.get(el.parent).children : roots
    return all.filter((x) => x !== id)
  }
  for (const el of elements) {
    el.ancestorIds = []
    for (let p = el.parent; p; p = byId.get(p).parent) el.ancestorIds.push(p)
    el.descendantIds = allDesc(el.id)
  }
  for (const el of elements) el.siblingIds = siblingsOf(el.id)
  for (const el of elements) {
    // LikeC4: ascendingSiblings = siblings, then each ancestor's (parent first).
    el.ascendingSiblingIds = [...el.siblingIds, ...el.ancestorIds.flatMap((a) => byId.get(a).siblingIds)]
    el.descendingSiblingIds = [...[...el.ancestorIds].reverse().flatMap((a) => byId.get(a).siblingIds), ...el.siblingIds]
    el.allOut = new Set()
    el.allIn = new Set()
  }
  const ids = new Set(byId.keys())
  const rels = relations.map((r, i) => {
    const source = resolveEndpoint(r.source, r.scope, ids)
    const target = resolveEndpoint(r.target, r.scope, ids)
    return {
      id: 'r' + String(i + 1).padStart(3, '0'),
      source,
      target,
      kind: r.kind,
      title: r.title,
      technology: r.technology ?? '',
      description: r.description ?? '',
      tags: r.tags,
      metadata: r.metadata,
    }
  })
  for (const r of rels) {
    // Group-level sets: the relation reaches every ancestor of each endpoint.
    for (let id = r.source; id; id = byId.get(id).parent) byId.get(id).allOut.add(r)
    for (let id = r.target; id; id = byId.get(id).parent) byId.get(id).allIn.add(r)
  }
  // Document order (declaration line) for summaries; parse order is children-first.
  const list = [...elements].sort((a, b) => a.line - b.line)
  return { elements: byId, list, relations: rels, views, roots }
}

/** One connection: an oriented element pair with the relations that witness it. */
export function makeConnection(source, target, relations) {
  return { source, target, relations, id: hashId(`model:${source}:${target}`), boundary: commonFqn(source, target) }
}

/** Merge connections by pair id, unioning relations. */
export function mergeConnections(conns) {
  const map = new Map()
  for (const c of conns) {
    const x = map.get(c.id)
    if (x) for (const r of c.relations) x.relations.add(r)
    else map.set(c.id, { ...c, relations: new Set(c.relations) })
  }
  return [...map.values()]
}

/** x nested in t: same-or-descendant endpoints, at least one strict. */
export function isNested(x, t) {
  const n = x.source === t.source, r = x.target === t.target
  if (n && r) return false
  const i = isAncestorFqn(t.source, x.source), a = isAncestorFqn(t.target, x.target)
  return (i && a) || (n && a) || (r && i)
}

/** A new connection with x's endpoints and the relations both x and t carry. */
export function intersectConn(x, t) {
  return { ...x, relations: new Set([...x.relations].filter((r) => t.relations.has(r))) }
}

/** Connections that `c` is nested in (coarser pairs). */
export function ascendingConns(conns, c) {
  return conns.filter((x) => isNested(x, c))
}

/** LikeC4 findConnection: (e -> t) if any e-subtree relation reaches the t subtree. */
export function findConnection(m, s, t, dir = 'directed') {
  if (s === t || isSameHierarchy(s, t)) return []
  const se = m.elements.get(s), te = m.elements.get(t)
  const r = new Set([...se.allOut].filter((x) => te.allIn.has(x)))
  const out = r.size ? [makeConnection(s, t, r)] : []
  if (dir === 'both') out.push(...findConnection(m, t, s, 'directed'))
  return out
}

/**
 * LikeC4 findConnectionsBetween: outgoing connections from `s` to every
 * target first, then incoming connections (only for the 'both' direction).
 */
export function findConnectionsBetween(m, s, targets, dir = 'both') {
  const se = m.elements.get(s)
  if (se.allIn.size === 0 && se.allOut.size === 0) return []
  const out = [], inn = []
  for (const a of targets) {
    if (a === s) continue
    out.push(...findConnection(m, s, a, 'directed'))
    if (dir === 'both') inn.push(...findConnection(m, a, s, 'directed'))
  }
  return [...out, ...inn]
}

export function findConnectionsWithin(m, coll) {
  const out = []
  for (let i = 0; i < coll.length; i++) out.push(...findConnectionsBetween(m, coll[i], coll.slice(i + 1), 'both'))
  return out
}

/**
 * Resolve a view expression to element ids.
 * @param {any} m @param {{kind: string, ref?: string, kindName?: string, tag?: string}} expr
 */
export function resolveElements(m, expr) {
  switch (expr.kind) {
    case 'ref': {
      const el = m.elements.get(expr.ref)
      if (el) return [el.id]
      throw new Error(`unknown element '${expr.ref}'`)
    }
    case 'tag':
      return m.list.filter((e) => e.tags.includes(expr.tag)).map((e) => e.id)
    case 'children':
    case 'descendants':
    case 'expanded': {
      const base = resolveElements(m, { kind: 'ref', ref: expr.ref })
      const key = expr.kind === 'descendants' ? 'descendantIds' : 'children'
      const out = base.flatMap((id) => m.elements.get(id)[key])
      return out.length ? out : base
    }
    case 'star':
      throw new Error('star expressions are handled by the wildcard rules')
    default:
      throw new Error('unresolvable expression: ' + JSON.stringify(expr))
  }
}

/**
 * LikeC4 includeDescendantsFromMemory: the resolved set plus the memory
 * elements that are descendants of any of it (the subtrees already in the
 * view extend the reference).
 */
export function includeDescFromMemory(m, ids, mem) {
  if (mem.elements.size === 0 || ids.length === 0) return [...ids]
  const extra = [...mem.elements].filter(
    (id) => !ids.includes(id) && ids.some((b) => m.elements.get(id).ancestorIds.includes(b)),
  )
  return [...ids, ...extra]
}

/** LikeC4 resolveWildcard: [resolved (+in-memory siblings), ascending siblings (+in-memory)]. */
export function resolveWildcard(m, expr, mem) {
  const r = resolveElements(m, expr)
  if (r.length !== 1) return [[], []]
  const el = m.elements.get(r[0])
  return [includeDescFromMemory(m, r, mem), includeDescFromMemory(m, el.ascendingSiblingIds, mem)]
}

/** LikeC4 resolveAndIncludeFromMemory. */
export function resolveAndInclude(m, expr, mem) {
  const r = resolveElements(m, expr)
  if (expr.kind === 'descendants') return r
  if (expr.kind === 'ref' || expr.kind === 'children' || expr.kind === 'expanded')
    return includeDescFromMemory(m, r, mem)
  return r
}
