// When the user last asked to refresh a part of the catalog, and the object reads that honor it.
// A refresh re-reads a list (catalogs, schemas, or a schema's objects) but the columns of each table are a
// separate cached read, so a table whose columns were read before a refresh covering it is re-read on next use.
import type { QueryClient } from '@tanstack/react-query'
import { useUiStore } from '../store/uiStore'
import * as api from './client'
import type { Cached, TableInfo } from './types'

/** Refresh times in ms, by profile and scope: '' for everything, 'cat', 'cat.schema', or one full table name. */
const stamps = new Map<string, number>()

const inScope = (scope: string, fullName: string) => scope === '' || fullName === scope || fullName.startsWith(`${scope}.`)

/** Notes that `scope` was just refreshed, then marks the cached object reads inside it stale so they are read again. */
export function recordRefresh(qc: QueryClient, profile: string | null, scope: string, now = Date.now()): void {
  if (profile === null) return
  stamps.set(`${profile}\u0000${scope}`, now)
  void qc.invalidateQueries({
    queryKey: ['object', profile],
    predicate: (q) => typeof q.queryKey[2] === 'string' && inScope(scope, q.queryKey[2]),
  })
}

/** True when a refresh covering `fullName` came after its columns were read at `fetchedAt` (the server stamps whole seconds). */
export function readBeforeRefresh(profile: string | null, fullName: string, fetchedAt: string | null | undefined): boolean {
  const read = fetchedAt ? Date.parse(fetchedAt) : NaN
  for (const [key, at] of stamps) {
    const [p, scope] = key.split('\u0000')
    if (p === profile && inScope(scope, fullName) && (Number.isNaN(read) || at >= read + 1000)) return true
  }
  return false
}

/** The object details (columns included), read again from the workspace when a refresh came after the cached copy. */
export async function getObjectFresh(name: string): Promise<Cached<TableInfo>> {
  const got = await api.getObject(name)
  const profile = useUiStore.getState().connectedProfile
  return readBeforeRefresh(profile, name, got.fetched_at) ? api.getObject(name, true) : got
}

/** Forgets every refresh time. For tests. */
export function resetRefreshes(): void {
  stamps.clear()
}
