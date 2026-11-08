// A row's swipe actions, as plain rules: how far the row follows the finger, and whether it rests open
// (its actions showing at the trailing edge) or closed when the finger lets go. As in UIKit's swipe actions.

/** Where the row sits for a drag of `dx` pixels (negative is leftwards) that started open or closed; past either end it resists. */
export function rowOffset(dx: number, wasOpen: boolean, actionsWidth: number): number {
  const raw = (wasOpen ? -actionsWidth : 0) + dx
  if (raw > 0) return raw / 4
  if (raw < -actionsWidth) return -actionsWidth + (raw + actionsWidth) / 4
  return raw
}

/** Whether the row rests open after it is let go at `offset` while moving at `velocity` pixels per millisecond. */
export function restsOpen(offset: number, velocity: number, actionsWidth: number): boolean {
  if (velocity < -0.4) return true
  if (velocity > 0.4) return false
  return -offset > actionsWidth / 2
}
