// @ts-check
// Shared canonical projection for the lean oracle tests. Both the full LikeC4
// engine and the lean engine are projected onto the geometry-free contract
// with stable, order-independent ids before comparison: array order is a
// layout concern (another workstream), so nodes, children, edges and relation
// witnesses are sorted and their ids re-derived from semantic content.
// `canonicalOrdered` keeps the engines' array order (the display-order
// contract the viewer renders) with the same canonical ids.
import { hashId } from '../src/core/translate-ids.js'
import { textOf } from '../src/core/shared.js'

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

const ORDER_EDGE_FIELDS = [
  'source', 'target', 'label', 'tags', 'parent', 'count', 'state', 'mixed',
  'marks', 'assumedCount', 'kind',
]

/**
 * Order-sensitive projection: the same canonical ids as `canonical`, but node,
 * edge, children and in/out-edge arrays keep the engine's array order — the
 * display order the viewer renders. `description` and `technology` are
 * normalized (both engines emit undefined/''/null for "none").
 * @param {any} r
 */
export function canonicalOrdered(r) {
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
    const byRaw = new Map()
    for (const [, list] of pairs) {
      list.sort((a, b) => (a.rels.join() < b.rels.join() ? -1 : 1))
      list.forEach(({ rels, edge }, i) => byRaw.set(edge.id, canonEdgeId(edge, i)))
    }
    const mapRef = (arr) => (arr ?? []).map((x) => byRaw.get(x)).filter(Boolean)
    const mapRel = (arr) => (arr ?? []).map((x) => relKey.get(x) ?? `?${x}`)
    return {
      id: v.id,
      title: v.title ?? null,
      viewOf: v.viewOf ?? null,
      _type: v._type,
      nodes: v.nodes.map((n) => ({
        id: n.id,
        title: n.title,
        description: textOf(n.description),
        technology: n.technology ?? '',
        shape: n.shape,
        kind: n.kind,
        tags: n.tags ?? [],
        parent: n.parent ?? null,
        level: n.level,
        children: n.children ?? [],
        inEdges: mapRef(n.inEdges),
        outEdges: mapRef(n.outEdges),
        state: n.state ?? null,
        marks: n.marks ?? [],
        metadataPlain: n.metadataPlain ?? null,
        type: n.type ?? null,
        freeTags: n.freeTags ?? [],
        also: n.also ?? [],
        icon: n.icon ?? null,
        iconHow: n.iconHow ?? null,
        drill: n.drill ?? null,
        unfold: n.unfold ?? null,
        expanded: n.expanded ?? false,
        hidden: n.hidden ?? false,
        assumedCount: n.assumedCount ?? null,
        rollup: n.rollup ?? null,
        internalLinks: n.internalLinks ?? [],
        externalLinks: n.externalLinks ?? [],
      })),
      edges: v.edges.map((e) => ({
        id: byRaw.get(e.id),
        ...Object.fromEntries(ORDER_EDGE_FIELDS.map((f) => [f, f === 'tags' ? e.tags ?? [] : f === 'label' ? e.label ?? null : f === 'parent' ? e.parent ?? null : e[f] ?? null])),
        relations: mapRel(e.relations),
        relationList: (e.relationList ?? []).map((x) => ({ ...x, id: relKey.get(x.id) ?? `?${x.id}` })),
      })),
    }
  })
  return {
    views,
    schemas: r.schemas.map((s) => ({ ...s })),
    extras: r.extras.map((x) => ({ ...x })),
    viewOfElement: { ...r.viewOfElement },
    model: {
      order: [...(r.model.order ?? [])],
      elements: orderElements(r.model),
      relations: orderRelations(r.model, relKey),
      views: (r.model.views ?? []).map((v) => ({ ...v })),
      icons: { ...(r.model.icons ?? {}) },
    },
  }
}

/** Model elements keyed by id (order-independent), children kept in order. */
function orderElements(m) {
  return Object.fromEntries(
    Object.entries(m?.elements ?? {})
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([id, e]) => [
        id,
        {
          parent: e.parent,
          depth: e.depth,
          kind: e.kind,
          title: e.title,
          description: textOf(e.description),
          technology: e.technology ?? '',
          icon: e.icon ?? null,
          metadata: { ...e.metadata },
          type: e.type ?? null,
          freeTags: e.freeTags ?? [],
          also: e.also ?? [],
          tags: e.tags ?? [],
          state: e.state ?? null,
          marks: e.marks ?? [],
          children: e.children ?? [],
        },
      ]),
  )
}

/** Model relations keyed by canonical id, kept as an id-sorted object. */
function orderRelations(m, relKey) {
  return Object.fromEntries(
    Object.entries(m?.relations ?? {})
      .map(([id, r]) => [relKey.get(id) ?? `?${id}`, { ...r, id: relKey.get(id) ?? `?${id}`, metadata: { ...r.metadata } }])
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  )
}

export { hashId }
