// @ts-check
// Deterministic text metrics for the layered layout. Pure, dependency-free,
// shared with the lean engine (which imports the width helpers). Calibrated
// against the golden geometry: Latin ~5.25 px/char, wide (CJK) ~10.5 px/char
// for node content, and edge labels ~6.5 px/char at 18 px line height.

/** Wide characters (CJK, kana, hangul, full-width forms): count as ~2 Latin. */
const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\uff00-\uff60\ufe30-\ufe4f]/

/**
 * Width of `s` in pixels under a per-character table: a wide character counts
 * `wide`, everything else `narrow`. `narrow` is 5.25 for node text, 6.5 for
 * edge labels. Pure and deterministic — the same input always gives the same
 * width in Node and in the browser.
 * @param {string} s
 * @param {number} [narrow]
 * @param {number} [wide]
 */
export function textWidth(s, narrow = 5.25, wide = 10.5) {
  let w = 0
  for (const ch of String(s ?? '')) w += WIDE.test(ch) ? wide : narrow
  return w
}

/** Average character width of `s` for wrapping: returns an estimated line width. */
export const labelWidth = (s) => textWidth(s, 6.5, 13)

/**
 * Estimated width of a leaf node box: the widest of the title and the
 * description lines (wrapped to 45 chars, 3 lines) plus padding, clamped to
 * the 240 px minimum. Mirrors LikeC4's node labelling (title 1 line,
 * description wrapped).
 * @param {string} title
 * @param {string} [description]
 * @returns {number}
 */
export function leafWidth(title, description = '') {
  const lines = [title, ...wrapDesc(description)]
  let max = 0
  for (const line of lines) max = Math.max(max, textWidth(line))
  return Math.max(240, Math.round(max + 30))
}

/** Leaf height: fixed by the golden (135). */
export const LEAF_HEIGHT = 135

/** Wrap a description to at most 45 chars per line, 3 lines. */
function wrapDesc(description) {
  const words = String(description ?? '').split(/\s+/).filter(Boolean)
  const lines = []
  let line = ''
  for (const w of words) {
    const cand = line ? line + ' ' + w : w
    if (cand.length > 45 && line) {
      lines.push(line)
      line = w
    } else line = cand
  }
  if (line) lines.push(line)
  return lines.slice(0, 3)
}

/**
 * Estimated height of a group frame wrapping its content: top 61, bottom 41,
 * plus the content height. Exported so the lean engine can size frames.
 * @param {number} contentHeight
 */
export function frameHeight(contentHeight) {
  return contentHeight + 61 + 41
}
