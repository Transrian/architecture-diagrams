// @ts-check
// The `views {}` part of a translated `diagram v2` graph: flows become dynamic views, focus views become
// element views that show the listed elements inside their ancestor groups and only the links between them.
import { RULES } from './vocab.js'
import { hashId, quote, slug } from './translate-ids.js'

/** @typedef {import('./translate.js').Context} Context */
/** @typedef {import('./graph.js').Step} Step */

/** Append one line with its origin. @param {Context} ctx @param {string} text @param {number} line */
export function put(ctx, text, line) {
  ctx.lines.push(text)
  ctx.origin.push(line)
}

/** A problem with a link between two elements (self or containment), or null. @param {Context} ctx */
export function linkProblem(ctx, from, to, line) {
  if (from === to) return { message: `"${ctx.idx.path(from)}" links to itself`, line, character: 1 }
  const a = ctx.fqnOf[from]
  const b = ctx.fqnOf[to]
  const [group, inner] = a.startsWith(b + '.') ? [b, a] : b.startsWith(a + '.') ? [a, b] : [null, null]
  if (!group) return null
  return {
    message: `"${ctx.names[group]}" contains "${ctx.names[inner]}": a group cannot link to its own content; link the parts instead`,
    line, character: 1,
  }
}

/** `<prefix>_<title slug>` (hash when the title has no letters), unique among `taken`. */
function freshId(taken, prefix, title) {
  const base = `${prefix}_${slug(title) || hashId(title).slice(2)}`
  let id = base
  for (let i = 2; taken.has(id); i++) id = `${base}_${i}`
  taken.add(id)
  return id
}

/** A step problem (endpoint that is a link, self or containment), or null. @param {Context} ctx @param {Step} step */
function stepProblem(ctx, step) {
  if (!ctx.byId.has(step.from) || !ctx.byId.has(step.to))
    return { message: 'a flow step must link two elements', line: step.line, character: 1 }
  return linkProblem(ctx, step.from, step.to, step.line)
}

/** One dynamic view: id, title, steps, parallel blocks. Step attrs are not emitted (known limitation).
 * @param {Context} ctx @param {import('./graph.js').Flow} flow @param {Set<string>} taken */
export function emitFlow(ctx, flow, taken) {
  /** @param {Step} step @param {string} pad */
  const stepLine = (step, pad) =>
    put(ctx, `${pad}${ctx.fqnOf[step.from]} -> ${ctx.fqnOf[step.to]}${step.label ? ` ${quote(step.label)}` : ''}`, step.line)
  const id = freshId(taken, 'flow', flow.title)
  ctx.names[id] = flow.title
  put(ctx, `  dynamic view ${id} {`, flow.line)
  put(ctx, `    title ${quote(flow.title)}`, flow.line)
  const blocks = []
  for (const step of flow.steps)
    step.index != null && blocks.at(-1)?.index === step.index
      ? blocks.at(-1).steps.push(step)
      : blocks.push({ index: step.index, steps: [step] })
  for (const block of blocks) {
    const valid = block.steps.filter((step) => {
      const problem = stepProblem(ctx, step)
      if (problem) ctx.errors.push(problem)
      return !problem
    })
    if (valid.length === 1) stepLine(valid[0], '    ')
    else if (valid.length > 1) {
      put(ctx, '    parallel {', block.steps[0].line)
      for (const step of valid) stepLine(step, '      ')
      put(ctx, '    }', block.steps[0].line)
    }
  }
  put(ctx, '  }', flow.line)
}

/** Why a view cannot be drawn (duplicate title, no element, long description), or null. */
function viewProblem(view, titles) {
  const at = (message) => ({ message, line: view.line, character: 1 })
  if (titles.has(view.title.toLowerCase()))
    return at(`another flow or view is titled "${view.title}": give each one its own title (links open views by title)`)
  if (!view.ids.length) return at(`view "${view.title}" lists no element: write one element name per line under it`)
  if (view.description && view.description.length > RULES.description)
    return at(`description of view "${view.title}" is ${view.description.length} chars: at most ${RULES.description}`)
  return null
}

/**
 * One focus view: the listed elements and their ancestor groups (drawn as frames), no relation at first,
 * then the relations between each pair of listed elements (merged from a listed group's content).
 * `focus[id]` keeps the listed FQNs and the closing line, where the engine inserts unfolded groups.
 * @param {Context} ctx @param {import('./graph.js').View} view @param {Set<string>} taken @param {Set<string>} titles
 */
export function emitView(ctx, view, taken, titles) {
  const problem = viewProblem(view, titles)
  if (problem) return ctx.errors.push(problem)
  titles.add(view.title.toLowerCase())
  const id = freshId(taken, 'focus', view.title)
  ctx.names[id] = view.title
  const listed = view.ids.map((n) => ctx.fqnOf[n])
  const inside = (a, b) => b.startsWith(a + '.')
  for (const a of listed) {
    const inner = listed.find((b) => inside(a, b))
    if (inner)
      ctx.notes.push({
        message: `view "${view.title}": "${ctx.names[a]}" contains listed "${ctx.names[inner]}", so it is drawn as a frame ` +
          'around it; list it alone to show it as one box',
        line: view.line, character: 1,
      })
  }
  const shown = []
  for (const fqn of listed) {
    const parts = fqn.split('.')
    for (let k = 1; k <= parts.length; k++) {
      const part = parts.slice(0, k).join('.')
      if (!shown.includes(part)) shown.push(part)
    }
  }
  const pairs = []
  for (let i = 0; i < listed.length; i++)
    for (let j = i + 1; j < listed.length; j++)
      if (!inside(listed[i], listed[j]) && !inside(listed[j], listed[i])) pairs.push(`${listed[i]} <-> ${listed[j]}`)
  put(ctx, `  view ${id} {`, view.line)
  put(ctx, `    title ${quote(view.title)}`, view.line)
  if (view.description) put(ctx, `    description ${quote(view.description)}`, view.line)
  put(ctx, `    include ${shown.join(', ')}`, view.line)
  put(ctx, '    exclude * -> *', view.line)
  if (pairs.length) put(ctx, `    include ${pairs.join(', ')}`, view.line)
  ctx.focus[id] = { listed, close: ctx.lines.length }
  put(ctx, '  }', view.line)
}
