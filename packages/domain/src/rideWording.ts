// A saved ride in words, as the iPhone app says it (Sources/WorkoutDomain/RideDetailPresentation.swift,
// RideRowSubtitle.swift, HistoryPresentation.swift, TodayBoard.swift's SummaryFormat). Figures are
// read from the summary the phone stored; a figure it could not calculate shows why, never a guess.

import { timeOfDay, weekdayDayMonth } from './shortDates'
import type { RideEnding, RideListItem, RideSummary, SpanKind, StepResult } from './rideRows'

/** The nearest whole number, halves away from zero like Swift's `rounded()`. */
export function roundedWhole(value: number): number {
  if (Number.isNaN(value)) return 0
  const rounded = value < 0 ? -Math.round(-value) : Math.round(value)
  return rounded === 0 ? 0 : rounded
}

/** A duration as the screens show it: "4:05", or "1:02:03" from an hour on (`clock`). */
export function clock(seconds: number): string {
  const total = Math.max(0, roundedWhole(seconds))
  const two = (value: number) => String(value).padStart(2, '0')
  const minutes = Math.floor(total / 60) % 60
  return total >= 3600 ? `${Math.floor(total / 3600)}:${two(minutes)}:${two(total % 60)}` : `${Math.floor(total / 60)}:${two(total % 60)}`
}

/** "250 W". */
export function powerText(watts: number): string {
  return `${roundedWhole(watts)} W`
}

/** "0.85". */
export function intensityText(factor: number): string {
  return Number.isFinite(factor) ? factor.toFixed(2) : '—'
}

/** Under 10 one decimal, from 10 up a whole number (`SummaryFormat.load`). */
export function loadText(score: number): string {
  return score < 10 ? score.toFixed(1) : String(roundedWhole(score))
}

/** "72%". */
export function percentText(share: number): string {
  return `${roundedWhole(share * 100)}%`
}

/** What a row says in its name column: the workout's name, or "Ride" for a ride recorded without one. */
export function rideTitle(ride: Pick<RideListItem, 'workoutName'>): string {
  return ride.workoutName ?? 'Ride'
}

/** "Complete", "Ended early" or "Recovered". */
export function endingWord(ending: RideEnding): string {
  return ending === 'completed' ? 'Complete' : ending === 'ended_early' ? 'Ended early' : 'Recovered'
}

export type RowPart = { readonly kind: 'duration'; readonly text: string } | { readonly kind: 'endedEarly' | 'recovered' | 'simulated' }

/** The second line of a History row, in order: the duration, how the ride ended when it did not finish, and Simulated. */
export function rowSubtitle(ride: Pick<RideListItem, 'summary' | 'ending' | 'source'>): RowPart[] {
  const parts: RowPart[] = [{ kind: 'duration', text: clock(ride.summary.duration) }]
  if (ride.ending === 'ended_early') parts.push({ kind: 'endedEarly' })
  if (ride.ending === 'interrupted') parts.push({ kind: 'recovered' })
  if (ride.source === 'simulated') parts.push({ kind: 'simulated' })
  return parts
}

/** What one part of a History row says: the duration, "Ended early", "Recovered" or "Simulated". */
export function partWord(part: RowPart): string {
  return part.kind === 'duration' ? part.text : part.kind === 'endedEarly' ? 'Ended early' : part.kind === 'recovered' ? 'Recovered' : 'Simulated'
}

export function rowSubtitleText(parts: readonly RowPart[]): string {
  return parts.map(partWord).join(' · ')
}

/** "Thursday, 24 September · 18:42". */
export function dateLine(startedAt: Date, locale = 'en-GB'): string {
  const parts = new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long' }).formatToParts(startedAt)
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? ''
  return `${part('weekday')}, ${part('day')} ${part('month')} · ${timeOfDay(startedAt)}`
}

/** "· FTP 250 W at ride time", or "· No FTP at ride time". */
export function ftpLine(ftpWatts: number | null): string {
  return ftpWatts === null ? 'No FTP at ride time' : `FTP ${roundedWhole(ftpWatts)} W at ride time`
}

/** A figure's tile: its value, or why there is none. */
export interface Figure {
  readonly value: string | null
  readonly note: string | null
}

export interface Figures {
  readonly time: Figure
  readonly normalizedPower: Figure
  readonly intensityFactor: Figure
  readonly trainingStress: Figure
  readonly heartRate: Figure
  readonly work: Figure
}

/** Share of the ride's seconds that must carry power for load figures and work (`RideSummaryMetrics.minimumPowerCoverage`). */
const minimumPowerCoverage = 0.95
/** The shortest ride that gets NP, IF and TSS. */
const minimumLoadSeconds = 60

/**
 * Why the phone left a figure out of the summary, from what the summary does hold
 * (`RideSummaryMetrics.UnavailableReason`). Work needs enough power coverage; NP, IF and TSS also
 * need a minute of riding; IF and TSS also need an FTP.
 */
function missingReason(summary: RideSummary, figure: 'work' | 'normalizedPower' | 'load'): string {
  if (summary.averagePower === null) return 'No power data'
  if (summary.duration <= 0) return 'Ride under 1 min'
  if ((summary.powerCoverage ?? 0) < minimumPowerCoverage - 1e-9) return 'Incomplete power data'
  if (figure === 'work') return 'Incomplete power data'
  if (summary.duration < minimumLoadSeconds - 1e-9) return 'Ride under 1 min'
  if (figure === 'load' && summary.normalizedPower !== null && summary.ftpWatts === null) return 'No FTP on this ride'
  return 'Incomplete power data'
}

/** Time, NP, IF, TSS, average heart rate and work, as their tiles read. */
export function figures(summary: RideSummary): Figures {
  const value = (number: number | null, format: (number: number) => string, reason: string): Figure =>
    number === null ? { value: null, note: reason } : { value: format(number), note: null }
  const whole = (number: number) => String(roundedWhole(number))
  return {
    time: { value: clock(summary.duration), note: null },
    normalizedPower: value(summary.normalizedPower, whole, missingReason(summary, 'normalizedPower')),
    intensityFactor: value(summary.intensityFactor, intensityText, missingReason(summary, 'load')),
    trainingStress: value(summary.trainingStressScore, loadText, missingReason(summary, 'load')),
    heartRate: value(summary.averageHeartRate, whole, 'Not recorded'),
    work: value(summary.workKilojoules, whole, missingReason(summary, 'work')),
  }
}

export function spanName(kind: SpanKind): string {
  return kind === 'erg_released' ? 'ERG released' : 'Sensor dropout'
}

/** "ERG released: 2 times, 1:30 in total", with ", still ongoing when the ride ended" for one never closed. */
export function legendLine(kind: SpanKind, spans: readonly { kind: SpanKind; startSeconds: number; endSeconds: number; isOpen: boolean }[]): string {
  const ofKind = spans.filter((span) => span.kind === kind)
  const total = ofKind.reduce((sum, span) => sum + (span.endSeconds - span.startSeconds), 0)
  return `${spanName(kind)}: ${ofKind.length} ${ofKind.length === 1 ? 'time' : 'times'}, ${clock(total)} in total${ofKind.some((span) => span.isOpen) ? ', still ongoing when the ride ended' : ''}`
}

/** "200–250 W" for a ramp, "220 W" for a steady target; null without a target. */
export function stepTarget(step: Pick<StepResult, 'targetStartWatts' | 'targetEndWatts'>): string | null {
  const { targetStartWatts: start, targetEndWatts: end } = step
  if (start === null || end === null) return null
  return Math.abs(end - start) >= 1 ? `${roundedWhole(start)}–${roundedWhole(end)} W` : powerText(start)
}

/** What the Delete dialog says about the ride (`HistoryWording.deletionMessage`). */
export function deletionMessage(name: string, startedAt: Date): string {
  return `${name} on ${weekdayDayMonth(startedAt)} is removed from History on all your devices and from openHammy. Copies already in Strava aren't touched. This can't be undone.`
}

/** The FTP test a workout id names, as the app's FTPTest lists them. */
export function ftpTestName(workoutId: string | null): string | null {
  if (workoutId === null) return null
  const id = workoutId.split('@')[0]
  switch (id) {
    case 'ftp-test-ramp':
      return 'Ramp Test'
    case 'ftp-test-ramp-ftp':
      return 'Ramp Test (FTP-based)'
    case 'ftp-test-20min':
      return '20-Minute Test'
    default:
      return null
  }
}
