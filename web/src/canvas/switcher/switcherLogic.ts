// The logic behind the canvas switcher, as pure functions: ordering, filtering, name checks, "modified" text, and what to open after a delete.
import { toCanvasName } from '../../shared/canvasName'
import type { CanvasListing } from '../../api/canvasManage'

/** From this many canvases on, the switcher shows a filter box. */
export const FILTER_FROM = 7

/** Most recently modified first; equal times and unreadable ones fall back to name order. */
export function sortListings(list: readonly CanvasListing[]): CanvasListing[] {
  const time = (l: CanvasListing) => {
    const t = Date.parse(l.modified)
    return Number.isNaN(t) ? 0 : t
  }
  return [...list].sort((a, b) => time(b) - time(a) || a.name.localeCompare(b.name))
}

/** The canvases whose name contains every word of `query` (case ignored). An empty query keeps all. */
export function filterListings(list: readonly CanvasListing[], query: string): CanvasListing[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return [...list]
  return list.filter((l) => words.every((w) => l.name.toLowerCase().includes(w)))
}

export interface NameCheck {
  /** What the server will store. */
  name: string
  /** Why this cannot be used, or null. */
  error: string | null
  /** The name is the one the canvas has: committing it does nothing. */
  unchanged: boolean
}

/** Checks a typed name for renaming `current`: converts it as the server expects, and refuses an empty, a taken (any case) or a case-only change. */
export function checkRename(typed: string, current: string, all: readonly string[]): NameCheck {
  const name = toCanvasName(typed)
  if (name === '') return { name, error: typed.trim() === '' ? 'Type a name.' : 'Use letters or digits in the name.', unchanged: false }
  if (name === current) return { name, error: null, unchanged: true }
  if (name.toLowerCase() === current.toLowerCase()) return { name, error: 'A name that differs only by case is the same file here. Pick another.', unchanged: false }
  const clash = all.find((n) => n.toLowerCase() === name.toLowerCase() && n !== current)
  if (clash) return { name, error: `A canvas named "${clash}" already exists. Pick another name.`, unchanged: false }
  return { name, error: null, unchanged: false }
}

/** "just now", "5 min ago", "3 h ago", "Yesterday", "4 days ago", else the date. Empty for an unreadable time. */
export function modifiedText(iso: string, now: number = Date.now()): string {
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return ''
  const sec = Math.max(0, Math.round((now - t) / 1000))
  if (sec < 45) return 'just now'
  const min = Math.round(sec / 60)
  if (min < 60) return `${min} min ago`
  const hours = Math.round(min / 60)
  if (hours < 24) return `${hours} h ago`
  const days = Math.round(hours / 24)
  if (days === 1) return 'Yesterday'
  if (days < 7) return `${days} days ago`
  return new Date(t).toISOString().slice(0, 10)
}

/** The canvas to open once `deleted` is gone: the most recently modified of the rest, or null for a blank one. */
export function nextAfterDelete(list: readonly CanvasListing[], deleted: string): string | null {
  return sortListings(list.filter((l) => l.name !== deleted))[0]?.name ?? null
}

/** Moves the highlighted row for an arrow key, wrapping, over `count` rows. -1 is "none yet". */
export function stepRow(current: number, count: number, key: 'ArrowDown' | 'ArrowUp' | 'Home' | 'End'): number {
  if (count === 0) return -1
  if (key === 'Home') return 0
  if (key === 'End') return count - 1
  if (current < 0) return key === 'ArrowDown' ? 0 : count - 1
  return (current + (key === 'ArrowDown' ? 1 : -1) + count) % count
}
