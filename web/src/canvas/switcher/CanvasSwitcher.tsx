import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { listCanvasDetails } from '../../api/canvasManage'
import { useCanvasStore } from '../../store/canvasStore'
import { useSketchStore } from '../../sketch/sketchStore'
import { ConfirmDialog } from '../../shared/Dialog'
import { usePersistStore } from '../persistence/persistStore'
import { useSyncStore } from '../persistence/syncStore'
import type { CanvasPersistence } from '../persistence/useCanvasPersistence'
import { InlineName } from './InlineName'
import { FILTER_FROM, filterListings, modifiedText, sortListings } from './switcherLogic'
import './switcher.css'

const LIST_POLL_MS = 5000
const UNDO_MS = 10_000

/** What the status area next to the name says after a delete, a restore or a failure. */
type Note = { kind: 'deleted'; name: string; trash: string; wasOpen: boolean } | { kind: 'restored'; name: string } | { kind: 'error'; text: string }

type Pending = null | { kind: 'open'; name: string } | { kind: 'new' }

interface CanvasSwitcherProps {
  persistence: CanvasPersistence
  /** Opens the Save as dialog. Double-clicking the name of a canvas with no name yet does this. */
  onSaveAs: () => void
}

/**
 * The canvas name in the toolbar, and the menu behind it: every saved canvas (current one marked, newest first, with its
 * last-modified time), a filter box when there are many, New canvas, and Rename and Delete on each row. Picking a canvas opens
 * it at once. A delete goes to the server's trash and the status area offers Undo. Double-click the name to rename it in place.
 */
export function CanvasSwitcher({ persistence, onSaveAs }: CanvasSwitcherProps) {
  const canvasName = useCanvasStore((s) => s.canvasName)
  const hasContent = useCanvasStore((s) => s.windows.length) + useSketchStore((s) => s.nodes.length) > 0
  const phase = usePersistStore((s) => s.phase)
  const conflict = useSyncStore((s) => s.conflict)
  const listing = useQuery({
    queryKey: ['canvases', 'detail'],
    queryFn: listCanvasDetails,
    refetchOnWindowFocus: 'always',
    refetchInterval: LIST_POLL_MS,
  })
  const [open, setOpen] = useState(false)
  const [filter, setFilter] = useState('')
  const [renaming, setRenaming] = useState<string | null>(null) // a row's canvas name, or CURRENT for the name in the bar
  const [pending, setPending] = useState<Pending>(null)
  const [note, setNote] = useState<Note | null>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)

  const all = listing.data ?? []
  const names = all.map((l) => l.name)
  const rows = filterListings(sortListings(all), filter)
  const showFilter = all.length >= FILTER_FROM
  const unnamedWork = canvasName === null && hasContent
  // Work that only this page holds and the switch itself would drop: an unnamed canvas, or a save that failed or was refused.
  const atRisk = unnamedWork || (canvasName !== null && (phase === 'error' || conflict !== null))

  useEffect(() => {
    if (note?.kind !== 'deleted' && note?.kind !== 'restored') return
    const t = setTimeout(() => setNote(null), UNDO_MS)
    return () => clearTimeout(t)
  }, [note])

  useEffect(() => {
    if (!open) return
    void listing.refetch() // an agent may have added or removed canvases
    const away = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) closeMenu(false)
    }
    window.addEventListener('mousedown', away)
    return () => window.removeEventListener('mousedown', away)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  /** The things the arrow keys visit, in order: the filter, New canvas, each canvas. */
  function stops(): HTMLElement[] {
    return Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[data-cs-stop]') ?? [])
  }

  useEffect(() => {
    if (!open) return
    const list = stops()
    const current = list.find((el) => el.getAttribute('aria-checked') === 'true')
    ;(showFilter ? list[0] : (current ?? list[0]))?.focus()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  function closeMenu(refocus: boolean) {
    setOpen(false)
    setFilter('')
    setRenaming(null)
    if (refocus) requestAnimationFrame(() => triggerRef.current?.focus())
  }

  function pick(name: string) {
    closeMenu(true)
    if (name === canvasName) return
    if (atRisk) setPending({ kind: 'open', name })
    else void persistence.open(name)
  }

  function startNew() {
    closeMenu(true)
    if (atRisk) setPending({ kind: 'new' })
    else void persistence.newDiagram()
  }

  async function remove(name: string) {
    const wasOpen = name === canvasName
    closeMenu(true)
    try {
      const { trash } = await persistence.remove(name)
      setNote({ kind: 'deleted', name, trash, wasOpen })
    } catch (e) {
      setNote({ kind: 'error', text: `Could not delete "${name}": ${e instanceof Error ? e.message : String(e)}` })
    }
  }

  async function undo(n: Extract<Note, { kind: 'deleted' }>) {
    setNote(null)
    try {
      // Back to the canvas that was deleted, unless the person is now working on an unnamed canvas that would be dropped.
      const reopen = n.wasOpen && !(useCanvasStore.getState().canvasName === null && hasContent)
      await persistence.restore(n.trash, reopen)
      setNote({ kind: 'restored', name: n.name })
    } catch (e) {
      setNote({ kind: 'error', text: `Could not restore "${n.name}": ${e instanceof Error ? e.message : String(e)}` })
    }
  }

  function onMenuKey(e: React.KeyboardEvent) {
    e.stopPropagation() // Delete, letters and arrows here must not reach the canvas shortcuts behind the menu
    const list = stops()
    const at = list.indexOf(document.activeElement as HTMLElement)
    const target = e.target as HTMLElement
    const row = target.closest<HTMLElement>('[data-cs-row]')
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      closeMenu(true)
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const next = at < 0 ? (e.key === 'ArrowDown' ? 0 : list.length - 1) : (at + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length
      list[next]?.focus()
    } else if (e.key === 'Home' || e.key === 'End') {
      if (target.tagName === 'INPUT') return
      e.preventDefault()
      list[e.key === 'Home' ? 0 : list.length - 1]?.focus()
    } else if (row && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
      const buttons = Array.from(row.querySelectorAll<HTMLElement>('button'))
      const i = buttons.indexOf(target)
      const j = i + (e.key === 'ArrowRight' ? 1 : -1)
      if (i >= 0 && j >= 0 && j < buttons.length) {
        e.preventDefault()
        buttons[j].focus()
      }
    } else if (row && e.key === 'F2') {
      e.preventDefault()
      setRenaming(row.dataset.csRow ?? null)
    } else if (row && (e.key === 'Delete' || (e.key === 'Backspace' && target.tagName !== 'INPUT'))) {
      e.preventDefault()
      if (row.dataset.csRow) void remove(row.dataset.csRow)
    } else if (e.key === 'Tab') {
      closeMenu(false)
    }
  }

  function onTriggerDoubleClick() {
    if (canvasName === null) onSaveAs()
    else {
      closeMenu(false)
      setRenaming(CURRENT)
    }
  }

  const bar = canvasName ?? 'Unnamed canvas'

  return (
    <div className="cs-wrap" ref={wrapRef}>
      {renaming === CURRENT && canvasName !== null ? (
        <InlineName
          current={canvasName}
          all={names}
          label="Canvas name"
          onCommit={async (name) => void (await persistence.rename(canvasName, name))}
          onClose={() => {
            setRenaming(null)
            requestAnimationFrame(() => triggerRef.current?.focus())
          }}
        />
      ) : (
        <button
          ref={triggerRef}
          className="cs-trigger"
          data-testid="canvas-switcher"
          aria-haspopup="menu"
          aria-expanded={open}
          title="Switch canvas, make a new one, rename or delete. Double-click to rename this one."
          onClick={() => (open ? closeMenu(false) : setOpen(true))}
          onDoubleClick={onTriggerDoubleClick}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' && !open) {
              e.preventDefault()
              setOpen(true)
            } else if (e.key === 'F2') {
              e.preventDefault()
              onTriggerDoubleClick()
            }
          }}
        >
          <span className="canvas-name">{bar}</span>
          <span aria-hidden="true"> &#9662;</span>
        </button>
      )}

      {note?.kind === 'deleted' && (
        <span className="hint canvas-message cs-note-line" role="status">
          Deleted "{note.name}".
          <button className="cs-link" onClick={() => void undo(note)}>
            Undo
          </button>
        </span>
      )}
      {note?.kind === 'restored' && (
        <span className="hint canvas-message cs-note-line" role="status">
          Restored "{note.name}".
        </span>
      )}
      {note?.kind === 'error' && (
        <span className="error canvas-message cs-note-line" role="alert" title={note.text}>
          {note.text}
        </span>
      )}

      {open && (
        <div className="cs-menu" role="menu" aria-label="Saved canvases" ref={menuRef} onKeyDown={onMenuKey} data-surface="overlay">
          {showFilter && (
            <input
              className="cs-filter"
              data-cs-stop
              role="searchbox"
              aria-label="Filter canvases"
              placeholder="Filter canvases"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && rows.length === 1) {
                  e.preventDefault()
                  pick(rows[0].name)
                }
              }}
            />
          )}
          <button role="menuitem" className="cs-new" data-cs-stop tabIndex={-1} onClick={startNew}>
            <span aria-hidden="true">+</span> New canvas
          </button>
          <div className="cs-sep" role="separator" />
          <div className="cs-list">
            {rows.length === 0 && (
              <div className="cs-empty" role="none">
                {listing.isError ? `Could not load the list: ${listing.error.message}` : all.length === 0 ? 'No saved canvases yet.' : 'No canvas matches.'}
              </div>
            )}
            {rows.map((l) =>
              renaming === l.name ? (
                <div className="cs-row cs-renaming" key={l.name} role="none">
                  <InlineName
                    current={l.name}
                    all={names}
                    label={`New name for ${l.name}`}
                    onCommit={async (name) => void (await persistence.rename(l.name, name))}
                    onClose={() => {
                      setRenaming(null)
                      requestAnimationFrame(() => (stops().find((el) => el.dataset.name === l.name) ?? stops()[showFilter ? 1 : 0])?.focus())
                    }}
                  />
                </div>
              ) : (
                <div className="cs-row" key={l.name} role="none" data-cs-row={l.name}>
                  <button
                    role="menuitemradio"
                    aria-checked={l.name === canvasName}
                    className="cs-open"
                    data-cs-stop
                    data-name={l.name}
                    tabIndex={-1}
                    onClick={() => pick(l.name)}
                  >
                    <span className="cs-mark" aria-hidden="true">
                      {l.name === canvasName ? '\u2713' : ''}
                    </span>
                    <span className="cs-name">{l.name}</span>
                    <span className="cs-when">{modifiedText(l.modified)}</span>
                  </button>
                  <button role="menuitem" className="cs-act" tabIndex={-1} aria-label={`Rename ${l.name}`} title="Rename (F2)" onClick={() => setRenaming(l.name)}>
                    Rename
                  </button>
                  <button role="menuitem" className="cs-act cs-del" tabIndex={-1} aria-label={`Delete ${l.name}`} title="Delete (Delete key). Undo is offered afterward." onClick={() => void remove(l.name)}>
                    Delete
                  </button>
                </div>
              ),
            )}
          </div>
        </div>
      )}

      {pending && (
        <ConfirmDialog
          title={unnamedWork ? 'Discard unnamed canvas' : 'Discard unsaved changes'}
          message={
            (unnamedWork ? 'Discard the unnamed canvas' : `Discard the changes to "${canvasName}" that could not be saved`) +
            (pending.kind === 'open' ? ` and open "${pending.name}"?` : ' and start a new canvas?')
          }
          confirmLabel="Discard"
          destructive
          onConfirm={() => {
            const p = pending
            setPending(null)
            if (p.kind === 'open') void persistence.open(p.name)
            else void persistence.newDiagram()
          }}
          onCancel={() => setPending(null)}
        />
      )}
    </div>
  )
}

const CURRENT = '\u0000current'
