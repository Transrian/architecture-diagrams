// @ts-check
// Lean diagram parser. Reads the restricted LikeC4 v1 subset — the shape the
// v2 translator emits and hand-written v1 diagrams of the same shape use —
// into an explicit model: elements, relations, views. Geometry-free.
//
//   model { id = kind 'title' { body } | kind id { body } | a -> b 'label' { body } }
//   views { view id [of fqn] { body } | dynamic view id { body } }
// Both block kinds may repeat; anything outside this shape throws Unsupported.
// View declarations parse in parse-views.mjs.
import { KINDS } from '../core/vocab.js'
import { scan } from '../engine/scanner.mjs'
import { parseView } from './parse-views.mjs'

export class Unsupported extends Error {
  /** @param {string} reason */
  constructor(reason) {
    super('Unsupported: ' + reason)
    this.name = 'Unsupported'
  }
}

export const isKind = (v) => KINDS.includes(v)

/** Token cursor over the scanner output. */
class P {
  /** @param {Array<{type: string, value: string, line: number}>} t */
  constructor(t) {
    this.t = t
    this.i = 0
  }
  /** @param {number} [o] */
  peek(o = 0) {
    return this.t[this.i + o]
  }
  done() {
    return this.i >= this.t.length
  }
  /** @param {string} [v] @param {number} [o] */
  word(v, o = 0) {
    const t = this.peek(o)
    return !!t && t.type === 'word' && (v === undefined || t.value === v)
  }
  /** @param {string} v @param {number} [o] */
  sym(v, o = 0) {
    const t = this.peek(o)
    return !!t && t.type === 'symbol' && t.value === v
  }
  /** @param {number} [o] */
  str(o = 0) {
    const t = this.peek(o)
    return t?.type === 'string' ? t.value : undefined
  }
  /** True when the token at offset o is a word (any value). @param {number} o */
  wordAt(o) {
    return this.word(undefined, o)
  }
  next() {
    return this.t[this.i++]
  }
  /** @param {string} v */
  expect(v) {
    if (!this.sym(v)) throw this.err(`expected '${v}'`)
    return this.next()
  }
  /** @param {string} v */
  expectWord(v) {
    if (!this.word(v)) throw this.err(`expected '${v}'`)
    return this.next()
  }
  expectString() {
    const s = this.str()
    if (s === undefined) throw this.err('expected a quoted string')
    this.next()
    return s
  }
  /** @param {string} msg */
  err(msg) {
    const t = this.peek()
    return new Unsupported(`${msg} near ${t ? `"${t.value}" (line ${t.line})` : 'end of input'}`)
  }
}

/** One fqn: word(.word)* */
export function parseRef(p) {
  if (!p.word()) throw p.err('expected an element reference')
  let fqn = p.next().value
  while (p.sym('.') && p.wordAt(1)) {
    p.next()
    fqn += '.' + p.next().value
  }
  return fqn
}

/** True when a relation expression starts at the cursor (fqn then an arrow). */
export function relAhead(p) {
  let o = 0
  while (p.sym('.', o + 1) && p.wordAt(o + 2)) o += 2
  return (
    p.sym('->', o + 1) ||
    (p.sym('<', o + 1) && p.sym('->', o + 2)) ||
    (p.sym('-', o + 1) && p.sym('[', o + 2))
  )
}

/** `#tag #tag ...` on one line. */
function parseTags(p, tags) {
  do {
    p.next()
    if (!p.word()) throw p.err('expected a tag name')
    tags.push(p.next().value)
  } while (p.sym('#') && p.wordAt(1))
}

/** `metadata { key 'value' ... }` or `style { ... }` into an object. */
function parseKv(p, out) {
  p.expect('{')
  while (!p.sym('}')) {
    if (!p.word()) throw p.err('expected a key')
    const key = p.next().value
    const s = p.str()
    if (s !== undefined) {
      out[key] = s
      p.next()
      continue
    }
    if (p.word()) {
      out[key] = p.next().value
      continue
    }
    // Numbers arrive as single-character symbol tokens (e.g. opacity 15).
    let num = ''
    while (p.peek()?.type === 'symbol' && /^[\d.+\-]$/.test(p.peek().value)) num += p.next().value
    if (num) out[key] = num
    else throw new Unsupported(`value for '${key}' is not supported by the lean parser`)
  }
  p.next()
  return out
}

/** `icon none` | `icon pack:name` | `icon 'pack:name'` — hyphens are per-char symbols. */
function parseIcon(p) {
  if (p.str() !== undefined) return p.expectString()
  if (!p.word()) throw p.err('icon takes none or pack:name')
  let v = p.next().value
  while (
    p.peek()?.type === 'symbol' && (p.peek().value === ':' || p.peek().value === '-') && p.wordAt(1)
  ) {
    v += p.next().value + p.next().value
  }
  return v
}

/**
 * One element declaration. Form A: `id = kind 'title'`. Form B: `kind id`
 * (title defaults to the id). A positional title without an id throws.
 * @param {P} p @param {string[]} elements @param {string} [scope]
 */
function parseElementHead(p, elements, relations, scope = '') {
  let id, kind, title
  const line = p.peek()?.line ?? 0
  if (p.sym('=', 1)) {
    id = p.next().value
    p.next()
    if (!p.word() || !isKind(p.peek().value))
      throw new Unsupported(`'${p.peek()?.value ?? ''}' is not an element kind`)
    kind = p.next().value
    title = p.str()
    if (title !== undefined) p.next()
    else title = id
  } else {
    kind = p.next().value
    if (!p.word()) throw p.err('expected an element id after the kind')
    id = p.next().value
    if (p.str() !== undefined)
      throw new Unsupported(`positional title in '${kind} ${id}': declare an id (id = kind title)`)
    title = id
  }
  const el = {
    id: scope ? scope + '.' + id : id,
    kind, title, line,
    summary: '', description: '', technology: '',
    icon: null, tags: [], metadata: {}, style: {},
  }
  if (p.sym('{')) parseBody(p, el, el.id, elements, relations)
  elements.push(el)
}

/**
 * Element/relation body: tags, description/summary/technology/title, icon,
 * metadata, style; plus nested element declarations and relations.
 * @param {P} p @param {object} target @param {string|null} scope @param {string[]|null} elements
 */
function parseBody(p, target, scope, elements, relations) {
  p.expect('{')
  while (!p.sym('}')) {
    const t = p.peek()
    if (!t) throw p.err('expected the closing brace')
    if (t.type === 'symbol' && t.value === '#') {
      parseTags(p, target.tags)
      continue
    }
    if (t.type === 'word') {
      if (scope && relAhead(p)) {
        parseRelation(p, relations, scope)
        continue
      }
      if (scope && (p.sym('=', 1) || (isKind(t.value) && p.wordAt(1)))) {
        parseElementHead(p, elements, relations, scope)
        continue
      }
      const key = p.next().value
      if (key === 'metadata') parseKv(p, target.metadata)
      else if (key === 'style') parseKv(p, target.style)
      else if (key === 'icon') target.icon = parseIcon(p)
      else if (key === 'description' || key === 'summary' || key === 'technology' || key === 'title') {
        const s = p.str()
        if (s === undefined) throw p.err(`${key} takes a quoted string`)
        p.next()
        if (key === 'title') target.title = s
        else target[key] = s
      } else throw new Unsupported(`body key '${key}' is not supported by the lean parser`)
      continue
    }
    throw p.err(`unexpected '${t.value}'`)
  }
  p.next()
}

/**
 * `a -> b 'label' { body }` or `a -[kind]-> b 'label' { body }`.
 * Endpoints are scope-relative when the relation sits in an element body.
 */
function parseRelation(p, relations, scope = null) {
  const source = parseRef(p)
  let kind = null
  if (p.sym('-', 0) && p.sym('[', 1) && p.wordAt(2) && p.sym(']', 3) && p.sym('->', 4)) {
    kind = p.peek(2).value
    p.next(); p.next(); p.next(); p.next(); p.next()
  } else if (p.sym('->')) p.next()
  else if (p.sym('<') && p.sym('->', 1))
    throw new Unsupported(`bidirectional '<->' link ${source}: write it as two one-way links`)
  else throw p.err(`expected an arrow after '${source}'`)
  const rel = { source, target: parseRef(p), kind, title: '', tags: [], metadata: {}, scope }
  const t = p.str()
  if (t !== undefined) {
    rel.title = t
    p.next()
  }
  if (p.sym('{')) parseBody(p, rel, null, null, null)
  relations.push(rel)
}

/** Parse the whole diagram. @param {string} source */
export function parseDiagram(source) {
  const p = new P(scan(source))
  const elements = [], relations = [], views = []
  while (!p.done()) {
    if (p.word('model')) {
      p.next()
      p.expect('{')
      while (!p.sym('}')) {
        const t = p.peek()
        if (!t || t.type !== 'word') throw p.err('expected a declaration or a relation')
        if (p.sym('=', 1)) parseElementHead(p, elements, relations)
        else if (relAhead(p)) parseRelation(p, relations)
        else if (isKind(t.value) && p.wordAt(1)) parseElementHead(p, elements, relations)
        else throw new Unsupported(`cannot parse '${t.value} ...' in model`)
      }
      p.next()
    } else if (p.word('views')) {
      p.next()
      p.expect('{')
      while (!p.sym('}')) parseView(p, views)
      p.next()
    } else if (p.word('specification')) throw new Unsupported('specification blocks')
    else if (p.word()) throw new Unsupported(`top-level '${p.peek().value}' is not supported by the lean parser`)
    else throw p.err('unexpected token')
  }
  return { elements, relations, views }
}
