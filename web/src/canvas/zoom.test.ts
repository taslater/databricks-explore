import { describe, expect, it } from 'vitest'
import { FIT_MAX_ZOOM, FIT_MIN_ZOOM, fitViewport } from './fitView'
import { maximizedFrame } from './maximize'
import { clampViewport, clampZoom, DEFAULT_ZOOM, MAX_ZOOM, maximizedViewport, MIN_ZOOM, stepZoom, wheelZoom, zoomLabel } from './zoom'

describe('limits', () => {
  it('clamps to the range', () => {
    expect(clampZoom(0.01)).toBe(MIN_ZOOM)
    expect(clampZoom(50)).toBe(MAX_ZOOM)
    expect(clampZoom(1)).toBe(1)
    expect(clampZoom(NaN)).toBe(DEFAULT_ZOOM)
  })
  it('steps stop at the limits', () => {
    let z = 1
    for (let i = 0; i < 40; i++) z = stepZoom(z, -1)
    expect(z).toBe(MIN_ZOOM)
    for (let i = 0; i < 40; i++) z = stepZoom(z, 1)
    expect(z).toBe(MAX_ZOOM)
  })
  it('one step in and one out returns to 100%', () => {
    expect(stepZoom(stepZoom(1, 1), -1)).toBe(1)
  })
  it('the wheel zooms in on a negative delta and stops at the limits', () => {
    expect(wheelZoom(1, -100)).toBeGreaterThan(1)
    expect(wheelZoom(1, 100)).toBeLessThan(1)
    expect(wheelZoom(1.9, -10000)).toBe(MAX_ZOOM)
    expect(wheelZoom(0.3, 10000)).toBe(MIN_ZOOM)
  })
  it('a saved viewport outside the range is brought inside, in place otherwise', () => {
    expect(clampViewport({ x: 5, y: 6, zoom: 0.05 })).toEqual({ x: 5, y: 6, zoom: MIN_ZOOM })
    const ok = { x: 1, y: 2, zoom: 0.5 }
    expect(clampViewport(ok)).toBe(ok)
  })
  it('fit-view uses the same lower limit and never zooms in past 100%', () => {
    expect(FIT_MIN_ZOOM).toBe(MIN_ZOOM)
    expect(FIT_MAX_ZOOM).toBeLessThanOrEqual(MAX_ZOOM)
    const huge = fitViewport({ x: 0, y: 0, w: 100000, h: 100000 }, { width: 1000, height: 800 }, { top: 0, right: 0, bottom: 0, left: 0 })
    expect(huge.zoom).toBe(MIN_ZOOM)
  })
})

describe('maximized', () => {
  it('opens at 100% whatever the canvas zoom was', () => {
    expect(maximizedViewport()).toEqual({ x: 0, y: 0, zoom: 1 })
  })
  it('the frame is the visible canvas at every zoom, so its screen size does not change', () => {
    const box = { width: 1000, height: 600 }
    const insets = { top: 8, right: 8, bottom: 40, left: 8 }
    for (const zoom of [MIN_ZOOM, 0.5, 1, 1.5, MAX_ZOOM]) {
      const vp = maximizedViewport(zoom)
      const f = maximizedFrame(vp, box, insets)
      expect(f.size.w * zoom).toBeCloseTo(984)
      expect(f.size.h * zoom).toBeCloseTo(552)
      expect(f.position.x * zoom + vp.x).toBeCloseTo(8)
      expect(f.position.y * zoom + vp.y).toBeCloseTo(8)
    }
  })
  it('at 100% the window is laid out in the same pixels it shows in', () => {
    const f = maximizedFrame(maximizedViewport(), { width: 1000, height: 600 }, { top: 8, right: 8, bottom: 8, left: 8 })
    expect(f.size).toEqual({ w: 984, h: 584 })
  })
  it('labels', () => {
    expect(zoomLabel(1.25)).toBe('125%')
  })
})

describe('saving while maximized', () => {
  it('stores the viewport from before maximizing, and clears it when another canvas loads', async () => {
    const { persistedViewport, useCanvasStore } = await import('../store/canvasStore')
    const { buildFile } = await import('./persistence/useCanvasPersistence')
    const s = useCanvasStore.getState()
    s.setViewport({ x: 30, y: 40, zoom: 0.4 })
    expect(persistedViewport(useCanvasStore.getState())).toEqual({ x: 30, y: 40, zoom: 0.4 })
    s.setViewportBeforeMaximize({ x: 30, y: 40, zoom: 0.4 })
    s.setViewport(maximizedViewport())
    expect(persistedViewport(useCanvasStore.getState())).toEqual({ x: 30, y: 40, zoom: 0.4 })
    expect(buildFile('t', null).file.viewport).toEqual({ x: 30, y: 40, zoom: 0.4 })
    s.loadState({ canvasName: null, viewport: { x: 1, y: 2, zoom: 1 }, windows: [] })
    expect(useCanvasStore.getState().viewportBeforeMaximize).toBeNull()
    expect(persistedViewport(useCanvasStore.getState())).toEqual({ x: 1, y: 2, zoom: 1 })
  })
})
