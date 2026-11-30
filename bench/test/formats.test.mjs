import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { FORMATS, closeFormats, extractDiagram } from '../lib/formats/index.mjs'
import { exampleGraph, formatGuide, systemPrompt } from '../lib/prompts.mjs'
import { scoreGraph } from '../lib/score.mjs'

after(closeFormats)

const spec = { features: ['hierarchy'], gold: {} }

for (const name of Object.keys(FORMATS)) {
  test(`${name}: the shared example round-trips with every element and link it can express`, async () => {
    const gold = exampleGraph()
    const text = FORMATS[name].serialize(gold)
    const { graph, errors } = await FORMATS[name].parse(text)
    assert.deepEqual(errors, [])
    const s = scoreGraph(spec, gold, graph)
    assert.equal(s.nodeRecall, 1)
    assert.equal(s.nodePrecision, 1)
    // Mermaid and LikeC4 cannot draw a link to a link; everything else must survive.
    const ids = new Set(gold.nodes.map((n) => n.id))
    const expressible = gold.edges.filter((e) => ids.has(e.to)).length / gold.edges.length
    assert.ok(expressible < 1, 'the example shows a link to a link')
    assert.ok(s.edgeRecall >= (['mermaid', 'likec4'].includes(name) ? expressible - 0.001 : 1), `edge recall ${s.edgeRecall}`)
  })

  test(`${name}: the guide embeds the example and the shared preamble`, () => {
    const guide = formatGuide(name)
    assert.ok(!guide.includes('{{EXAMPLE}}'))
    assert.ok(guide.includes('Loan portal'))
    assert.ok(systemPrompt(name).startsWith('You write diagram files.'))
  })
}

test('invalid sources are refused with messages', async () => {
  const bad = {
    likec4: '// diagram v1\nmodel {\n  a = service "A" {\n',
    mermaid: 'flowchart LR\n  a --> (b\n',
    yaml: 'elements:\n  - name: [unclosed\n',
    json: '{"elements": [',
    outline: 'A\nA -> Missing : x\n',
  }
  for (const [name, text] of Object.entries(bad)) {
    const { errors } = await FORMATS[name].parse(text)
    assert.ok(errors.length > 0, `${name} accepted invalid input`)
  }
})

test('yaml/json: unresolved names and bad shapes are reported with their path', async () => {
  const { errors } = await FORMATS.json.parse(JSON.stringify({ elements: [{ name: 'A', children: [{}] }], links: [{ from: 'A', to: 'B' }] }))
  assert.ok(errors.includes('elements[0].children[0] has no "name"'))
  assert.ok(errors.some((e) => e.startsWith('links[0].to: "B" does not name any element')))
})

test('likec4: undeclared tags are refused, as by the skill', async () => {
  const { errors } = await FORMATS.likec4.parse("// diagram v1\nmodel {\n  s = system 'S' {\n    a = service 'A' {\n      #public\n    }\n  }\n}\n")
  assert.match(errors[0], /Could not resolve reference to Tag/)
})

test('extractDiagram takes the longest fenced block and drops reasoning', () => {
  assert.equal(extractDiagram('<think>```x\nno\n```</think>Here:\n```yaml\na: 1\nb: 2\n```\n```\nc\n```'), 'a: 1\nb: 2\n')
  assert.equal(extractDiagram('```text\nunterminated\nblock'), 'unterminated\nblock\n')
  assert.equal(extractDiagram('plain'), 'plain\n')
})
