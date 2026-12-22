// Sampled rows and row counts of the Focus tab, and the queue that fetches them. In memory only: the rows are workspace data.
// Results are kept by what was asked (sampleSql.ts keys), so undoing an edit or a filter shows its rows again without a query.
import { create } from 'zustand'
import * as api from '../api/client'
import type { QueryResult, QueryStatus } from '../api/types'

export type JobState = 'queued' | 'running' | 'done' | 'failed' | 'skipped' | 'canceled'

export interface Job {
  state: JobState
  result: QueryResult | null
  error: string | null
  /** When it finished (ms since the epoch). */
  at: number | null
}

export interface Request {
  key: string
  /** `<document>/<step>`: remembers the last rows a step showed, to keep them on screen while they are out of date. */
  slot: string | null
  sql: string
  maxRows: number
  /** Keys of the samples this one is built from. When one of them fails, this one is not sent. */
  after: string[]
}

/** Statements sent at once. A small warehouse queues more than this anyway. */
export const PARALLEL = 3
/** Results kept before the oldest are dropped. */
const KEEP = 400

interface SampleState {
  jobs: Record<string, Job>
  last: Record<string, string>
  run: (requests: Request[]) => void
  cancel: () => void
}

let queue: Request[] = []
let active = 0
/** Statement ids on the warehouse now, by key. */
const sent = new Map<string, string>()
const canceled = new Set<string>()

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const busy = (j: Job | undefined) => j?.state === 'queued' || j?.state === 'running'

async function fetchResult(r: Request): Promise<QueryStatus> {
  const { statement_id } = await api.submitQueryAsync({ sql: r.sql, max_rows: r.maxRows })
  sent.set(r.key, statement_id)
  if (canceled.has(r.key)) void api.cancelQuery(statement_id).catch(() => undefined)
  for (let pause = 250; ; pause = Math.min(1000, pause * 1.5)) {
    const st = await api.getQueryStatus(statement_id)
    if (st.state !== 'PENDING' && st.state !== 'RUNNING') return st
    await wait(pause)
  }
}

export const useSampleStore = create<SampleState>()((set, get) => {
  const patch = (key: string, change: Partial<Job>) =>
    set({ jobs: { ...get().jobs, [key]: { ...(get().jobs[key] ?? { state: 'queued', result: null, error: null, at: null }), ...change } } })

  async function one(r: Request) {
    const broken = r.after.some((k) => ['failed', 'skipped'].includes(get().jobs[k]?.state ?? ''))
    if (broken) return patch(r.key, { state: 'skipped', error: null })
    patch(r.key, { state: 'running', error: null })
    try {
      const st = await fetchResult(r)
      if (st.state === 'SUCCEEDED') {
        patch(r.key, { state: 'done', result: st, at: Date.now() })
        if (r.slot) set({ last: { ...get().last, [r.slot]: r.key } })
      } else if (st.state === 'FAILED') patch(r.key, { state: 'failed', error: st.error ?? 'The query failed.', at: Date.now() })
      else patch(r.key, { state: 'canceled' })
    } catch (e) {
      patch(r.key, canceled.has(r.key) ? { state: 'canceled' } : { state: 'failed', error: e instanceof Error ? e.message : String(e), at: Date.now() })
    } finally {
      sent.delete(r.key)
      canceled.delete(r.key)
    }
  }

  function pump() {
    while (active < PARALLEL && queue.length > 0) {
      // Steps whose inputs are in go first. The others are not held back: a long chain would then run one at a time.
      const ready = queue.findIndex((q) => !q.after.some((k) => busy(get().jobs[k])))
      const [r] = queue.splice(Math.max(0, ready), 1)
      active++
      void one(r).finally(() => {
        active--
        pump()
      })
    }
  }

  function prune() {
    const { jobs, last } = get()
    const old = Object.keys(jobs)
    if (old.length <= KEEP) return
    const shown = new Set(Object.values(last))
    const drop = old.filter((k) => !busy(jobs[k]) && !shown.has(k)).slice(0, old.length - KEEP)
    const next = { ...jobs }
    for (const k of drop) delete next[k]
    set({ jobs: next })
  }

  return {
    jobs: {},
    last: {},
    run: (requests) => {
      const fresh = requests.filter((r, i) => !busy(get().jobs[r.key]) && requests.findIndex((x) => x.key === r.key) === i)
      if (fresh.length === 0) return
      const jobs = { ...get().jobs }
      // The rows of an earlier run stay until the new ones arrive.
      for (const r of fresh) jobs[r.key] = { state: 'queued', result: jobs[r.key]?.result ?? null, error: null, at: jobs[r.key]?.at ?? null }
      set({ jobs })
      prune()
      queue.push(...fresh)
      pump()
    },
    cancel: () => {
      for (const r of queue) patch(r.key, { state: 'canceled' })
      queue = []
      for (const [key, job] of Object.entries(get().jobs)) {
        if (job.state !== 'running') continue
        canceled.add(key)
        const id = sent.get(key)
        if (id) void api.cancelQuery(id).catch(() => undefined)
      }
    },
  }
})

/** How many samples and counts are queued or running. */
export const busyCount = (s: Pick<SampleState, 'jobs'>): number => Object.values(s.jobs).filter(busy).length
