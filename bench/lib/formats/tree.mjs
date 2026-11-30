// @ts-check
// Object shape shared by the YAML and JSON formats: nested elements, then links.
import { emptyGraph, idMaker, makeResolver, splitPolarity } from '../graph.mjs'

const ELEMENT_KEYS = new Set(['name', 'title', 'type', 'tech', 'technology', 'description', 'tags', 'also', 'attrs', 'children'])
const LINK_KEYS = new Set(['from', 'to', 'label', 'type', 'direction', 'polarity', 'weight', 'tags', 'attrs'])
const DIRS = { forward: 'forward', both: 'both', none: 'none', undirected: 'none', bidirectional: 'both' }

const list = (v) => (v == null ? [] : Array.isArray(v) ? v : [v])
const str = (v) => (v == null ? undefined : typeof v === 'object' ? JSON.stringify(v) : String(v))

function extraAttrs(obj, known) {
  const attrs = {}
  for (const [k, v] of Object.entries(obj.attrs ?? {})) attrs[k] = String(str(v))
  for (const [k, v] of Object.entries(obj)) if (!known.has(k) && v != null) attrs[k] = String(str(v))
  return attrs
}

/** Common graph from the parsed object; errors name the exact path ("elements[0].children[2]"). */
export function treeToGraph(doc) {
  const errors = []
  const graph = emptyGraph()
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return { graph, errors: ['the document must be an object with "elements" and "links"'] }
  const nodeId = idMaker('n')
  const edgeId = idMaker('e')
  const pendingAlso = []
  const walk = (items, where, parent) => {
    if (!Array.isArray(items)) {
      errors.push(`${where} must be a list`)
      return
    }
    items.forEach((item, i) => {
      const at = `${where}[${i}]`
      if (typeof item === 'string') item = { name: item }
      if (!item || typeof item !== 'object') return errors.push(`${at} must be an object with a "name"`)
      const title = str(item.name ?? item.title)?.trim()
      if (!title) return errors.push(`${at} has no "name"`)
      const tech = str(item.tech ?? item.technology)
      const node = {
        id: nodeId(),
        title,
        type: str(item.type),
        parents: parent ? [parent] : [],
        tags: list(item.tags).map((t) => String(t).replace(/^#/, '')),
        attrs: { ...extraAttrs(item, ELEMENT_KEYS), ...(tech && { tech }) },
        description: str(item.description),
      }
      graph.nodes.push(node)
      if (item.also != null) pendingAlso.push({ node, refs: list(item.also).map(String), at })
      if (item.children != null) walk(item.children, `${at}.children`, node.id)
    })
  }
  walk(doc.elements ?? [], 'elements', null)
  let resolver = makeResolver(graph)
  for (const { node, refs, at } of pendingAlso) {
    for (const ref of refs) {
      const hit = resolver.resolve(ref)
      if ('error' in hit) errors.push(`${at}.also: ${hit.error}`)
      else if (!node.parents.includes(hit.id)) node.parents.push(hit.id)
    }
  }
  const links = doc.links ?? []
  if (!Array.isArray(links)) errors.push('links must be a list')
  else {
    links.forEach((link, i) => {
      const at = `links[${i}]`
      if (!link || typeof link !== 'object') return errors.push(`${at} must be an object with "from" and "to"`)
      const from = resolver.resolve(str(link.from))
      const to = resolver.resolve(str(link.to))
      for (const [hit, key] of [[from, 'from'], [to, 'to']]) if ('error' in hit) errors.push(`${at}.${key}: ${hit.error}`)
      if ('error' in from || 'error' in to) return
      const dir = DIRS[String(link.direction ?? 'forward').toLowerCase()]
      if (!dir) errors.push(`${at}.direction must be forward, both or none`)
      const split = splitPolarity(str(link.label))
      const polarity = link.polarity != null ? (String(link.polarity).trim().startsWith('+') ? '+' : '-') : split.polarity
      const weight = link.weight != null && Number.isFinite(Number(link.weight)) ? Number(link.weight) : undefined
      graph.edges.push({
        id: edgeId(),
        from: from.id,
        to: to.id,
        label: split.label || undefined,
        kind: str(link.type),
        dir: dir ?? 'forward',
        ...(polarity && { polarity }),
        ...(weight != null && { weight }),
        tags: list(link.tags).map((t) => String(t).replace(/^#/, '')),
        attrs: extraAttrs(link, LINK_KEYS),
      })
      resolver = makeResolver(graph)
    })
  }
  list(doc.flows).forEach((flow, i) => {
    const steps = []
    list(flow?.steps).forEach((step, j) => {
      const from = resolver.resolve(str(step?.from))
      const to = resolver.resolve(str(step?.to))
      for (const hit of [from, to]) if ('error' in hit) errors.push(`flows[${i}].steps[${j}]: ${hit.error}`)
      if (!('error' in from) && !('error' in to)) steps.push({ from: from.id, to: to.id, label: str(step.label) })
    })
    graph.flows.push({ title: str(flow?.title) ?? `flow ${i + 1}`, steps })
  })
  return { graph, errors }
}

/** The object shape of a graph (inverse of treeToGraph). */
export function graphToTree(graph) {
  const resolver = makeResolver(graph)
  const count = new Map()
  for (const n of graph.nodes) count.set(n.title, (count.get(n.title) ?? 0) + 1)
  const ref = (id) => {
    const node = graph.nodes.find((n) => n.id === id)
    if (node) return count.get(node.title) > 1 ? resolver.path(id) : node.title
    const edge = graph.edges.find((e) => e.id === id)
    return edge ? `(${ref(edge.from)} ${edge.dir === 'both' ? '<->' : edge.dir === 'none' ? '--' : '->'} ${ref(edge.to)})` : id
  }
  const element = (node) => {
    const { tech, ...attrs } = node.attrs
    const children = graph.nodes.filter((n) => n.parents[0] === node.id).map(element)
    return {
      name: node.title,
      ...(node.type && { type: node.type }),
      ...(tech && { tech }),
      ...(node.description && { description: node.description }),
      ...(node.tags.length && { tags: node.tags }),
      ...(node.parents.length > 1 && { also: node.parents.slice(1).map(ref) }),
      ...(Object.keys(attrs).length && { attrs }),
      ...(children.length && { children }),
    }
  }
  const doc = {
    elements: graph.nodes.filter((n) => n.parents.length === 0).map(element),
    links: graph.edges.map((e) => ({
      from: ref(e.from),
      to: ref(e.to),
      ...(e.label && { label: e.label }),
      ...(e.kind && { type: e.kind }),
      ...(e.dir !== 'forward' && { direction: e.dir }),
      ...(e.polarity && { polarity: e.polarity }),
      ...(e.weight != null && { weight: e.weight }),
      ...(e.tags.length && { tags: e.tags }),
      ...(Object.keys(e.attrs).length && { attrs: e.attrs }),
    })),
  }
  if (graph.flows.length) {
    doc.flows = graph.flows.map((f) => ({ title: f.title, steps: f.steps.map((s) => ({ from: ref(s.from), to: ref(s.to), ...(s.label && { label: s.label }) })) }))
  }
  return doc
}

/** JSON Schema of the shape, for providers that support structured output. */
export const TREE_SCHEMA = {
  type: 'object',
  properties: {
    elements: { type: 'array', items: { $ref: '#/$defs/element' } },
    links: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          from: { type: 'string' },
          to: { type: 'string' },
          label: { type: 'string' },
          type: { type: 'string' },
          direction: { type: 'string', enum: ['forward', 'both', 'none'] },
          polarity: { type: 'string', enum: ['+', '-'] },
          weight: { type: 'number' },
          tags: { type: 'array', items: { type: 'string' } },
          attrs: { type: 'object', additionalProperties: { type: 'string' } },
        },
        required: ['from', 'to'],
      },
    },
    flows: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          steps: {
            type: 'array',
            items: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' }, label: { type: 'string' } }, required: ['from', 'to'] },
          },
        },
        required: ['title', 'steps'],
      },
    },
  },
  required: ['elements', 'links'],
  $defs: {
    element: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        type: { type: 'string' },
        tech: { type: 'string' },
        description: { type: 'string' },
        tags: { type: 'array', items: { type: 'string' } },
        also: { type: 'array', items: { type: 'string' } },
        attrs: { type: 'object', additionalProperties: { type: 'string' } },
        children: { type: 'array', items: { $ref: '#/$defs/element' } },
      },
      required: ['name'],
    },
  },
}
