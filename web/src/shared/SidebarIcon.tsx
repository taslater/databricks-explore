// Inline icons for the picker's hide and show buttons: a side panel with a chevron pointing the way it will move.

/** A panel outline with its left strip marked and a chevron: left to hide the panel, right to show it. Draws in the button's text color. */
export function SidebarIcon({ direction }: { direction: 'hide' | 'show' }) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <rect x="1.7" y="2.7" width="12.6" height="10.6" rx="2" />
      <path d="M5.8 2.9v10.2" />
      <path d={direction === 'hide' ? 'M10.6 6l-2 2 2 2' : 'M9 6l2 2-2 2'} />
    </svg>
  )
}
