import { useState, useRef, useLayoutEffect } from 'react'
import { readPreference, writePreference } from './preferences.js'
export function useDirection() {
  const [direction, setDirection] = useState(() => {
    const saved = readPreference('architecture-diagrams.direction')
    return ['LeftRight', 'TopBottom'].includes(saved) ? saved : 'TopBottom'
  })
  // Flows follow the shape of the stage (wide: left to right) until the user picks a direction for them.
  const [flowDirection, setFlowDirection] = useState(() => {
    const saved = readPreference('architecture-diagrams.flowDirection')
    return ['LeftRight', 'TopBottom'].includes(saved) ? saved : null
  })
  const area = useRef(null)
  const [areaSize, setAreaSize] = useState({ w: 0, h: 0 })
  useLayoutEffect(() => {
    const el = area.current
    if (!el) return undefined
    const measure = () =>
      setAreaSize((cur) => (cur.w === el.clientWidth && cur.h === el.clientHeight ? cur : { w: el.clientWidth, h: el.clientHeight }))
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const [flow, setFlow] = useState(null) // flow or focus view shown instead of the zoomable diagram
  const autoFlowDirection = areaSize.w > 1.3 * areaSize.h ? 'LeftRight' : 'TopBottom'
  const computeFlowDirection = flowDirection ?? autoFlowDirection
  // Only flows (dynamic views) have their own direction; focus views follow the schemas.
  const layoutDirectionOf = (dynamic) => (dynamic ? computeFlowDirection : direction)
  const flip = (dynamic) => {
    const next = layoutDirectionOf(dynamic) === 'LeftRight' ? 'TopBottom' : 'LeftRight'
    if (dynamic) {
      setFlowDirection(next)
      writePreference('architecture-diagrams.flowDirection', next)
      return
    }
    setDirection(next)
    writePreference('architecture-diagrams.direction', next)
  }
  return { area, flow, setFlow, direction, computeFlowDirection, layoutDirectionOf, flip }
}
