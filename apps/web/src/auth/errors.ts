import { CredentialError, RiderError } from '@openhammy/domain'
import { BackendError } from './backend'

/**
 * Words for the rider. Only the kind of failure is described: nothing the rider typed is repeated,
 * and nothing is logged.
 */
export function describeError(error: unknown): string {
  if (error instanceof CredentialError || error instanceof RiderError) return error.message
  if (error instanceof BackendError) {
    switch (error.code) {
      case 'invalid_credentials':
        return "That isn't the household password."
      case 'passwords_differ':
        return "The two passwords aren't the same."
      case 'household_exists':
        return 'This household already has a password. Sign in instead.'
      case 'over_request_rate_limit':
        return 'Too many attempts. Wait a minute and try again.'
      case 'session_not_found':
      case 'not_signed_in':
        return "You're not signed in any more. Sign in again."
      case 'network':
        return "openHammy can't be reached. Check your connection."
      case 'household_missing':
        return 'This household has no password yet. Reload the page to create one.'
      case 'household_required':
        return 'This household has no password yet. Reload the page to create one.'
      case 'cross_site_request':
        return 'openHammy refused that request because it did not come from its own page. Reload the page and try again.'
      case 'server_error':
      case 'internal_error':
        return 'openHammy ran into a problem. Try again in a moment.'
      case 'riders_failed':
        return "openHammy couldn't load your riders. Try again."
      case 'wrong_current_password':
        return "That isn't the current household password."
      case 'same_password':
        return 'Choose a password different from the current one.'
      case 'rider_save_failed':
        return "openHammy couldn't save the rider. Try again."
      default:
        return `That didn't work (${error.code}). Try again.`
    }
  }
  return "That didn't work. Try again."
}
