// The SQL editor's theme: every colour is a design token (CSS variable), so one theme serves light and dark and follows the stylesheet.
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import type { Extension } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { tags as t } from '@lezer/highlight'

const highlight = HighlightStyle.define([
  { tag: [t.keyword, t.operatorKeyword, t.modifier], color: 'var(--accent-strong)', fontWeight: 'var(--fw-strong)' },
  { tag: [t.string, t.special(t.string)], color: 'var(--ok)' },
  { tag: [t.number, t.bool, t.null, t.atom], color: 'var(--orange)' },
  { tag: [t.lineComment, t.blockComment, t.comment], color: 'var(--muted)', fontStyle: 'italic' },
  { tag: [t.typeName, t.className, t.function(t.variableName)], color: 'var(--purple)' },
  { tag: [t.operator, t.punctuation, t.bracket], color: 'var(--grey-700)' },
])

const base = EditorView.theme({
  '&': { color: 'var(--text)', backgroundColor: 'var(--surface)' },
  '.cm-content': { caretColor: 'var(--text)' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--text)' },
  // The drawn selection layer. CodeMirror's own rules for a focused editor are long selectors (and its dark grey is 1.07:1 on the dark surface), so these repeat the path.
  '.cm-selectionBackground, .cm-content ::selection': { backgroundColor: 'var(--sel-bg-code-inactive)' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, &.cm-focused .cm-content ::selection': { backgroundColor: 'var(--sel-bg-code)' },
  '&.cm-focused': { outline: 'none' },
  '.cm-selectionMatch': { backgroundColor: 'var(--sel-match)' },
  '.cm-searchMatch': { backgroundColor: 'var(--sel-match)', outline: '1px solid var(--accent)' },
  '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: 'var(--sel-bg-code)' },
  '&.cm-focused .cm-matchingBracket, .cm-matchingBracket': { backgroundColor: 'var(--sel-match)', outline: '1px solid var(--accent)' },
  '&.cm-focused .cm-nonmatchingBracket, .cm-nonmatchingBracket': { backgroundColor: 'var(--danger-soft)', outline: '1px solid var(--danger)' },
  '.cm-tooltip': { backgroundColor: 'var(--surface)', color: 'var(--text)', border: '1px solid var(--border)', boxShadow: 'var(--shadow-pop)' },
  '.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: 'var(--accent-soft)', color: 'var(--text)' },
  '.cm-completionDetail': { color: 'var(--muted)' },
})

/** The editor theme for the theme in force; dark also tells CodeMirror's own defaults (selection, cursor layers) which way to lean. */
export const cmTheme = (dark: boolean): Extension => [EditorView.theme({}, { dark }), base, syntaxHighlighting(highlight), EditorView.contentAttributes.of({ 'aria-label': 'SQL editor' })]
