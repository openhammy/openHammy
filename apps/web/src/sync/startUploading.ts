import type { AccountStore } from '../auth/accountStore'
import type { RideUploader } from '../ride/rideUploader'
import { syncPulse } from './pulse'

/**
 * Sets the outbox going: a pulse tries what is due, coming back online or signing in tries everything
 * at once, the first sign-in of a launch also tries what the server refused, and a finished upload
 * pulses so History shows the ride.
 */
export function startUploading(uploader: RideUploader, store: AccountStore): void {
  uploader.subscribe(() => syncPulse.fire())
  syncPulse.subscribe(() => void uploader.flush('due'))
  window.addEventListener('online', () => void uploader.flush('now'))
  let launched = false
  let wasSignedIn = false
  const check = (): void => {
    const signedIn = store.getState().status === 'signedIn'
    if (signedIn && !wasSignedIn) {
      void uploader.flush(launched ? 'now' : 'launch')
      launched = true
    }
    wasSignedIn = signedIn
  }
  store.subscribe(check)
  check()
}
