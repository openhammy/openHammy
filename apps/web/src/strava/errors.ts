import { StravaBackendError } from './backend'

/** Words for the rider. Only the kind of failure is described; nothing the rider typed is repeated. */
export function describeStravaError(error: unknown): string {
  if (error instanceof StravaBackendError) {
    switch (error.code) {
      case 'network':
        return "openHammy can't be reached. Check your connection."
      case 'not_signed_in':
        return "You're not signed in any more. Sign in again."
      case 'strava_not_set_up':
        return 'Set up the Strava app first.'
      case 'disconnect_first':
        return 'This rider is connected already. Disconnect first.'
      case 'riders_connected':
        return 'A rider is still connected through this Strava app. Disconnect riders first.'
      case 'strava_unavailable':
        return "Strava couldn't be reached, so nothing was changed. Try again."
      case 'not_connected':
        return 'This rider isn’t connected to Strava.'
      case 'reconnect_required':
        return 'Reconnect Strava to upload.'
      case 'ride_not_found':
        return 'That ride is no longer in openHammy.'
      case 'ride_has_no_samples':
        return 'No samples were recorded for this ride, so there is nothing to upload.'
      case 'invalid_client_id':
        return 'The Client ID is a number, such as 123456.'
      case 'invalid_client_secret':
        return 'The Client Secret is a run of letters and numbers, as Strava shows it.'
      case 'not_your_profile':
        return "That rider isn't on this account."
      default:
        return `That didn't work (${error.code}). Try again.`
    }
  }
  return "That didn't work. Try again."
}
