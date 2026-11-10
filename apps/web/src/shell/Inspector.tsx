import { type ReactNode, createContext, useContext, useId, useLayoutEffect } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from '../ui/Icon'
import { useOverlay } from '../ui/sheet/overlay'

// The inspector: the desktop look's one detail surface, a pane at the right edge of the shell
// (styles/desktop.css: 332 px, a hairline at its left, no card). A screen puts what belongs to its
// selected item there (a planned workout, a Library workout or collection, a ride) instead of opening
// a page for it; Profile keeps its goals there. The shell owns the slot, the screen owns what is in it.

export interface InspectorSlot {
  /** Whether a shell is around: outside one (a screen on its own in a test) the inspector is drawn where it is written. */
  readonly inShell: boolean
  /** The shell's slot, once it is on the page. */
  readonly host: HTMLElement | null
  /** Tells the shell the slot is taken, so the page makes room; returns what gives it back. */
  readonly occupy: () => () => void
}

export const InspectorContext = createContext<InspectorSlot>({ inShell: false, host: null, occupy: () => () => undefined })

/** Escape closes the inspector, through the stack the sheets and menus use: whatever is open over it closes first. */
function CloseOnEscape({ onClose }: { onClose: () => void }) {
  useOverlay(onClose)
  return null
}

/**
 * What a screen shows in the shell's inspector slot. `title` is the line in the pane's bar (the item's
 * day, or what kind of thing it is); with `onClose` the bar has a close button and Escape closes it too.
 */
export function Inspector({
  label,
  title,
  onClose,
  children,
}: {
  /** The pane's name for a screen reader: "Workout", "Goals". */
  label: string
  title: ReactNode
  /** Closes the pane (clears the selection). Without it the pane stays: it belongs to the page. */
  onClose?: (() => void) | undefined
  children: ReactNode
}) {
  const slot = useContext(InspectorContext)
  const titleId = useId()
  const { occupy } = slot
  // Before the browser paints: the page has made room by the time the pane is seen.
  useLayoutEffect(() => occupy(), [occupy])

  const pane = (
    <aside className="inspector-pane" aria-label={label} data-testid="inspector">
      <header className="pane-head">
        <h2 id={titleId} className="pane-title">
          {title}
        </h2>
        {onClose !== undefined && (
          <button type="button" className="icon-button pane-close" aria-label={`Close ${label.toLowerCase()}`} onClick={onClose}>
            <Icon name="close" size={16} />
          </button>
        )}
      </header>
      <div className="pane-body">{children}</div>
      {onClose !== undefined && <CloseOnEscape onClose={onClose} />}
    </aside>
  )
  if (!slot.inShell) return pane
  return slot.host === null ? null : createPortal(pane, slot.host)
}
