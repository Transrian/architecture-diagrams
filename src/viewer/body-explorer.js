import { useState, useEffect, useRef } from 'react'
import { viewForElement } from './navigation.js'

export function useBodyExplorer({
  result, t, ctl, docked, setSelectedId, setFlow, flowView, focusView, tree, setReturnTo, setInitial, focus, chosen,
}) {
  const [exploring, setExploring] = useState(false)
  const [explorerToken, setExplorerToken] = useState(0) // bumped to put the keyboard back in its field
  const [pendingReveal, setPendingReveal] = useState(null)
  const [navigationNote, setNavigationNote] = useState(null)
  const { focusStage, cancelFocus } = useStageFocus(ctl)
  const closeExplorer = () => {
    setExploring(false)
    focusStage()
  }
  const openExplorer = () => {
    cancelFocus()
    setExploring(true)
    setExplorerToken((n) => n + 1)
  }
  useExplorerShortcut(!!result?.model, openExplorer)
  // An element drawn in the focus view on screen is revealed there; anything else leaves the view.
  const drawnHere = (id) => !!focusView && !!tree?.root.view.nodes.some((n) => n.id === id)
  const reveal = (id) => {
    const here = drawnHere(id)
    if (!here && !viewForElement(result, id)) {
      setNavigationNote(t('reveal.missing'))
      return
    }
    setNavigationNote(null)
    setSelectedId(id)
    // A docked explorer stays open so the user can go on browsing; over the canvas it gives way.
    if (!docked) setExploring(false)
    if (!here) setFlow(null)
    setPendingReveal(id)
  }
  useEffect(() => {
    if (!pendingReveal || !tree) return
    if (drawnHere(pendingReveal)) {
      if (ctl.current.reveal?.(pendingReveal)) setPendingReveal(null)
      return
    }
    if (flowView) return
    const target = viewForElement(result, pendingReveal)
    if (!target || !tree.entries.has(target)) {
      setNavigationNote(t('reveal.missing'))
      setPendingReveal(null)
      return
    }
    if (ctl.current.reveal?.(pendingReveal)) setPendingReveal(null)
  }, [pendingReveal, flowView, focusView, tree, result])

  const chooseSchema = (id) => {
    if (!docked) setExploring(false)
    setReturnTo(null)
    if (!flowView && ctl.current.has?.(id) && ctl.current.flyTo(id)) return
    setFlow(null)
    setInitial(id)
  }
  const enterFlow = (id) => {
    if (!flowView) setReturnTo(focus ?? chosen)
    setFlow(id)
  }
  const leaveFlow = () => setFlow(null)

  return {
    exploring,
    explorerToken,
    pendingReveal,
    setPendingReveal,
    navigationNote,
    closeExplorer,
    openExplorer,
    reveal,
    chooseSchema,
    enterFlow,
    leaveFlow,
  }
}

function useStageFocus(ctl) {
  const pending = useRef(null)
  const cancelFocus = () => {
    if (pending.current !== null) cancelAnimationFrame(pending.current)
    pending.current = null
  }
  useEffect(() => cancelFocus, [])
  const focusStage = () => {
    cancelFocus()
    pending.current = requestAnimationFrame(() => {
      pending.current = null
      ctl.current.focus?.()
    })
  }
  return { focusStage, cancelFocus }
}

function useExplorerShortcut(enabled, onSearch) {
  useEffect(() => {
    if (!enabled) return undefined
    const onKeyDown = (event) => {
      if (event.key !== '/' || event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return
      const target = event.target
      if (target.isContentEditable || target.closest?.('input, textarea, select')) return
      event.preventDefault()
      onSearch()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [enabled, onSearch])
}
