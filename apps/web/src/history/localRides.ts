import { RideDeletion } from '@openhammy/ride/journal'
import type { JournalStorage } from '@openhammy/ride/journalStorage'
import type { RideUploader } from '../ride/rideUploader'

/** What History needs to know about this device's own copies of rides. */
export interface LocalRides {
  /** How many of the rider's finished rides are on this device and not on the server yet. */
  waiting(profileId: string): Promise<number>
  /** Removes this device's copy of a ride the rider has deleted. */
  forget(profileId: string, rideId: string): Promise<void>
}

/** The browser's: the outbox that uploads rides, and the rider's ride journal in IndexedDB. */
export function browserLocalRides(uploader: RideUploader, journalStorage: (riderId: string) => JournalStorage): LocalRides {
  return {
    async waiting(profileId) {
      return (await uploader.waiting(profileId)).total
    },
    async forget(profileId, rideId) {
      await RideDeletion.delete(journalStorage(profileId), rideId)
    },
  }
}
