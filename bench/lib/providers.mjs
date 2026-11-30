// @ts-check
// Model providers: any OpenAI-compatible chat API (vLLM, Ollama, LM Studio, llama.cpp, DeepSeek,
// OpenRouter, LiteLLM…) and a deterministic mock that plays a model from the reference graphs.
import { applyUpdate, goldGraph } from './cases.mjs'
import { getFormat } from './formats/index.mjs'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/**
 * @typedef {{name: string, provider: 'openai' | 'mock', model?: string, baseUrl?: string, apiKeyEnv?: string,
 *   temperature?: number, maxTokens?: number, timeoutMs?: number, concurrency?: number, jsonSchema?: boolean,
 *   extraBody?: object, headers?: Record<string, string>, maxRetries?: number, mode?: string,
 *   price?: {input: number, output: number}}} ModelConfig
 * @typedef {{system: string, messages: {role: string, content: string}[], schema?: object, context?: any}} Request
 * @typedef {{text: string, usage: {input: number, output: number}, latencyMs: number, finish?: string}} Reply
 */

/** @param {ModelConfig} cfg @param {Request} req @returns {Promise<Reply>} */
async function openaiComplete(cfg, req, fetchImpl = fetch) {
  const url = `${String(cfg.baseUrl ?? 'http://127.0.0.1:8000/v1').replace(/\/+$/, '')}/chat/completions`
  const key = cfg.apiKeyEnv ? process.env[cfg.apiKeyEnv] : undefined
  if (cfg.apiKeyEnv && !key) throw new Error(`environment variable ${cfg.apiKeyEnv} is not set (model ${cfg.name})`)
  const body = {
    model: cfg.model,
    messages: [{ role: 'system', content: req.system }, ...req.messages],
    temperature: cfg.temperature ?? 0.2,
    max_tokens: cfg.maxTokens ?? 8192,
    ...(req.schema && cfg.jsonSchema && { response_format: { type: 'json_schema', json_schema: { name: 'diagram', schema: req.schema } } }),
    ...cfg.extraBody,
  }
  const headers = { 'content-type': 'application/json', ...(key && { authorization: `Bearer ${key}` }), ...cfg.headers }
  let lastError
  for (let attempt = 0; attempt <= (cfg.maxRetries ?? 4); attempt++) {
    if (attempt) await sleep(Math.min(60000, 2000 * 2 ** (attempt - 1)))
    const started = Date.now()
    try {
      const res = await fetchImpl(url, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(cfg.timeoutMs ?? 600000) })
      if (res.status === 429 || res.status >= 500) {
        lastError = new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`)
        continue
      }
      if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 500)}`), { fatal: true })
      const data = await res.json()
      const choice = data.choices?.[0]
      const content = choice?.message?.content
      const text = Array.isArray(content) ? content.map((p) => p.text ?? '').join('') : String(content ?? '')
      return {
        text,
        usage: { input: data.usage?.prompt_tokens ?? 0, output: data.usage?.completion_tokens ?? 0 },
        latencyMs: Date.now() - started,
        finish: choice?.finish_reason,
      }
    } catch (e) {
      if (/** @type {any} */ (e).fatal) throw e
      lastError = e
    }
  }
  throw lastError ?? new Error('request failed')
}

/** Small deterministic generator (mulberry32) seeded from a string. */
function rng(seedText) {
  let a = [...seedText].reduce((h, c) => (Math.imul(h ^ c.charCodeAt(0), 2654435761) >>> 0), 1779033703)
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const BREAK = {
  likec4: (t) => t.replace(/}\s*$/, ''),
  mermaid: (t) => `${t}  a --> (b\n`,
  yaml: (t) => `${t}  - bad: [unclosed\n`,
  json: (t) => t.replace(/}\s*$/, ''),
  outline: (t) => `${t}Nowhere -> Nothing at all : broken\n`,
}

/** Drop some leaves and rename one element, deterministically. */
function degrade(graph, random) {
  const g = structuredClone(graph)
  const leaves = g.nodes.filter((n) => !g.nodes.some((m) => m.parents.includes(n.id)))
  const dropped = new Set(leaves.filter(() => random() < 0.2).map((n) => n.id))
  g.nodes = g.nodes.filter((n) => !dropped.has(n.id))
  g.edges = g.edges.filter((e) => !dropped.has(e.from) && !dropped.has(e.to))
  g.edges = g.edges.filter((e) => g.edges.some((x) => x.id === e.to) || g.nodes.some((n) => n.id === e.to))
  g.flows = g.flows.map((f) => ({ ...f, steps: f.steps.filter((s) => !dropped.has(s.from) && !dropped.has(s.to)) }))
  const victim = g.nodes[Math.floor(random() * g.nodes.length)]
  if (victim) victim.title = `${victim.title} svc`.slice(0, 32)
  return g
}

/** @param {ModelConfig} cfg @param {Request} req @returns {Promise<Reply>} */
async function mockComplete(cfg, req) {
  const { task, spec, format, update, attempt = 0, key = '' } = req.context ?? {}
  const mode = cfg.mode ?? 'perfect'
  const random = rng(`${cfg.name}|${key}`)
  let text
  if (task === 'qa' || task === 'ownqa') {
    const answers = (spec.questions ?? [])
      .filter(() => mode === 'perfect' || random() < 0.6)
      .map((q) => ({
        id: q.id,
        answer: q.type === 'list' ? q.answer.map((id) => spec.gold.nodes.find((n) => String(n.id) === String(id))?.title) : (q.keywords ?? []).join(' '),
      }))
    text = '```json\n' + JSON.stringify({ answers }, null, 2) + '\n```'
  } else {
    const fmt = getFormat(format)
    let graph = task === 'update' ? goldGraph(spec, applyUpdate(spec.gold, update)) : goldGraph(spec)
    if (mode === 'noisy') graph = degrade(graph, random)
    let body = fmt.serialize(graph)
    if ((mode === 'noisy' && attempt === 0 && random() < 0.5) || mode === 'broken') body = BREAK[format](body)
    text = '```' + fmt.fence + '\n' + body + '```'
  }
  const input = Math.round((req.system.length + req.messages.reduce((n, m) => n + m.content.length, 0)) / 4)
  return { text, usage: { input, output: Math.round(text.length / 4) }, latencyMs: 1, finish: 'stop' }
}

/** @param {ModelConfig} cfg @param {Request} req */
export function complete(cfg, req, fetchImpl) {
  if (cfg.provider === 'mock') return mockComplete(cfg, req)
  if (cfg.provider === 'openai') return openaiComplete(cfg, req, fetchImpl)
  throw new Error(`unknown provider "${cfg.provider}" for model ${cfg.name}`)
}
