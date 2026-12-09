import { IntervalsBackendError } from './backend'

/** Words for the rider. Only the kind of failure is described; nothing the rider typed is repeated. */
export function describeIntervalsError(error: unknown): string {
  if (error instanceof IntervalsBackendError) {
    switch (error.code) {
      case 'network':
        return "openHammy can't be reached. Check your connection."
      case 'not_signed_in':
        return "You're not signed in any more. Sign in again."
      case 'invalid_api_key':
        return 'An API key is a run of letters and numbers, as intervals.icu shows it.'
      case 'api_key_rejected':
        return 'intervals.icu didn’t accept that key. Copy it again from Settings › Developer Settings.'
      case 'intervals_unavailable':
        return "intervals.icu couldn't be reached, so nothing was changed. Try again."
      case 'athlete_taken':
        return 'That intervals.icu account is already connected to another rider.'
      case 'disconnect_first':
        return 'This rider is connected already. Disconnect first.'
      case 'not_connected':
        return 'This rider isn’t connected to intervals.icu.'
      case 'reconnect_required':
        return 'Reconnect intervals.icu to upload.'
      case 'ride_not_found':
        return 'That ride is no longer in openHammy.'
      case 'ride_has_no_samples':
        return 'No samples were recorded for this ride, so there is nothing to upload.'
      case 'not_your_profile':
        return "That rider isn't on this account."
      default:
        return `That didn't work (${error.code}). Try again.`
    }
  }
  return "That didn't work. Try again."
}
