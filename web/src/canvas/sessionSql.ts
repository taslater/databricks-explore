// Which statements need a SQL session (they set something later statements are meant to see), and which the Canvas refuses.
import { leadingWords } from './editor/statements'

const SETTERS = new Set(['declare', 'set', 'reset', 'use', 'call'])

/**
 * True for a statement that can leave something behind for the next one: a variable, a setting, the current catalog
 * or schema, a temporary object. Queries, DML and permanent DDL do not.
 */
export function needsSession(sql: string): boolean {
  const w = leadingWords(sql, 5)
  if (SETTERS.has(w[0])) return true
  if (w[0] === 'execute' && w[1] === 'immediate') return true
  if (w[0] === 'begin' || (w[1] === ':' && w[2] === 'begin')) return true
  return w[0] === 'create' && w.slice(1).some((x, i, rest) => (x === 'temp' || x === 'temporary') && rest.slice(0, i).every((y) => ['or', 'replace', 'global'].includes(y)))
}

/** Why the Canvas will not send a statement, or null. */
export function refusal(sql: string): string | null {
  const w = leadingWords(sql, 3)
  const opens = (w[0] === 'begin' || w[0] === 'start') && (w[1] === 'transaction' || w[1] === 'work' || w[1] === ';' || w.length === 1)
  if (!opens && !(w[0] === 'set' && w[1] === 'autocommit')) return null
  return 'A transaction over several statements is not supported on the Canvas. Put its statements in one BEGIN ATOMIC ... END block instead.'
}
