import { QueryClient } from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'
import { invalidateObjects } from './catalogFreshness'

function cache() {
  const qc = new QueryClient()
  for (const t of ['dev.crm.t', 'dev.crm.u', 'dev.other.t', 'dev2.crm.t']) qc.setQueryData(['object', 'p', t], { x: 1 })
  qc.setQueryData(['object', 'q', 'dev.crm.t'], { x: 1 })
  return qc
}
const stale = (qc: QueryClient, name: string, profile = 'p') => qc.getQueryState(['object', profile, name])?.isInvalidated

describe('invalidateObjects', () => {
  it('marks one schema, and not a neighbor with a longer name', () => {
    const qc = cache()
    invalidateObjects(qc, 'p', 'dev.crm')
    expect([stale(qc, 'dev.crm.t'), stale(qc, 'dev.crm.u'), stale(qc, 'dev.other.t'), stale(qc, 'dev2.crm.t')]).toEqual([true, true, false, false])
  })
  it('marks a catalog, or everything, but only for the profile', () => {
    const qc = cache()
    invalidateObjects(qc, 'p', 'dev')
    expect([stale(qc, 'dev.other.t'), stale(qc, 'dev2.crm.t')]).toEqual([true, false])
    invalidateObjects(qc, 'p', '')
    expect(stale(qc, 'dev2.crm.t')).toBe(true)
    expect(stale(qc, 'dev.crm.t', 'q')).toBe(false)
  })
})
