// @ts-check
// Seeded fuzz parity: ~200 deterministic random v2 outlines, computed by both
// the full LikeC4 engine and the lean engine, compared with the shared
// canonical projection. The generator only emits constructs the restricted
// shape supports: nested groups, leaf elements with kind/tags/description/
// technology, forward links (plain or async/data), one flow, one question
// view. Endpoints are unique names, so resolution is exact and no link joins
// an element with its own content (a translator error by design).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { canonical, canonicalModel } from './lean-canonical.mjs'
import { KINDS, RELATION_KINDS, STATES, MARKS } from '../src/core/vocab.js'

const root = fileURLToPath(new URL('..', import.meta.url))
const { compute: fullCompute } = await import(root + '/skills/architecture-diagrams/assets/engine.mjs')
const { compute: leanCompute, modelOf } = await import(root + '/src/lean/index.mjs')

/** Deterministic PRNG (mulberry32). */
function rng(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const int = (f, lo, hi) => lo + Math.floor(f() * (hi - lo + 1))
const pick = (f, xs) => xs[Math.floor(f() * xs.length)]
const chance = (f, p) => f() < p

const WORDS = ['alpha', 'beta', 'gamma', 'delta', 'echo', 'fox', 'golf', 'hotel', 'india', 'juliet', 'kilo', 'lima', 'mike', 'nova', 'oscar', 'papa', 'quebec', 'romeo']
const LEAF_KINDS = KINDS.filter((k) => k !== 'system')
const TAGS = [...STATES, ...MARKS]
const TECHS = ['Node 22', 'React', 'Postgres', 'Go', 'Redis', 'Kafka']
const LINK_LABELS = ['calls', 'reads', 'writes', 'publishes', 'renders', 'validates', 'stores', 'syncs']

/**
 * One random v2 outline. @param {number} seed
 * @returns {{text: string}} the source text.
 */
export function generate(seed) {
  const f = rng(seed)
  const names = new Set()
  const parent = new Map() // name -> parent name or null
  const ancestors = (n) => {
    const out = new Set()
    for (let p = parent.get(n); p; p = parent.get(p)) out.add(p)
    return out
  }
  const joinsContent = (a, b) => a === b || ancestors(a).has(b) || ancestors(b).has(a)
  const name = () => {
    let n
    do n = pick(f, WORDS) + int(f, 1, 99)
    while (names.has(n))
    names.add(n)
    return n
  }
  /** @param {number} depth @param {string|null} p @param {string[]} lines */
  const node = (depth, p, lines, pad) => {
    const t = name()
    parent.set(t, p)
    if (depth < 3 && chance(f, 0.4)) {
      lines.push(pad + t)
      const kids = int(f, 1, 3)
      for (let i = 0; i < kids; i++) node(depth + 1, t, lines, pad + '  ')
    } else {
      const parts = [t, `[${pick(f, LEAF_KINDS)}]`]
      if (chance(f, 0.6)) parts.push(`#${pick(f, TAGS)}`)
      if (chance(f, 0.3)) parts.push(`"${pick(f, LINK_LABELS)} service"`)
      lines.push(pad + parts.join(' '))
      if (chance(f, 0.4)) lines.push(pad + '  why: ' + pick(f, LINK_LABELS))
      if (chance(f, 0.25)) lines.push(pad + `  tech: ${pick(f, TECHS)}`)
    }
    return t
  }
  const body = []
  const all = []
  const roots = int(f, 1, 3)
  for (let i = 0; i < roots; i++) {
    const t = name()
    parent.set(t, null)
    body.push(t)
    all.push(t)
    const kids = int(f, 1, 4)
    for (let k = 0; k < kids; k++) all.push(node(1, t, body, '  '))
  }
  const pair = () => {
    for (let tries = 0; tries < 20; tries++) {
      const a = pick(f, all), b = pick(f, all)
      if (!joinsContent(a, b)) return [a, b]
    }
    return null
  }
  const text = ['// diagram v2', ...body]
  const seenPairs = new Set()
  for (let i = 0; i < int(f, 0, 10); i++) {
    const p = pair()
    if (!p) continue
    const key = p[0] + '>' + p[1]
    if (seenPairs.has(key)) continue
    seenPairs.add(key)
    const l = `${p[0]} -> ${p[1]} : ${pick(f, LINK_LABELS)}`
    text.push(chance(f, 0.2) ? l.replace(' -> ', ` -> [${pick(f, RELATION_KINDS)}] `) : l)
  }
  if (chance(f, 0.5)) {
    // Sequence views reject nested actors: all step endpoints must be pairwise unrelated.
    const steps = [...Array(int(f, 2, 5))].map((_, i) => {
      const p = pair()
      return p ? `  ${i < 2 ? 1 : 2}. ${p[0]} -> ${p[1]} : ${pick(f, LINK_LABELS)}` : null
    }).filter(Boolean)
    // A sequence view forbids one actor containing another (distinct elements only).
    const contains = (a, b) => ancestors(a).has(b) || ancestors(b).has(a)
    const actors = [...new Set(steps.flatMap((s) => s.split(' :')[0].replace(/^\s*\d+\.\s/, '').split(' -> ')))]
    const flat = actors.every((a, i) => actors.slice(i + 1).every((b) => !contains(a, b)))
    if (steps.length && flat) {
      const title = name() + ' run'
      text.push(`flow: ${title}`, ...steps)
    }
  }
  if (chance(f, 0.5)) {
    text.push(`view: ${name()} ${chance(f, 0.5) ? '"the critical path"' : ''}`)
    for (const n of [...all].sort(() => f() - 0.5).slice(0, int(f, 2, 5))) text.push('  ' + n)
  }
  return { text: text.filter(Boolean).join('\n') }
}

test('lean fuzz: 200 seeded v2 outlines match the full engine', async () => {
  const failures = []
  for (let seed = 1; seed <= 200; seed++) {
    const { text } = generate(seed)
    let A, B
    try {
      A = canonical(await fullCompute(text))
    } catch (e) {
      failures.push(`seed ${seed}: full engine threw: ${e.message}`)
      continue
    }
    try {
      B = canonical(leanCompute(text))
    } catch (e) {
      failures.push(`seed ${seed}: lean threw ${e.name}: ${e.message}\n--- source ---\n${text}`)
      continue
    }
    if (JSON.stringify(A) !== JSON.stringify(B)) {
      // Locate the first differing view for the report.
      let where = 'model or view set'
      for (const a of A.views) {
        const b = B.views.find((x) => x.id === a.id)
        if (!b || JSON.stringify(b) !== JSON.stringify(a)) {
          where = `view ${a.id}`
          break
        }
      }
      failures.push(`seed ${seed}: differs at ${where}`)
    }
  }
  assert.deepStrictEqual(failures, [], failures.slice(0, 4).join('\n\n'))
})

test('lean fuzz: model summary matches for 200 seeded v2 outlines', async () => {
  const failures = []
  for (let seed = 1; seed <= 200; seed++) {
    const { text } = generate(seed)
    const A = canonicalModel((await fullCompute(text)).model)
    const B = canonicalModel(modelOf(text))
    if (JSON.stringify(A) !== JSON.stringify(B)) failures.push(`seed ${seed}`)
  }
  assert.deepStrictEqual(failures, [])
})
