// @ts-check
import { TREE_SCHEMA, graphToTree, treeToGraph } from './tree.mjs'

export default {
  name: 'json',
  label: 'JSON (sortie structurée)',
  fence: 'json',
  /** Providers that support it constrain the answer to this schema. */
  schema: TREE_SCHEMA,
  async parse(text) {
    let doc
    try {
      doc = JSON.parse(text)
    } catch (e) {
      return { graph: null, errors: [`invalid JSON: ${String(/** @type {Error} */ (e).message)}`] }
    }
    return treeToGraph(doc)
  },
  serialize(graph) {
    return JSON.stringify(graphToTree(graph), null, 2) + '\n'
  },
}
