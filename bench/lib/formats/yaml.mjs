// @ts-check
import YAML from 'yaml'
import { graphToTree, treeToGraph } from './tree.mjs'

export default {
  name: 'yaml',
  label: 'YAML',
  fence: 'yaml',
  async parse(text) {
    const doc = YAML.parseDocument(text, { prettyErrors: true, uniqueKeys: false })
    if (doc.errors.length) {
      return { graph: null, errors: doc.errors.map((e) => `line ${(e.linePos?.[0]?.line ?? '?')}: ${e.message.split('\n')[0]}`) }
    }
    return treeToGraph(doc.toJS())
  },
  serialize(graph) {
    return YAML.stringify(graphToTree(graph), { lineWidth: 0 })
  },
}
