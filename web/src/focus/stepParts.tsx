// Pieces the step cards, the step panel and the hover preview share: the kind label, the state line and the body.
import type { SqlStep } from '../api/types'
import { MiniTable } from './MiniTable'
import { rowsText, useFailedBecause, useStepView, type StepView } from './model'

export const KIND_LABEL: Record<SqlStep['kind'], string> = {
  cte: 'CTE',
  subquery: 'subquery',
  temp_view: 'temp view',
  temp_table: 'temp table',
  variable: 'variable',
  write: 'write',
  result: 'result',
  other: 'not run',
  table: 'table',
  window: 'canvas window',
}

/** One short phrase for a step's state: its row count, or why there are no rows. */
export function stateText(step: SqlStep, v: StepView): { text: string; tone: '' | 'busy' | 'bad' | 'stale' } {
  if (step.blocked) return { text: 'no preview', tone: '' }
  if (v.job?.state === 'queued') return { text: 'waiting', tone: 'busy' }
  if (v.job?.state === 'running') return { text: 'running', tone: 'busy' }
  if (v.job?.state === 'failed') return { text: 'failed', tone: 'bad' }
  if (v.job?.state === 'skipped') return { text: 'skipped', tone: 'bad' }
  if (v.stale) return { text: 'out of date', tone: 'stale' }
  const rows = rowsText(v)
  if (rows === null) return { text: v.job?.state === 'canceled' ? 'stopped' : 'not run', tone: '' }
  return { text: v.counting ? `${rows}, counting` : rows, tone: '' }
}

export function StateBadge({ step, view }: { step: SqlStep; view: StepView }) {
  const s = stateText(step, view)
  const at = view.job?.at
  return (
    <span className={`fx-state ${s.tone}`} title={at && !view.stale ? `Run at ${new Date(at).toLocaleTimeString()}` : undefined}>
      {s.text}
    </span>
  )
}

/** Why a step has no rows after a run: its own error, or the name of the step it reads that failed first. */
export function Failure({ docId, step, steps, view }: { docId: string; step: SqlStep; steps: SqlStep[]; view: StepView }) {
  const because = useFailedBecause(docId, step, steps)
  if (because !== null) return <p className="hint fx-note">Fails because {because} fails.</p>
  return <p className="error fx-note">{view.job?.error ?? 'Not run, because a step it reads failed.'}</p>
}

export const hasFailed = (v: StepView) => v.job?.state === 'failed' || v.job?.state === 'skipped'

/** The preview inside the editor's hover box. It is drawn in a React root of its own, so it reads the stores directly. */
export function StepPeek({ docId, step }: { docId: string; step: SqlStep }) {
  const v = useStepView(docId, step)
  return (
    <div className="fx-peek" data-testid="focus-peek">
      <div className="fx-peek-head">
        <strong>{step.name}</strong>
        <span className="hint">{KIND_LABEL[step.kind]}</span>
        <StateBadge step={step} view={v} />
      </div>
      {step.blocked ? (
        <p className="hint fx-empty">{step.blocked}</p>
      ) : v.job?.state === 'failed' ? (
        <p className="error fx-empty">{v.job.error}</p>
      ) : v.result ? (
        <MiniTable result={v.result} label={`Preview of ${step.name}`} maxRows={6} maxColumns={8} follow={v.follow?.column} />
      ) : (
        <p className="hint fx-empty">{v.busy ? 'Waiting for rows.' : 'Not run yet. Run all samples every step.'}</p>
      )}
    </div>
  )
}
