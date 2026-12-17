// The expandable column list under a table in the picker: a chevron button and the list it opens.
import { create } from 'zustand'
import { useObject } from '../api/hooks'
import { messageOf } from './actions'
import { columnTitle, pickColumns, toggled } from './pickerColumns'

/** Which objects have their column list open (full names). Kept across list changes and picker modes. */
const useOpenColumns = create<{ open: string[]; toggle: (fullName: string) => void }>((set) => ({
  open: [],
  toggle: (fullName) => set((s) => ({ open: toggled(s.open, fullName) })),
}))

export const toggleColumns = (fullName: string) => useOpenColumns.getState().toggle(fullName)
export const useColumnsOpen = (fullName: string) => useOpenColumns((s) => s.open.includes(fullName))

/** The row's chevron: shows whether the list is open, and is the keyboard handle (Enter and Space) on the row. */
export function ColumnsChevron({ fullName }: { fullName: string }) {
  const open = useColumnsOpen(fullName)
  return (
    <button
      className="pick-chev"
      aria-expanded={open}
      aria-label={`Columns of ${fullName}`}
      title={open ? 'Hide columns' : 'Show columns'}
      onClick={(e) => {
        e.stopPropagation() // the row toggles on a click too; this one must not toggle twice
        toggleColumns(fullName)
      }}
      onMouseDown={(e) => e.preventDefault() /* the filter box keeps focus */}
    >
      <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
        <path d={open ? 'M2 3.5l3 3 3-3' : 'M3.5 2l3 3-3 3'} />
      </svg>
    </button>
  )
}

/** The columns of an open object: name and type, the comment as a tooltip. Loads on first open, from the same cache as the table card. */
export function ColumnList({ fullName }: { fullName: string }) {
  const open = useColumnsOpen(fullName)
  if (!open) return null
  return <ColumnListBody fullName={fullName} />
}

function ColumnListBody({ fullName }: { fullName: string }) {
  const obj = useObject(fullName)
  const cols = pickColumns(obj.data?.data)
  return (
    <div className="pick-cols" role="group" aria-label={`Columns of ${fullName}`} onClick={(e) => e.stopPropagation()}>
      {obj.isPending && <div className="pick-cols-note">loading…</div>}
      {obj.isError && <div className="pick-cols-note error">{messageOf(obj.error)}</div>}
      {obj.data && cols.length === 0 && <div className="pick-cols-note">no columns</div>}
      {cols.map((c) => (
        <div key={c.name} className="pick-col" title={columnTitle(c)}>
          <span className="nm">{c.name}</span>
          <span className="tag">{c.type}</span>
        </div>
      ))}
    </div>
  )
}
