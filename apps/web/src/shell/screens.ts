import { isTrainingLoadPath, pageForPath, rideIdForPath } from '../router'
import { lazyScreen } from '../ui/lazyScreen'

// Today is in the first download; the other sections are fetched on their own. The section the address names is
// asked for as soon as the page starts (`preloadScreenFor`, from main.tsx), while the account is still loading, so
// it is there when the shell is first drawn; the rest follow once the app is idle (`preloadScreensWhenIdle`), so
// the first visit to a tab finds its code already there.
export const HistoryPage = lazyScreen(() => import('../history/HistoryPage').then((module) => module.HistoryPage))
export const RideDetailPage = lazyScreen(() => import('../history/RideDetailPage').then((module) => module.RideDetailPage))
export const TrainingLoadPage = lazyScreen(() => import('../history/TrainingLoadPage').then((module) => module.TrainingLoadPage))
export const LibraryPage = lazyScreen(() => import('../library/LibraryPage').then((module) => module.LibraryPage))
export const PlanPage = lazyScreen(() => import('../plan/PlanPage').then((module) => module.PlanPage))
export const ProfilePage = lazyScreen(() => import('./ProfilePage').then((module) => module.ProfilePage))

/** Starts fetching the screen a path opens; a path that opens Today needs nothing. A failed fetch is left for the shell to ask again. */
export function preloadScreenFor(path: string): void {
  const page = pageForPath(path)
  const screens = {
    today: null,
    plan: PlanPage,
    library: LibraryPage,
    history: isTrainingLoadPath(path) ? TrainingLoadPage : rideIdForPath(path) === null ? HistoryPage : RideDetailPage,
    profile: ProfilePage,
  }
  void screens[page.id]?.preload().catch(() => undefined)
}
