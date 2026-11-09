import { type MouseEvent, type TouchEvent, useRef, useState } from 'react'
import { restsOpen, rowOffset } from './swipe'

/**
 * A row that a swipe to the left opens, showing its actions at the trailing edge, as in Mail. The row's
 * content follows the finger and rests open or closed when it lets go (swipe.ts); a tap on an open row
 * closes it instead of opening the row. `content` goes on the part that moves, `tray` on the actions
 * behind it. Used by the inset list's Row and by the Plan's day rows.
 */
export function useSwipeActions(enabled: boolean) {
  const content = useRef<HTMLDivElement>(null)
  const tray = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const drag = useRef<{ x: number; y: number; lastX: number; lastTime: number; velocity: number; horizontal: boolean | null } | null>(null)

  const width = (): number => tray.current?.offsetWidth ?? 0
  const place = (offset: number, animate: boolean): void => {
    const element = content.current
    if (element === null) return
    element.style.transition = animate ? 'transform 0.25s cubic-bezier(0.2, 0.9, 0.3, 1)' : 'none'
    element.style.transform = offset === 0 ? '' : `translateX(${offset}px)`
  }
  /** Opens or closes the row, sliding it. */
  const settle = (next: boolean): void => {
    setOpen(next)
    place(next ? -width() : 0, true)
  }

  const onTouchStart = (event: TouchEvent<HTMLElement>): void => {
    const touch = event.touches[0]
    if (!enabled || touch === undefined) return
    drag.current = { x: touch.clientX, y: touch.clientY, lastX: touch.clientX, lastTime: event.timeStamp, velocity: 0, horizontal: null }
  }
  const onTouchMove = (event: TouchEvent<HTMLElement>): void => {
    const state = drag.current
    const touch = event.touches[0]
    if (state === null || touch === undefined) return
    const dx = touch.clientX - state.x
    const dy = touch.clientY - state.y
    if (state.horizontal === null) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return
      state.horizontal = Math.abs(dx) > Math.abs(dy)
    }
    if (!state.horizontal) return
    const elapsed = event.timeStamp - state.lastTime
    if (elapsed > 0) state.velocity = (touch.clientX - state.lastX) / elapsed
    state.lastX = touch.clientX
    state.lastTime = event.timeStamp
    place(rowOffset(dx, open, width()), false)
  }
  const onTouchEnd = (): void => {
    const state = drag.current
    drag.current = null
    if (state === null || state.horizontal !== true) return
    settle(restsOpen(rowOffset(state.lastX - state.x, open, width()), state.velocity, width()))
  }
  const onClickCapture = (event: MouseEvent<HTMLElement>): void => {
    // A tap on a row with its actions showing closes them, as in Mail, instead of opening the row.
    if (!open || (event.target as HTMLElement).closest('[aria-expanded]') !== null) return
    event.preventDefault()
    event.stopPropagation()
    settle(false)
  }

  return {
    open,
    settle,
    /** The actions behind the row, measured for how far it opens. */
    tray,
    /** What goes on the part of the row that slides. */
    contentProps: { ref: content, onTouchStart, onTouchMove, onTouchEnd, onTouchCancel: onTouchEnd, onClickCapture },
  }
}
