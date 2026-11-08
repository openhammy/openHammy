import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { AppContext } from './app-context'
import { AccountStore } from './auth/accountStore'
import { FakeBackend } from './auth/fakeBackend'
import { FakeHistory } from './history/fakeHistory'
import { FakeLibrary } from './library/fakeLibrary'
import { loadBundledCatalog } from './library/bundledCatalog'
import { LibraryProvider } from './library/LibraryProvider'
import { FakePlan } from './plan/fakePlan'
import { PlanProvider } from './plan/PlanProvider'
import { FakeProfileBackend } from './profile/fakeProfileBackend'
import { createProfileServices } from './profile/services'
import { registerServiceWorker } from './pwa'
import { browserRiderMemory } from './riders/memory'
import './styles/app.css'
import { Splash } from './ui/Splash'

const container = document.getElementById('root')
if (container === null) throw new Error('index.html has no #root element.')
const root = createRoot(container)

try {
  // Phase 1A runs on the in-memory fakes behind the five ports, so nothing is stored anywhere and a
  // reload starts over. Phase 1B swaps each for an adapter that talks to the openHammy server.
  const store = new AccountStore({ backend: new FakeBackend(), memory: browserRiderMemory() })
  const library = { backend: new FakeLibrary(), loadCatalog: loadBundledCatalog }
  const profile = createProfileServices(new FakeProfileBackend())
  void store.start()
  root.render(
    <StrictMode>
      <AppContext.Provider value={{ store, history: new FakeHistory(), profile }}>
        <LibraryProvider services={library}>
          <PlanProvider services={{ backend: new FakePlan() }}>
            <App />
          </PlanProvider>
        </LibraryProvider>
      </AppContext.Provider>
    </StrictMode>,
  )
  registerServiceWorker()
} catch {
  root.render(
    <Splash title="openHammy could not start">
      <p className="muted">Reload the page to try again.</p>
    </Splash>,
  )
}
