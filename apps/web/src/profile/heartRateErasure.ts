// Deleting heart rate from the rides the account already holds, when a rider withdraws the consent
// (Profile → Heart rate → switch off → "Turn off and delete") or deletes it from rides saved before
// they were asked. The rider details carry the boundary (`erasedThrough`); this finishes the account's
// copy the way the iPhone app's sync does (ProfileSyncEngine.pushHeartRateErasure): the samples
// object is stored again without heart rate under its new hash, then `erase_ride_heart_rate` swaps
// the ride's row over to it, takes the heart rate figures out of its summary and queues the old object
// for removal. Every other device strips its own copy when it pulls the details.
import type { Timestamp } from '@openhammy/domain'
import type { ProfileBackend } from './backend'
import { hasHeartRate, packSamples, readSamples, samplesPath, withoutHeartRate } from './samples'

export interface ErasureProgress {
  readonly done: number
  readonly total: number
}

export interface ErasureResult {
  /** Rides whose heart rate was removed from the account. */
  readonly erased: number
  /** Rides that held no heart rate in their samples. */
  readonly untouched: number
}

/** Thrown when some rides could not be finished; the boundary is recorded, so running it again carries on. */
export class ErasureIncomplete extends Error {
  readonly failed: number
  readonly result: ErasureResult

  constructor(failed: number, result: ErasureResult) {
    super(`Heart rate couldn't be removed from ${failed} ride${failed === 1 ? '' : 's'} yet.`)
    this.name = 'ErasureIncomplete'
    this.failed = failed
    this.result = result
  }
}

export async function eraseRideHeartRates(options: {
  backend: ProfileBackend
  accountId: string
  profileId: string
  through: Timestamp
  onProgress?: (progress: ErasureProgress) => void
}): Promise<ErasureResult> {
  const { backend, accountId, profileId, through, onProgress } = options
  const rides = await backend.ridesToStrip(profileId, through)
  let erased = 0
  let untouched = 0
  let failed = 0
  onProgress?.({ done: 0, total: rides.length })
  for (const [index, ride] of rides.entries()) {
    try {
      const document = await readSamples(await backend.downloadSamples(ride.samplesPath))
      if (hasHeartRate(document)) {
        const { object, sha256 } = await packSamples(withoutHeartRate(document))
        const path = samplesPath(accountId, profileId, ride.id, sha256)
        await backend.uploadSamples(path, object)
        await backend.eraseRideHeartRate(profileId, ride.id, path, sha256, object.length)
        erased += 1
      } else {
        untouched += 1
      }
    } catch {
      // A ride the network or the server refused stays as it is; the rest carry on and the rider can run it again.
      failed += 1
    }
    onProgress?.({ done: index + 1, total: rides.length })
  }
  const result = { erased, untouched }
  if (failed > 0) throw new ErasureIncomplete(failed, result)
  return result
}
