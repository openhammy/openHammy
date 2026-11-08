// Builders for the summary and FIT suites, which write rides by hand as the Swift suites do: a sample
// or an event at a number of seconds since the Unix epoch, and a ride made of them. Test support only:
// nothing in the app imports it.
import type { RideEventEntry, RideEventKind, RideSampleEntry } from './recorder'
import type { RideRecord, RideRecordContext } from './summary'

/** `Date(timeIntervalSince1970:)`, to the millisecond a JavaScript date holds. */
export const at = (seconds: number): Date => new Date(Math.round(seconds * 1000))

/** A reading that may be absent: Swift's `Double?`. */
export type Optional = number | undefined

/** A sample with only the readings that are given; the rest are absent, as in the journal. */
export function rideSample(t: number, readings: { elapsed?: Optional; power?: Optional; targetPower?: Optional; cadence?: Optional; heartRate?: Optional }): RideSampleEntry {
  const { elapsed, power, targetPower, cadence, heartRate } = readings
  return {
    t: at(t),
    ...(power === undefined ? {} : { power }),
    ...(targetPower === undefined ? {} : { targetPower }),
    ...(cadence === undefined ? {} : { cadence }),
    ...(heartRate === undefined ? {} : { heartRate }),
    ...(elapsed === undefined ? {} : { elapsed }),
  }
}

/** An event with only the fields that are given. */
export function rideEvent(t: number, kind: RideEventKind, fields: { value?: Optional; elapsed?: Optional } = {}): RideEventEntry {
  const { value, elapsed } = fields
  return { t: at(t), kind, ...(value === undefined ? {} : { value }), ...(elapsed === undefined ? {} : { elapsed }) }
}

/** A saved ride; `context` is absent for a journal written before it existed. */
export function rideOf(parts: { samples: readonly RideSampleEntry[]; events?: readonly RideEventEntry[]; ftpWatts?: number | null; id?: string; startedAt?: Date; context?: RideRecordContext | undefined }): RideRecord {
  return {
    id: parts.id ?? '00000000-0000-4000-8000-000000000001',
    startedAt: parts.startedAt ?? at(1_000),
    ftpWatts: parts.ftpWatts === undefined ? null : parts.ftpWatts,
    ...(parts.context === undefined ? {} : { context: parts.context }),
    samples: parts.samples,
    events: parts.events ?? [],
  }
}
