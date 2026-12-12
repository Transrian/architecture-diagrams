// @ts-check
// Deterministic text-width estimation shared by the in-page layout workstream.
// Pure and dependency-free: identical results in Node and in the browser.
//
// Rule (widths in em, relative to the font size):
//   - CJK, kana, hangul and full-width forms: 1.0em each
//   - narrow characters (space and ASCII punctuation): 0.3em
//   - all other characters (letters, digits, symbols): 0.42em (≈6.7px at 16px)

const EM_CJK = 1.0
const EM_NARROW = 0.3
const EM_WIDE = 0.42
/** Space and ASCII punctuation (0x20-0x2F, 0x3A-0x40, 0x5B-0x60, 0x7B-0x7E). */
const NARROW = /[\u0020-\u002f\u003a-\u0040\u005b-\u0060\u007b-\u007e]/
/** CJK unified ideographs, kana, hangul, compatibility ideographs, full-width forms. */
const isCjk = (cp) =>
  (cp >= 0x2e80 && cp <= 0x9fff) ||
  (cp >= 0xac00 && cp <= 0xd7af) ||
  (cp >= 0xf900 && cp <= 0xfaff) ||
  (cp >= 0xfe30 && cp <= 0xfe4f) ||
  (cp >= 0xff00 && cp <= 0xff60) ||
  (cp >= 0xffe0 && cp <= 0xffe6)

/** Width of one character in em. */
export function charWidthEm(ch) {
  const cp = ch.codePointAt(0)
  if (isCjk(cp)) return EM_CJK
  if (NARROW.test(ch)) return EM_NARROW
  return EM_WIDE
}

/** Width of a string in em. */
export function textWidthEm(text) {
  let width = 0
  for (const ch of String(text ?? '')) width += charWidthEm(ch)
  return width
}

/** Width of a string in pixels at the given font size (default 16). */
export function textWidthPx(text, fontSize = 16) {
  return textWidthEm(text) * fontSize
}

/** Bounding box of a label drawn at the given font size: 1.25 line height, integer px. */
export function labelBBox(text, fontSize = 16) {
  return { x: 0, y: 0, width: Math.ceil(textWidthEm(text) * fontSize), height: Math.round(fontSize * 1.25) }
}
