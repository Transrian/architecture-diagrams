import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { loadCases } from '../lib/cases.mjs'
import { closeFormats } from '../lib/formats/index.mjs'
import { complete } from '../lib/providers.mjs'
import { buildJobs, runAll } from '../lib/runner.mjs'
import { buildReport } from '../lib/report.mjs'
import { estimate } from '../lib/budget.mjs'
import { rescoreRun } from '../lib/rescore.mjs'

after(closeFormats)

test('openai provider: request shape, retry on 5xx, usage, json schema', async () => {
  const seen = []
  let calls = 0
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      seen.push({ url: req.url, auth: req.headers.authorization, body: JSON.parse(body) })
      if (++calls === 1) return res.writeHead(503).end('busy')
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ choices: [{ message: { content: 'hello' }, finish_reason: 'stop' }], usage: { prompt_tokens: 11, completion_tokens: 3 } }))
    })
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  process.env.BENCH_TEST_KEY = 'secret'
  try {
    const cfg = { name: 't', provider: 'openai', model: 'm', baseUrl: `http://127.0.0.1:${server.address().port}/v1/`, apiKeyEnv: 'BENCH_TEST_KEY', jsonSchema: true, maxRetries: 2 }
    const reply = await complete(cfg, { system: 'S', messages: [{ role: 'user', content: 'U' }], schema: { type: 'object' } })
    assert.equal(reply.text, 'hello')
    assert.deepEqual(reply.usage, { input: 11, output: 3 })
    assert.equal(seen.length, 2)
    assert.equal(seen[1].url, '/v1/chat/completions')
    assert.equal(seen[1].auth, 'Bearer secret')
    assert.deepEqual(seen[1].body.messages, [{ role: 'system', content: 'S' }, { role: 'user', content: 'U' }])
    assert.equal(seen[1].body.response_format.type, 'json_schema')
  } finally {
    server.close()
  }
})

test('a missing API key fails clearly', async () => {
  await assert.rejects(complete({ name: 'x', provider: 'openai', apiKeyEnv: 'BENCH_UNSET_KEY_42' }, { system: '', messages: [] }), /BENCH_UNSET_KEY_42/)
})

test('mock run end to end: results, repairs, resume, report, estimate', async () => {
  const cases = await loadCases(['01'])
  const config = {
    models: [{ name: 'perfect', provider: 'mock', mode: 'perfect' }, { name: 'broken', provider: 'mock', mode: 'broken' }],
    formats: ['outline', 'likec4'],
    tasks: ['create', 'update', 'qa'],
    reps: 1,
    maxRepairs: 1,
  }
  const jobs = buildJobs(config, cases)
  assert.equal(jobs.length, 2 * 2 * (1 + cases[0].updates.length + 1))
  const dir = await mkdtemp(path.join(os.tmpdir(), 'bench-'))
  try {
    const quiet = () => {}
    await runAll(config, cases, dir, quiet)
    const rows = (await readFile(path.join(dir, 'results.jsonl'), 'utf8')).trim().split('\n').map((l) => JSON.parse(l))
    assert.equal(rows.length, jobs.length)
    const perfect = rows.find((r) => r.model === 'perfect' && r.task === 'create' && r.format === 'outline')
    assert.equal(perfect.valid, true)
    assert.equal(perfect.nodeRecall, 1)
    assert.equal(perfect.ownQA, 1)
    const broken = rows.find((r) => r.model === 'broken' && r.task === 'create' && r.format === 'likec4')
    assert.equal(broken.valid, false)
    assert.equal(broken.repairs, 1)
    assert.ok(broken.errors.length > 0)
    await runAll(config, cases, dir, quiet)
    const again = (await readFile(path.join(dir, 'results.jsonl'), 'utf8')).trim().split('\n')
    assert.equal(again.length, jobs.length, 'finished jobs are not run twice')
    const report = await buildReport(dir)
    assert.match(report, /## By format/)
    const strip = (r) => ({ ...r, startedAt: 0 })
    await rescoreRun(dir)
    const rescored = (await readFile(path.join(dir, 'results.jsonl'), 'utf8')).trim().split('\n').map((l) => strip(JSON.parse(l)))
    assert.deepEqual(rescored, rows.map(strip), 'rescoring unchanged answers with the same scorer changes nothing')
    await readFile(path.join(dir, 'results.jsonl.bak'), 'utf8')
    const [row] = estimate({ ...config, models: [config.models[0]] }, cases)
    assert.equal(row.jobs, jobs.length / 2)
    assert.ok(row.input > 0 && row.output > 0)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
