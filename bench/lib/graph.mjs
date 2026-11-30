// @ts-check
// Common graph: every format parses into it, every serializer starts from it,
// and the scorer compares it with a case's reference (gold) graph.

/**
 * @typedef {{id: string, title: string, type?: string, parents: string[], tags: string[],
 *   attrs: Record<string, string>, description?: string}} Node
 * @typedef {'forward' | 'both' | 'none'} Dir
 * @typedef {{id: string, from: string, to: string, label?: string, kind?: string, dir: Dir,
 *   polarity?: '+' | '-', weight?: number, tags: string[], attrs: Record<string, string>}} Edge
 * @typedef {{title: string, steps: {from: string, to: string, label?: string}[]}} Flow
 * @typedef {{nodes: Node[], edges: Edge[], flows: Flow[]}} Graph
 */

/** @returns {Graph} */
export function emptyGraph() {
  return { nodes: [], edges: [], flows: [] }
}

/** Case-, accent- and punctuation-insensitive form of a label. */
export function norm(text) {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

/** Words of a label, without very short connectors. */
export function words(text) {
  return norm(text)
    .split(' ')
    .filter((w) => w.length > 1 || /\p{N}/u.test(w))
}

const PLUS = /^\s*(\+|\(\+\))(\s+|$)/
const MINUS = /^\s*(-|−|–|\(-\)|\(−\))(\s+|$)/

/** A leading "+" / "-" in a link label is its polarity ("+ entretient"). */
export function splitPolarity(label) {
  const text = String(label ?? '')
  if (PLUS.test(text)) return { polarity: /** @type {'+'} */ ('+'), label: text.replace(PLUS, '').trim() }
  if (MINUS.test(text)) return { polarity: /** @type {'-'} */ ('-'), label: text.replace(MINUS, '').trim() }
  const trailing = /\s*\((\+|-|−)\)\s*$/.exec(text)
  if (trailing) return { polarity: trailing[1] === '+' ? '+' : '-', label: text.slice(0, trailing.index).trim() }
  return { polarity: undefined, label: text.trim() }
}

/** Index helpers over a graph. */
export function indexGraph(graph) {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]))
  const edgeById = new Map(graph.edges.map((e) => [e.id, e]))
  const children = new Map(graph.nodes.map((n) => [n.id, /** @type {string[]} */ ([])]))
  for (const n of graph.nodes) for (const p of n.parents) children.get(p)?.push(n.id)
  const roots = graph.nodes.filter((n) => n.parents.length === 0).map((n) => n.id)
  /** @param {string} id @returns {string[]} all ancestors, nearest first (first parent chain, then others) */
  const ancestors = (id) => {
    const out = []
    const seen = new Set([id])
    const queue = [...(byId.get(id)?.parents ?? [])]
    while (queue.length) {
      const p = /** @type {string} */ (queue.shift())
      if (seen.has(p)) continue
      seen.add(p)
      out.push(p)
      queue.push(...(byId.get(p)?.parents ?? []))
    }
    return out
  }
  const depth = (id, seen = new Set()) => {
    const node = byId.get(id)
    if (!node || !node.parents.length || seen.has(id)) return 1
    seen.add(id)
    return 1 + Math.max(...node.parents.map((p) => depth(p, seen)))
  }
  /** "Group/Sub/Leaf" along the first parent chain. */
  const path = (id) => {
    const parts = []
    const seen = new Set()
    let cur = byId.get(id)
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id)
      parts.unshift(cur.title)
      cur = cur.parents.length ? byId.get(cur.parents[0]) : undefined
    }
    return parts.join('/')
  }
  return { byId, edgeById, children, roots, ancestors, depth, path }
}

/** Structural problems shared by every format (dangling references, parent cycles). */
export function graphErrors(graph) {
  const errors = []
  const { byId, edgeById, ancestors } = indexGraph(graph)
  for (const n of graph.nodes) {
    for (const p of n.parents) if (!byId.has(p)) errors.push(`"${n.title}": unknown parent ${p}`)
    if (ancestors(n.id).includes(n.id)) errors.push(`"${n.title}" contains itself`)
  }
  for (const e of graph.edges) {
    for (const end of [e.from, e.to]) {
      if (!byId.has(end) && !edgeById.has(end)) errors.push(`link ${e.from} -> ${e.to}: unknown endpoint ${end}`)
    }
  }
  return errors
}

/** Levenshtein distance, bounded for speed. */
export function distance(a, b) {
  if (a === b) return 0
  if (Math.abs(a.length - b.length) > 8) return 99
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    }
    prev = cur
  }
  return prev[b.length]
}

/**
 * Resolve references written by a model: a title ("orders-api"), a path
 * ("Backend/orders-api", "Backend.orders-api"), or a link "(A -> B)".
 * Matching ignores case, accents and spacing; a unique shortened or one-typo name is accepted;
 * ambiguity and other typos get suggestions.
 */
export function makeResolver(graph) {
  const idx = indexGraph(graph)
  const byTitle = new Map()
  for (const n of graph.nodes) {
    const key = norm(n.title)
    byTitle.set(key, [...(byTitle.get(key) ?? []), n.id])
  }
  const suggest = (ref) => {
    const key = norm(ref)
    return graph.nodes
      .map((n) => ({ n, d: distance(key, norm(n.title)) }))
      .filter(({ d }) => d <= Math.max(2, Math.floor(key.length / 3)))
      .sort((a, b) => a.d - b.d)
      .slice(0, 3)
      .map(({ n }) => idx.path(n.id))
  }
  /**
   * Shortened or slightly misspelled names, accepted only when exactly one element fits:
   * the reference is the start or a whole-word part of a title ("File SQS" for "File SQS lumen-jobs"),
   * or one edit away from it ("Postgres DB" for "Postgre DB", 6 characters or more).
   */
  const tolerant = (ref) => {
    const key = norm(ref)
    if (key.length < 3) return null
    // Several fits: the one whose title is closest to the reference (shared words / all words) wins if unique.
    const closeness = (t) => key.split(' ').length / t.split(' ').length
    const fits = (pred) => {
      const hits = graph.nodes.filter((n) => pred(norm(n.title)))
      if (hits.length < 2) return hits[0]?.id ?? null
      const ranked = hits.map((n) => ({ id: n.id, c: closeness(norm(n.title)) })).sort((a, b) => b.c - a.c)
      return ranked[0].c > ranked[1].c ? ranked[0].id : false
    }
    const prefix = fits((t) => t.startsWith(`${key} `))
    if (prefix !== null) return prefix || null
    const part = fits((t) => ` ${t} `.includes(` ${key} `))
    if (part !== null) return part || null
    return key.length >= 6 ? fits((t) => distance(key, t) <= 1) || null : null
  }
  /** @returns {{id: string} | {error: string}} */
  const resolve = (raw) => {
    const ref = String(raw ?? '').trim()
    const link = /^\((.+?)\s*(->|<->|--|<-)\s*(.+)\)$/.exec(ref)
    if (link) return resolveLink(link[1], link[2], link[3])
    const direct = byTitle.get(norm(ref)) ?? []
    if (direct.length === 1) return { id: direct[0] }
    const segments = ref.split(/\s*\/\s*/).filter(Boolean)
    if (segments.length > 1) {
      const leaf = byTitle.get(norm(segments.at(-1))) ?? []
      const hits = leaf.filter((id) => {
        const chain = idx.ancestors(id).map((a) => norm(idx.byId.get(a)?.title))
        let at = 0
        for (const seg of segments.slice(0, -1).reverse()) {
          const found = chain.indexOf(norm(seg), at)
          if (found < 0) return false
          at = found + 1
        }
        return true
      })
      if (hits.length === 1) return { id: hits[0] }
    }
    if (direct.length > 1) {
      return { error: `"${ref}" is ambiguous; write one of: ${direct.map((id) => `"${idx.path(id)}"`).join(', ')}` }
    }
    const loose = tolerant(segments.length > 1 ? (segments.at(-1) ?? ref) : ref)
    if (loose) return { id: loose }
    const hints = suggest(segments.at(-1) ?? ref)
    return { error: `"${ref}" does not name any element${hints.length ? `; did you mean ${hints.map((h) => `"${h}"`).join(' or ')}?` : ''}` }
  }
  const resolveLink = (a, arrow, b) => {
    const from = resolve(arrow === '<-' ? b : a)
    const to = resolve(arrow === '<-' ? a : b)
    if ('error' in from) return from
    if ('error' in to) return to
    const edge = graph.edges.find((e) => (e.from === from.id && e.to === to.id) || (e.dir !== 'forward' && e.from === to.id && e.to === from.id))
    return edge ? { id: edge.id } : { error: `no link "${a} ${arrow} ${b}" to refer to` }
  }
  return { resolve, path: idx.path }
}

/** Fresh ids: n1, n2… and e1, e2… */
export function idMaker(prefix) {
  let i = 0
  return () => `${prefix}${++i}`
}
