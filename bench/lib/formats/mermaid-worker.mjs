// Worker thread: the real Mermaid parser needs a DOM; jsdom globals stay inside this thread.
import { parentPort } from 'node:worker_threads'
import { JSDOM } from 'jsdom'

const dom = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true })
globalThis.window = dom.window
globalThis.document = dom.window.document
const { default: mermaid } = await import('mermaid')
mermaid.initialize({ startOnLoad: false, securityLevel: 'strict' })

parentPort.on('message', async ({ id, text }) => {
  try {
    const diagram = await mermaid.mermaidAPI.getDiagramFromText(text)
    if (!/^flowchart/.test(diagram.type)) {
      parentPort.postMessage({ id, error: `only "flowchart" diagrams are accepted, got "${diagram.type}"` })
      return
    }
    const db = diagram.db
    parentPort.postMessage({
      id,
      vertices: [...db.getVertices().values()].map((v) => ({ id: v.id, text: v.text ?? v.id, classes: v.classes ?? [] })),
      edges: db.getEdges().map((e) => ({ start: e.start, end: e.end, text: e.text ?? '', type: e.type, stroke: e.stroke })),
      subgraphs: db.getSubGraphs().map((s) => ({ id: s.id, title: s.title, nodes: s.nodes, classes: s.classes ?? [] })),
    })
  } catch (e) {
    parentPort.postMessage({ id, error: String(e?.message ?? e).split('\n').slice(0, 4).join('\n') })
  }
})
