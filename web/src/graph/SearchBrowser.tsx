// The picker's Search: names match in the browser as you type, and a button asks the warehouse for columns and comments.
import { useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { useNames, useSearchDetails } from '../api/hooks'
import { tableDragProps } from '../shared/tableDrag'
import { useUiStore } from '../store/uiStore'
import { messageOf } from './actions'
import { shortType } from './format'
import { detailMatcher, groupByTable, searchNames, snippet, toEntries, type NameEntry } from './nameSearch'
import { useObjectContextMenu } from './objectMenu'
import { Pinned } from './PickHead'
import { countText, isFunction, passesTypes, presentGroups } from './objectTypes'
import { ColumnList, ColumnsChevron } from './PickColumns'
import { keepInputFocus } from './pickerFocus'
import { Highlighted } from './PickerFilter'
import { matchName, regexError, type Range } from './pickerMatch'
import { PickerTypes, useOpenHandler, type KeyNav } from './pickerShared'

/** Rows drawn per step. Everything is matched; "Show more" draws the next step. */
const STEP = 100

interface Row {
  id: string
  entry: NameEntry
  ranges: Range[]
  /** Why a table is listed under columns and comments. */
  why?: ReactNode
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`

export function SearchBrowser({
  filter,
  regex,
  navRef,
  inputRef,
  onDrill,
}: {
  filter: string
  regex: boolean
  navRef: KeyNav
  inputRef: RefObject<HTMLInputElement | null>
  /** Opens a catalog or schema in Drill-down. */
  onDrill: (pos: { catalog: string; schema: string | null }) => void
}) {
  const open = useOpenHandler()
  const menu = useObjectContextMenu()
  const names = useNames()
  const types = useUiStore((s) => s.pickTypes)
  const warehouseId = useUiStore((s) => s.warehouseId)
  const text = useDeferredValue(filter.trim())
  const bad = regex && regexError(text) !== null
  const [asked, setAsked] = useState<{ text: string; regex: boolean } | null>(null)
  const [limit, setLimit] = useState(STEP)
  const [hot, setHot] = useState(-1)
  const listRef = useRef<HTMLDivElement>(null)

  const index = names.data?.data
  const entries = useMemo(() => (index ? toEntries(index) : null), [index])
  const typeOf = useMemo(() => new Map(index?.objects), [index])
  const hits = useMemo(() => (entries ? searchNames(entries, text, regex) : null), [entries, text, regex])
  const objects = useMemo(() => (hits?.objects ?? []).filter((r) => passesTypes(r.item.type, types)), [hits, types])

  // The answer belongs to the text it was asked for: change the text and the button is back.
  const current = asked && asked.text === text && asked.regex === regex ? asked : null
  const details = useSearchDetails(current)
  const detailRows = useMemo(() => {
    if (!current || !details.data) return null
    const c = detailMatcher(current.text, current.regex)
    const found = details.data.data.filter((h) => passesTypes(h.type ?? typeOf.get(h.table), types))
    const rows = groupByTable(found).map(({ table, hits: own }): Row => {
      const [cat, sch] = table.split('.', 2)
      const parent = `${cat}.${sch}`
      const type = own.find((h) => h.type)?.type ?? typeOf.get(table) ?? null
      return {
        id: `d:${table}`,
        entry: { full: table, name: table.slice(parent.length + 1), parent, type },
        ranges: [],
        why: own.map((h) => {
          const inName = h.column === null ? null : matchName(c, h.column)
          const s = inName || !h.comment ? null : snippet(h.comment, c)
          return (
            <span key={h.column ?? ''} className="why has-chev" title={h.comment ?? undefined}>
              {h.column !== null && <Highlighted name={h.column} ranges={inName?.ranges ?? []} />}
              {h.column === null && 'comment'}
              {inName && h.data_type && <span className="hint"> {h.data_type.toLowerCase()}</span>}
              {s && (
                <span className="hint">
                  {': '}
                  <Highlighted name={s.text} ranges={s.ranges} />
                </span>
              )}
            </span>
          )
        }),
      }
    })
    return { rows, count: found.length }
  }, [current, details.data, typeOf, types])

  // That query started the warehouse if it was stopped, so the function names can be read now.
  const refetchNames = names.refetch
  const missesFunctions = index?.all_functions === false
  useEffect(() => {
    if (details.isSuccess && missesFunctions) void refetchNames()
    // Only on a new answer: if the functions still cannot be read, it does not ask again.
  }, [details.dataUpdatedAt])

  const toRow = (kind: string) => (r: { item: NameEntry; match: { ranges: Range[] } }): Row => ({ id: `${kind}:${r.item.full}`, entry: r.item, ranges: r.match.ranges })
  const catalogRows = (hits?.catalogs ?? []).map(toRow('c'))
  const schemaRows = (hits?.schemas ?? []).slice(0, limit).map(toRow('s'))
  const objectRows = objects.slice(0, limit).map(toRow('o'))
  const shownDetails = detailRows?.rows.slice(0, limit) ?? []
  const rows = [...shownDetails, ...catalogRows, ...schemaRows, ...objectRows]

  useEffect(() => {
    setHot(-1)
    setLimit(STEP)
  }, [text, regex, types, current])

  useEffect(() => {
    if (hot >= 0) listRef.current?.querySelector('.pick-item.hi')?.scrollIntoView?.({ block: 'nearest' })
  }, [hot])

  function pick({ id, entry }: Row) {
    if (id.startsWith('c:')) onDrill({ catalog: entry.name, schema: null })
    else if (id.startsWith('s:')) onDrill({ catalog: entry.parent, schema: entry.name })
    else open(entry.full, entry.type)
  }

  useEffect(() => {
    navRef.current = (e) => {
      if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && rows.length > 0) {
        e.preventDefault()
        setHot(Math.min(rows.length - 1, Math.max(0, hot + (e.key === 'ArrowDown' ? 1 : -1))))
        return true
      }
      if (e.key === 'Enter' && rows[hot]) {
        e.preventDefault()
        pick(rows[hot])
        return true
      }
      return false
    }
    return () => {
      navRef.current = null
    }
  })

  const renderRow = (row: Row) => {
    const { id, entry } = row
    const isObject = !id.startsWith('c:') && !id.startsWith('s:')
    const table = isObject && !isFunction(entry.type)
    return (
      <li
        key={id}
        className={`pick-item${rows[hot]?.id === id ? ' hi' : ''}`}
        title={entry.full}
        onMouseDown={isObject ? undefined : keepInputFocus}
        onClick={() => pick(row)}
        {...(table ? tableDragProps(entry.full) : {})}
        {...(isObject ? menu(entry.full, entry.type) : {})}
      >
        {table && <ColumnsChevron fullName={entry.full} />}
        <span className="nm">
          <Highlighted name={entry.name} ranges={row.ranges} />
        </span>
        <span className="tag">{shortType(entry.type)}</span>
        {entry.parent && <span className={`where${table ? ' has-chev' : ''}`}>{entry.parent}</span>}
        {row.why}
        {table && <ColumnList fullName={entry.full} />}
      </li>
    )
  }

  const section = (title: string, own: Row[]) =>
    own.length > 0 && (
      <section className="pick-section" aria-label={title}>
        <h4>{title}</h4>
        <ul className="pick-list">{own.map(renderRow)}</ul>
      </section>
    )

  const total = (hits?.catalogs.length ?? 0) + (hits?.schemas.length ?? 0) + objects.length
  let status = 'Searches the names of catalogs, schemas, tables, views and functions'
  if (names.isPending) status = 'reading all names…'
  else if (text && !bad) status = total ? plural(total, 'name matches', 'names match') : 'No name matches'
  const unread = index?.errors ?? []
  const why = !text || bad ? 'Type something to search for first' : 'Also search column names, and the comments on tables, functions and columns. Runs one query on the SQL warehouse.'

  return (
    <div ref={listRef}>
      <Pinned>
        {names.isError ? <div className="pick-status error">{messageOf(names.error)}</div> : <div className="pick-status" role="status">{status}</div>}
        {unread.length > 0 && (
          <div className="pick-status" title={unread.map((e) => `${e.catalog}: ${e.error}`).join('\n')}>
            {plural(unread.length, 'catalog')} could not be read: {unread.map((e) => e.catalog).join(', ')}
          </div>
        )}
        <PickerTypes present={hits && hits.objects.length ? presentGroups(hits.objects.map((r) => r.item.type)) : null} />
      </Pinned>
      {index && !index.all_functions && types.includes('function') && (
        <div className="pick-status">Only functions in schemas you have opened, until a SQL warehouse is running.</div>
      )}
      {!detailRows && (
        <button
          type="button"
          className="pick-more"
          disabled={!text || bad || !warehouseId || (current !== null && details.isFetching)}
          title={why}
          onClick={() => {
            if (current) void details.refetch() // the last try failed
            else setAsked({ text, regex })
            inputRef.current?.focus() // the button gives way to the results, which the arrow keys reach from the box
          }}
        >
          {current && details.isFetching ? 'Searching columns and comments…' : 'Search columns and comments'}
        </button>
      )}
      {!warehouseId && <div className="pick-status">Pick a SQL warehouse above to search columns and comments.</div>}
      {current && details.isError && !details.isFetching && <div className="pick-status error">{messageOf(details.error)}</div>}
      {detailRows && detailRows.count === 0 && <div className="pick-status">No column or comment matches</div>}
      {detailRows &&
        section(
          `Columns and comments · ${details.data?.truncated ? 'first ' : ''}${plural(detailRows.count, 'match', 'matches')} in ${plural(detailRows.rows.length, 'table')}`,
          shownDetails,
        )}
      {section('Catalogs', catalogRows)}
      {section(`Schemas · ${countText(schemaRows.length, hits?.schemas.length ?? 0)}`, schemaRows)}
      {section(`Tables, views and functions · ${countText(objectRows.length, objects.length)}`, objectRows)}
      {Math.max(objects.length, hits?.schemas.length ?? 0, detailRows?.rows.length ?? 0) > limit && (
        <button type="button" className="pick-more" onClick={() => setLimit(limit + STEP)}>
          Show more
        </button>
      )}
    </div>
  )
}
