// The SQL editor of the Focus tab: the canvas editor's language support, plus the step marks and hover previews.
import { useEffect, useMemo, useRef, type MutableRefObject } from 'react'
import { createRoot } from 'react-dom/client'
import CodeMirror from '@uiw/react-codemirror'
import { sql as sqlLanguage, type SQLConfig } from '@codemirror/lang-sql'
import { Prec } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { useQueryClient } from '@tanstack/react-query'
import type { SqlStep } from '../api/types'
import { cmTheme } from '../canvas/editor/cmTheme'
import { focusFromBlank } from '../canvas/editor/focus'
import { windowRefCompletion } from '../canvas/linking/completion'
import { remoteNameSource } from '../canvas/linking/remoteNames'
import { useSqlNamespace } from '../canvas/useSqlNamespace'
import { useUiStore } from '../store/uiStore'
import { useTheme } from '../theme'
import { setMarks, stepMarks, type MarkInput } from './stepMarks'
import { StepPeek } from './stepParts'

interface Props {
  docId: string
  value: string
  onChange: (sql: string) => void
  /** Finds a step, table or window by id, for the hover preview. */
  find: (id: string) => SqlStep | null
  marks: MarkInput
  /** The text the marks were read from. They are drawn only over this text. */
  marksFor: string
  onCursor: (pos: number) => void
  onPick: (id: string) => void
  onRunStep: () => void
  onRunAll: () => void
  viewRef: MutableRefObject<EditorView | null>
}

export function FocusEditor(props: Props) {
  const { docId, value, onChange, marks, marksFor, viewRef } = props
  // The extensions are built once and call whatever the latest render set here.
  const latest = useRef(props)
  latest.current = props
  const namespace = useSqlNamespace()
  const qc = useQueryClient()
  const profile = useUiStore((s) => s.connectedProfile)
  const { theme } = useTheme()

  const own = useMemo(
    () => [
      Prec.highest(
        keymap.of([
          { key: 'Mod-Enter', run: () => (latest.current.onRunStep(), true) },
          { key: 'Shift-Mod-Enter', run: () => (latest.current.onRunAll(), true) },
        ]),
      ),
      EditorView.updateListener.of((u) => {
        if (u.selectionSet && !u.docChanged) latest.current.onCursor(u.state.selection.main.head)
      }),
      stepMarks(
        (id) => latest.current.onPick(id),
        (id, into) => {
          const step = latest.current.find(id)
          if (!step) return null
          const root = createRoot(into)
          root.render(<StepPeek docId={latest.current.docId} step={step} />)
          return () => window.setTimeout(() => root.unmount(), 0) // not while React may be rendering
        },
      ),
    ],
    [],
  )
  const extensions = useMemo(() => {
    const config: SQLConfig = { schema: namespace }
    return [sqlLanguage(config), windowRefCompletion('', config, remoteNameSource(qc, profile)), cmTheme(theme === 'dark'), own]
  }, [namespace, qc, profile, theme, own])

  const drawMarks = () => {
    const view = viewRef.current
    if (view && view.state.doc.toString() === marksFor) view.dispatch({ effects: setMarks.of(marks) })
  }
  useEffect(drawMarks, [marks, marksFor, extensions, value, viewRef])

  return (
    <div className="qw-editor fx-editor" onMouseDown={(e) => focusFromBlank(e, viewRef.current)}>
      <CodeMirror
        // A new editor per script, so undo never crosses from one to another.
        key={docId}
        className="qw-cm"
        value={value}
        extensions={extensions}
        onChange={onChange}
        onCreateEditor={(view) => {
          viewRef.current = view
          drawMarks()
        }}
        height="100%"
        theme="none"
        placeholder="Paste a query with CTEs, or a whole script. Hover a CTE's name to see its rows."
      />
    </div>
  )
}
