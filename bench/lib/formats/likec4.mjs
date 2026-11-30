// @ts-check
// The current format: "// diagram v1" + LikeC4, validated by the skill's own engine.
import { existsSync } from 'node:fs'
import { splitPolarity } from '../graph.mjs'

const ENGINE = new URL('../../../skills/architecture-diagrams/assets/engine.mjs', import.meta.url)
const KINDS = ['system', 'machine', 'service', 'component', 'data', 'doc', 'person', 'external', 'hardware']
const DECLARED_TAGS = new Set(['blocked', 'deviation', 'waiting', 'doing', 'planned', 'impacted', 'done', 'frozen', 'new', 'removed', 'assumed'])
const KEYWORDS = new Set([
  'model', 'views', 'view', 'include', 'exclude', 'style', 'element', 'specification', 'extend', 'it', 'this', 'dynamic',
  'deployment', 'relationship', 'tag', 'kind', 'title', 'description', 'technology', 'metadata', 'icon', 'link', 'with',
  'parallel', 'par', 'global', 'where', 'and', 'or', 'not', 'is', 'instanceof', 'color', 'shape', 'group', 'autolayout',
  'navigateto', 'notes', 'true', 'false', 'opacity', 'border', 'size', 'multiple', 'line', 'head', 'tail', 'notation',
])

let engine = null
async function loadEngine() {
  if (!engine) {
    if (!existsSync(ENGINE)) throw new Error('LikeC4 engine missing: run `cd build && node build.mjs` first')
    engine = await import(ENGINE.href)
  }
  return engine
}

/** The skill's verdict as the model would see it: errors always, refusals under the strict policy. */
async function parseLikeC4(text, { policy = 'syntax' } = {}) {
  const { compute } = await loadEngine()
  const result = await compute(text)
  const fmt = (e) => `line ${(e.line ?? 0) + 1}: ${e.message}`
  const errors = result.errors.map(fmt)
  if (policy === 'strict') errors.push(...result.problems.map((p) => (typeof p === 'string' ? p : fmt(p))))
  if (!result.model) return { graph: null, errors: errors.length ? errors : ['the diagram does not parse'] }
  const m = result.model
  const nodes = m.order.map((id) => {
    const el = m.elements[id]
    const attrs = { ...el.metadata }
    if (el.technology) attrs.tech = el.technology
    return { id, title: el.title, type: el.metadata?.type ?? el.kind, parents: el.parent ? [el.parent] : [], tags: el.tags, attrs, description: el.description || undefined }
  })
  const edges = Object.values(m.relations).map((r, i) => {
    const { polarity, label } = splitPolarity(r.title)
    return {
      id: `e${i + 1}`,
      from: r.source,
      to: r.target,
      label: label || undefined,
      kind: r.kind ?? r.metadata?.type ?? undefined,
      dir: /** @type {'forward'} */ ('forward'),
      ...(polarity && { polarity }),
      tags: r.tags,
      attrs: { ...r.metadata },
    }
  })
  const flows = result.views
    .filter((v) => v._type === 'dynamic')
    .map((v) => ({ title: v.title ?? v.id, steps: v.edges.map((e) => ({ from: e.source, to: e.target, label: e.label ?? undefined })) }))
  return { graph: { nodes, edges, flows }, errors }
}

function identifier(title, taken) {
  let base = String(title)
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toLowerCase()
  if (!base || /^\d/.test(base) || KEYWORDS.has(base)) base = `e_${base}`
  let id = base.slice(0, 40)
  for (let i = 2; taken.has(id); i++) id = `${base.slice(0, 36)}_${i}`
  taken.add(id)
  return id
}

/** A metadata key LikeC4 accepts: ASCII identifier, never a keyword. */
const metaKey = (k) => {
  const key = String(k).normalize('NFD').replace(/\p{M}/gu, '').replace(/[^A-Za-z0-9_]/g, '_').replace(/^(\d)/, 'k$1') || 'key'
  return KEYWORDS.has(key.toLowerCase()) ? `${key}_` : key
}
const quote = (s) => `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`

function kindOf(node, isGroup) {
  const t = String(node.type ?? '').toLowerCase()
  if (KINDS.includes(t)) return t
  if (isGroup) return 'system'
  if (/\b(person|personne|acteur|actor|user|people|individu|human|humain)/.test(t)) return 'person'
  if (/\bextern/.test(t)) return 'external'
  if (/\b(data|database|base|table|bucket|queue|topic|stock|dataset|db|donn)/.test(t)) return 'data'
  if (/\b(doc|texte|text|law|loi|article|report|rapport)/.test(t)) return 'doc'
  return 'component'
}

/** @param {import('../graph.mjs').Graph} graph */
export function serializeLikeC4(graph) {
  const fqn = new Map()
  const scopes = new Map()
  const byId = new Map(graph.nodes.map((n) => [n.id, n]))
  const order = []
  const visit = (node) => {
    const parent = node.parents[0]
    const taken = scopes.get(parent ?? '') ?? new Set()
    scopes.set(parent ?? '', taken)
    const local = identifier(node.title, taken)
    fqn.set(node.id, parent ? `${fqn.get(parent)}.${local}` : local)
    order.push(node)
    for (const child of graph.nodes.filter((n) => n.parents[0] === node.id)) visit(child)
  }
  for (const root of graph.nodes.filter((n) => n.parents.length === 0)) visit(root)
  const lines = ['// diagram v1', 'model {']
  const emit = (node, depth) => {
    const pad = '  '.repeat(depth)
    const children = graph.nodes.filter((n) => n.parents[0] === node.id)
    const local = /** @type {string} */ (fqn.get(node.id)).split('.').at(-1)
    const tags = node.tags.filter((t) => DECLARED_TAGS.has(t))
    const meta = { ...node.attrs }
    delete meta.tech
    const others = node.tags.filter((t) => !DECLARED_TAGS.has(t))
    if (others.length) meta.tags = others.join(', ')
    const kind = kindOf(node, children.length > 0)
    if (node.type && String(node.type).toLowerCase() !== kind) meta.type = String(node.type)
    if (node.parents.length > 1) meta.also = node.parents.slice(1).map((p) => byId.get(p)?.title).join(', ')
    const body = [
      ...(tags.length ? [tags.map((t) => `#${t}`).join(' ')] : []),
      ...(node.description ? [`description ${quote(node.description)}`] : []),
      ...(node.attrs.tech ? [`technology ${quote(node.attrs.tech)}`] : []),
    ]
    const head = `${pad}${local} = ${kind} ${quote(node.title)}`
    if (!body.length && !Object.keys(meta).length && !children.length) return lines.push(head)
    lines.push(`${head} {`)
    for (const b of body) lines.push(`${pad}  ${b}`)
    if (Object.keys(meta).length) {
      lines.push(`${pad}  metadata {`)
      for (const [k, v] of Object.entries(meta)) lines.push(`${pad}    ${metaKey(k)} ${quote(v)}`)
      lines.push(`${pad}  }`)
    }
    for (const child of children) emit(child, depth + 1)
    lines.push(`${pad}}`)
  }
  for (const root of graph.nodes.filter((n) => n.parents.length === 0)) emit(root, 1)
  const ancestorOf = (a, b) => b.startsWith(a + '.') || a.startsWith(b + '.')
  const relation = (from, to, e) => {
    const a = fqn.get(from)
    const b = fqn.get(to)
    if (!a || !b || a === b || ancestorOf(a, b)) return
    const arrow = e.kind === 'async' || e.kind === 'data' ? `-[${e.kind}]->` : '->'
    const label = [e.polarity === '-' ? '-' : e.polarity, e.label].filter(Boolean).join(' ')
    const tags = e.tags.filter((t) => DECLARED_TAGS.has(t))
    const meta = { ...e.attrs }
    if (e.kind && e.kind !== 'async' && e.kind !== 'data') meta.type = e.kind
    if (e.dir === 'none') meta.direction = 'none'
    if (e.weight != null) meta.weight = String(e.weight)
    const others = e.tags.filter((t) => !DECLARED_TAGS.has(t))
    if (others.length) meta.tags = others.join(', ')
    const head = `  ${a} ${arrow} ${b}${label ? ` ${quote(label)}` : ''}`
    if (!tags.length && !Object.keys(meta).length) return lines.push(head)
    lines.push(`${head} {`)
    if (tags.length) lines.push(`    ${tags.map((t) => `#${t}`).join(' ')}`)
    if (Object.keys(meta).length) {
      lines.push('    metadata {')
      for (const [k, v] of Object.entries(meta)) lines.push(`      ${metaKey(k)} ${quote(v)}`)
      lines.push('    }')
    }
    lines.push('  }')
  }
  for (const e of graph.edges) {
    relation(e.from, e.to, e)
    if (e.dir === 'both') relation(e.to, e.from, e)
  }
  lines.push('}')
  if (graph.flows.length) {
    lines.push('', 'views {')
    graph.flows.forEach((flow, i) => {
      lines.push(`  dynamic view flow${i + 1} {`, `    title ${quote(flow.title)}`)
      for (const s of flow.steps) if (fqn.get(s.from) && fqn.get(s.to)) lines.push(`    ${fqn.get(s.from)} -> ${fqn.get(s.to)}${s.label ? ` ${quote(s.label)}` : ''}`)
      lines.push('  }')
    })
    lines.push('}')
  }
  return lines.join('\n') + '\n'
}

export default {
  name: 'likec4',
  label: 'LikeC4 (format v1 actuel)',
  fence: 'likec4',
  parse: parseLikeC4,
  serialize: serializeLikeC4,
}
