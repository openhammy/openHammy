import { type ReactNode, useEffect, useLayoutEffect, useRef } from 'react'
import styles from './Popover.module.css'
import { useOverlay } from './overlay'

/** Where the button that opened a popover sat on the screen, in the window's coordinates. */
export interface PopoverAnchor {
  readonly top: number
  readonly bottom: number
  readonly left: number
  readonly right: number
}

/** The button's place, as a `PopoverAnchor`. */
export function anchorOf(element: Element): PopoverAnchor {
  const { top, bottom, left, right } = element.getBoundingClientRect()
  return { top, bottom, left, right }
}

const margin = 8
const gap = 8

/**
 * Where a popover of `width` by `height` goes in a window of `view`: right under the button with room to
 * spare, as a Mac's usually has; otherwise above it, otherwise at the side of it that has room. Always
 * inside the window.
 */
export function popoverPlace(anchor: PopoverAnchor, size: { width: number; height: number }, view: { width: number; height: number }): { left: number; top: number } {
  const clamp = (value: number, low: number, high: number): number => Math.max(low, Math.min(value, high))
  const across = clamp((anchor.left + anchor.right) / 2 - size.width / 2, margin, view.width - size.width - margin)
  const roomBelow = view.height - anchor.bottom - gap - margin
  const roomAbove = anchor.top - gap - margin
  if (roomBelow >= size.height) return { left: across, top: anchor.bottom + gap }
  if (roomAbove >= size.height) return { left: across, top: anchor.top - gap - size.height }
  const roomRight = view.width - anchor.right - gap - margin
  const roomLeft = anchor.left - gap - margin
  const down = clamp(anchor.top, margin, view.height - size.height - margin)
  if (roomRight >= size.width) return { left: anchor.right + gap, top: down }
  if (roomLeft >= size.width) return { left: anchor.left - gap - size.width, top: down }
  // No side has room for all of it: under the button as far as the window allows.
  return { left: across, top: clamp(anchor.bottom + gap, margin, view.height - size.height - margin) }
}

/** Whether this browser has the Popover API (the card then sits in the top layer, over a modal dialog it is in). */
function hasPopover(): boolean {
  return typeof HTMLElement !== 'undefined' && typeof (HTMLElement.prototype as { showPopover?: unknown }).showPopover === 'function'
}

/**
 * A card hanging on the button that was pressed, for what a sheet is on a phone. It stays where it opened
 * (`anchor` is read once, so a list that moves under it, or the button with it, does not move the card;
 * only its own change of size places it again)
 * until a press outside it, Escape or `onClose`. Closing it adds nothing: what the card does it does with
 * its own buttons.
 */
export function Popover({ label, anchor, onClose, width = 420, children }: { label: string; anchor: PopoverAnchor; onClose: () => void; width?: number; children: ReactNode }) {
  const card = useRef<HTMLDivElement>(null)
  const opened = useRef(anchor)
  const popover = useRef(hasPopover())
  useOverlay(onClose)

  // In the top layer where the browser has one, then placed next to the button inside the window.
  useLayoutEffect(() => {
    const element = card.current
    if (element === null) return
    if (popover.current && !element.matches(':popover-open')) element.showPopover()
    const placeCard = (): void => {
      const place = popoverPlace(opened.current, { width: element.offsetWidth, height: element.offsetHeight }, { width: window.innerWidth, height: window.innerHeight })
      element.style.left = `${Math.round(place.left)}px`
      element.style.top = `${Math.round(place.top)}px`
    }
    placeCard()
    // What the card marks as its main action takes focus (Enter does it), else its first control, as a dialog's does.
    const first = element.querySelector<HTMLElement>('[data-autofocus]') ?? element.querySelector<HTMLElement>('button:not(:disabled), input:not(:disabled)')
    first?.focus({ preventScroll: true })
    // A card that grows or shrinks (exact entry opening in it) is placed again, so it stays inside the window.
    if (typeof ResizeObserver === 'undefined') return
    const resized = new ResizeObserver(placeCard)
    resized.observe(element)
    return () => resized.disconnect()
  }, [])

  // A press outside closes it.
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    const onDown = (event: PointerEvent): void => {
      const element = card.current
      if (element !== null && event.target instanceof Node && !element.contains(event.target)) close.current()
    }
    document.addEventListener('pointerdown', onDown, true)
    return () => document.removeEventListener('pointerdown', onDown, true)
  }, [])

  return (
    <div ref={card} role="dialog" aria-label={label} className={styles.popover} style={{ ['--popover-width' as string]: `${width}px` }} popover={popover.current ? 'manual' : undefined} data-testid="popover">
      {children}
    </div>
  )
}
