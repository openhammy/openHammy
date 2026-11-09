import type { LibraryWorkout } from '@openhammy/domain'
import { downloadBytes } from './download'

export type ExportOutcome = { readonly kind: 'exported'; readonly message: string } | { readonly kind: 'failed'; readonly message: string }

/**
 * Saves a workout as a FIT workout file: its steps as time steps with power targets in percent of FTP
 * (watts for a fixed-watts workout), so head units and other trainer apps read it, and so does the
 * Library's own Import. The writer is loaded when it is first needed.
 */
export async function exportWorkoutAsFit(workout: LibraryWorkout, ftpWatts: number | null): Promise<ExportOutcome> {
  try {
    const { FitWorkoutFailure, encodeFitWorkout, fitWorkoutFileName } = await import('@openhammy/ride/fitWorkout')
    try {
      const bytes = encodeFitWorkout(workout, { createdAt: new Date(), ftpWatts })
      downloadBytes(bytes, fitWorkoutFileName(workout.name))
      return { kind: 'exported', message: `Exported '${workout.name}' as a FIT file.` }
    } catch (error) {
      if (error instanceof FitWorkoutFailure) return { kind: 'failed', message: error.message }
      throw error
    }
  } catch {
    return { kind: 'failed', message: "Couldn't write the FIT file. Try again." }
  }
}
