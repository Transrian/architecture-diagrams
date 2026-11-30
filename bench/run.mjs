#!/usr/bin/env node
// Benchmark command line. See README.md.
import { readFile, rm } from 'node:fs/promises'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { goldGraph, loadCases, validateCase } from './lib/cases.mjs'
import { FORMATS, closeFormats, getFormat } from './lib/formats/index.mjs'
import { estimate } from './lib/budget.mjs'
import { qaPrompts, systemPrompt, taskPrompt } from './lib/prompts.mjs'
import { explain } from './lib/explain.mjs'
import { buildReport } from './lib/report.mjs'
import { rescoreRun } from './lib/rescore.mjs'
import { RESULTS_DIR, runAll } from './lib/runner.mjs'
import { scoreGraph } from './lib/score.mjs'

const USAGE = `usage: node run.mjs <command> [options]
  validate [case…]              check the cases and round-trip every reference through every format
  plan --config FILE            jobs, calls and token estimate of a configuration
  run --config FILE [--run NAME] [--fresh]   run (resumes NAME unless --fresh), then write the report
  report NAME                   rebuild results/NAME/report.md and results.csv
  rescore NAME                  recompute the scores of a run from its raw answers (after a scorer fix), then report
  explain NAME KEY              found, missed and unmatched elements and links of one result (raw/KEY)
  guide FORMAT                  print the system prompt of a format
  prompt CASE FORMAT [TASK]     print the prompts of a job
  show CASE FORMAT              print a case's reference written in a format
options: --cases 01,03-micro  restrict to case id prefixes`

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { config: { type: 'string' }, run: { type: 'string' }, fresh: { type: 'boolean' }, cases: { type: 'string' }, help: { type: 'boolean', short: 'h' } },
})
const [command, ...rest] = positionals
const caseFilter = values.cases ? values.cases.split(',') : []

async function readConfig() {
  if (!values.config) throw new Error('--config FILE is required')
  const config = JSON.parse(await readFile(values.config, 'utf8'))
  for (const f of config.formats ?? []) getFormat(f)
  if (!config.models?.length) throw new Error('config.models is empty')
  return config
}

async function validate(filter) {
  const cases = await loadCases(filter)
  let failed = false
  for (const spec of cases) {
    const errors = validateCase(spec)
    const gold = goldGraph(spec)
    const cells = []
    for (const [name, fmt] of Object.entries(FORMATS)) {
      const parsed = await fmt.parse(fmt.serialize(gold))
      if (parsed.errors.length || !parsed.graph) {
        errors.push(`${name}: reference does not round-trip: ${parsed.errors.slice(0, 3).join('; ')}`)
        cells.push(`${name} ✗`)
        continue
      }
      const s = scoreGraph(spec, gold, parsed.graph)
      const feats = Object.values(s.features).filter((v) => v != null)
      const featMean = feats.length ? feats.reduce((a, b) => a + b, 0) / feats.length : 1
      cells.push(`${name} ${Math.round(s.nodeRecall * 100)}/${Math.round(s.edgeRecall * 100)}/${Math.round(featMean * 100)}`)
    }
    const nodes = gold.nodes.length
    console.log(`${errors.length ? '✗' : '✓'} ${spec.id} (${nodes} elements, ${gold.edges.length} links, ${spec.corpus.length} files)  ${cells.join('  ')}`)
    for (const e of errors) console.log(`    ${e}`)
    failed ||= errors.length > 0
  }
  console.log(`\n${cases.length} case(s). Per format: element recall / link recall / structure score of the reference itself (what the format can express).`)
  return failed ? 1 : 0
}

async function main() {
  if (values.help || !command) return console.log(USAGE), 0
  switch (command) {
    case 'validate':
      return validate([...caseFilter, ...rest])
    case 'plan': {
      const config = await readConfig()
      const rows = estimate(config, await loadCases(config.cases ?? caseFilter))
      console.log('model | jobs | input tokens | output tokens | largest prompt | cost')
      for (const r of rows) console.log(`${r.model} | ${r.jobs} | ${r.input.toLocaleString('en')} | ${r.output.toLocaleString('en')} | ${r.maxInput.toLocaleString('en')} | ${r.cost == null ? '—' : '$' + r.cost.toFixed(2)}`)
      console.log('\nEstimate: characters / 4, 30% of conversations with one repair turn, answers ≈ 1.2 × the reference size.')
      return 0
    }
    case 'run': {
      const config = await readConfig()
      const name = values.run ?? new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
      if (!/^[\w.-]+$/.test(name)) throw new Error('--run must be a simple name')
      const runDir = path.join(RESULTS_DIR, name)
      if (values.fresh) await rm(runDir, { recursive: true, force: true })
      await runAll(config, await loadCases(config.cases ?? caseFilter), runDir)
      console.log(await buildReport(runDir))
      console.error(`report: ${path.join(runDir, 'report.md')}`)
      return 0
    }
    case 'report': {
      if (!rest[0] || !/^[\w.-]+$/.test(rest[0])) throw new Error('report NAME')
      console.log(await buildReport(path.join(RESULTS_DIR, rest[0])))
      return 0
    }
    case 'rescore': {
      if (!rest[0] || !/^[\w.-]+$/.test(rest[0])) throw new Error('rescore NAME')
      const runDir = path.join(RESULTS_DIR, rest[0])
      const config = JSON.parse(await readFile(path.join(runDir, 'config.json'), 'utf8'))
      const { rows, rescored } = await rescoreRun(runDir, config)
      console.log(await buildReport(runDir))
      console.error(`rescored ${rescored}/${rows} results (previous file: results.jsonl.bak)`)
      return 0
    }
    case 'explain': {
      if (!rest[0] || !/^[\w.-]+$/.test(rest[0]) || !/^[0-9a-f]+$/.test(rest[1] ?? '')) throw new Error('explain NAME KEY')
      console.log(await explain(path.join(RESULTS_DIR, rest[0]), rest[1]))
      return 0
    }
    case 'guide':
      console.log(systemPrompt(getFormat(rest[0] ?? 'outline').name))
      return 0
    case 'prompt':
    case 'show': {
      const [spec] = await loadCases([rest[0] ?? ''])
      if (!spec) throw new Error(`no case "${rest[0]}"`)
      const format = getFormat(rest[1] ?? 'outline').name
      const gold = getFormat(format).serialize(goldGraph(spec))
      if (command === 'show') return console.log(gold), 0
      const task = rest[2] ?? 'create'
      if (task === 'qa') {
        const { system, user } = qaPrompts(spec, format, gold)
        console.log(`--- system ---\n${system}\n--- user ---\n${user}`)
      } else {
        const user = taskPrompt(task, spec, format, { update: spec.updates?.[0], source: gold })
        console.log(`--- system ---\n${systemPrompt(format)}\n--- user ---\n${user}`)
      }
      return 0
    }
    default:
      console.error(USAGE)
      return 2
  }
}

main()
  .then(async (code) => {
    await closeFormats()
    process.exitCode = code
  })
  .catch(async (e) => {
    console.error(String(e?.stack ?? e))
    await closeFormats()
    process.exitCode = 2
  })
