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
      case 'too_many_tokens':
        return 'There are 20 access tokens already. Revoke one you no longer use first.'
      case 'changed_since':
        return 'It was changed after the AI changed it, so undoing would lose that. Change it by hand if you want it back.'
      case 'already_undone':
        return 'That change was undone already.'
      case 'unknown_change':
        return 'That change is no longer in the list.'
      case 'invalid_name':
        return 'Give the token a name of up to 60 characters.'
      default:
        return `That didn't work (${error.code}). Try again.`
    }
  }
  return "That didn't work. Try again."
}
