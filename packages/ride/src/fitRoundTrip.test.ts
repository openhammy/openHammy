// Writes fixture rides, encoded by `encodeFitActivity`, and their raw samples for
// `fit-roundtrip/verify_fit.py`, which decodes the files with three independent decoders (fitdecode,
// fitparse and the official FIT SDK) and compares what they read with the samples. The same goes for
// the workouts: every curated and test workout, encoded by `encodeFitWorkout`, in the `workouts` folder
// with the steps it is ridden as. Skipped unless `FIT_ROUND_TRIP_DIR` is set; CI sets it and runs the
// script after (see the workflow).
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import catalogFile from '@openhammy/catalog/catalog.json'
import { type LibraryWorkout, flatten, makeWorkout, parseCatalog, ramp, steady } from '@openhammy/domain'
import { describe, expect, it } from 'vitest'
import { encodeFitActivity } from './fit'
import { fitRide, fitSample, intervalRide } from './fitFixtures'
import { encodeFitWorkout } from './fitWorkout'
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

/**
 * The steps a workout is ridden as, for `verify_fit.py` to compare the file with: repeats played out,
 * each ramp cut into one-minute steps at the mean of its part. Worked out from the flattened document,
 * not from the encoder. `target` is a share of FTP, or watts for a fixed-watts workout.
 */
function riddenSteps(workout: LibraryWorkout): { seconds: number; target: number }[] {
  return flatten(workout.document).steps.flatMap((step) => {
    if (step.target.kind === 'steady') return [{ seconds: step.seconds, target: step.target.value }]
    const { from, to } = step.target
    return Array.from({ length: Math.ceil(step.seconds / 60) }, (_, index) => {
      const start = index * 60
      const end = Math.min(step.seconds, start + 60)
      return { seconds: end - start, target: from + ((to - from) * ((start + end) / 2 / step.seconds)) }
    })
  })
}

describe('FITWorkoutEncoderTests', () => {
  it.skipIf(directory === undefined)('writeWorkoutFixturesForIndependentDecoders', () => {
    const folder = join(directory as string, 'workouts')
    mkdirSync(folder, { recursive: true })
    const catalog = parseCatalog(catalogFile)
    const workouts = [...catalog.library, ...catalog.collections.flatMap((collection) => [collection.startTest.workout, ...collection.weeks.flatMap((week) => week.workouts.map((entry) => entry.workout))])]
    // Names, cadence, a falling ramp and a name too long for the file, which the catalog has none of.
    const own: LibraryWorkout = {
      id: 'own-cadence-and-names',
      name: 'Own workout with a name that is long enough to be cut at a character boundary é',
      focus: 'Custom',
      detail: '',
      document: makeWorkout([steady(120, 0.55, { name: 'Spin up', cadence: 100 }), steady(60, 1.05, { cadence: { min: 85, max: 95 } }), ramp(150, 0.8, 0.4)]),
      test: null,
      openEnded: false,
      curated: false,
    }
    const seen = new Set<string>()
    for (const workout of [...workouts, own]) {
      const key = JSON.stringify(workout.document)
      if (seen.has(key)) continue
      seen.add(key)
      const bytes = encodeFitWorkout(workout, { createdAt: new Date(1_700_000_000_000) })
      writeFileSync(join(folder, `${workout.id}.fit`), bytes)
      writeFileSync(
        join(folder, `${workout.id}.workout.json`),
        JSON.stringify({
          name: workout.name,
          relative: workout.document.structure.targetMode === 'relative',
          tolerance: workout.document.structure.tolerance,
          steps: riddenSteps(workout),
          // Played-out step -> what the file must say of it besides its power (only the workout above has any).
          ...(workout === own ? { extras: { 0: { name: 'Spin up', cadence: [100, 100] }, 1: { cadence: [85, 95] } } } : {}),
        }),
      )
      expect(bytes.length).toBeGreaterThan(14)
    }
    expect(seen.size).toBeGreaterThan(100)
  })
})
