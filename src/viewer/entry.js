// @ts-check
// Browser entry: publish the lean engine on the page bridge (lean-bridge.js),
// then run the viewer app. The lean engine is bundled into this IIFE (build.mjs)
// and is pure compute — it never touches the DOM or React at import time.
import './lean-bridge.js'
import './main.js'
