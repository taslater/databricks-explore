// A small read-only table for a few sampled rows: in the step cards, above a step's rows, and in the editor's hover preview.
import { useCallback, useState, type MouseEvent } from 'react'
import type { QueryResult } from '../api/types'
import { columnKind, columnTypeName, displayValue, typeLabel } from '../canvas/grid/columns'
import { writeClipboard } from '../canvas/grid/clipboard'
import { ContextMenu, wantsBrowserMenu, type MenuItem } from '../shared/ContextMenu'

/** Longest cell text put on the page. The full value is in the step's grid. */
const MAX_TEXT = 120

export function MiniTable({
  result,
  label,
  maxRows,
  maxColumns,
  follow,
  onFollow,
}: {
  result: QueryResult
  label: string
  maxRows?: number
  maxColumns?: number
  /** Column of the followed value, marked in the table. */
  follow?: string | null
  /** Offers "Follow" on a cell's right-click menu. */
  onFollow?: (column: string, type: string, value: string | null) => void
}) {
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null)
  const close = useCallback(() => setMenu(null), [])
  const cols = result.columns.slice(0, maxColumns ?? result.columns.length)
  const rows = result.rows.slice(0, maxRows ?? result.rows.length)
  const kinds = cols.map((c) => columnKind(columnTypeName(c)))
  const hidden = result.columns.length - cols.length

  const openMenu = (e: MouseEvent, i: number, value: string | null) => {
    if (!onFollow || wantsBrowserMenu(e)) return
    e.preventDefault()
    const c = cols[i]
    setMenu({
      x: e.clientX,
      y: e.clientY,
      items: [
        { kind: 'action', label: followLabel(c.name, value), run: () => onFollow(c.name, columnTypeName(c), value) },
        { kind: 'separator' },
        { kind: 'action', label: 'Copy value', run: () => void writeClipboard(value ?? '') },
      ],
    })
  }

  if (cols.length === 0) return <p className="hint fx-empty">No columns.</p>
  return (
    <>
      <table className="fx-table" aria-label={label}>
        <thead>
          <tr>
            {cols.map((c, i) => (
              <th key={i} scope="col" title={typeLabel(c)} className={`${kinds[i] === 'number' ? 'num' : ''}${isSame(follow, c.name) ? ' followed' : ''}`}>
                {c.name}
              </th>
            ))}
            {hidden > 0 && <th scope="col" className="more">+{hidden} more</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, y) => (
            <tr key={y}>
              {cols.map((c, i) => {
                const text = displayValue(r[i], kinds[i])
                return (
                  <td
                    key={i}
                    className={`${kinds[i] === 'number' ? 'num' : ''}${r[i] === null ? ' null' : ''}${isSame(follow, c.name) ? ' followed' : ''}`}
                    onContextMenu={onFollow ? (e) => openMenu(e, i, r[i]) : undefined}
                  >
                    {text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…` : text}
                  </td>
                )
              })}
              {hidden > 0 && <td className="more" />}
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length === 0 && <p className="hint fx-empty">No rows.</p>}
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={close} />}
    </>
  )
}

const isSame = (a: string | null | undefined, b: string) => a !== null && a !== undefined && a.toLowerCase() === b.toLowerCase()

/** The menu item that runs every step for one value. */
export function followLabel(column: string, value: string | null): string {
  const text = value === null ? 'NULL' : value.length > 24 ? `${value.slice(0, 24)}…` : value
  return `Follow ${column} = ${text} through every step`
}
