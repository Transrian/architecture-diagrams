// @ts-check
// Scores of one produced graph against a reference graph. All values are in [0, 1] unless named count.
import { RULES } from '../../src/core/vocab.js'
import { indexGraph, norm, words } from './graph.mjs'
import { matchEdges, matchNodes, normalizeOutput, similarity } from './match.mjs'

const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null)
const round = (x) => (x == null ? null : Math.round(x * 1000) / 1000)

/** Does `text` (attrs, description, title, label) mention the reference value? */
export function mentions(haystack, value) {
  const want = words(value)
  if (!want.length) return norm(haystack).includes(norm(value))
  const have = words(haystack)
  // Words match whole, or by a shared 5-letter stem ("hypothèse" ~ "hypothétique", "incertain" ~ "incertaine").
  const same = (a, b) => a === b || (a.length >= 5 && b.length >= 5 && a.slice(0, 5) === b.slice(0, 5))
  return want.filter((w) => have.some((h) => same(w, h))).length / want.length >= 0.5
}

/** Whole-word type check: "OU" is not found in "groupe". */
function hasWord(text, word) {
  return ` ${norm(text)} `.includes(` ${norm(word)} `)
}

/** A forbidden name is drawn when a title equals it (typo aside) or contains it as words. */
export function inventionMatch(forbidden, title) {
  const f = norm(forbidden)
  return similarity(forbidden, title) >= 0.9 || (f.length >= 3 && ` ${norm(title)} `.includes(` ${f} `))
}

/** Pairwise co-membership F1: do the same matched leaves share a group? */
export function groupingF1(gold, out, nodeMap) {
  const oi = indexGraph(out)
  const leaves = gold.nodes.filter((n) => n.essential !== false && nodeMap.has(n.id) && n.parents.length)
  if (new Set(leaves.flatMap((n) => n.parents)).size < 2) return null
  let both = 0
  let goldOnly = 0
  let outOnly = 0
  for (let i = 0; i < leaves.length; i++) {
    for (let j = i + 1; j < leaves.length; j++) {
      const a = leaves[i]
      const b = leaves[j]
      const inGold = a.parents.some((p) => b.parents.includes(p))
      const oa = oi.byId.get(nodeMap.get(a.id))?.parents ?? []
      const ob = oi.byId.get(nodeMap.get(b.id))?.parents ?? []
      const inOut = oa.some((p) => ob.includes(p))
      if (inGold && inOut) both++
      else if (inGold) goldOnly++
      else if (inOut) outOnly++
    }
  }
  if (!both && !goldOnly) return null
  const precision = both + outOnly ? both / (both + outOnly) : 0
  const recall = both / (both + goldOnly)
  return precision + recall ? (2 * precision * recall) / (precision + recall) : 0
}

/** Readability against the skill's rules (sizes are targets, lengths are limits). */
export function readability(graph) {
  const idx = indexGraph(graph)
  const childCounts = [...idx.children.values()].map((c) => c.length)
  const depth = Math.max(0, ...graph.nodes.map((n) => idx.depth(n.id)))
  const crowded = childCounts.filter((c) => c > RULES.children).length
  const longTitles = graph.nodes.filter((n) => n.title.length > RULES.title).length
  const longLabels = graph.edges.filter((e) => (e.label ?? '').length > RULES.relation).length
  const roots = idx.roots.length
  const violations = crowded + longTitles + longLabels + (depth > RULES.depth ? 1 : 0) + (roots > RULES.roots ? 1 : 0)
  return { nodes: graph.nodes.length, edges: graph.edges.length, depth, roots, maxChildren: Math.max(0, ...childCounts), crowded, longTitles, longLabels, violations }
}

/** Detail keys that carry each attribute-based feature. */
const ATTR_KEYS = {
  time: ['when', 'date', 'period', 'periode', 'delai', 'delay', 'duree', 'year', 'annee'],
  attribution: ['source', 'author', 'auteur', 'selon', 'claimed_by', 'speaker'],
  uncertainty: ['confidence', 'confiance', 'certainty', 'certitude', 'status', 'statut'],
}
const attrsFor = (item, feature) => {
  const keys = ATTR_KEYS[feature]
  const own = Object.entries(item.attrs ?? {})
  return (keys ? own.filter(([k]) => keys.includes(norm(k).replace(/ /g, '_'))) : own).map(([, v]) => v)
}
/**
 * Free formats let a model name states in its own words ("en-cours", "WIP", "gelé"); the reference uses
 * the skill's vocabulary. A produced tag counts when it is one of these synonyms (normalized, whole tag).
 */
const TAG_SYNONYMS = {
  blocked: ['bloque', 'bloquee', 'bloquant', 'blocker', 'blocked'],
  deviation: ['ecart', 'derive', 'divergence', 'deviation'],
  waiting: ['en attente', 'attente', 'pending', 'on hold', 'waiting'],
  doing: ['en cours', 'in progress', 'wip', 'ongoing', 'en demontage', 'doing'],
  planned: ['prevu', 'planifie', 'a venir', 'a faire', 'todo', 'to do', 'upcoming', 'planned'],
  impacted: ['impacte', 'impactee', 'affecte', 'affected', 'impacted'],
  done: ['fait', 'termine', 'terminee', 'acheve', 'livre', 'completed', 'complete', 'finished', 'done'],
  frozen: ['gele', 'fige', 'freeze', 'frozen'],
  new: ['nouveau', 'nouvelle', 'ajoute', 'added', 'new'],
  removed: ['supprime', 'a supprimer', 'retire', 'deleted', 'deprecated', 'obsolete', 'removed'],
  assumed: ['suppose', 'hypothese', 'hypothetique', 'presume', 'non verifie', 'unverified', 'inferred', 'assumed'],
}
export const tagNames = (t) => [norm(t), ...(TAG_SYNONYMS[norm(t)] ?? [])]
const tagHit = (o, text, t) => tagNames(t).some((name) => o.tags.includes(name)) || mentions(text, t)

/** Logic gate types in the references' languages and the prompt convention's English `AND` / `OR`. */
const TYPE_SYNONYMS = { et: ['et', 'and'], ou: ['ou', 'or'], and: ['and', 'et'], or: ['or', 'ou'] }
const typeNames = (t) => TYPE_SYNONYMS[norm(t)] ?? [t]

/** Titles, descriptions and attributes of a produced node's ancestors (a matrix quadrant, a phase…). */
function ancestorText(out, id) {
  const idx = indexGraph(out)
  return idx
    .ancestors(id)
    .map((a) => idx.byId.get(a))
    .map((n) => `${n?.title ?? ''} ${n?.description ?? ''} ${Object.values(n?.attrs ?? {}).join(' ')}`)
    .join(' ')
}

/**
 * Score of one gold node on one feature: matched (0/1) times the checks that belong to the feature.
 * Generic features (async, deployment, nary…) also apply the node's explicit `check` list.
 */
function nodeItemScore(g, o, nodeMap, feature, out) {
  if (!o) return 0
  // out_of_scope: a matrix position may be carried by the quadrant group rather than by the element.
  const inherited = feature === 'out_of_scope' ? ancestorText(out, o.id) : ''
  const text = `${Object.values(o.attrs).join(' ')} ${o.description ?? ''} ${o.title} ${o.type ?? ''} ${inherited}`
  const checks = []
  const typeText = `${o.type ?? ''} ${o.attrs.type ?? ''} ${o.title}`
  const typeCheck = () => g.type && checks.push(Number(typeNames(g.type).some((t) => hasWord(typeText, t))))
  const attrCheck = (values) => values.forEach((v) => checks.push(Number(mentions(text, v))))
  const tagCheck = () => g.tags.forEach((t) => checks.push(Number(tagHit(o, text, t))))
  if (feature === 'multi_membership') {
    const mapped = new Set(o.parents)
    checks.push(g.parents.filter((p) => nodeMap.has(p) && mapped.has(nodeMap.get(p))).length / Math.max(1, g.parents.length))
  } else if (feature === 'logic') typeCheck()
  else if (feature === 'states' || feature === 'exposure') tagCheck()
  else if (feature in ATTR_KEYS) attrCheck(attrsFor(g, feature))
  else {
    if (g.check.includes('type')) typeCheck()
    if (g.check.includes('attrs')) attrCheck(Object.values(g.attrs))
    if (g.check.includes('tags')) tagCheck()
  }
  return checks.length ? /** @type {number} */ (mean(checks)) : 1
}

/** Score of one gold link on one feature: its matching credit times the feature's own check. */
function edgeItemScore(ge, oe, credit, out, reversed, feature) {
  if (!oe) return 0
  const text = `${Object.values(oe.attrs).join(' ')} ${oe.label ?? ''} ${oe.kind ?? ''}`
  const back = out.edges.some((x) => x.from === oe.to && x.to === oe.from)
  const checks = []
  if (feature === 'polarity' && ge.polarity) checks.push(Number(oe.polarity === ge.polarity))
  else if (feature === 'undirected') checks.push(oe.dir === 'none' ? 1 : oe.dir === 'both' ? 0.5 : 0)
  else if (feature === 'reciprocity') checks.push(oe.dir === 'both' || back ? 1 : 0.5)
  else if (feature === 'asymmetry') checks.push(oe.dir === 'forward' && !reversed && !back ? 1 : 0)
  else if (feature === 'weights' && ge.weight != null) checks.push(Number(oe.weight != null || /\d/.test(`${oe.label ?? ''} ${Object.values(oe.attrs).join(' ')}`)))
  else if (feature === 'states' || feature === 'exposure') ge.tags.forEach((t) => checks.push(Number(tagHit(oe, text, t))))
  else if (feature in ATTR_KEYS) attrsFor(ge, feature).forEach((v) => checks.push(Number(mentions(text, v))))
  return credit * (checks.length ? /** @type {number} */ (mean(checks)) : 1)
}

function cycleScore(spec, gold, edges) {
  const cycles = spec.gold?.cycles ?? []
  if (!cycles.length) return null
  const ok = cycles.map((c) => {
    const ids = c.nodes.map(String)
    return ids.every((a, i) => {
      const b = ids[(i + 1) % ids.length]
      const ge = gold.edges.find((e) => e.from === a && e.to === b)
      return ge && (edges.credit.get(ge.id) ?? 0) >= 1 && !edges.reversed.has(ge.id)
    })
  })
  return mean(ok.map(Number))
}

function flowScore(gold, out, nodeMap) {
  const steps = gold.flows.flatMap((f) => f.steps)
  if (!steps.length) return null
  const outSteps = out.flows.flatMap((f) => f.steps)
  return mean(steps.map((s) => Number(outSteps.some((o) => o.from === nodeMap.get(String(s.from)) && o.to === nodeMap.get(String(s.to))))))
}

/**
 * Full comparison. `gold` is goldGraph(spec); `raw` the parsed output graph.
 * @returns {Record<string, any>}
 */
export function scoreGraph(spec, gold, raw) {
  const out = normalizeOutput(raw)
  const nodeMap = matchNodes(gold, out)
  const edges = matchEdges(gold, out, nodeMap)
  const outById = new Map(out.nodes.map((n) => [n.id, n]))
  const outEdgeById = new Map(out.edges.map((e) => [e.id, e]))
  const essentialNodes = gold.nodes.filter((n) => n.essential !== false)
  const essentialEdges = gold.edges.filter((e) => e.essential !== false)
  const matchedOut = new Set(nodeMap.values())
  const matchedOutEdges = new Set(edges.pair.values())
  const forbidden = (spec.gold?.forbidden ?? []).filter((name) => out.nodes.some((o) => inventionMatch(name, o.title)))
  const features = {}
  for (const f of spec.features ?? []) {
    const items = [
      ...gold.nodes.filter((n) => n.features.includes(f)).map((g) => nodeItemScore(g, outById.get(nodeMap.get(g.id)), nodeMap, f, out)),
      ...gold.edges
        .filter((e) => e.features.includes(f))
        .map((ge) => edgeItemScore(ge, outEdgeById.get(edges.pair.get(ge.id)), edges.credit.get(ge.id) ?? 0, out, edges.reversed.has(ge.id), f)),
    ]
    features[f] = items.length ? mean(items) : null
  }
  if ('hierarchy' in features) features.hierarchy = groupingF1(gold, out, nodeMap)
  if ('cycles' in features) features.cycles = cycleScore(spec, gold, edges)
  if ('flows' in features) features.flows = flowScore(gold, out, nodeMap)
  for (const k of Object.keys(features)) features[k] = round(features[k])
  return {
    nodeRecall: round(essentialNodes.filter((n) => nodeMap.has(n.id)).length / Math.max(1, essentialNodes.length)),
    edgeRecall: round(mean(essentialEdges.map((e) => edges.credit.get(e.id) ?? 0)) ?? 1),
    nodePrecision: round(out.nodes.length ? matchedOut.size / out.nodes.length : 0),
    edgePrecision: round(out.edges.length ? matchedOutEdges.size / out.edges.length : 0),
    grouping: round(groupingF1(gold, out, nodeMap)),
    forbidden: forbidden.length,
    forbiddenNames: forbidden,
    features,
    readability: readability(out),
    matchedNodes: [...nodeMap.keys()].sort(),
    matchedEdges: [...edges.credit.entries()].filter(([, c]) => c >= 1).map(([id]) => id).sort(),
  }
}
