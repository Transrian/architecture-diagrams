// v2 extras (free types, free tags, also, direction, polarity, weight, refs)
// in the model summary, the decorated views and the semantic diff.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { modelOf, compute } from '../skills/architecture-diagrams/assets/engine.mjs'
import { diffModels } from '../src/core/diff.js'
import { searchElements } from '../src/viewer/navigation.js'
import { typeLabel } from '../src/viewer/theme.js'

const source = `// diagram v1
model {
  shop = system 'Shop' {
    api = service 'Gateway' {
      metadata {
        diagram_type 'factor'
        diagram_tags 'wip, core'
        diagram_also 'A/B, C'
        why 'x'
      }
    }
    db = data 'Records'
    api -> db 'queries' {
      metadata {
        diagram_direction 'both'
        diagram_weight '3'
        diagram_refs 'a; b'
        diagram_polarity '-'
      }
    }
  }
}`

test('reserved diagram_ keys parse into typed fields and leave the other metadata', async () => {
  const model = await modelOf(source)
  assert.ok(model, 'the v1 source with reserved keys is valid')
  const el = model.elements['shop.api']
  assert.equal(el.type, 'factor')
  assert.deepEqual(el.freeTags, ['wip', 'core'])
  assert.deepEqual(el.also, ['A/B', 'C'])
  assert.deepEqual(el.metadata, { why: 'x' })
  const rel = Object.values(model.relations)[0]
  assert.equal(rel.source, 'shop.api')
  assert.equal(rel.type, null)
  assert.deepEqual(rel.freeTags, [])
  assert.equal(rel.direction, 'both')
  assert.equal(rel.polarity, '-')
  assert.equal(rel.weight, 3)
  assert.deepEqual(rel.refs, ['a', 'b'])
  assert.deepEqual(rel.metadata, {})
})

test('v1 diagrams without reserved keys carry the new fields as defaults', async () => {
  const model = await modelOf(await readFile(new URL('../examples/web-shop.c4', import.meta.url), 'utf8'))
  assert.ok(model)
  for (const el of Object.values(model.elements)) {
    assert.equal(el.type, null, el.id)
    assert.deepEqual(el.freeTags, [], el.id)
    assert.deepEqual(el.also, [], el.id)
  }
  for (const rel of Object.values(model.relations)) {
    assert.equal(rel.type, null, rel.id)
    assert.deepEqual(rel.freeTags, [], rel.id)
    assert.equal(rel.direction, 'forward', rel.id)
    assert.equal(rel.polarity, null, rel.id)
    assert.equal(rel.weight, null, rel.id)
    assert.deepEqual(rel.refs, [], rel.id)
  }
})

test('decorate copies element extras onto view nodes and relation extras onto relation lists', async () => {
  const result = await compute(source)
  assert.deepEqual(result.errors, [])
  const node = result.views.flatMap((view) => view.nodes).find((n) => n.id === 'shop.api')
  assert.equal(node.type, 'factor')
  assert.deepEqual(node.freeTags, ['wip', 'core'])
  assert.deepEqual(node.also, ['A/B', 'C'])
  const rel = result.views
    .flatMap((view) => view.edges)
    .flatMap((edge) => edge.relationList ?? [])
    .find((r) => r.title === 'queries')
  assert.equal(rel.type, null)
  assert.deepEqual(rel.freeTags, [])
  assert.equal(rel.direction, 'both')
  assert.equal(rel.polarity, '-')
  assert.equal(rel.weight, 3)
  assert.deepEqual(rel.refs, ['a', 'b'])
})

const element = (id, fields = {}) => ({
  id,
  kind: 'service',
  title: id.split('.').at(-1),
  description: '',
  technology: '',
  metadata: {},
  state: undefined,
  marks: [],
  children: [],
  ...fields,
})
const relation = (id, source, target, title = '', fields = {}) => ({ id, source, target, title, tags: [], ...fields })
const dm = (elements = [], relations = []) => ({
  elements: Object.fromEntries(elements.map((item) => [item.id, item])),
  relations: Object.fromEntries(relations.map((item) => [item.id, item])),
})
const noChange = (diff) => {
  assert.deepEqual(diff.elements, { added: [], removed: [], moved: [], changed: [] })
  assert.deepEqual(diff.relations, { added: [], removed: [], changed: [] })
}

test('the diff reports changes to type, free tags and direction', () => {
  const diff = diffModels(
    dm([element('app.a')], [relation('r', 'app.a', 'app.b')]),
    dm(
      [element('app.a', { type: 'factor', freeTags: ['wip', 'core'], also: ['A/B', 'C'] })],
      [relation('r', 'app.a', 'app.b', '', { direction: 'both', weight: 3, refs: ['x', 'y'] })],
    ),
  )
  assert.deepEqual(diff.elements.changed[0].fields, ['type', 'freeTags', 'also'])
  assert.deepEqual(diff.relations.changed[0].fields, ['direction', 'weight', 'refs'])
})

test('reordered free tags and refs are not changes', () => {
  const before = dm(
    [element('app.a', { type: 'law', freeTags: ['core', 'wip'], also: ['B', 'A'] })],
    [relation('r', 'app.a', 'app.b', 'acts', { direction: 'both', refs: ['x', 'y'], weight: 2 })],
  )
  const after = dm(
    [element('app.a', { type: 'law', freeTags: ['wip', 'core'], also: ['A', 'B'] })],
    [relation('r', 'app.a', 'app.b', 'acts', { direction: 'both', refs: ['y', 'x'], weight: 2 })],
  )
  noChange(diffModels(before, after))
})

test('v1 summaries without the new fields diff unchanged against themselves and against defaults', () => {
  const v1 = dm([element('app.a'), element('app.b')], [relation('r', 'app.a', 'app.b', 'calls')])
  noChange(diffModels(v1, structuredClone(v1)))
  const withDefaults = dm(
    [element('app.a', { type: null, freeTags: [], also: [] }), element('app.b', { type: null, freeTags: [], also: [] })],
    [
      relation('r', 'app.a', 'app.b', 'calls', {
        type: null,
        freeTags: [],
        direction: 'forward',
        polarity: null,
        weight: null,
        refs: [],
      }),
    ],
  )
  noChange(diffModels(v1, withDefaults))
  noChange(diffModels(withDefaults, structuredClone(withDefaults)))
})

test('typeLabel prefers the written v2 type over the translated kind', () => {
  const t = (key) => (key === 'kind.component' ? 'component' : key)
  assert.equal(typeLabel({ type: 'factor', kind: 'component' }, t), 'factor')
  assert.equal(typeLabel({ type: '', kind: 'component' }, t), 'component')
  assert.equal(typeLabel({ kind: 'system' }, t), 'kind.system')
})

test('search matches free types and free tags accent-insensitively', () => {
  const item = (id, fields = {}) => ({
    id,
    parent: id.includes('.') ? id.slice(0, id.lastIndexOf('.')) : null,
    title: id.split('.').at(-1),
    kind: 'service',
    technology: '',
    description: '',
    ...fields,
  })
  const model = {
    elements: {
      'shop.gate': item('shop.gate', { title: 'Gate', type: 'factor', freeTags: ['wip', 'café'] }),
      'shop.plain': item('shop.plain'),
    },
  }
  assert.deepEqual(searchElements(model, 'factor').map((r) => r.id), ['shop.gate'])
  assert.deepEqual(searchElements(model, 'wip').map((r) => r.id), ['shop.gate'])
  assert.deepEqual(searchElements(model, 'cafe').map((r) => r.id), ['shop.gate'])
  assert.deepEqual(searchElements(model, 'factor wip').map((r) => r.id), ['shop.gate'])
  assert.deepEqual(searchElements(model, 'plain').map((r) => r.id), ['shop.plain'])
  assert.deepEqual(searchElements(model, 'absent'), [])
})
