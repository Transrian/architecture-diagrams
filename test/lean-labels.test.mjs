// @ts-check
// Edge label merging for multi-relation connections. The oracle corpora never
// put two relations on one connection, so the LikeC4 rule is pinned here
// directly: the connection's label is the sole direct relation's title when
// exactly one direct relation exists, otherwise the single distinct title or
// `[...]`.
import test from 'node:test'
import assert from 'node:assert/strict'
import { compute } from '../src/lean/index.mjs'

const shell = (links) => `// diagram v1
model {
  root = system 'Root' {
    a = service 'A' { ax = service 'Ax' }
    b = service 'B' { bx = service 'Bx' }
  }
${links.join('\n')}
}
views {
  view v of root {
    title 'V'
    include *
  }
}
`

const label = (src) => {
  const r = compute(src)
  const v = r.views.find((x) => x.id === 'v')
  return v.edges.find((e) => e.source === 'root.a' && e.target === 'root.b')?.label
}

test('edge label merging across multi-relation connections', () => {
  const D1 = "  root.a -> root.b 'direct'"
  const D2 = "  root.a -> root.b 'direct2'"
  const S1 = "  root.a.ax -> root.b.bx 'sub1'"
  const S2 = "  root.a.ax -> root.b.bx 'sub2'"
  assert.equal(label(shell([D1, "  root.a -> root.b 'direct'", S1])), '[...]')
  assert.equal(label(shell([D1, D2])), '[...]')
  assert.equal(label(shell([D1, D2, S1])), '[...]')
  assert.equal(label(shell([D1, S1, S2])), 'direct')
  assert.equal(label(shell([D1, S1, "  root.a.ax -> root.b.bx 'sub1'"])), 'direct')
  assert.equal(label(shell(["  root.a -> root.b", "  root.a -> root.b 'named'"])), 'named')
})
