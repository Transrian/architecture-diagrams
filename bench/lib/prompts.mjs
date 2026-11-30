// @ts-check
// Prompts: one shared preamble, one guide per format (with the same example), one message per task.
import { readFileSync } from 'node:fs'
import YAML from 'yaml'
import { RULES } from '../../src/core/vocab.js'
import { goldGraph } from './cases.mjs'
import { getFormat } from './formats/index.mjs'

const FORMATS_DIR = new URL('../formats/', import.meta.url)
const LANGUAGE = { fr: 'French', en: 'English' }

export function exampleGraph() {
  const spec = YAML.parse(readFileSync(new URL('example.yaml', FORMATS_DIR), 'utf8'))
  return goldGraph({ gold: spec }, spec)
}

/** The guide of one format, with the shared example serialized into it. */
export function formatGuide(name) {
  const template = readFileSync(new URL(`${name}.md`, FORMATS_DIR), 'utf8')
  return template.replace('{{EXAMPLE}}', getFormat(name).serialize(exampleGraph()))
}

/** Identical for every format: what a good diagram is. */
export function preamble() {
  return [
    'You write diagram files. A diagram is a hierarchy of groups and elements, plus links between them.',
    '',
    'Rules for every diagram:',
    `- Group related elements; aim for at most ${RULES.children} elements per group and ${RULES.depth} levels. Add an intermediate group rather than a long flat list.`,
    `- Short titles (at most ${RULES.title} characters) using the real names from the material; link labels at most ${RULES.relation} characters.`,
    '- Draw links between the most precise elements. Put reasons, numbers and sources in details, not in titles.',
    '- Include only what the material supports. Tag what you inferred without seeing it stated as `assumed`.',
    '- Answer with exactly one fenced code block containing the complete file, and nothing else.',
    '',
    'Conventions for structures that are not plain boxes and arrows:',
    '- Logic: an AND or OR combination is an element of its own, typed `AND` or `OR`. Each condition links to it and it links to what it decides; never chain the conditions to each other.',
    "- A link about another link (an exception, a derogation, a condition on a relation) is a link whose target is that link, in the format's syntax for it; if the format has none, target the element that link points to.",
    '- A relation between more than two things (a union, a contract, a meeting) is an element of its own: each participant links to it, and what comes out of it links from it.',
  ].join('\n')
}

export function systemPrompt(formatName) {
  return `${preamble()}\n\n${formatGuide(formatName)}`
}

function material(spec) {
  return spec.corpus.map((f) => `=== file: ${f.name} ===\n${f.text.trimEnd()}`).join('\n\n')
}

const titles = (spec) => `Write titles and labels in ${LANGUAGE[spec.language] ?? 'the language of the material'}.`

/** User message of one task. `extra` carries the update or the input diagram. */
export function taskPrompt(task, spec, formatName, extra = {}) {
  const fence = getFormat(formatName).fence
  switch (task) {
    case 'create':
      return `${spec.brief.trim()}\n\n${titles(spec)}\n\nMaterial:\n\n${material(spec)}`
    case 'memory':
      return `${spec.brief.trim()}\n\n${titles(spec)}\n\nNo material is provided: use what you know, and tag as \`assumed\` anything you are unsure of.`
    case 'update':
      return [
        'Here is the current diagram:',
        '',
        '```' + fence,
        extra.source.trimEnd(),
        '```',
        '',
        `Change requested: ${extra.update.instruction}`,
        '',
        'Apply only this change and keep everything else as it is. Return the complete updated file.',
      ].join('\n')
    case 'reorganize': {
      const g = goldGraph(spec)
      const leaves = g.nodes.filter((n) => !g.nodes.some((m) => m.parents.includes(n.id)))
      const ids = new Set(leaves.map((n) => n.id))
      const lines = leaves.map((n) => `- ${n.title}${n.type ? ` (${n.type})` : ''}`)
      const links = g.edges.filter((e) => ids.has(e.from) && ids.has(e.to)).map((e) => {
        const title = (id) => g.nodes.find((n) => n.id === id)?.title
        return `- ${title(e.from)} ${e.dir === 'both' ? '<->' : e.dir === 'none' ? '--' : '->'} ${title(e.to)}${e.label ? `: ${e.polarity ?? ''}${e.label}` : ''}`
      })
      return [
        `These elements and links describe: ${spec.title}. They are not organized yet.`,
        '',
        'Elements:',
        ...lines,
        '',
        'Links:',
        ...links,
        '',
        `Organize them into a diagram with meaningful groups. Keep every element and every link, with the same titles. ${titles(spec)}`,
      ].join('\n')
    }
    default:
      throw new Error(`no prompt for task ${task}`)
  }
}

/** The repair turn after a refusal. */
export function repairPrompt(errors) {
  const shown = errors.slice(0, 15)
  return [
    'The validator rejected the file:',
    ...shown.map((e) => `- ${e}`),
    ...(errors.length > shown.length ? [`- … and ${errors.length - shown.length} more`] : []),
    '',
    'Fix these problems and return the complete corrected file in one fenced code block.',
  ].join('\n')
}

/** QA: questions answered from a diagram file only. */
export function qaPrompts(spec, formatName, source) {
  const fence = getFormat(formatName).fence
  const system = [
    'You answer questions about a system using only the diagram file you are given (format notes below).',
    'Answer with one JSON object: {"answers": [{"id": "q1", "answer": ...}]}.',
    'For a question asking for elements, "answer" is an array of element titles exactly as written in the diagram; otherwise it is a short sentence.',
    '',
    formatGuide(formatName),
  ].join('\n')
  const user = [
    'Diagram:',
    '',
    '```' + fence,
    source.trimEnd(),
    '```',
    '',
    'Questions:',
    ...spec.questions.map((q) => `- ${q.id} (${q.type === 'list' ? 'elements' : 'sentence'}): ${q.question}`),
  ].join('\n')
  return { system, user }
}
