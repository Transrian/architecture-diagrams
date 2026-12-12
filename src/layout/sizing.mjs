// @ts-check
// Node and group box sizing for the layered layout.
import { leafWidth, LEAF_HEIGHT } from './text.mjs'

/** Group frame padding around its content (golden: left/right 40, top 61, bottom 41). */
export const FRAME = { left: 40, right: 40, top: 61, bottom: 41 }

/** Gap between siblings in the same row (golden ~110). */
export const SIBLING_GAP = 110

/** Gap between rows inside a group. */
export const ROW_GAP = 90

/** Maximum row width inside a group before wrapping to a new row. */
export const MAX_ROW_WIDTH = 1280

/**
 * Size a leaf node from its title and description.
 * @param {{title?: string, description?: {txt?: string} | string}} node
 */
export function sizeLeaf(node) {
  const desc = node.description == null ? '' : typeof node.description === 'string' ? node.description : node.description.txt ?? ''
  return { w: leafWidth(node.title ?? '', desc), h: LEAF_HEIGHT }
}

/**
 * Size a group frame wrapping `children` boxes already arranged into rows.
 * `rows` is an array of rows; each row is an array of {w, h} boxes.
 * @param {Array<Array<{w:number,h:number}>>} rows
 */
export function sizeGroup(rows) {
  let contentW = 0
  let contentH = 0
  for (const row of rows) {
    let rowW = 0
    let rowH = 0
    for (let i = 0; i < row.length; i++) {
      rowW += row[i].w
      if (i > 0) rowW += SIBLING_GAP
      rowH = Math.max(rowH, row[i].h)
    }
    contentW = Math.max(contentW, rowW)
    contentH += rowH
    if (row) contentH += ROW_GAP
  }
  contentH = Math.max(0, contentH - (rows.length ? ROW_GAP : 0))
  return { w: contentW + FRAME.left + FRAME.right, h: contentH + FRAME.top + FRAME.bottom }
}

/**
 * Greedily arrange `boxes` (with their sizes) into rows of at most MAX_ROW_WIDTH.
 * Returns an array of rows of boxes.
 * @param {Array<{w:number,h:number}>} boxes
 */
export function arrangeRows(boxes) {
  const rows = []
  let row = []
  let width = 0
  for (const box of boxes) {
    const add = row.length ? SIBLING_GAP + box.w : box.w
    if (row.length && width + add > MAX_ROW_WIDTH) {
      rows.push(row)
      row = [box]
      width = box.w
    } else {
      row.push(box)
      width += add
    }
  }
  if (row.length) rows.push(row)
  return rows
}
