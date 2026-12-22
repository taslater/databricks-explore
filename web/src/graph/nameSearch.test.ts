import { describe, expect, it } from 'vitest'
import { detailMatcher, groupByTable, searchNames, snippet, toEntries } from './nameSearch'

const all = toEntries({
  catalogs: ['main', 'sales'],
  schemas: ['main.sales', 'main.hr', 'sales.eu'],
  objects: [
    ['main.hr.old_orders', 'VIEW'],
    ['main.sales.orders', 'MANAGED'],
    ['main.sales.orders_daily', 'VIEW'],
    ['main.sales.reorders', 'MANAGED'],
    ['sales.eu.sales', 'MANAGED'],
  ],
  all_functions: true,
  errors: [],
})
const found = (text: string, regex = false) => {
  const h = searchNames(all, text, regex)
  return [h.catalogs, h.schemas, h.objects].map((rs) => rs.map((r) => r.item.full))
}

describe('searchNames', () => {
  it('puts the exact name first, then starts, then _ parts, then the middle', () => {
    expect(found('ORDERS')[2]).toEqual(['main.sales.orders', 'main.sales.orders_daily', 'main.hr.old_orders', 'main.sales.reorders'])
  })
  it('finds catalogs, schemas and objects of the same name, each in its own list', () => {
    expect(found('sales')).toEqual([['sales'], ['main.sales'], ['sales.eu.sales']])
  })
  it('narrows by path, with globs in any part', () => {
    expect(found('sales.orders')[2]).toEqual(['main.sales.orders', 'main.sales.orders_daily', 'main.sales.reorders'])
    expect(found('main.')).toEqual([[], ['main.sales', 'main.hr'], expect.arrayContaining(['main.hr.old_orders', 'main.sales.orders'])])
    expect(found('main.s*.*daily')).toEqual([[], [], ['main.sales.orders_daily']])
  })
  it('takes a regular expression on names, or on full names when it spells out a dot', () => {
    expect(found('^orders$', true)[2]).toEqual(['main.sales.orders'])
    expect(found('hr\\..*orders', true)[2]).toEqual(['main.hr.old_orders'])
  })
  it('finds nothing for blank or invalid text', () => {
    expect(found(' ')).toEqual([[], [], []])
    expect(found('(', true)).toEqual([[], [], []])
  })
})

describe('why a column or comment matched', () => {
  it('cuts a comment around the match and marks it', () => {
    const { text, ranges } = snippet(`${'a '.repeat(60)}the store key ${'b '.repeat(80)}`, detailMatcher('main.hr.store*', false))
    expect(text.slice(...ranges[0])).toBe('store')
    expect(text.startsWith('…') && text.endsWith('…') && text.length < 140).toBe(true)
  })
  it('groups hits by table in the order given', () => {
    const hit = (table: string, column: string | null) => ({ table, column, type: null, data_type: null, comment: null })
    expect(groupByTable([hit('b', 'x'), hit('a', 'x'), hit('b', null)]).map((g) => [g.table, g.hits.length])).toEqual([['b', 2], ['a', 1]])
  })
})
