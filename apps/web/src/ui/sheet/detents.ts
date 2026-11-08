// Where a sheet goes when the finger dragging its grabber lets go, as UIKit's sheet presentation does:
// a flick or a long enough drag moves it one detent (medium half the screen, large nearly all of it),
// and down from the lowest one it closes.

export type Detent = 'medium' | 'large'

export type DragOutcome = Detent | 'dismiss'

const order: readonly Detent[] = ['medium', 'large']

/**
 * The outcome of a drag of `dy` pixels (positive is down) let go at `velocity` pixels per millisecond,
 * on a sheet `height` pixels tall that was at `detent` and may stop at `detents`.
 */
export function dragOutcome(dy: number, velocity: number, height: number, detent: Detent, detents: readonly Detent[]): DragOutcome {
  const allowed = order.filter((item) => detents.includes(item))
  const at = Math.max(0, allowed.indexOf(detent))
  const down = velocity > 0.8 || dy > Math.max(100, height * 0.25)
  const up = velocity < -0.5 || dy < -60
  if (down && velocity > -0.2) return at === 0 ? 'dismiss' : allowed[at - 1]!
  if (up && velocity < 0.2) return allowed[Math.min(allowed.length - 1, at + 1)] ?? detent
  return allowed[at] ?? detent
}

/** How far the sheet follows the finger: all the way down, and up only toward a taller detent; past that it resists. */
export function dragOffset(dy: number, detent: Detent, detents: readonly Detent[]): number {
  if (dy >= 0) return dy
  return detent === 'medium' && detents.includes('large') ? dy : dy / 5
}
