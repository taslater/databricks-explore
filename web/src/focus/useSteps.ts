// The steps of the script on show, read again a moment after the typing stops.
import { useCallback, useEffect, useRef, useState } from 'react'
import * as api from '../api/client'
import type { SqlSteps } from '../api/types'
import { windowsFor } from './model'

const EMPTY: SqlSteps = { steps: [], tables: [], marks: [], error: null }
const PAUSE_MS = 250

export interface StepsState {
  data: SqlSteps
  /** The text `data` was read from. Positions only fit this text. */
  sql: string
  /** What is wrong with the text as it is now. `data` then still holds the last steps that could be read. */
  error: string | null
}

const readable = (sql: string) => sql.trim() !== ''

export function useSteps(docId: string, sql: string): StepsState & { readNow: () => Promise<StepsState | null> } {
  const [state, setState] = useState<StepsState & { docId: string }>({ data: EMPTY, sql: '', error: null, docId })
  const latest = useRef({ docId, sql })
  latest.current = { docId, sql }

  const read = useCallback(async (id: string, text: string): Promise<StepsState | null> => {
    let next: StepsState
    try {
      const data = readable(text) ? await api.sqlSteps({ sql: text, windows: windowsFor(text) }) : EMPTY
      next = { data, sql: text, error: data.error }
    } catch (e) {
      next = { data: EMPTY, sql: text, error: e instanceof Error ? e.message : String(e) }
    }
    if (latest.current.docId !== id || latest.current.sql !== text) return null // typed on meanwhile
    setState((old) => (next.error !== null && old.docId === id && old.data.steps.length > 0 ? { ...old, error: next.error } : { ...next, docId: id }))
    return next
  }, [])

  const firstRead = useRef(true)
  useEffect(() => {
    // Opening a script reads it at once; typing waits for a pause.
    const timer = window.setTimeout(() => void read(docId, sql), firstRead.current ? 0 : PAUSE_MS)
    firstRead.current = false
    return () => window.clearTimeout(timer)
  }, [docId, sql, read])

  const readNow = useCallback(() => read(latest.current.docId, latest.current.sql), [read])
  // Another document's steps never show: its ids and positions mean nothing here.
  const shown = state.docId === docId ? state : { data: EMPTY, sql: '', error: null }
  return { data: shown.data, sql: shown.sql, error: shown.error, readNow }
}
