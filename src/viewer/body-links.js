// Page links: the address bar opens what `#view=…&el=…` names (once, when the first drawing is ready,
// then on every hashchange) and follows what the human selects with history.replaceState, so the URL
// of an explored page can be shared. Live updates never re-apply the link nor move the camera.
import * as React from 'react'
import { useState, useEffect, useRef } from 'react'
import { parseHash } from '../core/links.js'
import { resolveLink, shownHash } from './share.js'
import { CloseButton } from './icons.js'
const h = React.createElement

/** Sandboxed frames may refuse history changes: the page works the same without them. */
function readHash() {
  try {
    return window.location.hash
  } catch {
    return ''
  }
}
function writeHash(hash) {
  try {
    const url = window.location.href.split('#')[0] + hash
    if (url !== window.location.href) window.history.replaceState(window.history.state, '', url)
  } catch {
    // Not shareable here; nothing else depends on it.
  }
}

/** The tree entry (camera scope) drawing `id` as a box, preferring the root. */
function entryDrawing(tree, id) {
  if (!tree) return null
  for (const entry of tree.entries.values()) if (entry.view.nodes.some((node) => node.id === id)) return entry.id
  return null
}

export function useBodyLinks({ result, tree, flowView, selectedId, setSelectedId, reveal, enterFlow, chooseSchema, ctl }) {
  const [linkMissing, setLinkMissing] = useState(null)
  const [hashTick, setHashTick] = useState(0)
  const applied = useRef(false)
  const pending = useRef(null) // a view the stage still has to open, then the element to select in it
  const written = useRef(null) // what the address bar says we show; null: take the current state as is
  const ready = !!(result?.model && tree)

  const open = (target) => {
    const found = resolveLink(result, target)
    setLinkMissing(found.missing.length ? found.missing : null)
    written.current = null
    // A view alone answers the question: an older selection's details would only cover it.
    if (found.view && !found.el && !target.el) setSelectedId(null)
    if (found.view?.extra) {
      pending.current = null
      if (flowView === found.view.id && tree.root.id === flowView) return found.el && selectIn(found.el)
      enterFlow(found.view.id)
      pending.current = { view: found.view.id, el: found.el, from: flowView }
    } else if (found.view && found.el && !flowView && ctl.current.has?.(found.view.id)
      && tree.entries.get(found.view.id)?.view.nodes.some((node) => node.id === found.el)) {
      const el = found.el
      ctl.current.flyTo(found.view.id, () => setSelectedId(el), el)
    } else if (found.el) reveal(found.el)
    else if (found.view) chooseSchema(found.view.id)
  }

  useEffect(() => {
    if (applied.current || !ready) return
    applied.current = true
    const target = parseHash(readHash())
    if (target.view || target.el) open(target)
  }, [ready])
  useEffect(() => {
    const onHash = () => setHashTick((n) => n + 1)
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])
  useEffect(() => {
    if (!hashTick || !ready) return
    applied.current = true
    const target = parseHash(readHash())
    if (target.view || target.el) open(target)
  }, [hashTick])

  // A view entered from a link: once it is drawn, select the element in it, or reveal it where it lives.
  const selectIn = (el) => {
    const entry = entryDrawing(tree, el)
    if (entry === tree.root.id) setSelectedId(el)
    else if (entry) ctl.current.flyTo?.(entry, () => setSelectedId(el), el)
    else reveal(el)
  }
  useEffect(() => {
    const want = pending.current
    if (!want || !tree) return
    // The view did not open (gone from this version): forget it rather than block the address bar.
    if (flowView !== want.view && flowView !== want.from) pending.current = null
    if (flowView !== want.view || tree.root.id !== want.view) return
    pending.current = null
    if (want.el) selectIn(want.el)
  })

  useEffect(() => {
    if (!applied.current || pending.current || !result?.model) return
    const hash = shownHash(result, { flowView, selectedId })
    // Right after a link: keep the address as given (a missing name stays readable) until the view changes.
    if (written.current === null) written.current = hash
    if (hash === written.current) return
    written.current = hash
    writeHash(hash)
  }, [selectedId, flowView, result, tree])

  return { linkMissing, closeLinkNote: () => setLinkMissing(null) }
}

/** Names a link could not open; the camera stays where it was. */
export function LinkNotice({ linkMissing, closeLinkNote, t }) {
  if (!linkMissing) return null
  return h(
    'div',
    { className: 'archd-sub archd-note archd-link-note', role: 'status' },
    h('span', null, linkMissing
      .map(({ what, name, ambiguous }) => t(`link.${ambiguous ? 'ambiguous' : 'missing'}.${what}`, { name }))
      .join(' ')),
    h(CloseButton, { t, onClick: closeLinkNote }),
  )
}
