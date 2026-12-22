// What the Focus editor draws over the SQL: the active step's lines, a state badge after each step's name, names that can be hovered,
// and the hover preview itself.
import { StateEffect, StateField, type Extension, type Range } from '@codemirror/state'
import { Decoration, EditorView, hoverTooltip, WidgetType, type DecorationSet } from '@codemirror/view'
import type { SqlStep } from '../api/types'

export interface Badge {
  text: string
  tone: string
}

export interface MarkInput {
  steps: SqlStep[]
  /** Every hoverable place: step names, and where the script names a step, a table or a window. */
  names: Array<{ from: number; to: number; id: string }>
  badges: Record<string, Badge>
  activeId: string | null
}

export const setMarks = StateEffect.define<MarkInput>()

class BadgeWidget extends WidgetType {
  readonly id: string
  readonly name: string
  readonly badge: Badge
  readonly onPick: (id: string) => void

  constructor(id: string, name: string, badge: Badge, onPick: (id: string) => void) {
    super()
    this.id = id
    this.name = name
    this.badge = badge
    this.onPick = onPick
  }

  eq(o: BadgeWidget) {
    return o.id === this.id && o.badge.text === this.badge.text && o.badge.tone === this.badge.tone && o.name === this.name
  }

  toDOM() {
    const el = document.createElement('span')
    el.className = `fx-badge ${this.badge.tone}`
    el.textContent = this.badge.text
    el.title = `Show ${this.name}`
    el.addEventListener('mousedown', (e) => {
      e.preventDefault()
      this.onPick(this.id)
    })
    return el
  }
}

interface Drawn {
  deco: DecorationSet
  names: DecorationSet
}

function draw(input: MarkInput, doc: { length: number; lineAt: (p: number) => { from: number; to: number } }, onPick: (id: string) => void): Drawn {
  const out: Range<Decoration>[] = []
  const inside = (a: number, b: number) => a >= 0 && b <= doc.length && a < b
  const active = input.steps.find((s) => s.id === input.activeId)
  if (active && inside(active.from, active.to)) {
    // The CTEs in front of a query are steps of their own, so their lines are not part of this one.
    const ctes = input.steps.filter((s) => s.kind === 'cte' && s.id !== active.id && s.from >= active.from && s.to <= active.to)
    for (let p = active.from; p <= active.to; ) {
      const line = doc.lineAt(p)
      if (!ctes.some((c) => c.from <= line.to && c.to >= line.from)) out.push(Decoration.line({ class: 'fx-active-line' }).range(line.from))
      p = line.to + 1
    }
  }
  for (const s of input.steps) {
    const badge = input.badges[s.id]
    if (!badge || !inside(s.name_from, s.name_to)) continue
    out.push(Decoration.widget({ widget: new BadgeWidget(s.id, s.name, badge, onPick), side: 1 }).range(doc.lineAt(s.name_from).to))
  }
  const names = input.names
    .filter((n) => inside(n.from, n.to))
    .map((n) => Decoration.mark({ class: 'fx-name', id: n.id }).range(n.from, n.to))
  return { deco: Decoration.set(out, true), names: Decoration.set(names, true) }
}

/** The step, table or window named at a position of the document, with its range. */
function nameAt(names: DecorationSet, pos: number): { from: number; to: number; id: string } | null {
  let hit: { from: number; to: number; id: string } | null = null
  names.between(pos, pos, (from, to, deco) => {
    hit = { from, to, id: deco.spec.id as string }
    return false
  })
  return hit
}

/**
 * The extension. `onPick` runs when a badge is clicked. `preview` draws the hover box for an id into an element and returns what
 * to call when the box closes, or null when there is nothing to show.
 */
export function stepMarks(onPick: (id: string) => void, preview: (id: string, into: HTMLElement) => (() => void) | null): Extension {
  const field = StateField.define<Drawn>({
    create: () => ({ deco: Decoration.none, names: Decoration.none }),
    update(value, tr) {
      let next = tr.docChanged ? { deco: value.deco.map(tr.changes), names: value.names.map(tr.changes) } : value
      for (const e of tr.effects) if (e.is(setMarks)) next = draw(e.value, tr.state.doc, onPick)
      return next
    },
    provide: (f) => [EditorView.decorations.from(f, (v) => v.deco), EditorView.decorations.from(f, (v) => v.names)],
  })
  const hover = hoverTooltip(
    (view, pos) => {
      const hit = nameAt(view.state.field(field).names, pos)
      if (!hit) return null
      return {
        pos: hit.from,
        end: hit.to,
        above: false,
        create: () => {
          const dom = document.createElement('div')
          const done = preview(hit.id, dom)
          return { dom, destroy: () => done?.() }
        },
      }
    },
    { hoverTime: 200 },
  )
  return [field, hover]
}
