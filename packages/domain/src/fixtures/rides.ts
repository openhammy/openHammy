// The ride fixtures the iPhone app's Swift encoder wrote, frozen here as openHammy's own baseline. Nothing
// regenerates them. Test support only: nothing in the app imports it.
import { readFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { RideSample } from '../rideSamples'

const directory = join(dirname(fileURLToPath(import.meta.url)), 'rides')

export const fixtureNames = ['structured-intervals', 'ended-early', 'ramp-without-ftp', 'no-samples'] as const
export type FixtureName = (typeof fixtureNames)[number]

/** What the Swift side computed from the ride (the frozen expected file). */
export interface Expected {
  readonly schemaVersion: number
  readonly rideId: string
  readonly samples: readonly RideSample[]
  readonly bins: readonly { time: number; power: number | null; target: number | null; heartRate: number | null }[]
  readonly timeInZoneSeconds: readonly number[]
  readonly timeInZoneUnavailable: 'noFTP' | 'noPower' | null
}

export interface RideFixture {
  readonly name: FixtureName
  /** The `rides` row as the app uploads it (timestamps ISO 8601 with `Z`; Postgres answers with `+00:00`). */
  readonly row: Record<string, unknown>
  /** The samples object's bytes exactly as the app wrote them; null for a ride without samples. */
  readonly samplesObject: Uint8Array | null
  readonly expected: Expected
}

/** Swift leaves a nil out of the file; the web reads it as null. */
function readExpected(path: string): Expected {
  const parsed = JSON.parse(readFileSync(path, 'utf8')) as Omit<Expected, 'timeInZoneUnavailable'> & Partial<Expected>
  return { ...parsed, timeInZoneUnavailable: parsed.timeInZoneUnavailable ?? null } as Expected
}

export function loadFixture(name: FixtureName): RideFixture {
  const file = (suffix: string) => join(directory, `${name}.${suffix}`)
  const object = file('samples.json.gz')
  return {
    name,
    row: JSON.parse(readFileSync(file('row.json'), 'utf8')) as Record<string, unknown>,
    samplesObject: existsSync(object) ? new Uint8Array(readFileSync(object)) : null,
    expected: readExpected(file('expected.json')),
  }
}

/** The row as PostgREST returns it: lowercase uuids and Postgres' timestamp spelling. */
export function asDataApiRow(fixture: RideFixture): Record<string, unknown> {
  const row = { ...fixture.row }
  for (const key of ['id', 'profile_id']) row[key] = String(row[key]).toLowerCase()
  row['started_at'] = String(row['started_at']).replace(/Z$/u, '+00:00')
  return row
}
