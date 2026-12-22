// The Focus tab (experimental): one script on the left, the rows of each of its steps on the right.
import { useEffect, useMemo, useRef, useState } from 'react'
import { Group, Panel, Separator } from 'react-resizable-panels'
import type { EditorView } from '@codemirror/view'
import type { SqlStep } from '../api/types'
import { openSqlInCanvas } from '../ask/canvasAction'
import { useCanvasStore } from '../store/canvasStore'
import { useUiStore } from '../store/uiStore'
import example from './example.sql?raw'
import { FocusEditor } from './FocusEditor'
import { activeDoc, useFocusStore, type FocusDoc } from './focusStore'
import { runSteps, tableSteps, viewOf } from './model'
import { followValue, stepAt } from './sampleSql'
import { busyCount, useSampleStore } from './sampleStore'
import type { Badge, MarkInput } from './stepMarks'
import { StepCards } from './StepCards'
import { StepPanel } from './StepPanel'
import { stateText } from './stepParts'
import { useSteps } from './useSteps'
import './focus.css'

const MODES = [
  { id: 'all', label: 'All steps' },
  { id: 'step', label: 'One step' },
] as const

export function FocusView() {
  const doc = useFocusStore(activeDoc)
  const mode = useFocusStore((s) => s.mode)
  const setMode = useFocusStore((s) => s.setMode)
  const setSql = useFocusStore((s) => s.setSql)
  const select = useFocusStore((s) => s.select)
  const setFollow = useFocusStore((s) => s.setFollow)
  const follow = useFocusStore((s) => s.follow[doc.id] ?? null)
  const picked = useFocusStore((s) => s.selected[doc.id] ?? null)
  const pickerCollapsed = useUiStore((s) => s.pickerCollapsed)
  const profile = useUiStore((s) => s.connectedProfile)
  const warehouse = useUiStore((s) => s.warehouseId)
  const jobs = useSampleStore((s) => s.jobs)
  const last = useSampleStore((s) => s.last)
  const running = useSampleStore(busyCount)
  const viewRef = useRef<EditorView | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  const { data, sql: stepsFor, error, readNow } = useSteps(doc.id, doc.sql)
  const tables = useMemo(() => tableSteps(data), [data])
  const byId = useMemo(() => new Map([...data.steps, ...tables].map((s) => [s.id, s])), [data, tables])
  // With nothing picked, the last statement's result is the one to look at.
  const current = (picked && byId.get(picked)) || data.steps[data.steps.length - 1] || null
  const canRun = profile !== null && warehouse !== null

  useEffect(() => setMessage(null), [doc.id, doc.sql])

  const marks = useMemo<MarkInput>(() => {
    const badges: Record<string, Badge> = {}
    for (const s of data.steps) {
      const v = viewOf(doc, s, follow, profile, jobs, last)
      if (!s.sql || !(v.job || v.result)) continue
      const value = s.kind === 'variable' && v.job?.state === 'done' ? (v.result?.rows[0]?.[0] ?? 'NULL') : null
      badges[s.id] = value === null ? stateText(s, v) : { text: value.length > 40 ? `${value.slice(0, 40)}…` : value, tone: '' }
    }
    return {
      steps: data.steps,
      names: [...data.steps.map((s) => ({ from: s.name_from, to: s.name_to, id: s.id })), ...data.marks],
      badges,
      activeId: current?.id ?? null,
    }
  }, [data, doc, follow, profile, jobs, last, current])

  /** Reads the text as it is now and runs what `pick` chooses from its steps. */
  async function run(pick: (steps: SqlStep[], all: Map<string, SqlStep>) => SqlStep[], force: boolean) {
    if (!canRun) return setMessage(profile === null ? 'Connect to a profile first.' : 'Pick a SQL warehouse first.')
    const now = await readNow()
    if (!now) return
    if (now.error) return setMessage(`${now.error}. Nothing was run.`)
    const all = new Map([...now.data.steps, ...tableSteps(now.data)].map((s) => [s.id, s]))
    const targets = pick(now.data.steps, all).filter((s) => s.sql !== null)
    if (targets.length === 0) return setMessage('There is nothing to run here.')
    // Nothing changed since the last run: running again means fresh rows.
    if (runSteps(doc.id, targets) === 0 && !force) runSteps(doc.id, targets, { force: true })
    setMessage(null)
  }
  const runAll = () => run((steps) => steps, false)
  const runOne = () =>
    run((steps, all) => {
      const at = viewRef.current?.hasFocus ? stepAt(steps, viewRef.current.state.selection.main.head) : null
      const step = at ?? (current && all.get(current.id))
      return step ? [step] : []
    }, false)

  /** Marks a step and brings its SQL into view. */
  function show(id: string) {
    select(doc.id, id)
    const step = byId.get(id)
    const view = viewRef.current
    if (step && step.from >= 0 && view && view.state.doc.toString() === stepsFor) {
      view.dispatch({ selection: { anchor: step.name_from }, scrollIntoView: true })
      select(doc.id, id) // the cursor may sit in a smaller step; the one asked for wins
    }
  }
  function openStep(id: string) {
    show(id)
    setMode('step')
  }
  function startFollow(column: string, type: string, value: string | null) {
    setFollow(doc.id, followValue(column, type, value))
    void run((steps) => steps, true)
  }

  const inputs = current ? current.inputs.flatMap((i) => byId.get(i.id) ?? []) : []
  const isBlank = doc.sql.trim() === ''

  return (
    <div className={`focus-view${pickerCollapsed ? ' with-picker-toggle' : ''}`}>
      <div className="fx-toolbar" data-surface="base">
        <DocPicker doc={doc} />
        <span className="fx-sep" />
        <button className="primary" onClick={() => void runAll()} disabled={isBlank || !canRun} title="Sample every step that changed; when none did, sample them all again (Shift+Cmd/Ctrl+Enter)">
          Run all
        </button>
        <button onClick={() => void runOne()} disabled={isBlank || !canRun} title="Sample the step at the cursor (Cmd/Ctrl+Enter)">
          Run step
        </button>
        {running > 0 && <button onClick={() => useSampleStore.getState().cancel()}>Stop</button>}
        <CountToggle />
        <span className={`hint fx-ellipsis${message || error ? ' warn' : ''}`} role="status">
          {message ?? error ?? (running > 0 ? `${running} running` : !canRun ? 'Pick a profile and a SQL warehouse to run.' : '')}
        </span>
        <span className="spacer" />
        <CanvasButton doc={doc} />
        <div className="segmented" role="group" aria-label="Steps shown">
          {MODES.map((m) => (
            <button key={m.id} aria-pressed={mode === m.id} className={mode === m.id ? 'active' : undefined} onClick={() => setMode(m.id)}>
              {m.label}
            </button>
          ))}
        </div>
      </div>
      {follow && (
        <div className="fx-follow" role="status">
          <span>
            Following <code>{follow.predicate}</code> through every step that has {follow.column}
          </span>
          <button onClick={() => setFollow(doc.id, null)}>Stop following</button>
        </div>
      )}
      <Group orientation="horizontal" className="fx-split">
        <Panel id="focus-editor" defaultSize="46%" minSize="20%">
          <FocusEditor
            docId={doc.id}
            value={doc.sql}
            onChange={(sql) => setSql(doc.id, sql)}
            find={(id) => byId.get(id) ?? null}
            marks={marks}
            marksFor={stepsFor}
            onCursor={(pos) => {
              if (stepsFor !== doc.sql) return
              const at = stepAt(data.steps, pos)
              if (at) select(doc.id, at.id)
            }}
            onPick={openStep}
            onRunStep={() => void runOne()}
            onRunAll={() => void runAll()}
            viewRef={viewRef}
          />
        </Panel>
        <Separator className="resize-handle" />
        <Panel id="focus-steps" minSize="25%">
          {isBlank ? (
            <EmptyState docId={doc.id} demo={profile === 'demo'} />
          ) : mode === 'all' || !current ? (
            <StepCards docId={doc.id} steps={data.steps} selectedId={current?.id ?? null} onSelect={show} onOpen={openStep} onFollow={startFollow} />
          ) : (
            <StepPanel
              docId={doc.id}
              step={current}
              steps={data.steps}
              inputs={inputs}
              canRun={canRun}
              onSelect={show}
              onRun={(steps) => void run((_, all) => steps.flatMap((s) => all.get(s.id) ?? []), false)}
              onFollow={startFollow}
              onOpenQuery={(sql) => openSqlInCanvas(sql)}
            />
          )}
        </Panel>
      </Group>
    </div>
  )
}

function EmptyState({ docId, demo }: { docId: string; demo: boolean }) {
  const setSql = useFocusStore((s) => s.setSql)
  return (
    <div className="fx-blank">
      <p>
        <strong>See what each part of a query does.</strong>
      </p>
      <p className="hint">
        Paste a query with CTEs, or a script with temp views, temp tables and variables. You can also use Open in Focus on a canvas query window.
      </p>
      <p className="hint">Run all shows 10 rows of every step. Each sample is a SELECT of its own: the script's CREATE, INSERT and MERGE statements are never run.</p>
      {demo && <button onClick={() => setSql(docId, example)}>Load an example</button>}
    </div>
  )
}

function CountToggle() {
  const on = useFocusStore((s) => s.countRows)
  const set = useFocusStore((s) => s.setCountRows)
  return (
    <label className="check fx-check" title="Run also counts all rows of each step. That computes the whole step, where a sample can stop early.">
      <input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} />
      Count rows
    </label>
  )
}

/** Picks, names, adds and deletes the scripts kept in this browser. */
function DocPicker({ doc }: { doc: FocusDoc }) {
  const docs = useFocusStore((s) => s.docs)
  const deleted = useFocusStore((s) => s.deleted)
  const { open, add, rename, remove, undoRemove } = useFocusStore.getState()
  const [naming, setNaming] = useState<string | null>(null)
  const close = (save: boolean) => {
    if (save && naming !== null) rename(doc.id, naming)
    setNaming(null)
  }
  return (
    <>
      {naming !== null ? (
        <input
          autoFocus
          aria-label="Script name"
          value={naming}
          onChange={(e) => setNaming(e.target.value)}
          onFocus={(e) => e.target.select()}
          onBlur={() => close(true)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') close(true)
            if (e.key === 'Escape') close(false)
          }}
        />
      ) : (
        <select aria-label="Script" value={doc.id} onChange={(e) => open(e.target.value)}>
          {docs.map((d) => (
            <option key={d.id} value={d.id}>
              {d.title}
            </option>
          ))}
        </select>
      )}
      <button className="ghost" onClick={() => setNaming(doc.title)}>
        Rename
      </button>
      <button className="ghost" onClick={() => add()}>
        New
      </button>
      <button className="ghost" onClick={() => remove(doc.id)} title="Delete this script (it can be undone)">
        Delete
      </button>
      {deleted && (
        <button className="ghost" onClick={undoRemove}>
          Undo delete of {deleted.doc.title}
        </button>
      )}
    </>
  )
}

/** Back to the canvas: into the window the script came from while it still has the SQL that was copied, or into a new window. */
function CanvasButton({ doc }: { doc: FocusDoc }) {
  const canvas = useCanvasStore((s) => s.canvasName)
  const windows = useCanvasStore((s) => s.windows)
  const setSource = useFocusStore((s) => s.setSource)
  const source = doc.source
  const win = source && source.canvas === canvas ? windows.find((w) => w.id === source.windowId && w.type === 'query') : undefined
  if (source && win && win.sql === source.sql && doc.sql !== source.sql) {
    return (
      <button
        onClick={() => {
          useCanvasStore.getState().setSql(win.id, doc.sql)
          setSource(doc.id, { ...source, title: win.title, sql: doc.sql })
        }}
        title="Replaces the SQL of the canvas window this script was opened from"
      >
        Update {win.title}
      </button>
    )
  }
  return (
    <button disabled={doc.sql.trim() === ''} onClick={() => openSqlInCanvas(doc.sql, doc.title)} title="Copies the script to a new query window">
      Open in Canvas
    </button>
  )
}
