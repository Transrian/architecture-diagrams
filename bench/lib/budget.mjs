// @ts-check
// Size of a run before running it: jobs, calls and tokens (characters / 4), per model.
import { goldGraph } from './cases.mjs'
import { getFormat } from './formats/index.mjs'
import { qaPrompts, systemPrompt, taskPrompt } from './prompts.mjs'
import { buildJobs } from './runner.mjs'

const tokens = (chars) => Math.round(chars / 4)

/** Rough estimate: assumes `repairRate` of conversations need one repair turn. */
export function estimate(config, cases, { repairRate = 0.3 } = {}) {
  const jobs = buildJobs(config, cases)
  const byCase = new Map(cases.map((c) => [c.id, c]))
  const cache = new Map()
  const rows = new Map()
  for (const job of jobs) {
    const key = `${job.format}|${job.caseId}|${job.task}|${job.updateId}`
    if (!cache.has(key)) {
      const spec = byCase.get(job.caseId)
      const fmt = getFormat(job.format)
      const gold = fmt.serialize(goldGraph(spec))
      let input
      let output
      if (job.task === 'qa') {
        const { system, user } = qaPrompts(spec, job.format, gold)
        input = tokens(system.length + user.length)
        output = 40 * spec.questions.length
      } else {
        const update = spec.updates?.find((u) => u.id === job.updateId)
        const user = taskPrompt(job.task, spec, job.format, { update, source: gold })
        input = tokens(systemPrompt(job.format).length + user.length)
        output = tokens(gold.length * 1.2)
        input += Math.round(repairRate * (input + output))
        output += Math.round(repairRate * output)
        if ((config.followupQA ?? true) && spec.questions?.length && (job.task === 'create' || job.task === 'memory')) {
          input += tokens(qaPrompts(spec, job.format, gold).system.length + gold.length)
          output += 40 * spec.questions.length
        }
      }
      cache.set(key, { input, output })
    }
    const cost = cache.get(key)
    const row = rows.get(job.model) ?? { model: job.model, jobs: 0, input: 0, output: 0, maxInput: 0 }
    row.jobs++
    row.input += cost.input
    row.output += cost.output
    row.maxInput = Math.max(row.maxInput, cost.input)
    rows.set(job.model, row)
  }
  return [...rows.values()].map((row) => {
    const price = config.models.find((m) => m.name === row.model)?.price
    return { ...row, cost: price ? (row.input * price.input + row.output * price.output) / 1e6 : null }
  })
}
