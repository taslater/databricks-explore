// What a step shows right now (its rows, whether they are out of date, its row count) and what a run sends. Joins the stores.
import type { QueryResult, SqlStep, SqlSteps } from '../api/types'
import { useCanvasStore, queryWindowMap } from '../store/canvasStore'
import { useUiStore } from '../store/uiStore'
import { useFocusStore, type FocusDoc } from './focusStore'
import { countKey, countSql, DEFAULT_SETTINGS, followed, sampleKey, sampleSql, upstreamOf, type Follow, type StepSettings } from './sampleSql'
import { useSampleStore, type Job, type Request } from './sampleStore'

export interface StepView {
  settings: StepSettings
  /** The followed value, when this step has its column. */
  follow: Follow | null
  key: string | null
  countKey: string | null
  /** The job for the SQL as it is now, or null when it was never sampled. */
  job: Job | null
  /** Rows to show: the current ones, or the last ones while those are missing. */
  result: QueryResult | null
  /** The rows shown belong to an earlier version of the step or its filter. */
  stale: boolean
  busy: boolean
  /** Exact number of rows under the filter, when known. */
  count: number | null
  counting: boolean
}

type Jobs = Record<string, Job>

const slotOf = (docId: string, stepId: string) => `${docId}/${stepId}`

export function viewOf(
  doc: FocusDoc,
  step: Pick<SqlStep, 'id' | 'key'>,
  follow: Follow | null,
  profile: string | null,
  jobs: Jobs,
  last: Record<string, string>,
): StepView {
  const settings = { ...DEFAULT_SETTINGS, ...doc.settings[step.id] }
  const before = jobs[last[slotOf(doc.id, step.id)] ?? ''] ?? null
  const plain = step.key ? jobs[sampleKey(profile, step.key, settings, null)] : undefined
  const columns = (plain?.result ?? before?.result)?.columns.map((c) => c.name) ?? null
  const applied = followed(follow, columns) ? follow : null
  const key = step.key ? sampleKey(profile, step.key, settings, applied) : null
  const job = key ? (jobs[key] ?? null) : null
  const result = job?.result ?? before?.result ?? null
  const cKey = step.key ? countKey(profile, step.key, settings, applied) : null
  const counted = cKey ? jobs[cKey] : undefined
  const n = counted?.result ? Number(counted.result.rows[0]?.[0]) : null
  const whole = job?.result && job.result.truncated === false ? job.result.rows.length : null
  return {
    settings,
    follow: applied,
    key,
    countKey: cKey,
    job,
    result,
    stale: result !== null && !job?.result,
    busy: job?.state === 'queued' || job?.state === 'running',
    count: n ?? whole,
    counting: counted?.state === 'queued' || counted?.state === 'running',
  }
}

/** The live view of one step. */
export function useStepView(docId: string, step: SqlStep): StepView {
  const doc = useFocusStore((s) => s.docs.find((d) => d.id === docId) ?? s.docs[0])
  const follow = useFocusStore((s) => s.follow[docId] ?? null)
  const profile = useUiStore((s) => s.connectedProfile)
  const jobs = useSampleStore((s) => s.jobs)
  const last = useSampleStore((s) => s.last)
  return viewOf(doc, step, follow, profile, jobs, last)
}

/** The message without what differs between two statements that fail for one reason: positions, and the SQL the warehouse quotes back. */
const reason = (error: string | null) => (error ?? '').split('== SQL')[0].replace(/\d+/g, '#').trim()

/**
 * The name of the step whose failure this step only repeats, or null when the failure is its own. It is the first one in reading
 * order, so every step after a mistake points at the mistake.
 */
export function failedBecause(step: SqlStep, steps: SqlStep[], jobOf: (s: SqlStep) => Job | null): string | null {
  const job = jobOf(step)
  if (job?.state !== 'failed' && job?.state !== 'skipped') return null
  const above = upstreamOf(steps, step.id)
  const first = steps.find((s) => {
    const other = above.has(s.id) ? jobOf(s) : null
    return other?.state === 'failed' && (job.state === 'skipped' || reason(other.error) === reason(job.error))
  })
  return first?.name ?? null
}

/** `failedBecause` for a step of the script on show. */
export function useFailedBecause(docId: string, step: SqlStep, steps: SqlStep[]): string | null {
  const doc = useFocusStore((s) => s.docs.find((d) => d.id === docId) ?? s.docs[0])
  const follow = useFocusStore((s) => s.follow[docId] ?? null)
  const profile = useUiStore((s) => s.connectedProfile)
  const jobs = useSampleStore((s) => s.jobs)
  const last = useSampleStore((s) => s.last)
  return failedBecause(step, steps, (s) => viewOf(doc, s, follow, profile, jobs, last).job)
}

/** `12 rows`, `10+ rows` when only a sample is known, or null before the first run. */
export function rowsText(v: StepView): string | null {
  if (v.result === null || v.stale) return null
  const n = v.count ?? v.result.rows.length
  return `${n.toLocaleString('en-US')}${v.count === null ? '+' : ''} ${n === 1 && v.count !== null ? 'row' : 'rows'}`
}

/** The tables and windows a script reads, shaped like steps so they are sampled and shown the same way. */
export function tableSteps(data: SqlSteps): SqlStep[] {
  return data.tables.map((t) => ({
    id: t.id,
    kind: t.id.startsWith('window:') ? 'window' : 'table',
    name: t.name,
    from: -1,
    to: -1,
    name_from: -1,
    name_to: -1,
    statement: -1,
    parent: null,
    inputs: [],
    sql: t.sql,
    key: t.key,
    note: null,
    blocked: t.blocked ?? null,
  }))
}

/**
 * Sends the samples (and counts, when they are on) of `targets`. Steps whose rows are current are left out unless `force`.
 * Returns how many statements were sent.
 */
export function runSteps(docId: string, targets: SqlStep[], opts: { force?: boolean } = {}): number {
  const { docs, follow, countRows } = useFocusStore.getState()
  const doc = docs.find((d) => d.id === docId)
  if (!doc) return 0
  const { jobs, last, run } = useSampleStore.getState()
  const profile = useUiStore.getState().connectedProfile
  const views = new Map(targets.map((s) => [s.id, viewOf(doc, s, follow[docId] ?? null, profile, jobs, last)]))
  const samples: Request[] = []
  const counts: Request[] = []
  for (const step of targets) {
    const v = views.get(step.id)!
    if (!step.sql || !v.key || !v.countKey) continue
    const after = step.inputs.flatMap((x) => views.get(x.id)?.key ?? [])
    const settings = v.settings
    if (opts.force || v.job?.state !== 'done') {
      samples.push({ key: v.key, slot: slotOf(docId, step.id), sql: sampleSql(step.sql, settings, v.follow), maxRows: settings.limit, after })
    }
    if (countRows && step.kind !== 'variable' && (opts.force || jobs[v.countKey]?.state !== 'done')) {
      counts.push({ key: v.countKey, slot: null, sql: countSql(step.sql, settings, v.follow), maxRows: 1, after: [v.key] })
    }
  }
  run([...samples, ...counts])
  return samples.length + counts.length
}

/** The canvas windows a script can name with {{title}}, or undefined when it names none. */
export function windowsFor(sql: string): Record<string, string> | undefined {
  return sql.includes('{{') ? queryWindowMap(useCanvasStore.getState().windows) : undefined
}
