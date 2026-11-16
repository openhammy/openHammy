import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAccountState, useStore } from '../app-context'
import { activeRider } from '../auth/accountStore'
import { initial } from '@openhammy/domain'
import { SwitchRiderDialog } from '../riders/SwitchRiderDialog'
import { Icon, type IconName } from '../ui/Icon'
import { AppIcon } from '../ui/AppIcon'
import { type PageId, goBack, isTrainingLoadPath, navigate, pages, usePage, useSearch } from '../router'
import { appPathname } from '../nav/base'
import { askToLeave } from '../nav/leaveGuard'
import { NavContext } from '../nav/NavContext'
import { TabStacks } from '../nav/stack'
import { ownsSwipeBack, useEdgeSwipe } from '../nav/useEdgeSwipe'
import '../nav/transitions.css'
import { currentPlatform } from '../platform'
import { NoticeBar } from '../plan/NoticeBar'
import { RideScope } from '../ride/RideProvider'
import { useWide } from '../ui/useMediaQuery'
import { ScreenBoundary } from '../ui/ScreenBoundary'
import { preloadScreensWhenIdle } from '../ui/lazyScreen'
import { HistoryPage, LibraryPage, PlanPage, ProfilePage, RideDetailPage, TrainingLoadPage } from './screens'
import { InspectorContext } from './Inspector'
import { AppWakeLock } from './AppWakeLock'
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
 *
 * Each section keeps a stack of screens (nav/stack.ts): a workout, a collection or a ride is pushed on
 * its list and slides in, its Back sits in the top bar, and on iOS's home-screen app a swipe from the
 * left edge goes back. A tab brings its section back on the screen it was left on; the tab of the
 * section on show goes back to its first screen.
 *
 * On a computer the shell has a third part: the inspector's slot at the right edge (Inspector.tsx), which
 * the page on show fills with what belongs to its selected item. The page makes room while it is taken.
 */
export function Shell() {
  const store = useStore()
  const state = useAccountState()
  const { page, go, rideId } = usePage()
  const search = useSearch()
  const topBar = useRef<HTMLDivElement>(null)
  const main = useRef<HTMLElement>(null)
  useLargeTitle(topBar, appPathname(), page.title)
  // On a wide screen a ride's address opens History on it, beside its list.
  const wide = useWide()

  // Each section keeps its own stack of screens, so its tab brings back the screen it was left on.
  const [stacks] = useState(() => new TabStacks())
  const path = appPathname() + search
  useEffect(() => stacks.show(path), [stacks, path])
  // The screen on show says where its Back goes (nav/NavContext's BackButton); the edge swipe uses it too.
  const [back, setBack] = useState<string | null>(null)
  const nav = useMemo(() => ({ setBack }), [])
  // The inspector's slot: where a page's inspector is drawn, and whether one is in it.
  const [inspectorHost, setInspectorHost] = useState<HTMLElement | null>(null)
  const [inspectors, setInspectors] = useState(0)
  const occupy = useCallback(() => {
    setInspectors((count) => count + 1)
    return () => setInspectors((count) => count - 1)
  }, [])
  const inspector = useMemo(() => ({ inShell: true, host: inspectorHost, occupy }), [inspectorHost, occupy])
  useEdgeSwipe(main, back !== null && currentPlatform() === 'ios' && ownsSwipeBack(), () => {
    if (back !== null) goBack(back, { animate: false })
  })

  const openTab = (tab: PageId): void => {
    if (tab !== page.id) return navigate(stacks.top(tab))
    // The tab on show: back to its first screen, or to the top of it.
    const root = stacks.popToRoot(tab)
    if (root !== path) navigate(root)
    // Already there: what is open over the screen (the editor's page) closes, and the screen goes to its top.
    else askToLeave(() => window.scrollY > 0 && window.scrollTo({ top: 0, behavior: 'smooth' }))
  }

  useEffect(() => preloadScreensWhenIdle(), [])

  const rider = activeRider(state)
  if (rider === null) return null

  return (
    <RideScope rider={rider}>
    <AppWakeLock />
    <div className="app" data-has-back={back === null ? undefined : ''} data-inspector={inspectors > 0 ? '' : undefined}>
      <aside className="sidebar">
        <a className="wordmark" href="/" onClick={(event) => navigateTo(event, () => go('/'))}>
          <AppIcon />
          openHammy
        </a>
        <nav className="nav" aria-label="Sections">
          {pages.map((item) => (
            <a
              key={item.id}
              href={item.path}
              aria-current={item.id === page.id ? 'page' : undefined}
              onClick={(event) => navigateTo(event, () => openTab(item.id))}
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
              <button type="button" className="icon-button" aria-label="Switch rider" onClick={() => askToLeave(() => store.requestSwitch())}>
                <Icon name="switch" size={20} />
              </button>
            )}
          </div>
          <button type="button" className="link-button" onClick={() => askToLeave(() => void store.signOut())}>
            Sign out
          </button>
        </div>
      </aside>
      {/* The compact layout's top bar. Its title is drawn from data-title, so it isn't read twice: the page's own h1 is the heading. */}
      <div ref={topBar} className="top-bar" aria-hidden="true">
        <span className="top-bar-title" data-title={page.title} />
      </div>
      <main ref={main} className="main">
        <div className="main-inner">
          <NavContext.Provider value={nav}>
          <InspectorContext.Provider value={inspector}>
          <ScreenBoundary key={page.id}>
          {page.id === 'today' && <TodayPage rider={rider} />}
          {page.id === 'plan' && <PlanPage rider={rider} />}
          {page.id === 'library' && <LibraryPage rider={rider} />}
          {page.id === 'history' && (rideId === null || wide) && !isTrainingLoadPath(appPathname()) && <HistoryPage rider={rider} routedRide={wide ? rideId : null} />}
          {page.id === 'history' && isTrainingLoadPath(appPathname()) && <TrainingLoadPage rider={rider} />}
          {page.id === 'history' && rideId !== null && !wide && <RideDetailPage key={rideId} rider={rider} rideId={rideId} />}
          {page.id === 'profile' && <ProfilePage rider={rider} />}
          </ScreenBoundary>
          </InspectorContext.Provider>
          </NavContext.Provider>
        </div>
      </main>
      <div ref={setInspectorHost} className="inspector-slot" />
      {state.switching && <SwitchRiderDialog />}
      <NoticeBar />
    </div>
    </RideScope>
  )
}

/** Plain left-clicks navigate inside the app; anything else (new tab, modifier keys) keeps the browser's behaviour. */
function navigateTo(event: React.MouseEvent, go: () => void): void {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  event.preventDefault()
  go()
}
