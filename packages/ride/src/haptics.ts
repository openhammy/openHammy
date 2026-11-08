// The ride moments that tap the rider, who may not be looking at the screen. Ported from the Swift
// RideHapticMoment. The engine reports a moment; the adapter that can vibrate plays it.

import type { RideEventKind } from './recorder'

export type RideHapticMoment =
  /** The workout moved on to its next interval. */
  | 'intervalCompleted'
  /** The workout started. */
  | 'workoutStarted'
  /** ERG returned after a release. */
  | 'ergReturned'
  /** ERG was released. */
  | 'ergReleased'

/**
 * The moment the ride's clock moving from `previous` to `current` step is, if it is one: an
 * interval completing. The first step entered, and the workout ending (which Completion marks
 * itself), are not.
 */
export function stepChangeMoment(previous: number | null | undefined, current: number | null | undefined): RideHapticMoment | undefined {
  if (previous === null || previous === undefined || current === null || current === undefined || previous === current) return undefined
  return 'intervalCompleted'
}

/** The moment a journalled ERG event is, if it is one. */
export function ergEventMoment(kind: RideEventKind): RideHapticMoment | undefined {
  switch (kind) {
    case 'ergReleased':
      return 'ergReleased'
    case 'ergResumed':
      return 'ergReturned'
    default:
      return undefined
  }
}
