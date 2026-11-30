// @ts-check
// Scores specific to the qa and update tasks.
import YAML from 'yaml'
import { applyUpdate, goldGraph } from './cases.mjs'
import { norm, words } from './graph.mjs'
import { matchEdges, matchNodes, normalizeOutput, similarity } from './match.mjs'
import { tagNames } from './score.mjs'

const list = (v) => (v == null ? [] : Array.isArray(v) ? v : [v])
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null)
const round = (x) => (x == null ? null : Math.round(x * 1000) / 1000)

/**
 * Answers from a QA reply: {"answers": [{"id": "q1", "answer": ...}]} or a plain object keyed by id.
 * The same structure written in YAML is accepted too: models primed by a YAML diagram often answer in YAML,
 * and the answer format is not what the benchmark measures.
 */
export function parseAnswers(text) {
  const raw = String(text ?? '').replace(/<think>[\s\S]*?<\/think>/g, '')
  const fenced = /```(?:json|ya?ml)?[ \t]*\n([\s\S]*?)```/.exec(raw)?.[1]
  const candidates = fenced != null ? [fenced] : [raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1), raw]
  for (const block of candidates) {
    for (const parse of [JSON.parse, YAML.parse]) {
      try {
        const doc = parse(block)
        if (!doc || typeof doc !== 'object') continue
        if (Array.isArray(doc.answers)) return Object.fromEntries(doc.answers.map((a) => [String(a?.id), a?.answer]))
        return doc
      } catch {}
    }
  }
  return null
}

/** Score in [0, 1] per question: list answers by F1 on reference elements, text answers by keywords. */
export function scoreQA(spec, answers) {
  const gold = goldGraph(spec)
  const byId = new Map(gold.nodes.map((n) => [n.id, n]))
  const perQuestion = {}
  for (const q of list(spec.questions)) {
    const given = answers?.[q.id]
    if (given == null) {
      perQuestion[q.id] = 0
      continue
    }
    if (q.type === 'text') {
      const text = norm(Array.isArray(given) ? given.join(' ') : String(given))
      const kws = list(q.keywords)
      perQuestion[q.id] = round(kws.filter((k) => words(k).every((w) => text.includes(w))).length / kws.length)
      continue
    }
    const items = (Array.isArray(given) ? given : String(given).split(/[,;\n]/)).map(String).filter((s) => s.trim())
    const expected = list(q.answer).map(String)
    const hits = new Set()
    let correct = 0
    for (const item of items) {
      const best = expected.find((id) => !hits.has(id) && [byId.get(id)?.title, ...(byId.get(id)?.aliases ?? [])].some((name) => similarity(name, item) >= 0.7))
      if (best) {
        hits.add(best)
        correct++
      }
    }
    const precision = items.length ? correct / items.length : 0
    const recall = expected.length ? hits.size / expected.length : 0
    perQuestion[q.id] = round(precision + recall ? (2 * precision * recall) / (precision + recall) : 0)
  }
  return { qa: round(mean(Object.values(perQuestion))), perQuestion }
}

/**
 * Update task: were the requested changes made, and was everything else kept?
 * `raw` is the parsed graph returned by the model.
 */
export function scoreUpdate(spec, update, raw) {
  const before = goldGraph(spec)
  const after = goldGraph(spec, applyUpdate(spec.gold, update))
  const out = normalizeOutput(raw)
  const nodeMap = matchNodes(after, out)
  const edges = matchEdges(after, out, nodeMap)
  const outById = new Map(out.nodes.map((n) => [n.id, n]))
  /** Is the element under every expected parent (none = at the root)? */
  const parentOk = (id, parent) => {
    const o = outById.get(nodeMap.get(String(id)))
    const want = list(parent).map(String)
    return Boolean(o && (want.length === 0 ? o.parents.length === 0 : want.every((p) => o.parents.includes(nodeMap.get(p)))))
  }
  const present = (title) => out.nodes.some((o) => similarity(title, o.title) >= 0.9)
  const edgeIn = (from, to) => {
    const ge = after.edges.find((e) => e.from === String(from) && e.to === String(to))
    return ge ? edges.credit.get(ge.id) ?? 0 : 0
  }
  const changes = []
  for (const n of list(update.add_nodes)) changes.push(nodeMap.has(String(n.id)) ? (parentOk(n.id, n.parent) ? 1 : 0.5) : 0)
  for (const id of list(update.remove_nodes)) {
    const gone = before.nodes.find((n) => n.id === String(id))
    // Title by near-equality, aliases only exactly: a short alias ("Maire") must not hit a kept "Mairie".
    const still = gone && (present(gone.title) || (gone.aliases ?? []).some((a) => out.nodes.some((o) => norm(o.title) === norm(a))))
    changes.push(Number(!still))
  }
  for (const r of list(update.rename)) {
    const old = before.nodes.find((n) => n.id === String(r.id))?.title ?? ''
    changes.push((nodeMap.has(String(r.id)) && similarity(r.title, outById.get(nodeMap.get(String(r.id)))?.title ?? '') >= 0.9 ? 0.5 : 0) + (present(old) ? 0 : 0.5))
  }
  for (const m of list(update.move)) changes.push(Number(parentOk(m.id, m.parent)))
  for (const e of list(update.add_edges)) changes.push(edgeIn(e.from, e.to))
  if (list(update.remove_edges).length) {
    // Judged on the graph before the change, so that a removed link on a link can be found.
    const beforeEdges = matchEdges(before, out, matchNodes(before, out))
    for (const r of list(update.remove_edges)) {
      // Removed then added again between the same elements = a modified link: judged by add_edges.
      if (list(update.add_edges).some((a) => String(a.from) === String(r.from) && String(a.to) === String(r.to))) continue
      const ge = before.edges.find((e) => e.from === String(r.from) && e.to === String(r.to))
      changes.push(ge ? Number((beforeEdges.credit.get(ge.id) ?? 0) < 1) : 1)
    }
  }
  for (const t of list(update.set_tags)) {
    const o = outById.get(nodeMap.get(String(t.id)))
    changes.push(o ? mean(list(t.tags).map((tag) => Number(tagNames(tag).some((name) => o.tags.includes(name)) || norm(Object.values(o.attrs).join(' ')).includes(norm(tag))))) ?? 0 : 0)
  }
  const touched = new Set([
    ...list(update.add_nodes).map((n) => String(n.id)),
    ...list(update.rename).map((r) => String(r.id)),
    ...list(update.move).map((m) => String(m.id)),
    ...list(update.set_tags).map((t) => String(t.id)),
  ])
  const kept = after.nodes.filter((n) => !touched.has(n.id))
  const keptNodes = mean(kept.map((n) => Number(nodeMap.has(n.id) && parentOk(n.id, n.parents))))
  const addedEdges = new Set(list(update.add_edges).map((e) => `${e.from}>${e.to}`))
  const keptEdges = mean(after.edges.filter((e) => !addedEdges.has(`${e.from}>${e.to}`)).map((e) => edges.credit.get(e.id) ?? 0))
  const applied = mean(changes) ?? 1
  const preserved = mean([keptNodes, keptEdges].filter((x) => x != null)) ?? 1
  return { applied: round(applied), preserved: round(preserved), update: round(applied * preserved), keptNodes: round(keptNodes), keptEdges: round(keptEdges) }
}
