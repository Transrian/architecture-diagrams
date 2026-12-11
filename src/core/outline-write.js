// @ts-check
/** @typedef {import('./graph.js').Graph} Graph */
// `diagram v2` serializer: rebuilds an outline that the tolerant parser reads back
// into the same graph (titles, parents, edges, flow steps and their step numbers, views).
import { ATTR } from './outline.js'
import { makeResolver } from './graph.js'

const RISKY = /(^["`#*•\-[]|^\d+[.)]\s|\s(->|<-|<->|--)\s|:\s|:$|\s#|\[|"$|^(flow|flux|view|vue)\s*:)/i

/** Quote a title when the tolerant reader could misread it. */
export function quoteTitle(title) {
  return RISKY.test(title) || ATTR.test(title) ? `"${title.replace(/(["\\])/g, '\\$1')}"` : title
}

const arrowOf = (e) => (e.dir === 'both' ? '<->' : e.dir === 'none' ? '--' : '->')

/** @param {Graph} graph
 * @returns {string} */
export function serializeOutline(graph) {
  const lines = ['// diagram v2']
  const resolver = makeResolver(graph)
  const titleCount = new Map()
  for (const n of graph.nodes) titleCount.set(n.title, (titleCount.get(n.title) ?? 0) + 1)
  const ref = (id) => {
    const node = graph.nodes.find((n) => n.id === id)
    if (node) return quoteTitle(titleCount.get(node.title) > 1 ? resolver.path(id) : node.title)
    const edge = graph.edges.find((e) => e.id === id)
    return edge ? `(${ref(edge.from)} ${arrowOf(edge)} ${ref(edge.to)})` : id
  }
  const emit = (node, depth) => {
    const pad = '  '.repeat(depth)
    const tech = node.attrs.tech ? `, ${node.attrs.tech}` : ''
    const type = node.type || tech ? ` [${node.type ?? 'element'}${tech}]` : ''
    const tags = node.tags.map((t) => ` #${t}`).join('')
    const desc = node.description ? ` "${node.description.replace(/(["\\])/g, '\\$1')}"` : ''
    lines.push(`${pad}${quoteTitle(node.title)}${type}${tags}${desc}`)
    const also = node.parents.slice(1).map((p) => ref(p).replace(/^"|"$/g, ''))
    if (also.length) lines.push(`${pad}  also: ${also.join(', ')}`)
    for (const [k, v] of Object.entries(node.attrs)) if (k !== 'tech') lines.push(`${pad}  ${k}: ${v}`)
    for (const child of graph.nodes.filter((n) => n.parents[0] === node.id)) emit(child, depth + 1)
  }
  for (const root of graph.nodes.filter((n) => n.parents.length === 0)) emit(root, 0)
  if (graph.edges.length) lines.push('')
  for (const e of graph.edges) {
    const kind = e.kind ? ` [${e.kind}]` : ''
    const tags = e.tags.map((t) => ` #${t}`).join('')
    const label = [e.polarity === '-' ? '-' : e.polarity, e.label].filter(Boolean).join(' ')
    lines.push(`${ref(e.from)} ${arrowOf(e)} ${ref(e.to)}${kind}${tags}${label ? ` : ${label}` : ''}`)
    const attrs = { ...e.attrs, ...(e.weight != null && { weight: String(e.weight) }) }
    for (const [k, v] of Object.entries(attrs)) lines.push(`  ${k}: ${v}`)
  }
  for (const flow of graph.flows) {
    lines.push('', `flow: ${flow.title}`)
    for (const s of flow.steps)
      lines.push(`  ${s.index != null ? `${s.index}.` : '-'} ${ref(s.from)} -> ${ref(s.to)}${s.label ? ` : ${s.label}` : ''}`)
  }
  for (const view of graph.views ?? []) {
    const desc = view.description ? ` "${view.description.replace(/(["\\])/g, '\\$1')}"` : ''
    lines.push('', `view: ${quoteTitle(view.title)}${desc}`)
    for (const id of view.ids) lines.push(`  ${ref(id)}`)
  }
  return lines.join('\n') + '\n'
}
