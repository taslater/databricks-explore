import { QueryClient } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from './client'
import { getObjectFresh, readBeforeRefresh, recordRefresh, resetRefreshes } from './catalogFreshness'
import type { Cached, TableInfo } from './types'
import { useUiStore } from '../store/uiStore'

/** A fake workspace: the server keeps one cached copy of the columns until a read asks for `refresh`. */
function fakeServer() {
  let live = ['id', 'name']
  let cached = { fetched_at: '2026-01-01T00:00:00+00:00', data: { columns: live.map((name) => ({ name })) } }
  const calls: boolean[] = []
  vi.spyOn(api, 'getObject').mockImplementation(async (_name: string, refresh = false) => {
    calls.push(refresh)
    if (refresh) cached = { fetched_at: new Date().toISOString(), data: { columns: live.map((name) => ({ name })) } }
    return cached as unknown as Cached<TableInfo>
  })
  return { calls, change: (cols: string[]) => (live = cols) }
}

const names = (r: Cached<TableInfo>) => (r.data.columns ?? []).map((c) => c.name)

beforeEach(() => {
  vi.restoreAllMocks()
  resetRefreshes()
  useUiStore.setState({ connectedProfile: 'p' })
})

describe('columns after a refresh', () => {
  it('stay stale without a refresh and are read again after one covering the table', async () => {
    const server = fakeServer()
    const qc = new QueryClient()
    expect(names(await getObjectFresh('dev.crm.t'))).toEqual(['id', 'name'])
    server.change(['id', 'name', 'email'])
    expect(names(await getObjectFresh('dev.crm.t'))).toEqual(['id', 'name']) // nothing asked for a refresh
    recordRefresh(qc, 'p', 'dev.crm')
    expect(names(await getObjectFresh('dev.crm.t'))).toEqual(['id', 'name', 'email'])
    expect(server.calls).toEqual([false, false, false, true])
  })

  it('are read once per refresh, not on every use', async () => {
    const server = fakeServer()
    recordRefresh(new QueryClient(), 'p', '', Date.now() - 5000) // a refresh before the second read below
    await getObjectFresh('dev.crm.t') // re-read: the cached copy is from 2026-01-01
    server.calls.length = 0
    await getObjectFresh('dev.crm.t') // the copy now is newer than the refresh
    expect(server.calls).toEqual([false])
  })

  it('leave tables outside the refreshed scope alone', () => {
    recordRefresh(new QueryClient(), 'p', 'dev.crm')
    expect(readBeforeRefresh('p', 'dev.crm.t', '2020-01-01T00:00:00Z')).toBe(true)
    expect(readBeforeRefresh('p', 'dev.crm2.t', '2020-01-01T00:00:00Z')).toBe(false)
    expect(readBeforeRefresh('p', 'other.crm.t', '2020-01-01T00:00:00Z')).toBe(false)
    expect(readBeforeRefresh('q', 'dev.crm.t', '2020-01-01T00:00:00Z')).toBe(false)
  })

  it('mark the cached object queries inside the scope stale', async () => {
    const qc = new QueryClient()
    qc.setQueryData(['object', 'p', 'dev.crm.t'], { x: 1 })
    qc.setQueryData(['object', 'p', 'dev.other.t'], { x: 1 })
    recordRefresh(qc, 'p', 'dev.crm')
    expect(qc.getQueryState(['object', 'p', 'dev.crm.t'])?.isInvalidated).toBe(true)
    expect(qc.getQueryState(['object', 'p', 'dev.other.t'])?.isInvalidated).toBe(false)
  })
})
