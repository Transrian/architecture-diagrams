import test from 'node:test'
import assert from 'node:assert/strict'
import { parseOutline } from '../lib/formats/outline.mjs'
import { goldGraph } from '../lib/cases.mjs'
import { matchNodes, similarity } from '../lib/match.mjs'
import { scoreGraph } from '../lib/score.mjs'
import { scoreQA, scoreUpdate, parseAnswers } from '../lib/score-tasks.mjs'

const spec = {
  features: ['hierarchy', 'polarity', 'undirected', 'multi_membership', 'cycles'],
  gold: {
    nodes: [
      { id: 'mind', title: 'Pensées' },
      { id: 'beh', title: 'Comportements' },
      { id: 'cat', title: 'Catastrophisme', parent: 'mind' },
      { id: 'vig', title: 'Hypervigilance', parent: 'mind', aliases: ['Vigilance'] },
      { id: 'avo', title: 'Évitement', parent: ['beh', 'mind'], features: ['multi_membership'] },
      { id: 'saf', title: 'Comportements de sécurité', parent: 'beh' },
    ],
    edges: [
      { id: 'g1', from: 'cat', to: 'avo', polarity: '+', features: ['polarity'] },
      { id: 'g2', from: 'avo', to: 'cat', polarity: '+', features: ['polarity'] },
      { id: 'g3', from: 'vig', to: 'saf', dir: 'none', features: ['undirected'] },
    ],
    cycles: [{ nodes: ['cat', 'avo'] }],
    forbidden: ['Dépression'],
  },
  questions: [
    { id: 'q1', type: 'list', answer: ['cat', 'vig'] },
    { id: 'q2', type: 'text', keywords: ['cercle', 'vicieux'] },
  ],
}
const gold = goldGraph(spec)
const score = (text) => scoreGraph(spec, gold, parseOutline(text).graph)

test('similarity: exact, typo, contained name, word overlap', () => {
  assert.equal(similarity('Évitement', 'evitement'), 1)
  assert.equal(similarity('Catastrophisme', 'Catastrophism'), 0.9)
  assert.equal(similarity('api', 'Service api'), 0.8)
  assert.equal(similarity('Comportements de sécurité', 'Sécurité'), 0.8)
  assert.equal(similarity('Hypervigilance', 'Sommeil'), 0)
})

test('a faithful diagram scores 1 everywhere', () => {
  const s = score(`Pensées\n  Catastrophisme\n  Hypervigilance\n  Évitement\n    also: Comportements\nComportements\n  Comportements de sécurité\n` +
    `Catastrophisme -> Évitement : + renforce\nÉvitement -> Catastrophisme : + maintient\nHypervigilance -- Comportements de sécurité\n`)
  assert.equal(s.nodeRecall, 1)
  assert.equal(s.edgeRecall, 1)
  assert.deepEqual(s.features, { hierarchy: 1, polarity: 1, undirected: 1, multi_membership: 1, cycles: 1 })
  assert.equal(s.forbidden, 0)
})

test('partial credit: reversed link, missing sign, direction, extra group, invention', () => {
  const s = score(`Tout\n  Catastrophisme\n  Vigilance\n  Évitement\n  Sécurité\n  Dépression\n` +
    `Catastrophisme -> Évitement : renforce\nCatastrophisme -> Évitement : + again\nHypervigilance -> Sécurité\n`.replace('Hypervigilance', 'Vigilance'))
  assert.equal(s.nodeRecall, 1)
  assert.equal(s.features.polarity, 0.25) // g1 matched without sign (0), g2 reversed with its sign (0.5 × 1)
  assert.equal(s.features.undirected, 0)
  assert.equal(s.features.cycles, 0)
  assert.equal(s.features.multi_membership, 0)
  assert.equal(s.forbidden, 1)
  assert.ok(s.nodePrecision < 1)
  assert.ok(s.grouping < 1)
})

test('qa: element answers by F1, sentence answers by keywords', () => {
  const answers = parseAnswers('```json\n{"answers": [{"id": "q1", "answer": ["catastrophisme", "Sommeil"]}, {"id": "q2", "answer": "Un cercle vicieux"}]}\n```')
  const r = scoreQA(spec, answers)
  assert.equal(r.perQuestion.q1, 0.5)
  assert.equal(r.perQuestion.q2, 1)
  assert.equal(scoreQA(spec, null).qa, 0)
  const yaml = parseAnswers('\n\n```yaml\nanswers:\n  - id: q1\n    answer:\n      - catastrophisme\n      - Sommeil\n  - id: q2\n    answer: Un cercle vicieux\n```')
  assert.deepEqual(yaml, answers)
  assert.equal(parseAnswers('no answers here'), null)
})

test('update: changes applied and the rest preserved', () => {
  const update = { id: 'u', add_nodes: [{ id: 'rum', title: 'Rumination', parent: 'mind' }], remove_edges: [{ from: 'vig', to: 'saf' }] }
  const s = { ...spec, updates: [update] }
  const good = parseOutline(`Pensées\n  Catastrophisme\n  Hypervigilance\n  Évitement\n    also: Comportements\n  Rumination\nComportements\n  Comportements de sécurité\n` +
    `Catastrophisme -> Évitement : +\nÉvitement -> Catastrophisme : +\n`).graph
  assert.deepEqual(scoreUpdate(s, update, good).update, 1)
  const lazy = parseOutline(`Pensées\n  Catastrophisme\nRumination\n`).graph
  const r = scoreUpdate(s, update, lazy)
  assert.equal(r.applied, 0.75) // added at the wrong place (0.5), link removed (1)
  assert.ok(r.preserved < 0.5)
})

test('matching: an alias contained in several titles goes to the closest title', () => {
  const gold = goldGraph({ gold: { nodes: [{ id: 'api', title: 'Service api', aliases: ['API'] }], edges: [] } })
  const out = parseOutline('Listener 443 → API (défaut)\nService API (×3)\n').graph
  const hit = out.nodes.find((n) => n.id === matchNodes(gold, out).get('api'))
  assert.equal(hit?.title, 'Service API (×3)')
})

test('states: free-word state tags count as the vocabulary state', () => {
  const s = {
    features: ['states'],
    gold: { nodes: [{ id: 'a', title: 'Numéroteur', tags: ['blocked'], features: ['states'] }, { id: 'b', title: 'Paiements', tags: ['frozen'], features: ['states'] }], edges: [] },
  }
  const out = parseOutline('Numéroteur #bloque\nPaiements #gelé\n').graph
  assert.equal(scoreGraph(s, goldGraph(s), out).features.states, 1)
})

test('out_of_scope: a matrix position carried by the quadrant group counts', () => {
  const s = {
    features: ['out_of_scope'],
    gold: { nodes: [{ id: 'q', title: 'Acteurs clés' }, { id: 'p', title: 'Préfecture', parent: 'q', attrs: { influence: 'haute', interet: 'bas' }, check: ['attrs'], features: ['out_of_scope'] }], edges: [] },
  }
  const out = parseOutline('Influence haute, intérêt bas\n  Préfecture\n').graph
  assert.equal(scoreGraph(s, goldGraph(s), out).features.out_of_scope, 1)
})

test('links: a flow step between the same elements counts for recall', () => {
  const s = { features: [], gold: { nodes: [{ id: 'a', title: 'Études' }, { id: 'b', title: 'Travaux' }], edges: [{ id: 'g1', from: 'a', to: 'b', label: 'précède' }] } }
  const out = parseOutline('Études\nTravaux\nflow: Calendrier\n  1. Études -> Travaux : puis\n').graph
  assert.equal(out?.flows[0]?.steps.length, 1)
  assert.equal(scoreGraph(s, goldGraph(s), out).edgeRecall, 1)
})

test('logic: an AND/OR gate typed in English matches a French ET/OU reference', () => {
  const s = { features: ['logic'], gold: { nodes: [{ id: 'g', title: 'Éligibilité', type: 'ET', check: ['type'], features: ['logic'] }], edges: [] } }
  assert.equal(scoreGraph(s, goldGraph(s), parseOutline('Éligibilité [AND]\n').graph).features.logic, 1)
  assert.equal(scoreGraph(s, goldGraph(s), parseOutline('Éligibilité [OR]\n').graph).features.logic, 0)
})
