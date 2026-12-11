// "Ready to ride?" in words: each check's row, the verdict line, the rider line and which start buttons
// act. Ported from the Swift PreflightPresentation. The checks themselves are in preflightChecks.ts.

import { type LibraryWorkout, freeEffortSteps, roundHalfAway } from '@openhammy/domain'
import { monthsShort } from '@openhammy/domain/shortDates'
import { type Capabilities, supportsFreeEffort } from '@openhammy/ride/ftms'
import { type Check, type CheckAction, type PreflightChecks, verdictOf } from './preflightChecks'

/** The row's action: what it does, its word and what a screen reader says for it. */
export interface RowAction {
  readonly action: CheckAction
  readonly title: string
  readonly accessibilityLabel: string
}

/** A check as its row: what is checked, why, its fixed identifier and its one action. */
export interface Row {
  readonly title: string
  readonly detail: string
  /** The fixing action, such as Pair; null shows the verdict's word instead. */
  readonly action: RowAction | null
  readonly identifier: string
}

/** What the pairing says about the devices, for the rows that name their state. */
export interface Devices {
  /** The paired trainer's connection state, such as "Disconnected · Reconnecting". */
  readonly trainerState: string | null
  /** The paired cadence sensor, if there is one. */
  readonly cadenceSensor: string | null
  readonly cadenceSensorConnected: boolean
}

export const noDevices: Devices = { trainerState: null, cadenceSensor: null, cadenceSensorConnected: false }

const act = (action: CheckAction, title: string, accessibilityLabel: string): RowAction => ({ action, title, accessibilityLabel })

/** `check`'s row. `now` and `timeZone` decide whether the FTP was set today. */
export function rowOf(check: Check, devices: Devices = noDevices, now: Date = new Date(), timeZone?: string): Row {
  switch (check.kind) {
    case 'trainer': {
      const trainer = check.trainer
      switch (trainer.kind) {
        case 'notPaired':
          return {
            title: 'Trainer not connected',
            detail: 'No trainer paired yet. Riding needs one.',
            action: act('pair', 'Pair', 'Pair trainer'),
            identifier: 'preflight-trainer',
          }
        case 'notConnected':
          return {
            title: 'Trainer not connected',
            detail: `${trainer.name} · ${devices.trainerState ?? 'Not connected'}`,
            action: act('connect', 'Connect', 'Connect trainer'),
            identifier: 'preflight-trainer',
          }
        case 'ready':
          return { title: 'Trainer control', detail: `${trainer.name} connected · ERG ready`, action: null, identifier: 'preflight-trainer' }
        case 'readOnly':
          return {
            title: 'Trainer control',
            detail: `${trainer.name} connected · read-only. You set the resistance; targets are shown only.`,
            action: null,
            identifier: 'preflight-trainer',
          }
      }
    }
    case 'freeEffortRelease':
      return {
        title: 'Effort can’t be released',
        detail:
          'This trainer can hold ERG but can’t release it to a flat road or its lowest resistance level, so the 20-minute effort would be held to an earlier target. Use the Ramp Test with this trainer.',
        action: null,
        identifier: 'free-effort-unsupported',
      }
    case 'ftp': {
      const ftp = check.ftp
      switch (ftp.kind) {
        case 'ready':
          return {
            title: `FTP ${ftp.ftp.watts} W`,
            detail: `${setOnText(ftp.ftp.setOn, now, timeZone)} · targets scale from this`,
            action: null,
            identifier: 'preflight-ftp',
          }
        case 'missing':
          return {
            title: 'FTP not entered',
            detail: 'Targets are a share of your FTP. Enter it to ride.',
            action: act('enter', 'Enter', 'Enter FTP'),
            identifier: 'preflight-ftp',
          }
        case 'notNeeded':
          return {
            title: 'No FTP needed',
            detail: 'The Ramp Test rides in watts and suggests your first FTP.',
            action: null,
            identifier: 'ramp-test-without-ftp',
          }
      }
    }
    case 'heartRate': {
      const strap = check.heartRate
      switch (strap.kind) {
        case 'ready':
          return {
            title: 'Heart rate',
            detail: strap.bpm === null ? `${strap.name} connected` : `${strap.name} · ${roundHalfAway(strap.bpm)} bpm`,
            action: null,
            identifier: 'preflight-heart-rate',
          }
        case 'notPaired':
          return {
            title: 'Heart rate',
            detail: 'Not connected. Optional.',
            action: act('pair', 'Pair', 'Pair heart rate strap'),
            identifier: 'preflight-heart-rate',
          }
        case 'notConnected':
          return {
            title: 'Heart rate',
            detail: `${strap.name} not connected. Optional.`,
            action: act('connect', 'Connect', 'Connect heart rate strap'),
            identifier: 'preflight-heart-rate',
          }
      }
    }
    case 'shifter': {
      const shifter = check.shifter
      switch (shifter.kind) {
        case 'ready':
          return {
            title: 'Shifter',
            detail: shifter.note === null ? `${shifter.name} connected · shifts your gear` : `${shifter.name} connected · ${shifter.note}`,
            action: null,
            identifier: 'preflight-shifter',
          }
        case 'notPaired':
          return {
            title: 'Shifter',
            detail: 'Zwift Click, Play or Ride. Optional: the screen and the arrow keys shift too.',
            action: act('pair', 'Pair', 'Pair Zwift shifter'),
            identifier: 'preflight-shifter',
          }
        case 'notConnected':
          return {
            title: 'Shifter',
            detail: `${shifter.name} not connected${shifter.note === null ? '' : ` · ${shifter.note}`}. Optional.`,
            action: act('connect', 'Connect', 'Connect Zwift shifter'),
            identifier: 'preflight-shifter',
          }
      }
    }
    case 'targetsAboveTrainerMax': {
      const watts = Math.trunc(check.maximumWatts)
      return {
        title: check.count === 1 ? `1 target above ${watts} W` : `${check.count} targets above ${watts} W`,
        detail: 'Held at the trainer’s maximum. The workout itself doesn’t change.',
        action: null,
        identifier: 'preflight-above-max',
      }
    }
    case 'noCadenceSource': {
      const name = devices.cadenceSensor
      if (name !== null && devices.cadenceSensorConnected) {
        return { title: 'No cadence source', detail: `${name} connected · pedal to read cadence`, action: null, identifier: 'preflight-cadence' }
      }
      if (name !== null) {
        // A paired sensor that isn't reporting: try it again rather than pair another.
        return {
          title: 'No cadence source',
          detail: `${name} not connected. Bail-out will use power thresholds instead.`,
          action: act('connect', 'Connect', 'Connect cadence sensor'),
          identifier: 'preflight-cadence',
        }
      }
      return {
        title: 'No cadence source',
        detail: 'Bail-out will use power thresholds instead.',
        action: check.canAdd ? act('add', 'Add', 'Add cadence sensor') : null,
        identifier: 'preflight-cadence',
      }
    }
  }
}

/** The calendar day of `date` as a year, month and day in `timeZone` (the device's own when omitted). */
function dayOf(date: Date, timeZone: string | undefined): { readonly year: number; readonly month: number; readonly day: number } {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(date)
  const value = (type: string): number => Number(parts.find((part) => part.type === type)?.value)
  return { year: value('year'), month: value('month'), day: value('day') }
}

/**
 * "Set today", or "Set 3 Oct". The month is spelled from the app's own list, so every browser's ICU data
 * agrees ("Sep", never "Sept").
 */
export function setOnText(date: Date, now: Date = new Date(), timeZone?: string): string {
  const day = dayOf(date, timeZone)
  const today = dayOf(now, timeZone)
  if (day.year === today.year && day.month === today.month && day.day === today.day) return 'Set today'
  return `Set ${day.day} ${monthsShort[day.month - 1]}`
}

/** The verdict as its line: whether it blocks, its title and what it means. */
export interface VerdictLine {
  readonly blocks: boolean
  readonly title: string
  readonly detail: string
}

export function verdictLine(checks: readonly Check[]): VerdictLine {
  const verdict = verdictOf(checks)
  switch (verdict.kind) {
    case 'ready':
      return { blocks: false, title: 'Ready', detail: 'Nothing is blocking. You can start.' }
    case 'readyWithNotes':
      return {
        blocks: false,
        title: verdict.notes === 1 ? 'Ready, with 1 note' : `Ready, with ${verdict.notes} notes`,
        detail: 'Nothing is blocking. You can start.',
      }
    case 'cantStart':
      return {
        blocks: true,
        title: 'Can’t start yet',
        detail: verdict.issues === 1 ? '1 issue needs fixing first.' : `${verdict.issues} issues need fixing first.`,
      }
  }
}

/** The Debug-only simulated start needs only the ride's FTP, and an FTP history that loaded. */
export const canStartSimulated = (preflight: PreflightChecks, ftpUnreadable: boolean): boolean => preflight.hasFtpForRide && !ftpUnreadable

/** With two riders: "FTP 250 W · this ride lands in Anna’s History", or "No FTP yet · …". */
export function ridingAsDetail(name: string, ftpWatts: number | null): string {
  const ftp = ftpWatts === null ? 'No FTP yet' : `FTP ${ftpWatts} W`
  return `${ftp} · this ride lands in ${name}’s History`
}

/**
 * Whether a trainer ride confirmed on Preflight can still start as the sheet closes: the trainer is connected, and it can release a free
 * effort if the workout has one.
 */
export function canStartOnTrainer(workout: LibraryWorkout, connected: boolean, capabilities: Capabilities): boolean {
  return connected && (freeEffortSteps(workout).size === 0 || supportsFreeEffort(capabilities))
}
