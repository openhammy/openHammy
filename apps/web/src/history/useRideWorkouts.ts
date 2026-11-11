import { useEffect, useMemo, useSyncExternalStore } from 'react'
import type { LibraryWorkout } from '@openhammy/domain'
import { useCatalog, useLibraryStore } from '../library/LibraryProvider'

/** How a ride finds the workout it was ridden from: by the id its row keeps. Null for a ride without one, or one whose workout is gone. */
export interface RideWorkouts {
  readonly find: (workoutId: string | null) => LibraryWorkout | null
  /** The rider's FTP now, for rides that kept none. */
  readonly ftpWatts: number | null
}

/**
 * The workouts a rider's rides could have been ridden from: the curated Library, the workouts of the
 * collections and the rider's own. History's phone layout draws each ride's profile from them (it only
 * keeps the workout's name and id, not its steps), and a ride whose workout isn't among them goes without one.
 */
export function useRideWorkouts(profileId: string): RideWorkouts {
  const store = useLibraryStore(profileId)
  const library = useSyncExternalStore(store.subscribe, store.getState)
  const { state } = useCatalog()
  useEffect(() => {
    void store.load()
  }, [store])
  const catalog = state.status === 'ready' ? state.catalog : null
  return useMemo(() => {
    const byId = new Map<string, LibraryWorkout>()
    if (catalog !== null) {
      for (const workout of catalog.library) byId.set(workout.id, workout)
      for (const collection of catalog.collections) {
        for (const slot of [collection.startTest, ...collection.weeks.flatMap((week) => week.workouts)]) if (!byId.has(slot.id)) byId.set(slot.id, slot.workout)
      }
    }
    for (const saved of library.saved) byId.set(saved.workout.id, saved.workout)
    return { find: (workoutId) => (workoutId === null ? null : (byId.get(workoutId) ?? null)), ftpWatts: library.ftpWatts }
  }, [catalog, library.saved, library.ftpWatts])
}
