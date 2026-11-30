import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { goldGraph, loadCases, validateCase } from '../lib/cases.mjs'
import { FORMATS, closeFormats } from '../lib/formats/index.mjs'

after(closeFormats)

const cases = await loadCases()

test('there are cases', () => assert.ok(cases.length >= 1))

for (const spec of cases) {
  test(`${spec.id}: valid, and its reference parses back in every format`, async () => {
    assert.deepEqual(validateCase(spec), [])
    const gold = goldGraph(spec)
    for (const [name, fmt] of Object.entries(FORMATS)) {
      const { errors } = await fmt.parse(fmt.serialize(gold))
      assert.deepEqual(errors, [], `${name} cannot read the reference it wrote`)
    }
  })
}
