// Test support: the Swift-written plan fixture turned into the web domain's types.

import { type Plan, type PlanEntry, type PlannedWorkout } from './plan'
import { type PlanRide } from './planWeek'
import { parseWorkout } from './workout'
import { planFixture } from './swiftFixtures'

export function plannedFromFixture(key: string): PlannedWorkout {
  const json = planFixture.workouts[key]
  if (json === undefined) throw new Error(`The fixture has no workout ${key}`)
  return { source: json.source, id: json.id, name: json.name, focus: json.focus, detail: json.detail, workout: parseWorkout(json.workout) }
}

export interface FixtureWorld {
  readonly name: string
  readonly plan: Plan
  readonly rides: PlanRide[]
  readonly deletedRides: Set<string>
  readonly today: string
  readonly timeZone: string
  readonly ftpWatts: number | null
}

export const removedAt = '2023-11-14T22:13:20Z'

export function worldFrom(json: any): FixtureWorld {
  const plan: PlanEntry[] = json.entries.map((spec: any) => ({
    id: spec.id,
    day: spec.day,
    workout: plannedFromFixture(spec.workout),
    rideId: spec.rideID,
    deletedAt: spec.deleted ? removedAt : null,
  }))
  return {
    name: json.name,
    plan,
    rides: json.rides.map((ride: any) => ({ id: ride.id, startedAt: new Date(ride.startedAt), trainingStress: ride.trainingStress })),
    deletedRides: new Set<string>(json.deletedRides),
    today: json.today,
    timeZone: json.timeZone,
    ftpWatts: json.ftpWatts,
  }
}

/** A counter of ids in the shape the Swift export numbers them: 00000000-0000-4000-8000-000000000042. */
export const fixtureId = (number: number): string => `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`
