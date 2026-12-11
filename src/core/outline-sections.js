// @ts-check
// The sections after the elements and links of a `diagram v2` outline: flows (`flow:` then numbered link
// steps) and focus views (`view: Title "question"` then one element name per line). Names resolve like link
// endpoints once the whole file is read.
import { attributeOf, unquote } from './outline.js'

/** @typedef {import('./graph.js').Graph} Graph */
/** @typedef {{message: string, line: number, character: number}} Diagnostic */
/** @typedef {(raw: string) => ({id: string, guessed?: string} | {error: string})} Resolve */

const FLOW = /^(flow|flux)\s*:\s*/i
const VIEW = /^(view|vue)\s*:\s*/i

/** Details under a flow step (when:, why: …) stay on the step. @returns {boolean} whether it was used */
export function stepDetail(owner, body) {
  if (!owner || owner.kind !== 'flow' || !owner.ref.steps.length) return false
  const attr = attributeOf(body)
  if (!attr) return false
  const step = owner.ref.steps.at(-1)
  step.attrs = { ...step.attrs, [(attr[1] ?? attr[3]).toLowerCase()]: unquote(attr[2] ?? '') }
  return true
}

/** A `flow:` or `view:` header at the left margin opens its section. @returns {boolean} */
export function sectionHeader(state, body, indent, line) {
  if (indent !== 0) return false
  if (FLOW.test(body) && /\S/.test(body.replace(FLOW, ''))) {
    const flow = { title: unquote(body.replace(FLOW, '')), steps: [], line }
    state.graph.flows.push(flow)
    state.stack.push({ indent, kind: 'flow', ref: flow })
    return true
  }
  if (!VIEW.test(body) || !/\S/.test(body.replace(VIEW, ''))) return false
  let rest = body.replace(VIEW, '').trim()
  let description
  const desc = /\s"((?:[^"\\]|\\.)*)"\s*$/.exec(rest)
  if (desc) {
    description = desc[1].replace(/\\(["\\])/g, '$1')
    rest = rest.slice(0, desc.index)
  }
  const view = { title: unquote(rest), ...(description && { description }), line, items: [], ids: [] }
  state.graph.views.push(view)
  state.stack.push({ indent, kind: 'view', ref: view })
  return true
}

/** One line under a section header: a flow step (a link) or a view item (an element name). */
export function sectionLine(state, owner, link, body, index, line) {
  if (owner.kind === 'flow') {
    if (!link) return fail(state, line, 'a flow step must be a link "A -> B : label"')
    return owner.ref.steps.push({ ...link, index, line, attrs: {} })
  }
  if (link) return fail(state, line, 'a view lists element names, one per line: it draws the links between them itself')
  if (attributeOf(body)) return fail(state, line, 'under a view, write element names only, one per line')
  owner.ref.items.push({ ref: unquote(body), line })
}

function fail(state, line, message) {
  state.errors.push({ message, line, character: 1 })
}

/**
 * Resolve flow steps and view items with the final resolver.
 * @param {Graph} graph @param {Resolve} resolve @param {Diagnostic[]} errors
 * @param {(ref: string, guessed: string | undefined, line: number) => void} note
 */
export function resolveSections(graph, resolve, errors, note) {
  const hit = (ref, line) => {
    const found = resolve(ref)
    if ('error' in found) errors.push({ message: found.error, line, character: 1 })
    else note(ref, found.guessed, line)
    return found
  }
  for (const flow of graph.flows) {
    flow.steps = flow.steps.flatMap((step) => {
      const from = hit(step.from, step.line)
      const to = hit(step.to, step.line)
      if ('error' in from || 'error' in to) return []
      const swap = step.arrow === '<-'
      return [
        { from: (swap ? to : from).id, to: (swap ? from : to).id, label: step.label, index: step.index,
          line: step.line, attrs: step.attrs, arrow: step.arrow },
      ]
    })
  }
  const nodes = new Set(graph.nodes.map((n) => n.id))
  for (const view of graph.views) {
    for (const item of view.items) {
      const found = hit(item.ref, item.line)
      if ('error' in found) continue
      if (!nodes.has(found.id)) errors.push({ message: `a view lists elements, not links: "${item.ref}"`, line: item.line, character: 1 })
      else if (!view.ids.includes(found.id)) view.ids.push(found.id)
    }
  }
}
