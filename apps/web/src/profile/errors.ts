import { DetailsError } from '@openhammy/domain'
import { ProfileBackendError } from './backend'

/**
 * Words for the rider. Only the kind of failure is described: nothing the rider typed is repeated,
 * and nothing is logged.
 */
export function describeProfileError(error: unknown): string {
  if (error instanceof DetailsError) return error.message
  if (error instanceof ProfileBackendError) {
    switch (error.code) {
      case 'network':
        return "openHammy can't be reached. Check your connection."
      case 'details_newer':
        return 'These details were written by a newer version of openHammy. Update the web app to change them.'
      case 'details_conflict':
        return 'Another device kept changing these details. Try again.'
      case 'details_failed':
        return "openHammy couldn't load these details. Try again."
      case 'details_save_failed':
        return "openHammy couldn't save that. Try again."
      case 'ftp_failed':
        return "openHammy couldn't load the FTP history. Try again."
      case 'ftp_save_failed':
        return "openHammy couldn't save that FTP. Try again."
      case 'not_signed_in':
        return "You're not signed in any more. Sign in again."
      case 'export_failed':
      case 'rides_failed':
      case 'samples_download_failed':
        return "openHammy couldn't read all your data. Try again."
      case 'not_your_profile':
        return "That rider isn't on this account."
      default:
        return `That didn't work (${error.code}). Try again.`
    }
  }
  return "That didn't work. Try again."
}
