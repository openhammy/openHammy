// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Rider } from '@openhammy/domain'
import { plannedFromFixture } from '@openhammy/domain/planFixtures'
import { catalog } from '@openhammy/domain/swiftFixtures'
import { AppContext } from './app-context'
import { AccountStore } from './auth/accountStore'
import { FakeBackend } from './auth/fakeBackend'
import { FakeHistory } from './history/fakeHistory'
import { HistoryPage } from './history/HistoryPage'
import { addRide, profileId } from './history/testRides'
import { FakeLibrary } from './library/fakeLibrary'
import { LibraryPage } from './library/LibraryPage'
import { LibraryProvider } from './library/LibraryProvider'
import { FakePlan } from './plan/fakePlan'
import { PlanPage } from './plan/PlanPage'
import { entryId, seedEntry } from './plan/testPlan'
import { PlanTestProviders } from './plan/testProviders'
import { testProfileServices } from './profile/testServices'
import { inMemoryRiderMemory } from './riders/memory'
import { FakeStrava } from './strava/fakeStrava'
import { asDesktop } from './ui/testDesktop'

// The desktop look's tables: the Library's workouts and collections, the Plan's week as a board and its
// month as a grid, History's rides. What they look like is the screenshot pass's to check (apps/e2e);
// these check what is on the page, where its links go and what its controls do. The same screens on a
// phone and an iPad are checked by each screen's own tests, which run without the desktop look. What the
// inspector shows of a row that is picked, and the keyboard, are inspector.test.tsx's.

const rider: Rider = { id: profileId, slot: 1, name: 'Anna' }
// Wednesday 14 October 2026, 10:00.
const now = new Date(2026, 9, 14, 10, 0)
const th = plannedFromFixture('th')
const end = plannedFromFixture('end')
const rec = plannedFromFixture('rec')
const ss = plannedFromFixture('ss')

let restore: (() => void) | undefined
let plan: FakePlan
let history: FakeHistory
let library: FakeLibrary

function mount(ui: React.ReactNode, path: string, options: { desktop?: boolean } = {}) {
  if (options.desktop !== false) restore = asDesktop()
  window.history.replaceState(null, '', path)
  window.localStorage.clear()
  return render(
    <PlanTestProviders plan={plan} history={history}>
      <LibraryProvider services={{ backend: library, loadCatalog: () => Promise.resolve(catalog) }}>{ui}</LibraryProvider>
    </PlanTestProviders>,
  )
}

const click = async (element: HTMLElement) => {
  await act(async () => {
    fireEvent.click(element)
  })
}

beforeEach(() => {
  plan = new FakePlan()
  history = new FakeHistory()
  library = new FakeLibrary()
  library.ftpWatts = 250
})

afterEach(() => {
  cleanup()
  restore?.()
  restore = undefined
})

describe('the Library on a computer', () => {
  const showLibrary = (path = '/library', options?: { desktop?: boolean }) => mount(<LibraryPage rider={rider} now={now} />, path, options)
  const rows = (table: HTMLElement) => within(table).getAllByRole('row').slice(1)

  it('lists the curated workouts as a table: name, focus, profile, length, IF and TSS at the rider’s FTP', async () => {
    showLibrary()
    const table = await screen.findByRole('table', { name: 'Curated' })
    expect(within(table).getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual(['Name', 'Focus', 'Profile', 'Time', 'IF', 'TSS', 'Actions'])
    expect(rows(table)).toHaveLength(11)
    const row = within(table).getByRole('row', { name: /2×20 Threshold/u })
    await waitFor(() => expect(within(row).getAllByRole('cell').slice(0, 5).map((cell) => cell.textContent)).toEqual(['Threshold', '', '1:10:00', '0.86', '87']))
    expect(within(row).getByRole('rowheader').textContent).toBe('2×20 Threshold')
    // The profile is a picture beside the words that say it.
    expect(row.querySelector('.chart-plot')?.getAttribute('aria-hidden')).toBe('true')
    // No cards, and nothing to ride from here.
    expect(screen.queryByRole('article')).toBeNull()
    expect(screen.queryByRole('button', { name: /^Ride/u })).toBeNull()
  })

  it('leaves out the figures that can’t be known for the open-ended test', async () => {
    showLibrary()
    const table = await screen.findByRole('table', { name: 'Curated' })
    const open = within(table).getByRole('row', { name: /Ramp Test \(FTP-based\)/u })
    await waitFor(() => expect(within(table).getByRole('row', { name: /Endurance 60/u }).textContent).toContain('44'))
    expect(within(open).getAllByRole('cell').slice(2, 5).map((cell) => cell.textContent)).toEqual(['Open-ended', '–', '–'])
  })

  it('picks a workout by its name, or by a click anywhere on its row, but not by its menu; a second click opens its page', async () => {
    showLibrary()
    const table = await screen.findByRole('table', { name: 'Curated' })
    const row = within(table).getByRole('row', { name: /3×12 Sweet Spot/u })
    const link = within(row).getByRole('link', { name: '3×12 Sweet Spot' })
    expect(link.getAttribute('href')).toMatch(/^\/library\/workout\//u)
    await click(within(row).getByRole('button', { name: 'Actions for 3×12 Sweet Spot' }))
    expect(window.location.pathname).toBe('/library')
    expect(within(screen.getByRole('menu', { name: 'Actions for 3×12 Sweet Spot' })).getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Add to collection', 'Edit a copy'])
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
    await click(within(row).getAllByRole('cell')[2]!)
    expect(window.location.pathname + window.location.search).toBe('/library?workout=ss')
    expect(row.hasAttribute('data-selected')).toBe(true)
    await click(within(row).getAllByRole('cell')[2]!)
    expect(window.location.pathname).toBe(link.getAttribute('href'))
  })

  it('keeps a modified click on a row for the browser', async () => {
    showLibrary()
    const row = within(await screen.findByRole('table', { name: 'Curated' })).getByRole('row', { name: /3×12 Sweet Spot/u })
    await act(async () => {
      fireEvent.click(within(row).getAllByRole('cell')[2]!, { metaKey: true })
    })
    expect(window.location.pathname).toBe('/library')
  })

  it('searches and filters the table', async () => {
    showLibrary()
    const table = await screen.findByRole('table', { name: 'Curated' })
    fireEvent.change(screen.getByLabelText('Search workouts'), { target: { value: 'sweet' } })
    expect(rows(table)).toHaveLength(1)
    fireEvent.change(screen.getByLabelText('Search workouts'), { target: { value: 'no such workout' } })
    expect(screen.queryByRole('table')).toBeNull()
    expect(screen.getByText('No workouts match')).toBeTruthy()
  })

  it('has its sections as tabs in the page’s bar, My workouts with how many there are', async () => {
    showLibrary()
    await screen.findByRole('table', { name: 'Curated' })
    const tabs = screen.getByRole('tablist', { name: 'Library sections' })
    expect(tabs.closest('.page-head')).not.toBeNull()
    expect(screen.getAllByRole('tablist')).toHaveLength(1)
    await waitFor(() => expect(within(tabs).getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Curated', 'Collections', 'My workouts · 0']))
    await click(within(tabs).getByRole('tab', { name: 'My workouts · 0' }))
    expect(window.location.pathname).toBe('/library/mine')
    // Nothing of the rider's own yet: a line and what to do about it, and no table.
    expect(await screen.findByRole('heading', { name: 'Nothing of your own yet' })).toBeTruthy()
    expect(screen.queryByRole('table')).toBeNull()
  })

  it('lists the collections as a table, and marks the ones built for the rider’s goals', async () => {
    plan.goals = ['climb_better', 'raise_ftp']
    showLibrary('/library/collections')
    const table = await screen.findByRole('table', { name: 'Collections' })
    expect(within(table).getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual(['Collection', 'Goals', 'Weeks', 'Rides a week', 'Hours a week', 'Shape'])
    const listed = table.querySelectorAll('tr[data-collection]')
    expect(listed).toHaveLength(catalog.collections.length)
    expect(screen.getByTestId('collection-count').textContent).toBe(`${catalog.collections.length} collections`)
    await waitFor(() => expect(screen.getByTestId('collection-goals').textContent).toBe('Suggested for your goals: Raise my FTP, Climb better'))
    const builder = table.querySelector('tr[data-collection="ftp-builder-8"]') as HTMLElement
    expect(within(builder).getAllByRole('cell').slice(0, 4).map((cell) => cell.textContent)).toEqual(['Raise my FTP · Get faster', '8', '4', '4.5–6 h'])
    expect(within(builder).getByText('Suggested')).toBeTruthy()
    expect(within(builder).getByRole('link').getAttribute('href')).toBe('/library/collection/ftp-builder-8')
    // A collection for none of the rider's goals isn't marked.
    const marked = [...listed].filter((row) => within(row as HTMLElement).queryByText('Suggested') !== null)
    expect(marked.length).toBeGreaterThan(0)
    expect(marked.length).toBeLessThan(listed.length)
    for (const row of marked) expect((row as HTMLElement).textContent).toMatch(/Raise my FTP|Climb better/u)
    // The rider's own collections have their heading and New collection in the table, before any exists.
    expect(within(table).getByRole('heading', { name: 'Your collections' })).toBeTruthy()
    expect(within(table).getByRole('button', { name: 'New collection' })).toBeTruthy()
    // A click picks the collection for the inspector; a second one opens its page.
    await click(builder.querySelectorAll('td')[1]!)
    expect(window.location.pathname + window.location.search).toBe('/library/collections?collection=ftp-builder-8')
    await click(builder.querySelectorAll('td')[1]!)
    expect(window.location.pathname).toBe('/library/collection/ftp-builder-8')
  })

  it('labels a collection an AI app made, in the table and in the inspector, and no other', async () => {
    library.seedCollection(profileId, { id: 'by-hand', name: 'Made by hand' })
    library.seedCollection(profileId, { id: 'by-ai', name: 'Made by an AI', madeBy: 'ai' })
    showLibrary('/library/collections')
    const table = await screen.findByRole('table', { name: 'Collections' })
    const ai = (await waitFor(() => table.querySelector('tr[data-collection="by-ai"]'))) as HTMLElement
    const hand = table.querySelector('tr[data-collection="by-hand"]') as HTMLElement
    expect(within(ai).getByText('AI')).toBeTruthy()
    expect(within(ai).getByText(/made by an AI/u)).toBeTruthy()
    expect(within(hand).queryByText('AI')).toBeNull()
    await click(ai.querySelectorAll('td')[1]!)
    expect(document.querySelector('.preview-caption .ai-badge')).not.toBeNull()
    await click(hand.querySelectorAll('td')[1]!)
    await waitFor(() => expect(document.querySelector('.preview-title')?.textContent).toBe('Made by hand'))
    expect(document.querySelector('.preview-caption .ai-badge')).toBeNull()
  })

  it('names no goals over the collections of a rider who has chosen none', async () => {
    showLibrary('/library/collections')
    const table = await screen.findByRole('table', { name: 'Collections' })
    expect(screen.queryByTestId('collection-goals')).toBeNull()
    expect(within(table).queryByText('Suggested')).toBeNull()
  })

  it('pins a collection that is on the Plan over the others, with how much of it is still to ride', async () => {
    const builder = catalog.collections.find((collection) => collection.id === 'ftp-builder-8')!
    const slot = builder.weeks[0]!.workouts[0]!
    seedEntry(plan, profileId, 1, '2026-10-16', { source: 'library', id: slot.id, name: slot.name, focus: slot.focus, detail: slot.detail, workout: slot.workout.document })
    showLibrary('/library/collections')
    const pinned = await screen.findByTestId('collections-in-plan')
    expect(within(pinned).getByRole('heading', { name: 'In your plan' })).toBeTruthy()
    expect(within(pinned).getByRole('link', { name: /FTP Builder/u }).getAttribute('href')).toBe('/library/collection/ftp-builder-8')
    expect(within(pinned).getByText('1 upcoming workout in your Plan')).toBeTruthy()
    // Listed once: not again among the rest.
    expect(document.querySelectorAll('tr[data-collection="ftp-builder-8"]')).toHaveLength(1)
    expect(within(screen.getByTestId('collections-all')).getByRole('heading', { name: 'All collections' })).toBeTruthy()
  })

  it('searches the collections, and says so when none match', async () => {
    showLibrary('/library/collections')
    const table = await screen.findByRole('table', { name: 'Collections' })
    fireEvent.change(screen.getByLabelText('Search collections'), { target: { value: 'gran fondo' } })
    expect(table.querySelectorAll('tr[data-collection]')).toHaveLength(1)
    expect(screen.getByTestId('collection-count').textContent).toBe('1 collection')
    fireEvent.change(screen.getByLabelText('Search collections'), { target: { value: 'no such collection' } })
    expect(screen.getByText('No collections match')).toBeTruthy()
    expect(screen.getByTestId('collection-count').textContent).toBe('0 collections')
  })

  it('stays cards, with the tabs over them, on an iPad and a phone', async () => {
    showLibrary('/library', { desktop: false })
    await screen.findByRole('link', { name: /3×12 Sweet Spot/u })
    expect(screen.queryByRole('table')).toBeNull()
    expect(within(screen.getByRole('region', { name: 'Curated' })).getAllByRole('article')).toHaveLength(11)
    expect(screen.getByRole('tablist', { name: 'Library sections' }).closest('.page-head')).toBeNull()
  })
})

describe('the Plan on a computer', () => {
  const showPlan = (path = '/plan', options?: { desktop?: boolean }) => mount(<PlanPage rider={rider} now={now} />, path, options)
  const dayOf = (day: string) => document.querySelector(`.board-day[data-day="${day}"]`) as HTMLElement
  const days = () => screen.findByRole('region', { name: 'Days of the week' })

  it('shows the week as a board: a column a day, with its workouts, their state and the day’s load', async () => {
    addRide(history, 'structured-intervals', { id: 'ride-1', startedAt: new Date(2026, 9, 12, 18, 0) })
    seedEntry(plan, profileId, 1, '2026-10-12', ss, { rideId: 'ride-1' })
    seedEntry(plan, profileId, 2, '2026-10-13', end)
    seedEntry(plan, profileId, 3, '2026-10-14', th)
    seedEntry(plan, profileId, 4, '2026-10-16', rec)
    showPlan()
    const board = await days()
    expect(within(board).getAllByRole('listitem')).toHaveLength(7)
    expect(document.querySelectorAll('li.plan-row')).toHaveLength(0)
    expect(dayOf('2026-10-14').className).toContain('today')
    expect(dayOf('2026-10-14').getAttribute('aria-label')).toBe('Wednesday 14 October')
    // A ridden workout opens its ride and says Done; the others open their planned workout.
    expect(within(dayOf('2026-10-12')).getByRole('link').getAttribute('href')).toBe('/history/ride-1')
    expect(within(dayOf('2026-10-12')).getByText('Done')).toBeTruthy()
    expect(within(dayOf('2026-10-13')).getByText('Missed')).toBeTruthy()
    expect(within(dayOf('2026-10-13')).getByRole('link').getAttribute('href')).toBe(`/plan/workout/${entryId(2)}`)
    const today = within(dayOf('2026-10-14')).getByRole('link', { name: /2×20 Threshold/u })
    expect(today.textContent).toBe('2×20 Threshold1:10:0087 TSSToday')
    expect(today.querySelector('.chart-plot')?.getAttribute('aria-hidden')).toBe('true')
    // Each day's foot: what was ridden once there is a ride, else what is planned, and a rest day's nothing.
    const foot = (day: string) => within(dayOf(day)).getByTestId('day-load').textContent
    expect(foot('2026-10-12')).toBe('Ridden31')
    expect(foot('2026-10-14')).toBe('Planned87')
    expect(foot('2026-10-16')).toBe('Planned16')
    expect(foot('2026-10-15')).toBe('Rest0')
    expect(within(dayOf('2026-10-15')).getByRole('button', { name: 'Add a workout on Thursday 15 October' })).toBeTruthy()
    // The week's load is said once, over the board, and opens History.
    expect(screen.getByTestId('week-load-total').textContent).toMatch(/^31 of 2\d\d TSS$/u)
    expect(screen.getByTestId('week-load-line').textContent).toMatch(/^Ridden 31 · planned still to come 103 · 1 missed$/u)
    expect(screen.getByRole('link', { name: /^Week load 31 of/u }).getAttribute('href')).toBe('/history')
    // A ridden workout stays where it was ridden; one still to ride can be dragged.
    expect(dayOf('2026-10-12').querySelector('.board-block')?.getAttribute('draggable')).toBe('false')
    expect(dayOf('2026-10-13').querySelector('.board-block')?.getAttribute('draggable')).toBe('true')
    // The load of each day, as bars under the board.
    const bars = within(screen.getByRole('region', { name: 'Load by day' })).getAllByRole('listitem')
    expect(bars.map((bar) => bar.textContent)).toEqual(['31 TSSMon', '44 TSSTue', '87 TSSWed', 'RestThu', '16 TSSFri', 'RestSat', 'RestSun'])
    expect(bars[0]!.getAttribute('aria-label')).toBe('Monday, ridden, 31 TSS')
    // A missed day keeps what was planned, drawn as missed.
    expect(bars[1]!.className).toBe('load-missed')
    expect(bars[1]!.getAttribute('aria-label')).toBe('Tuesday, Missed, Endurance 60')
  })

  it('lists two workouts on one day in the same column, with their load together', async () => {
    seedEntry(plan, profileId, 1, '2026-10-15', th)
    seedEntry(plan, profileId, 2, '2026-10-15', rec)
    showPlan()
    await days()
    expect(within(dayOf('2026-10-15')).getAllByRole('link').map((link) => link.querySelector('b')?.textContent)).toEqual(['2×20 Threshold', 'Recovery Spin 40'])
    expect(within(dayOf('2026-10-15')).getByTestId('day-load').textContent).toBe('Planned103')
    expect(within(dayOf('2026-10-15')).queryByRole('button', { name: /^Add a workout on/u })).toBeNull()
  })

  it('steps between weeks from the page’s bar, and comes back with Today', async () => {
    seedEntry(plan, profileId, 1, '2026-10-21', th)
    showPlan()
    await days()
    const range = screen.getByTestId('week-range')
    expect(range.closest('.page-head')).not.toBeNull()
    expect(range.textContent).toBe('12 – 18 Oct')
    await click(screen.getByRole('button', { name: 'Next week' }))
    expect(screen.getByTestId('week-range').textContent).toBe('19 – 25 Oct')
    expect(window.location.search).toBe('?day=2026-10-19')
    expect(within(dayOf('2026-10-21')).getByRole('link', { name: /2×20 Threshold/u })).toBeTruthy()
    await click(screen.getByRole('button', { name: 'Previous week' }))
    await click(screen.getByRole('button', { name: 'Previous week' }))
    expect(screen.getByTestId('week-range').textContent).toBe('5 – 11 Oct')
    await click(screen.getByRole('button', { name: 'Today' }))
    expect(screen.getByTestId('week-range').textContent).toBe('12 – 18 Oct')
    expect(window.location.search).toBe('')
  })

  it('keeps the board under one quiet line on a week with nothing planned', async () => {
    showPlan()
    const board = await days()
    const empty = screen.getByRole('region', { name: 'Nothing planned this week' })
    expect(within(empty).getByRole('button', { name: 'Add workout' })).toBeTruthy()
    expect(within(empty).getByRole('button', { name: 'Browse collections' })).toBeTruthy()
    expect(within(board).getAllByRole('listitem')).toHaveLength(7)
    expect(within(board).getAllByRole('button', { name: /^Add a workout on/u })).toHaveLength(7)
    // No load to speak of: no load line and no bars.
    expect(screen.queryByTestId('week-load-total')).toBeNull()
    expect(screen.queryByRole('region', { name: 'Load by day' })).toBeNull()
  })

  it('moves a workout by dropping it on another day’s column: swapping with a workout still to ride, taking a rest day', async () => {
    seedEntry(plan, profileId, 1, '2026-10-16', th)
    seedEntry(plan, profileId, 2, '2026-10-17', rec)
    showPlan()
    await days()
    const drag = async (from: string, to: string) => {
      const transfer = { data: {} as Record<string, string>, setData(type: string, value: string) { this.data[type] = value }, getData(type: string) { return this.data[type] ?? '' }, effectAllowed: '', dropEffect: '' }
      await act(async () => {
        fireEvent.dragStart(dayOf(from).querySelector('.board-block')!, { dataTransfer: transfer })
      })
      await act(async () => {
        fireEvent.dragOver(dayOf(to), { dataTransfer: transfer })
      })
      expect(dayOf(to).className).toContain('drop-target')
      await act(async () => {
        fireEvent.drop(dayOf(to), { dataTransfer: transfer })
      })
    }
    await drag('2026-10-16', '2026-10-17')
    await waitFor(() => expect(plan.row(profileId, entryId(1))?.day).toBe('2026-10-17'))
    expect(plan.row(profileId, entryId(2))?.day).toBe('2026-10-16')
    await drag('2026-10-17', '2026-10-18')
    await waitFor(() => expect(plan.row(profileId, entryId(1))?.day).toBe('2026-10-18'))
    await waitFor(() => expect(within(dayOf('2026-10-17')).getByRole('button', { name: /^Add a workout on/u })).toBeTruthy())
    expect(document.querySelector('.drop-target')).toBeNull()
  })

  it('has Move to… and Delete in a workout’s menu on the board', async () => {
    seedEntry(plan, profileId, 1, '2026-10-16', th)
    showPlan()
    await days()
    await click(within(dayOf('2026-10-16')).getByRole('button', { name: 'Actions for 2×20 Threshold' }))
    expect(within(screen.getByRole('menu', { name: '2×20 Threshold' })).getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Move to…', 'Delete'])
    await click(within(screen.getByRole('menu', { name: '2×20 Threshold' })).getByRole('menuitem', { name: 'Delete' }))
    await waitFor(() => expect(plan.live(profileId)).toHaveLength(0))
  })

  it('shows the month as a grid whose days name their workouts, and steps between months from the bar', async () => {
    addRide(history, 'structured-intervals', { id: 'ride-1', startedAt: new Date(2026, 9, 12, 18, 0) })
    seedEntry(plan, profileId, 1, '2026-10-12', ss, { rideId: 'ride-1' })
    seedEntry(plan, profileId, 2, '2026-10-13', end)
    seedEntry(plan, profileId, 3, '2026-10-14', th)
    seedEntry(plan, profileId, 4, '2026-10-20', rec)
    seedEntry(plan, profileId, 5, '2026-10-20', th)
    seedEntry(plan, profileId, 6, '2026-10-20', end)
    showPlan()
    await days()
    await click(screen.getByRole('radio', { name: 'Month' }))
    const title = screen.getByTestId('month-title')
    expect(title.textContent).toBe('October 2026')
    expect(title.closest('.page-head')).not.toBeNull()
    const cellOf = (day: string) => document.querySelector(`.day[data-day="${day}"]`)!.closest('.day-cell') as HTMLElement
    const chips = (day: string) => [...cellOf(day).querySelectorAll('.day-chip')].map((chip) => chip.textContent)
    // A chip a workout: its state in a word (and a mark), then its name.
    expect(chips('2026-10-12')).toHaveLength(1)
    expect(chips('2026-10-12')[0]).toMatch(/^Done: /u)
    expect(chips('2026-10-13')).toEqual(['Missed: Endurance 60'])
    expect(chips('2026-10-14')).toEqual(['Today: 2×20 Threshold'])
    // More than two on a day: two chips and how many more.
    expect(chips('2026-10-20')).toEqual(['Recovery Spin 40', '2×20 Threshold'])
    expect(cellOf('2026-10-20').querySelector('.chip-more')?.textContent).toBe('+1 more')
    // The day's button names everything on it; the chips are for the eye.
    expect(within(cellOf('2026-10-20')).getByRole('button').getAttribute('aria-label')).toBe('Tuesday 20 October, Planned, Recovery Spin 40, 2×20 Threshold, Endurance 60')
    expect(cellOf('2026-10-20').querySelector('.day-chips')?.getAttribute('aria-hidden')).toBe('true')
    expect(cellOf('2026-10-14').className).toContain('today')
    // No day is picked until one is clicked.
    expect(document.querySelector('.day-cell.selected')).toBeNull()
    expect(screen.getByTestId('month-still').textContent).toBe('4 workouts still to ride')
    // A day's workouts open from the inspector, once the day is picked.
    await click(within(cellOf('2026-10-20')).getByRole('button'))
    expect(cellOf('2026-10-20').className).toContain('selected')
    const day = screen.getByRole('region', { name: 'Tuesday 20 October' })
    expect(within(day).getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([4, 5, 6].map((number) => `/plan/workout/${entryId(number)}`))
    await click(screen.getByRole('button', { name: 'Next month' }))
    expect(screen.getByTestId('month-title').textContent).toBe('November 2026')
    await click(screen.getByRole('button', { name: 'Today' }))
    expect(screen.getByTestId('month-title').textContent).toBe('October 2026')
  })

  it('stays a list of rows with its own stepper on an iPad and a phone', async () => {
    seedEntry(plan, profileId, 1, '2026-10-14', th)
    showPlan('/plan', { desktop: false })
    await screen.findByTestId('week-range')
    expect(document.querySelectorAll('li.plan-row')).toHaveLength(7)
    expect(document.querySelector('.board-day')).toBeNull()
    expect(screen.getByTestId('week-range').closest('.page-head')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Today' })).toBeNull()
  })
})

describe('History on a computer', () => {
  // Thursday 29 October 2026.
  const then = new Date(2026, 9, 29, 12, 0)
  let store: AccountStore

  async function showHistory(options: { desktop?: boolean } = {}): Promise<void> {
    if (options.desktop !== false) restore = asDesktop()
    window.history.replaceState(null, '', '/history')
    store = new AccountStore({ backend: new FakeBackend(), memory: inMemoryRiderMemory() })
    await act(async () => {
      render(
        <AppContext.Provider value={{ store, history, profile: testProfileServices().services, strava: new FakeStrava() }}>
          <HistoryPage rider={rider} now={then} />
        </AppContext.Provider>,
      )
    })
  }

  afterEach(() => store.stop())

  const seedRides = (): void => {
    addRide(history, 'structured-intervals', { id: 'r1', startedAt: new Date(2026, 9, 28, 18, 30) })
    addRide(history, 'ended-early', { id: 'r2', startedAt: new Date(2026, 9, 26, 7, 0) })
    addRide(history, 'ramp-without-ftp', { id: 'r3', startedAt: new Date(2026, 9, 24, 9, 0) })
  }

  it('lists the rides as a table, a group of rows a week: day, ride, how it ended, length and TSS', async () => {
    seedRides()
    await showHistory()
    const table = await screen.findByRole('table', { name: 'Rides' })
    expect(within(table).getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual(['Day', 'Ride', 'Notes', 'Time', 'TSS'])
    expect(within(table).getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent)).toEqual(['This week', 'Last week'])
    const lines = [...table.querySelectorAll('tr.ride-line')] as HTMLElement[]
    expect(lines).toHaveLength(3)
    expect(lines.map((line) => line.querySelector('.ride-day')?.textContent)).toEqual(['Wed 28', 'Mon 26', 'Sat 24'])
    expect(within(lines[0]!).getAllByRole('cell').slice(1).map((cell) => cell.textContent)).toEqual(['–', '24:59', '31'])
    // How it ended is a warning; that it was simulated is a plain note beside it.
    expect(within(lines[1]!).getAllByRole('cell')[1]!.textContent).toBe('Ended early · Simulated')
    expect(within(lines[1]!).getByText(/Simulated/u).className).toBe('')
    expect(within(lines[1]!).getByText('Ended early').className).toBe('warn')
    // A ride with no TSS says so, never 0.
    expect(within(lines[2]!).getByLabelText('No TSS').textContent).toBe('–')
    expect(within(lines[0]!).getByRole('link').getAttribute('href')).toBe('/history/r1')
    expect(document.querySelector('.ride-row')).toBeNull()
    // A click picks the ride for the inspector; a second one opens its page.
    await click(within(lines[1]!).getAllByRole('cell')[2]!)
    expect(window.location.pathname + window.location.search).toBe('/history?ride=r2')
    await click(within(lines[1]!).getAllByRole('cell')[2]!)
    expect(window.location.pathname).toBe('/history/r2')
  })

  it('chooses how many weeks the chart shows from the page’s bar', async () => {
    seedRides()
    await showHistory()
    const bars = () => within(screen.getByRole('group', { name: /Weekly TSS/u })).getAllByRole('button')
    const weeks = await screen.findByRole('radiogroup', { name: 'Weeks in the chart' })
    expect(weeks.closest('.page-head')).not.toBeNull()
    expect(within(weeks).getByRole('radio', { name: '8 weeks' }).getAttribute('aria-checked')).toBe('true')
    expect(bars()).toHaveLength(8)
    expect(screen.getByTestId('history-load-subtitle').textContent).toBe('Actual · 8 weeks')
    await click(within(weeks).getByRole('radio', { name: '26 weeks' }))
    expect(bars()).toHaveLength(26)
    expect(screen.getByTestId('history-load-subtitle').textContent).toBe('Actual · 26 weeks')
    // Too many weeks to label each: the chart is marked, and its labels thinned out by the style sheet.
    expect(document.querySelector('.tss-plot')?.hasAttribute('data-dense')).toBe(true)
    await click(within(weeks).getByRole('radio', { name: '4 weeks' }))
    expect(bars()).toHaveLength(4)
    expect(document.querySelector('.tss-plot')?.hasAttribute('data-dense')).toBe(false)
    // The rides listed don't depend on it.
    expect(document.querySelectorAll('tr.ride-line')).toHaveLength(3)
  })

  it('says so before the first ride, with no table and no chart', async () => {
    await showHistory()
    expect(await screen.findByTestId('history-empty')).toBeTruthy()
    expect(screen.queryByRole('table')).toBeNull()
    expect(screen.queryByText('Weekly TSS')).toBeNull()
  })

  it('stays a list of rows, eight weeks, on an iPad and a phone', async () => {
    seedRides()
    await showHistory({ desktop: false })
    await screen.findByRole('heading', { name: 'Weekly TSS' })
    expect(screen.queryByRole('table')).toBeNull()
    expect(document.querySelectorAll('a.ride-row')).toHaveLength(3)
    expect(screen.queryByRole('radiogroup', { name: 'Weeks in the chart' })).toBeNull()
  })
})
