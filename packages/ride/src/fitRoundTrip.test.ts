// Writes fixture rides, encoded by `encodeFitActivity`, and their raw samples for
// `fit-roundtrip/verify_fit.py`, which decodes the files with three independent decoders (fitdecode,
// fitparse and the official FIT SDK) and compares what they read with the samples. Skipped unless
// `FIT_ROUND_TRIP_DIR` is set; CI sets it and runs the script after (see the workflow).
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { encodeFitActivity } from './fit'
import { fitRide, fitSample, intervalRide } from './fitFixtures'
import type { RideRecord } from './summary'

const directory = process.env['FIT_ROUND_TRIP_DIR']

/** The ride's raw readings and events, as `verify_fit.py` reads them (times in Unix seconds). */
function rideDocument(ride: RideRecord): unknown {
  return {
    ftp: ride.ftpWatts,
    simulated: ride.context?.source === 'simulated',
    samples: ride.samples.map((sample) => ({
      t: sample.t.getTime() / 1000,
      ...(sample.power === undefined ? {} : { power: sample.power }),
      ...(sample.heartRate === undefined ? {} : { heartRate: sample.heartRate }),
      ...(sample.cadence === undefined ? {} : { cadence: sample.cadence }),
      ...(sample.elapsed === undefined ? {} : { elapsed: sample.elapsed }),
    })),
    events: ride.events.map((event) => ({
      t: event.t.getTime() / 1000,
      kind: event.kind,
      ...(event.value === undefined ? {} : { value: event.value }),
      ...(event.elapsed === undefined ? {} : { elapsed: event.elapsed }),
    })),
  }
}

describe('FITActivityEncoderTests', () => {
  it.skipIf(directory === undefined)('writeFixturesForIndependentDecoders', () => {
    const folder = directory as string
    mkdirSync(folder, { recursive: true })
    const t = 1_700_000_000
    const seconds = (from: number, to: number): number[] => Array.from({ length: to - from + 1 }, (_, offset) => from + offset)
    const steady = fitRide({ samples: seconds(0, 120).map((second) => fitSample(t + second, second, { power: second <= 60 ? 100 : 300, heartRate: 110 + (second % 40), cadence: 88 })) })
    const rides: [string, RideRecord][] = [
      ['intervals-with-pause-and-gaps', intervalRide()],
      ['steady-full-power', steady],
      ['simulated-no-readings', fitRide({ samples: seconds(0, 30).map((second) => fitSample(t + second, second, { target: 150 })), source: 'simulated' })],
      ['ramp-test-without-ftp', fitRide({ samples: seconds(0, 120).map((second) => fitSample(t + second, second, { power: 120 + Math.floor(second / 60) * 20, cadence: 90 })), ftp: null })],
    ]
    for (const [name, ride] of rides) {
      const bytes = encodeFitActivity(ride, { utcOffsetSeconds: 3_600 })
      writeFileSync(join(folder, `${name}.fit`), bytes)
      writeFileSync(join(folder, `${name}.ride.json`), JSON.stringify(rideDocument(ride)))
      expect(bytes.length).toBeGreaterThan(14)
    }
  })
})
