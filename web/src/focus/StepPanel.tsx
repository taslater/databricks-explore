// One step in full: what it reads, a filter and a sort that run on the warehouse, and its rows in the results grid.
import { useEffect, useState, type KeyboardEvent } from 'react'
import type { SqlStep } from '../api/types'
import { CopyButton } from '../canvas/grid/CopyButton'
import { ResultsGrid } from '../canvas/ResultsGrid'
import { useFocusStore } from './focusStore'
import { followLabel, MiniTable } from './MiniTable'
import { useStepView } from './model'
import { LIMITS, sampleSql } from './sampleSql'
import { Failure, hasFailed, KIND_LABEL, StateBadge } from './stepParts'

interface Props {
  docId: string
  step: SqlStep
  /** Every step of the script. */
  steps: SqlStep[]
  inputs: SqlStep[]
  canRun: boolean
  onSelect: (id: string) => void
  onRun: (steps: SqlStep[]) => void
  onFollow: (column: string, type: string, value: string | null) => void
  onOpenQuery: (sql: string) => void
}

export function StepPanel({ docId, step, steps, inputs, canRun, onSelect, onRun, onFollow, onOpenQuery }: Props) {
  const v = useStepView(docId, step)
  const setStep = useFocusStore((s) => s.setStep)
  const [showInputs, setShowInputs] = useState(true)
  const [showSql, setShowSql] = useState(false)
  const sql = step.sql ? sampleSql(step.sql, v.settings, v.follow) : null

  return (
    <section className="fx-panel" aria-label={`Step ${step.name}`} data-surface="raised">
      <div className="fx-card-head">
        <strong className="fx-ellipsis">{step.name}</strong>
        <span className="hint">{KIND_LABEL[step.kind]}</span>
        <StateBadge step={step} view={v} />
        <span className="spacer" />
        {inputs.length > 0 && (
          <button className="ghost" aria-pressed={showInputs} onClick={() => setShowInputs(!showInputs)} title="What this step reads, above what it makes of it">
            Inputs
          </button>
        )}
        {sql && (
          <button className="ghost" aria-pressed={showSql} onClick={() => setShowSql(!showSql)} title="The statement this sample runs">
            SQL
          </button>
        )}
      </div>
      {step.blocked && <p className="hint fx-note">{step.blocked}</p>}
      {step.note && <p className="fx-note warn">{step.note}</p>}

      {showInputs && inputs.length > 0 && (
        <div className="fx-inputs">
          {inputs.map((s) => (
            <InputTable key={s.id} docId={docId} step={s} canRun={canRun} onSelect={onSelect} onRun={() => onRun([s])} onFollow={onFollow} follow={v.follow?.column ?? null} />
          ))}
        </div>
      )}

      {step.sql && (
        <form
          className="fx-controls"
          onSubmit={(e) => {
            e.preventDefault()
            onRun([step])
          }}
        >
          <Clause key={`${docId}/${step.id}/where`} label="WHERE" value={v.settings.where} onChange={(where) => setStep(docId, step.id, { where })} />
          <Clause key={`${docId}/${step.id}/order`} label="ORDER BY" value={v.settings.orderBy} onChange={(orderBy) => setStep(docId, step.id, { orderBy })} />
          <label className="fx-clause fx-limit">
            <span>LIMIT</span>
            <select value={v.settings.limit} onChange={(e) => setStep(docId, step.id, { limit: Number(e.target.value) })}>
              {LIMITS.map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
          <button type="submit" disabled={!canRun || v.busy}>
            Run
          </button>
        </form>
      )}
      {showSql && sql && (
        <div className="fx-sql">
          <pre tabIndex={0} aria-label="Sample SQL">{sql}</pre>
          <CopyButton text={sql} />
        </div>
      )}

      <div className={`fx-rows${v.stale ? ' stale' : ''}`}>
        {hasFailed(v) ? (
          <Failure docId={docId} step={step} steps={steps} view={v} />
        ) : v.result ? (
          <ResultsGrid
            result={v.result}
            sourceSql={step.sql}
            onOpenQuery={onOpenQuery}
            cellActions={(column, type, value) => [{ kind: 'action', label: followLabel(column, value), run: () => onFollow(column, type, value) }]}
          />
        ) : (
          step.sql && <p className="hint fx-note">{v.busy ? 'Waiting for rows.' : 'Run this step to see its rows.'}</p>
        )}
      </div>
    </section>
  )
}

/** A clause's text. It applies when the person presses Enter or leaves the field, so a half-typed filter is never sent. */
function Clause({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const [text, setText] = useState(value)
  useEffect(() => setText(value), [value])
  const commit = () => text !== value && onChange(text)
  return (
    <label className="fx-clause">
      <span>{label}</span>
      <input
        value={text}
        spellCheck={false}
        placeholder={label === 'WHERE' ? 'no filter' : 'no sort'}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e: KeyboardEvent) => e.key === 'Enter' && commit()}
      />
    </label>
  )
}

function InputTable({ docId, step, canRun, follow, onSelect, onRun, onFollow }: Pick<Props, 'docId' | 'step' | 'canRun' | 'onSelect' | 'onFollow'> & { follow: string | null; onRun: () => void }) {
  const v = useStepView(docId, step)
  return (
    <div className={`fx-input${v.stale ? ' stale' : ''}`}>
      <div className="fx-card-head">
        <button className="ghost fx-card-name" onClick={() => onSelect(step.id)} title={`Open ${step.name}`}>
          {step.kind === 'table' ? step.name.split('.').pop() : step.name}
        </button>
        <span className="hint">{KIND_LABEL[step.kind]}</span>
        <StateBadge step={step} view={v} />
        {step.sql && (!v.result || v.stale) && !v.busy && (
          <button className="fx-open" onClick={onRun} disabled={!canRun} aria-label={`Run ${step.name}`}>
            Run
          </button>
        )}
      </div>
      {v.job?.state === 'failed' && <p className="error fx-note">{v.job.error}</p>}
      {v.result && (
        <div className="fx-scroll" tabIndex={0} role="group" aria-label={`Rows of ${step.name}`}>
          <MiniTable result={v.result} label={step.name} maxRows={5} follow={follow} onFollow={onFollow} />
        </div>
      )}
    </div>
  )
}
