import type { RideHapticMoment } from '@openhammy/ride/haptics'
import { currentPlatform } from '../platform'

/** A tap of the vibration motor: a number of milliseconds, or a pattern of on, off, on… */
type Pattern = number | readonly number[]

const moments: Record<RideHapticMoment, Pattern> = {
  intervalCompleted: [60, 50, 60],
  workoutStarted: 40,
  ergReleased: [90, 60, 90],
  ergReturned: 40,
}

/** What a completed hold (Skip) feels like. */
const holdCompleted: Pattern = 35

function play(pattern: Pattern, doc: Document, nav: Pick<Navigator, 'vibrate'> | undefined): void {
  // Android only: iOS has no Vibration API, and a desktop has no motor.
  if (currentPlatform(doc) !== 'android' || typeof nav?.vibrate !== 'function') return
  try {
    nav.vibrate(pattern as number | number[])
  } catch {
    // A browser may refuse; the action itself has happened.
  }
}

/** The ride's moment (a step change, ERG released or back) as a vibration, where the browser has one. */
export function vibrateForMoment(moment: RideHapticMoment, doc: Document = document, nav: Pick<Navigator, 'vibrate'> | undefined = globalThis.navigator): void {
  play(moments[moment], doc, nav)
}

/** A hold (Skip) has been held long enough and has acted. */
export function vibrateForHold(doc: Document = document, nav: Pick<Navigator, 'vibrate'> | undefined = globalThis.navigator): void {
  play(holdCompleted, doc, nav)
}
