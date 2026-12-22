// The scripts open in the Focus tab and how each step is sampled. Saved in localStorage; sampled rows never are (see sampleStore.ts).
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { DEFAULT_SETTINGS, type Follow, type StepSettings } from './sampleSql'

/** The canvas query window a script was copied from. */
export interface WindowSource {
  canvas: string | null
  windowId: string
  title: string
  /** The window's SQL when it was copied. */
  sql: string
}

export interface FocusDoc {
  id: string
  title: string
  sql: string
  source: WindowSource | null
  settings: Record<string, StepSettings>
}

export type FocusMode = 'all' | 'step'

interface FocusState {
  docs: FocusDoc[]
  activeId: string
  mode: FocusMode
  /** Count every step's rows when it is sampled. */
  countRows: boolean
  /** Selected step by document. Not saved. */
  selected: Record<string, string | null>
  /** Followed value by document. Not saved. */
  follow: Record<string, Follow | null>
  /** The script deleted last, for Undo. Not saved. */
  deleted: { doc: FocusDoc; index: number } | null
  setMode: (mode: FocusMode) => void
  setCountRows: (on: boolean) => void
  open: (id: string) => void
  /** Adds a script and shows it. Returns its id. */
  add: (sql?: string, title?: string, source?: WindowSource | null) => string
  /** Shows a canvas window's SQL. A script already copied from it is reused unless it was edited here, so no edit is lost. */
  openWindow: (source: WindowSource) => string
  rename: (id: string, title: string) => void
  remove: (id: string) => void
  undoRemove: () => void
  setSql: (id: string, sql: string) => void
  setSource: (id: string, source: WindowSource) => void
  setStep: (id: string, stepId: string, change: Partial<StepSettings>) => void
  select: (id: string, stepId: string | null) => void
  setFollow: (id: string, follow: Follow | null) => void
}

const newId = () => `f${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

function freeTitle(docs: FocusDoc[], base: string): string {
  const taken = new Set(docs.map((d) => d.title))
  if (!taken.has(base)) return base
  let n = 2
  while (taken.has(`${base} ${n}`)) n++
  return `${base} ${n}`
}

const blank = (docs: FocusDoc[], sql = '', title = 'Untitled', source: WindowSource | null = null): FocusDoc => ({
  id: newId(),
  title: freeTitle(docs, title),
  sql,
  source,
  settings: {},
})

const first = blank([])

export const useFocusStore = create<FocusState>()(
  persist(
    (set, get) => {
      const patch = (id: string, change: (d: FocusDoc) => Partial<FocusDoc>) =>
        set({ docs: get().docs.map((d) => (d.id === id ? { ...d, ...change(d) } : d)) })
      return {
        docs: [first],
        activeId: first.id,
        mode: 'all',
        countRows: false,
        selected: {},
        follow: {},
        deleted: null,
        setMode: (mode) => set({ mode }),
        setCountRows: (countRows) => set({ countRows }),
        open: (activeId) => set({ activeId }),
        add: (sql, title, source) => {
          const doc = blank(get().docs, sql, title, source)
          set({ docs: [...get().docs, doc], activeId: doc.id })
          return doc.id
        },
        openWindow: (source) => {
          const { docs } = get()
          const same = docs.filter((d) => d.source?.windowId === source.windowId && d.source.canvas === source.canvas)
          const reuse = same.find((d) => d.sql === source.sql) ?? same.find((d) => d.sql === d.source?.sql)
          if (reuse) {
            patch(reuse.id, () => ({ sql: source.sql, source }))
            set({ activeId: reuse.id })
            return reuse.id
          }
          // The untouched empty script the tab starts with makes way.
          const doc = blank(docs, source.sql, source.title, source)
          set({ docs: [...docs.filter((d) => d.sql.trim() !== '' || d.source !== null), doc], activeId: doc.id })
          return doc.id
        },
        rename: (id, title) => {
          const name = title.trim()
          if (name) patch(id, () => ({ title: freeTitle(get().docs.filter((d) => d.id !== id), name) }))
        },
        remove: (id) => {
          const { docs, activeId } = get()
          const index = docs.findIndex((d) => d.id === id)
          if (index < 0) return
          const rest = docs.filter((d) => d.id !== id)
          if (rest.length === 0) rest.push(blank([]))
          const doc = docs[index]
          set({
            docs: rest,
            activeId: activeId === id ? rest[Math.min(index, rest.length - 1)].id : activeId,
            deleted: doc.sql.trim() === '' ? null : { doc, index },
          })
        },
        undoRemove: () => {
          const { deleted, docs } = get()
          if (!deleted) return
          const kept = docs.filter((d) => d.sql.trim() !== '' || d.source !== null)
          kept.splice(deleted.index, 0, deleted.doc)
          set({ docs: kept, activeId: deleted.doc.id, deleted: null })
        },
        setSql: (id, sql) => patch(id, () => ({ sql })),
        setSource: (id, source) => patch(id, () => ({ source })),
        setStep: (id, stepId, change) =>
          patch(id, (d) => ({ settings: { ...d.settings, [stepId]: { ...DEFAULT_SETTINGS, ...d.settings[stepId], ...change } } })),
        select: (id, stepId) => {
          if ((get().selected[id] ?? null) !== stepId) set({ selected: { ...get().selected, [id]: stepId } })
        },
        setFollow: (id, follow) => set({ follow: { ...get().follow, [id]: follow } }),
      }
    },
    {
      name: 'explore.focus',
      partialize: (s) => ({ docs: s.docs, activeId: s.activeId, mode: s.mode, countRows: s.countRows }),
    },
  ),
)

/** The script on show. */
export const activeDoc = (s: Pick<FocusState, 'docs' | 'activeId'>): FocusDoc => s.docs.find((d) => d.id === s.activeId) ?? s.docs[0]
