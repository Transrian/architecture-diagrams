import { writeFile, rename, unlink, realpath } from 'node:fs/promises'
import path from 'node:path'
import { strict as deepEqual } from 'node:assert'
import { verdict, locations, loadEngine } from './verdict.mjs'
import { buildHtml, readHistory } from './html.mjs'
import { ensureIgnored, stripDiagramExtension } from './history.mjs'
import { pathToFileURL } from 'node:url'
import { targetHash } from '../core/links.js'
import * as lean from '../lean/index.mjs'
import { Unsupported } from '../lean/parse.mjs'
import { canonicalModel, canonicalOrdered } from '../core/canonical.js'

/** Deep equality as a boolean (the gate falls back instead of crashing on mismatch). */
const same = (a, b) => {
  try {
    deepEqual.deepEqual(a, b)
    return true
  } catch {
    return false
  }
}

/**
 * Render-time parity gate: an embedded page ships the lean engine only when it
 * matches the full engine on every source the page carries.
 *  - `modelOf` parity (canonicalModel) for the current source and every
 *    history snapshot;
 *  - `compute` parity (canonicalOrdered, display order included) for the
 *    current source with the default options and with every group unfolded.
 * Option-set decision: view computation is a pure function of (model,
 * unfolded set) and direction-invariant (autoLayout directives are geometry
 * only; the oracle asserts TB+LR parity). Unfolding group `g` in scope `s`
 * only adds `include g.*` lines to the views that show `s` (src/engine/
 * views.mjs `unfoldedIn`), so every unfold set is a slice of the
 * fully-unfolded output: the full-expand comparison covers every unfold the
 * viewer can produce. Any Unsupported throw or inequality falls back to the
 * full engine (the larger page). Model icons are compared only inside the
 * compute parity, after both engines run on the reduced page icon index.
 * @returns {Promise<{engineMode: 'lean'|'full', iconIndex: object}>}
 */
export async function gateEngine(eng, source, history) {
  const sources = [source, ...Object.values(history)]
  const iconIndex = await eng.iconIndexFor(sources)
  try {
    for (const s of sources) {
      const full = await eng.modelOf(s) // full index, cached by iconIndexFor
      if (!full || !same(canonicalModel(lean.modelOf(s)), canonicalModel(full)))
        return { engineMode: 'full', iconIndex }
    }
    eng.setIconIndex(iconIndex)
    lean.setIconIndex(iconIndex)
    const fullDefault = await eng.compute(source)
    if (!same(canonicalOrdered(fullDefault), canonicalOrdered(lean.compute(source))))
      return { engineMode: 'full', iconIndex }
    const expand = Object.keys(fullDefault.model?.elements ?? {}).filter((id) =>
      fullDefault.model.elements[id].children.length > 0,
    )
    if (expand.length) {
      const fullExpand = await eng.compute(source, { expand })
      if (!same(canonicalOrdered(fullExpand), canonicalOrdered(lean.compute(source, { expand }))))
        return { engineMode: 'full', iconIndex }
    }
    return { engineMode: 'lean', iconIndex }
  } catch (error) {
    if (error instanceof Unsupported) return { engineMode: 'full', iconIndex }
    throw error
  }
}

/**
 * Validates `file` and, when valid (or `force`), writes its offline HTML page.
 * @returns {Promise<{report: object, output: string|null}>} output: the page written, if any.
 */
export async function render(file, { history = true, historyMax = 50, lang = null, output = null, force = false } = {}) {
  const report = await verdict(file, { history })
  if (report.code === 2 || (!report.ok && !force)) return { report, output: null }
  const { absolute, dir, historyDir } = locations(file)
  const target = path.resolve(output ?? stripDiagramExtension(absolute) + '.html')
  // Resolve directory aliases too: a symlinked output parent must not bypass
  // the source-overwrite guard. rename replaces an output symlink, not its target.
  const resolvedOutput = path.join(await realpath(path.dirname(target)), path.basename(target))
  const sourceEntry = path.join(await realpath(path.dirname(absolute)), path.basename(absolute))
  if (resolvedOutput === sourceEntry || resolvedOutput === (await realpath(absolute)))
    throw new Error('The HTML output must not overwrite the source diagram')
  if (path.basename(dir) === '.diagram') await ensureIgnored(dir)
  const snapshots = await readHistory(historyDir, historyMax)
  const { engineMode, iconIndex } = await gateEngine(await loadEngine(), report.source, snapshots)
  const html = await buildHtml({
    mode: 'embedded',
    name: path.basename(file, path.extname(file)),
    source: report.source,
    history: snapshots,
    lang,
    engineMode,
    iconIndex,
    verdict: {
      errors: report.result.errors,
      problems: report.result.problems,
      advisories: report.result.advisories,
    },
  })
  const temporary = `${target}.${process.pid}.tmp`
  // Both paths are absolute and known here. Only the newly-created temporary
  // file is removed if an atomic rename fails; an existing output stays intact.
  let created = false
  try {
    await writeFile(temporary, html, { flag: 'wx' })
    created = true
    await rename(temporary, target)
    created = false
  } finally {
    if (created) await unlink(temporary)
  }
  return { report, output: target }
}

/**
 * What to print after a page is written: its path and the link to give the user. With `focus` (a view title or
 * an element name), the link opens the page on it (`#view=…` / `#el=…`); an unknown name keeps the plain link.
 * @param {string} output @param {any} result - the accepted compute result @param {string | null} [focus]
 */
export function pageLines(output, result, focus = null) {
  const href = pathToFileURL(output).href
  if (!focus || !result?.model) return `HTML: ${output}\nOpen: ${href}`
  const target = targetHash(result, focus)
  if ('error' in target) return `HTML: ${output}\nOpen: ${href}\nFocus not found: ${target.error}`
  return `HTML: ${output}\nOpen: ${href}${target.hash}`
}
