// Test support: a saved Ramp Test ride, for the tests of the FTP test flow. Nothing in the app imports it.
import type { RideEvent, RideSample, StoredRide } from '@openhammy/ride/journal'

export const rampStart = Date.UTC(2026, 10, 9, 8, 0, 0) / 1000

/**
 * A Ramp Test ridden for `seconds` seconds at `watts`, ended early by the rider. 61 seconds hold one full
 * minute, so the suggestion is 75% of `watts`; a shorter ride has no complete minute and no suggestion.
 */
export function rampRide({ id = '00000000-0000-4000-8000-0000000000a1', seconds = 90, watts = 200, ftpWatts = null, startedAt = rampStart }: { id?: string; seconds?: number; watts?: number; ftpWatts?: number | null; startedAt?: number } = {}): StoredRide {
  const samples: RideSample[] = []
  for (let second = 0; second <= seconds; second += 1) {
    samples.push({ t: startedAt + second, power: watts, targetPower: 100, cadence: 88, heartRate: null, speed: null, elapsed: second })
  }
  const events: RideEvent[] = [
    { t: startedAt, kind: 'stepEntered', value: 0, elapsed: 0 },
    { t: startedAt + seconds, kind: 'ended', value: null, elapsed: seconds },
  ]
  return {
    id,
    startedAt,
    ftpWatts,
    context: { workoutId: 'ftp-test-ramp', workoutName: 'Ramp Test', plannedSeconds: 3_600, source: 'trainer' },
    samples,
    events,
    outcome: 'finalized',
  }
}
