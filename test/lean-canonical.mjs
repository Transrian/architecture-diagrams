// @ts-check
// Thin re-export: the canonical projections live in src/core/canonical.js so
// the render-time parity gate (src/cli/render.mjs) and the oracle tests share
// one implementation.
export { canonical, canonicalModel, canonicalOrdered, relKeyMap, hash36 } from '../src/core/canonical.js'
