// @ts-check
// Explain one create result: which reference elements and links were found, missed or invented.
import { readFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import { goldGraph, loadCases } from './cases.mjs'
import { extractDiagram, getFormat } from './formats/index.mjs'
import { matchEdges, matchNodes, normalizeOutput } from './match.mjs'

/** @param {string} runDir @param {string} key result key (raw/<key>/) */
export async function explain(runDir, key) {
  const dir = path.join(runDir, 'raw', key)
  const job = JSON.parse(await readFile(path.join(dir, 'job.json'), 'utf8'))
  const answers = (await readdir(dir)).filter((f) => /^answer-\d+\.txt$/.test(f)).sort()
  const text = await readFile(path.join(dir, answers.at(-1) ?? 'answer-0.txt'), 'utf8')
  const meta = job.job ?? job
  const [spec] = await loadCases([meta.caseId])
  const fmt = getFormat(meta.format)
  const parsed = await fmt.parse(extractDiagram(text), { policy: 'syntax' })
  if (!parsed.graph) return `${key}: no valid diagram (${parsed.errors.slice(0, 3).join('; ')})`
  const gold = goldGraph(spec)
  const out = normalizeOutput(parsed.graph)
  const nodeMap = matchNodes(gold, out)
  const edges = matchEdges(gold, out, nodeMap)
  const title = (g, id) => g.nodes.find((n) => n.id === id)?.title ?? g.edges.find((e) => e.id === id)?.label ?? id
  const lines = [`${key}: ${meta.caseId} ${meta.format} ${meta.task} rep ${meta.rep}`, '', 'Missed elements:']
  for (const n of gold.nodes) if (!nodeMap.has(n.id)) lines.push(`  - ${n.title}`)
  const matched = new Set(nodeMap.values())
  lines.push('Produced elements matching nothing:')
  for (const n of out.nodes) if (!matched.has(n.id)) lines.push(`  - ${n.title}`)
  lines.push('Links (credit < 1):')
  for (const e of gold.edges) {
    const c = edges.credit.get(e.id) ?? 0
    if (c < 1) lines.push(`  - ${c.toFixed(1)}  ${title(gold, e.from)} -> ${title(gold, e.to)} : ${e.label ?? ''}${edges.reversed.has(e.id) ? ' (reversed)' : ''}`)
  }
  const used = new Set(edges.pair.values())
  lines.push('Produced links matching nothing:')
  for (const e of out.edges) if (!used.has(e.id)) lines.push(`  - ${title(out, e.from)} -> ${title(out, e.to)} : ${e.label ?? ''}`)
  return lines.join('\n')
}
