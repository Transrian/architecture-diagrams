// @ts-check
// Draft "diagram v2" format: an indented list of elements, then one line per link.
// Deliberately tolerant: bullets, tabs, a missing header and accent/case slips are accepted.
import { emptyGraph, idMaker, makeResolver, splitPolarity } from '../graph.mjs'

const ARROW = /^\s(<->|->|<-|--)\s/
const ATTR = /^(\p{Ll}[\p{Ll}\p{N}_]*)\s*:\s+(.*)$|^(\p{Ll}[\p{Ll}\p{N}_]*):$/u
const KNOWN_KEYS = new Set(['why', 'source', 'decided', 'proof', 'description', 'tech', 'technology', 'also', 'weight', 'when', 'confidence', 'note', 'owner', 'url'])

/** Position of `ch` outside quotes, brackets and parentheses, from `start`. */
function topLevel(text, test, start = 0) {
  let quote = ''
  let depth = 0
  for (let i = start; i < text.length; i++) {
    const c = text[i]
    if (quote) {
      if (c === '\\') i++
      else if (c === quote) quote = ''
    } else if (c === '"' || c === '`') quote = c
    else if (c === '(' || c === '[') depth++
    else if ((c === ')' || c === ']') && depth > 0) depth--
    else if (depth === 0 && test(text, i)) return i
  }
  return -1
}

const unquote = (s) => {
  const t = s.trim()
  return /^(["`]).*\1$/.test(t) ? t.slice(1, -1).replace(/\\(["`\\])/g, '$1') : t
}

/** "key: value" (lowercase key, or a known key in any case), or null. */
function attributeOf(body) {
  const strict = ATTR.exec(body)
  if (strict) return strict
  const loose = /^([A-Za-z]+)\s*:\s+(.*)$/.exec(body)
  return loose && KNOWN_KEYS.has(loose[1].toLowerCase()) ? loose : null
}

/** Split "Title [type, tech] #tag "description"" into its parts. */
function parseElement(text) {
  let rest = text.trim()
  let title = ''
  const quoted = /^"((?:[^"\\]|\\.)*)"/.exec(rest) ?? /^`([^`]*)`/.exec(rest)
  // A leading quoted part is the whole title only when the line goes on with nothing, a [type], a #tag
  // or a description: `"quoted" gateway` is one plain title that happens to start with quotes.
  if (quoted && /^(\s*$|\s+[[#"`])/.test(rest.slice(quoted[0].length))) {
    title = quoted[1].replace(/\\(["\\])/g, '$1')
    rest = rest.slice(quoted[0].length)
  }
  let description
  const desc = /"((?:[^"\\]|\\.)*)"\s*$/.exec(rest)
  if (desc) {
    description = desc[1].replace(/\\(["\\])/g, '$1')
    rest = rest.slice(0, desc.index)
  }
  let type
  let tech
  const bracket = /\s\[([^\]]*)\]|^\[([^\]]*)\]/.exec(rest)
  if (bracket) {
    const parts = (bracket[1] ?? bracket[2]).split(',').map((p) => p.trim()).filter(Boolean)
    type = parts[0]
    tech = parts.slice(1).join(', ') || undefined
    rest = rest.slice(0, bracket.index) + ' ' + rest.slice(bracket.index + bracket[0].length)
  }
  const tags = []
  rest = rest.replace(/(^|\s)#([\p{L}\p{N}_-]+)/gu, (_, sp, tag) => {
    tags.push(tag)
    return sp
  })
  if (!title) title = rest.trim()
  return { title: title.trim(), type, tech, tags, description }
}

/** Parse "A -> B [kind] #tag : label" into its raw parts, or null. */
function parseLink(text) {
  const arrowAt = topLevel(text, (s, i) => ARROW.test(s.slice(i, i + 5)) && /\s/.test(s[i]))
  if (arrowAt < 0) return null
  const arrow = /** @type {RegExpExecArray} */ (ARROW.exec(text.slice(arrowAt)))[1]
  const left = text.slice(0, arrowAt)
  let right = text.slice(arrowAt + arrow.length + 2)
  let label = ''
  const colon = topLevel(right, (s, i) => s[i] === ':' && (i + 1 === s.length || /\s/.test(s[i + 1])))
  if (colon >= 0) {
    label = right.slice(colon + 1).trim()
    right = right.slice(0, colon)
  }
  const target = parseElement(right)
  return { from: unquote(left), to: target.title, kind: target.type, tags: target.tags, label: unquote(label), arrow }
}

/** @param {string} text */
export function parseOutline(text) {
  const errors = []
  const graph = emptyGraph()
  const nodeId = idMaker('n')
  const edgeId = idMaker('e')
  /** @type {{indent: number, kind: 'node' | 'link' | 'flow', ref: any}[]} */
  const stack = []
  const pendingAlso = []
  const rawLinks = []
  const lines = text.replace(/\r/g, '').split('\n')
  lines.forEach((raw, i) => {
    const lineNo = i + 1
    if (!raw.trim() || /^\s*(\/\/|```)/.test(raw)) return
    const expanded = raw.replace(/\t/g, '    ')
    let indent = /** @type {RegExpExecArray} */ (/^ */.exec(expanded))[0].length
    let body = expanded.slice(indent)
    const bullet = /^([-*•]|\d+[.)])\s+/.exec(body)
    if (bullet) {
      indent += bullet[0].length
      body = body.slice(bullet[0].length)
    }
    while (stack.length && stack.at(-1).indent >= indent) stack.pop()
    const owner = stack.at(-1)
    const attr = attributeOf(body)
    // Details under a flow step (when:, why:) are accepted and kept on the step.
    if (attr && owner?.kind === 'flow' && owner.ref.steps.length) {
      const step = owner.ref.steps.at(-1)
      step.attrs = { ...step.attrs, [(attr[1] ?? attr[3]).toLowerCase()]: unquote(attr[2] ?? '') }
      return
    }
    // A line of tags alone ("#assumed") under an element or a link adds them to it.
    if (owner && owner.kind !== 'flow' && /^(#[\p{L}\p{N}_-]+\s*)+$/u.test(body)) {
      owner.ref.tags.push(...body.split(/\s+/).map((t) => t.slice(1)).filter(Boolean))
      return
    }
    if (attr && owner && owner.kind !== 'flow') {
      const key = (attr[1] ?? attr[3]).toLowerCase()
      const value = unquote(attr[2] ?? '')
      if (owner.kind === 'node' && key === 'also') pendingAlso.push({ node: owner.ref, refs: value.split(',').map((s) => s.trim()).filter(Boolean), lineNo })
      else if (key === 'description' && owner.kind === 'node') owner.ref.description = value
      else owner.ref.attrs[key === 'technology' ? 'tech' : key] = value
      return
    }
    if (indent === 0 && /^(flow|flux)\s*:\s*\S/i.test(body)) {
      const flow = { title: unquote(body.replace(/^(flow|flux)\s*:\s*/i, '')), steps: [] }
      graph.flows.push(flow)
      stack.push({ indent, kind: 'flow', ref: flow })
      return
    }
    const link = parseLink(body)
    if (owner?.kind === 'flow') {
      if (!link) errors.push(`line ${lineNo}: a flow step must be a link "A -> B : label"`)
      else owner.ref.steps.push({ ...link, lineNo })
      return
    }
    if (link) {
      const edge = { id: edgeId(), from: '', to: '', label: link.label, kind: link.kind, dir: 'forward', tags: link.tags, attrs: {} }
      rawLinks.push({ edge, link, lineNo })
      stack.push({ indent, kind: 'link', ref: edge })
      return
    }
    if (owner?.kind === 'link') {
      errors.push(`line ${lineNo}: under a link, only attributes "key: value" are allowed`)
      return
    }
    const el = parseElement(body)
    if (!el.title) {
      errors.push(`line ${lineNo}: element without a title`)
      return
    }
    const node = {
      id: nodeId(),
      title: el.title,
      type: el.type,
      parents: owner ? [owner.ref.id] : [],
      tags: el.tags,
      attrs: el.tech ? { tech: el.tech } : {},
      description: el.description,
    }
    graph.nodes.push(node)
    stack.push({ indent, kind: 'node', ref: node })
  })
  resolveReferences(graph, rawLinks, pendingAlso, errors)
  return { graph, errors }
}

function resolveReferences(graph, rawLinks, pendingAlso, errors) {
  // Links first (a link can point at an earlier link), then extra parents.
  let resolver = makeResolver(graph)
  for (const { node, refs, lineNo } of pendingAlso) {
    for (const ref of refs) {
      const hit = resolver.resolve(ref)
      if ('error' in hit) errors.push(`line ${lineNo}: also: ${hit.error}`)
      else if (!node.parents.includes(hit.id)) node.parents.push(hit.id)
    }
  }
  for (const { edge, link, lineNo } of rawLinks) {
    const from = resolver.resolve(link.from)
    const to = resolver.resolve(link.to)
    for (const hit of [from, to]) if ('error' in hit) errors.push(`line ${lineNo}: ${hit.error}`)
    if ('error' in from || 'error' in to) continue
    const reverse = link.arrow === '<-'
    edge.from = reverse ? to.id : from.id
    edge.to = reverse ? from.id : to.id
    edge.dir = link.arrow === '<->' ? 'both' : link.arrow === '--' ? 'none' : 'forward'
    const { polarity, label } = splitPolarity(edge.label)
    edge.label = label
    if (polarity) edge.polarity = polarity
    if (edge.attrs.weight && Number.isFinite(Number(edge.attrs.weight))) edge.weight = Number(edge.attrs.weight)
    graph.edges.push(edge)
    resolver = makeResolver(graph)
  }
  for (const flow of graph.flows) {
    flow.steps = flow.steps.flatMap((step) => {
      const from = resolver.resolve(step.from)
      const to = resolver.resolve(step.to)
      for (const hit of [from, to]) if ('error' in hit) errors.push(`line ${step.lineNo}: ${hit.error}`)
      return 'error' in from || 'error' in to ? [] : [{ from: from.id, to: to.id, label: step.label }]
    })
  }
}

const RISKY = /(^["`#*•\-[]|^\d+[.)]\s|\s(->|<-|<->|--)\s|:\s|:$|\s#|\[|"$|^(flow|flux)\s*:)/i

/** Quote a title when the tolerant reader could misread it. */
function quoteTitle(title) {
  return RISKY.test(title) || ATTR.test(title) ? `"${title.replace(/(["\\])/g, '\\$1')}"` : title
}

/** @param {import('../graph.mjs').Graph} graph */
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
    flow.steps.forEach((s, i) => lines.push(`  ${i + 1}. ${ref(s.from)} -> ${ref(s.to)}${s.label ? ` : ${s.label}` : ''}`))
  }
  return lines.join('\n') + '\n'
}

const arrowOf = (e) => (e.dir === 'both' ? '<->' : e.dir === 'none' ? '--' : '->')

export default {
  name: 'outline',
  label: 'Liste indentée (brouillon v2)',
  fence: 'text',
  async parse(text) {
    return parseOutline(text)
  },
  serialize: serializeOutline,
}
