// @ts-check
// Recompute the scores of a finished run from its raw answers, without calling any model.
// Use it after a scorer fix: validity, tokens and timings are kept; only the scores change.
import { copyFile, readFile, readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { loadCases } from './cases.mjs'
import { extractDiagram, getFormat } from './formats/index.mjs'
import { scoreBuild } from './runner.mjs'
import { parseAnswers, scoreQA } from './score-tasks.mjs'

const BUILD = new Set(['create', 'memory', 'reorganize', 'update'])

/** Parse every stored attempt in order; the conversation counts at the first one the parser accepts. */
async function reparse(dir, format, policy) {
  const files = (await readdir(dir)).filter((f) => /^answer-\d+\.txt$/.test(f))
  files.sort((a, b) => Number(a.match(/\d+/)?.[0]) - Number(b.match(/\d+/)?.[0]))
  const attempts = []
  for (const f of files) {
    const parsed = await getFormat(format).parse(extractDiagram(await readFile(path.join(dir, f), 'utf8')), { policy })
    attempts.push(parsed)
    if (parsed.graph && !parsed.errors.length) break
  }
  return attempts
}

/** @param {string} runDir @returns {Promise<{rows: number, rescored: number}>} */
export async function rescoreRun(runDir, config = {}) {
  const file = path.join(runDir, 'results.jsonl')
  const rows = (await readFile(file, 'utf8')).split('\n').filter(Boolean).map((l) => JSON.parse(l))
  const cases = new Map((await loadCases([...new Set(rows.map((r) => r.caseId))])).map((c) => [c.id, c]))
  let rescored = 0
  const out = []
  for (const row of rows) {
    const spec = cases.get(row.caseId)
    const dir = path.join(runDir, 'raw', row.key)
    if (!spec || row.failed) {
      out.push(row)
      continue
    }
    if (row.task === 'qa') {
      const answers = parseAnswers(await readFile(path.join(dir, 'answer-0.txt'), 'utf8'))
      out.push({ ...row, valid: answers != null, ...scoreQA(spec, answers) })
      rescored++
      continue
    }
    if (!BUILD.has(row.task)) {
      out.push(row)
      continue
    }
    // Validity is recomputed too, so a parser fix can turn a refused answer into an accepted one.
    // Tokens and timings stay those of the recorded conversation, which may have had extra repair turns.
    const attempts = await reparse(dir, row.format, config.policy ?? 'syntax')
    const last = attempts.at(-1)
    const valid = Boolean(last?.graph && !last.errors.length)
    const status = {
      valid,
      validFirst: attempts.length === 1 && valid,
      repairs: attempts.length - 1,
      errors: valid ? [] : (last?.errors ?? []).slice(0, 10),
      firstErrors: attempts[0]?.errors.slice(0, 5) ?? [],
    }
    if (!valid || !last?.graph) {
      out.push({ ...row, ...status })
      continue
    }
    const next = { ...row, ...status, ...scoreBuild(row, spec, last.graph) }
    try {
      next.ownQA = scoreQA(spec, parseAnswers(await readFile(path.join(dir, 'ownqa.txt'), 'utf8'))).qa
    } catch {} // runs made before own-QA replies were saved keep their stored score
    out.push(next)
    rescored++
  }
  await copyFile(file, `${file}.bak`)
  await writeFile(file, out.map((r) => JSON.stringify(r)).join('\n') + '\n')
  return { rows: rows.length, rescored }
}
