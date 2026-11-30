// @ts-check
// Job matrix, execution with repair turns, resumable results.
import { createHash } from 'node:crypto'
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { goldGraph, reorganizeSpec } from './cases.mjs'
import { extractDiagram, getFormat } from './formats/index.mjs'
import { qaPrompts, repairPrompt, systemPrompt, taskPrompt } from './prompts.mjs'
import { complete } from './providers.mjs'
import { scoreGraph } from './score.mjs'
import { parseAnswers, scoreQA, scoreUpdate } from './score-tasks.mjs'

export const RESULTS_DIR = new URL('../results/', import.meta.url).pathname

/** Every job of a configuration, in a stable order. */
export function buildJobs(config, cases) {
  const jobs = []
  const tasks = config.tasks ?? ['create', 'update', 'qa', 'reorganize', 'memory']
  for (const model of config.models) {
    for (const format of config.formats) {
      for (const spec of cases) {
        for (const task of tasks.filter((t) => (spec.tasks ?? ['create']).includes(t))) {
          const variants = task === 'update' ? spec.updates.map((u) => u.id) : [null]
          for (const updateId of variants) {
            for (let rep = 1; rep <= (config.reps ?? 1); rep++) {
              const id = [model.name, format, spec.id, task, updateId, rep].filter((x) => x != null).join('|')
              jobs.push({ id, key: createHash('sha1').update(id).digest('hex').slice(0, 12), model: model.name, format, caseId: spec.id, task, updateId, rep })
            }
          }
        }
      }
    }
  }
  return jobs
}

/** One conversation with up to maxRepairs repair turns; returns the attempts and the last parse. */
async function converse(cfg, job, spec, system, user, options, extra = {}) {
  const fmt = getFormat(job.format)
  const messages = [{ role: 'user', content: user }]
  const attempts = []
  let parsed = { graph: null, errors: ['no answer'] }
  for (let attempt = 0; attempt <= options.maxRepairs; attempt++) {
    const reply = await complete(cfg, { system, messages, schema: fmt.schema, context: { ...extra, task: job.task, spec, format: job.format, attempt, key: job.key } })
    const source = extractDiagram(reply.text)
    try {
      parsed = await fmt.parse(source, { policy: options.policy })
    } catch (e) {
      parsed = { graph: null, errors: [`parser failure: ${String(/** @type {Error} */ (e).message)}`] }
    }
    attempts.push({ text: reply.text, source, errors: parsed.errors, usage: reply.usage, latencyMs: reply.latencyMs, finish: reply.finish })
    if (parsed.graph && !parsed.errors.length) break
    messages.push({ role: 'assistant', content: reply.text }, { role: 'user', content: repairPrompt(parsed.errors) })
  }
  return { attempts, parsed, messages }
}

const sum = (attempts, key) => attempts.reduce((n, a) => n + (a.usage?.[key] ?? 0), 0)

/** Scores of a valid diagram produced by a build job (create, memory, reorganize, update). */
export function scoreBuild(job, spec, graph) {
  const update = job.task === 'update' ? spec.updates.find((u) => u.id === job.updateId) : undefined
  if (update) return scoreUpdate(spec, update, graph)
  const target = job.task === 'reorganize' ? reorganizeSpec(spec) : spec
  return scoreGraph(target, goldGraph(target), graph)
}

/** Run one job; never throws (failures are results). */
export async function runJob(job, spec, cfg, options, saveRaw) {
  const started = Date.now()
  const base = { ...job, domain: spec.domain, startedAt: new Date(started).toISOString() }
  try {
    if (job.task === 'qa') {
      const source = getFormat(job.format).serialize(goldGraph(spec))
      const { system, user } = qaPrompts(spec, job.format, source)
      const reply = await complete(cfg, { system, messages: [{ role: 'user', content: user }], context: { task: 'qa', spec, format: job.format, key: job.key } })
      const answers = parseAnswers(reply.text)
      await saveRaw(job, [{ text: reply.text }], [{ role: 'system', content: system }, { role: 'user', content: user }])
      return { ...base, valid: answers != null, ...scoreQA(spec, answers), tokensIn: reply.usage.input, tokensOut: reply.usage.output, latencyMs: reply.latencyMs }
    }
    const system = systemPrompt(job.format)
    const update = job.task === 'update' ? spec.updates.find((u) => u.id === job.updateId) : undefined
    const extra = update ? { update, source: getFormat(job.format).serialize(goldGraph(spec)) } : {}
    const user = taskPrompt(job.task, spec, job.format, extra)
    const { attempts, parsed, messages } = await converse(cfg, job, spec, system, user, options, { update })
    await saveRaw(job, attempts, [{ role: 'system', content: system }, ...messages])
    const valid = Boolean(parsed.graph && !parsed.errors.length)
    const result = {
      ...base,
      valid,
      validFirst: Boolean(attempts[0] && !attempts[0].errors.length),
      repairs: attempts.length - 1,
      errors: valid ? [] : parsed.errors.slice(0, 10),
      firstErrors: attempts[0]?.errors.slice(0, 5) ?? [],
      truncated: attempts.some((a) => a.finish === 'length'),
      tokensIn: sum(attempts, 'input'),
      tokensOut: sum(attempts, 'output'),
      latencyMs: attempts.reduce((n, a) => n + (a.latencyMs ?? 0), 0),
    }
    if (!valid || !parsed.graph) return result
    const scores = scoreBuild(job, spec, parsed.graph)
    if (!update && options.followupQA && spec.questions?.length && (job.task === 'create' || job.task === 'memory')) {
      const { system: qs, user: qu } = qaPrompts(spec, job.format, attempts.at(-1)?.source ?? '')
      const reply = await complete(cfg, { system: qs, messages: [{ role: 'user', content: qu }], context: { task: 'ownqa', spec, format: job.format, key: job.key } })
      await saveRaw.file?.(job, 'ownqa.txt', reply.text)
      Object.assign(scores, { ownQA: scoreQA(spec, parseAnswers(reply.text)).qa })
      result.tokensIn += reply.usage.input
      result.tokensOut += reply.usage.output
    }
    return { ...result, ...scores }
  } catch (e) {
    return { ...base, valid: false, failed: true, errors: [String(/** @type {Error} */ (e)?.message ?? e)], latencyMs: Date.now() - started }
  }
}

/** Run the matrix with per-model concurrency; results append to results.jsonl, finished jobs are skipped. */
export async function runAll(config, cases, runDir, log = console.error) {
  await mkdir(path.join(runDir, 'raw'), { recursive: true })
  const resultsFile = path.join(runDir, 'results.jsonl')
  const done = new Set()
  try {
    for (const line of (await readFile(resultsFile, 'utf8')).split('\n')) if (line.trim()) done.add(JSON.parse(line).id)
  } catch {}
  await writeFile(path.join(runDir, 'config.json'), JSON.stringify(config, null, 2))
  const jobs = buildJobs(config, cases).filter((j) => !done.has(j.id))
  const byCase = new Map(cases.map((c) => [c.id, c]))
  const options = { maxRepairs: config.maxRepairs ?? 2, policy: config.policy ?? 'syntax', followupQA: config.followupQA ?? true }
  const saveRaw = async (job, attempts, messages) => {
    const dir = path.join(runDir, 'raw', job.key)
    await mkdir(dir, { recursive: true })
    await writeFile(path.join(dir, 'job.json'), JSON.stringify({ job, messages }, null, 2))
    for (const [i, a] of attempts.entries()) await writeFile(path.join(dir, `answer-${i}.txt`), a.text ?? '')
  }
  saveRaw.file = async (job, name, text) => writeFile(path.join(runDir, 'raw', job.key, name), text ?? '')
  log(`${jobs.length} jobs to run (${done.size} already done)`)
  let finished = 0
  const queues = config.models.map(async (cfg) => {
    const mine = jobs.filter((j) => j.model === cfg.name)
    let next = 0
    const worker = async () => {
      while (next < mine.length) {
        const job = mine[next++]
        const result = await runJob(job, byCase.get(job.caseId), cfg, options, saveRaw)
        await appendFile(resultsFile, JSON.stringify(result) + '\n')
        finished++
        const status = result.failed ? 'FAILED' : result.valid ? 'ok' : 'invalid'
        log(`[${finished}/${jobs.length}] ${job.id} ${status}${result.failed ? `: ${result.errors[0]}` : ''}`)
      }
    }
    await Promise.all(Array.from({ length: Math.max(1, cfg.concurrency ?? 1) }, worker))
  })
  await Promise.all(queues)
  return resultsFile
}
