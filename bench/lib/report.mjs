// @ts-check
// Aggregated report of a run: Markdown tables and a flat CSV.
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

const mean = (xs) => {
  const v = xs.filter((x) => typeof x === 'number' && Number.isFinite(x))
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null
}
const pct = (x) => (x == null ? '—' : `${Math.round(x * 100)}%`)
const num = (x, d = 2) => (x == null ? '—' : x.toFixed(d))
const int = (x) => (x == null ? '—' : String(Math.round(x)))
const group = (rows, keyOf) => {
  const m = new Map()
  for (const r of rows) {
    const k = keyOf(r)
    m.set(k, [...(m.get(k) ?? []), r])
  }
  return m
}
const table = (head, rows) => [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.join(' | ')} |`)].join('\n')

const jaccard = (a, b) => {
  const A = new Set(a)
  const B = new Set(b)
  const inter = [...A].filter((x) => B.has(x)).length
  return A.size + B.size - inter ? inter / (A.size + B.size - inter) : 1
}

/** Mean pairwise Jaccard of matched reference elements across repetitions of the same job. */
function stability(rows) {
  const out = []
  for (const reps of group(rows.filter((r) => r.valid && r.matchedNodes), (r) => `${r.model}|${r.format}|${r.caseId}|${r.task}`).values()) {
    for (let i = 0; i < reps.length; i++) for (let j = i + 1; j < reps.length; j++) out.push(jaccard(reps[i].matchedNodes, reps[j].matchedNodes))
  }
  return mean(out)
}

function formatRow(rows) {
  const build = rows.filter((r) => ['create', 'memory', 'reorganize', 'update'].includes(r.task))
  const create = rows.filter((r) => r.task === 'create' && r.valid)
  return [
    String(rows.length),
    pct(mean(build.map((r) => Number(Boolean(r.validFirst))))),
    pct(mean(build.map((r) => Number(Boolean(r.valid))))),
    num(mean(build.map((r) => r.repairs))),
    pct(mean(create.map((r) => r.nodeRecall))),
    pct(mean(create.map((r) => r.edgeRecall))),
    pct(mean(create.map((r) => r.grouping))),
    pct(mean(create.map((r) => r.nodePrecision))),
    pct(mean(rows.filter((r) => r.task === 'update').map((r) => (r.valid ? r.update : 0)))),
    pct(mean(rows.filter((r) => r.task === 'qa').map((r) => r.qa))),
    pct(mean(create.map((r) => r.ownQA))),
    pct(stability(rows.filter((r) => r.task === 'create'))),
    num(mean(create.map((r) => r.readability?.violations)), 1),
    int(mean(rows.map((r) => r.tokensIn))),
    int(mean(rows.map((r) => r.tokensOut))),
  ]
}

/**
 * Structure score of one format: mean over the create jobs of the cases that declare the structure,
 * invalid diagrams counting as 0. "—" when no valid diagram of that format got a score for it
 * (structures declared at case level only, such as notation or scale, are not scored yet).
 */
function featureCell(created, format, feat) {
  const cases = new Set(created.filter((r) => r.features && feat in r.features).map((r) => r.caseId))
  const rows = created.filter((r) => r.format === format && cases.has(r.caseId))
  if (!rows.some((r) => r.valid && r.features?.[feat] != null)) return '—'
  return pct(mean(rows.map((r) => (r.valid ? r.features?.[feat] : 0))))
}

const FORMAT_HEAD = ['jobs', 'valid 1st', 'valid', 'repairs', 'nodes', 'links', 'groups', 'precision', 'update', 'read QA', 'own QA', 'stability', 'readab. viol.', 'tok in', 'tok out']

/** Build the report of one run directory; returns the Markdown. */
export async function buildReport(runDir) {
  const rows = (await readFile(path.join(runDir, 'results.jsonl'), 'utf8')).split('\n').filter(Boolean).map((l) => JSON.parse(l))
  const formats = [...new Set(rows.map((r) => r.format))]
  const models = [...new Set(rows.map((r) => r.model))]
  const md = [`# Benchmark report: ${path.basename(runDir)}`, '', `${rows.length} jobs, ${models.length} model(s), ${formats.length} format(s). Failed calls: ${rows.filter((r) => r.failed).length}.`, '']
  md.push('## By format (all models)', '', table(['format', ...FORMAT_HEAD], formats.map((f) => [f, ...formatRow(rows.filter((r) => r.format === f))])), '')
  md.push('## By model and format', '', table(['model', 'format', ...FORMAT_HEAD], models.flatMap((m) => formats.map((f) => [m, f, ...formatRow(rows.filter((r) => r.model === m && r.format === f))]))), '')
  const features = [...new Set(rows.flatMap((r) => Object.keys(r.features ?? {})))].sort()
  const created = rows.filter((r) => r.task === 'create')
  md.push('## Structures (create task; invalid diagrams count as 0)', '')
  md.push(table(['structure', ...formats], features.map((feat) => [feat, ...formats.map((f) => featureCell(created, f, feat))])), '')
  const caseIds = [...new Set(rows.map((r) => r.caseId))].sort()
  md.push('## By case (create task: valid / element recall / link recall)', '')
  md.push(table(['case', ...formats], caseIds.map((c) => [c, ...formats.map((f) => {
    const rs = created.filter((r) => r.caseId === c && r.format === f)
    return rs.length ? `${pct(mean(rs.map((r) => Number(r.valid))))} / ${pct(mean(rs.map((r) => (r.valid ? r.nodeRecall : 0))))} / ${pct(mean(rs.map((r) => (r.valid ? r.edgeRecall : 0))))}` : '—'
  })])), '')
  md.push('## Most frequent first-attempt errors', '')
  for (const f of formats) {
    const counts = new Map()
    for (const r of rows.filter((x) => x.format === f)) for (const e of r.firstErrors ?? []) {
      const k = String(e).replace(/^line \d+:\s*/, '').replace(/"[^"]*"/g, '"…"').slice(0, 90)
      counts.set(k, (counts.get(k) ?? 0) + 1)
    }
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5)
    md.push(`- **${f}**: ${top.length ? top.map(([k, n]) => `${n}× ${k}`).join('; ') : 'none'}`)
  }
  md.push('', 'Columns: *valid 1st* parses with no repair; *valid* after up to the configured repairs; *nodes*/*links* recall of reference elements/links; *groups* pairwise grouping F1; *precision* share of produced elements that match the reference (the reference is not exhaustive); *update* changes applied × rest preserved; *read QA* answers from the reference written in the format; *own QA* answers from the model\'s own diagram; *stability* overlap between repetitions.')
  const text = md.join('\n') + '\n'
  await writeFile(path.join(runDir, 'report.md'), text)
  const keys = ['id', 'model', 'format', 'caseId', 'domain', 'task', 'updateId', 'rep', 'valid', 'validFirst', 'repairs', 'nodeRecall', 'edgeRecall', 'grouping', 'nodePrecision', 'edgePrecision', 'forbidden', 'update', 'applied', 'preserved', 'qa', 'ownQA', 'tokensIn', 'tokensOut', 'latencyMs', 'failed']
  const csv = [keys.join(','), ...rows.map((r) => keys.map((k) => JSON.stringify(r[k] ?? '')).join(','))].join('\n')
  await writeFile(path.join(runDir, 'results.csv'), csv + '\n')
  return text
}
