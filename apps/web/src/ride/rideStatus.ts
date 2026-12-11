// What the ride screen says about the trainer and the clock right now: the top chip, the state card,
// the line under the live power and how the target reads. Ported from the Swift RideStatus. It is
// derived from the engine and the sensors on every update and holds no state of its own, so the screen
// can never show a state the ride isn't in. Pure data in, pure data out: no React, no DOM.

import { clock, roundHalfAway } from '@openhammy/domain/format'
import { type ErgBailout, type FreeEffortReleaseState, ergConfiguration } from '@openhammy/ride/erg'
import { type PowerRange, clampPower } from '@openhammy/ride/ftms'
import type { RideSource } from '@openhammy/ride/recorder'
import type { RuntimeState } from '@openhammy/ride/runtime'

/** The colour family of a state (the Swift `HammyState.Tone`). */
export type Tone = 'success' | 'warning' | 'danger' | 'accent' | 'neutral'

/** The glyph a state stands for, by a neutral name; the screen maps it to its own icon. */
export type RideGlyph =
  | 'bike' // figure.indoor.cycle
  | 'free-effort' // figure.outdoor.cycle
  | 'pause' // pause.fill
  | 'lock-slash' // lock.slash
  | 'warning' // exclamationmark.triangle
  | 'check-circle' // checkmark.circle.fill
  | 'dotted-circle' // circle.dotted
  | 'lock' // lock.fill
  | 'lock-open' // lock.open.fill
  | 'arrow-clockwise' // arrow.clockwise
  | 'hand' // hand.raised.fill
  | 'sensor-slash' // antenna.radiowaves.left.and.right.slash

/** A state shown as its glyph plus its word in its colour, never colour alone. */
export interface RideStateWord {
  readonly word: string
  readonly glyph: RideGlyph
  readonly tone: Tone
  /** Animates its glyph while it lasts (off with Reduce Motion). */
  readonly isActivity: boolean
}

/** The fixed words of the states the ride screen uses (the Swift `HammyState`). */
export const rideStateWords = {
  // SF Symbol: checkmark.circle.fill
  done: { word: 'Done', glyph: 'check-circle', tone: 'success', isActivity: false },
  // pause.circle
  paused: { word: 'Paused', glyph: 'pause', tone: 'neutral', isActivity: false },
  // antenna.radiowaves.left.and.right.slash
  reconnecting: { word: 'Reconnecting', glyph: 'sensor-slash', tone: 'danger', isActivity: true },
  // lock.fill
  ergOn: { word: 'ERG on', glyph: 'lock', tone: 'success', isActivity: false },
  // lock.open.fill
  released: { word: 'Released', glyph: 'lock-open', tone: 'warning', isActivity: false },
  // arrow.clockwise
  spinningUp: { word: 'Spinning up', glyph: 'arrow-clockwise', tone: 'accent', isActivity: true },
  // hand.raised.fill
  heldOff: { word: 'Held off', glyph: 'hand', tone: 'warning', isActivity: false },
} as const satisfies Record<string, RideStateWord>

/** The chip at the top left: glyph plus one word. */
export interface RideChip {
  readonly word: string
  readonly glyph: RideGlyph
  readonly tone: Tone
  /** Animates while it lasts (off with Reduce Motion). */
  readonly isActivity: boolean
}

/** The fixed-height card under the target: the state in one sentence, with a trailing kicker and, for a timed state, a progress strip. */
export interface RideCard {
  readonly title: string
  readonly glyph: RideGlyph
  readonly tone: Tone
  /** Trailing kicker, such as "Clock running · 0:21" or "6 of 10 s". */
  readonly kicker: string | null
  /** The next step, shown under "Next" in place of a kicker. */
  readonly next: string | null
  readonly body: string
  /** 0...1 for a timed state. */
  readonly progress: number | null
  /** Drawn with an outline in its tone: a state the rider should notice. */
  readonly outlined: boolean
}

/** How the target tile labels the target. */
export type TargetQualifier =
  | 'none'
  /** ERG isn't holding the target right now. */
  | 'onHold'
  /** The target is ramping back. */
  | 'returning'
  /** The free effort: resistance is the rider's. */
  | 'freeEffort'

/** How the band under the power is drawn. */
export type RideBand =
  /** No measured power or no target: an empty track. */
  | { readonly kind: 'none' }
  /** The power against the target's tolerance band. */
  | {
      readonly kind: 'measured'
      readonly lower: number
      readonly upper: number
      readonly power: number
    }
  /** ERG released or held off: hatched in warning. */
  | { readonly kind: 'released' }

export interface RideStatus {
  readonly chip: RideChip
  readonly card: RideCard
  /** The one line under the live power. */
  readonly verdict: string
  readonly target: TargetQualifier
  /** The live power is dimmed while ERG isn't holding. */
  readonly dimsPower: boolean
  readonly band: RideBand
}

/** Everything the status depends on, read once from the engine and the sensors. */
export interface RideStatusInputs {
  readonly source: RideSource
  readonly controlsResistance: boolean
  readonly waitingForPedalling: boolean
  readonly inFreeEffort: boolean
  /** The ride is a free ride, where the rider shifts virtual gears. */
  readonly freeRide?: boolean
  /** The current step is a free ride block of a structured workout: the rider shifts gears, the target is only an aim. */
  readonly freeBlock?: boolean
  readonly freeEffort: FreeEffortReleaseState
  readonly trainerConnected: boolean
  readonly controlFailed: boolean
  readonly planner: ErgBailout | null
  /** The trainer's supported target range, which clamps the idle floor it actually holds. */
  readonly trainerRange: PowerRange | null
  readonly state: RuntimeState | null
  readonly saved: boolean
  readonly power: number | null
  /** The next step, already worded ("Endurance · 5:00 · 160 W", or "Finish"). */
  readonly next: string | null
  /** Now on the planner's timeline, for "Clock running · 0:21". */
  readonly now: number
}

const chipOf = (
  word: {
    readonly word: string
    readonly glyph: RideGlyph
    readonly tone: Tone
  },
  isActivity = false,
): RideChip => ({
  word: word.word,
  glyph: word.glyph,
  tone: word.tone,
  isActivity,
})

function cardOf(card: Pick<RideCard, 'title' | 'glyph' | 'tone' | 'body'> & Partial<RideCard>): RideCard {
  return { kicker: null, next: null, progress: null, outlined: false, ...card }
}

const noBand: RideBand = { kind: 'none' }
const releasedBand: RideBand = { kind: 'released' }

export function rideStatusOf(inputs: RideStatusInputs): RideStatus {
  const config = inputs.planner?.configuration ?? ergConfiguration()
  const idle = inputs.trainerRange === null ? roundHalfAway(config.idleWatts) : clampPower(inputs.trainerRange, config.idleWatts)
  const resume = roundHalfAway(config.resumePower)
  const state = inputs.state
  const target = state?.currentTarget ?? null
  const power = inputs.power
  const measuredBand: RideBand =
    power !== null && target !== null
      ? {
          kind: 'measured',
          lower: target.lowerWatts,
          upper: target.upperWatts,
          power,
        }
      : noBand

  const inBandVerdict = ((): string => {
    if (power === null) {
      return inputs.source === 'trainer' && !inputs.trainerConnected ? 'No power reading · trainer reconnecting' : 'No power reading'
    }
    if (target === null || state?.completed !== false) return '3-s power'
    if (power < target.lowerWatts) return 'Below target · 3-s power'
    if (power > target.upperWatts) return 'Above target · 3-s power'
    return 'In band · 3-s power'
  })()
  const floorVerdict = ((): string => {
    if (power === null) return inBandVerdict
    return power >= config.resumePower ? 'Pedalling · ERG waiting' : `Trainer at ${idle} W idle floor`
  })()
  const readOnlyBody =
    inputs.freeRide === true ? 'Not controlling resistance. Use your bike\'s own gears.' : 'Not controlling resistance. Ride to the target yourself.'

  // A finished ride says so whatever the trainer does next.
  if (state !== null && state.completed) {
    const done = rideStateWords.done
    return {
      chip: chipOf(done),
      card: cardOf({
        title: 'Ride complete',
        glyph: 'check-circle', // checkmark.circle.fill
        tone: 'success',
        kicker: 'Clock stopped',
        body: inputs.saved ? 'Saved to History. End closes the ride.' : 'The workout is over. End closes the ride.',
      }),
      verdict: power === null ? inBandVerdict : '3-s power',
      target: 'none',
      dimsPower: false,
      band: noBand,
    }
  }
  if (inputs.waitingForPedalling) {
    return {
      chip: chipOf({ word: 'Waiting', glyph: 'bike', tone: 'accent' }), // figure.indoor.cycle
      card: cardOf({
        title: 'Waiting for pedalling',
        glyph: 'bike',
        tone: 'accent',
        kicker: 'Clock not started',
        body: inputs.controlsResistance
          ? 'The clock starts with your first pedal stroke. The trainer holds its idle floor until then.'
          : 'The clock starts with your first pedal stroke.',
      }),
      verdict: 'Start pedalling to begin',
      target: inputs.controlsResistance ? 'onHold' : 'none',
      dimsPower: false,
      band: noBand,
    }
  }
  if (inputs.source === 'simulated') {
    const paused = state?.paused === true
    return {
      chip: chipOf({
        word: 'Simulated',
        glyph: 'dotted-circle',
        tone: 'neutral',
      }), // circle.dotted
      card: cardOf({
        title: paused ? rideStateWords.paused.word : 'Simulated',
        glyph: paused ? 'pause' : 'dotted-circle',
        tone: 'neutral',
        kicker: paused ? 'Clock stopped' : null,
        next: paused ? null : inputs.next,
        body: 'No trainer or sensors. The clock and targets run without them.',
      }),
      verdict: inBandVerdict,
      target: 'none',
      dimsPower: false,
      band: measuredBand,
    }
  }
  if (inputs.inFreeEffort) {
    const riderGears = inputs.freeRide === true || inputs.freeBlock === true
    const body = ((): string => {
      switch (inputs.freeEffort) {
        case 'released':
          return riderGears ? 'You set the resistance. Shift gears to make it easier or harder.' : 'Resistance released to you. The target is shown only.'
        case 'failed':
          return riderGears ? 'Resistance not released.' : "Resistance not released. This test won't suggest an FTP."
        case 'releasing':
        case 'idle':
          return inputs.trainerConnected ? 'Releasing resistance.' : 'Trainer disconnected.'
      }
    })()
    return {
      chip: chipOf({
        word: riderGears ? 'Free ride' : 'Free effort',
        glyph: 'free-effort',
        tone: 'accent',
      }), // figure.outdoor.cycle
      card: cardOf({
        title: riderGears ? 'Free ride' : 'Free effort',
        glyph: 'free-effort',
        tone: inputs.freeEffort === 'failed' ? 'danger' : 'accent',
        next: inputs.next,
        body,
        outlined: inputs.freeEffort === 'failed',
      }),
      verdict: power === null ? inBandVerdict : '3-s power · free effort',
      target: 'freeEffort',
      dimsPower: false,
      band: measuredBand,
    }
  }
  if (state?.paused === true) {
    return {
      chip: chipOf({
        word: rideStateWords.paused.word,
        glyph: 'pause',
        tone: 'neutral',
      }), // pause.fill
      card: cardOf({
        title: rideStateWords.paused.word,
        glyph: 'pause',
        tone: 'neutral',
        kicker: 'Clock stopped',
        body: inputs.controlsResistance ? 'Trainer at its idle floor. Resume from the control below.' : 'Resume from the control below.',
      }),
      verdict: power === null ? inBandVerdict : '3-s power · paused',
      target: inputs.controlsResistance ? 'onHold' : 'none',
      dimsPower: inputs.controlsResistance,
      band: inputs.controlsResistance ? releasedBand : noBand,
    }
  }
  if (!inputs.trainerConnected) {
    const reconnecting = rideStateWords.reconnecting
    return {
      chip: chipOf(reconnecting, true),
      card: cardOf({
        title: reconnecting.word,
        glyph: reconnecting.glyph,
        tone: 'danger',
        kicker: 'Clock running',
        body: 'Trainer disconnected. The clock and recording continue; the gap stays empty, nothing is filled in.',
        outlined: true,
      }),
      verdict: inBandVerdict,
      target: inputs.controlsResistance ? 'onHold' : 'none',
      dimsPower: true,
      band: noBand,
    }
  }
  if (!inputs.controlsResistance) {
    return {
      chip: chipOf({ word: 'Read-only', glyph: 'lock-slash', tone: 'neutral' }), // lock.slash
      card: cardOf({
        title: 'Read-only',
        glyph: 'lock-slash',
        tone: 'neutral',
        next: inputs.next,
        body: readOnlyBody,
      }),
      verdict: inBandVerdict,
      target: 'none',
      dimsPower: false,
      band: measuredBand,
    }
  }
  if (inputs.controlFailed) {
    return {
      chip: chipOf({
        word: 'Control failed',
        glyph: 'warning',
        tone: 'danger',
      }), // exclamationmark.triangle
      card: cardOf({
        title: 'Control failed',
        glyph: 'warning',
        tone: 'danger',
        kicker: 'Retrying',
        body: "The trainer refused a command, so it isn't holding the target. Close other cycling apps; openHammy keeps retrying.",
        outlined: true,
      }),
      verdict: floorVerdict,
      target: 'onHold',
      dimsPower: true,
      band: releasedBand,
    }
  }
  const planner = inputs.planner
  switch (planner?.state) {
    case 'active': {
      const ergOn = rideStateWords.ergOn
      return {
        chip: chipOf(ergOn),
        card: cardOf({
          title: ergOn.word,
          glyph: ergOn.glyph,
          tone: 'success',
          next: inputs.next,
          body: 'Target held by the trainer.',
        }),
        verdict: inBandVerdict,
        target: 'none',
        dimsPower: false,
        band: measuredBand,
      }
    }
    case 'spinningUp': {
      const spinning = rideStateWords.spinningUp
      const seconds = planner.spinUpPedalling
      const kicker = seconds === undefined ? 'Returning' : `${Math.floor(seconds)} of ${Math.trunc(config.graceSeconds)} s`
      const progress = seconds === undefined ? (planner.returnRampProgress ?? null) : seconds / config.graceSeconds
      return {
        chip: chipOf(spinning, true),
        card: cardOf({
          title: spinning.word,
          glyph: spinning.glyph,
          tone: 'accent',
          kicker,
          body: `Hold ${resume} W or more. The target returns gently over ${Math.trunc(config.rampSeconds)} s.`,
          progress,
          outlined: true,
        }),
        verdict: power === null ? inBandVerdict : '3-s power · spinning up',
        target: 'returning',
        dimsPower: false,
        band: measuredBand,
      }
    }
    case 'heldOff': {
      const heldOff = rideStateWords.heldOff
      const seconds = planner.heldOffPedalling ?? 0
      return {
        chip: chipOf(heldOff),
        card: cardOf({
          title: 'ERG held off',
          glyph: heldOff.glyph,
          tone: 'warning',
          kicker: `${Math.floor(seconds)} of ${Math.trunc(config.heldOffSeconds)} s`,
          body: `Released twice in ${Math.trunc(config.heldOffWindowSeconds)} s. Keep pedalling steadily and ERG returns by itself after ${Math.trunc(config.heldOffSeconds)} s.`,
          progress: seconds / config.heldOffSeconds,
          outlined: true,
        }),
        verdict: floorVerdict,
        target: 'onHold',
        dimsPower: true,
        band: releasedBand,
      }
    }
    case 'released':
    case undefined: {
      const released = rideStateWords.released
      const enteredAt = planner?.stateEnteredAt
      const since = enteredAt === undefined ? undefined : Math.max(0, inputs.now - enteredAt)
      return {
        chip: chipOf(released),
        card: cardOf({
          title: 'ERG released',
          glyph: released.glyph,
          tone: 'warning',
          kicker: since === undefined ? 'Clock running' : `Clock running · ${clock(since)}`,
          body: `Pedals are free. Pedal above ${resume} W and ERG returns on its own.`,
          outlined: true,
        }),
        verdict: floorVerdict,
        target: 'onHold',
        dimsPower: true,
        band: releasedBand,
      }
    }
  }
}
