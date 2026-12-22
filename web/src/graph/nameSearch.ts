// Search over the name index: which catalogs, schemas and objects a text finds, and why a column or comment matched. Pure: no React.
import type { DetailHit, NameIndex } from '../api/types'
import { compileFilter, hasGlob, matchName, rankItems, type Compiled, type Range, type Ranked } from './pickerMatch'
import { splitPath } from './pickerPath'

export interface NameEntry {
  full: string
  name: string
  /** What holds it: '' for a catalog, the catalog for a schema, `catalog.schema` for an object. */
  parent: string
  type: string | null
}

export interface NameEntries {
  catalogs: NameEntry[]
  schemas: NameEntry[]
  objects: NameEntry[]
}

/** The index as rows. Splits each name once, so a key press only has to match. */
export function toEntries(index: NameIndex): NameEntries {
  return {
    catalogs: index.catalogs.map((name) => ({ full: name, name, parent: '', type: null })),
    schemas: index.schemas.map((full) => {
      const dot = full.indexOf('.')
      return { full, name: full.slice(dot + 1), parent: full.slice(0, dot), type: null }
    }),
    objects: index.objects.map(([full, type]) => {
      const dot = full.indexOf('.', full.indexOf('.') + 1)
      return { full, name: full.slice(dot + 1), parent: full.slice(0, dot), type }
    }),
  }
}

export interface NameHits {
  catalogs: Ranked<NameEntry>[]
  schemas: Ranked<NameEntry>[]
  objects: Ranked<NameEntry>[]
}

const NONE: NameHits = { catalogs: [], schemas: [], objects: [] }

/** A test for a completed path segment: the whole name in any case, or a glob. */
function segmentTest(segment: string): (name: string) => boolean {
  if (segment === '') return () => true
  if (!hasGlob(segment)) return (name) => name.toLowerCase() === segment.toLowerCase()
  const glob = compileFilter(segment)
  return (name) => matchName(glob, name) !== null
}

const ranked = (items: NameEntry[], c: Compiled, nameOf = (x: NameEntry) => x.name) => {
  const { primary, rest } = rankItems(items, c, nameOf)
  return [...primary, ...rest]
}

/**
 * What a text finds, best match first. Plain text and globs look at names; `schema.name`, `catalog.` and
 * `catalog.schema.name` narrow by path, as in search_terms.py. A regular expression looks at names too, or at full
 * names when it spells out a dot (`\.`). A blank or invalid text finds nothing.
 */
export function searchNames(all: NameEntries, text: string, regex: boolean): NameHits {
  const t = text.trim()
  if (!t) return NONE
  if (regex) {
    const c = compileFilter(t, true)
    if (c.kind === 'invalid') return NONE
    const full = t.includes('\\.')
    const match = (items: NameEntry[]) =>
      full ? ranked(items, c, (x) => x.full).map((r) => ({ ...r, match: { ...r.match, ranges: [] } })) : ranked(items, c)
    return { catalogs: match(all.catalogs), schemas: match(all.schemas), objects: match(all.objects) }
  }
  const { done, last } = splitPath(t)
  const c = compileFilter(last)
  if (done.length === 0) return { catalogs: ranked(all.catalogs, c), schemas: ranked(all.schemas, c), objects: ranked(all.objects, c) }
  const first = segmentTest(done[0])
  if (done.length === 1) {
    const inCatalog = (parent: string) => first(parent.split('.', 1)[0])
    return {
      catalogs: [],
      schemas: ranked(all.schemas.filter((s) => first(s.parent)), c),
      objects: ranked(all.objects.filter((o) => (last === '' ? inCatalog(o.parent) : first(o.parent.slice(o.parent.indexOf('.') + 1)))), c),
    }
  }
  const second = segmentTest(done[1])
  const inSchema = (parent: string) => {
    const dot = parent.indexOf('.')
    return first(parent.slice(0, dot)) && second(parent.slice(dot + 1))
  }
  return { catalogs: [], schemas: [], objects: ranked(all.objects.filter((o) => inSchema(o.parent)), c) }
}

/** The matcher for the text inside a column name or a comment: the last path segment, found anywhere. */
export function detailMatcher(text: string, regex: boolean): Compiled {
  if (regex) return compileFilter(text, true)
  return compileFilter(splitPath(text.trim()).last.replace(/^\*+|\*+$/g, ''))
}

const AROUND = 40

/** The part of a comment around its first match, with the match marked. */
export function snippet(comment: string, c: Compiled): { text: string; ranges: Range[] } {
  const line = comment.replace(/\s+/g, ' ').trim()
  const at = matchName(c, line)?.ranges[0]
  const from = at ? Math.max(0, at[0] - AROUND) : 0
  const to = Math.min(line.length, (at ? at[1] : 0) + AROUND * 2)
  const head = from > 0 ? '…' : ''
  return {
    text: head + line.slice(from, to) + (to < line.length ? '…' : ''),
    ranges: at ? [[at[0] - from + head.length, at[1] - from + head.length]] : [],
  }
}

/** Column and comment hits, one group per table, in the order the server ranked them. */
export function groupByTable(hits: DetailHit[]): { table: string; hits: DetailHit[] }[] {
  const groups = new Map<string, DetailHit[]>()
  for (const h of hits) groups.set(h.table, [...(groups.get(h.table) ?? []), h])
  return [...groups].map(([table, own]) => ({ table, hits: own }))
}
