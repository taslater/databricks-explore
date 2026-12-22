import { describe, expect, it } from 'vitest'
import type { QueryResult, SqlStep } from '../api/types'
import type { FocusDoc } from './focusStore'
import { failedBecause, rowsText, viewOf } from './model'
import { countSql, DEFAULT_SETTINGS, followValue, sampleKey, sampleSql, stepAt, upstreamOf } from './sampleSql'
import type { Job } from './sampleStore'

const step = (id: string, from: number, to: number, reads: string[] = []): SqlStep => ({
  id, kind: 'cte', name: id, from, to, name_from: from, name_to: from + 1, statement: 0, parent: null,
  inputs: reads.map((r) => ({ kind: 'step', id: r, name: r })), sql: `SELECT * FROM ${id}`, key: `k-${id}`, note: null, blocked: null,
})
const rows = (columns: string[], n: number, truncated: boolean): QueryResult => ({
  statement_id: 's', columns: columns.map((name) => ({ name, type: 'STRING' })), rows: Array.from({ length: n }, () => columns.map(() => 'x')), row_count: n, truncated, ms: 1,
})
const done = (result: QueryResult): Job => ({ state: 'done', result, error: null, at: 1 })
const doc: FocusDoc = { id: 'd', title: 't', sql: '', source: null, settings: {} }

describe('sample SQL', () => {
  it('asks for one row more than it shows', () => {
    expect(sampleSql('SELECT * FROM a', DEFAULT_SETTINGS, null)).toBe('SELECT * FROM a\nLIMIT 11')
  })
  it('adds the filter, the sort and the followed value', () => {
    const f = followValue('id', 'LONG', '42')
    expect(f.predicate).toBe('id = 42')
    expect(sampleSql('SELECT * FROM a', { where: 'x > 1 OR y', orderBy: 'x DESC', limit: 50 }, f)).toBe(
      'SELECT * FROM a\nWHERE (\nx > 1 OR y\n) AND (\nid = 42\n)\nORDER BY x DESC\nLIMIT 51',
    )
  })
  it('keeps a trailing comment in a filter from swallowing the rest', () => {
    expect(countSql('SELECT * FROM a', { ...DEFAULT_SETTINGS, where: 'x = 1 -- why' }, null)).toBe(
      'SELECT count(*) AS n FROM (\nSELECT * FROM a\nWHERE (\nx = 1 -- why\n)\n) AS counted',
    )
  })
  it('follows NULL and quotes names and text', () => {
    expect(followValue('a b', 'STRING', "it's").predicate).toMatch(/^`a b` = 'it/)
    expect(followValue('x', 'STRING', null).predicate).toBe('x IS NULL')
  })
})

describe('steps', () => {
  const steps = [step('inner', 10, 20), step('outer', 5, 30, ['inner']), step('last', 0, 50, ['outer'])]
  it('finds the innermost step at a position', () => {
    expect(stepAt(steps, 12)?.id).toBe('inner')
    expect(stepAt(steps, 25)?.id).toBe('outer')
    expect(stepAt(steps, 60)).toBeNull()
  })
  it('walks everything a step reads', () => {
    expect([...upstreamOf(steps, 'last')].sort()).toEqual(['inner', 'outer'])
  })
})

describe('the view of a step', () => {
  const s = step('a', 0, 1)
  const key = sampleKey('p', 'k-a', DEFAULT_SETTINGS, null)
  const jobs = { [key]: done(rows(['id'], 10, true)) }

  it('shows an estimate for a cut-off sample and an exact count for a whole one', () => {
    expect(rowsText(viewOf(doc, s, null, 'p', jobs, {}))).toBe('10+ rows')
    expect(rowsText(viewOf(doc, s, null, 'p', { [key]: done(rows(['id'], 1, false)) }, {}))).toBe('1 row')
  })
  it('keeps the last rows, marked stale, after an edit', () => {
    const v = viewOf(doc, { ...s, key: 'k-edited' }, null, 'p', jobs, { 'd/a': key })
    expect(v.stale).toBe(true)
    expect(v.result?.rows).toHaveLength(10)
    expect(rowsText(v)).toBeNull()
  })
  it('is current again when the edit is undone', () => {
    expect(viewOf(doc, s, null, 'p', jobs, { 'd/a': 'other' }).stale).toBe(false)
  })
  it('follows a value only where the column exists', () => {
    expect(viewOf(doc, s, followValue('ID', 'LONG', '1'), 'p', jobs, {}).follow).not.toBeNull()
    expect(viewOf(doc, s, followValue('other', 'LONG', '1'), 'p', jobs, {}).follow).toBeNull()
  })
  it('never shows another profile its rows', () => {
    expect(viewOf(doc, s, null, 'q', jobs, {}).result).toBeNull()
  })
})

describe('failures', () => {
  const steps = [step('a', 0, 1), step('b', 2, 3, ['a']), step('c', 4, 5, ['b'])]
  const failed = (error: string): Job => ({ state: 'failed', result: null, error, at: 1 })
  const because = (jobs: Record<string, Job>) => steps.map((s) => failedBecause(s, steps, (x) => jobs[x.id] ?? null))
  it('points at the first step with the mistake', () => {
    const jobs = { a: failed('No column x (line 2) == SQL == q'), b: failed('No column x (line 9) == SQL == r'), c: { ...failed(''), state: 'skipped' as const } }
    expect(because(jobs)).toEqual([null, 'a', 'a'])
  })
  it('keeps an error of its own', () => {
    expect(because({ a: failed('bad filter'), b: failed('No column y') })).toEqual([null, null, null])
  })
})

describe('scripts', () => {
  it('reopens a window without losing edits made in Focus', async () => {
    const { useFocusStore } = await import('./focusStore')
    const store = useFocusStore.getState
    const source = { canvas: 'c', windowId: 'w1', title: 'query_1', sql: 'SELECT 1' }
    const a = store().openWindow(source)
    expect(store().openWindow({ ...source, sql: 'SELECT 2' })).toBe(a) // untouched here, so it follows the window
    store().setSql(a, 'SELECT 3')
    const b = store().openWindow({ ...source, sql: 'SELECT 2' })
    expect(b).not.toBe(a)
    expect(store().docs.find((d) => d.id === a)?.sql).toBe('SELECT 3')
  })
  it('restores a deleted script', async () => {
    const { useFocusStore } = await import('./focusStore')
    const store = useFocusStore.getState
    const id = store().add('SELECT 9', 'keep me')
    store().remove(id)
    expect(store().docs.some((d) => d.id === id)).toBe(false)
    store().undoRemove()
    expect(store().activeId).toBe(id)
  })
})
