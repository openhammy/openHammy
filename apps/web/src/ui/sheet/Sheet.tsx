import { type PointerEvent, type ReactNode, useId, useRef, useState } from 'react'
import { Alert } from './Alert'
import { type Detent, dragOffset, dragOutcome } from './detents'
import { type InitialFocus, useModalDialog, useSheetHistory } from './overlay'
import styles from './Sheet.module.css'

export interface SheetProps {
  title: string
  subtitle?: string | undefined
  onClose: () => void
  children: ReactNode
  /** A wider panel at regular widths, for a list of choices. */
  wide?: boolean
  /** The × in the header. A form with its own Cancel goes without. */
  closeButton?: boolean
  /** Where the sheet can rest on a phone: medium (half the screen) and large. The first is where it opens. */
  detents?: readonly Detent[]
  /** Unsaved changes: closing by a drag, a tap outside, Escape or Android's back asks first. */
  dirty?: boolean
  /** Where focus goes when it opens: the panel (a list of choices), the first field (a form), or an element. */
  initialFocus?: InitialFocus
  /** An extra class on the body, for what the content needs (`dialog-stacked` stretches its buttons). */
  bodyClassName?: string
}

/** Below this width the sheet comes up from the bottom and has a grabber (the compact layout's breakpoint). */
const compactQuery = '(max-width: 920px)'

/**
 * A sheet over the page. On a phone it comes up from the bottom with a grabber: drag it down to close or
 * between its detents, as on iOS; on Android it is Material 3's modal bottom sheet. At regular widths it
 * is a card in the middle of the window. Escape, a tap outside and Android's back close it; with unsaved
 * changes they ask first. It is a `<dialog>` opened with showModal(), so the page under it is inert.
 */
export function Sheet({
  title,
  subtitle,
  onClose,
  children,
  wide = false,
  closeButton = true,
  detents = ['large'],
  dirty = false,
  initialFocus = 'panel',
  bodyClassName,
}: SheetProps) {
  const titleId = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const [detent, setDetent] = useState<Detent>(detents[0] ?? 'large')
  const [confirming, setConfirming] = useState(false)
  const drag = useRef<{ pointer: number; startY: number; lastY: number; lastTime: number; velocity: number } | null>(null)

  /** A close the rider didn't spell out (a drag, a tap outside, Escape, back): with unsaved changes, ask first. */
  const dismiss = (): void => {
    if (confirming) return
    if (dirty) setConfirming(true)
    else onClose()
  }
  const id = useModalDialog(dialog, panel, initialFocus, dismiss)
  useSheetHistory(id, dismiss)

  const place = (offset: number, animate: boolean): void => {
    const element = panel.current
    if (element === null) return
    element.style.transition = animate ? 'transform 0.28s cubic-bezier(0.2, 0.9, 0.3, 1)' : 'none'
    element.style.transform = offset === 0 ? '' : `translateY(${offset}px)`
  }

  const onPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0 || !window.matchMedia?.(compactQuery).matches) return
    // The close button is a button, not a place to start a drag.
    if ((event.target as HTMLElement).closest('button') !== null) return
    event.currentTarget.setPointerCapture?.(event.pointerId)
    drag.current = { pointer: event.pointerId, startY: event.clientY, lastY: event.clientY, lastTime: event.timeStamp, velocity: 0 }
  }
  const onPointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    const state = drag.current
    if (state === null || state.pointer !== event.pointerId) return
    const elapsed = event.timeStamp - state.lastTime
    if (elapsed > 0) state.velocity = (event.clientY - state.lastY) / elapsed
    state.lastY = event.clientY
    state.lastTime = event.timeStamp
    place(dragOffset(event.clientY - state.startY, detent, detents), false)
  }
  const onPointerUp = (event: PointerEvent<HTMLDivElement>): void => {
    const state = drag.current
    if (state === null || state.pointer !== event.pointerId) return
    drag.current = null
    const height = panel.current?.getBoundingClientRect().height ?? 0
    const outcome = event.type === 'pointercancel' ? detent : dragOutcome(state.lastY - state.startY, state.velocity, height, detent, detents)
    if (outcome !== 'dismiss') {
      setDetent(outcome)
      place(0, true)
    } else if (dirty) {
      place(0, true)
      setConfirming(true)
    } else {
      place(height + 40, true)
      window.setTimeout(onClose, 200)
    }
  }

  return (
    <dialog ref={dialog} className={`${styles.root}${wide ? ` ${styles.wide}` : ''}`} aria-modal="true" aria-labelledby={titleId}>
      <div className={styles.scrim} aria-hidden="true" onClick={dismiss} />
      <div ref={panel} className={styles.panel} data-detent={detent} tabIndex={-1}>
        <div className={styles.handle} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}>
          <span className={styles.grabber} aria-hidden="true" />
          <header className={styles.head}>
            <div className={styles.titles}>
              <h2 id={titleId} className={styles.title}>
                {title}
              </h2>
              {subtitle !== undefined && <p className={styles.subtitle}>{subtitle}</p>}
            </div>
            {closeButton && (
              <button type="button" className={styles.close} aria-label="Close" onClick={onClose}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true">
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            )}
          </header>
        </div>
        <div className={`${styles.body}${bodyClassName === undefined ? '' : ` ${bodyClassName}`}`}>{children}</div>
      </div>
      {confirming && (
        <Alert
          title="Discard your changes?"
          confirmLabel="Discard changes"
          cancelLabel="Keep editing"
          destructive
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            setConfirming(false)
            onClose()
          }}
        >
          <p>What you entered here isn’t saved.</p>
        </Alert>
      )}
    </dialog>
  )
}
