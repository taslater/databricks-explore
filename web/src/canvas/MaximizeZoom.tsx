import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import { useCanvasStore } from '../store/canvasStore'
import { usePersistStore } from './persistence/persistStore'
import { DEFAULT_ZOOM, maximizedViewport, stepZoom, wheelZoom, zoomLabel, type Viewport } from './zoom'

/** Height reserved under a maximized window for the zoom bar, in screen pixels. */
export const ZOOM_BAR_HEIGHT = 36

function setZoom(zoom: number) {
  useCanvasStore.getState().setViewport(maximizedViewport(zoom))
}

/**
 * Maximizing resets the view to 100% (the window's frame follows the viewport, so zooming while maximized resizes
 * the frame's layout space and scales its text). Restoring puts back the viewport from before, unless another canvas
 * was opened in between. Zoom keys and Ctrl/Cmd + wheel work while maximized, because React Flow's own zoom is off then.
 */
export function useMaximizeZoom(maximized: boolean, stage: RefObject<HTMLElement | null>) {
  const before = useRef<{ viewport: Viewport; openSeq: number } | null>(null)
  const was = useRef(false)

  // A layout effect, so the first maximized frame is already at 100% and never paints at the old zoom.
  useLayoutEffect(() => {
    if (maximized === was.current) return
    was.current = maximized
    const store = useCanvasStore.getState()
    const openSeq = usePersistStore.getState().openSeq
    if (maximized) {
      before.current = { viewport: store.viewport, openSeq }
      store.setViewport(maximizedViewport())
    } else if (before.current) {
      if (before.current.openSeq === openSeq) store.setViewport(before.current.viewport)
      before.current = null
    }
  }, [maximized])

  useEffect(() => {
    const el = stage.current
    if (!maximized || !el) return
    const current = () => useCanvasStore.getState().viewport.zoom
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      setZoom(wheelZoom(current(), e.deltaY))
    }
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return
      if (e.key === '+' || e.key === '=') setZoom(stepZoom(current(), 1))
      else if (e.key === '-' || e.key === '_') setZoom(stepZoom(current(), -1))
      else if (e.key === '0') setZoom(DEFAULT_ZOOM)
      else return
      e.preventDefault()
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    window.addEventListener('keydown', onKey)
    return () => {
      el.removeEventListener('wheel', onWheel)
      window.removeEventListener('keydown', onKey)
    }
  }, [maximized, stage])
}

/** Zoom out, the percentage (click for 100%) and zoom in, shown while a window is maximized. */
export function MaximizedZoomBar() {
  const zoom = useCanvasStore((s) => s.viewport.zoom)
  const atMin = stepZoom(zoom, -1) === zoom
  const atMax = stepZoom(zoom, 1) === zoom
  return (
    <div className="max-zoom-bar" role="group" aria-label="Zoom">
      <button onClick={() => setZoom(stepZoom(zoom, -1))} disabled={atMin} aria-label="Zoom out" title="Zoom out (Ctrl/Cmd + minus)">
        −
      </button>
      <button
        onClick={() => setZoom(DEFAULT_ZOOM)}
        aria-label="Reset zoom to 100%"
        title="Reset to 100% (Ctrl/Cmd + 0)"
        className="max-zoom-pct"
      >
        {zoomLabel(zoom)}
      </button>
      <button onClick={() => setZoom(stepZoom(zoom, 1))} disabled={atMax} aria-label="Zoom in" title="Zoom in (Ctrl/Cmd + plus)">
        +
      </button>
    </div>
  )
}
