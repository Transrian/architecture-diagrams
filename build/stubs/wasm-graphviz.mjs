// Replaces @hpcc-js/wasm-graphviz (~0.8 MB of embedded Graphviz WASM): the engine
// lays out views with the pure dagre layouter (src/layout/layouter.mjs), never the
// Graphviz service. The service is lazy and the layouter override means it is never
// accessed, so the `Graphviz` API here is a throwing stand-in (any call fails loudly).
import { unavailable } from './unavailable.mjs'

export const Graphviz = new Proxy(
  {},
  {
    get(_target, key) {
      if (typeof key !== 'string') return undefined
      return unavailable(`@hpcc-js/wasm-graphviz Graphviz.${key}`)
    },
  },
)
