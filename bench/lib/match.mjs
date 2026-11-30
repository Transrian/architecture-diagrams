// @ts-check
// Matching a model's graph against the reference: names first, then links.
import { distance, indexGraph, makeResolver, norm, words } from './graph.mjs'

/**
 * Conventions every format may use to say more than its syntax allows
 * (metadata "tags", "also", "direction", "polarity", "weight"): fold them back into the graph.
 * @param {import('./graph.mjs').Graph} graph
 */
export function normalizeOutput(graph) {
  const out = structuredClone(graph)
  const resolver = makeResolver(out)
  for (const n of out.nodes) {
    n.tags = [...new Set([...n.tags, ...String(n.attrs.tags ?? '').split(/[,\s]+/)].map((t) => norm(t.replace(/^#/, ''))).filter(Boolean))]
    for (const ref of String(n.attrs.also ?? '').split(',').map((s) => s.trim()).filter(Boolean)) {
      const hit = resolver.resolve(ref)
      if ('id' in hit && hit.id !== n.id && !n.parents.includes(hit.id)) n.parents.push(hit.id)
    }
  }
  for (const e of out.edges) {
    e.tags = [...new Set([...e.tags, ...String(e.attrs.tags ?? '').split(/[,\s]+/)].map((t) => norm(t.replace(/^#/, ''))).filter(Boolean))]
    const dir = String(e.attrs.direction ?? '').toLowerCase()
    if (/none|undirected|non/.test(dir)) e.dir = 'none'
    if (/both|bidirection|mutu|récipro|recipro/.test(dir)) e.dir = 'both'
    if (!e.polarity && e.attrs.polarity) e.polarity = String(e.attrs.polarity).trim().startsWith('+') ? '+' : '-'
    if (e.weight == null && e.attrs.weight != null && Number.isFinite(Number(e.attrs.weight))) e.weight = Number(e.attrs.weight)
  }
  return out
}

/** Similarity in [0, 1] between a reference name and a produced title. */
export function similarity(goldName, title) {
  const a = norm(goldName)
  const b = norm(title)
  if (!a || !b) return 0
  if (a === b) return 1
  const shortest = Math.min(a.length, b.length)
  if (shortest >= 4 && distance(a, b) <= Math.max(1, Math.floor(shortest / 6))) return 0.9
  if (shortest >= 3 && (` ${b} `.includes(` ${a} `) || ` ${a} `.includes(` ${b} `))) return 0.8
  const wa = new Set(words(goldName))
  const wb = new Set(words(title))
  if (!wa.size || !wb.size) return 0
  const inter = [...wa].filter((w) => wb.has(w)).length
  const jaccard = inter / (wa.size + wb.size - inter)
  return jaccard >= 0.5 ? 0.5 + 0.25 * jaccard : 0
}

const namesOf = (g) => [g.title, ...(g.aliases ?? [])]

/** Word overlap between two labels, used to break similarity ties. */
function overlap(a, b) {
  const wa = new Set(words(a))
  const wb = new Set(words(b))
  const inter = [...wa].filter((w) => wb.has(w)).length
  return inter / Math.max(1, wa.size + wb.size - inter)
}

/**
 * One-to-one greedy matching of gold nodes to output nodes (threshold 0.5). Ties on similarity
 * (an alias such as "API" contained in several titles) go to the title closest to the reference title.
 */
export function matchNodes(gold, out) {
  const pairs = []
  for (const g of gold.nodes) {
    for (const o of out.nodes) {
      const sim = Math.max(...namesOf(g).map((name) => similarity(name, o.title)))
      if (sim >= 0.5) pairs.push({ g: g.id, o: o.id, sim, tie: Math.max(...namesOf(g).map((name) => overlap(name, o.title))) })
    }
  }
  pairs.sort((x, y) => y.sim - x.sim || y.tie - x.tie)
  const map = new Map()
  const used = new Set()
  for (const p of pairs) {
    if (map.has(p.g) || used.has(p.o)) continue
    map.set(p.g, p.o)
    used.add(p.o)
  }
  return map
}

/**
 * Match gold links to output links. Credit: 1 exact or as a flow step, 0.5 reversed when the
 * reference is directed, 0.5 when drawn between the endpoints' enclosing groups.
 * @returns {{credit: Map<string, number>, pair: Map<string, string>, reversed: Set<string>}}
 */
export function matchEdges(gold, out, nodeMap) {
  const gi = indexGraph(gold)
  const credit = new Map()
  const pair = new Map()
  const reversed = new Set()
  const used = new Set()
  const endpoint = (id) => nodeMap.get(id) ?? pair.get(id)
  const ordered = [...gold.edges].sort((a, b) => Number(gi.edgeById.has(a.to) || gi.edgeById.has(a.from)) - Number(gi.edgeById.has(b.to) || gi.edgeById.has(b.from)))
  const pass = (accept) => {
    for (const ge of ordered) {
      if (credit.has(ge.id)) continue
      const hit = out.edges.find((oe) => !used.has(oe.id) && accept(ge, oe) != null)
      if (!hit) continue
      const result = /** @type {{score: number, rev?: boolean}} */ (accept(ge, hit))
      used.add(hit.id)
      credit.set(ge.id, result.score)
      pair.set(ge.id, hit.id)
      if (result.rev) reversed.add(ge.id)
    }
  }
  pass((ge, oe) => (endpoint(ge.from) && oe.from === endpoint(ge.from) && oe.to === endpoint(ge.to) ? { score: 1 } : null))
  // A flow step states the same relation (a timeline written as a sequence): full credit for recall,
  // no output link to carry the link's own attributes.
  const steps = (out.flows ?? []).flatMap((f) => f.steps)
  for (const ge of ordered) {
    if (credit.has(ge.id) || !endpoint(ge.from)) continue
    if (steps.some((s) => s.from === endpoint(ge.from) && s.to === endpoint(ge.to))) credit.set(ge.id, 1)
  }
  pass((ge, oe) => {
    if (!endpoint(ge.from) || oe.from !== endpoint(ge.to) || oe.to !== endpoint(ge.from)) return null
    return ge.dir === 'forward' && oe.dir === 'forward' ? { score: 0.5, rev: true } : { score: 1 }
  })
  // Half credit for a link drawn one level off: between enclosing groups, or between members of the linked groups.
  const oi = indexGraph(out)
  const around = (id) => [id, ...(gi.byId.has(id) ? gi.ancestors(id) : [])].map(endpoint).filter(Boolean)
  const within = (oid, gid) => {
    const target = endpoint(gid)
    return Boolean(target) && (oid === target || (oi.byId.has(oid) && oi.ancestors(oid).includes(target)))
  }
  const near = (oid, gid) => around(gid).includes(oid) || within(oid, gid)
  pass((ge, oe) => {
    const direct = near(oe.from, ge.from) && near(oe.to, ge.to)
    const back = ge.dir !== 'forward' && near(oe.to, ge.from) && near(oe.from, ge.to)
    return direct || back ? { score: 0.5 } : null
  })
  return { credit, pair, reversed }
}
