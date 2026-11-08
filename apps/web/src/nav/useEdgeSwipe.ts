import { type RefObject, useEffect, useRef } from 'react'
import { edgeWidth, swipeGoesBack } from './stack'

/** Whether the iOS swipe back is ours to draw: in the home-screen app, which has no back gesture of its own. Safari's tabs have the system's. */
export function ownsSwipeBack(win: Window = window): boolean {
  const nav = win.navigator as Navigator & { standalone?: boolean }
  return nav.standalone === true || (typeof win.matchMedia === 'function' && win.matchMedia('(display-mode: standalone)').matches)
}

/**
 * The iOS swipe back: a finger that starts at the left edge of `target` and moves right drags the screen
 * with it, and on letting go it either goes back (`onBack`) or springs back into place. A vertical move
 * is a scroll and is left alone. Touch only; nothing happens while `enabled` is false.
 */
export function useEdgeSwipe(target: RefObject<HTMLElement | null>, enabled: boolean, onBack: () => void): void {
  const back = useRef(onBack)
  back.current = onBack

  useEffect(() => {
    const element = target.current
    if (element === null || !enabled) return
    let start: { x: number; y: number; time: number } | null = null
    let dragging = false
    let last = { x: 0, time: 0 }
    let velocity = 0

    const place = (dx: number, animate: boolean): void => {
      element.style.transition = animate ? 'transform 0.25s cubic-bezier(0.2, 0.8, 0.2, 1)' : 'none'
      element.style.transform = dx === 0 ? '' : `translateX(${dx}px)`
    }
    const reset = (): void => {
      start = null
      dragging = false
      element.removeAttribute('data-swiping')
    }

    const onStart = (event: TouchEvent): void => {
      const touch = event.touches[0]
      if (event.touches.length !== 1 || touch === undefined || touch.clientX > edgeWidth) return
      start = { x: touch.clientX, y: touch.clientY, time: event.timeStamp }
      last = { x: touch.clientX, time: event.timeStamp }
      velocity = 0
    }
    const onMove = (event: TouchEvent): void => {
      const touch = event.touches[0]
      if (start === null || touch === undefined) return
      const dx = touch.clientX - start.x
      const dy = touch.clientY - start.y
      if (!dragging) {
        if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) return reset()
        if (dx < 8) return
        dragging = true
        element.setAttribute('data-swiping', '')
      }
      event.preventDefault()
      const elapsed = event.timeStamp - last.time
      if (elapsed > 0) velocity = (touch.clientX - last.x) / elapsed
      last = { x: touch.clientX, time: event.timeStamp }
      place(Math.max(0, dx), false)
    }
    const onEnd = (event: TouchEvent): void => {
      if (start === null) return
      const wasDragging = dragging
      const dx = last.x - start.x
      reset()
      if (!wasDragging) return
      const width = element.getBoundingClientRect().width || window.innerWidth
      if (event.type === 'touchend' && swipeGoesBack(dx, velocity, width)) {
        place(width, true)
        window.setTimeout(() => {
          back.current()
          // The screen under it is drawn now; put the element back where it belongs without a slide.
          window.requestAnimationFrame(() => place(0, false))
        }, 200)
      } else {
        place(0, true)
      }
    }

    element.addEventListener('touchstart', onStart, { passive: true })
    element.addEventListener('touchmove', onMove, { passive: false })
    element.addEventListener('touchend', onEnd)
    element.addEventListener('touchcancel', onEnd)
    return () => {
      element.removeEventListener('touchstart', onStart)
      element.removeEventListener('touchmove', onMove)
      element.removeEventListener('touchend', onEnd)
      element.removeEventListener('touchcancel', onEnd)
      place(0, false)
    }
  }, [target, enabled])
}
