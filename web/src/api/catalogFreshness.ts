// After a refresh the server drops its cached column reads in that scope (dbx.Explorer._drop_objects), so the page only
// has to forget its own copies: the next read of a table in the scope goes to the workspace.
import type { QueryClient } from '@tanstack/react-query'

const inScope = (scope: string, fullName: string) => scope === '' || fullName === scope || fullName.startsWith(`${scope}.`)

/** Marks the cached object reads inside `scope` stale: '' for everything, 'cat', 'cat.schema', or one full table name. */
export function invalidateObjects(qc: QueryClient, profile: string | null, scope: string): void {
  if (profile === null) return
  void qc.invalidateQueries({
    queryKey: ['object', profile],
    predicate: (q) => typeof q.queryKey[2] === 'string' && inScope(scope, q.queryKey[2]),
  })
}
