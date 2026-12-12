// @ts-check
// Shared canonical projection for the lean oracle tests. Both the full LikeC4
// engine and the lean engine are projected onto the geometry-free contract
// with stable, order-independent ids before comparison: array order is a
// layout concern (another workstream), so nodes, children, edges and relation
// witnesses are sorted and their ids re-derived from semantic content.
import { hashId } from '../src/core/translate-ids.js'

/** FNV-1a 32-bit hash to base36: stable across Node versions and engines. */
export function hash36(s) {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(36)
}

/** Order/id-stable form of one engine result (views + model). */
export function canonical(r) {
  const relKey = relKeyMap(r.model)
  const canonEdgeId = (e, o) => hash36(`${e.source}\u0000${e.target}\u0000${o}`)
  const views = r.views.map((v) => {
    const pairs = new Map()
    for (const e of v.edges) {
      const pair = `${e.source}\u0000${e.target}`
      const rels = (e.relations ?? [])
        .map((id) => relKey.get(id) ?? `?${id}`)
        .sort()
      const list = pairs.get(pair) ?? []
      list.push({ rels, edge: e })
      pairs.set(pair, list)
    }
    const canonEdges = []
    const byRaw = new Map()
    for (const [, list] of pairs) {
      list.sort((a, b) => (a.rels.join() < b.rels.join() ? -1 : 1))
      list.forEach(({ rels, edge }, i) => {
        const id = canonEdgeId(edge, i)
        byRaw.set(edge.id, id)
        canonEdges.push({
          id,
          source: edge.source,
          target: edge.target,
          label: edge.label ?? null,
          relations: rels,
          tags: [...(edge.tags ?? [])].sort(),
          parent: edge.parent ?? null,
        })
      })
    }
    const mapRef = (arr) => (arr ?? []).map((x) => byRaw.get(x)).filter(Boolean).sort()
    return {
      id: v.id,
      title: v.title ?? null,
      viewOf: v.viewOf ?? null,
      _type: v._type,
      nodes: v.nodes
        .map((n) => ({
          id: n.id,
          title: n.title,
          kind: n.kind,
          parent: n.parent ?? null,
          level: n.level,
          children: [...(n.children ?? [])].sort(),
          inEdges: mapRef(n.inEdges),
          outEdges: mapRef(n.outEdges),
          tags: [...(n.tags ?? [])].sort(),
        }))
        .sort(cmp),
      edges: canonEdges.sort(cmp),
    }
  })
  return {
    views: [...views].sort(cmp),
    model: canonicalModel(r.model),
  }
}

const cmp = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

/** Canonical relation id keyed by semantic content, with a per-duplicate ordinal. */
export function relKeyMap(model) {
  const relKey = new Map()
  const dup = new Map()
  for (const rel of Object.values(model?.relations ?? {})) {
    const k = `${rel.source}\u0000${rel.target}\u0000${rel.title ?? ''}\u0000${rel.kind ?? ''}`
    const n = dup.get(k) ?? 0
    relKey.set(rel.id, k + (n ? `#${n}` : ''))
    dup.set(k, n + 1)
  }
  return relKey
}

/** Order/id-stable form of the model summary. */
export function canonicalModel(m) {
  const entries = Object.values(m?.relations ?? {})
    .map((r) => ({
      source: r.source,
      target: r.target,
      title: r.title ?? null,
      kind: r.kind ?? null,
      type: r.type ?? null,
      tags: [...(r.tags ?? [])].sort(),
    }))
    .sort((a, b) =>
      a.source + a.target + a.title < b.source + b.target + b.title ? -1 : 1)
  const seen = new Map()
  const rels = entries.map((r) => {
    const k = `${r.source}\u0000${r.target}\u0000${r.title}\u0000${r.kind}\u0000${r.type}`
    const n = seen.get(k) ?? 0
    seen.set(k, n + 1)
    return { ...r, id: hash36(k + (n ? `#${n}` : '')) }
  })
  const elements = Object.fromEntries(
    Object.entries(m?.elements ?? {})
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([id, el]) => [
        id,
        {
          parent: el.parent,
          depth: el.depth,
          kind: el.kind,
          title: el.title,
          tags: [...(el.tags ?? [])].sort(),
          children: [...el.children].sort(),
        },
      ]),
  )
  return { elements, relations: rels, views: [...(m?.views ?? [])].map((v) => v.id).sort() }
}

export { hashId }
