// Every step of the script as a card with a few rows, in the order they are evaluated, beside the SQL.
import { useEffect, useRef } from 'react'
import type { SqlStep } from '../api/types'
import { MiniTable } from './MiniTable'
import { useStepView } from './model'
import { Failure, hasFailed, KIND_LABEL, StateBadge } from './stepParts'

interface Props {
  docId: string
  steps: SqlStep[]
  selectedId: string | null
  /** Marks the step and moves the editor to it. */
  onSelect: (id: string) => void
  /** Shows the step alone, with its full grid. */
  onOpen: (id: string) => void
  onFollow: (column: string, type: string, value: string | null) => void
}

export function StepCards(props: Props) {
  return (
    <ol className="fx-cards" aria-label="Steps">
      {props.steps.map((s) => (
        <StepCard key={s.id} {...props} step={s} selected={s.id === props.selectedId} />
      ))}
    </ol>
  )
}

function StepCard({ docId, step, steps, selected, onSelect, onOpen, onFollow }: Props & { step: SqlStep; selected: boolean }) {
  const v = useStepView(docId, step)
  const ref = useRef<HTMLLIElement>(null)
  useEffect(() => {
    if (selected) ref.current?.scrollIntoView({ block: 'nearest' })
  }, [selected])
  const value = step.kind === 'variable' && v.result ? (v.result.rows[0]?.[0] ?? 'NULL') : null
  const filters = [v.settings.where && `where ${v.settings.where}`, v.settings.orderBy && `order by ${v.settings.orderBy}`].filter(Boolean).join(', ')

  return (
    <li ref={ref} className={`fx-card${selected ? ' selected' : ''}${v.stale ? ' stale' : ''}`} data-surface="raised" data-step={step.id}>
      <div className="fx-card-head">
        <button className="ghost fx-card-name" aria-pressed={selected} onClick={() => onSelect(step.id)} title="Show in the SQL">
          {step.name}
        </button>
        <span className="hint">{KIND_LABEL[step.kind]}</span>
        {value !== null && <code className="fx-value">{value}</code>}
        {filters && <span className="hint fx-ellipsis" title={filters}>{filters}</span>}
        <span className="spacer" />
        {(value === null || v.stale || v.busy) && <StateBadge step={step} view={v} />}
        {step.sql && step.kind !== 'variable' && (
          <button className="ghost fx-open" onClick={() => onOpen(step.id)} aria-label={`Open ${step.name}`} title="All columns, filter and sort">
            Open
          </button>
        )}
      </div>
      {step.blocked && <p className="hint fx-note">{step.blocked}</p>}
      {step.note && <p className="fx-note warn">{step.note}</p>}
      {hasFailed(v) && <Failure docId={docId} step={step} steps={steps} view={v} />}
      {step.kind !== 'variable' && v.result && !hasFailed(v) && (
        <div className="fx-scroll" tabIndex={0} role="group" aria-label={`Rows of ${step.name}`}>
          <MiniTable result={v.result} label={step.name} maxRows={10} follow={v.follow?.column} onFollow={onFollow} />
        </div>
      )}
    </li>
  )
}
