// How old the list in the picker is: "Read 3 hours ago", ticking, with the exact time in the tooltip. Sits under the refresh button.
import { useEffect, useState } from 'react'
import { useCatalogs, useNames, useObjects, useSchemas } from '../api/hooks'
import { relativeTime } from '../canvas/snapshot'
import { useUiStore } from '../store/uiStore'

const TICK_MS = 30_000

/** What each level of the list is called, for the tooltip. */
const LEVELS = { catalogs: 'The list of catalogs', schemas: 'The list of schemas', objects: 'The list of tables and views', names: 'The list of all names' }

/** The age of the list on screen. Refreshing the picker re-reads it, and the age follows. Columns are re-read after a refresh, when first used. */
export function CatalogAge() {
  const mode = useUiStore((s) => s.pickMode)
  const drill = useUiStore((s) => s.drill)
  const catalogs = useCatalogs()
  const schemas = useSchemas(drill.catalog)
  const objects = useObjects(drill.catalog, drill.schema)
  const names = useNames(mode === 'search')
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), TICK_MS)
    return () => clearInterval(id)
  }, [])

  const level = mode === 'search' ? 'names' : mode !== 'drill' || !drill.catalog ? 'catalogs' : !drill.schema ? 'schemas' : 'objects'
  const fetchedAt = { catalogs, schemas, objects, names }[level].data?.fetched_at
  if (!fetchedAt) return null
  const exact = new Date(fetchedAt)
  const when = Number.isNaN(exact.getTime()) ? fetchedAt : exact.toLocaleString()
  return (
    <div
      className="hint catalog-age"
      data-testid="catalog-age"
      title={`${LEVELS[level]} was read from the workspace on ${when}. Refresh (↻) reads it again, and re-reads the columns of its tables when you next use them.`}
    >
      Read {relativeTime(fetchedAt, now)}
    </div>
  )
}
