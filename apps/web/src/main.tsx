import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { AppContext } from './app-context'
import { AccountStore } from './auth/accountStore'
import { HttpAccountBackend } from './auth/httpBackend'
import { HttpHistory } from './history/httpHistory'
import { browserLocalRides } from './history/localRides'
import { createHttp } from './http'
import { HttpLibrary } from './library/httpLibrary'
import { loadBundledCatalog } from './library/bundledCatalog'
import { LibraryProvider } from './library/LibraryProvider'
import { HttpPlan } from './plan/httpPlan'
import { PlanProvider } from './plan/PlanProvider'
import { RideHostProvider } from './ride/RideProvider'
import { HttpRideUpload } from './ride/httpRideUpload'
import { RideOutbox, browserOutboxStorage } from './ride/rideOutbox'
import { browserJournalStorage, createBrowserRideHost } from './ride/rideHost'
import { RideUploader } from './ride/rideUploader'
import { HttpProfileBackend } from './profile/httpProfileBackend'
import { createProfileServices } from './profile/services'
import { HttpSystem } from './system/httpSystem'
import { HttpStrava } from './strava/httpStrava'
import { applyPlatform } from './platform'
import { registerServiceWorker } from './pwa'
import { browserRiderMemory } from './riders/memory'
import './styles/screenStyles'
import './styles/app.css'
import { syncPulse } from './sync/pulse'
import { preloadScreenFor } from './shell/screens'
import { Splash } from './ui/Splash'

// The look (iOS, Android or the web) is picked before anything is drawn.
applyPlatform(document, navigator)
// The screen this address opens is fetched while the account loads, not after it.
preloadScreenFor(window.location.pathname)

/**
 * Sets the outbox going: a pulse tries what is due, coming back online or signing in tries everything
 * at once, the first sign-in of a launch also tries what the server refused, and a finished upload
 * pulses so History shows the ride.
 */
function startUploading(uploader: RideUploader, store: AccountStore): void {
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

const container = document.getElementById('root')
if (container === null) throw new Error('index.html has no #root element.')
const root = createRoot(container)

try {
  // Every port talks to the openHammy server that served this page. The session is its HttpOnly
  // cookie; what is pulled from the server is kept in memory only and dropped at sign-out.
  const http = createHttp()
  const store = new AccountStore({ backend: new HttpAccountBackend(http), memory: browserRiderMemory() })
  const library = { backend: new HttpLibrary(http), loadCatalog: loadBundledCatalog }
  const profile = createProfileServices(new HttpProfileBackend(http), new HttpSystem(http))
  // A finished ride waits in the outbox (IndexedDB) and uploads when the server answers, so riding never needs the network.
  const uploader = new RideUploader({ outbox: new RideOutbox(browserOutboxStorage()), api: new HttpRideUpload(http.client), hold: () => rides.busy })
  const rides = createBrowserRideHost({ finishedRides: uploader })
  void store.start()
  root.render(
    <StrictMode>
      <AppContext.Provider value={{ store, history: new HttpHistory(http, browserLocalRides(uploader, browserJournalStorage)), profile, strava: new HttpStrava(http) }}>
        <LibraryProvider services={library}>
          <PlanProvider services={{ backend: new HttpPlan(http) }}>
            <RideHostProvider host={rides}>
              <App />
            </RideHostProvider>
          </PlanProvider>
        </LibraryProvider>
      </AppContext.Provider>
    </StrictMode>,
  )
  syncPulse.start()
  startUploading(uploader, store)
  registerServiceWorker()
} catch {
  root.render(
    <Splash title="openHammy could not start">
      <p className="muted">Reload the page to try again.</p>
    </Splash>,
  )
}
