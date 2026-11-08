// The rides of the FIT suites (the Swift FITFixtures): a fixed start, a fixed ride id, and a 2-step,
// 2-minute ride with a pause. Test support only: nothing in the app imports it.
import type { RideEventEntry, RideSampleEntry } from './recorder'
import { type Optional, at, rideEvent, rideOf, rideSample } from './rideFixtures'
import type { RideRecord } from './summary'

export const fixtureStart = 1_700_000_000.3
export const fixtureID = '1A1B2C3D-4E5F-6071-8293-A4B5C6D7E8F9'

export function fitSample(t: number, elapsed: Optional, readings: { power?: Optional; heartRate?: Optional; cadence?: Optional; target?: Optional } = {}): RideSampleEntry {
  return rideSample(t, { elapsed, power: readings.power, heartRate: readings.heartRate, cadence: readings.cadence, targetPower: readings.target })
}

export function fitRide(parts: { samples: readonly RideSampleEntry[]; events?: readonly RideEventEntry[]; source?: 'trainer' | 'simulated'; ftp?: number | null; context?: boolean }): RideRecord {
  const { samples, events = [], source = 'trainer', ftp = 250, context = true } = parts
  return rideOf({
    id: fixtureID,
    startedAt: at(fixtureStart),
    ftpWatts: ftp,
    context: context
      ? ftp === null
        ? { workoutId: 'ftp-test-ramp', workoutName: 'Ramp Test', plannedSeconds: 120, source }
        : { workoutId: 'w', workoutName: 'Sweet Spot 2×1', plannedSeconds: 120, source }
      : undefined,
    samples,
    events,
  })
}

/**
 * A 2-step, 2-minute ride with a 20 s pause after the 30th second. Seconds 0-9 have no heart rate,
 * every 7th second has no cadence and every 10th (from 5) has no power.
 */
export function intervalRide(): RideRecord {
  const samples: RideSampleEntry[] = []
  const events: RideEventEntry[] = []
  let shift = 0
  const wall = (second: number): number => fixtureStart + second + shift
  const event = (kind: RideEventEntry['kind'], second: number, value?: number, offset = 0.1): void => {
    events.push(rideEvent(wall(second) + offset, kind, { value, elapsed: second }))
  }
  event('stepEntered', 0, 0, 0)
  for (let second = 0; second <= 120; second += 1) {
    if (second === 60) {
      event('stepExited', 60, 0)
      event('stepEntered', 60, 1)
    }
    samples.push(
      fitSample(wall(second), second, {
        power: second % 10 === 5 ? undefined : second < 60 ? 150 : 250,
        heartRate: second >= 10 ? 100 + Math.floor(second / 2) : undefined,
        cadence: second % 7 === 0 ? undefined : 85,
        target: second < 60 ? 150 : 250,
      }),
    )
    if (second === 30) {
      event('paused', 30, undefined, 0.5)
      shift = 20
      // Two ticks while paused repeat the workout clock; they are not ridden seconds.
      samples.push(fitSample(wall(30) - 19, 30, { power: 0, heartRate: 115, cadence: 0 }))
      samples.push(fitSample(wall(30) - 18, 30, { power: 0, heartRate: 115, cadence: 0 }))
      event('resumed', 30, undefined, -0.2)
    }
  }
  event('stepExited', 120, 1)
  event('workoutCompleted', 120)
  return fitRide({ samples, events })
}

