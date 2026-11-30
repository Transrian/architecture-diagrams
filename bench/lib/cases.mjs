// @ts-check
// Benchmark cases: loading, validation and conversion of the reference graph.
import { readdir, readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import YAML from 'yaml'
import { RULES } from '../../src/core/vocab.js'
import { graphErrors } from './graph.mjs'

export const CASES_DIR = new URL('../cases/', import.meta.url).pathname

/** Structures a case can exercise; the scorer reports one score per feature. */
export const FEATURES = [
  'hierarchy', 'exposure', 'deployment', 'async', 'flows', 'states', 'polarity', 'cycles', 'undirected',
  'reciprocity', 'asymmetry', 'weights', 'multi_membership', 'edge_on_edge', 'nary', 'logic', 'time',
  'attribution', 'uncertainty', 'stocks_flows', 'abstraction_levels', 'notation', 'scale', 'tricky_labels',
  'out_of_scope',
]
/** Features that describe the whole case rather than tagged items. */
const CASE_LEVEL = new Set(['hierarchy', 'scale', 'tricky_labels', 'out_of_scope', 'notation', 'cycles', 'flows'])
export const TASKS = ['create', 'update', 'qa', 'reorganize', 'memory']
export const DOMAINS = [
  'dev', 'infra', 'psychology', 'sociology', 'politics', 'history', 'law', 'biology', 'ecology', 'economics',
  'argumentation', 'organisation', 'investigation', 'literature', 'stress', 'scope',
]

const NODE_KEYS = new Set(['id', 'title', 'type', 'parent', 'tags', 'attrs', 'description', 'aliases', 'essential', 'check', 'features'])
const EDGE_KEYS = new Set(['id', 'from', 'to', 'label', 'kind', 'dir', 'polarity', 'weight', 'tags', 'attrs', 'essential', 'features'])
const UPDATE_KEYS = new Set(['id', 'instruction', 'add_nodes', 'remove_nodes', 'add_edges', 'remove_edges', 'rename', 'move', 'set_tags'])

/** Unknown keys usually mean a YAML slip (an unquoted comma in an inline map). */
function unknownKeys(items, known, where) {
  const out = []
  for (const item of items ?? []) {
    for (const k of Object.keys(item ?? {})) if (!known.has(k)) out.push(`${where} ${item.id ?? `${item.from} -> ${item.to}`}: unknown key "${k}" (quote values containing commas)`)
  }
  return out
}

const asList = (v) => (v == null ? [] : Array.isArray(v) ? v : [v])

/** Read every file under a directory, sorted, as {name, text}. */
async function readTree(dir, base = dir) {
  const out = []
  let entries = []
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    return out
  }
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...(await readTree(full, base)))
    else if (entry.isFile()) out.push({ name: path.relative(base, full), text: await readFile(full, 'utf8') })
  }
  return out
}

/** Load one case directory. */
export async function loadCase(dir) {
  const spec = YAML.parse(await readFile(path.join(dir, 'case.yaml'), 'utf8'))
  const corpus = await readTree(path.join(dir, 'corpus'))
  return { ...spec, dir, corpus }
}

/** Load all cases, optionally filtered by id prefixes ("01", "03-micro"). */
export async function loadCases(filter = []) {
  const names = (await readdir(CASES_DIR)).filter((n) => /^\d\d-/.test(n)).sort()
  const picked = filter.length ? names.filter((n) => filter.some((f) => n.startsWith(f))) : names
  const cases = []
  for (const name of picked) {
    const dir = path.join(CASES_DIR, name)
    if (!(await stat(dir)).isDirectory()) continue
    if (!(await stat(path.join(dir, 'case.yaml')).catch(() => null))) {
      console.error(`skipping ${name}: no case.yaml yet`)
      continue
    }
    cases.push(await loadCase(dir))
  }
  return cases
}

/** Gold nodes default to essential when they are leaves. */
function essentialOf(node, hasChildren) {
  return node.essential ?? !hasChildren
}

/**
 * The reference graph of a case (or of a case after updates), in the common shape.
 * Gold-only fields (aliases, essential, check, features) are kept on the nodes/edges.
 */
export function goldGraph(spec, gold = spec.gold) {
  const parentIds = new Set(gold.nodes.flatMap((n) => asList(n.parent)))
  const nodes = gold.nodes.map((n) => ({
    id: String(n.id),
    title: String(n.title),
    type: n.type,
    parents: asList(n.parent).map(String),
    tags: asList(n.tags),
    attrs: Object.fromEntries(Object.entries(n.attrs ?? {}).map(([k, v]) => [k, String(v)])),
    description: n.description,
    aliases: asList(n.aliases).map(String),
    essential: essentialOf(n, parentIds.has(n.id)),
    check: asList(n.check),
    features: asList(n.features),
  }))
  const edges = (gold.edges ?? []).map((e, i) => ({
    id: String(e.id ?? `g${i + 1}`),
    from: String(e.from),
    to: String(e.to),
    label: e.label,
    kind: e.kind,
    dir: e.dir ?? 'forward',
    polarity: e.polarity,
    weight: e.weight,
    tags: asList(e.tags),
    attrs: Object.fromEntries(Object.entries(e.attrs ?? {}).map(([k, v]) => [k, String(v)])),
    essential: e.essential ?? true,
    features: asList(e.features),
  }))
  return { nodes, edges, flows: gold.flows ?? [] }
}

/** Apply one update's expected changes to a gold spec; returns a new gold. */
export function applyUpdate(gold, update) {
  const removed = new Set(asList(update.remove_nodes).map(String))
  const nodes = gold.nodes
    .filter((n) => !removed.has(String(n.id)))
    .map((n) => {
      const rename = asList(update.rename).find((r) => String(r.id) === String(n.id))
      const move = asList(update.move).find((m) => String(m.id) === String(n.id))
      const tags = asList(update.set_tags).find((t) => String(t.id) === String(n.id))
      return { ...n, ...(rename && { title: rename.title }), ...(move && { parent: move.parent }), ...(tags && { tags: tags.tags }) }
    })
  nodes.push(...asList(update.add_nodes))
  const gone = (e) =>
    removed.has(String(e.from)) ||
    removed.has(String(e.to)) ||
    asList(update.remove_edges).some((r) => String(r.from) === String(e.from) && String(r.to) === String(e.to))
  let edges = (gold.edges ?? []).filter((e) => !gone(e))
  // A link on a removed link goes with it.
  for (let changed = true; changed; ) {
    const ids = new Set([...nodes.map((n) => String(n.id)), ...edges.map((e, i) => String(e.id ?? `g${i + 1}`))])
    const kept = edges.filter((e) => ids.has(String(e.from)) && ids.has(String(e.to)))
    changed = kept.length !== edges.length
    edges = kept
  }
  edges.push(...asList(update.add_edges))
  const flows = asList(gold.flows).map((f) => ({ ...f, steps: asList(f.steps).filter((st) => !removed.has(String(st.from)) && !removed.has(String(st.to))) }))
  return { ...gold, nodes, edges, flows }
}

function lengthProblems(graph, where) {
  const out = []
  for (const n of graph.nodes) {
    if (n.title.length > RULES.title) out.push(`${where}: title "${n.title}" exceeds ${RULES.title} chars`)
    if ((n.description ?? '').length > RULES.description) out.push(`${where}: description of "${n.title}" too long`)
  }
  for (const e of graph.edges) {
    if ((e.label ?? '').length > RULES.relation) out.push(`${where}: link label "${e.label}" exceeds ${RULES.relation}`)
  }
  return out
}

/** Every problem in a case spec; an empty list means the case is usable. */
export function validateCase(spec) {
  const errors = []
  const need = (cond, msg) => cond || errors.push(msg)
  need(/^\d\d-[a-z0-9-]+$/.test(spec.id ?? ''), `id "${spec.id}" must look like "07-short-name"`)
  need(path.basename(spec.dir ?? '') === spec.id, `id "${spec.id}" must equal its directory name`)
  need(DOMAINS.includes(spec.domain), `unknown domain "${spec.domain}"`)
  need(['fr', 'en'].includes(spec.language), `language must be fr or en`)
  need(typeof spec.brief === 'string' && spec.brief.trim().length > 20, 'brief missing or too short')
  for (const f of asList(spec.features)) need(FEATURES.includes(f), `unknown feature "${f}"`)
  for (const t of asList(spec.tasks)) need(TASKS.includes(t), `unknown task "${t}"`)
  need(asList(spec.tasks).includes('create'), 'every case runs the create task')
  need(spec.corpus?.length > 0 || asList(spec.tasks).every((t) => t === 'memory'), 'corpus/ is empty')
  if (!spec.gold?.nodes?.length) return [...errors, 'gold.nodes is empty']
  errors.push(...unknownKeys(spec.gold.nodes, NODE_KEYS, 'node'), ...unknownKeys(spec.gold.edges, EDGE_KEYS, 'edge'))
  errors.push(...unknownKeys(asList(spec.updates), UPDATE_KEYS, 'update'))
  for (const u of asList(spec.updates)) errors.push(...unknownKeys(asList(u.add_nodes), NODE_KEYS, `update ${u.id} node`), ...unknownKeys(asList(u.add_edges), EDGE_KEYS, `update ${u.id} edge`))
  const graph = goldGraph(spec)
  const ids = new Set()
  for (const item of [...graph.nodes, ...graph.edges]) {
    need(!ids.has(item.id), `duplicate id "${item.id}"`)
    ids.add(item.id)
    for (const f of item.features) need(asList(spec.features).includes(f), `item ${item.id} uses undeclared feature "${f}"`)
  }
  errors.push(...graphErrors(graph), ...lengthProblems(graph, 'gold'))
  for (const item of [...graph.nodes, ...graph.edges]) {
    for (const t of item.tags) need(/^[\p{L}\p{N}_-]+$/u.test(t), `item ${item.id}: tag "${t}" must be one word (letters, digits, _ or -)`)
  }
  const used = new Set([...graph.nodes, ...graph.edges].flatMap((i) => i.features))
  for (const f of asList(spec.features)) need(CASE_LEVEL.has(f) || used.has(f), `feature "${f}" is declared but no item carries it`)
  const nodeIds = new Set(graph.nodes.map((n) => n.id))
  for (const f of asList(spec.gold.flows)) {
    need(f.title && asList(f.steps).length > 0, `flow "${f.title}": needs a title and steps`)
    for (const st of asList(f.steps)) need(nodeIds.has(String(st.from)) && nodeIds.has(String(st.to)), `flow "${f.title}": unknown step ${st.from} -> ${st.to}`)
  }
  for (const c of asList(spec.gold.cycles)) for (const id of asList(c.nodes)) need(nodeIds.has(String(id)), `cycle uses unknown node ${id}`)
  for (const q of asList(spec.questions)) {
    need(q.id && q.question && ['list', 'text'].includes(q.type), `question ${q.id}: needs id, question, type list|text`)
    if (q.type === 'list') for (const a of asList(q.answer)) need(nodeIds.has(String(a)), `question ${q.id}: unknown answer node ${a}`)
    if (q.type === 'text') need(asList(q.keywords).length > 0, `question ${q.id}: text answers need keywords`)
  }
  if (asList(spec.tasks).includes('qa')) need(asList(spec.questions).length >= 3, 'qa task needs at least 3 questions')
  if (asList(spec.tasks).includes('update')) need(asList(spec.updates).length >= 1, 'update task needs updates')
  for (const u of asList(spec.updates)) {
    need(u.id && u.instruction, `update ${u.id}: needs id and instruction`)
    const after = goldGraph(spec, applyUpdate(spec.gold, u))
    for (const e of graphErrors(after)) errors.push(`update ${u.id}: ${e}`)
    errors.push(...lengthProblems(after, `update ${u.id}`))
    for (const r of [...asList(u.remove_nodes), ...asList(u.rename).map((r) => r.id), ...asList(u.move).map((m) => m.id)]) {
      need(nodeIds.has(String(r)), `update ${u.id}: unknown node ${r}`)
    }
  }
  return errors
}

/** Features the reorganize prompt can convey (titles, types, arrows and signed labels). */
const REORGANIZE_FEATURES = new Set(['hierarchy', 'polarity', 'undirected', 'reciprocity', 'asymmetry', 'cycles', 'scale', 'tricky_labels'])

/**
 * The case as the reorganize task shows it: leaves only, links between leaves, no details.
 * Scoring reorganize against this keeps out what the prompt never gave.
 */
export function reorganizeSpec(spec) {
  const groups = new Set(spec.gold.nodes.flatMap((n) => asList(n.parent).map(String)))
  const leaves = spec.gold.nodes.filter((n) => !groups.has(String(n.id)))
  const ids = new Set(leaves.map((n) => String(n.id)))
  const strip = (item) => ({ ...item, attrs: undefined, features: asList(item.features).filter((f) => REORGANIZE_FEATURES.has(f)) })
  return {
    ...spec,
    features: asList(spec.features).filter((f) => REORGANIZE_FEATURES.has(f)),
    gold: {
      ...spec.gold,
      nodes: spec.gold.nodes.map((n) => ({ ...strip(n), check: asList(n.check).filter((c) => c === 'type') })),
      edges: (spec.gold.edges ?? []).filter((e) => ids.has(String(e.from)) && ids.has(String(e.to))).map((e) => ({ ...strip(e), weight: undefined, tags: [] })),
      flows: [],
      cycles: asList(spec.gold.cycles).filter((c) => asList(c.nodes).every((id) => ids.has(String(id)))),
    },
  }
}
