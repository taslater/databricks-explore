// Client-side SQL statement splitting for the query editor. No SQL parser: a small scanner that knows
// where strings, quoted identifiers, comments and BEGIN ... END blocks are, so a `;` inside them does not end a statement.

export interface Statement {
  /** Offset of the first character (leading comments count as part of the statement). */
  from: number
  /** Offset just past the last character, not counting the `;`. */
  to: number
  /** Offset just past the terminating `;`, or the end of the text when there is none. */
  end: number
  /** The text from `from` to `to`. */
  text: string
}

const isSpace = (c: string) => c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\f' || c === '\v'
const isIdentChar = (c: string | undefined) => c !== undefined && /[A-Za-z0-9_]/.test(c)

/** Statements inside a block that end in `END <word>`. That END closes them, not the block. */
const ENDS_OWN = new Set(['if', 'loop', 'while', 'for', 'repeat'])

/**
 * Follows the words of one statement to tell whether a `;` is inside a BEGIN ... END block. A block starts with BEGIN
 * (after an optional `label:`), or with the BEGIN of a CREATE PROCEDURE body. BEGIN TRANSACTION and a bare BEGIN are
 * ordinary statements. Inside a block, BEGIN and CASE open a level and END closes one.
 */
class BlockTracker {
  depth = 0
  private words: string[] = []
  private prev = ''

  /** `word` in lower case (or one punctuation character), and the word after it, or '' at a `;` or the end. */
  push(word: string, next: () => string): void {
    const { prev } = this
    this.prev = word
    if (prev === '.') return // a column: t.end
    if (this.depth > 0) {
      if (word === 'begin' || (word === 'case' && prev !== 'end')) this.depth++
      else if (word === 'end' && !ENDS_OWN.has(next())) this.depth--
      return
    }
    if (this.words.length < 5) this.words.push(word)
    if (word !== 'begin') return
    const w = this.words
    const first = (w.length === 1 && w[0] === 'begin') || (w.length === 3 && w[1] === ':' && w[2] === 'begin')
    if ((first && !['', 'transaction', 'work'].includes(next())) || (w[0] === 'create' && w.includes('procedure'))) this.depth = 1
  }
}

/** The word (lower case) or punctuation character at or after `i`, past spaces and comments. '' at a `;` or the end. */
function wordAfter(sql: string, i: number): string {
  const m = /^(?:\s|--[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)*(\w+|[^\s;])?/.exec(sql.slice(i, i + 2000))
  return m?.[1]?.toLowerCase() ?? ''
}

/**
 * Splits SQL on top-level semicolons. A BEGIN ... END block is one statement. Respects `'...'` and `"..."` strings (backslash escapes, `r'...'` raw
 * strings), `` `quoted` `` identifiers, `-- line` comments and nested slash-star block comments.
 * Segments with nothing but whitespace and comments are dropped, since there is nothing to run.
 */
export function splitStatements(sql: string): Statement[] {
  const out: Statement[] = []
  let segStart = 0
  let sawCode = false
  let block = new BlockTracker()
  let i = 0

  const flush = (terminatorAt: number | null) => {
    const end = terminatorAt === null ? sql.length : terminatorAt + 1
    if (sawCode) {
      let from = segStart
      let to = terminatorAt === null ? sql.length : terminatorAt
      while (from < to && isSpace(sql[from])) from++
      while (to > from && isSpace(sql[to - 1])) to--
      out.push({ from, to, end, text: sql.slice(from, to) })
    }
    segStart = end
    sawCode = false
    block = new BlockTracker()
  }

  while (i < sql.length) {
    const c = sql[i]
    const next = sql[i + 1]
    if (c === '-' && next === '-') {
      while (i < sql.length && sql[i] !== '\n') i++
    } else if (c === '/' && next === '*') {
      let depth = 1
      i += 2
      while (i < sql.length && depth > 0) {
        if (sql[i] === '/' && sql[i + 1] === '*') {
          depth++
          i += 2
        } else if (sql[i] === '*' && sql[i + 1] === '/') {
          depth--
          i += 2
        } else i++
      }
    } else if (c === "'" || c === '"' || c === '`') {
      sawCode = true
      block.push(c, () => '')
      const raw = (c === "'" || c === '"') && /[rR]/.test(sql[i - 1] ?? '') && !isIdentChar(sql[i - 2])
      i++
      while (i < sql.length && sql[i] !== c) {
        i += sql[i] === '\\' && c !== '`' && !raw ? 2 : 1
      }
      i++ // the closing quote (or past the end when unterminated)
    } else if (c === ';') {
      if (block.depth === 0) flush(i)
      else block.push(c, () => '')
      i++
    } else if (isIdentChar(c)) {
      sawCode = true
      const from = i
      while (isIdentChar(sql[i])) i++
      const at = i
      block.push(sql.slice(from, i).toLowerCase(), () => wordAfter(sql, at))
    } else {
      if (!isSpace(c)) block.push(c, () => '')
      if (!isSpace(c)) sawCode = true
      i++
    }
  }
  flush(null)
  return out
}

/**
 * The statement a cursor at `pos` belongs to: the one that contains it, counting its `;`. In a gap between
 * statements it is the previous statement, or the first when the cursor is before everything.
 */
export function statementAt(statements: Statement[], pos: number): Statement | null {
  if (statements.length === 0) return null
  const inside = statements.find((s) => pos >= s.from && pos <= s.end)
  if (inside) return inside
  const before = statements.filter((s) => s.end <= pos)
  return before.length > 0 ? before[before.length - 1] : statements[0]
}

/** The first `max` words (lower case) and punctuation characters of a statement, without comments. */
export function leadingWords(sql: string, max: number): string[] {
  const code = sql.replace(/--[^\n]*/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ')
  return (code.match(/\w+|[^\s\w]/g) ?? []).slice(0, max).map((w) => w.toLowerCase())
}

export type RunMode = 'current' | 'all'

export interface RunPlan {
  /** SQL to run, in order, without terminating semicolons. */
  sqls: string[]
  /** Editor ranges to highlight as having run. */
  ranges: Array<{ from: number; to: number }>
}

/**
 * What a run does. `current`: the selection if there is one, otherwise the statement under the cursor.
 * `all`: every statement in order. A selection that holds several statements runs as a script.
 */
export function planRun(doc: string, selFrom: number, selTo: number, mode: RunMode): RunPlan {
  const empty: RunPlan = { sqls: [], ranges: [] }
  if (mode === 'all') {
    const all = splitStatements(doc)
    return { sqls: all.map((s) => s.text), ranges: all.map((s) => ({ from: s.from, to: s.to })) }
  }
  if (selFrom !== selTo) {
    const parts = splitStatements(doc.slice(selFrom, selTo))
    return {
      sqls: parts.map((s) => s.text),
      ranges: parts.map((s) => ({ from: selFrom + s.from, to: selFrom + s.to })),
    }
  }
  const at = statementAt(splitStatements(doc), selFrom)
  return at ? { sqls: [at.text], ranges: [{ from: at.from, to: at.to }] } : empty
}
