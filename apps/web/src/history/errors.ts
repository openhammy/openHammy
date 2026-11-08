import { BackendError } from '../auth/backend'
import { SamplesError } from '@openhammy/domain/rideSamples'

/** Words for the rider. Only the kind of failure is described; nothing is logged. */
export function describeHistoryError(error: unknown): string {
  if (error instanceof SamplesError) {
    switch (error.kind) {
      case 'checksum':
        return "The ride's samples don't match what was saved, so they aren't shown."
      case 'unsupportedVersion':
        return "This ride's samples were saved by a newer version of openHammy than this page understands. Reload the page to update."
      case 'malformed':
        return "The ride's samples couldn't be read."
    }
  }
  if (error instanceof BackendError) {
    switch (error.code) {
      case 'network':
        return "openHammy can't be reached. Check your connection."
      case 'rides_failed':
        return "Your rides couldn't be loaded."
      case 'ride_failed':
        return "This ride couldn't be loaded."
      case 'ride_unreadable':
        return 'This ride was saved by a newer version of openHammy than this page understands. Reload the page to update.'
      case 'samples_failed':
        return "The ride's samples couldn't be downloaded."
      case 'decision_failed':
        return "The FTP test's answer couldn't be loaded."
      case 'delete_failed':
        return "The ride wasn't deleted."
      default:
        return `That didn't work (${error.code}).`
    }
  }
  return "That didn't work."
}
