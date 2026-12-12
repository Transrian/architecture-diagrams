// @ts-check
// Unsupported-construct boundary: each source below is a real LikeC4 construct
// (some parse in the full engine, some fail there too — comments say which)
// that the lean subset deliberately rejects. lean must fail fast with
// `Unsupported: <reason>` at parse time, never a generic runtime error.
import test from 'node:test'
import assert from 'node:assert/strict'
import { modelOf } from '../src/lean/index.mjs'

const MODEL = `// diagram v1
model {
  a = system 'A'
  b = service 'B'
  a -> b 'ab'
}
`

const CASES = [
  {
    name: 'where clause in an include rule (full engine: grammar error here)',
    src: MODEL + `views {\n  view v of a { include * where { tags include 'x' } }\n}\n`,
  },
  {
    name: 'positional title in an element head (full engine: grammar error here)',
    src: `// diagram v1\nmodel {\n  person 'Vis' v\n}\n`,
  },
  {
    name: 'positional title in a kind-first head (full engine: OK)',
    src: `// diagram v1\nmodel {\n  person v 'Vis'\n}\n`,
  },
  {
    name: 'bidirectional model link a <-> b (full engine: OK)',
    src: `// diagram v1\nmodel {\n  a = system 'A'\n  b = service 'B'\n  a <-> b 'ab'\n}\n`,
  },
  {
    name: 'specification prelude block (full engine: grammar error here)',
    src: `// diagram v1\nspecification {\n  theme light\n}\nmodel {\n  a = system 'A'\n}\n`,
  },
  {
    name: 'outgoing view expression (full engine: grammar error here)',
    src: MODEL + `views {\n  view v of a { include outgoing b }\n}\n`,
  },
  {
    name: 'incoming view expression (full engine: grammar error here)',
    src: MODEL + `views {\n  view v of a { include incoming b }\n}\n`,
  },
  {
    name: 'inout view expression (full engine: grammar error here)',
    src: MODEL + `views {\n  view v of a { include inout b }\n}\n`,
  },
  {
    name: 'include rule inside a dynamic view (full engine: OK)',
    src: MODEL + `views {\n  dynamic view d {\n    title 'T'\n    a -> b 's'\n    include b\n  }\n}\n`,
  },
  {
    name: 'group view rule (full engine: grammar error here)',
    src: MODEL + `views {\n  group g of a {\n    title 'G'\n  }\n}\n`,
},
]

test('lean rejects unsupported LikeC4 constructs with Unsupported', () => {
  for (const { name, src } of CASES) {
    let error = null
    try {
      modelOf(src)
    } catch (e) {
      error = e
    }
    assert.ok(error, `${name}: lean parsed the construct`)
    assert.equal(error.name, 'Unsupported', `${name}: expected Unsupported, got ${error.name}: ${error.message}`)
    assert.match(error.message, /^Unsupported: /, `${name}: message must start with 'Unsupported: '`)
  }
})
