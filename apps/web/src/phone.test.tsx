// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type FtpEntry, type Rider, makeWorkout, steady, timestampOf, workoutToJSON } from '@openhammy/domain'
import { plannedFromFixture } from '@openhammy/domain/planFixtures'
import { catalog } from '@openhammy/domain/swiftFixtures'
import { FakeHistory } from './history/fakeHistory'
import { RideChart } from './history/RideChart'
import { FtpChart } from './profile/FtpSection'
import { HistoryPage } from './history/HistoryPage'
import { LibraryPage } from './library/LibraryPage'
import { TrainingLoadPage } from './history/TrainingLoadPage'
import { addRide, profileId } from './history/testRides'
import { FakeLibrary } from './library/fakeLibrary'
import { LibraryProvider } from './library/LibraryProvider'
import { FakePlan } from './plan/fakePlan'
import { NoticeBar } from './plan/NoticeBar'
import { PlanPage } from './plan/PlanPage'
import { entryId, seedEntry } from './plan/testPlan'
import { PlanTestProviders } from './plan/testProviders'
import { RideLauncherProvider } from './ride/RideProvider'
import { TodayPage } from './shell/TodayPage'
import { asPhone, asTablet } from './ui/testDesktop'
import { usePhone } from './ui/useMediaQuery'
import { renderHook } from '@testing-library/react'

// Today, Plan and History on a phone ("Ride first"): what is on the page and where its links go. What it
// looks like is the screenshot pass's to check (apps/e2e); the profile charts are checked here to be drawn.

// Wednesday 14 October 2026, 10:00.
const now = new Date(2026, 9, 14, 10, 0)
const rider: Rider = { id: profileId, slot: 1, name: 'Anna' }
const th = plannedFromFixture('th')
const end = plannedFromFixture('end')
const rec = plannedFromFixture('rec')
const ss = plannedFromFixture('ss')

let plan: FakePlan
let history: FakeHistory
let library: FakeLibrary
let restore: () => void
let launched: { name: string; entryId: string | undefined }[]

function mount(ui: React.ReactNode, path: string) {
  window.history.replaceState(null, '', path)
  window.localStorage.clear()
  return render(
    <PlanTestProviders plan={plan} history={history}>
      <LibraryProvider services={{ backend: library, loadCatalog: () => Promise.resolve(catalog) }}>
        <RideLauncherProvider launch={(workout, entryId) => launched.push({ name: workout.name, entryId })}>
          {ui}
          <NoticeBar />
        </RideLauncherProvider>
      </LibraryProvider>
    </PlanTestProviders>,
  )
}
const click = async (element: HTMLElement) => {
  await act(async () => {
    fireEvent.click(element)
  })
}
/** The blocks a profile chart drew: one path each. */
const blocks = (within_: Element): number => within_.querySelectorAll('.chart-plot svg path').length

beforeEach(() => {
  plan = new FakePlan()
  history = new FakeHistory()
  library = new FakeLibrary()
  library.ftpWatts = 250
  launched = []
  restore = asPhone()
})
afterEach(() => {
  cleanup()
  restore()
})

describe('the phone layout', () => {
  it('is a narrow window in the compact layout, or a phone turned on its side', () => {
    restore()
    expect(renderHook(() => usePhone()).result.current).toBe(false)
    restore = asPhone()
    expect(renderHook(() => usePhone()).result.current).toBe(true)
  })
})

describe('Today on a phone', () => {
  const showToday = (goals: string[] = []) => {
    plan.goals = goals
    return mount(<TodayPage rider={rider} now={now} />, '/')
  }

  it('puts the workout planned for today in the hero, with its profile, a Ride button and the next entry', async () => {
    addRide(history, 'ended-early', { id: 'ride-1', startedAt: new Date(2026, 9, 13, 18, 0) })
    seedEntry(plan, profileId, 1, '2026-10-14', th)
    seedEntry(plan, profileId, 2, '2026-10-15', rec)
    showToday()
    const hero = await screen.findByTestId('today-planned')
    expect(within(hero).getByRole('heading', { level: 1, name: '2×20 Threshold' })).toBeTruthy()
    expect(within(hero).getByText('Today · Up next')).toBeTruthy()
    expect(hero.textContent).toContain('Threshold · 1:10:00 · IF 0.86 · TSS 87')
    // The workout's profile is drawn: a block for each step (2×20 Threshold is warm-up, two efforts with a rest, and a cool-down).
    expect(blocks(within(hero).getByTestId('today-profile'))).toBeGreaterThanOrEqual(5)
    await click(within(hero).getByRole('button', { name: 'Ride' }))
    expect(launched).toEqual([{ name: '2×20 Threshold', entryId: entryId(1) }])
    // The ⋯ leads to the workout's page and the Plan.
    await click(within(hero).getByRole('button', { name: 'More for 2×20 Threshold' }))
    expect(screen.getByRole('menuitem', { name: 'Details' })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: 'Open Plan' })).toBeTruthy()
    expect(screen.getByTestId('today-next').textContent).toBe('Tomorrow: Recovery Spin 40')
  })

  it('says This week as seven days, each a link to the Plan on that day, with a dot for what the day holds', async () => {
    addRide(history, 'ended-early', { id: 'ride-1', startedAt: new Date(2026, 9, 12, 18, 0) })
    seedEntry(plan, profileId, 1, '2026-10-12', end, { rideId: 'ride-1' })
    seedEntry(plan, profileId, 2, '2026-10-14', th)
    seedEntry(plan, profileId, 3, '2026-10-16', rec)
    showToday()
    const week = await screen.findByTestId('today-this-week')
    const days = within(week).getAllByRole('listitem')
    expect(days).toHaveLength(7)
    expect(days.map((day) => day.getAttribute('data-kind'))).toEqual(['ridden', 'rest', 'today', 'rest', 'planned', 'rest', 'rest'])
    // Monday the 12th was ridden; Tuesday the 13th is a rest day.
    expect(week.querySelector('[data-day="2026-10-12"]')?.getAttribute('data-kind')).toBe('ridden')
    expect(week.querySelector('[data-day="2026-10-13"]')?.getAttribute('data-kind')).toBe('rest')
    expect(week.querySelector('[data-day="2026-10-14"]')?.getAttribute('data-kind')).toBe('today')
    expect(week.querySelector('[data-day="2026-10-16"]')?.getAttribute('data-kind')).toBe('planned')
    // Today's own day is the one filled; each day opens the Plan on it (plain /plan for today).
    expect(within(week).getByRole('link', { name: /Wednesday, planned today/u }).getAttribute('aria-current')).toBe('date')
    expect(within(week).getByRole('link', { name: /Wednesday, planned today/u }).getAttribute('href')).toBe('/plan')
    expect(within(week).getByRole('link', { name: /Friday, planned/u }).getAttribute('href')).toBe('/plan?day=2026-10-16')
    expect(screen.getByTestId('today-week-total').textContent).toMatch(/^\d+ of \d+ TSS$/u)
  })

  it('says the week’s planned load before its first ride, not No rides yet', async () => {
    seedEntry(plan, profileId, 1, '2026-10-14', th)
    seedEntry(plan, profileId, 2, '2026-10-16', rec)
    showToday()
    const week = await screen.findByTestId('today-this-week')
    const total = within(week).getByTestId('today-week-total').textContent ?? ''
    expect(total).toMatch(/^0 of [1-9]\d* TSS$/u)
    expect(within(week).getByRole('link', { name: `This week, ${total}. Opens Plan` })).toBeTruthy()
    expect(week.textContent).not.toContain('No rides yet')
  })

  it('shows the last ride as one row that opens it', async () => {
    addRide(history, 'structured-intervals', { id: 'ride-1', startedAt: new Date(2026, 9, 13, 18, 0) })
    showToday()
    const row = await screen.findByTestId('today-recent')
    expect(row.textContent).toContain('Last ride · Tuesday')
    expect(row.textContent).toContain('Yesterday')
    expect(within(row).getByRole('link').getAttribute('href')).toBe('/history/ride-1')
  })

  it('offers something to ride in the hero with nothing planned, with the four quick picks', async () => {
    showToday()
    const hero = await screen.findByTestId('today-ride-something')
    expect(within(hero).getByRole('heading', { level: 1, name: 'Ride something?' })).toBeTruthy()
    expect(hero.querySelectorAll('.ph-pick')).toHaveLength(4)
    expect(blocks(hero)).toBeGreaterThan(8)
    expect(within(hero).getByRole('link', { name: 'Browse Library' }).getAttribute('href')).toBe('/library')
    expect(within(screen.getByTestId('today-recent')).getByText(/No rides yet/u)).toBeTruthy()
    expect(screen.getByTestId('today-this-week').textContent).toContain('Nothing is estimated')
  })

  it('leads with tomorrow’s workout on a rest day, kicker and Ride included, and says Rest day under it', async () => {
    seedEntry(plan, profileId, 1, '2026-10-15', rec)
    showToday()
    const hero = await screen.findByTestId('today-planned')
    expect(within(hero).getByText('Tomorrow · Up next')).toBeTruthy()
    expect(within(hero).getByRole('heading', { level: 1, name: 'Recovery Spin 40' })).toBeTruthy()
    expect(within(hero).getByTestId('today-rest-day').textContent).toBe('Rest day')
    expect(blocks(within(hero).getByTestId('today-profile'))).toBeGreaterThanOrEqual(2)
    await click(within(hero).getByRole('button', { name: 'Ride' }))
    expect(launched).toEqual([{ name: 'Recovery Spin 40', entryId: entryId(1) }])
    // The ride-something hero is not drawn, and the week doesn't name the same workout again.
    expect(screen.queryByTestId('today-ride-something')).toBeNull()
    expect(screen.queryByTestId('today-next')).toBeNull()
  })

  it('names a later day in the kicker, and takes the first workout still to ride, not a ridden one', async () => {
    addRide(history, 'structured-intervals', { id: 'ride-1', startedAt: new Date(2026, 9, 13, 7, 0) })
    seedEntry(plan, profileId, 1, '2026-10-13', end, { rideId: 'ride-1' })
    seedEntry(plan, profileId, 2, '2026-10-16', ss)
    seedEntry(plan, profileId, 3, '2026-10-19', rec)
    showToday()
    const hero = await screen.findByTestId('today-planned')
    expect(within(hero).getByText('Friday 16 October · Up next')).toBeTruthy()
    expect(within(hero).getByRole('heading', { level: 1, name: '3×12 Sweet Spot' })).toBeTruthy()
    // The week's next line would say the same workout again, so it is left out.
    expect(screen.queryByTestId('today-next')).toBeNull()
  })

  it('reaches past this week for the next workout', async () => {
    seedEntry(plan, profileId, 1, '2026-10-27', rec)
    showToday()
    const hero = await screen.findByTestId('today-planned')
    expect(within(hero).getByText('Tuesday 27 October · Up next')).toBeTruthy()
    expect(within(hero).getByRole('heading', { level: 1, name: 'Recovery Spin 40' })).toBeTruthy()
  })

  it('says Done for today once today is ridden, and leads with the next workout when there is one', async () => {
    addRide(history, 'structured-intervals', { id: 'ride-2', startedAt: new Date(2026, 9, 14, 7, 0) })
    seedEntry(plan, profileId, 1, '2026-10-14', th, { rideId: 'ride-2' })
    seedEntry(plan, profileId, 2, '2026-10-15', rec)
    showToday()
    const hero = await screen.findByTestId('today-planned')
    expect(within(hero).getByTestId('today-rest-day').textContent).toBe('Done for today')
    expect(within(hero).getByText('Tomorrow · Up next')).toBeTruthy()
  })

  it('offers something to ride only when nothing is planned from today on, and still says the rest day', async () => {
    seedEntry(plan, profileId, 1, '2026-10-12', rec)
    showToday()
    const hero = await screen.findByTestId('today-rest-day')
    expect(hero.textContent).toContain('Rest day')
    expect(screen.getByTestId('today-ride-something')).toBeTruthy()
    expect(screen.queryByTestId('today-planned')).toBeNull()
  })

  it('suggests collections and workouts for the goal, with chips for more than one', async () => {
    showToday(['raise_ftp', 'race'])
    const hero = await screen.findByTestId('today-for-your-goal')
    expect(within(hero).getByRole('heading', { level: 1, name: 'For your goal' })).toBeTruthy()
    expect(within(hero).getByRole('button', { name: 'Raise my FTP' }).getAttribute('aria-pressed')).toBe('true')
    expect(within(hero).getByTestId('goal-collections').querySelectorAll('.ph-pick').length).toBeGreaterThan(0)
    await click(within(hero).getByRole('button', { name: 'Race' }))
    expect(within(hero).getByRole('button', { name: 'Race' }).getAttribute('aria-pressed')).toBe('true')
  })

  it('asks for an FTP where the next ride would be, before the first ride, and lists the planned workout under it', async () => {
    library.ftpWatts = null
    seedEntry(plan, profileId, 1, '2026-10-14', th)
    showToday()
    const hero = await screen.findByTestId('today-first-ride')
    expect(within(hero).getByRole('heading', { level: 1, name: 'Set your FTP' })).toBeTruthy()
    expect(within(hero).getByRole('link', { name: 'Enter your FTP' }).getAttribute('href')).toBe('/profile')
    const planned = screen.getByTestId('today-planned')
    expect(planned.textContent).toContain('2×20 Threshold')
    expect(within(planned).getByRole('link').getAttribute('href')).toBe(`/plan/workout/${entryId(1)}`)
  })

  it('draws Details in place of Ride where riding is not offered', async () => {
    seedEntry(plan, profileId, 1, '2026-10-14', th)
    cleanup()
    window.history.replaceState(null, '', '/')
    render(
      <PlanTestProviders plan={plan} history={history}>
        <LibraryProvider services={{ backend: library, loadCatalog: () => Promise.resolve(catalog) }}>
          <TodayPage rider={rider} now={now} />
        </LibraryProvider>
      </PlanTestProviders>,
    )
    const hero = await screen.findByTestId('today-planned')
    expect(within(hero).queryByRole('button', { name: 'Ride' })).toBeNull()
    expect(within(hero).getByRole('link', { name: 'Details' }).getAttribute('href')).toBe(`/plan/workout/${entryId(1)}`)
  })
})

describe('the Plan on a phone', () => {
  const showPlan = (path = '/plan') => mount(<PlanPage rider={rider} now={now} />, path)
  const strip = () => screen.getByRole('list', { name: 'Days of the week' })

  it('opens on the week as a strip, with the chosen day as one card with its profile and Ride, Move and Swap', async () => {
    seedEntry(plan, profileId, 1, '2026-10-14', th)
    seedEntry(plan, profileId, 2, '2026-10-16', ss)
    showPlan()
    expect((await screen.findByTestId('week-range')).textContent).toBe('12 – 18 Oct')
    expect(within(strip()).getAllByRole('button')).toHaveLength(7)
    expect(within(strip()).getByRole('button', { name: /Wednesday, planned today/u }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByTestId('plan-day-heading').textContent).toBe('Wednesday 14 October · Today')
    const card = screen.getByTestId('plan-day-card')
    expect(within(card).getByText('2×20 Threshold')).toBeTruthy()
    expect(blocks(within(card).getByTestId('plan-day-profile'))).toBeGreaterThanOrEqual(5)
    expect(card.querySelector('.ftp-line')?.textContent).toBe('FTP 250 W')
    for (const name of ['Ride', 'Move 2×20 Threshold', 'Swap 2×20 Threshold']) expect(within(card).getByRole('button', { name })).toBeTruthy()
    // The old week list is not drawn here.
    expect(document.querySelectorAll('li.plan-row[data-day]')).toHaveLength(0)
    expect(screen.getByTestId('week-load-total').textContent).toMatch(/^0 of \d+ TSS$/u)
  })

  it('rides the chosen workout, and moves it through the day chooser', async () => {
    seedEntry(plan, profileId, 1, '2026-10-14', th)
    showPlan()
    await screen.findByTestId('plan-day-card')
    await click(within(screen.getByTestId('plan-day-card')).getByRole('button', { name: 'Ride' }))
    expect(launched).toEqual([{ name: '2×20 Threshold', entryId: entryId(1) }])
    await click(within(screen.getByTestId('plan-day-card')).getByRole('button', { name: 'Move 2×20 Threshold' }))
    const dialog = await screen.findByRole('dialog', { name: /Move/u })
    await click(within(dialog).getByRole('button', { name: /Friday/u }))
    await waitFor(() => expect(plan.live(profileId)[0]?.day).toBe('2026-10-16'))
  })

  it('chooses another day from the strip, and shows a rest day with a way to add to it', async () => {
    seedEntry(plan, profileId, 1, '2026-10-14', th)
    seedEntry(plan, profileId, 2, '2026-10-16', ss)
    showPlan()
    await screen.findByTestId('plan-day-card')
    await click(within(strip()).getByRole('button', { name: /Friday, planned/u }))
    expect(window.location.search).toBe('?day=2026-10-16')
    expect(screen.getByTestId('plan-day-heading').textContent).toBe('Friday 16 October')
    expect(within(screen.getByTestId('plan-day-card')).getByText('3×12 Sweet Spot')).toBeTruthy()
    await click(within(strip()).getByRole('button', { name: /Thursday, rest/u }))
    const rest = screen.getByTestId('plan-day-rest')
    expect(rest.textContent).toContain('Rest day')
    await click(within(rest).getByRole('button', { name: /Add a workout on/u }))
    expect(await screen.findByRole('dialog', { name: 'Add a workout' })).toBeTruthy()
  })

  it('goes to the next week with a swipe, and back, and tells a mostly vertical drag from a swipe', async () => {
    seedEntry(plan, profileId, 1, '2026-10-14', th)
    seedEntry(plan, profileId, 2, '2026-10-21', end)
    showPlan()
    const week = await screen.findByRole('region', { name: 'Week' })
    const swipe = (from: [number, number], to: [number, number]) => {
      fireEvent.touchStart(week, { touches: [{ clientX: from[0], clientY: from[1] }] })
      fireEvent.touchEnd(week, { changedTouches: [{ clientX: to[0], clientY: to[1] }] })
    }
    swipe([200, 300], [180, 420])
    expect(screen.getByTestId('week-range').textContent).toBe('12 – 18 Oct')
    swipe([300, 300], [100, 310])
    await waitFor(() => expect(screen.getByTestId('week-range').textContent).toBe('19 – 25 Oct'))
    expect(screen.getByTestId('plan-day-heading').textContent).toBe('Monday 19 October')
    swipe([100, 300], [300, 305])
    await waitFor(() => expect(screen.getByTestId('week-range').textContent).toBe('12 – 18 Oct'))
    // Back in this week it is on today again.
    expect(screen.getByTestId('plan-day-heading').textContent).toBe('Wednesday 14 October · Today')
  })

  it('goes between weeks with the chevrons too, and Back to today from another week', async () => {
    seedEntry(plan, profileId, 1, '2026-10-21', th)
    showPlan()
    await screen.findByTestId('week-range')
    await click(screen.getByRole('button', { name: 'Next week' }))
    expect(screen.getByTestId('week-range').textContent).toBe('19 – 25 Oct')
    await click(screen.getByRole('button', { name: 'Back to today' }))
    expect(screen.getByTestId('week-range').textContent).toBe('12 – 18 Oct')
    expect(window.location.search).toBe('')
  })

  it('lists what is coming up, each with a small profile, a date and its load, and opens its page', async () => {
    seedEntry(plan, profileId, 1, '2026-10-14', th)
    seedEntry(plan, profileId, 2, '2026-10-16', ss)
    seedEntry(plan, profileId, 3, '2026-10-19', rec)
    showPlan()
    const coming = await screen.findByRole('region', { name: 'Coming up' }).catch(() => null)
    const list = (coming ?? document.querySelector('ul.ph-list')) as HTMLElement
    const rows = within(list).getAllByRole('listitem')
    expect(rows).toHaveLength(2)
    expect(rows[0]!.textContent).toContain('Fri16')
    expect(rows[0]!.textContent).toContain('3×12 Sweet Spot')
    expect(rows[0]!.textContent).toMatch(/1:04:00 · \d+ TSS/u)
    expect(blocks(rows[0]!.querySelector('.ph-thumb') as HTMLElement)).toBeGreaterThan(3)
    expect(within(rows[0]!).getByRole('link').getAttribute('href')).toBe(`/plan/workout/${entryId(2)}`)
    // A swipe's actions are there as buttons too.
    expect(rows[0]!.querySelector('[aria-label="Move: 3×12 Sweet Spot"]')).not.toBeNull()
  })

  it('opens Month from the Week | Month switch on the existing month grid, and Week brings the strip back', async () => {
    seedEntry(plan, profileId, 1, '2026-10-14', th)
    showPlan()
    await screen.findByTestId('plan-day-card')
    await click(screen.getByRole('radio', { name: 'Month' }))
    expect((await screen.findByTestId('month-title')).textContent).toBe('October 2026')
    expect(document.querySelector('.calendar')).not.toBeNull()
    expect(screen.queryByTestId('plan-day-card')).toBeNull()
    // The choice isn't kept: a new visit opens on the week.
    await click(screen.getByRole('radio', { name: 'Week' }))
    expect(await screen.findByTestId('plan-day-card')).toBeTruthy()
    expect(window.localStorage.getItem('openhammy.planView')).toBeNull()
  })

  it('adds a workout on the chosen day from the +', async () => {
    seedEntry(plan, profileId, 1, '2026-10-14', th)
    showPlan('/plan?day=2026-10-16')
    await screen.findByTestId('plan-day-rest')
    await click(screen.getByRole('button', { name: 'Add workout' }))
    const sheet = await screen.findByRole('dialog', { name: 'Add a workout' })
    expect(sheet.textContent).toContain('Friday 16 October')
  })

  it('swaps a workout for another: the new one goes on the day, the old one comes off, and Undo puts it back', async () => {
    seedEntry(plan, profileId, 1, '2026-10-14', th)
    showPlan()
    await screen.findByTestId('plan-day-card')
    await click(within(screen.getByTestId('plan-day-card')).getByRole('button', { name: 'Swap 2×20 Threshold' }))
    const sheet = await screen.findByRole('dialog', { name: 'Swap 2×20 Threshold' })
    expect(within(sheet).queryByRole('tab', { name: 'Collections' })).toBeNull()
    expect(within(sheet).getByRole('tab', { name: 'Curated' })).toBeTruthy()
    expect(within(sheet).getByRole('tab', { name: 'My workouts' })).toBeTruthy()
    await click(within(sheet).getAllByRole('button', { name: /^Add /u })[0]!)
    await waitFor(() => expect(plan.live(profileId)).toHaveLength(1))
    expect(plan.live(profileId)[0]!.name).not.toBe('2×20 Threshold')
    expect(plan.live(profileId)[0]!.day).toBe('2026-10-14')
    const notice = await screen.findByText('2×20 Threshold swapped out')
    expect(notice).toBeTruthy()
    await click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(plan.live(profileId).map((row) => [row.name, row.day])).toEqual([['2×20 Threshold', '2026-10-14']]))
  })

  it('deletes from the card’s menu with Undo, and opens the workout’s page from it', async () => {
    seedEntry(plan, profileId, 1, '2026-10-14', th)
    showPlan()
    await screen.findByTestId('plan-day-card')
    await click(screen.getByRole('button', { name: 'Actions for 2×20 Threshold' }))
    expect(screen.getByRole('menuitem', { name: 'Details' })).toBeTruthy()
    await click(screen.getByRole('menuitem', { name: 'Delete' }))
    await waitFor(() => expect(plan.live(profileId)).toHaveLength(0))
    await click(await screen.findByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(plan.live(profileId)).toHaveLength(1))
  })

  it('opens a ridden workout’s ride from its card, which has no Ride, Move or Swap', async () => {
    addRide(history, 'structured-intervals', { id: 'ride-1', startedAt: new Date(2026, 9, 12, 18, 0) })
    seedEntry(plan, profileId, 1, '2026-10-12', ss, { rideId: 'ride-1' })
    showPlan('/plan?day=2026-10-12')
    const card = await screen.findByTestId('plan-day-card')
    expect(within(card).getByRole('link', { name: 'Open the ride' }).getAttribute('href')).toBe('/history/ride-1')
    expect(within(card).queryByRole('button', { name: /^(Ride|Move|Swap)/u })).toBeNull()
    expect(within(card).getByText('Done')).toBeTruthy()
  })

  it('keeps the empty week’s actions: add a workout, browse collections and copy last week', async () => {
    seedEntry(plan, profileId, 1, '2026-10-07', th)
    showPlan()
    const empty = await screen.findByRole('region', { name: 'Nothing planned this week' })
    expect(within(empty).getByRole('button', { name: /Add workout/u })).toBeTruthy()
    expect(within(empty).getByRole('button', { name: 'Browse collections' })).toBeTruthy()
    await click(within(empty).getByRole('button', { name: /Copy last week/u }))
    await waitFor(() => expect(plan.live(profileId).some((row) => row.day === '2026-10-14')).toBe(true))
  })

  it('uses the selected day for empty-week, toolbar and rest-day Add workout on this week and another week', async () => {
    // Source: OPEN-17 selected-day — empty week Add workout must honor the selected day instead of falling back to today/Monday.
    showPlan()
    await screen.findByTestId('week-range')
    // Select Saturday 17 Oct in this week (today is Wednesday 14 Oct).
    await click(within(strip()).getByRole('button', { name: /^Saturday,/u }))
    expect(screen.getByTestId('plan-day-heading').textContent).toBe('Saturday 17 October')

    const empty = screen.getByRole('region', { name: 'Nothing planned this week' })
    await click(within(empty).getByRole('button', { name: /Add workout/u }))
    let dialog = await screen.findByRole('dialog', { name: 'Add a workout' })
    expect(dialog.textContent).toContain('Saturday 17 October')
    await click(within(dialog).getByRole('button', { name: 'Close' }))

    await click(within(screen.getByRole('banner')).getByRole('button', { name: 'Add workout' }))
    dialog = await screen.findByRole('dialog', { name: 'Add a workout' })
    expect(dialog.textContent).toContain('Saturday 17 October')
    await click(within(dialog).getByRole('button', { name: 'Close' }))

    await click(within(screen.getByTestId('plan-day-rest')).getByRole('button', { name: /Add a workout on/u }))
    dialog = await screen.findByRole('dialog', { name: 'Add a workout' })
    expect(dialog.textContent).toContain('Saturday 17 October')
    await click(within(dialog).getByRole('button', { name: 'Close' }))

    // Switch to next week (empty) and select Wednesday 21 Oct.
    await click(screen.getByRole('button', { name: 'Next week' }))
    await click(within(strip()).getByRole('button', { name: /^Wednesday,/u }))
    expect(screen.getByTestId('plan-day-heading').textContent).toBe('Wednesday 21 October')

    for (const open of [
      () => click(within(screen.getByRole('banner')).getByRole('button', { name: 'Add workout' })),
      () => click(within(screen.getByTestId('plan-day-rest')).getByRole('button', { name: /Add a workout on/u })),
      () => click(within(screen.getByRole('region', { name: 'Nothing planned this week' })).getByRole('button', { name: /Add workout/u })),
    ]) {
      await open()
      dialog = await screen.findByRole('dialog', { name: 'Add a workout' })
      expect(dialog.textContent).toContain('Wednesday 21 October')
      await click(within(dialog).getByRole('button', { name: 'Close' }))
    }

    // Save from the empty week's Add workout button and confirm it lands on Wednesday 21 Oct.
    await click(within(screen.getByRole('region', { name: 'Nothing planned this week' })).getByRole('button', { name: /Add workout/u }))
    dialog = await screen.findByRole('dialog', { name: 'Add a workout' })
    expect(dialog.textContent).toContain('Wednesday 21 October')
    await click(within(dialog).getByRole('button', { name: 'Add Recovery Spin 40' }))
    await waitFor(() => expect(plan.live(profileId).map((row) => [row.name, row.day])).toEqual([['Recovery Spin 40', '2026-10-21']]))
  })

  it('draws a week with nothing on it as seven rest days under one quiet card', async () => {
    showPlan()
    await screen.findByTestId('week-range')
    const days = within(strip()).getAllByRole('listitem')
    expect(days.map((day) => day.getAttribute('data-kind'))).toEqual(['rest', 'rest', 'rest', 'rest', 'rest', 'rest', 'rest'])
    expect(screen.getByTestId('plan-day-rest')).toBeTruthy()
  })
})

describe('History on a phone', () => {
  const showHistory = (path = '/history') => mount(<HistoryPage rider={rider} now={now} />, path)

  function ridesThisMonth(): void {
    addRide(history, 'structured-intervals', { id: 'ride-1', startedAt: new Date(2026, 9, 12, 18, 0), patch: { workout_id: 'ss', workout_name: 'Sweet Spot 3×10' } })
    addRide(history, 'ended-early', { id: 'ride-2', startedAt: new Date(2026, 9, 6, 7, 0), patch: { workout_id: 'end', workout_name: 'Endurance 60' } })
    addRide(history, 'ramp-without-ftp', { id: 'ride-3', startedAt: new Date(2026, 8, 28, 7, 0), patch: { workout_id: 'unknown-workout' } })
  }

  it('opens on the month: three totals, a calendar with a dot per ride day in its zone, and the rides with profiles', async () => {
    ridesThisMonth()
    showHistory()
    const stats = await screen.findByTestId('history-month-stats')
    expect(stats.textContent).toContain('October')
    expect(stats.textContent).toContain('2 rides')
    expect(screen.getByTestId('history-month-title').textContent).toBe('October 2026')
    // Sweet spot (zone 3) on the 12th, endurance (zone 2) on the 6th.
    expect(document.querySelector('.ph-day[data-day="2026-10-12"]')?.getAttribute('data-zone')).toBe('3')
    expect(document.querySelector('.ph-day[data-day="2026-10-06"]')?.getAttribute('data-zone')).toBe('2')
    expect(document.querySelector('.ph-day[data-day="2026-10-14"]')?.className).toContain('today')
    expect(document.querySelector('.ph-day[data-day="2026-10-13"]')?.getAttribute('data-zone')).toBeNull()
    expect(screen.getByRole('img', { name: 'Mon 12 Oct, 1 ride, zone 3' }).tagName).toBe('SPAN')
    expect(within(screen.getByRole('group', { name: 'October 2026, rides' })).queryAllByRole('button')).toHaveLength(0)
    // The legend names the zones on show, so colour isn't alone.
    expect(screen.getByRole('list', { name: 'Power zones' }).textContent).toContain('Z2')
    expect(screen.getByRole('list', { name: 'Power zones' }).textContent).toContain('Z3')
    const rows = screen.getAllByTestId('history-ride-row')
    expect(rows).toHaveLength(2)
    expect(rows[0]!.textContent).toContain('Sweet Spot 3×10')
    expect(rows[0]!.textContent).toContain('Mon 12 Oct')
    expect(blocks(rows[0]!)).toBeGreaterThan(3)
    expect(rows[0]!.getAttribute('href')).toBe('/history/ride-1')
  })

  it('opens on the month of the newest ride when this month has none yet', async () => {
    addRide(history, 'ramp-without-ftp', { id: 'ride-3', startedAt: new Date(2026, 8, 28, 7, 0), patch: { workout_id: 'ftp-test-ramp' } })
    showHistory()
    expect((await screen.findByTestId('history-month-title')).textContent).toBe('September 2026')
    expect(screen.getAllByTestId('history-ride-row')).toHaveLength(1)
    // Next month is still there to go to: this one.
    expect(screen.getByRole('button', { name: 'Next month' }).hasAttribute('disabled')).toBe(false)
  })

  it('goes back through the months, and not past this one', async () => {
    ridesThisMonth()
    showHistory()
    await screen.findByTestId('history-month-stats')
    expect(screen.getByRole('button', { name: 'Next month' }).hasAttribute('disabled')).toBe(true)
    await click(screen.getByRole('button', { name: 'Previous month' }))
    expect(screen.getByTestId('history-month-title').textContent).toBe('September 2026')
    expect(screen.getByTestId('history-month-stats').textContent).toContain('1 ride')
    // A ride whose workout is gone has no profile, and its day still has a dot.
    const row = screen.getByTestId('history-ride-row')
    expect(row.querySelector('.ph-thumb-none')).not.toBeNull()
    expect(document.querySelector('.ph-day[data-day="2026-09-28"]')?.getAttribute('data-zone')).toBe('none')
    await click(screen.getByRole('button', { name: 'Next month' }))
    expect(screen.getByTestId('history-month-title').textContent).toBe('October 2026')
  })

  it('says so in a month without rides', async () => {
    ridesThisMonth()
    showHistory()
    await screen.findByTestId('history-month-stats')
    await click(screen.getByRole('button', { name: 'Previous month' }))
    await click(screen.getByRole('button', { name: 'Previous month' }))
    expect(screen.getByTestId('history-month-empty').textContent).toBe('No rides in August.')
    expect(screen.getByTestId('history-month-stats').textContent).toContain('0 rides')
    expect(screen.getByTestId('history-month-stats').textContent).toContain('—')
  })

  it('leaves out the dash a ride without TSS used to have', async () => {
    ridesThisMonth()
    showHistory()
    await screen.findByTestId('history-month-stats')
    await click(screen.getByRole('button', { name: 'Previous month' }))
    // The September ride has no TSS (a ramp test without an FTP): its row says nothing in its place.
    const row = screen.getByTestId('history-ride-row')
    expect(row.textContent).not.toContain('—')
    expect(within(row).queryByText('TSS')).toBeNull()
  })

  it('moves the weekly chart to a Training load row that pushes its own page', async () => {
    ridesThisMonth()
    showHistory()
    expect(screen.queryByTestId('history-week-total')).toBeNull()
    const row = await screen.findByTestId('history-training-load')
    expect(row.getAttribute('href')).toBe('/history/training-load')
    expect(row.textContent).toContain('Training load')
    cleanup()
    mount(<TrainingLoadPage rider={rider} now={now} />, '/history/training-load')
    expect(await screen.findByRole('heading', { level: 1, name: 'Training load' })).toBeTruthy()
    expect(await screen.findByTestId('history-week-total')).toBeTruthy()
    expect(screen.getByRole('group', { name: 'Weekly TSS, oldest week first' }).querySelectorAll('button')).toHaveLength(8)
    expect(screen.queryByRole('radio', { name: '26 weeks' })).toBeNull()
    expect(screen.getByRole('link', { name: 'History' }).getAttribute('href')).toBe('/history')
  })

  it('keeps the empty state before the first ride, and the notice of rides waiting to upload', async () => {
    history.waiting = 2
    showHistory()
    const empty = await screen.findByTestId('history-empty')
    expect(screen.getByTestId('history-waiting').textContent).toContain('2 rides are saved on this device')
    expect(screen.queryByTestId('history-training-load')).toBeNull()
    // One centred message with a way to a ride, not a card with a second panel inside it.
    expect(empty.closest('.card')).toBeNull()
    expect(empty.querySelector('.card, .empty-state')).toBeNull()
    expect(within(empty).getByText('No rides yet')).toBeTruthy()
    expect(within(empty).getByRole('link', { name: 'Ride something' }).getAttribute('href')).toBe('/library')
  })

  it('says touch, not hover, where a ride’s chart is read, and keeps the mouse’s wording elsewhere', () => {
    const bins = [{ time: 0, power: 150, target: 150, heartRate: null }]
    const { unmount } = render(<RideChart bins={bins} spans={[]} />)
    expect(screen.getByTestId('chart-readout').textContent).toBe('Touch and hold the chart to read a 20-second bin.')
    unmount()
    restore()
    render(<RideChart bins={bins} spans={[]} />)
    expect(screen.getByTestId('chart-readout').textContent).toMatch(/^Hover the chart/u)
  })

  it('draws the FTP history at the width it has on a phone, so its labels are not shrunk with it', () => {
    const entries: FtpEntry[] = [
      { id: 'a', date: timestampOf(new Date(2026, 5, 1)), watts: 240 },
      { id: 'b', date: timestampOf(new Date(2026, 9, 1)), watts: 250 },
    ]
    const { container, unmount } = render(<FtpChart entries={entries} />)
    // A phone's drawing is as wide as the box it is in (640 where jsdom cannot measure), not the 600 a wider screen scales down.
    expect(container.querySelector('svg')!.getAttribute('viewBox')).toBe('0 0 640 140')
    unmount()
    restore()
    const wide = render(<FtpChart entries={entries} />)
    expect(wide.container.querySelector('svg')!.getAttribute('viewBox')).toBe('0 0 600 140')
  })

  it('draws the page as the regular layout still where it is not a phone', async () => {
    restore()
    ridesThisMonth()
    showHistory()
    expect(await screen.findByTestId('history-week-total')).toBeTruthy()
    expect(screen.queryByTestId('history-month-stats')).toBeNull()
    expect(vi.isMockFunction(window.matchMedia)).toBe(false)
  })
})

describe('the Library on a phone', () => {
  const showLibrary = (path: string) => mount(<LibraryPage rider={rider} />, path)

  it('counts the workouts under the chips, as Hammy does', async () => {
    showLibrary('/library')
    expect((await screen.findByTestId('library-count')).textContent).toBe('11 curated workouts')
    fireEvent.change(screen.getByLabelText('Search workouts'), { target: { value: 'sweet' } })
    expect(screen.getByTestId('library-count').textContent).toBe('1 curated workout')
  })

  it('has no count line on an iPad, whose Library is as it was', async () => {
    restore()
    restore = asTablet()
    showLibrary('/library')
    await screen.findByRole('link', { name: /3×12 Sweet Spot/u })
    expect(screen.queryByTestId('library-count')).toBeNull()
  })

  it('has no bar of buttons over the tab bar on a workout’s page: Ride is in the top bar, Edit a copy in the ⋯ menu', async () => {
    showLibrary('/library/workout/ss')
    await screen.findByRole('heading', { name: '3×12 Sweet Spot', level: 2 })
    expect(screen.queryByTestId('pinned-actions')).toBeNull()
    await click(screen.getByTestId('ride-button'))
    expect(launched).toEqual([{ name: '3×12 Sweet Spot', entryId: undefined }])
    await click(screen.getByRole('button', { name: 'More for 3×12 Sweet Spot' }))
    expect(within(screen.getByRole('menu', { name: 'More for 3×12 Sweet Spot' })).getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Edit a copy', 'Add to collection', 'Export as FIT'])
  })

  it('keeps Edit, Duplicate and Delete of the rider’s own workout in the ⋯ menu, Delete last', async () => {
    library.seed(rider.id, { id: 'a', name: 'First', document: workoutToJSON(makeWorkout([steady(600, 0.5)])) })
    showLibrary('/library/workout/a')
    await screen.findByRole('heading', { name: 'First', level: 2 })
    expect(screen.queryByTestId('pinned-actions')).toBeNull()
    await click(screen.getByRole('button', { name: 'More for First' }))
    expect(within(screen.getByRole('menu', { name: 'More for First' })).getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Edit', 'Add to collection', 'Duplicate', 'Export as FIT', 'Delete'])
  })

  it('puts Move to… and Delete of a planned workout in the ⋯ menu beside the Ride button', async () => {
    seedEntry(plan, profileId, 1, '2026-10-14', th)
    mount(<PlanPage rider={rider} now={now} />, `/plan/workout/${entryId(1)}`)
    await click(await screen.findByTestId('ride-button'))
    expect(launched).toEqual([{ name: '2×20 Threshold', entryId: entryId(1) }])
    await click(screen.getByRole('button', { name: 'More for 2×20 Threshold' }))
    expect(within(screen.getByRole('menu', { name: 'More for 2×20 Threshold' })).getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Move to…', 'Export as FIT', 'Delete'])
  })

  it('keeps the pinned buttons where it is not a phone', async () => {
    restore()
    showLibrary('/library/workout/ss')
    await screen.findByRole('heading', { name: '3×12 Sweet Spot', level: 2 })
    expect(within(screen.getByTestId('pinned-actions')).getAllByRole('button').map((button) => button.textContent)).toEqual(['Ride', 'Edit a copy'])
  })
})
