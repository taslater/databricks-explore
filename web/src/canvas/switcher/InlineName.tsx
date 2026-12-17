import { useEffect, useRef, useState } from 'react'
import { checkRename } from './switcherLogic'

interface InlineNameProps {
  /** The canvas being renamed. */
  current: string
  /** Every saved canvas name, for the duplicate check. */
  all: readonly string[]
  /** Renames to the converted name. Rejects with the server's reason; the editor stays open and shows it. */
  onCommit: (name: string) => Promise<void>
  /** Closes the editor. `committed` is true after a successful rename. */
  onClose: (committed: boolean) => void
  /** Spoken name of the field. */
  label?: string
}

/**
 * A name field in place of a name. Shows what the server will store, refuses a taken name with a reason, Enter
 * renames, Esc cancels. Leaving the field renames when the name is valid and changed, and otherwise cancels.
 */
export function InlineName({ current, all, onCommit, onClose, label = 'Canvas name' }: InlineNameProps) {
  const [typed, setTyped] = useState(current)
  const [serverError, setServerError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const finished = useRef(false)
  const check = checkRename(typed, current, all)
  const error = check.error ?? serverError

  useEffect(() => inputRef.current?.select(), [])

  async function commit(fromBlur: boolean) {
    if (finished.current || busy) return
    if (check.unchanged) {
      finished.current = true
      onClose(false)
      return
    }
    if (check.error) {
      if (fromBlur) {
        finished.current = true
        onClose(false)
      }
      return
    }
    setBusy(true)
    setServerError(null)
    try {
      await onCommit(check.name)
      finished.current = true
      onClose(true)
    } catch (e) {
      if (fromBlur) {
        finished.current = true
        onClose(false)
      } else {
        setServerError(e instanceof Error ? e.message : String(e))
        setBusy(false)
        inputRef.current?.focus()
      }
    }
  }

  return (
    <div className="cs-inline">
      <input
        ref={inputRef}
        value={typed}
        aria-label={label}
        aria-invalid={error ? true : undefined}
        aria-describedby="cs-inline-note"
        disabled={busy}
        spellCheck={false}
        onChange={(e) => {
          setTyped(e.target.value)
          setServerError(null)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            void commit(false)
          } else if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            finished.current = true
            onClose(false)
          }
          e.stopPropagation() // arrows and letters edit the text; the menu's keys must not see them
        }}
        onBlur={() => void commit(true)}
        onMouseDown={(e) => e.stopPropagation()}
      />
      <div id="cs-inline-note" className={error ? 'cs-note cs-error' : 'cs-note'} role={error ? 'alert' : 'status'}>
        {error ?? (check.name !== typed.trim() && check.name !== '' ? `Will be saved as ${check.name}` : 'Enter to rename, Esc to cancel')}
      </div>
    </div>
  )
}
