import { useAccountState, useStore } from './app-context'
import { routeOf } from './auth/accountStore'
import { AuthPage } from './auth/AuthPage'
import { ChooseRiderPage, CreateRiderPage } from './riders/RiderPages'
import { Shell } from './shell/Shell'
import { Splash } from './ui/Splash'

/** Picks the screen from where the account stands: the household sign-in, riders, or the app. */
export function App() {
  const state = useAccountState()
  const store = useStore()
  switch (routeOf(state)) {
    case 'starting':
      return <Splash title="Starting openHammy…" />
    case 'signedOut':
      return <AuthPage />
    case 'loadingRiders':
      return <Splash title="Loading your riders…" />
    case 'ridersFailed':
      return (
        <Splash title="Couldn't load your riders">
          <p className="muted">{state.error}</p>
          <div style={{ display: 'flex', gap: 12 }}>
            <button type="button" className="btn btn-primary btn-small" onClick={() => void store.retryRiders()}>
              Try again
            </button>
            <button type="button" className="btn btn-ghost btn-small" onClick={() => void store.signOut()}>
              Sign out
            </button>
          </div>
        </Splash>
      )
    case 'createRider':
      return <CreateRiderPage />
    case 'chooseRider':
      return <ChooseRiderPage />
    case 'app':
      return <Shell />
  }
}
