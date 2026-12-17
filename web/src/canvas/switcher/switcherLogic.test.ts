import { describe, expect, it } from 'vitest'
import { checkRename, filterListings, modifiedText, nextAfterDelete, sortListings, stepRow } from './switcherLogic'

const L = (name: string, modified: string) => ({ name, modified })
const list = [L('a', '2026-01-01T10:00:00Z'), L('b', '2026-01-03T10:00:00Z'), L('c', '2026-01-02T10:00:00Z'), L('Alpha', '2026-01-03T10:00:00Z')]

describe('sortListings', () => {
  it('puts the newest first and breaks ties by name', () => {
    expect(sortListings(list).map((l) => l.name)).toEqual(['Alpha', 'b', 'c', 'a'])
  })
  it('does not change its input and tolerates unreadable times', () => {
    const input = [L('z', 'bad'), L('y', '2026-01-01T00:00:00Z')]
    expect(sortListings(input).map((l) => l.name)).toEqual(['y', 'z'])
    expect(input[0].name).toBe('z')
  })
})

describe('filterListings', () => {
  it('matches every word anywhere in the name, ignoring case', () => {
    const names = [L('Returns-tour', ''), L('returns', ''), L('tour', '')]
    expect(filterListings(names, 'TOUR ret').map((l) => l.name)).toEqual(['Returns-tour'])
    expect(filterListings(names, '  ')).toHaveLength(3)
    expect(filterListings(names, 'zzz')).toEqual([])
  })
})

describe('checkRename', () => {
  const all = ['one', 'Two', 'three']
  it('converts what was typed as the server will', () => {
    expect(checkRename('Returns tour', 'one', all)).toEqual({ name: 'Returns-tour', error: null, unchanged: false })
  })
  it('refuses an empty name, with different words for nothing typed and nothing usable', () => {
    expect(checkRename('  ', 'one', all).error).toMatch(/Type a name/)
    expect(checkRename('???', 'one', all).error).toMatch(/letters or digits/)
  })
  it('refuses another canvas name in any case, and names it as stored', () => {
    expect(checkRename('two', 'one', all).error).toContain('"Two"')
    expect(checkRename('THREE', 'one', all).error).toContain('"three"')
  })
  it('treats the same name as unchanged, and a case-only change as refused', () => {
    expect(checkRename(' one ', 'one', all)).toMatchObject({ unchanged: true, error: null })
    expect(checkRename('ONE', 'one', all).error).toMatch(/only by case/)
  })
})

describe('modifiedText', () => {
  const now = Date.parse('2026-01-10T12:00:00Z')
  it.each([
    ['2026-01-10T11:59:50Z', 'just now'],
    ['2026-01-10T11:55:00Z', '5 min ago'],
    ['2026-01-10T09:00:00Z', '3 h ago'],
    ['2026-01-09T09:00:00Z', 'Yesterday'],
    ['2026-01-06T12:00:00Z', '4 days ago'],
    ['2025-12-01T12:00:00Z', '2025-12-01'],
    ['nonsense', ''],
  ])('%s is %s', (iso, text) => expect(modifiedText(iso, now)).toBe(text))
})

describe('nextAfterDelete', () => {
  it('picks the newest of the others, or null when none is left', () => {
    expect(nextAfterDelete(list, 'b')).toBe('Alpha')
    expect(nextAfterDelete([L('only', '2026-01-01T00:00:00Z')], 'only')).toBeNull()
  })
})

describe('stepRow', () => {
  it('wraps and starts from the ends', () => {
    expect(stepRow(-1, 3, 'ArrowDown')).toBe(0)
    expect(stepRow(-1, 3, 'ArrowUp')).toBe(2)
    expect(stepRow(2, 3, 'ArrowDown')).toBe(0)
    expect(stepRow(0, 3, 'ArrowUp')).toBe(2)
    expect(stepRow(1, 3, 'Home')).toBe(0)
    expect(stepRow(1, 3, 'End')).toBe(2)
    expect(stepRow(0, 0, 'ArrowDown')).toBe(-1)
  })
})
