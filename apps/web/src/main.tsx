import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { AppContext } from './app-context'
import { AccountStore } from './auth/accountStore'
import { HttpAccountBackend } from './auth/httpBackend'
import { HttpHistory } from './history/httpHistory'
import { createHttp } from './http'
import { HttpLibrary } from './library/httpLibrary'
import { loadBundledCatalog } from './library/bundledCatalog'
import { LibraryProvider } from './library/LibraryProvider'
import { HttpPlan } from './plan/httpPlan'
import { PlanProvider } from './plan/PlanProvider'
import { RideHostProvider } from './ride/RideProvider'
import { createBrowserRideHost } from './ride/rideHost'
import { HttpProfileBackend } from './profile/httpProfileBackend'
import { createProfileServices } from './profile/services'
import { applyPlatform } from './platform'
import { registerServiceWorker } from './pwa'
import { browserRiderMemory } from './riders/memory'
import './styles/app.css'
import { syncPulse } from './sync/pulse'
import { Splash } from './ui/Splash'

// The look (iOS, Android or the web) is picked before anything is drawn.
applyPlatform(document, navigator)

const container = document.getElementById('root')
if (container === null) throw new Error('index.html has no #root element.')
const root = createRoot(container)

try {
  // Every port talks to the openHammy server that served this page. The session is its HttpOnly
  // cookie; what is pulled from the server is kept in memory only and dropped at sign-out.
  const http = createHttp()
  const store = new AccountStore({ backend: new HttpAccountBackend(http), memory: browserRiderMemory() })
  const library = { backend: new HttpLibrary(http), loadCatalog: loadBundledCatalog }
  const profile = createProfileServices(new HttpProfileBackend(http))
  const rides = createBrowserRideHost()
  void store.start()
  root.render(
    <StrictMode>
      <AppContext.Provider value={{ store, history: new HttpHistory(http), profile }}>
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
  registerServiceWorker()
} catch {
  root.render(
    <Splash title="openHammy could not start">
      <p className="muted">Reload the page to try again.</p>
    </Splash>,
  )
}
