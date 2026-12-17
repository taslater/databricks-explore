import { describe, expect, it } from 'vitest'
import { columnTitle, pickColumns, toggled } from './pickerColumns'

describe('pickColumns', () => {
  it('keeps order, prefers type_text, and carries the comment', () => {
    const cols = pickColumns({ columns: [{ name: 'id', type_text: 'bigint', type_name: 'LONG' }, { name: 'n', type_name: 'STRING', comment: 'the name' }, { type_text: 'x' }, { name: '' }] })
    expect(cols).toEqual([
      { name: 'id', type: 'bigint', comment: null },
      { name: 'n', type: 'STRING', comment: 'the name' },
    ])
  })
  it('is empty without details', () => {
    expect(pickColumns(undefined)).toEqual([])
    expect(pickColumns({})).toEqual([])
  })
})

describe('columnTitle', () => {
  it('adds the comment on a second line', () => {
    expect(columnTitle({ name: 'a', type: 'int', comment: null })).toBe('a int')
    expect(columnTitle({ name: 'a', type: '', comment: 'c' })).toBe('a\nc')
  })
})

describe('toggled', () => {
  it('adds and removes', () => {
    expect(toggled([], 'a.b.c')).toEqual(['a.b.c'])
    expect(toggled(['a.b.c', 'x'], 'a.b.c')).toEqual(['x'])
  })
})
