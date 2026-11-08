import { useRef } from 'react'
import { useAccountState, useStore } from '../app-context'
import { activeRider } from '../auth/accountStore'
import { initial } from '@openhammy/domain'
import { SwitchRiderDialog } from '../riders/SwitchRiderDialog'
import { Icon, type IconName } from '../ui/Icon'
import { AppIcon } from '../ui/AppIcon'
import { type PageId, pages, usePage } from '../router'
import { HistoryPage } from '../history/HistoryPage'
import { RideDetailPage } from '../history/RideDetailPage'
import { LibraryPage } from '../library/LibraryPage'
import { NoticeBar } from '../plan/NoticeBar'
import { PlanPage } from '../plan/PlanPage'
import { ProfilePage } from './ProfilePage'
import { TodayPage } from './TodayPage'
import { useLargeTitle } from './useLargeTitle'

const icons: Record<PageId, IconName> = {
  today: 'today',
  plan: 'plan',
  library: 'library',
  history: 'history',
  profile: 'profile',
}

/**
 * The signed-in app. At regular widths (a computer, an iPad in landscape) a sidebar of the five sections
 * sits beside the current page, with the rider and Sign out at its foot. At compact widths (a phone, an
 * iPad in portrait) the same list of sections is the tab bar at the bottom: a floating glass bar in the
 * iOS look, a Material 3 navigation bar on Android. The rider, Switch rider and Sign out are then on
 * Profile, and a top bar takes the page's title once its large title has scrolled under it.
 */
export function Shell() {
  const store = useStore()
  const state = useAccountState()
  const { page, go, rideId } = usePage()
  const topBar = useRef<HTMLDivElement>(null)
  useLargeTitle(topBar, `${page.id}/${rideId ?? ''}`)
  const rider = activeRider(state)
  if (rider === null) return null

  return (
    <div className="app">
      <aside className="sidebar">
        <a className="wordmark" href="/" onClick={(event) => navigateTo(event, '/', go)}>
          <AppIcon />
          openHammy
        </a>
        <nav className="nav" aria-label="Sections">
          {pages.map((item) => (
            <a
              key={item.id}
              href={item.path}
              aria-current={item.id === page.id ? 'page' : undefined}
              onClick={(event) => navigateTo(event, item.path, go)}
            >
              <Icon name={icons[item.id]} />
              {item.title}
            </a>
          ))}
        </nav>
        <div className="sidebar-foot">
          <div className="account-card">
            <span className="avatar" aria-hidden="true">
              {initial(rider.name)}
            </span>
            <div>
              <b data-testid="active-rider">{rider.name}</b>
            </div>
            {state.riders.length > 1 && (
              <button type="button" className="icon-button" aria-label="Switch rider" onClick={() => store.requestSwitch()}>
                <Icon name="switch" size={20} />
              </button>
            )}
          </div>
          <button type="button" className="link-button" onClick={() => void store.signOut()}>
            Sign out
          </button>
        </div>
      </aside>
      {/* The compact layout's top bar. Its title is drawn from data-title, so it isn't read twice: the page's own h1 is the heading. */}
      <div ref={topBar} className="top-bar" aria-hidden="true">
        <span className="top-bar-title" data-title={page.title} />
      </div>
      <main className="main">
        <div className="main-inner">
          {page.id === 'today' && <TodayPage rider={rider} />}
          {page.id === 'plan' && <PlanPage rider={rider} />}
          {page.id === 'library' && <LibraryPage rider={rider} />}
          {page.id === 'history' && rideId === null && <HistoryPage rider={rider} />}
          {page.id === 'history' && rideId !== null && <RideDetailPage key={rideId} rider={rider} rideId={rideId} />}
          {page.id === 'profile' && <ProfilePage rider={rider} />}
        </div>
      </main>
      {state.switching && <SwitchRiderDialog />}
      <NoticeBar />
    </div>
  )
}

/** Plain left-clicks navigate inside the app; anything else (new tab, modifier keys) keeps the browser's behaviour. */
function navigateTo(event: React.MouseEvent, path: string, go: (path: string) => void): void {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  event.preventDefault()
  go(path)
}
