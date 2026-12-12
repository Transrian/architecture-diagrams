// @ts-check
// Model summary for the lean engine: the same shape the engine's
// `summarize` produces (engine/model.mjs), computed from the lean parse.
import { textOf } from '../core/shared.js'
import { STATES, MARKS } from '../core/vocab.js'
import { stateOf } from '../engine/vocabulary.mjs'
import { resolveIcons } from '../engine/iconmatch.js'

/** v2 reserved metadata: `diagram_<suffix>` parsed into a typed summary field. */
const splitList = (value) => String(value).split(', ').map((part) => part.trim()).filter(Boolean)
const splitRefs = (value) => String(value).split('; ').map((part) => part.trim()).filter(Boolean)
const trimOr = (value) => {
  const text = String(value).trim()
  return text || null
}
const EXTRAS = {
  type: ['type', trimOr],
  tags: ['freeTags', splitList],
  also: ['also', splitList],
  direction: ['direction', (value) => String(value).trim()],
  polarity: ['polarity', (value) => String(value).trim()],
  weight: ['weight', (value) => {
    const n = Number(value)
    return Number.isFinite(n) ? n : null
  }],
  refs: ['refs', splitRefs],
}
const ELEMENT_EXTRAS = new Set(['type', 'tags', 'also'])
const RELATION_EXTRAS = new Set(Object.keys(EXTRAS))

/** Parse the reserved `diagram_*` keys into typed fields, removing them from `metadata`. */
function parseExtras(meta, allowed) {
  const out = {}
  for (const key of Object.keys(meta)) {
    if (!key.startsWith('diagram_')) continue
    const entry = EXTRAS[key.slice('diagram_'.length)]
    if (!entry || !allowed.has(key.slice('diagram_'.length))) continue
    const value = meta[key]
    delete meta[key]
    out[entry[0]] = entry[1](value)
  }
  return out
}

/** Plain, serializable summary of the lean model (identical shape to engine/model.mjs). */
export function summarize(model, iconIndex) {
  const elements = {}
  const order = []
  for (const el of model.list) {
    const id = el.id
    const meta = { ...el.metadata }
    const extra = parseExtras(meta, ELEMENT_EXTRAS)
    const tags = el.tags
    elements[id] = {
      id,
      parent: id.includes('.') ? id.slice(0, id.lastIndexOf('.')) : null,
      depth: id.split('.').length,
      kind: el.kind,
      title: el.title ?? id,
      description: textOf(el.description),
      technology: el.technology ?? '',
      icon: el.icon ?? null,
      metadata: meta,
      type: extra.type ?? null,
      freeTags: extra.freeTags ?? [],
      also: extra.also ?? [],
      tags,
      state: STATES.find((s) => tags.includes(s)),
      marks: MARKS.filter((mk) => tags.includes(mk)),
      children: [],
    }
    order.push(id)
  }
  for (const id of order) {
    const p = elements[id].parent
    if (p && elements[p]) elements[p].children.push(id)
  }
  const relations = {}
  for (const r of model.relations) {
    const meta = { ...r.metadata }
    const extra = parseExtras(meta, RELATION_EXTRAS)
    const tags = r.tags
    relations[r.id] = {
      id: r.id,
      source: r.source,
      target: r.target,
      title: r.title ?? '',
      kind: r.kind ?? null,
      metadata: meta,
      type: extra.type ?? null,
      freeTags: extra.freeTags ?? [],
      direction: extra.direction ?? 'forward',
      polarity: extra.polarity ?? null,
      weight: extra.weight ?? null,
      refs: extra.refs ?? [],
      tags,
      state: stateOf(tags),
      marks: MARKS.filter((mk) => tags.includes(mk)),
    }
  }
  const views = model.views.map((v) => ({
    id: v.id,
    type: v.type,
    viewOf: v.viewOf ?? null,
    title: v.title ?? null,
    description: v.description ?? null,
  }))
  if (!views.some((v) => v.id === 'index'))
    views.unshift({ id: 'index', type: 'element', viewOf: null, title: 'Landscape view', description: null })
  const out = { elements, order, relations, views }
  out.icons = resolveIcons(out, iconIndex)
  return out
}
