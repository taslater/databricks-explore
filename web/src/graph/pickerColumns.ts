// The column list under a picker row: what it shows, from a table's details. No React.
import type { TableInfo } from '../api/types'

/** One row of the list. */
export interface PickColumn {
  name: string
  /** The type as Databricks writes it (`type_text`), else its base name; empty when unknown. */
  type: string
  comment: string | null
}

/** The columns of a table's details, in order, skipping entries with no name. */
export function pickColumns(info: TableInfo | undefined): PickColumn[] {
  const out: PickColumn[] = []
  for (const c of info?.columns ?? []) {
    if (typeof c.name !== 'string' || !c.name) continue
    const type = c.type_text ?? c.type_name
    out.push({ name: c.name, type: typeof type === 'string' ? type : '', comment: typeof c.comment === 'string' && c.comment ? c.comment : null })
  }
  return out
}

/** The tooltip of a column row: its name and type, then the comment when there is one. */
export function columnTitle(c: PickColumn): string {
  const head = c.type ? `${c.name} ${c.type}` : c.name
  return c.comment ? `${head}\n${c.comment}` : head
}

/** The object paths whose column lists are open, after toggling one. Pure, so the store stays a one-liner. */
export function toggled(open: readonly string[], fullName: string): string[] {
  return open.includes(fullName) ? open.filter((n) => n !== fullName) : [...open, fullName]
}
