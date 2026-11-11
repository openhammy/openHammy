// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type Rider, makeWorkout, steady, workoutToJSON } from '@openhammy/domain'
import { plannedFromFixture } from '@openhammy/domain/planFixtures'
import { catalog } from '@openhammy/domain/swiftFixtures'
import { FakeHistory } from '../history/fakeHistory'
import { addRide, profileId } from '../history/testRides'
import { FakeLibrary } from '../library/fakeLibrary'
import { LibraryPage } from '../library/LibraryPage'
import { LibraryProvider } from '../library/LibraryProvider'
import { TodayPage } from '../shell/TodayPage'
import { FakePlan } from './fakePlan'
import { NoticeBar } from './NoticeBar'
import { PlanPage } from './PlanPage'
import { planBackPath } from './planRoutes'
import { entryId, seedEntry } from './testPlan'
import { PlanTestProviders } from './testProviders'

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

function mount(ui: React.ReactNode, path: string) {
  window.history.replaceState(null, '', path)
  window.localStorage.clear()
  return render(
    <PlanTestProviders plan={plan} history={history}>
      <LibraryProvider services={{ backend: library, loadCatalog: () => Promise.resolve(catalog) }}>
        {ui}
        <NoticeBar />
      </LibraryProvider>
    </PlanTestProviders>,
  )
}
const showPlan = (path = '/plan') => mount(<PlanPage rider={rider} now={now} />, path)
const click = async (element: HTMLElement) => {
  await act(async () => {
    fireEvent.click(element)
  })
}
const rowOn = (day: string) => document.querySelector(`li.plan-row[data-day="${day}"]`) as HTMLElement
const live = () => plan.live(profileId)

beforeEach(() => {
  plan = new FakePlan()
  history = new FakeHistory()
  library = new FakeLibrary()
  library.ftpWatts = 250
})
afterEach(() => {
  cleanup()
})

describe('the Plan week', () => {
  it('shows Monday to Sunday with each day\'s workout and Done, Missed or Today, and the week\'s load', async () => {
    addRide(history, 'structured-intervals', { id: 'ride-1', startedAt: new Date(2026, 9, 12, 18, 0) })
    seedEntry(plan, profileId, 1, '2026-10-12', ss, { rideId: 'ride-1' })
    seedEntry(plan, profileId, 2, '2026-10-13', end)
    seedEntry(plan, profileId, 3, '2026-10-14', th)
    seedEntry(plan, profileId, 4, '2026-10-16', rec)
    showPlan()
    expect(await screen.findByTestId('week-range')).toBeTruthy()
    expect(screen.getByTestId('week-range').textContent).toBe('12 – 18 Oct')
    expect(screen.getByText('This week')).toBeTruthy()
    expect(document.querySelectorAll('li.plan-row')).toHaveLength(7)
    expect(within(rowOn('2026-10-12')).getByText('Done')).toBeTruthy()
    expect(within(rowOn('2026-10-13')).getByText('Missed')).toBeTruthy()
    expect(within(rowOn('2026-10-13')).getByText('Not ridden')).toBeTruthy()
    expect(within(rowOn('2026-10-14')).getByText('Today')).toBeTruthy()
    expect(rowOn('2026-10-14').className).toContain('today')
    expect(within(rowOn('2026-10-16')).queryByText(/Done|Missed|Today/u)).toBeNull()
    expect(within(rowOn('2026-10-15')).getByText('Rest')).toBeTruthy()
    // 31 ridden of the planned 31 (ridden once Done) + 0 + 87 + 16.
    expect(screen.getByTestId('week-load-total').textContent).toMatch(/^31 of 2\d\d TSS$/u)
    expect(screen.getByTestId('week-load-line').textContent).toMatch(/^Ridden 31 · planned still to come 103 · 1 missed$/u)
    // A ridden workout opens its ride; others their planned workout.
    expect(within(rowOn('2026-10-12')).getByRole('link').getAttribute('href')).toBe('/history/ride-1')
    expect(within(rowOn('2026-10-13')).getByRole('link').getAttribute('href')).toBe(`/plan/workout/${entryId(2)}`)
    expect(within(rowOn('2026-10-12')).queryByLabelText(/Actions for/u)).not.toBeNull()
    expect(rowOn('2026-10-12').getAttribute('draggable')).toBe('false')
    expect(rowOn('2026-10-13').getAttribute('draggable')).toBe('true')
  })

  it('labels an entry an AI app added, in the week and on its own page, and no other', async () => {
    seedEntry(plan, profileId, 1, '2026-10-14', th)
    seedEntry(plan, profileId, 2, '2026-10-16', rec, { madeBy: 'ai' })
    showPlan()
    await screen.findByTestId('week-range')
    expect(within(rowOn('2026-10-16')).getByText('AI')).toBeTruthy()
    expect(within(rowOn('2026-10-16')).getByText(/made by an AI/u)).toBeTruthy()
    expect(within(rowOn('2026-10-14')).queryByText('AI')).toBeNull()
    await click(within(rowOn('2026-10-16')).getByRole('link'))
    await screen.findByRole('heading', { name: rec.name })
    expect(document.querySelector('.detail-caption .ai-badge')).not.toBeNull()
  })

  it('goes between weeks with the chevrons and back with This week', async () => {
    seedEntry(plan, profileId, 1, '2026-10-21', th)
    showPlan()
    await screen.findByTestId('week-range')
    await click(screen.getByRole('button', { name: 'Next week' }))
    expect(screen.getByTestId('week-range').textContent).toBe('19 – 25 Oct')
    expect(screen.getByText('Next week')).toBeTruthy()
    expect(within(rowOn('2026-10-21')).getByText('2×20 Threshold')).toBeTruthy()
    await click(screen.getByRole('button', { name: 'Previous week' }))
    await click(screen.getByRole('button', { name: 'Previous week' }))
    expect(screen.getByText('Last week')).toBeTruthy()
    await click(screen.getByRole('button', { name: 'This week' }))
    expect(screen.getByTestId('week-range').textContent).toBe('12 – 18 Oct')
  })

  it('moves a workout by dropping it on a day: swapping with a workout still to ride, taking a rest day', async () => {
    seedEntry(plan, profileId, 1, '2026-10-16', th)
    seedEntry(plan, profileId, 2, '2026-10-17', rec)
    showPlan()
    await screen.findByTestId('week-range')
    const drag = async (from: string, to: string) => {
      const transfer = { data: {} as Record<string, string>, setData(type: string, value: string) { this.data[type] = value }, getData(type: string) { return this.data[type] ?? '' }, effectAllowed: '', dropEffect: '' }
      await act(async () => {
        fireEvent.dragStart(rowOn(from), { dataTransfer: transfer })
      })
      await act(async () => {
        fireEvent.dragOver(rowOn(to), { dataTransfer: transfer })
      })
      await act(async () => {
        fireEvent.drop(rowOn(to), { dataTransfer: transfer })
      })
    }
    await drag('2026-10-16', '2026-10-17')
    await waitFor(() => expect(plan.row(profileId, entryId(1))?.day).toBe('2026-10-17'))
    expect(plan.row(profileId, entryId(2))?.day).toBe('2026-10-16')
    await drag('2026-10-17', '2026-10-18')
    await waitFor(() => expect(plan.row(profileId, entryId(1))?.day).toBe('2026-10-18'))
    expect(within(rowOn('2026-10-17')).getByText('Rest')).toBeTruthy()
  })

  it('moves with Move to… without swapping, and keeps the day it is on from being chosen', async () => {
    seedEntry(plan, profileId, 1, '2026-10-16', th)
    seedEntry(plan, profileId, 2, '2026-10-17', rec)
    showPlan()
    await screen.findByTestId('week-range')
    await click(within(rowOn('2026-10-16')).getByRole('button', { name: 'Actions for 2×20 Threshold' }))
    await click(screen.getByRole('menuitem', { name: 'Move to…' }))
    const dialog = screen.getByRole('dialog', { name: 'Move workout' })
    expect((within(dialog).getByText('Friday 16 October').closest('button') as HTMLButtonElement).disabled).toBe(true)
    await click(within(dialog).getByText('Saturday 17 October'))
    await waitFor(() => expect(plan.row(profileId, entryId(1))?.day).toBe('2026-10-17'))
    expect(plan.row(profileId, entryId(2))?.day).toBe('2026-10-17')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('deletes with Undo, which puts it back as a new entry', async () => {
    seedEntry(plan, profileId, 1, '2026-10-16', th)
    showPlan()
    await screen.findByTestId('week-range')
    await click(within(rowOn('2026-10-16')).getByRole('button', { name: 'Actions for 2×20 Threshold' }))
    await click(screen.getByRole('menuitem', { name: 'Delete' }))
    expect(await screen.findByTestId('undo-bar')).toBeTruthy()
    expect(screen.getByTestId('undo-bar').textContent).toContain('2×20 Threshold deleted')
    expect(within(rowOn('2026-10-16')).getByText('Rest')).toBeTruthy()
    expect(plan.row(profileId, entryId(1))?.deletedAt).not.toBeNull()
    await click(within(screen.getByTestId('undo-bar')).getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(live()).toHaveLength(1))
    expect(live()[0]?.day).toBe('2026-10-16')
    expect(live()[0]?.id).not.toBe(entryId(1))
    expect(within(rowOn('2026-10-16')).getByText('2×20 Threshold')).toBeTruthy()
  })

  it('keeps Move and Delete behind each workout row for a swipe, out of the way until it opens', async () => {
    seedEntry(plan, profileId, 1, '2026-10-16', th)
    showPlan()
    await screen.findByTestId('week-range')
    const row = rowOn('2026-10-16')
    const move = row.querySelector<HTMLButtonElement>('.swipe-tray button[aria-label="Move: 2×20 Threshold"]')!
    const remove = row.querySelector<HTMLButtonElement>('.swipe-tray button[aria-label="Delete: 2×20 Threshold"]')!
    // Closed: not in the Tab order, and not read out twice (the ⋯ menu has the same actions).
    expect(move.tabIndex).toBe(-1)
    expect(remove.getAttribute('aria-hidden')).toBe('true')
    expect(within(rowOn('2026-10-15')).queryByRole('button', { name: /^Delete: / })).toBeNull()
    await click(remove)
    expect(await screen.findByTestId('undo-bar')).toBeTruthy()
    expect(plan.row(profileId, entryId(1))?.deletedAt).not.toBeNull()
  })

  it('adds a workout to a rest day from Curated, Collections and My workouts', async () => {
    library.seed(profileId, { id: 'mine-1', name: 'My spin', document: workoutToJSON(makeWorkout([steady(1800, 0.5)])) })
    showPlan()
    await screen.findByTestId('week-range')
    await click(within(rowOn('2026-10-15')).getByRole('button', { name: /Add a workout on Thursday 15 October/u }))
    const dialog = screen.getByRole('dialog', { name: 'Add a workout' })
    expect(within(dialog).getAllByRole('button', { name: /^Add / })).toHaveLength(catalog.library.length)
    await click(within(dialog).getByRole('button', { name: 'Add 2×20 Threshold' }))
    await waitFor(() => expect(live()).toHaveLength(1))
    expect(live()[0]).toMatchObject({ day: '2026-10-15', workoutId: 'th', workoutSource: 'library' })

    await click(within(rowOn('2026-10-16')).getByRole('button', { name: /Add a workout on Friday 16 October/u }))
    const second = screen.getByRole('dialog', { name: 'Add a workout' })
    await click(within(second).getByRole('tab', { name: 'Collections' }))
    expect(within(second).getByTestId('pick-week').textContent).toBe('Week 1 · Base')
    const slot = catalog.collections[0]!.weeks[0]!.workouts[0]!
    await click(within(second).getByRole('button', { name: `Add ${slot.name}` }))
    await waitFor(() => expect(live()).toHaveLength(2))
    expect(live().find((row) => row.day === '2026-10-16')?.workoutId).toBe(slot.id)
    expect(screen.getByTestId('undo-bar').textContent).toContain('Added 1 workout to your Plan')

    await click(within(rowOn('2026-10-17')).getByRole('button', { name: /Add a workout on Saturday 17 October/u }))
    const third = screen.getByRole('dialog', { name: 'Add a workout' })
    await click(within(third).getByRole('tab', { name: 'My workouts' }))
    await click(within(third).getByRole('button', { name: 'Add My spin' }))
    await waitFor(() => expect(live()).toHaveLength(3))
    expect(live().find((row) => row.day === '2026-10-17')).toMatchObject({ workoutSource: 'mine', name: 'My spin' })
  })

  it('keeps the Add buttons in the add dialog at their own size, so the workout names have room', async () => {
    const sheets = Object.keys(import.meta.glob('../**/*.css'))
    const styles = sheets.map((sheet) => {
      const style = document.createElement('style')
      style.textContent = readFileSync(new URL(sheet, import.meta.url), 'utf8')
      document.head.append(style)
      return style
    })
    try {
      showPlan()
      await screen.findByTestId('week-range')
      await click(within(rowOn('2026-10-15')).getByRole('button', { name: /Add a workout on Thursday 15 October/u }))
      const dialog = screen.getByRole('dialog', { name: 'Add a workout' })
      for (const button of within(dialog).getAllByRole('button', { name: /^Add / })) expect(getComputedStyle(button).width).not.toBe('100%')
    } finally {
      for (const style of styles) style.remove()
    }
  })

  it('offers Copy last week on an empty week only when last week had a plan, and copying twice adds nothing', async () => {
    seedEntry(plan, profileId, 1, '2026-10-06', th)
    seedEntry(plan, profileId, 2, '2026-10-08', end)
    showPlan()
    await screen.findByTestId('week-range')
    expect(screen.getByRole('heading', { name: 'Nothing planned this week' })).toBeTruthy()
    // Last week (5 – 11 Oct) has no plan before it.
    await click(screen.getByRole('button', { name: 'Previous week' }))
    expect(screen.queryByRole('button', { name: 'Copy last week' })).toBeNull()
    await click(screen.getByRole('button', { name: 'Next week' }))
    await click(screen.getByRole('button', { name: 'Copy last week' }))
    await waitFor(() => expect(live()).toHaveLength(4))
    expect(live().map((row) => row.day).sort()).toEqual(['2026-10-06', '2026-10-08', '2026-10-13', '2026-10-15'])
    expect(screen.queryByRole('button', { name: 'Copy last week' })).toBeNull()
  })

  it('opens a planned workout with its day and state, and Move to… and Delete', async () => {
    seedEntry(plan, profileId, 1, '2026-10-15', th)
    showPlan(`/plan/workout/${entryId(1)}`)
    expect(await screen.findByRole('heading', { level: 2, name: '2×20 Threshold' })).toBeTruthy()
    expect(document.querySelector('.detail-caption')?.textContent).toBe('Thursday 15 October · Planned')
    expect(screen.getByRole('button', { name: 'Move to…' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Delete' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Ride/u })).toBeNull()
  })

  it('goes Back with the browser’s own Back to the week it came from, this week’s plain /plan too', async () => {
    seedEntry(plan, profileId, 1, '2026-10-15', th)
    showPlan('/plan')
    const link = await waitFor(() => within(rowOn('2026-10-15')).getByRole('link'))
    const entries = window.history.length
    await click(link)
    expect(window.location.pathname).toBe(`/plan/workout/${entryId(1)}`)
    expect(window.history.length).toBe(entries + 1)
    await click(await screen.findByRole('link', { name: 'Plan' }))
    await waitFor(() => expect(window.location.pathname + window.location.search).toBe('/plan'))
    expect(window.history.length).toBe(entries + 1)
  })

  it('says a planned workout is gone when another device deleted it', async () => {
    showPlan(`/plan/workout/${entryId(9)}`)
    expect(await screen.findByText('Workout not found')).toBeTruthy()
  })

  it('says why when the plan cannot be loaded', async () => {
    plan.failNext.set('fetchEntries', new (await import('../auth/backend')).BackendError('network'))
    showPlan()
    expect(await screen.findByText(/Can't reach openHammy/u)).toBeTruthy()
    await click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByTestId('week-range')).toBeTruthy()
  })
})

describe('the Plan month', () => {
  it('draws the month Monday first with Done, Missed and Planned days, the selected day and what is coming up, and remembers the choice', async () => {
    addRide(history, 'structured-intervals', { id: 'ride-1', startedAt: new Date(2026, 9, 12, 18, 0) })
    seedEntry(plan, profileId, 1, '2026-10-12', ss, { rideId: 'ride-1' })
    seedEntry(plan, profileId, 2, '2026-10-13', end)
    seedEntry(plan, profileId, 3, '2026-10-20', th)
    showPlan()
    await screen.findByTestId('week-range')
    await click(screen.getByRole('radio', { name: 'Month' }))
    expect(screen.getByTestId('month-title').textContent).toBe('October 2026')
    expect(screen.getByTestId('month-still').textContent).toBe('1 workout still to ride')
    const marker = (day: string) => document.querySelector(`button.day[data-day="${day}"]`)?.getAttribute('data-marker')
    expect(marker('2026-10-12')).toBe('done')
    expect(marker('2026-10-13')).toBe('missed')
    expect(marker('2026-10-20')).toBe('planned')
    expect(marker('2026-10-15')).toBe('none')
    // The grid starts on the Monday of the week with the 1st (Thursday 1 October): 28 September.
    expect(document.querySelector('.calendar-week button.day')?.getAttribute('data-day')).toBe('2026-09-28')
    expect(screen.getByTestId('month-day-heading').textContent).toBe('Wednesday 14 October · Today')
    await click(document.querySelector('button.day[data-day="2026-10-20"]') as HTMLElement)
    expect(screen.getByTestId('month-day-heading').textContent).toBe('Tuesday 20 October')
    expect(within(document.querySelector('.day-card') as HTMLElement).getByText('2×20 Threshold')).toBeTruthy()
    expect(window.localStorage.getItem('openhammy.planView')).toBe('month')
    cleanup()
    // A new visit in the same browser opens on the month.
    window.history.replaceState(null, '', '/plan')
    render(
      <PlanTestProviders plan={plan} history={history}>
        <LibraryProvider services={{ backend: library, loadCatalog: () => Promise.resolve(catalog) }}>
          <PlanPage rider={rider} now={now} />
        </LibraryProvider>
      </PlanTestProviders>,
    )
    expect(await screen.findByTestId('month-title')).toBeTruthy()
  })
})

describe('Today', () => {
  const showToday = (goals: string[] = []) => {
    plan.goals = goals
    return mount(<TodayPage rider={rider} now={now} />, '/')
  }

  it('shows the workout planned for today with no Ride button, this week and the next entry', async () => {
    addRide(history, 'ended-early', { id: 'ride-1', startedAt: new Date(2026, 9, 14, 6, 0) })
    seedEntry(plan, profileId, 1, '2026-10-14', th)
    seedEntry(plan, profileId, 2, '2026-10-15', rec)
    showToday()
    const card = await screen.findByTestId('today-planned')
    expect(within(card).getByRole('heading', { name: '2×20 Threshold' })).toBeTruthy()
    expect(card.textContent).toContain('Threshold · 1:10:00 · IF 0.86 · TSS 87')
    expect(within(card).getByRole('link', { name: 'Details' }).getAttribute('href')).toBe(`/plan/workout/${entryId(1)}`)
    expect(screen.queryByRole('button', { name: /^Ride/u })).toBeNull()
    expect(screen.queryByRole('link', { name: /^Ride$/u })).toBeNull()
    expect(screen.getByTestId('today-next').textContent).toBe('Tomorrow: Recovery Spin 40')
    expect(screen.getByTestId('today-week-total').textContent).toMatch(/^\d+ of 103 TSS$/u)
    expect(document.querySelectorAll('.day-bars li')).toHaveLength(7)
    expect(screen.getByTestId('today-this-week').querySelector('a.week-link')?.getAttribute('href')).toBe('/plan')
    expect(within(screen.getByTestId('today-recent')).getAllByRole('link', { name: /Endurance 60/u })).toHaveLength(1)
  })

  it('lists nothing to set up before the first ride once there is a ride', async () => {
    addRide(history, 'ended-early', { id: 'ride-1', startedAt: new Date(2026, 9, 14, 6, 0) })
    showToday()
    await screen.findByTestId('today-recent')
    await screen.findByRole('heading', { name: 'Ride something?' })
    expect(screen.queryByTestId('today-first-ride')).toBeNull()
  })

  it('shows a rest day with the next entry, and what to ride instead', async () => {
    seedEntry(plan, profileId, 1, '2026-10-15', rec)
    showToday()
    const rest = await screen.findByTestId('today-rest-day')
    expect(rest.textContent).toContain('Rest day')
    expect(rest.textContent).toContain('Tomorrow: Recovery Spin 40')
    expect(screen.getByTestId('today-ride-something')).toBeTruthy()
    expect(document.querySelectorAll('[data-testid="today-ride-something"] .tile')).toHaveLength(4)
  })

  it('says Done for today once today\'s workout is ridden', async () => {
    addRide(history, 'structured-intervals', { id: 'ride-1', startedAt: new Date(2026, 9, 14, 7, 0) })
    seedEntry(plan, profileId, 1, '2026-10-14', th, { rideId: 'ride-1' })
    showToday()
    expect((await screen.findByTestId('today-rest-day')).textContent).toContain('Done for today')
  })

  it('suggests collections and workouts for the rider\'s goal, with chips for more than one', async () => {
    showToday(['raise_ftp', 'race'])
    const card = await screen.findByTestId('today-for-your-goal')
    expect(within(card).getByRole('heading', { name: 'For your goal' })).toBeTruthy()
    expect(within(card).getByRole('button', { name: 'Raise my FTP' }).getAttribute('aria-pressed')).toBe('true')
    expect(within(card).getAllByRole('link').filter((link) => link.getAttribute('href')?.startsWith('/library/collection/'))).toHaveLength(3)
    expect(within(card).getByTestId('goal-workouts').querySelectorAll('.tile')).toHaveLength(4)
    expect(within(card).getByText('≈25 min · sets FTP')).toBeTruthy()
    await click(within(card).getByRole('button', { name: 'Race' }))
    expect(within(card).getByRole('button', { name: 'Race' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.queryByTestId('today-ride-something')).toBeNull()
  })

  it('says there are no rides yet, and keeps load unestimated', async () => {
    showToday()
    expect(await screen.findByText('Rides from the app will show here.')).toBeTruthy()
    expect(screen.getByTestId('today-this-week').textContent).toContain('No rides yet')
    expect(screen.getByTestId('today-this-week').textContent).toContain('Nothing is estimated')
  })
})

describe('a collection on the Plan', () => {
  const showCollection = (path = '/library/collection/ftp-builder-8') => mount(<LibraryPage rider={rider} now={now} />, path)

  it('adds the whole collection on the days picked, keeps the rider\'s own workout on a clashing day unless told otherwise, and Undo takes it back', async () => {
    // Next week is Monday 19 October; Tuesday is a default day.
    seedEntry(plan, profileId, 1, '2026-10-20', th)
    showCollection()
    expect((await screen.findByTestId('collection-plan-status')).textContent).toBe('Not on your Plan yet')
    await click(screen.getByRole('button', { name: 'Add all to Plan' }))
    const sheet = screen.getByRole('dialog', { name: 'Add all to Plan' })
    const picked = within(sheet).getByRole('group', { name: 'Days to ride' })
    expect(Array.from(picked.querySelectorAll('button.on')).map((button) => button.textContent)).toEqual(['Tue', 'Thu', 'Sat', 'Sun'])
    expect(within(sheet).getByText('Starts Monday 19 October.')).toBeTruthy()
    // This week is out: Tuesday has passed on Wednesday 14 October.
    const stepper = within(sheet).getByRole('group', { name: 'Start week' })
    expect(within(stepper).getByTestId('start-week-relative').textContent).toBe('Next week')
    expect(within(stepper).getByTestId('start-week-range').textContent).toBe('19 – 25 Oct')
    expect(within(stepper).getByRole('button', { name: 'Previous week' }).hasAttribute('disabled')).toBe(true)
    expect(within(sheet).getByText(/This week is no longer possible with the days you picked/u)).toBeTruthy()
    expect(within(sheet).getByTestId('add-totals').textContent).toContain('32 rides')
    expect(within(sheet).getByText('You already have 2×20 Threshold here')).toBeTruthy()
    expect(within(sheet).getByRole('button', { name: 'Add 31 workouts' })).toBeTruthy()
    await click(within(sheet).getByRole('radio', { name: /^Use / }))
    await click(within(sheet).getByRole('button', { name: 'Add 32 workouts' }))
    await waitFor(() => expect(live().filter((row) => row.workoutId !== 'th')).toHaveLength(32))
    expect(plan.row(profileId, entryId(1))?.deletedAt).not.toBeNull()
    expect(window.location.pathname + window.location.search).toBe('/plan?day=2026-10-20')
    expect(screen.getByTestId('undo-bar').textContent).toContain('Added 32 workouts to your Plan')
    await click(within(screen.getByTestId('undo-bar')).getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(live().filter((row) => row.workoutId !== 'th')).toHaveLength(0))
    // The rider's own workout is back (as a new entry) and nothing else is left.
    expect(live().map((row) => row.workoutId)).toEqual(['th'])
    expect(live()[0]?.day).toBe('2026-10-20')
  })

  it('starts the whole collection on any later week, and never before this one', async () => {
    showCollection()
    await click(await screen.findByRole('button', { name: 'Add all to Plan' }))
    const sheet = screen.getByRole('dialog', { name: 'Add all to Plan' })
    const stepper = within(sheet).getByRole('group', { name: 'Start week' })
    const next = within(stepper).getByRole('button', { name: 'Next week' })
    await click(next)
    await click(next)
    await click(next)
    expect(within(stepper).getByTestId('start-week-relative').textContent).toBe('In 4 weeks')
    expect(within(stepper).getByTestId('start-week-range').textContent).toBe('9 – 15 Nov')
    expect(within(sheet).getByText('Starts Monday 9 November.')).toBeTruthy()
    await click(within(sheet).getByRole('button', { name: 'Add 32 workouts' }))
    await waitFor(() => expect(live()).toHaveLength(32))
    const days = live().map((row) => row.day).sort()
    // Tuesday, Thursday, Saturday and Sunday of the week of 9 November, and the weeks after it.
    expect(days.slice(0, 4)).toEqual(['2026-11-10', '2026-11-12', '2026-11-14', '2026-11-15'])
    expect(window.location.pathname + window.location.search).toBe('/plan?day=2026-11-10')
  })

  it('moves back to this week once the days picked are all still ahead', async () => {
    showCollection()
    await click(await screen.findByRole('button', { name: 'Add all to Plan' }))
    const sheet = screen.getByRole('dialog', { name: 'Add all to Plan' })
    const stepper = within(sheet).getByRole('group', { name: 'Start week' })
    const picked = within(sheet).getByRole('group', { name: 'Days to ride' })
    const previous = within(stepper).getByRole('button', { name: 'Previous week' })
    expect(previous.hasAttribute('disabled')).toBe(true)
    for (const day of ['Tue', 'Thu', 'Sat', 'Sun']) await click(within(picked).getByRole('button', { name: day }))
    for (const day of ['Thu', 'Fri', 'Sat', 'Sun']) await click(within(picked).getByRole('button', { name: day }))
    expect(previous.hasAttribute('disabled')).toBe(false)
    await click(previous)
    expect(within(stepper).getByTestId('start-week-relative').textContent).toBe('This week')
    expect(within(sheet).getByText('Starts Monday 12 October.')).toBeTruthy()
    // The days that passed this week can't be picked while it starts now, and there is no week before it.
    expect(within(picked).getByRole('button', { name: 'Mon' }).hasAttribute('disabled')).toBe(true)
    expect(within(picked).getByRole('button', { name: 'Tue' }).hasAttribute('disabled')).toBe(true)
    expect(within(stepper).getByRole('button', { name: 'Previous week' }).hasAttribute('disabled')).toBe(true)
  })

  it('adds one week of a collection on any week', async () => {
    showCollection()
    await click(await screen.findByRole('button', { name: 'Add Week 2 to Plan' }))
    const sheet = screen.getByRole('dialog', { name: 'Add Week 2 to Plan' })
    const stepper = within(sheet).getByRole('group', { name: 'Start week' })
    await click(within(stepper).getByRole('button', { name: 'Next week' }))
    await click(within(stepper).getByRole('button', { name: 'Next week' }))
    expect(within(stepper).getByTestId('start-week-relative').textContent).toBe('In 3 weeks')
    expect(within(sheet).getByText('Starts Monday 2 November.')).toBeTruthy()
    await click(within(sheet).getByRole('button', { name: /^Add \d+ workouts?$/u }))
    await waitFor(() => expect(live().length).toBeGreaterThan(0))
    expect(live().every((row) => row.day >= '2026-11-02' && row.day <= '2026-11-08')).toBe(true)
  })

  it('counts a collection as added while a workout of it is still to ride, pins it on the Collections tab, and Remove from Plan takes the upcoming ones off', async () => {
    seedEntry(plan, profileId, 1, '2026-10-20', plannedFromFixture('c:ftp-builder-8:1:0'))
    seedEntry(plan, profileId, 2, '2026-10-21', th)
    seedEntry(plan, profileId, 3, '2026-10-05', plannedFromFixture('c:ftp-builder-8:1:1'))
    mount(<LibraryPage rider={rider} now={now} />, '/library/collections')
    const pinned = await screen.findByTestId('collections-in-plan')
    expect(within(pinned).getByText('1 upcoming workout in your Plan')).toBeTruthy()
    expect(within(pinned).getAllByRole('article')).toHaveLength(1)
    cleanup()
    showCollection()
    expect((await screen.findByTestId('collection-plan-status')).textContent).toBe('1 upcoming workout in your Plan')
    await click(screen.getByRole('button', { name: 'Remove from Plan' }))
    const confirm = screen.getByRole('alertdialog')
    expect(within(confirm).getByRole('heading').textContent).toBe('Remove 1 upcoming workout from your Plan?')
    await click(within(confirm).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(live().map((row) => row.id).sort()).toEqual([entryId(2), entryId(3)]))
    expect(screen.getByTestId('collection-plan-status').textContent).toBe('Not on your Plan yet')
    expect(screen.getByTestId('undo-bar').textContent).toContain('Removed 1 workout from your Plan')
  })
})

describe('a planned workout’s Back', () => {
  it('goes to the Plan address it came from when that shows the workout’s week or month', () => {
    expect(planBackPath('2026-10-15', '/plan', '2026-10-14', 'week')).toBe('/plan')
    expect(planBackPath('2026-10-21', '/plan?day=2026-10-19', '2026-10-14', 'week')).toBe('/plan?day=2026-10-19')
    expect(planBackPath('2026-11-20', '/plan?day=2026-11-02', '2026-10-14', 'month')).toBe('/plan?day=2026-11-02')
  })

  it('falls back to the Plan’s own address for the workout’s day', () => {
    expect(planBackPath('2026-10-15', undefined, '2026-10-14', 'week')).toBe('/plan')
    expect(planBackPath('2026-10-21', '/plan', '2026-10-14', 'week')).toBe('/plan?day=2026-10-21')
    expect(planBackPath('2026-10-21', '/library', '2026-10-14', 'month')).toBe('/plan?day=2026-10-21')
  })
})
