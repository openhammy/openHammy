import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'

// A ride as the browser stores it: samples first, then its row. Shared by the tests of the uploads to Strava and intervals.icu.
export const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')
export const RIDE = '8f3c2b1a-6d5e-4f70-9a1b-2c3d4e5f6a7b'
export const OTHER_RIDE = '1b2c3d4e-5f60-4a71-8b92-a3b4c5d6e7f8'

/** A samples object the way the browser writes one: gzip of columnar JSON, with a heart rate when asked. */
export function samplesObject(options: { heartRate?: boolean } = {}): Uint8Array {
  const count = 5
  const document = {
    version: 1,
    count,
    t: Array.from({ length: count }, (_, index) => 800_000_000 + index),
    power: Array.from({ length: count }, (_, index) => 200 + index),
    cadence: Array.from({ length: count }, () => 90),
    elapsed: Array.from({ length: count }, (_, index) => index),
    ...(options.heartRate === true ? { heartRate: Array.from({ length: count }, (_, index) => 140 + index) } : {}),
  }
  return new Uint8Array(gzipSync(Buffer.from(JSON.stringify(document))))
}

export function rideRow(samples: Uint8Array | null, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    started_at: '2026-11-08T10:30:00.000000Z',
    ftp_watts: 250,
    workout_id: 'endurance-60',
    workout_name: 'Endurance 60',
    source: 'trainer',
    planned_seconds: 3600,
    tolerance: 0.05,
    ending: 'completed',
    duration_seconds: 5,
    summary: { duration: 5, averagePower: 202 },
    step_results: { tolerance: 0.05, controlledResistance: true, steps: [], spans: [] },
    events: [{ t: 800_000_004, kind: 'ended', elapsed: 4 }],
    sample_count: samples === null ? 0 : 5,
    ...(samples === null ? {} : { samples_sha256: sha(samples), samples_bytes: samples.length }),
    schema_version: 1,
    calc_version: 1,
    ...overrides,
  }
}
