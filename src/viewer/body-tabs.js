import * as React from 'react'
import { useEffect, useLayoutEffect, useState } from 'react'
import { useViewMenu } from './body-view-menu.js'
const h = React.createElement
const VIEW_TABS = 4 // beyond, the views go in a menu and only the current one keeps a tab

function useTabOverflow(root, width, schemas, extras) {
  const [overflow, setOverflow] = useState(false)
  useLayoutEffect(() => {
    const row = root.current?.querySelector('.archd-views')
    if (!row) return undefined
    const measure = () => setOverflow(row.scrollWidth > row.clientWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(row)
    return () => observer.disconnect()
  }, [root, width, schemas, extras])
  return overflow
}

/** A flow (▶) or a question view (◎): both open on their own canvas. */
function extraTab(b, marker, className, flowView, enterFlow) {
  return h(
    'button',
    {
      key: b.view,
      type: 'button',
      className: 'archd-tab ' + className,
      'data-label': marker + ' ' + b.title,
      title: b.description || undefined,
      'aria-current': flowView === b.view ? 'true' : undefined,
      onClick: () => enterFlow(b.view),
    },
    h('span', null, h('span', { 'aria-hidden': true }, marker + ' '), b.title),
  )
}

export function BodyTabs({ schemas, extras, flowExtras, viewExtras, flowView, path, chooseSchema, enterFlow, t, root, width }) {
  const tabs =
    schemas.length > 1 || extras.length
      ? schemas.map((b) =>
          h(
            'button',
            {
              key: b.view,
              type: 'button',
              className: 'archd-tab',
              'data-label': b.title,
              'aria-current': !flowView && path.includes(b.view) ? 'true' : undefined,
              onClick: () => chooseSchema(b.view),
            },
            b.title,
          ),
        )
      : []
  const flows = flowExtras.map((b) => extraTab(b, '▶', 'archd-flow', flowView, enterFlow))
  const many = viewExtras.length > VIEW_TABS
  const viewMenu = useViewMenu({ views: viewExtras, current: flowView, onChoose: enterFlow, t })
  const views = [
    ...viewExtras.filter((b) => !many || b.view === flowView).map((b) => extraTab(b, '◎', 'archd-view-tab', flowView, enterFlow)),
    many ? viewMenu.button : null,
  ].filter(Boolean)
  const groups = [tabs, flows, views].filter((group) => group.length)
  const row = groups.length
    ? h(
        'nav',
        {
          className: 'archd-views',
          'aria-label': t('views'),
          // A vertical wheel scrolls the tab row sideways.
          onWheel: (event) => {
            if (!event.deltaX && event.currentTarget.scrollWidth > event.currentTarget.clientWidth)
              event.currentTarget.scrollLeft += event.deltaY
          },
        },
        ...groups.flatMap((group, i) => (i ? [h('span', { key: 'sep' + i, className: 'archd-sep', 'aria-hidden': true }), ...group] : group)),
      )
    : h('div', { className: 'archd-views' })
  const overflow = useTabOverflow(root, width, schemas, extras)
  const currentTab = flowView ?? path.find((id) => schemas.some((b) => b.view === id))
  useEffect(() => {
    // Keep the current tab in sight without scrolling any other ancestor.
    const row = root.current?.querySelector('.archd-views')
    const tab = row?.querySelector('[aria-current=true]')
    if (!row || !tab || row.scrollWidth <= row.clientWidth) return
    const left = tab.offsetLeft - row.offsetLeft
    if (left < row.scrollLeft) row.scrollLeft = left - 8
    else if (left + tab.offsetWidth > row.scrollLeft + row.clientWidth) row.scrollLeft = left + tab.offsetWidth - row.clientWidth + 8
  }, [currentTab, width])

  return h('div', { className: 'archd-tabs' + (overflow ? ' archd-tabs-scrollable' : '') }, row,
    overflow ? h('span', { className: 'archd-tabs-overflow', 'aria-hidden': true }, '↔') : null,
    many ? viewMenu.menu : null)
}
