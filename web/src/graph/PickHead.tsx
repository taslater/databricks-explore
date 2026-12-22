// The picker's browse controls, pinned under the panel header while the list scrolls beneath them.
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

const Slot = createContext<HTMLElement | null>(null)

/** Puts a list's own status lines, breadcrumbs and chips in the pinned block, below the shared controls. */
export function Pinned({ children }: { children: ReactNode }) {
  const slot = useContext(Slot)
  return slot && createPortal(children, slot)
}

/**
 * `controls`, and whatever the list below puts in `Pinned`, stay at the top of the panel under its header. A change of
 * `listKey` (another mode, level, filter or type choice) shows the new list from its start. The height covered is
 * published as `--picker-pinned-h`, so a row scrolled or tabbed to stops below it.
 */
export function PickHead({ listKey, controls, children }: { listKey: string; controls: ReactNode; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const [slot, setSlot] = useState<HTMLElement | null>(null)

  useEffect(() => {
    const head = ref.current
    const panel = head?.closest<HTMLElement>('.picker')
    if (!head || !panel || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      panel.style.setProperty('--picker-pinned-h', `${parseFloat(getComputedStyle(head).top) + head.offsetHeight}px`)
    })
    observer.observe(head)
    return () => observer.disconnect()
  }, [])

  useLayoutEffect(() => {
    const head = ref.current
    const panel = head?.closest<HTMLElement>('.picker')
    const whole = head?.parentElement // not sticky, so it says where the block sits before it is pinned
    if (!head || !panel || !whole) return
    const from = whole.getBoundingClientRect().top - panel.getBoundingClientRect().top + panel.scrollTop
    const pinnedAt = from - parseFloat(getComputedStyle(head).top)
    if (panel.scrollTop > pinnedAt) panel.scrollTop = pinnedAt
  }, [listKey])

  return (
    <Slot.Provider value={slot}>
      <div className="pick-head" ref={ref}>
        {controls}
        <div ref={setSlot} />
      </div>
      {children}
    </Slot.Provider>
  )
}
