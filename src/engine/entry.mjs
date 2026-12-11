// Public engine entry shared by CLI and browser bundles.
import { PRELUDE, orient } from './vocabulary.mjs'
import { cachedParse, quiet } from './parse.mjs'
import { load, collectErrors } from './load.mjs'
import { iconReport } from './model.mjs'
import { generateViews, decorate, unfoldFocus } from './views.mjs'
import { lint, advise } from './lint.mjs'
import { prepare, remap, nameOf } from './source.mjs'

export { KINDS, RELATION_KINDS, STATES, MARKS, RULES, FORMAT, FORMAT_VERSION, FORMATS, ROOT_LEAF_KINDS } from '../core/vocab.js'
export { PRELUDE, formatOf, stateOf, orient } from './vocabulary.mjs'
export { setIconIndex, modelOf, iconIndexFor, iconIds } from './parse.mjs'
export { iconReport } from './model.mjs'
export { lint, advise } from './lint.mjs'

/**
 * Parse and lay out one diagram source: `// diagram v1` text or a `// diagram v2`
 * outline. v2 is translated to LikeC4 first; every diagnostic carries v2 lines
 * and names elements by their file titles.
 * @param {string} source - the diagram text.
 * @param {{direction?: string, flowDirection?: string, expand?: string[]}} [options] - expand: groups unfolded in place.
 * Dynamic views use direction unless flowDirection is supplied; explicit autoLayout rules always win.
 * @returns {Promise<{errors: any[], problems: any[], advisories: any[], views: any[], schemas: any[],
 *   extras: any[], model: any, notes: any[], format: number, names: Record<string, string> | null}>}
 */
export async function compute(source, options = {}) {
  quiet()
  const p = prepare(source)
  if (p.errors.length)
    return {
      errors: p.errors,
      problems: [],
      advisories: [],
      views: [],
      schemas: [],
      extras: [],
      model: null,
      notes: [],
      format: p.format,
      names: p.names,
    }
  const r = await computeLikeC4(p.likec4, options, { nameOf: nameOf(p), format: p.format, focus: p.focus ?? {} })
  // Tolerant name reads and other v2 notes already carry v2 lines: never remapped.
  return {
    ...r,
    errors: remap(r.errors, p),
    problems: remap(r.problems, p),
    advisories: remap(r.advisories, p),
    notes: p.notes,
    format: p.format,
    names: p.names,
  }
}

/** The unchanged v1 pipeline: parse, lay out and lint one LikeC4 diagram. */
async function computeLikeC4(source, options = {}, ctx = {}) {
  const empty = { problems: [], advisories: [], views: [], schemas: [], extras: [], model: null }
  const { errors: parseErrors, model } = await cachedParse(source)
  const errors = [...parseErrors]
  if (!model) return { errors, ...empty }
  const expand = new Set(options.expand ?? [])
  const gen = generateViews(model, expand, source)
  let full = unfoldFocus(source, ctx.focus, model, expand) + gen.text
  if (options.direction || options.flowDirection) full = orient(full, options.direction, options.flowDirection)
  let second
  let views = []
  try {
    second = await load({ 'prelude.c4': PRELUDE, 'diagram.c4': full })
    const sourceLines = source.split('\n').length
    errors.push(
      ...collectErrors(second).map((error) =>
        error.line >= sourceLines ? { ...error, message: 'generated views: ' + error.message, line: 0, character: 1 } : error,
      ),
    )
    if (!errors.length) views = await second.diagrams()
  } catch (e) {
    errors.push({ message: 'layout: ' + String(e?.message ?? e), line: 0, character: 0, file: 'diagram.c4' })
  } finally {
    try {
      await second?.dispose()
    } catch {}
  }
  decorate(views, model, gen.viewOfElement, gen.generated, expand, ctx.focus)
  // The implicit landscape view only matters when there is no group at all.
  const shown = gen.schemas.length > 0 ? views.filter((v) => v.id !== 'index') : views
  // Unfolded views are bigger on purpose: only the diagram itself is checked.
  const problems = lint(model, source, ctx)
  const advisories = expand.size ? [] : advise(model, shown, source, ctx)
  const schemas =
    gen.schemas.length > 0 ? gen.schemas : views.some((v) => v.id === 'index') ? [{ view: 'index', element: null, title: '∗' }] : []
  return {
    errors,
    problems,
    advisories,
    views,
    schemas,
    extras: gen.extras,
    model,
    viewOfElement: gen.viewOfElement,
    icons: iconReport(model),
  }
}
