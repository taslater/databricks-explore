// Zoom limits and steps for the Canvas, and the viewport a maximized window uses. Pure, so it is tested without React Flow.

/**
 * The farthest out the Canvas zooms. A default query window (about 520 x 340) is still about 100 x 70 px here, so
 * windows stay recognizable as shapes; at 10% they were specks.
 */
export const MIN_ZOOM = 0.2
/** The farthest in. 12 px editor text is 24 px at 200%, large enough to read from a distance and not absurd. */
export const MAX_ZOOM = 2
/** The scale a maximized window opens at. */
export const DEFAULT_ZOOM = 1
/** What one press of a zoom button multiplies by. */
export const ZOOM_STEP = 1.25

export interface Viewport {
  x: number
  y: number
  zoom: number
}

/** Keeps a zoom inside the limits. Anything that is not a number becomes the default. */
export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return DEFAULT_ZOOM
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom))
}

/** One button press in or out (dir 1 or -1). Rounded so repeated presses do not drift off 100%. */
export function stepZoom(zoom: number, dir: 1 | -1): number {
  return clampZoom(Math.round(zoom * ZOOM_STEP ** dir * 1000) / 1000)
}

/** The zoom after a Ctrl/Cmd + wheel event (or a trackpad pinch, which arrives the same way). */
export function wheelZoom(zoom: number, deltaY: number): number {
  return clampZoom(zoom * Math.exp(-deltaY * 0.0025))
}

/** A saved viewport with its zoom brought inside the limits (older canvases may hold 5%). */
export function clampViewport(vp: Viewport): Viewport {
  const zoom = clampZoom(vp.zoom)
  return zoom === vp.zoom ? vp : { ...vp, zoom }
}

/** The viewport while a window is maximized. The frame follows the viewport, so only the zoom matters. */
export function maximizedViewport(zoom: number = DEFAULT_ZOOM): Viewport {
  return { x: 0, y: 0, zoom: clampZoom(zoom) }
}

/** "125%" for a zoom of 1.25. */
export function zoomLabel(zoom: number): string {
  return `${Math.round(zoom * 100)}%`
}
