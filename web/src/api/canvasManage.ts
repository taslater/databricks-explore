// Saved canvases beyond save and open: the detailed list, rename, delete (to the server's trash) and restore (contracts/api.md, "Canvases").
import { ApiError } from './client'

/** One saved canvas in the switcher: its name and when its file was last written (UTC, ISO 8601). */
export interface CanvasListing {
  name: string
  modified: string
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const init: RequestInit = { method }
  if (body !== undefined) {
    init.headers = { 'Content-Type': 'application/json' }
    init.body = JSON.stringify(body)
  }
  const res = await fetch(path, init)
  const text = await res.text()
  let data: Record<string, unknown> = {}
  try {
    const parsed: unknown = text ? JSON.parse(text) : null
    if (parsed !== null && typeof parsed === 'object') data = parsed as Record<string, unknown>
  } catch {
    // A body that is not JSON: the status line below says what happened.
  }
  if (!res.ok) throw new ApiError(res.status, typeof data.error === 'string' ? data.error : `HTTP ${res.status}`)
  return data as T
}

/** Every saved canvas with its last-modified time. */
export async function listCanvasDetails(): Promise<CanvasListing[]> {
  const res = await fetch('/api/canvases?detail=1')
  if (!res.ok) throw new ApiError(res.status, `HTTP ${res.status}`)
  return (await res.json()) as CanvasListing[]
}

/** Renames a saved canvas (the name inside the file too). Answers the new name and its revision. */
export const renameCanvas = (name: string, newName: string) =>
  call<{ renamed: string; revision: number }>('POST', `/api/canvases/${encodeURIComponent(name)}/rename`, { new_name: newName })

/** Deletes a saved canvas into the server's trash. `trash` is what restoreCanvas needs to undo it. */
export const deleteCanvas = (name: string) => call<{ deleted: string; trash: string }>('DELETE', `/api/canvases/${encodeURIComponent(name)}`)

/** Puts a deleted canvas back. Fails when its name has been taken again. */
export const restoreCanvas = (trash: string) => call<{ restored: string; revision: number }>('POST', '/api/canvases/restore', { trash })
