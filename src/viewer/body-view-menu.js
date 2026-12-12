// "◎ Views (n) ▾": every question view in a small menu once they are too many for tabs.
import * as React from 'react'
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
const h = React.createElement

/** The trigger goes in the tab row; the popup outside it, where the row's scrolling cannot clip it. */
export function useViewMenu({ views, current, onChoose, t }) {
  const [open, setOpen] = useState(null) // {left, top} in the tab container
  const trigger = useRef(null)
  const popup = useRef(null)
  const id = useId()
  const close = (refocus) => {
    setOpen(null)
    if (refocus) trigger.current?.focus({ preventScroll: true })
  }
  useEffect(() => {
    if (!open) return undefined
    const items = [...popup.current.querySelectorAll('button')]
    ;(items.find((b) => b.getAttribute('aria-current') === 'true') ?? items[0])?.focus({ preventScroll: true })
    const outside = (event) => {
      if (!popup.current?.contains(event.target) && !trigger.current?.contains(event.target)) setOpen(null)
    }
    // The popup is placed under the trigger once: scrolling the tab row or resizing closes it.
    const row = trigger.current?.closest('.archd-views')
    const dismiss = () => setOpen(null)
    document.addEventListener('pointerdown', outside, true)
    row?.addEventListener('scroll', dismiss)
    window.addEventListener('resize', dismiss)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      row?.removeEventListener('scroll', dismiss)
      window.removeEventListener('resize', dismiss)
    }
  }, [!!open])
  // Keep the popup inside the page on narrow windows.
  useLayoutEffect(() => {
    const el = popup.current
    if (!open || !el) return
    const overflow = el.getBoundingClientRect().right - (document.documentElement.clientWidth - 8)
    if (overflow > 0 && open.left > 0) setOpen({ ...open, left: Math.max(0, open.left - overflow) })
  }, [open])
  const toggle = () => {
    if (open) return close(false)
    const button = trigger.current.getBoundingClientRect()
    const box = trigger.current.closest('.archd-tabs').getBoundingClientRect()
    setOpen({ left: button.left - box.left, top: button.bottom - box.top })
  }
  const onKeyDown = (event) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      close(true)
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const items = [...popup.current.querySelectorAll('button')]
      const at = items.indexOf(document.activeElement)
      items[(at + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus()
    }
  }
  const label = t('views.menu', { n: views.length })
  const button = h(
    'button',
    {
      key: 'view-menu',
      ref: trigger,
      type: 'button',
      className: 'archd-tab archd-view-menu-toggle',
      'data-label': '◎ ' + label + ' ▾',
      'aria-expanded': !!open,
      'aria-controls': open ? id : undefined,
      onClick: toggle,
    },
    h('span', null, h('span', { 'aria-hidden': true }, '◎ '), label, h('span', { 'aria-hidden': true }, ' ▾')),
  )
  const menu = open
    ? viewMenuPopup({ id, popup, open, views, current, t, onKeyDown, onChoose: (view) => {
      close(true)
      onChoose(view)
    }, onFocusOut: (event) => {
      const next = event.relatedTarget
      if (next && !popup.current?.contains(next) && next !== trigger.current) setOpen(null)
    } })
    : null
  return { button, menu }
}

function viewMenuPopup({ id, popup, open, views, current, t, onKeyDown, onChoose, onFocusOut }) {
  return h(
    'div',
    {
      id,
      ref: popup,
      className: 'archd-view-menu',
      role: 'group',
      'aria-label': t('views.all'),
      style: { left: open.left, top: open.top },
      onKeyDown,
      onFocusOut,
    },
    ...views.map((b) =>
      h(
        'button',
        { key: b.view, type: 'button', 'aria-current': current === b.view ? 'true' : undefined, onClick: () => onChoose(b.view) },
        h('span', null, h('span', { 'aria-hidden': true }, '◎ '), b.title),
        b.description ? h('small', null, b.description) : null,
      ),
    ),
  )
}
