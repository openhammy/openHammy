import { SystemBackendError } from './backend'

/** Words for the household. Only the kind of failure is described. */
export function describeSystemError(error: unknown): string {
  if (error instanceof SystemBackendError) {
    switch (error.code) {
      case 'network':
        return "openHammy can't be reached. Check your connection."
      case 'not_signed_in':
        return "You're not signed in any more. Sign in again."
      case 'export_too_large':
        return 'There is too much to put in one file. Copy the data folder instead (see the backup guide).'
      default:
        return `That didn't work (${error.code}). Try again.`
    }
  }
  return "That didn't work. Try again."
}
