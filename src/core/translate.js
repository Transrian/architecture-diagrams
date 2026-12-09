// @ts-check
// Translate a `diagram v2` graph into LikeC4 `// diagram v1` text: stable readable ids, per-line origin so
// engine errors point back at the v2 file, and errors for the relations LikeC4 cannot draw. Pure, deterministic.
import { KINDS, MARKS, STATES } from './vocab.js'
import { indexGraph } from './graph.js'
import { hashId, idAllocator, metaKey, quote, slug } from './translate-ids.js'

/** @typedef {import('./graph.js').Graph} Graph */
/** @typedef {{message: string, line: number, character: number}} Diagnostic */
/** @typedef {{likec4: string, origin: number[], names: Record<string, string>, fqnOf: Record<string, string>,
 *   errors: Diagnostic[], notes: Diagnostic[]}} Translation */
/** @typedef {{idx: import('./graph.js').GraphIndex, byId: Map<string, import('./graph.js').Node>,
 *   edgeById: Map<string, import('./graph.js').Edge>, kids: Map<string, import('./graph.js').Node[]>,
 *   names: Record<string, string>, fqnOf: Record<string, string>, lines: string[], origin: number[],
 *   errors: Diagnostic[], notes: Diagnostic[], refs: Map<string, string[]>}} Context */

/** `icon none` or `pack:name`, as the engine requires. */
const ICON = /^(none|[a-z0-9-]+:[a-z0-9-]+)$/i
/** Tags the engine declares: a state or a mark, lowercase. */
const STATE_TAGS = new Set([...STATES, ...MARKS])
/** The relation kinds the engine declares: they become the arrow, not metadata. */
const ARROW_KINDS = new Set(['async', 'data'])

/** LikeC4 kind of a node: the written kind, `system` for a group, else a guess from the type words. */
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

/** State/mark tags become a `#tag` line; the rest go to `diagram_tags`, deduplicated in file order. */
function tagParts(tags) {
  const line = []
  const other = []
  const seen = new Set()
  for (const tag of tags) {
    const key = String(tag).toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    if (STATE_TAGS.has(key)) line.push(key)
    else other.push(String(tag))
  }
  return { line: line.length ? line.map((t) => `#${t}`).join(' ') : '', other }
}

/** The metadata block as relative lines: `metadata {`, entries, `}`. */
const metaLines = (meta) =>
  meta.length ? ['metadata {', ...meta.map(([k, v]) => `  ${k} ${quote(v)}`), '}'] : []

/** Ids, names and diagram_refs: links to links are listed in the link they point at, not drawn.
 * @param {Graph} graph @returns {Context} */
function prepare(graph) {
  const idx = indexGraph(graph)
  const byId = new Map(graph.nodes.map((n) => [n.id, n]))
  const edgeById = new Map(graph.edges.map((e) => [e.id, e]))
  const kids = new Map()
  for (const n of graph.nodes) {
    const p = n.parents[0]
    if (!p || !byId.has(p)) continue
    const list = kids.get(p) ?? []
    kids.set(p, [...list, n])
  }
  const names = /** @type {Record<string, string>} */ ({})
  const fqnOf = /** @type {Record<string, string>} */ ({})
  const allocators = new Map()
  /** @param {import('./graph.js').Node} node */
  const visit = (node) => {
    const scope = node.parents[0] ?? ''
    if (!allocators.has(scope)) allocators.set(scope, idAllocator())
    const local = allocators.get(scope)(node.title)
    const fqn = scope ? `${fqnOf[scope]}.${local}` : local
    fqnOf[node.id] = fqn
    names[fqn] = idx.path(node.id)
    for (const child of kids.get(node.id) ?? []) visit(child)
  }
  for (const n of graph.nodes) if (!n.parents.length || !byId.has(n.parents[0])) visit(n)

  const refs = new Map()
  const referrers = []
  const refEnd = (id) => {
    const node = byId.get(id)
    const edge = edgeById.get(id)
    return node ? node.title : edge ? `(${byId.get(edge.from)?.title ?? edge.from} -> ${byId.get(edge.to)?.title ?? edge.to})` : id
  }
  for (const e of graph.edges) {
    if (!edgeById.has(e.from) && !edgeById.has(e.to)) continue
    referrers.push(e)
    const arrow = e.dir === 'both' ? '<->' : e.dir === 'none' ? '--' : '->'
    const label = [e.polarity, e.label ?? ''].filter(Boolean).join(' ')
    const text = `${refEnd(e.from)} ${arrow} ${refEnd(e.to)}${label ? ` : ${label}` : ''}`
    for (const end of [e.from, e.to]) if (edgeById.has(end) && !byId.has(end)) refs.set(end, [...(refs.get(end) ?? []), text])
  }
  const notes = []
  if (referrers.length)
    notes.push({
      message: `${referrers.length} link(s) point at other links: they are listed in the details of the link ` +
        `they point at, not drawn.`,
      line: referrers[0].line, character: 1,
    })
  return { idx, byId, edgeById, kids, names, fqnOf, lines: [], origin: [], errors: [], notes, refs }
}

/** A problem with a link between two elements (self or containment), or null. */
function linkProblem(ctx, from, to, line) {
  if (from === to) return { message: `"${ctx.idx.path(from)}" links to itself`, line, character: 1 }
  const a = ctx.fqnOf[from]
  const b = ctx.fqnOf[to]
  const [group, inner] = a.startsWith(b + '.') ? [b, a] : b.startsWith(a + '.') ? [a, b] : [null, null]
  if (!group) return null
  return {
    message: `"${ctx.names[group]}" contains "${ctx.names[inner]}": a group cannot link to its own content; link the parts instead`,
    line, character: 1,
  }
}

/** One element: head, body lines in rule order, children, closing brace. */
function emitElement(ctx, node, depth) {
  const pad = '  '.repeat(depth)
  const children = ctx.kids.get(node.id) ?? []
  const kind = kindOf(node, children.length > 0)
  const body = []
  const { line, other } = tagParts(node.tags)
  if (line) body.push(line)
  if (node.description) body.push(`description ${quote(node.description)}`)
  if (node.attrs.tech) body.push(`technology ${quote(node.attrs.tech)}`)
  if (node.attrs.icon && ICON.test(node.attrs.icon)) body.push(`icon ${node.attrs.icon}`)
  if (node.attrs.icon && !ICON.test(node.attrs.icon))
    ctx.errors.push({ message: 'icon must be "none" or "pack:name" (for example aws:lambda)', line: node.line, character: 1 })
  const meta = []
  for (const [k, v] of Object.entries(node.attrs)) if (k !== 'tech' && k !== 'icon') meta.push([metaKey(k), v])
  if (node.type && node.type.toLowerCase() !== kind) meta.push(['diagram_type', node.type])
  if (other.length) meta.push(['diagram_tags', other.join(', ')])
  if (node.parents.length > 1) meta.push(['diagram_also', node.parents.slice(1).map((p) => ctx.idx.path(p)).join(', ')])
  body.push(...metaLines(meta))
  const head = `${pad}${ctx.fqnOf[node.id].split('.').at(-1)} = ${kind} ${quote(node.title)}`
  if (!body.length && !children.length) return put(ctx, head, node.line)
  put(ctx, `${head} {`, node.line)
  for (const b of body) put(ctx, `${pad}  ${b}`, node.line)
  for (const child of children) emitElement(ctx, child, depth + 1)
  put(ctx, `${pad}}`, node.line)
}

/** One relation (and its reverse when `dir` is `both`), unless it cannot be drawn.
 * Body lines in rule order: tags, description, technology, metadata. */
function emitRelation(ctx, e) {
  const problem = linkProblem(ctx, e.from, e.to, e.line)
  if (problem) {
    ctx.errors.push(problem)
    return
  }
  const body = []
  const { line, other } = tagParts(e.tags)
  if (line) body.push(line)
  if (e.attrs.description) body.push(`description ${quote(e.attrs.description)}`)
  if (e.attrs.tech) body.push(`technology ${quote(e.attrs.tech)}`)
  const meta = []
  for (const [k, v] of Object.entries(e.attrs)) if (!['tech', 'description', 'weight'].includes(k)) meta.push([metaKey(k), v])
  if (e.kind && !ARROW_KINDS.has(e.kind)) meta.push(['diagram_type', e.kind])
  if (other.length) meta.push(['diagram_tags', other.join(', ')])
  if (e.dir !== 'forward') meta.push(['diagram_direction', e.dir])
  if (e.polarity) meta.push(['diagram_polarity', e.polarity])
  if (e.weight != null) meta.push(['diagram_weight', String(e.weight)])
  const refList = ctx.refs.get(e.id)
  if (refList?.length) meta.push(['diagram_refs', refList.join('; ')])
  body.push(...metaLines(meta))
  const arrow = e.kind && ARROW_KINDS.has(e.kind) ? `-[${e.kind}]->` : '->'
  const label = [e.polarity, e.label ?? ''].filter(Boolean).join(' ')
  /** @param {string} a @param {string} b */
  const emit = (a, b) => {
    const head = `  ${a} ${arrow} ${b}${label ? ` ${quote(label)}` : ''}`
    if (!body.length) return put(ctx, head, e.line)
    put(ctx, `${head} {`, e.line)
    for (const l of body) put(ctx, `    ${l}`, e.line)
    put(ctx, '  }', e.line)
  }
  emit(ctx.fqnOf[e.from], ctx.fqnOf[e.to])
  if (e.dir === 'both') emit(ctx.fqnOf[e.to], ctx.fqnOf[e.from])
}

/** One dynamic view: id, title, steps, parallel blocks. Step attrs are not emitted (known limitation). */
function emitFlow(ctx, flow, taken) {
  /** @param {import('./graph.js').Step} step @param {string} pad */
  const stepLine = (step, pad) =>
    put(ctx, `${pad}${ctx.fqnOf[step.from]} -> ${ctx.fqnOf[step.to]}${step.label ? ` ${quote(step.label)}` : ''}`, step.line)
  const base = `flow_${slug(flow.title) || hashId(flow.title).slice(2)}`
  let id = base
  for (let i = 2; taken.has(id); i++) id = `${base}_${i}`
  taken.add(id)
  ctx.names[id] = flow.title
  put(ctx, `  dynamic view ${id} {`, flow.line)
  put(ctx, `    title ${quote(flow.title)}`, flow.line)
  const blocks = []
  for (const step of flow.steps)
    step.index != null && blocks.at(-1)?.index === step.index
      ? blocks.at(-1).steps.push(step)
      : blocks.push({ index: step.index, steps: [step] })
  for (const block of blocks) {
    const valid = block.steps.filter((step) => {
      const problem = stepProblem(ctx, step)
      if (problem) ctx.errors.push(problem)
      return !problem
    })
    if (valid.length === 1) stepLine(valid[0], '    ')
    else if (valid.length > 1) {
      put(ctx, '    parallel {', block.steps[0].line)
      for (const step of valid) stepLine(step, '      ')
      put(ctx, '    }', block.steps[0].line)
    }
  }
  put(ctx, '  }', flow.line)
}

/** A step problem (endpoint that is a link, self or containment), or null. */
function stepProblem(ctx, step) {
  if (!ctx.byId.has(step.from) || !ctx.byId.has(step.to))
    return { message: 'a flow step must link two elements', line: step.line, character: 1 }
  return linkProblem(ctx, step.from, step.to, step.line)
}

/** Append one line with its origin. @param {Context} ctx @param {string} text @param {number} line */
function put(ctx, text, line) {
  ctx.lines.push(text)
  ctx.origin.push(line)
}

/** @param {Graph} graph @returns {Translation} */
export function translate(graph) {
  const ctx = prepare(graph)
  put(ctx, '// diagram v1', 0)
  put(ctx, 'model {', 0)
  for (const n of graph.nodes) if (!n.parents.length || !ctx.byId.has(n.parents[0])) emitElement(ctx, n, 1)
  const edgeRef = (id) => ctx.edgeById.has(id) && !ctx.byId.has(id)
  for (const e of graph.edges) if (!edgeRef(e.from) && !edgeRef(e.to)) emitRelation(ctx, e)
  put(ctx, '}', 0)
  if (graph.flows.length) {
    const taken = new Set()
    put(ctx, 'views {', graph.flows[0].line)
    for (const flow of graph.flows) emitFlow(ctx, flow, taken)
    put(ctx, '}', graph.flows[0].line)
  }
  return { likec4: ctx.lines.join('\n') + '\n', origin: ctx.origin, names: ctx.names, fqnOf: ctx.fqnOf,
    errors: ctx.errors, notes: ctx.notes }
}
