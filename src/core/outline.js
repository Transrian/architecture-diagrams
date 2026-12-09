// @ts-check
/**
 * @typedef {import('./graph.js').Graph} Graph
 * @typedef {import('./graph.js').Node} Node
 * @typedef {import('./graph.js').Edge} Edge
 */
// `diagram v2` outline parser: an indented list of elements, then links, then flows.
// Tolerant of bullets, tabs, a missing header and accent/case slips: a tolerant name read is a note,
// a structural slip an error. Lines are 0-based.
import { emptyGraph, idMaker, makeResolver, splitPolarity } from './graph.js'

/** @typedef {{message: string, line: number, character: number}} Diagnostic */
/** @typedef {{graph: Graph, errors: Diagnostic[], notes: Diagnostic[]}} ParseResult */
/** @typedef {{indent: number, kind: 'node' | 'link' | 'flow', ref: any}} Frame */
/** @typedef {{from: string, to: string, label: string, kind: string | undefined, tags: string[], arrow: string}} ParsedLink */
/** @typedef {{edge: Edge, link: ParsedLink, line: number}} RawLink */
/** @typedef {{node: Node, refs: string[], line: number}} AlsoRef */
/** @typedef {{stack: Frame[], graph: Graph, rawLinks: RawLink[], pendingAlso: AlsoRef[],
 *   errors: Diagnostic[], notes: Diagnostic[], ids: {node: () => string, edge: () => string}}} State */

/** Whitespace-flanked arrow: the separator of a link line. */
const ARROW = /^\s(<->|->|<-|--)\s/
/** `key: value` with a lowercase key, a bare `key:`, or a known key in any case. */
export const ATTR = /^(\p{Ll}[\p{Ll}\p{N}_]*)\s*:\s+(.*)$|^(\p{Ll}[\p{Ll}\p{N}_]*):$/u
const KNOWN_KEYS = new Set([
  'why', 'source', 'decided', 'proof', 'description', 'tech', 'technology', 'also', 'weight', 'when',
  'confidence', 'note', 'owner', 'url',
])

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
  // A leading quoted part is the whole title only when nothing, a [type], a #tag or a description follows.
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

/** Indentation, body and (for numbered bullets) the written step index of a line. */
function classifyLine(raw) {
  const expanded = raw.replace(/\t/g, '    ')
  let indent = /** @type {RegExpExecArray} */ (/^ */.exec(expanded))[0].length
  let body = expanded.slice(indent)
  let index = null
  const bullet = /^([-*•]|\d+[.)])\s+/.exec(body)
  if (bullet) {
    const num = /^(\d+)[.)]/.exec(bullet[0])
    index = num ? Number(num[1]) : null
    indent += bullet[0].length
    body = body.slice(bullet[0].length)
  }
  return { indent, body, index }
}

function fail(state, line, message) {
  state.errors.push({ message, line, character: 1 })
}

/** Details under a flow step (when:, why: …) stay on the step. @returns {boolean} whether it was used */
function stepDetail(owner, body) {
  if (!owner || owner.kind !== 'flow' || !owner.ref.steps.length) return false
  const attr = attributeOf(body)
  if (!attr) return false
  const step = owner.ref.steps.at(-1)
  step.attrs = { ...step.attrs, [(attr[1] ?? attr[3]).toLowerCase()]: unquote(attr[2] ?? '') }
  return true
}

/** A line of tags alone ("#assumed") adds them to the element or link above. @returns {boolean} */
function tagLine(owner, body) {
  if (!owner || owner.kind === 'flow' || !/^(#[\p{L}\p{N}_-]+\s*)+$/u.test(body)) return false
  owner.ref.tags.push(...body.split(/\s+/).map((t) => t.slice(1)).filter(Boolean))
  return true
}

/** `key: value` under an element or a link; `also:` adds parents, `technology:` becomes tech. @returns {boolean} */
function attribute(state, owner, body, line) {
  if (!owner || owner.kind === 'flow') return false
  const attr = attributeOf(body)
  if (!attr) return false
  const key = (attr[1] ?? attr[3]).toLowerCase()
  const value = unquote(attr[2] ?? '')
  if (owner.kind === 'node' && key === 'also')
    state.pendingAlso.push({ node: owner.ref, refs: value.split(',').map((s) => s.trim()).filter(Boolean), line })
  else if (key === 'description' && owner.kind === 'node') owner.ref.description = value
  else owner.ref.attrs[key === 'technology' ? 'tech' : key] = value
  return true
}

/** A `flow:` header at the left margin starts a flow. @returns {boolean} */
function flowHeader(state, body, indent, line) {
  if (indent !== 0 || !/^(flow|flux)\s*:\s*\S/i.test(body)) return false
  const flow = { title: unquote(body.replace(/^(flow|flux)\s*:\s*/i, '')), steps: [], line }
  state.graph.flows.push(flow)
  state.stack.push({ indent, kind: 'flow', ref: flow })
  return true
}

/** A flow step must be a link; its written number marks parallel steps. */
function flowStep(state, owner, link, index, line) {
  if (!link) return fail(state, line, 'a flow step must be a link "A -> B : label"')
  owner.ref.steps.push({ ...link, index, line, attrs: {} })
}

/** A link line becomes a raw edge; endpoint titles are resolved later. */
function addLink(state, link, indent, line) {
  const edge = { id: state.ids.edge(), from: '', to: '', label: link.label, kind: link.kind, dir: 'forward',
    tags: link.tags, attrs: {}, line }
  state.rawLinks.push({ edge, link, line })
  state.stack.push({ indent, kind: 'link', ref: edge })
}

/** An element line; indentation makes it a child of the open group. */
function addElement(state, body, owner, indent, line) {
  const el = parseElement(body)
  if (!el.title) return fail(state, line, 'element without a title')
  const node = { id: state.ids.node(), title: el.title, type: el.type, parents: owner ? [owner.ref.id] : [],
    tags: el.tags, attrs: el.tech ? { tech: el.tech } : {}, description: el.description, line }
  state.graph.nodes.push(node)
  state.stack.push({ indent, kind: 'node', ref: node })
}

/** One source line: classify it, then hand it to the first handler that fits. */
function handleLine(state, raw, line) {
  if (!raw.trim() || /^\s*(\/\/|```)/.test(raw)) return
  const { indent, body, index } = classifyLine(raw)
  while (state.stack.length && state.stack.at(-1).indent >= indent) state.stack.pop()
  const owner = state.stack.at(-1)
  if (stepDetail(owner, body)) return
  if (tagLine(owner, body)) return
  if (attribute(state, owner, body, line)) return
  if (flowHeader(state, body, indent, line)) return
  const link = parseLink(body)
  if (owner?.kind === 'flow') return flowStep(state, owner, link, index, line)
  if (link) return addLink(state, link, indent, line)
  if (owner?.kind === 'link') return fail(state, line, 'under a link, only attributes "key: value" are allowed')
  addElement(state, body, owner, indent, line)
}

/**
 * Parse a `// diagram v2` outline (the `// diagram v2` header is a plain comment the engine
 * checks itself); a tolerant name read is a note: `"File SQS" read as "Services/File SQS lumen-jobs"`.
 *
 * @param {string} text
 * @returns {ParseResult}
 */
export function parseOutline(text) {
  const state = /** @type {State} */ ({
    graph: emptyGraph(),
    stack: [],
    rawLinks: [],
    pendingAlso: [],
    errors: [],
    notes: [],
    ids: { node: idMaker('n'), edge: idMaker('e') },
  })
  text.replace(/\r/g, '').split('\n').forEach((raw, i) => handleLine(state, raw, i))
  resolveReferences(state)
  return { graph: state.graph, errors: state.errors, notes: state.notes }
}

/** Resolve `also:` parents, link endpoints and flow steps; report notes for tolerant reads. */
function resolveReferences(state) {
  const { graph, errors, notes, rawLinks, pendingAlso } = state
  const seen = new Map()
  const note = (ref, guessed, line) => {
    if (!guessed) return
    const at = seen.get(line) ?? new Set()
    if (at.has(ref)) return
    at.add(ref)
    seen.set(line, at)
    notes.push({ message: `"${ref}" read as "${guessed}"`, line, character: 1 })
  }
  let resolver = makeResolver(graph)
  for (const { node, refs, line } of pendingAlso) {
    for (const ref of refs) {
      const hit = resolver.resolve(ref)
      if ('error' in hit) errors.push({ message: `also: ${hit.error}`, line, character: 1 })
      else {
        note(ref, hit.guessed, line)
        if (!node.parents.includes(hit.id)) node.parents.push(hit.id)
      }
    }
  }
  for (const { edge, link, line } of rawLinks) {
    const from = resolver.resolve(link.from)
    const to = resolver.resolve(link.to)
    for (const hit of [from, to]) if ('error' in hit) errors.push({ message: hit.error, line, character: 1 })
    if ('error' in from || 'error' in to) continue
    note(link.from, from.guessed, line)
    note(link.to, to.guessed, line)
    applyLink(edge, link, from, to)
    graph.edges.push(edge)
    resolver = makeResolver(graph)
  }
  for (const flow of graph.flows) {
    flow.steps = flow.steps.flatMap((step) => {
      const from = resolver.resolve(step.from)
      const to = resolver.resolve(step.to)
      for (const hit of [from, to]) if ('error' in hit) errors.push({ message: hit.error, line: step.line, character: 1 })
      if ('error' in from || 'error' in to) return []
      note(step.from, from.guessed, step.line)
      note(step.to, to.guessed, step.line)
      const swap = step.arrow === '<-'
      return [
        { from: (swap ? to : from).id, to: (swap ? from : to).id, label: step.label, index: step.index,
          line: step.line, attrs: step.attrs, arrow: step.arrow },
      ]
    })
  }
}

/** Fill in a raw edge once both endpoints resolved. */
function applyLink(edge, link, from, to) {
  const reverse = link.arrow === '<-'
  edge.from = reverse ? to.id : from.id
  edge.to = reverse ? from.id : to.id
  edge.dir = link.arrow === '<->' ? 'both' : link.arrow === '--' ? 'none' : 'forward'
  const { polarity, label } = splitPolarity(edge.label)
  edge.label = label
  if (polarity) edge.polarity = polarity
  if (edge.attrs.weight && Number.isFinite(Number(edge.attrs.weight))) edge.weight = Number(edge.attrs.weight)
}
