// What the heart-rate line over the ride's profile says and where it goes, apart from drawing it: the
// words of its legend and of the profile's spoken value, and the line as points on the strip. Ported from
// the Swift Ride screen's RideHeartRateLine and RideHeartRateLegend. Pure: no React, no DOM.

import { roundHalfAway } from '@openhammy/domain/format'
import { HeartRateScale, type HeartRateTrace, type PlottedHeartRate, type StripLayout } from '@openhammy/ride/heartRateTrace'

/** Whether the profile carries the line: a strap is connected, or a second of the ride has carried a reading. */
export const showsHeartRate = (trace: HeartRateTrace, strapConnected: boolean): boolean => strapConnected || trace.hasReadings

/** The legend under the strip: "Heart rate", and with readings "avg 140 / max 160". */
export function heartRateLegend(trace: HeartRateTrace): { readonly title: string; readonly figures: string | null } {
  const average = trace.average
  const maximum = trace.maximum
  return {
    title: 'Heart rate',
    figures: average === undefined || maximum === undefined ? null : `avg ${roundHalfAway(average)} / max ${roundHalfAway(maximum)}`,
  }
}

/** What a screen reader adds to the strip's value. */
export function spokenHeartRate(trace: HeartRateTrace, elapsed: number): string {
  const average = trace.average
  const maximum = trace.maximum
  if (average === undefined || maximum === undefined) return 'Heart rate: no reading'
  const now = trace.current(elapsed)
  const figures = `average ${roundHalfAway(average)}, highest ${roundHalfAway(maximum)}`
  return now === undefined ? `Heart rate ${figures}` : `Heart rate ${roundHalfAway(now)} beats per minute, ${figures}`
}

/** A point of the line, as a share of the strip's width and of its height (0 at the top). */
export interface LinePoint {
  readonly x: number
  readonly y: number
}

/** Where a reading sits on the strip: `position` seconds along `total`, `bpm` on `scale`. */
export function linePoint(plotted: PlottedHeartRate, total: number, scale: HeartRateScale): LinePoint {
  const span = Math.max(total, 1)
  return { x: Math.min(Math.max(plotted.position, 0), span) / span, y: 1 - scale.fraction(plotted.bpm) }
}

/** The runs of readings as points on the strip: one run per stretch the strap kept reporting. */
export function lineRuns(trace: HeartRateTrace, shown: StripLayout, total: number): LinePoint[][] {
  const scale = trace.scale
  return trace.runs(shown).map((run) => run.map((plotted) => linePoint(plotted, total, scale)))
}

/** The guides drawn faintly behind the line, 120 and 160 bpm, as shares of the strip's height. */
export function guides(scale: HeartRateScale): { readonly bpm: number; readonly y: number }[] {
  return HeartRateScale.guides.map((bpm) => ({ bpm, y: 1 - scale.fraction(bpm) }))
}
