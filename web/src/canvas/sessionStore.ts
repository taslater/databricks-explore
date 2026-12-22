// The SQL session of each canvas. Statements of one canvas share a session on a warehouse, so a variable, a temporary
// view or USE in one window holds in the others, as in a notebook. A canvas gets a session when it first runs a statement
// that needs one (sessionSql.ts); until then its statements go out on their own. Ids are kept in localStorage, since the
// session outlives a page reload and a restart of the app.
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import * as api from '../api/client'
import { useUiStore } from '../store/uiStore'
import { needsSession } from './sessionSql'

interface SessionState {
  /** Session id by profile, warehouse and canvas (`keyOf`). */
  ids: Record<string, string>
  /** The open canvas. '' while it has no name. canvasStore keeps it current. Not persisted. */
  canvas: string
  /** Set when a session could not be opened and a statement ran without one. Not persisted. */
  warning: string | null
}

export const useSessionStore = create<SessionState>()(
  persist((): SessionState => ({ ids: {}, canvas: '', warning: null }), {
    name: 'explorer-sql-sessions',
    partialize: (s) => ({ ids: s.ids }) as SessionState,
  }),
)

const keyOf = (profile: string, warehouse: string, canvas: string) => JSON.stringify([profile, warehouse, canvas])
const canvasOf = (key: string) => (JSON.parse(key) as string[])[2]

/** Sessions being opened, so windows that start together share one. */
const opening = new Map<string, Promise<string | null>>()

function currentKey(canvas: string): string | null {
  const { connectedProfile, warehouseId } = useUiStore.getState()
  return connectedProfile === null || warehouseId === null ? null : keyOf(connectedProfile, warehouseId, canvas)
}

/**
 * The session to run `sql` in, or null to run it on its own. Opens one when the statement needs it. When that fails the
 * statement runs without, and `warning` says so.
 */
export function sessionFor(sql: string): string | null | Promise<string | null> {
  const key = currentKey(useSessionStore.getState().canvas)
  if (key === null) return null
  const known = useSessionStore.getState().ids[key]
  if (known !== undefined) return known
  const pending = opening.get(key)
  if (pending !== undefined) return pending
  if (!needsSession(sql)) return null
  const open = api
    .openSqlSession()
    .then(
      ({ session_id }) => {
        useSessionStore.setState((s) => ({ ids: { ...s.ids, [key]: session_id }, warning: null }))
        return session_id
      },
      (e: unknown) => {
        const why = e instanceof Error ? e.message : String(e)
        useSessionStore.setState({ warning: `No SQL session: variables, temporary objects, USE and SET do not carry over to the next statement. ${why}` })
        return null
      },
    )
    .finally(() => opening.delete(key))
  opening.set(key, open)
  return open
}

function drop(gone: (key: string, id: string) => boolean): string[] {
  const all = Object.entries(useSessionStore.getState().ids)
  const dropped = all.filter(([k, id]) => gone(k, id))
  if (dropped.length > 0) useSessionStore.setState({ ids: Object.fromEntries(all.filter(([k, id]) => !gone(k, id))) })
  return dropped.map(([, id]) => id)
}

/** The warehouse says this session is gone. The canvas's next statement that needs one opens another. */
export function sessionLost(id: string): void {
  drop((_, known) => known === id)
}

/** Ends the open canvas's session on the selected warehouse, with its variables and temporary objects. */
export function resetSession(): void {
  const key = currentKey(useSessionStore.getState().canvas)
  useSessionStore.setState({ warning: null })
  for (const id of drop((k) => k === key)) api.closeSqlSession(id).catch(() => undefined) // left alone, it expires
}

/** Another canvas was opened. An unnamed one that was left is gone for good, so its sessions are forgotten. */
export function sessionCanvasOpened(name: string | null): void {
  const from = useSessionStore.getState().canvas
  const to = name ?? ''
  if (from === to) return
  if (from === '') sessionCanvasDeleted('')
  useSessionStore.setState({ canvas: to, warning: null })
}

/** The open canvas got a name or another one (Save as, rename): its sessions go with it. */
export function sessionCanvasNamed(name: string | null): void {
  const { canvas } = useSessionStore.getState()
  const to = name ?? ''
  sessionCanvasRenamed(canvas, to)
  useSessionStore.setState({ canvas: to })
}

/** A saved canvas was renamed. */
export function sessionCanvasRenamed(from: string, to: string): void {
  if (from === to) return
  const { ids } = useSessionStore.getState()
  const moved = Object.entries(ids).filter(([k]) => canvasOf(k) === from)
  if (moved.length === 0) return
  const next = Object.fromEntries(Object.entries(ids).filter(([k]) => canvasOf(k) !== from))
  for (const [k, id] of moved) {
    const [profile, warehouse] = JSON.parse(k) as string[]
    next[keyOf(profile, warehouse, to)] = id
  }
  useSessionStore.setState({ ids: next })
}

/** A canvas was deleted. Its name can be used again, and a new canvas must not find the old one's session. */
export function sessionCanvasDeleted(name: string): void {
  drop((k) => canvasOf(k) === name)
}

/** True when the open canvas has a session on the selected warehouse. */
export function useHasSession(): boolean {
  const profile = useUiStore((s) => s.connectedProfile)
  const warehouse = useUiStore((s) => s.warehouseId)
  return useSessionStore((s) => profile !== null && warehouse !== null && keyOf(profile, warehouse, s.canvas) in s.ids)
}
