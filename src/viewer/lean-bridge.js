// @ts-check
// Publishes the lean engine on the page bridge before the viewer app (main.js)
// mounts. ES module evaluation runs imports before the entry's body, so this
// module — imported first by entry.js — owns the assignment; the shim
// (src/cli/html.mjs) installs window.__ARCHD__ before this script runs.
import { compute, modelOf, setIconIndex } from '../lean/index.mjs'

window.__ARCHD__.lean = { compute, modelOf, setIconIndex }
