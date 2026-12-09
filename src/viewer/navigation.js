// @ts-check
/**
 * @typedef {import('../core/types.js').Model} Model
 * @typedef {import('../core/types.js').Result} Result
 * @typedef {import('../core/types.js').View} View
 * @typedef {import('../core/types.js').ViewNode} ViewNode
 */
// Pure display-only keyboard and model navigation helpers.
import { endpointPath } from './relations.js'

/** Nearest box in a direction, biased toward the same row or column. */
export function directionalNeighbour(nodes, fromId, direction) {
  const axis = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[direction]
  if (!axis || !nodes.length) return null
  const origin = nodes.find((node) => node.id === fromId)
  if (!origin) return nodes[0].id
  const center = (node) => [node.x + node.width / 2, node.y + node.height / 2]
  const [ox, oy] = center(origin)
  let best = null
  let score = Infinity
  for (const node of nodes) {
    if (node.id === fromId) continue
    const [x, y] = center(node)
    const dx = x - ox
    const dy = y - oy
    const forward = dx * axis[0] + dy * axis[1]
    if (forward <= 0) continue
    const across = Math.abs(dx * axis[1] - dy * axis[0])
    const cost = Math.hypot(dx, dy) + across * 2
    if (cost < score || (cost === score && node.id < best)) {
      best = node.id
      score = cost
    }
  }
  return best
}

/** Locale-independent search text, preserving Unicode letters/numbers (including CJK). */
export function normalizeSearch(input) {
  return String(input ?? '')
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

/**
 * Display-only model search. All query terms must match, possibly across fields.
 * Exact title/FQN/id matches lead, followed by prefixes, substrings and details.
 * Equal relevance uses FQN code-point order, independent of model order or locale.
 */
/** Most results the explorer lists at once; `searchCount` says how many more matched. */
export const SEARCH_MAX = 50

/** Ranked matches for a query, capped at `limit` (default 12, at most SEARCH_MAX). */
/** @param {Model} model */
export function searchElements(model, query, limit = 12) {
  const max = Number.isFinite(limit) ? Math.max(0, Math.min(SEARCH_MAX, Math.floor(limit))) : SEARCH_MAX
  if (!max) return []
  return rankedMatches(model, query)
    .slice(0, max)
    .map(({ element }) => ({
      id: element.id,
      title: element.title ?? element.id,
      state: element.state,
      path: endpointPath(model, element.id, null),
    }))
}

/** How many elements match a query in total (the explorer shows "N more"). */
export const searchCount = (model, query) => rankedMatches(model, query).length

/** @param {Model} model */
function rankedMatches(model, query) {
  const text = normalizeSearch(query)
  if (!text) return []
  const terms = [...new Set(text.split(' '))]
  const matches = []
  for (const element of Object.values(model?.elements ?? {})) {
    const id = element.id
    const title = normalizeSearch(element.title)
    const fqn = normalizeSearch(id)
    const short = normalizeSearch(id.split('.').at(-1))
    const technology = normalizeSearch(element.technology)
    const description = normalizeSearch(element.description)
    const type = normalizeSearch(element.type)
    const freeTags = normalizeSearch((element.freeTags ?? []).join(' '))
    const fields = [title, fqn, technology, description, type, freeTags]
    if (!terms.every((term) => fields.some((field) => field.includes(term)))) continue
    const ranks = [
      title === text,
      fqn === text,
      short === text,
      title.startsWith(text),
      short.startsWith(text),
      fqn.startsWith(text),
      title.includes(text),
      fqn.includes(text),
      technology.includes(text),
      description.includes(text),
      type.includes(text),
      freeTags.includes(text),
    ]
    const rank = ranks.indexOf(true)
    const termRank = terms.reduce((sum, term) => sum + fields.findIndex((field) => field.includes(term)), 0)
    matches.push({ element, rank: rank < 0 ? ranks.length : rank, termRank })
  }
  matches.sort(
    (a, b) => a.rank - b.rank || a.termRank - b.termRank || (a.element.id < b.element.id ? -1 : a.element.id > b.element.id ? 1 : 0),
  )
  return matches
}

/** View in which an element can be revealed; root people/externals use the index. */
/** @param {Result} result */
export function viewForElement(result, id) {
  const element = result?.model?.elements?.[id]
  if (!element) return null
  const own = result.viewOfElement?.[id]
  const target =
    own ??
    (element.children?.length
      ? null
      : element.parent
        ? (result.viewOfElement?.[element.parent] ?? null)
        : element.kind === 'person' || element.kind === 'external'
          ? 'index'
          : null)
  // User-authored scoped views can explicitly exclude a leaf. Never promise a
  // reveal that would fly successfully but have no box to select afterwards.
  if (
    target &&
    Array.isArray(result.views) &&
    !result.views.some((view) => view.id === target && view.nodes?.some((node) => node.id === id))
  )
    return null
  return target
}

/** Deepest visible ancestor containing a hidden selection; exact visibility needs no proxy. */
/** @param {View} view */
export function selectionContainer(view, id) {
  if (typeof id !== 'string' || !id) return null
  const nodes = view?.nodes ?? []
  if (nodes.some((node) => node.id === id)) return null
  let deepest = null
  for (const node of nodes) {
    if (id.startsWith(node.id + '.') && (!deepest || node.id.length > deepest.length)) deepest = node.id
  }
  return deepest
}

/**
 * Fresh selected-item data from the current model, never a retained layout copy.
 * Layout geometry/actions/counts survive, but semantic fields come from the model.
 * Layout children stay authoritative: [] means a collapsed box, not an open frame.
 */
/** @param {Model} model
 * @param {View} view */
export function selectionItem(model, view, id) {
  const element = model?.elements?.[id]
  if (!element) return null
  const node = view?.nodes?.find((node) => node.id === id)
  return {
    ...node,
    ...element,
    title: element.title ?? id,
    description: element.description ?? '',
    technology: element.technology ?? '',
    state: element.state,
    marks: [...(element.marks ?? [])],
    tags: [...(element.tags ?? [])],
    metadata: { ...(element.metadata ?? {}) },
    metadataPlain: { ...(element.metadata ?? {}) },
    children: [...(node ? (node.children ?? []) : (element.children ?? []))],
  }
}
