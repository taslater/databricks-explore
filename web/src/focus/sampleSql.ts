// The SQL behind a sample, and the key that says whether a sample still matches its step. Pure functions.
import { whereEquals } from '../canvas/grid/actions'
import type { SqlStep } from '../api/types'

/** How one step is sampled. Empty text means no filter or no order. */
export interface StepSettings {
  where: string
  orderBy: string
  limit: number
}

export const LIMITS = [10, 50, 200, 1000]
export const DEFAULT_SETTINGS: StepSettings = { where: '', orderBy: '', limit: 10 }

/** One value followed through every step that has its column. */
export interface Follow {
  column: string
  /** `customer_id = 42` */
  predicate: string
}

export function followValue(column: string, type: string, value: string | null): Follow {
  return { column, predicate: whereEquals(column, type, value).replace(/^WHERE /, '') }
}

const hasColumn = (columns: string[] | null, name: string) => columns !== null && columns.some((c) => c.toLowerCase() === name.toLowerCase())

/** True when the step is filtered to the followed value: its columns are known and the column is one of them. */
export function followed(follow: Follow | null, columns: string[] | null): follow is Follow {
  return follow !== null && hasColumn(columns, follow.column)
}

/** The WHERE conditions in force: the step's own, and the followed value. */
export function conditions(settings: StepSettings, follow: Follow | null): string[] {
  return [settings.where.trim(), follow?.predicate ?? ''].filter((c) => c !== '')
}

/** Each condition sits on lines of its own in brackets, so a trailing comment or an OR in one cannot reach the next. */
function whereClause(list: string[]): string {
  if (list.length === 0) return ''
  if (list.length === 1 && !/--|\/\*|;/.test(list[0])) return `\nWHERE ${list[0]}`
  return `\nWHERE ${list.map((c) => `(\n${c}\n)`).join(' AND ')}`
}

/** The statement a sample runs. It asks for one row more than it shows, to know whether there are more. */
export function sampleSql(sql: string, settings: StepSettings, follow: Follow | null): string {
  const order = settings.orderBy.trim()
  return `${sql}${whereClause(conditions(settings, follow))}${order ? `\nORDER BY ${order}` : ''}\nLIMIT ${settings.limit + 1}`
}

/** The statement that counts the rows of a step under its filter. */
export function countSql(sql: string, settings: StepSettings, follow: Follow | null): string {
  return `SELECT count(*) AS n FROM (\n${sql}${whereClause(conditions(settings, follow))}\n) AS counted`
}

const SEP = '\u0001'

/** Two samples with the same key show the same query of the same workspace. */
export function sampleKey(profile: string | null, stepKey: string, settings: StepSettings, follow: Follow | null): string {
  return [profile ?? '', stepKey, conditions(settings, follow).join(' AND '), settings.orderBy.trim(), settings.limit].join(SEP)
}

export function countKey(profile: string | null, stepKey: string, settings: StepSettings, follow: Follow | null): string {
  return [profile ?? '', stepKey, conditions(settings, follow).join(' AND '), 'count'].join(SEP)
}

/** The innermost step at a position of the script, or null between statements. */
export function stepAt(steps: SqlStep[], pos: number): SqlStep | null {
  let best: SqlStep | null = null
  for (const s of steps) {
    if (pos < s.from || pos > s.to) continue
    if (best === null || s.to - s.from < best.to - best.from) best = s
  }
  return best
}

/** Every step `id` reads, directly or through other steps. */
export function upstreamOf(steps: SqlStep[], id: string): Set<string> {
  const byId = new Map(steps.map((s) => [s.id, s]))
  const seen = new Set<string>()
  const visit = (at: string) => {
    for (const input of byId.get(at)?.inputs ?? []) {
      if (input.kind !== 'step' || seen.has(input.id)) continue
      seen.add(input.id)
      visit(input.id)
    }
  }
  visit(id)
  return seen
}
