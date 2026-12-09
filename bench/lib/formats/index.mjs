// @ts-check
// Format registry and extraction of the diagram from a model's answer.
import outline from './outline.mjs'
import yaml from './yaml.mjs'
import json from './json.mjs'
import mermaid, { closeMermaid } from './mermaid.mjs'
import likec4 from './likec4.mjs'

/**
 * @typedef {{name: string, label: string, fence: string, schema?: object,
 *   parse: (text: string, options?: {policy?: string}) => Promise<{graph: import('../graph.mjs').Graph | null, errors: string[], notes?: string[]}>,
 *   serialize: (graph: import('../graph.mjs').Graph) => string}} Format
 */

/** @type {Record<string, Format>} */
export const FORMATS = { likec4, mermaid, yaml, json, outline }

export function getFormat(name) {
  const format = FORMATS[name]
  if (!format) throw new Error(`unknown format "${name}" (known: ${Object.keys(FORMATS).join(', ')})`)
  return format
}

/**
 * The diagram inside an answer: the longest fenced block if there is one, else the whole text.
 * A reasoning preamble (<think>…</think>) is dropped first.
 */
export function extractDiagram(answer) {
  const text = String(answer ?? '').replace(/<think>[\s\S]*?<\/think>/g, '')
  const blocks = [...text.matchAll(/```[^\n`]*\n([\s\S]*?)```/g)].map((m) => m[1])
  if (blocks.length) return blocks.sort((a, b) => b.length - a.length)[0]
  const open = /```[^\n`]*\n([\s\S]*)$/.exec(text)
  return (open ? open[1] : text).trim() + '\n'
}

export async function closeFormats() {
  await closeMermaid()
}
