// @ts-check
// View parsing for the lean parser: include/exclude expressions, element and
// dynamic view declarations. Used by parseDiagram (parse.mjs).
import { Unsupported, parseRef } from './parse.mjs'

/**
 * One include/exclude expression: `*`, fqn, `fqn.*`, `fqn._`, `fqn.**`,
 * `#tag`. A relation tail (`a -> b`, `a <-> b`) is appended by
 * `parseRule` via `operandTail`. A bare word is always an element
 * reference (LikeC4 has no kind-include syntax in this grammar).
 */
function parseExpr(p) {
  if (p.sym('#')) {
    p.next()
    if (!p.word()) throw p.err('expected a tag name')
    return { kind: 'tag', tag: p.next().value }
  }
  if (p.sym('*')) {
    p.next()
    return operandStar(p)
  }
  if (!p.word()) throw p.err('expected an include/exclude expression')
  const ref = parseRef(p)
  if (ref === 'outgoing' || ref === 'incoming' || ref === 'inout')
    throw p.err(`view keyword '${ref}' is not supported by the lean engine`)
  if (p.sym('.') && (p.sym('*', 1) || p.sym('_', 1) || (p.sym('.', 1) && p.sym('*', 2)))) {
    if (p.sym('.', 1) && p.sym('*', 2)) {
      p.next(); p.next(); p.next()
      return { kind: 'descendants', ref }
    }
    p.next()
    const sel = p.next().value
    return sel === '*' ? { kind: 'children', ref } : { kind: 'expanded', ref }
  }
  return { kind: 'ref', ref }
}

/** Relation tail after a star source: `-> op`, `<-> op`; a lone `*` means no relation. */
function operandStar(p) {
  if (p.sym('->')) {
    p.next()
    return { kind: 'rel', dir: 'fwd', source: { kind: 'star' }, target: parseOperand(p) }
  }
  if (p.sym('<') && p.sym('->', 1)) {
    p.next(); p.next()
    return { kind: 'rel', dir: 'both', source: { kind: 'star' }, target: parseOperand(p) }
  }
  return { kind: 'star' }
}

function parseOperand(p) {
  if (p.sym('*')) {
    p.next()
    return { kind: 'star' }
  }
  const ref = parseRef(p)
  return { kind: 'ref', ref }
}

/** A non-star operand followed by an arrow becomes a relation expression. */
function operandTail(p, expr) {
  if (expr.kind === 'star' || expr.kind === 'tag') return null
  if (p.sym('->')) {
    p.next()
    return { kind: 'rel', dir: 'fwd', source: expr, target: parseOperand(p) }
  }
  if (p.sym('<') && p.sym('->', 1)) {
    p.next(); p.next()
    return { kind: 'rel', dir: 'both', source: expr, target: parseOperand(p) }
  }
  return null
}

/** One rule: `include`/`exclude` plus its comma-separated expressions. */
function parseRule(p, view) {
  const op = p.next().value
  const rule = { op, exprs: [] }
  for (;;) {
    const e = parseExpr(p)
    rule.exprs.push(operandTail(p, e) ?? e)
    if (!p.sym(',')) break
    p.next()
  }
  view.rules.push(rule)
}

/** One step line of a dynamic view: `a -> b 'label'`. */
function parseStep(p) {
  const source = parseRef(p)
  if (!p.sym('->')) throw p.err('expected a step arrow')
  p.next()
  const step = { source, target: parseRef(p), title: '' }
  const t = p.str()
  if (t !== undefined) {
    step.title = t
    p.next()
  }
  return step
}

/** One view declaration, including dynamic views with steps and parallel blocks. */
function parseView(p, views) {
  let dynamic = false
  if (p.word('dynamic')) {
    dynamic = true
    p.next()
  }
  p.expectWord('view')
  if (!p.word()) throw p.err('expected a view id')
  const id = p.next().value
  let viewOf = null
  if (p.word('of')) {
    p.next()
    viewOf = parseRef(p)
  }
  p.expect('{')
  const view = {
    id, type: dynamic ? 'dynamic' : 'element', viewOf,
    title: null, description: null, rules: [], steps: [],
  }
  let block = 0
  while (!p.sym('}')) {
    if (p.sym(';')) {
      p.next()
      continue
    }
    if (p.word('title')) {
      p.next()
      view.title = p.expectString()
    } else if (p.word('description')) {
      p.next()
      view.description = p.expectString()
    } else if (p.word('include') || p.word('exclude')) {
      if (dynamic) throw new Unsupported(`include/exclude rules in dynamic view '${id}'`)
      parseRule(p, view)
    } else if (p.word('autoLayout')) {
      p.next()
      if (p.word()) view.direction = p.next().value
    } else if (dynamic && p.word('parallel')) {
      p.next()
      p.expect('{')
      const members = []
      while (!p.sym('}')) {
        members.push(parseStep(p))
        if (p.sym(';')) p.next()
      }
      p.next()
      block += 1
      const multi = members.length > 1
      members.forEach((s, i) => view.steps.push({ ...s, index: block, par: multi ? i + 1 : null }))
    } else if (dynamic) {
      block += 1
      view.steps.push({ ...parseStep(p), index: block, par: null })
    } else throw new Unsupported(`unexpected '${p.peek()?.value ?? 'token'}' in view '${id}'`)
  }
  p.next()
  views.push(view)
}

export { parseView }
