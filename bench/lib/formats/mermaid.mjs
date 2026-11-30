// @ts-check
// Mermaid flowchart, validated by the real Mermaid parser (in a worker thread).
import { Worker } from 'node:worker_threads'
import { emptyGraph, splitPolarity } from '../graph.mjs'

/** @type {Worker | null} */
let worker = null
let seq = 0
const waiting = new Map()

function mermaidParse(text) {
  if (!worker) {
    worker = new Worker(new URL('./mermaid-worker.mjs', import.meta.url))
    worker.unref()
    worker.on('message', (msg) => {
      waiting.get(msg.id)?.(msg)
      waiting.delete(msg.id)
    })
    worker.on('error', (e) => {
      for (const done of waiting.values()) done({ error: `mermaid worker: ${e.message}` })
      waiting.clear()
      worker = null
    })
  }
  const id = ++seq
  return new Promise((resolve) => {
    waiting.set(id, resolve)
    ;/** @type {Worker} */ (worker).postMessage({ id, text })
  })
}

export async function closeMermaid() {
  const w = worker
  worker = null
  await w?.terminate()
}

const decode = (s) =>
  String(s ?? '')
    // Mermaid's own pre-encoding of entities (see its decodeEntities), then the entities themselves.
    .replace(/ﬂ°°(\d+)¶ß/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/ﬂ°(\w+)¶ß/g, '#$1;')
    .replace(/#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/#quot;/g, '"')
    .replace(/#35;/g, '#')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')

/** "Title<br/>description" → parts; markdown/HTML emphasis removed. */
function splitText(text) {
  const parts = decode(text).split(/<br\s*\/?>|\n/i)
  const clean = (s) => s.replace(/<\/?[a-z][^>]*>/gi, '').replace(/^[`*_]+|[`*_]+$/g, '').trim()
  return { title: clean(parts[0]), description: clean(parts.slice(1).join(' ')) || undefined }
}

const splitClasses = (classes) => [...new Set(classes.flatMap((c) => String(c).split(',')).map((c) => c.trim()).filter(Boolean))]

const DIR = { arrow_point: 'forward', arrow_open: 'none', double_arrow_point: 'both', arrow_cross: 'forward', arrow_circle: 'forward' }
const KIND = { dotted: 'async', thick: 'data' }

function toGraph(result) {
  const graph = emptyGraph()
  const parentOf = new Map()
  for (const sg of [...result.subgraphs].reverse()) for (const member of sg.nodes) if (!parentOf.has(member)) parentOf.set(member, sg.id)
  for (const sg of result.subgraphs) {
    const { title, description } = splitText(sg.title || sg.id)
    graph.nodes.push({ id: sg.id, title, description, parents: [], tags: splitClasses(sg.classes), attrs: {} })
  }
  for (const v of result.vertices) {
    if (graph.nodes.some((n) => n.id === v.id)) continue
    const { title, description } = splitText(v.text)
    graph.nodes.push({ id: v.id, title, description, parents: [], tags: splitClasses(v.classes), attrs: {} })
  }
  for (const n of graph.nodes) if (parentOf.has(n.id)) n.parents = [parentOf.get(n.id)]
  result.edges.forEach((e, i) => {
    const { polarity, label } = splitPolarity(decode(e.text))
    graph.edges.push({
      id: `e${i + 1}`,
      from: e.start,
      to: e.end,
      label: label || undefined,
      kind: KIND[e.stroke],
      dir: /** @type {any} */ (DIR[e.type] ?? 'forward'),
      ...(polarity && { polarity }),
      tags: [],
      attrs: {},
    })
  })
  return graph
}

const RESERVED = new Set(['end', 'graph', 'subgraph', 'flowchart', 'style', 'class', 'classdef', 'click', 'linkstyle', 'direction', 'default'])

/** @param {import('../graph.mjs').Graph} graph */
export function serializeMermaid(graph) {
  const ids = new Map()
  const used = new Set()
  for (const n of graph.nodes) {
    let base = String(n.id).normalize('NFD').replace(/\p{M}/gu, '').replace(/[^A-Za-z0-9_]/g, '_').replace(/^(\d)/, 'n$1') || 'n'
    if (RESERVED.has(base.toLowerCase())) base = `n_${base}`
    let id = base
    for (let i = 2; used.has(id); i++) id = `${base}_${i}`
    used.add(id)
    ids.set(n.id, id)
  }
  const esc = (s) => String(s).replace(/"/g, '#quot;')
  const text = (n) => esc(n.title) + (n.description ? `<br/>${esc(n.description)}` : '')
  const classes = (tags) => (tags.length ? `:::${tags[0]}` : '')
  const lines = ['flowchart LR']
  const hasChildren = (id) => graph.nodes.some((n) => n.parents[0] === id)
  const emit = (node, depth) => {
    const pad = '  '.repeat(depth)
    if (hasChildren(node.id)) {
      lines.push(`${pad}subgraph ${ids.get(node.id)}["${text(node)}"]`)
      for (const child of graph.nodes.filter((n) => n.parents[0] === node.id)) emit(child, depth + 1)
      lines.push(`${pad}end`)
      for (const tag of node.tags) lines.push(`${pad}class ${ids.get(node.id)} ${tag}`)
    } else {
      lines.push(`${pad}${ids.get(node.id)}["${text(node)}"]${classes(node.tags)}`)
      for (const tag of node.tags.slice(1)) lines.push(`${pad}class ${ids.get(node.id)} ${tag}`)
    }
  }
  for (const root of graph.nodes.filter((n) => n.parents.length === 0)) emit(root, 1)
  for (const e of graph.edges) {
    if (!ids.has(e.from) || !ids.has(e.to)) continue // a link to a link has no Mermaid form
    const arrow = e.dir === 'both' ? '<-->' : e.dir === 'none' ? '---' : e.kind === 'async' ? '-.->' : e.kind === 'data' ? '==>' : '-->'
    const label = [e.polarity === '-' ? '-' : e.polarity, e.label].filter(Boolean).join(' ')
    lines.push(`  ${ids.get(e.from)} ${arrow}${label ? `|"${esc(label)}"|` : ''} ${ids.get(e.to)}`)
  }
  return lines.join('\n') + '\n'
}

export default {
  name: 'mermaid',
  label: 'Mermaid (flowchart)',
  fence: 'mermaid',
  async parse(text) {
    const result = /** @type {any} */ (await mermaidParse(text))
    if (result.error) return { graph: null, errors: [result.error] }
    return { graph: toGraph(result), errors: [] }
  },
  serialize: serializeMermaid,
}
