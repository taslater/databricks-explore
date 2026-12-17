// Selection and focus rules: what selected text and a focused control look like, measured on the real page. See README.md.
// selection-contrast: the highlight must be the app's own (not the browser's or the system's), selected text must read on it (4.5:1) and it must
// show against what is around it (3:1 aim). focus-contrast: a keyboard-focused control needs a ring of 3:1 against its surroundings.
import { expect, type Page } from '@playwright/test'
import { openFact, start } from '../e2e/helpers'

export type SelIssue = { kind: string; sel: string; detail: string; severity: 'high' | 'medium' | 'low' }
export type SelectionOptions = { cm?: boolean; grid?: boolean }

/** Thresholds, exported for the README table and the tests: [text on highlight, highlight on its surroundings (aim)]. */
export const SELECTION_TARGETS = { text: 4.5, syntax: 3, surface: 3, codeSurface: 1.75, inactiveSurface: 1.4, matchSurface: 1.3, focusRing: 3 }

/** Colour helpers shared by the page-side functions below (each is serialised on its own, so they carry a copy). */
const HELPERS = `
  const parse = (s) => {
    let m = /^rgba?\\(([^)]+)\\)$/.exec(s)
    if (m) { const p = m[1].split(/[\\s,/]+/).filter(Boolean).map(Number); return p.length >= 3 && p.every((x) => !Number.isNaN(x)) ? [p[0], p[1], p[2], p[3] ?? 1] : null }
    m = /^color\\(srgb ([^)]+)\\)$/.exec(s)
    if (m) { const p = m[1].split(/[\\s/]+/).filter(Boolean).map(Number); return p.length >= 3 && p.every((x) => !Number.isNaN(x)) ? [p[0] * 255, p[1] * 255, p[2] * 255, p[3] ?? 1] : null }
    return null
  }
  const over = (top, under) => {
    const a = top[3] + under[3] * (1 - top[3])
    if (a <= 0) return [0, 0, 0, 0]
    const ch = (i) => (top[i] * top[3] + under[i] * under[3] * (1 - top[3])) / a
    return [ch(0), ch(1), ch(2), a]
  }
  const lum = (c) => { const f = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]) }
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) }
  const hex = (c) => '#' + [c[0], c[1], c[2]].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')
  const r2 = (n) => Math.round(n * 100) / 100
  const name = (e) => {
    const one = (x) => { let s = x.tagName.toLowerCase(); const t = x.getAttribute('data-testid'); if (x.id && x.id.length < 30) s += '#' + x.id; else if (t) s += '[data-testid=' + t + ']'; else { const c = [...x.classList].filter((y) => y.length < 32).slice(0, 2); if (c.length) s += '.' + c.join('.') } return s }
    const p = e.parentElement
    return (p && p !== document.body ? one(p) + ' > ' : '') + one(e)
  }
  /** The opaque colour behind e: ancestors blended until one is opaque, the page's canvas colour under them; null when a background-image is involved. */
  const backdrop = (e) => {
    const layers = []
    for (let n = e; n; n = n.parentElement) {
      const cs = getComputedStyle(n)
      if (cs.backgroundImage !== 'none') return null
      const c = parse(cs.backgroundColor)
      if (!c) return null
      if (c[3] > 0) { layers.push(c); if (c[3] >= 1) break }
    }
    let acc = /dark/.test(getComputedStyle(document.documentElement).colorScheme) ? [18, 18, 18, 1] : [255, 255, 255, 1]
    for (let i = layers.length - 1; i >= 0; i--) acc = over(layers[i], acc)
    return acc
  }
`

/** Runs in the page: the highlight each piece of selectable text would get from its computed ::selection style. */
const PAGE_SELECTION = `(() => {
  ${HELPERS}
  const out = []
  const seen = new Set()
  const vw = innerWidth, vh = innerHeight
  for (const e of [...document.body.getElementsByTagName('*')].slice(0, 6000)) {
    if (e.closest('svg,.cm-editor,.ag-root,button,[role=button],[role=tab],[role=menuitem]') || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|BR|HEAD|META|LINK)$/.test(e.tagName)) continue
    const field = /^(INPUT|TEXTAREA)$/.test(e.tagName) && !['checkbox', 'radio', 'range', 'hidden', 'color', 'file', 'button', 'submit'].includes(e.type)
    const own = [...e.childNodes].some((n) => n.nodeType === 3 && (n.textContent || '').trim())
    if (!own && !(field && e.value)) continue
    const cs = getComputedStyle(e)
    if (cs.display === 'none' || cs.visibility !== 'visible' || cs.opacity === '0' || cs.userSelect === 'none' || cs.webkitUserSelect === 'none') continue
    const r = e.getBoundingClientRect()
    if (r.width <= 0 || r.height <= 0 || r.right <= 0 || r.bottom <= 0 || r.left >= vw || r.top >= vh) continue
    if (e.closest(':disabled,[inert],[aria-hidden=true]')) continue
    const ss = getComputedStyle(e, '::selection')
    const bgRaw = parse(ss.backgroundColor)
    const under = backdrop(e)
    if (!under) continue
    const key = name(e) + '|' + ss.backgroundColor + '|' + ss.color + '|' + hex(under)
    if (seen.has(key)) continue
    seen.add(key)
    if (!bgRaw || bgRaw[3] === 0) { out.push({ kind: 'page', sel: name(e), none: true, detail: 'no ::selection background: the browser picks the highlight (on Windows, the system colour)' }); continue }
    const bg = over(bgRaw, under)
    const fgRaw = parse(ss.color) || parse(cs.color)
    const fg = fgRaw ? over(fgRaw, bg) : null
    out.push({ kind: 'page', sel: name(e), text: fg ? r2(ratio(fg, bg)) : null, surface: r2(ratio(bg, under)), fg: fg && hex(fg), bg: hex(bg), under: hex(under) })
  }
  return out
})()`

/** Runs in the page: each CodeMirror highlight that exists right now, against the editor's background and every text colour of its lines. */
const CM_HIGHLIGHTS = `(() => {
  ${HELPERS}
  const out = []
  for (const ed of document.querySelectorAll('.cm-editor')) {
    const r = ed.getBoundingClientRect()
    if (r.width <= 0 || r.height <= 0) continue
    const focused = ed.classList.contains('cm-focused')
    const content = ed.querySelector('.cm-content')
    const under = content && backdrop(content)
    if (!under) continue
    const base = parse(getComputedStyle(content).color)
    const texts = new Map()
    for (const s of ed.querySelectorAll('.cm-line span')) {
      const c = parse(getComputedStyle(s).color)
      if (c) texts.set(hex(c), c)
    }
    const kinds = [
      ['.cm-selectionBackground', focused ? 'editor selection (focused)' : 'editor selection (no focus)', focused ? 'codeSurface' : 'inactiveSurface', false],
      ['.cm-selectionMatch', 'editor selection match', 'matchSurface', true],
      ['.cm-searchMatch:not(.cm-searchMatch-selected)', 'editor search match', 'matchSurface', true],
      ['.cm-searchMatch-selected', 'editor search match (current)', 'codeSurface', true],
      ['.cm-matchingBracket', 'editor matching bracket', 'matchSurface', true],
    ]
    for (const [css, kind, target, onText] of kinds) {
      const el = ed.querySelector(css)
      if (!el) continue
      const bgRaw = parse(getComputedStyle(el).backgroundColor)
      if (!bgRaw || bgRaw[3] === 0) { out.push({ kind, sel: name(el), none: true, target, detail: 'no background of its own' }); continue }
      const bg = over(bgRaw, under)
      let worst = null
      for (const [h, c] of texts) { const q = ratio(over(c, bg), bg); if (!worst || q < worst.q) worst = { q, h } }
      out.push({ kind, sel: name(el), text: base && r2(ratio(over(base, bg), bg)), fg: base && hex(over(base, bg)), syntax: worst && r2(worst.q), syntaxFg: worst && worst.h, surface: r2(ratio(bg, under)), bg: hex(bg), under: hex(under), target })
    }
  }
  return out
})()`

/** Runs in the page: the selected cells of the results grid, text colour and fill against the unselected cell next to them. */
const GRID_SELECTION = `(() => {
  ${HELPERS}
  const out = []
  for (const grid of document.querySelectorAll('.qw-grid')) {
    const cell = grid.querySelector('.ag-cell.qw-sel:not(.qw-active)') || grid.querySelector('.ag-cell.qw-sel')
    const plain = grid.querySelector('.ag-cell:not(.qw-sel):not(.qw-gutter)')
    if (!cell || !plain) continue
    const under = backdrop(plain)
    const own = parse(getComputedStyle(cell).backgroundColor)
    if (!under || !own) continue
    const bg = over(own, backdrop(cell.parentElement) || under)
    const fg = parse(getComputedStyle(cell).color)
    out.push({ kind: 'grid cell selection', sel: name(cell), text: fg && r2(ratio(over(fg, bg), bg)), fg: fg && hex(over(fg, bg)), surface: r2(ratio(bg, under)), bg: hex(bg), under: hex(under), target: 'surface' })
  }
  return out
})()`

type Raw = { kind: string; sel: string; none?: boolean; detail?: string; text?: number | null; syntax?: number | null; syntaxFg?: string | null; surface?: number; fg?: string | null; bg?: string; under?: string; target?: keyof typeof SELECTION_TARGETS }

/** Every measurement taken since the last call (not only the failures): the ratios behind the findings. */
const measured: Raw[] = []
export const takeMeasured = (): Raw[] => measured.splice(0)

function toIssues(raws: Raw[]): SelIssue[] {
  const out: SelIssue[] = []
  measured.push(...raws)
  for (const r of raws) {
    if (r.none) {
      // Page text with no highlight of its own is one cause: name it once, with how many pieces of text it covers.
      const n = raws.filter((x) => x.kind === r.kind && x.none).length
      const detail = (r.detail ?? 'no highlight') + (r.kind === 'page' ? ' (' + n + ' pieces of text on this page, first ' + raws.filter((x) => x.kind === r.kind && x.none)[0].sel + ')' : '')
      out.push({ kind: r.kind, sel: r.kind === 'page' ? '::selection' : r.sel, detail, severity: 'high' })
      continue
    }
    if (r.text != null && r.text < SELECTION_TARGETS.text)
      out.push({ kind: r.kind, sel: r.sel, severity: 'high', detail: 'selected text ' + r.fg + ' on the highlight ' + r.bg + ' is ' + r.text + ':1, needs ' + SELECTION_TARGETS.text + ':1' })
    if (r.syntax != null && r.syntax < SELECTION_TARGETS.syntax)
      out.push({ kind: r.kind, sel: r.sel, severity: 'low', detail: 'syntax colour ' + r.syntaxFg + ' on the highlight ' + r.bg + ' is ' + r.syntax + ':1, aim ' + SELECTION_TARGETS.syntax + ':1' })
    const need = SELECTION_TARGETS[r.target ?? 'surface']
    if (r.surface != null && r.surface < need)
      out.push({ kind: r.kind, sel: r.sel, severity: r.surface < need * 0.65 ? 'medium' : 'low', detail: 'highlight ' + r.bg + ' on its surroundings ' + r.under + ' is ' + r.surface + ':1, aim ' + need + ':1' })
  }
  return out
}

/** The highlight of plain page text, inputs and textareas: from each element's computed ::selection style. */
export async function pageSelectionIssues(page: Page): Promise<SelIssue[]> {
  return toIssues((await page.evaluate(PAGE_SELECTION).catch(() => [])) as Raw[])
}

/** The highlights CodeMirror is drawing right now (the caller makes the selection, a match, a search; see selectionSurfaces). */
export async function editorHighlightIssues(page: Page): Promise<SelIssue[]> {
  return toIssues((await page.evaluate(CM_HIGHLIGHTS).catch(() => [])) as Raw[])
}

/** The grid's selected cells, now. */
export async function gridSelectionIssues(page: Page): Promise<SelIssue[]> {
  return toIssues((await page.evaluate(GRID_SELECTION).catch(() => [])) as Raw[])
}

/**
 * Selects text in every kind of surface on the page it is given (an open Canvas with a query window that has run) and measures it.
 * The editor gets a selection (focused, then not), a selection match, a search match and a bracket match; the grid gets a range.
 */
export async function selectionSurfaces(page: Page, opts: SelectionOptions = { cm: true, grid: true }): Promise<SelIssue[]> {
  const issues: SelIssue[] = [...(await pageSelectionIssues(page))]
  if (opts.cm !== false) {
    const content = page.locator('.cm-content').first()
    if (await content.isVisible().catch(() => false)) {
      await content.click()
      await page.keyboard.press('ControlOrMeta+a')
      await page.keyboard.type('aa bb aa bb (aa)')
      await page.keyboard.press('Home')
      await page.keyboard.press('Shift+ArrowRight')
      await page.keyboard.press('Shift+ArrowRight') // "aa" selected: the other two are selection matches
      await page.locator('.cm-selectionMatch').first().waitFor({ timeout: 3000 }).catch(() => {})
      issues.push(...(await editorHighlightIssues(page))) // selection + match, focused
      await page.keyboard.press('ControlOrMeta+a')
      await page.keyboard.press('ControlOrMeta+f')
      await page.keyboard.type('bb')
      await page.locator('.cm-searchMatch').first().waitFor({ timeout: 3000 }).catch(() => {})
      issues.push(...(await editorHighlightIssues(page))) // search matches, current match
      await page.keyboard.press('Escape')
      await content.click()
      await page.keyboard.press('End')
      await page.keyboard.press('ArrowLeft') // beside ')' : the bracket pair
      issues.push(...(await editorHighlightIssues(page)))
      await page.keyboard.press('ControlOrMeta+a')
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
      issues.push(...(await editorHighlightIssues(page))) // the selection with the editor not focused
    }
  }
  if (opts.grid !== false) {
    const cells = page.locator('.qw-grid .ag-cell:not(.qw-gutter)')
    if ((await cells.count()) >= 2) {
      await cells.first().click()
      for (const k of ['Shift+ArrowRight', 'Shift+ArrowRight', 'Shift+ArrowDown']) await page.keyboard.press(k) // extends the range from the clicked cell
      await page.locator('.qw-grid .ag-cell.qw-sel:not(.qw-active)').first().waitFor({ timeout: 5000 }).catch(() => {})
      await page.waitForTimeout(500) // the cells fade their fill in
      issues.push(...(await gridSelectionIssues(page)))
    }
  }
  return dedupe(issues)
}

/** One finding per kind and detail: the same pair of colours on twenty pieces of text is one cause, named by its first piece. */
const dedupe = (list: SelIssue[]) => [...new Map(list.map((i) => [i.kind + '|' + (i.kind === 'page' ? '' : i.sel) + '|' + i.detail, i])).values()]

/** Runs in the page: focuses each kind of control the way the keyboard does and measures its ring against what surrounds the control. */
const FOCUS_RINGS = `(() => {
  ${HELPERS}
  const out = []
  const seen = new Set()
  const sel = 'button,a[href],input,select,textarea,[role=button],[role=tab],[role=menuitem],[role=option],[tabindex="0"],summary'
  const vw = innerWidth, vh = innerHeight
  for (const e of [...document.querySelectorAll(sel)].slice(0, 400)) {
    if (e.matches(':disabled,[aria-disabled=true]') || e.closest('[inert],[aria-hidden=true],svg') || e.matches('.ag-row,.ag-header-row,.react-flow__node')) continue // rows and nodes are focus containers: the grid and the graph draw their own focus marks
    const cs0 = getComputedStyle(e)
    const r = e.getBoundingClientRect()
    if (cs0.display === 'none' || cs0.visibility !== 'visible' || cs0.opacity === '0' || r.width < 4 || r.height < 4 || r.right <= 0 || r.bottom <= 0 || r.left >= vw || r.top >= vh) continue
    if (['checkbox', 'radio', 'range', 'color', 'file'].includes(e.type)) continue
    const sig = e.tagName + '.' + [...e.classList].sort().join('.') + '|' + e.getAttribute('role')
    if (seen.has(sig)) continue
    seen.add(sig)
    if (out.length >= 80) break
    const before = { box: cs0.boxShadow, border: cs0.borderTopColor, bg: cs0.backgroundColor }
    e.focus({ focusVisible: true, preventScroll: true })
    if (!e.matches(':focus-visible')) { e.blur(); continue }
    const cs = getComputedStyle(e)
    const around = backdrop(e.parentElement || e)
    let ring = null, how = ''
    if (cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0) { ring = parse(cs.outlineColor); how = 'outline ' + cs.outlineWidth }
    else if (cs.boxShadow !== 'none' && cs.boxShadow !== before.box) { const m = /(rgba?\\([^)]+\\))/.exec(cs.boxShadow); ring = m && parse(m[1]); how = 'box-shadow' }
    const own = backdrop(e)
    const changed = cs.borderTopColor !== before.border || cs.backgroundColor !== before.bg
    e.blur()
    if (!around) continue
    if (!ring) { out.push({ sel: name(e), none: true, changed }); continue }
    const c = over(ring, around)
    out.push({ sel: name(e), how, ring: hex(c), around: hex(around), q: r2(ratio(c, around)), inside: own && r2(ratio(c, own)) })
  }
  return out
})()`

/** Focus rings: each kind of control, focused by keyboard, needs a ring that shows (3:1) against the surface around it. */
export async function focusIssues(page: Page): Promise<SelIssue[]> {
  const raws = (await page.evaluate(FOCUS_RINGS).catch(() => [])) as { sel: string; none?: boolean; changed?: boolean; how?: string; ring?: string; around?: string; q?: number }[]
  const out: SelIssue[] = []
  for (const r of raws) {
    if (r.none) out.push({ kind: 'focus', sel: r.sel, severity: r.changed ? 'low' : 'medium', detail: r.changed ? 'no focus ring; only the border or fill changes' : 'no focus indicator (no outline, no ring) when focused by keyboard' })
    else if ((r.q ?? 99) < SELECTION_TARGETS.focusRing) out.push({ kind: 'focus', sel: r.sel, severity: 'medium', detail: 'focus ring (' + r.how + ') ' + r.ring + ' on ' + r.around + ' is ' + r.q + ':1, needs ' + SELECTION_TARGETS.focusRing + ':1' })
  }
  return dedupe(out)
}

/** A Canvas with one query window that has run, so an editor and a results grid are on the page. */
export async function canvasWithResults(page: Page) {
  await start(page)
  await page.getByRole('tab', { name: 'Canvas' }).click()
  await page.getByRole('button', { name: '+ Query window' }).click()
  const win = page.locator('.react-flow__node-query')
  await win.locator('.cm-content').click()
  await page.keyboard.type('SELECT * FROM demo_lake.gold.dim_store LIMIT 6')
  await win.getByRole('button', { name: 'Run', exact: true }).click()
  await expect(win.locator('.ag-row')).toHaveCount(6)
}

/** The whole probe on a fresh page (colour scheme already emulated): every selection surface on the Canvas, then text selection and focus rings on the Graph, Concepts and Ask. */
export async function selectionAndFocus(page: Page): Promise<{ selection: SelIssue[]; focus: SelIssue[] }> {
  await canvasWithResults(page)
  const selection = await selectionSurfaces(page)
  const focus = await focusIssues(page)
  await page.getByRole('tab', { name: 'Graph' }).click()
  await openFact(page)
  for (const tab of ['Graph', 'Concepts', 'Ask']) {
    if (tab !== 'Graph') await page.getByRole('tab', { name: tab }).click()
    selection.push(...(await selectionSurfaces(page, { cm: false, grid: false })))
    focus.push(...(await focusIssues(page)))
  }
  return { selection: dedupe(selection), focus: dedupe(focus) }
}
