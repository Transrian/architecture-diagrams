import { traceSummary } from './translation.js'
import * as React from 'react'
import { useState, useMemo, useEffect, useRef } from 'react'
import { trace, projectTrace } from './trace.js'
import { endpointPath } from './relations.js'
import { traceViewIds, viewBlock } from './share.js'
import { CloseButton } from './icons.js'

const h = React.createElement
export function useTrace(result) {
  const [traceSpec, setTraceSpec] = useState(null)
  const traceResult = useMemo(
    () => (traceSpec && result?.model?.elements[traceSpec.id] ? trace(result.model, traceSpec.id, traceSpec.mode) : null),
    [traceSpec, result?.model],
  )

  return { traceSpec, setTraceSpec, traceResult }
}

export function TraceBar({ traceResult, traceSpec, currentView, result, t, reveal, setTraceSpec }) {
  const traceProjection = useMemo(() => (traceResult ? projectTrace(traceResult, currentView) : null), [traceResult, currentView])
  const summary = traceResult ? traceSummary(Object.keys(traceResult.elements).length, traceProjection.hidden.length, t) : ''
  const groupSeed = Object.entries(traceResult?.elements ?? {}).some(([id, depth]) => id !== traceSpec.id && depth === 0)
  return traceResult
    ? h(
        'div',
        { className: 'archd-trace' },
        h(
          'div',
          { role: 'status' },
          t('trace.title', { mode: t('trace.' + traceSpec.mode), title: result.model.elements[traceSpec.id].title }),
          ' · ',
          groupSeed ? t('trace.groupSummary', { summary }) : summary,
        ),
        h('button', { type: 'button', className: 'archd-btn', onClick: () => setTraceSpec(null) }, t('trace.clear')),
        h(CopyAsView, { key: traceSpec.id + '\u0000' + traceSpec.mode, traceResult, traceSpec, model: result.model, t }),
        traceProjection.hidden.length
          ? h(
              'details',
              null,
              h('summary', null, t('trace.hidden', { n: traceProjection.hidden.length })),
              h(
                'ul',
                null,
                traceProjection.hidden.map((id) =>
                  h(
                    'li',
                    { key: id },
                    h(
                      'button',
                      { type: 'button', className: 'archd-btn', onClick: () => reveal(id) },
                      endpointPath(result.model, id, null),
                    ),
                  ),
                ),
              ),
            )
          : null,
      )
    : null
}

/** Clipboard API first, then a selected off-screen textarea; false when the page may not copy. */
async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // Refused (permissions, insecure or sandboxed frame): try the older way.
  }
  const before = document.activeElement
  const area = document.createElement('textarea')
  try {
    area.value = text
    area.setAttribute('readonly', '')
    area.style.cssText = 'position:fixed;top:0;left:-9999px;opacity:0'
    document.body.appendChild(area)
    area.select()
    return document.execCommand('copy')
  } catch {
    return false
  } finally {
    area.remove()
    before?.focus?.({ preventScroll: true })
  }
}

/** The trace as a `view:` block for the agent; display-only, it never writes the file. */
function CopyAsView({ traceResult, traceSpec, model, t }) {
  const [status, setStatus] = useState(null) // 'copied' | 'manual'
  const ids = useMemo(() => traceViewIds(model, traceResult.elements, traceSpec.id), [model, traceResult, traceSpec.id])
  const text = viewBlock(model, ids, t('trace.view.' + traceSpec.mode, { title: model.elements[traceSpec.id].title }))
  useEffect(() => {
    if (status !== 'copied') return undefined
    const timer = setTimeout(() => setStatus(null), 6000)
    return () => clearTimeout(timer)
  }, [status])
  return h(
    React.Fragment,
    null,
    h(
      'button',
      {
        type: 'button',
        className: 'archd-btn archd-copy-view',
        title: t('trace.copyViewHint'),
        onClick: () => copyText(text).then((ok) => setStatus(ok ? 'copied' : 'manual')),
      },
      t('trace.copyView', { n: ids.length }),
    ),
    h('span', { className: 'archd-copy-status', role: 'status' }, status === 'copied' ? t('trace.copied') : ''),
    status === 'manual' ? h(ManualCopy, { text, t, onClose: () => setStatus(null) }) : null,
  )
}

/** Last resort: the block pre-selected in a read-only field, for the human to copy by hand. */
function ManualCopy({ text, t, onClose }) {
  const area = useRef(null)
  useEffect(() => {
    area.current?.focus({ preventScroll: true })
    area.current?.select()
  }, [])
  return h(
    'div',
    { className: 'archd-copy-manual', role: 'group', 'aria-label': t('trace.copyManual') },
    h('div', { className: 'archd-note' }, h('span', null, t('trace.copyManual')), h(CloseButton, { t, onClick: onClose })),
    h('textarea', {
      ref: area,
      readOnly: true,
      value: text,
      rows: Math.min(6, text.trimEnd().split('\n').length),
      'aria-label': t('trace.copyManual'),
      onKeyDown: (event) => {
        if (event.key !== 'Escape') return
        event.stopPropagation()
        onClose()
      },
    }),
  )
}
