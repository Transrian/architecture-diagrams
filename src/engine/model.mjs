import { textOf } from '../core/shared.js'
import { STATES, MARKS } from '../core/vocab.js'
import { resolveIcons } from './iconmatch.js'
import { stateOf } from './vocabulary.mjs'

/** v2 reserved metadata: `diagram_<suffix>` parsed into a typed summary field. */
const splitOn = (separator) => (value) => String(value).split(separator).map((part) => part.trim()).filter(Boolean)
const splitList = splitOn(', ')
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
  weight: [
    'weight',
    (value) => {
      const n = Number(value)
      return Number.isFinite(n) ? n : null
    },
  ],
  refs: ['refs', splitOn('; ')],
}
const ELEMENT_EXTRAS = new Set(['type', 'tags', 'also'])
const RELATION_EXTRAS = new Set(Object.keys(EXTRAS))

/** Parse the reserved `diagram_*` keys into typed fields, removing them from `metadata`. */
function parseExtras(meta, allowed) {
  const out = {}
  for (const key of Object.keys(meta)) {
    if (!key.startsWith('diagram_')) continue
    const suffix = key.slice('diagram_'.length)
    const entry = EXTRAS[suffix]
    if (!entry || !allowed.has(suffix)) continue
    const value = meta[key]
    delete meta[key]
    out[entry[0]] = entry[1](value)
  }
  return out
}

/** Plain, serializable summary of the parsed model. */
export function summarize(cm, iconIndex) {
  const elements = {}
  const order = []
  for (const e of cm.elements()) {
    const raw = e.$element ?? {}
    const id = e.id
    const meta = {}
    for (const [k, v] of Object.entries(raw.metadata ?? {})) meta[k] = Array.isArray(v) ? v.join(', ') : String(v)
    const extra = parseExtras(meta, ELEMENT_EXTRAS)
    const tags = raw.tags ?? []
    elements[id] = {
      id,
      parent: id.includes('.') ? id.slice(0, id.lastIndexOf('.')) : null,
      depth: id.split('.').length,
      kind: raw.kind,
      title: raw.title ?? id,
      description: textOf(raw.description),
      technology: raw.technology ?? '',
      icon: raw.icon ?? raw.style?.icon ?? null,
      metadata: meta,
      type: extra.type ?? null,
      freeTags: extra.freeTags ?? [],
      also: extra.also ?? [],
      tags,
      state: STATES.find((s) => tags.includes(s)),
      marks: MARKS.filter((m) => tags.includes(m)),
      children: [],
    }
    order.push(id)
  }
  for (const id of order) {
    const p = elements[id].parent
    if (p && elements[p]) elements[p].children.push(id)
  }
  const relations = {}
  for (const r of cm.relationships()) {
    const raw = r.$relationship ?? {}
    const meta = {}
    for (const [k, v] of Object.entries(raw.metadata ?? {})) meta[k] = Array.isArray(v) ? v.join(', ') : String(v)
    const extra = parseExtras(meta, RELATION_EXTRAS)
    const tags = raw.tags ?? []
    relations[r.id] = {
      id: r.id,
      source: raw.source?.model ?? r.source?.id,
      target: raw.target?.model ?? r.target?.id,
      title: raw.title ?? r.title ?? '',
      kind: raw.kind ?? null,
      metadata: meta,
      type: extra.type ?? null,
      freeTags: extra.freeTags ?? [],
      direction: extra.direction ?? 'forward',
      polarity: extra.polarity ?? null,
      weight: extra.weight ?? null,
      refs: extra.refs ?? [],
      tags,
      state: stateOf(tags),
      marks: MARKS.filter((m) => tags.includes(m)),
    }
  }
  const views = []
  for (const v of cm.views()) {
    const description = v.$view?.description
    views.push({ id: v.id, type: v.$view?._type, viewOf: v.$view?.viewOf ?? null, title: v.$view?.title ?? null,
      description: (typeof description === 'string' ? description : description?.txt ?? description?.md) || null })
  }
  const model = { elements, order, relations, views }
  model.icons = resolveIcons(model, iconIndex)
  return model
}

/**
 * What the agent may want to know about the icons: technologies no product
 * matched, and icons picked from a title alone (a codename can look like a
 * product: "Phoenix").
 */
export function iconReport(model) {
  const unmatched = []
  const fromTitle = []
  for (const id of model?.order ?? []) {
    const el = model.elements[id]
    const r = model.icons?.[id]
    if (!r) continue
    if (el.technology && r.how !== 'explicit' && r.how !== 'technology' && r.how !== 'none')
      unmatched.push({ id, technology: el.technology })
    if (r.how === 'title') fromTitle.push({ id, title: el.title, icon: r.icon })
  }
  return { unmatched, fromTitle }
}
