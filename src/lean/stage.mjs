// @ts-check
// The staged include/exclude computation of LikeC4 element views, transcribed
// from LikeC4's view-element builder (Memory, StageInclude, StageExclude).
// Elements are fqn strings; relations are model relation objects; connections
// are {source, target, relations}. Cleanup lives in stage-final.mjs, the rule
// dispatch in stage-rules.mjs.
import {
  ascendingConns, findConnection, findConnectionsBetween, intersectConn,
  isAncestorFqn, mergeConnections,
} from './model.mjs'
import { removeConnections, stageFinal } from './stage-final.mjs'
import { applyRule } from './stage-rules.mjs'

const cloneMem = (m) => ({
  elements: new Set(m.elements),
  explicits: new Set(m.explicits),
  final: new Set(m.final),
  connections: [...m.connections],
  scope: m.scope,
})

const union = (...sets) => {
  const out = new Set()
  for (const s of sets) for (const x of s) out.add(x)
  return out
}
const inter = (a, b) => {
  const out = new Set(a)
  for (const x of [...out]) if (!b.has(x)) out.delete(x)
  return out
}
const relDiff = (a, b) => new Set([...a].filter((x) => !b.has(x)))

/** One staged rule application. */
export class Stage {
  /** @param {any} mem @param {any} expr @param {'include'|'exclude'} op */
  constructor(mem, expr, op) {
    this.mem = mem
    this.expr = expr
    this.op = op
    this.explicits = new Set()
    this.implicits = new Set()
    this.ordered = new Set()
    this.connections = []
    this.excluded = new Set()
    this.excludedConns = []
  }
  addExplicit(ids) {
    for (const id of typeof ids === 'string' ? [ids] : (ids ?? [])) {
      this.ordered.add(id)
      this.explicits.add(id)
      this.implicits.delete(id)
    }
    return this
  }
  addImplicit(ids) {
    for (const id of typeof ids === 'string' ? [ids] : (ids ?? []))
      if (!this.explicits.has(id)) {
        this.ordered.add(id)
        this.implicits.add(id)
      }
    return this
  }
  addConnections(cs) {
    for (const c of cs) {
      this.connections.push(c)
      this.addImplicit(c.source)
      this.addImplicit(c.target)
    }
    return this
  }
  /** LikeC4 connectWithExisting: wire new elements against the memory. */
  connectWithExisting(m, id, dir = 'both') {
    const mem = this.mem
    const before = this.connections.length
    const list = typeof id === 'string' ? [id] : [...id]
    if (dir === 'in' || dir === 'both')
      for (const x of mem.elements)
        this.addConnections(
          list.length === 1 ? findConnection(m, x, list[0], 'directed') : findConnectionsBetween(m, x, list, 'directed'),
        )
    if (dir === 'out' || dir === 'both')
      for (const x of list) this.addConnections(findConnectionsBetween(m, x, [...mem.elements], 'directed'))
    return this.connections.length > before
  }
  exclude(ids) {
    for (const id of typeof ids === 'string' ? [ids] : (ids ?? [])) this.excluded.add(id)
    return this
  }
  /** Remove given relations from every memory connection that carries them. */
  excludeRelations(m, rels) {
    for (const c of m.connections)
      if ([...c.relations].some((r) => rels.has(r)))
        this.excludedConns.push({ ...c, relations: relDiff(c.relations, rels) })
    return this
  }
  excludeConnections(cs) {
    this.excludedConns.push(...cs)
    return this
  }
  /** Add implicit only when it stays inside the view scope. */
  addImplicitInScope(b) {
    if (b && (!this.mem.scope || isAncestorFqn(this.mem.scope, b))) this.addImplicit(b)
    return this
  }
  /** LikeC4 StageInclude.commit. */
  commitInclude() {
    const m = cloneMem(this.mem)
    let t = new Set()
    if (this.connections.length) {
      const bySource = this.connections.filter((c) => m.final.has(c.source))
      const rest = this.connections.filter((c) => !m.final.has(c.source))
      m.connections = mergeConnections([...m.connections, ...bySource, ...rest])
      if (this.expr.kind !== 'rel') for (const c of this.connections) this.addImplicitInScope(c.boundary)
      t = new Set(m.connections.flatMap((c) => [c.source, c.target]))
    }
    m.elements = union(m.elements, this.ordered, t)
    m.explicits = inter(m.elements, union(m.explicits, this.explicits))
    // LikeC4 orders final as (old.final, connection endpoints, explicits):
    // this insertion order becomes the view tree's children order.
    m.final = inter(m.elements, union(m.final, t, this.explicits))
    return m
  }
  /** LikeC4 StageExclude.commit (element version, with precommit/postcommit). */
  commitExclude() {
    let m = cloneMem(this.mem)
    if (this.excluded.size) {
      const direct = new Set()
      for (const id of this.excluded) {
        const el = m.elements.get(id)
        for (const r of el.allOut) if (r.source === id) direct.add(r)
        for (const r of el.allIn) if (r.target === id) direct.add(r)
      }
      if (direct.size) this.excludeRelations(m, direct)
      for (const c of m.connections)
        if (this.excluded.has(c.source) || this.excluded.has(c.target))
          this.excludedConns.push(...cWithAscending(m, c))
    }
    if (this.excludedConns.length) m = removeConnections(m, this.excludedConns)
    if (this.excluded.size)
      for (const id of this.excluded) {
        m.elements.delete(id)
        m.explicits.delete(id)
        m.final.delete(id)
      }
    return m
  }
}

/** A connection plus the coarser connections it is nested in (LikeC4 precommit). */
function cWithAscending(m, c) {
  return [c, ...ascendingConns(m.connections, c).map((x) => intersectConn(x, c))].filter(
    (x) => x.relations.size > 0,
  )
}

/**
 * Apply the element-view rules to a scope, then the StageFinal cleanup.
 * @param {any} m @param {string|null} scope @param {{op: string, exprs: any[]}[]} rules
 */
export function computeMemory(m, scope, rules) {
  const empty = () => ({ elements: new Set(), explicits: new Set(), final: new Set(), connections: [], scope })
  let mem = empty()
  for (const rule of rules)
    for (const expr of rule.exprs) {
      const stage = new Stage(mem, expr, rule.op)
      if (applyRule(m, stage) === 'reset') mem = empty()
      else mem = rule.op === 'include' ? stage.commitInclude() : stage.commitExclude()
    }
  return stageFinal(m, mem)
}
