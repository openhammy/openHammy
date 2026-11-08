import { type PlannedWorkout, workoutToJSON } from '@openhammy/domain'
import type { FakePlan } from './fakePlan'

export const entryId = (number: number): string => `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`

/** Test support: a row another device wrote, with the workout as the app stores it. */
export function seedEntry(plan: FakePlan, profileId: string, number: number, day: string, workout: PlannedWorkout, extra: Record<string, unknown> = {}) {
  return plan.seed(profileId, {
    id: entryId(number),
    day,
    workoutSource: workout.source,
    workoutId: workout.id,
    name: workout.name,
    focus: workout.focus,
    detail: workout.detail,
    document: workoutToJSON(workout.workout),
    ...extra,
  })
}
