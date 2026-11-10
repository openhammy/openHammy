// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type PlanViewMode, type Rider, emptyDetails, planViewStorageKey, withGoals } from '@openhammy/domain'
import { plannedFromFixture } from '@openhammy/domain/planFixtures'
import { catalog } from '@openhammy/domain/swiftFixtures'
import { App } from './App'
import { AppContext } from './app-context'
import { AccountStore } from './auth/accountStore'
import { FakeBackend } from './auth/fakeBackend'
import { FakeHistory } from './history/fakeHistory'
import { HistoryPage } from './history/HistoryPage'
import { addRide, profileId } from './history/testRides'
import { FakeLibrary } from './library/fakeLibrary'
import { LibraryPage } from './library/LibraryPage'
import { LibraryProvider } from './library/LibraryProvider'
import { selectionIn, stepInList, withSelection } from './nav/selection'
import { FakePlan } from './plan/fakePlan'
import { PlanPage } from './plan/PlanPage'
import { PlanProvider } from './plan/PlanProvider'
import { NoticeBar } from './plan/NoticeBar'
import { entryId, seedEntry } from './plan/testPlan'
import { PlanTestProviders } from './plan/testProviders'
import { testProfileServices } from './profile/testServices'
import { inMemoryRiderMemory } from './riders/memory'
import { FakeStrava } from './strava/fakeStrava'
import { asDesktop } from './ui/testDesktop'

// The inspector: the desktop look's detail pane, and the selection it shows. A row, a block of the
// week's board or a day of the month is picked with a click, named in the address so a reload and the
// browser's Back work, moved with the arrow keys and let go with Escape or the pane's close button.
// These check that, and what each screen's pane holds and does; what it looks like is the screenshot
// pass's (apps/e2e).

const rider: Rider = { id: profileId, slot: 1, name: 'Anna' }
// Wednesday 14 October 2026, 10:00.
const now = new Date(2026, 9, 14, 10, 0)
const th = plannedFromFixture('th')
const end = plannedFromFixture('end')
const rec = plannedFromFixture('rec')

let restore: (() => void) | undefined
let plan: FakePlan
let history: FakeHistory
let library: FakeLibrary

function mount(ui: React.ReactNode, path: string, options: { desktop?: boolean; mode?: PlanViewMode } = {}) {
  if (options.desktop !== false) restore = asDesktop()
  window.history.replaceState(null, '', path)
  window.localStorage.clear()
  // The Plan opens on the view the rider last chose.
  if (options.mode !== undefined) window.localStorage.setItem(planViewStorageKey, options.mode)
  return render(
    <PlanTestProviders plan={plan} history={history}>
      <LibraryProvider services={{ backend: library, loadCatalog: () => Promise.resolve(catalog) }}>
        {ui}
        <NoticeBar />
      </LibraryProvider>
    </PlanTestProviders>,
  )
}

const click = async (element: Element) => {
  await act(async () => {
    fireEvent.click(element)
  })
}

/** A key pressed where the keyboard is: on what has focus, or on the page. */
const press = async (key: string, on: Element = document.activeElement ?? document.body) => {
  await act(async () => {
    fireEvent.keyDown(on, { key })
  })
}

/** Takes the screen off the page, so a test can put it there again at another address. */
const unmount = (): void => {
  cleanup()
  restore?.()
  restore = undefined
}

const address = (): string => window.location.pathname + window.location.search
/** Where the address on show sits in this session's list of entries: one more for each step Back can take. */
const historyIndex = (): number => (window.history.state as { openhammy?: { index?: number } } | null)?.openhammy?.index ?? 0
const pane = (name: string): HTMLElement => screen.getByRole('complementary', { name })
const noPane = (name: string): boolean => screen.queryByRole('complementary', { name }) === null
const figures = (within_: HTMLElement, label: string): string[] => [...within(within_).getByLabelText(label).querySelectorAll('div')].map((item) => item.textContent ?? '')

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

describe('the selection in the address', () => {
  it('is read from a query, and written into one without touching the rest of it', () => {
    expect(selectionIn('?day=2026-10-12&entry=abc', 'entry')).toBe('abc')
    expect(selectionIn('?day=2026-10-12', 'entry')).toBeNull()
    expect(selectionIn('?entry=', 'entry')).toBeNull()
    expect(withSelection('/library', 'workout', 'ss')).toBe('/library?workout=ss')
    expect(withSelection('/plan?day=2026-10-12', 'entry', 'a b')).toBe('/plan?day=2026-10-12&entry=a+b')
    expect(selectionIn('?day=2026-10-12&entry=a+b', 'entry')).toBe('a b')
    expect(withSelection('/plan?day=2026-10-12&entry=abc', 'entry', null)).toBe('/plan?day=2026-10-12')
    expect(withSelection('/library?workout=ss', 'workout', null)).toBe('/library')
    expect(withSelection('/library?workout=ss', 'workout', 'th')).toBe('/library?workout=th')
  })

  it('steps down and up a list, and stops at its ends', () => {
    const order = ['a', 'b', 'c']
    expect(stepInList(order, 'a', 'ArrowDown')).toBe('b')
    expect(stepInList(order, 'c', 'ArrowDown')).toBeNull()
    expect(stepInList(order, 'b', 'ArrowUp')).toBe('a')
    expect(stepInList(order, 'a', 'ArrowUp')).toBeNull()
    expect(stepInList(order, 'b', 'ArrowLeft')).toBeNull()
    // What was picked is no longer listed (a search took it away): the first row is next.
    expect(stepInList(order, 'gone', 'ArrowDown')).toBe('a')
    expect(stepInList([], 'gone', 'ArrowDown')).toBeNull()
  })
})

describe('the Library’s inspector', () => {
  const showLibrary = (path = '/library', options?: { desktop?: boolean }) => mount(<LibraryPage rider={rider} now={now} />, path, options)
  const table = (name = 'Curated') => screen.findByRole('table', { name })
  const rowOf = (name: RegExp) => screen.getByRole('row', { name })
  const order = async (): Promise<string[]> => [...(await table()).querySelectorAll<HTMLElement>('tr[data-workout]')].map((row) => row.dataset['workout']!)

  it('shows the workout whose row is clicked: its profile, its planned load, its steps, and what can be done with it', async () => {
    showLibrary()
    await table()
    expect(noPane('Workout')).toBe(true)
    await click(within(rowOf(/2×20 Threshold/u)).getAllByRole('cell')[0]!)
    expect(address()).toBe('/library?workout=th')
    const workout = pane('Workout')
    expect(within(workout).getByRole('heading', { level: 2 }).textContent).toBe('Preview')
    expect(within(workout).getByRole('heading', { level: 3 }).textContent).toBe('2×20 Threshold')
    expect(within(workout).getByText('Threshold · Curated')).toBeTruthy()
    expect(within(workout).getByRole('img', { name: 'Workout profile. Duration 1:10:00' })).toBeTruthy()
    expect(figures(workout, 'Planned load')).toEqual(['Duration1:10:00', 'IF0.86', 'TSS87', 'Peak243 W'])
    const steps = within(within(workout).getByRole('region', { name: 'Structure' })).getAllByRole('listitem')
    expect(steps.length).toBeGreaterThanOrEqual(4)
    expect(within(workout).getByRole('link', { name: 'Details' }).getAttribute('href')).toBe('/library/workout/th')
    expect(within(workout).getByRole('button', { name: 'Edit a copy' })).toBeTruthy()
    expect(within(workout).getByRole('button', { name: 'Add to Plan' })).toBeTruthy()
    // The row is marked, for the eye and for a screen reader.
    expect(rowOf(/2×20 Threshold/u).hasAttribute('data-selected')).toBe(true)
    expect(within(rowOf(/2×20 Threshold/u)).getByRole('link').getAttribute('aria-current')).toBe('true')
    expect(document.querySelectorAll('tr[data-selected]')).toHaveLength(1)
  })

  it('shows the workout an address names, so a reload keeps it', async () => {
    showLibrary('/library?workout=ss')
    await table()
    expect(within(pane('Workout')).getByRole('heading', { level: 3 }).textContent).toBe('3×12 Sweet Spot')
    expect(rowOf(/3×12 Sweet Spot/u).hasAttribute('data-selected')).toBe(true)
  })

  it('shows nothing for an address that names no workout of the list', async () => {
    showLibrary('/library?workout=no-such-workout')
    await table()
    expect(noPane('Workout')).toBe(true)
    expect(document.querySelector('tr[data-selected]')).toBeNull()
  })

  it('closes with its button, with Escape, and with the browser’s Back', async () => {
    showLibrary()
    await table()
    const pick = () => click(within(rowOf(/Endurance 60/u)).getAllByRole('cell')[0]!)
    await pick()
    await click(within(pane('Workout')).getByRole('button', { name: 'Close workout' }))
    await waitFor(() => expect(noPane('Workout')).toBe(true))
    expect(address()).toBe('/library')

    await pick()
    expect(address()).toBe('/library?workout=end')
    await press('Escape')
    await waitFor(() => expect(noPane('Workout')).toBe(true))
    expect(address()).toBe('/library')

    await pick()
    await act(async () => {
      window.history.back()
    })
    await waitFor(() => expect(noPane('Workout')).toBe(true))
    expect(address()).toBe('/library')
  })

  it('adds one step to the browser’s history when it opens, and none as the selection moves', async () => {
    showLibrary()
    await table()
    const before = historyIndex()
    await click(within(rowOf(/Endurance 60/u)).getAllByRole('cell')[0]!)
    expect(historyIndex()).toBe(before + 1)
    await click(within(rowOf(/2×20 Threshold/u)).getAllByRole('cell')[0]!)
    await press('ArrowDown')
    expect(address()).not.toBe('/library?workout=th')
    expect(historyIndex()).toBe(before + 1)
  })

  it('moves the selection from row to row with Up and Down, and stops at the table’s ends', async () => {
    showLibrary()
    const ids = await order()
    await click(document.querySelector(`tr[data-workout="${ids[1]!}"] td`)!)
    expect(address()).toBe(`/library?workout=${ids[1]!}`)
    await press('ArrowDown')
    expect(address()).toBe(`/library?workout=${ids[2]!}`)
    // The keyboard's focus follows, so Tab goes on from the row that is picked.
    expect((document.activeElement as HTMLElement).dataset['selectId']).toBe(ids[2])
    await press('ArrowUp')
    await press('ArrowUp')
    expect(address()).toBe(`/library?workout=${ids[0]!}`)
    await press('ArrowUp')
    expect(address()).toBe(`/library?workout=${ids[0]!}`)
    // Left and Right are not a table's.
    await press('ArrowRight')
    expect(address()).toBe(`/library?workout=${ids[0]!}`)
    expect(within(pane('Workout')).getByRole('heading', { level: 3 }).textContent).toBe(within(document.querySelector(`tr[data-workout="${ids[0]!}"]`) as HTMLElement).getByRole('link').textContent)
  })

  it('moves only the keyboard’s focus while nothing is picked, and Enter then picks the row', async () => {
    showLibrary()
    const ids = await order()
    const link = (id: string) => document.querySelector<HTMLElement>(`tr[data-workout="${id}"] a`)!
    link(ids[0]!).focus()
    await press('ArrowDown')
    expect(document.activeElement).toBe(link(ids[1]!))
    expect(address()).toBe('/library')
    expect(noPane('Workout')).toBe(true)
    // Enter on a link is its click.
    await click(link(ids[1]!))
    expect(address()).toBe(`/library?workout=${ids[1]!}`)
    // With no row focused and none picked, the arrows are the page's (they scroll it).
    await press('Escape')
    await waitFor(() => expect(noPane('Workout')).toBe(true))
    ;(document.activeElement as HTMLElement).blur()
    await press('ArrowDown')
    expect(address()).toBe('/library')
  })

  it('leaves the arrow keys to the search field, a menu and the filters', async () => {
    showLibrary('/library?workout=th')
    await table()
    const search = screen.getByLabelText('Search workouts')
    search.focus()
    await press('ArrowDown', search)
    expect(address()).toBe('/library?workout=th')
    await click(within(rowOf(/2×20 Threshold/u)).getByRole('button', { name: 'Actions for 2×20 Threshold' }))
    const item = within(screen.getByRole('menu', { name: 'Actions for 2×20 Threshold' })).getAllByRole('menuitem')[0]!
    await press('ArrowDown', item)
    expect(address()).toBe('/library?workout=th')
    // Escape closes the menu first; the inspector stays.
    await press('Escape', item)
    expect(pane('Workout')).toBeTruthy()
    // A modified arrow is the browser's (Alt and Left is Back).
    await act(async () => {
      fireEvent.keyDown(document.body, { key: 'ArrowDown', altKey: true })
    })
    expect(address()).toBe('/library?workout=th')
  })

  it('keeps what is picked through a search that hides its row, and goes to the first row from there', async () => {
    showLibrary('/library?workout=th')
    await table()
    fireEvent.change(screen.getByLabelText('Search workouts'), { target: { value: 'sweet' } })
    expect(within(pane('Workout')).getByRole('heading', { level: 3 }).textContent).toBe('2×20 Threshold')
    ;(document.activeElement as HTMLElement).blur()
    await press('ArrowDown', document.body)
    expect(address()).toBe('/library?workout=ss')
  })

  it('puts the workout on a day of the Plan: this week’s days and the weeks after, with Undo', async () => {
    seedEntry(plan, profileId, 1, '2026-10-16', rec)
    showLibrary('/library?workout=th')
    await table()
    const workout = pane('Workout')
    const add = within(workout).getByRole('button', { name: 'Add to Plan' })
    await waitFor(() => expect((add as HTMLButtonElement).disabled).toBe(false))
    expect(add.getAttribute('aria-expanded')).toBe('false')
    await click(add)
    expect(add.getAttribute('aria-expanded')).toBe('true')
    const chooser = within(workout).getByRole('region', { name: 'Add 2×20 Threshold to a day' })
    expect(within(chooser).getByTestId('add-week-range').textContent).toBe('12 – 18 Oct')
    const days = within(chooser).getAllByRole('button', { name: /^Add to / })
    expect(days.map((day) => day.textContent)).toEqual(['Mon 12Rest', 'Tue 13Rest', 'Wed 14RestTodayAdd', 'Thu 15RestAdd', 'Fri 16Recovery Spin 40Add', 'Sat 17RestAdd', 'Sun 18RestAdd'])
    // A day that has passed can't be planned (it has no Add), and neither can a week that has.
    expect(days.map((day) => (day as HTMLButtonElement).disabled)).toEqual([true, true, false, false, false, false, false])
    expect((within(chooser).getByRole('button', { name: 'Previous week' }) as HTMLButtonElement).disabled).toBe(true)
    await click(within(chooser).getByRole('button', { name: 'Next week' }))
    expect(within(chooser).getByTestId('add-week-range').textContent).toBe('19 – 25 Oct')
    await click(within(chooser).getByRole('button', { name: 'Add to Tuesday 20 October' }))
    await waitFor(() => expect(plan.live(profileId).map((row) => row.day).sort()).toEqual(['2026-10-16', '2026-10-20']))
    // The chooser closes, the inspector stays, and Undo takes the workout off again.
    await waitFor(() => expect(within(workout).queryByRole('region', { name: 'Add 2×20 Threshold to a day' })).toBeNull())
    const bar = await screen.findByTestId('undo-bar')
    expect(bar.textContent).toContain('2×20 Threshold added to Tuesday 20 October')
    await click(within(bar).getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(plan.live(profileId).map((row) => row.day)).toEqual(['2026-10-16']))
    expect(pane('Workout')).toBeTruthy()
  })

  it('opens the editor from the pane, and the workout’s page from Details', async () => {
    showLibrary('/library?workout=th')
    await table()
    await click(within(pane('Workout')).getByRole('button', { name: 'Edit a copy' }))
    // On a computer the editor is a page (desktopPages.test.tsx), in the Library's place.
    expect(await screen.findByRole('region', { name: 'Edit a copy' })).toBeTruthy()
    unmount()
    showLibrary('/library?workout=th')
    await table()
    await click(within(pane('Workout')).getByRole('link', { name: 'Details' }))
    expect(address()).toBe('/library/workout/th')
    expect(noPane('Workout')).toBe(true)
  })

  it('offers no edit for an FTP test, which can’t be copied', async () => {
    showLibrary('/library')
    const ramp = within(await table()).getByRole('row', { name: /^Ramp Test \(FTP-based\)/u })
    await click(within(ramp).getAllByRole('cell')[0]!)
    const workout = pane('Workout')
    expect(within(workout).queryByRole('button', { name: /^Edit/u })).toBeNull()
    // An open-ended test has no planned length or load to show.
    expect(figures(workout, 'Planned load')).toEqual(['DurationOpen-ended', 'IF–', 'TSS–', 'Peak–'])
  })

  it('shows the collection whose row is picked: what it is for, its size, and whether it is on the Plan', async () => {
    plan.goals = ['raise_ftp']
    showLibrary('/library/collections')
    const collections = await screen.findByRole('table', { name: 'Collections' })
    await click(collections.querySelector('tr[data-collection="ftp-builder-8"] td')!)
    expect(address()).toBe('/library/collections?collection=ftp-builder-8')
    const collection = pane('Collection')
    expect(within(collection).getByRole('heading', { level: 3 }).textContent).toBe('FTP Builder · 8 weeks')
    expect(within(collection).getByText('Raise my FTP · Get faster')).toBeTruthy()
    await waitFor(() => expect(within(collection).getByText('Suggested')).toBeTruthy())
    expect(within(collection).getByRole('img', { name: '8 weeks at a glance' })).toBeTruthy()
    expect(figures(collection, '4 rides a week · 4.5–6 h a week')).toEqual(['Weeks8', 'Rides a week4', 'Hours a week4.5–6'])
    await waitFor(() => expect(within(collection).getByTestId('collection-plan-status').textContent).toBe('Not on your Plan yet'))
    expect(within(collection).queryByRole('button', { name: 'Remove from Plan' })).toBeNull()
    expect(within(collection).getByRole('link', { name: 'Details' }).getAttribute('href')).toBe('/library/collection/ftp-builder-8')
    // Add to Plan is the sheet that chooses the start week and the days.
    await click(within(collection).getByRole('button', { name: 'Add to Plan' }))
    expect(await screen.findByRole('dialog', { name: /^Add .* to Plan$/u })).toBeTruthy()
  })

  it('moves through the collections with Up and Down, in the order they are listed', async () => {
    showLibrary('/library/collections')
    const collections = await screen.findByRole('table', { name: 'Collections' })
    const ids = [...collections.querySelectorAll<HTMLElement>('tr[data-collection]')].map((row) => row.dataset['collection']!)
    await click(collections.querySelector(`tr[data-collection="${ids[0]!}"] td`)!)
    await press('ArrowDown')
    expect(address()).toBe(`/library/collections?collection=${ids[1]!}`)
    await press('Escape')
    await waitFor(() => expect(noPane('Collection')).toBe(true))
  })

  it('lets a selection go when the tab changes', async () => {
    showLibrary('/library?workout=th')
    await table()
    await click(screen.getByRole('tab', { name: 'Collections' }))
    expect(address()).toBe('/library/collections')
    expect(noPane('Workout')).toBe(true)
  })

  it('has no inspector on an iPad or a phone: a row opens its page, whatever the address says', async () => {
    showLibrary('/library?workout=th', { desktop: false })
    const link = await screen.findByRole('link', { name: /2×20 Threshold/u })
    expect(noPane('Workout')).toBe(true)
    await click(link)
    expect(window.location.pathname).toBe('/library/workout/th')
  })
})

describe('the Plan’s inspector', () => {
  const showPlan = (path = '/plan', mode: PlanViewMode = 'week') => mount(<PlanPage rider={rider} now={now} />, path, { mode })
  const showMonth = async (path = '/plan') => {
    showPlan(path, 'month')
    await screen.findByTestId('month-still')
  }
  const days = () => screen.findByRole('region', { name: 'Days of the week' })
  const blockOf = (number: number) => document.querySelector<HTMLElement>(`.board-block[data-entry="${entryId(number)}"]`)!
  const openOf = (number: number) => blockOf(number).querySelector<HTMLElement>('a.board-open')!
  const cellOf = (day: string) => document.querySelector(`.day[data-day="${day}"]`)!.closest('.day-cell') as HTMLElement
  const dayButton = (day: string) => within(cellOf(day)).getByRole('button')

  beforeEach(() => {
    addRide(history, 'structured-intervals', { id: 'ride-1', startedAt: new Date(2026, 9, 12, 18, 0) })
    seedEntry(plan, profileId, 1, '2026-10-12', plannedFromFixture('ss'), { rideId: 'ride-1' })
    seedEntry(plan, profileId, 2, '2026-10-14', th)
    seedEntry(plan, profileId, 3, '2026-10-16', rec)
    seedEntry(plan, profileId, 4, '2026-10-21', end)
  })

  it('shows the workout clicked on the week’s board, with Details, Move and Remove', async () => {
    showPlan()
    await days()
    await click(openOf(2))
    expect(address()).toBe(`/plan?entry=${entryId(2)}`)
    const workout = pane('Planned workout')
    expect(within(workout).getByTestId('inspector-day').textContent).toBe('Wednesday 14 October · Today')
    expect(within(workout).getByRole('heading', { level: 3 }).textContent).toBe('2×20 Threshold')
    expect(figures(workout, 'Planned load')).toEqual(['Duration1:10:00', 'IF0.86', 'TSS87', 'Peak243 W'])
    expect(within(workout).getByRole('region', { name: 'Structure' })).toBeTruthy()
    expect(within(workout).getByRole('link', { name: 'Details' }).getAttribute('href')).toBe(`/plan/workout/${entryId(2)}`)
    expect(within(workout).getAllByRole('button').map((button) => button.textContent)).toEqual(['', 'Move', 'Remove'])
    expect(blockOf(2).hasAttribute('data-selected')).toBe(true)
    expect(openOf(2).getAttribute('aria-current')).toBe('true')
    // A second click on the block opens the workout's page.
    await click(openOf(2))
    expect(window.location.pathname).toBe(`/plan/workout/${entryId(2)}`)
  })

  it('shows a ridden workout with its ride to open, and nothing to move', async () => {
    showPlan(`/plan?entry=${entryId(1)}`)
    await days()
    const workout = pane('Planned workout')
    expect(within(workout).getByText('Done')).toBeTruthy()
    expect(within(workout).getByRole('link', { name: 'Open the ride' }).getAttribute('href')).toBe('/history/ride-1')
    expect(within(workout).queryByRole('button', { name: 'Move' })).toBeNull()
    expect(within(workout).getByRole('button', { name: 'Remove' })).toBeTruthy()
  })

  it('moves along the board with the arrow keys, a workout at a time', async () => {
    showPlan(`/plan?entry=${entryId(2)}`)
    await days()
    await press('ArrowRight', document.body)
    expect(address()).toBe(`/plan?entry=${entryId(3)}`)
    expect(document.activeElement).toBe(openOf(3))
    await press('ArrowRight')
    expect(address()).toBe(`/plan?entry=${entryId(3)}`)
    await press('ArrowLeft')
    await press('ArrowUp')
    expect(address()).toBe(`/plan?entry=${entryId(1)}`)
    expect(within(pane('Planned workout')).getByTestId('inspector-day').textContent).toBe('Monday 12 October')
  })

  it('opens Move from the pane, and closes with the workout it removes', async () => {
    showPlan(`/plan?entry=${entryId(3)}`)
    await days()
    await click(within(pane('Planned workout')).getByRole('button', { name: 'Move' }))
    const move = await screen.findByRole('dialog', { name: 'Move workout' })
    // Escape closes what is on top: the sheet, not the inspector under it.
    await press('Escape', move)
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Move workout' })).toBeNull())
    expect(pane('Planned workout')).toBeTruthy()
    await click(within(pane('Planned workout')).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(plan.row(profileId, entryId(3))?.deletedAt ?? null).not.toBeNull())
    await waitFor(() => expect(noPane('Planned workout')).toBe(true))
    expect(address()).toBe('/plan')
    expect((await screen.findByTestId('undo-bar')).textContent).toContain('Recovery Spin 40 deleted')
  })

  it('lets the selection go with the week it belongs to, and with the view', async () => {
    showPlan(`/plan?entry=${entryId(2)}`)
    await days()
    await click(screen.getByRole('button', { name: 'Next week' }))
    expect(address()).toBe('/plan?day=2026-10-19')
    expect(noPane('Planned workout')).toBe(true)
    await click(openOf(4))
    expect(address()).toBe(`/plan?day=2026-10-19&entry=${entryId(4)}`)
    await click(screen.getByRole('radio', { name: 'Month' }))
    expect(address()).toBe('/plan?day=2026-10-19')
    expect(noPane('Planned workout')).toBe(true)
  })

  it('shows the day picked in the month: its workouts with Details, Move and Remove, and what is coming up', async () => {
    await showMonth()
    expect(noPane('Day')).toBe(true)
    await click(dayButton('2026-10-14'))
    expect(address()).toBe('/plan?sel=2026-10-14')
    expect(cellOf('2026-10-14').className).toContain('selected')
    expect(dayButton('2026-10-14').getAttribute('aria-pressed')).toBe('true')
    const day = pane('Day')
    expect(within(day).getByTestId('month-day-heading').textContent).toBe('Wednesday 14 October · Today')
    const workouts = within(day).getByRole('region', { name: 'Wednesday 14 October · Today' })
    expect(within(workouts).getByRole('heading', { level: 3 }).textContent).toBe('2×20 Threshold')
    expect(within(workouts).getByRole('link', { name: 'Details' }).getAttribute('href')).toBe(`/plan/workout/${entryId(2)}`)
    expect(within(workouts).getAllByRole('button').map((button) => button.textContent)).toEqual(['Move', 'Remove'])
    const coming = within(within(day).getByRole('region', { name: 'Coming up' })).getAllByRole('link')
    expect(coming.map((link) => link.textContent)).toEqual(['Fri 16Recovery Spin 4016 TSS', 'Wed 21Endurance 6044 TSS'])
    // A line of Coming up picks its day.
    await click(coming[0]!)
    expect(address()).toBe('/plan?day=2026-10-16&sel=2026-10-16')
    expect(within(pane('Day')).getByTestId('month-day-heading').textContent).toBe('Friday 16 October')
  })

  it('offers a workout on a rest day, and lets a day go when it is clicked again', async () => {
    await showMonth('/plan?sel=2026-10-15')
    const day = pane('Day')
    expect(within(day).getByText('Rest day')).toBeTruthy()
    await click(within(day).getByRole('button', { name: 'Add workout' }))
    expect(await screen.findByRole('dialog', { name: 'Add a workout' })).toBeTruthy()
    await press('Escape')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await click(dayButton('2026-10-15'))
    await waitFor(() => expect(noPane('Day')).toBe(true))
    expect(document.querySelector('.day-cell.selected')).toBeNull()
  })

  it('moves through the month’s grid with the arrow keys: a day to the side, a week up or down', async () => {
    await showMonth('/plan?sel=2026-10-14')
    await press('ArrowRight', document.body)
    expect(address()).toBe('/plan?sel=2026-10-15')
    expect(document.activeElement).toBe(dayButton('2026-10-15'))
    await press('ArrowDown')
    expect(address()).toBe('/plan?sel=2026-10-22')
    await press('ArrowLeft')
    await press('ArrowUp')
    expect(address()).toBe('/plan?sel=2026-10-14')
    // The grid ends where the days on show do: Monday 28 September is its first, Sunday 1 November its last.
    await click(dayButton('2026-09-28'))
    await press('ArrowUp')
    await press('ArrowLeft')
    expect(address()).toBe('/plan?sel=2026-09-28')
    await press('Escape')
    await waitFor(() => expect(noPane('Day')).toBe(true))
  })

  it('removes a workout from the day’s pane, which then offers the rest day a workout', async () => {
    await showMonth('/plan?sel=2026-10-16')
    await click(within(pane('Day')).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(within(pane('Day')).getByText('Rest day')).toBeTruthy())
    expect(address()).toBe('/plan?sel=2026-10-16')
  })
})

describe('History’s inspector', () => {
  // Thursday 29 October 2026.
  const then = new Date(2026, 9, 29, 12, 0)
  let store: AccountStore

  async function showHistory(path = '/history', options: { desktop?: boolean } = {}): Promise<void> {
    if (options.desktop !== false) restore = asDesktop()
    window.history.replaceState(null, '', path)
    store = new AccountStore({ backend: new FakeBackend(), memory: inMemoryRiderMemory() })
    await act(async () => {
      render(
        <AppContext.Provider value={{ store, history, profile: testProfileServices().services, strava: new FakeStrava() }}>
          <HistoryPage rider={rider} now={then} />
        </AppContext.Provider>,
      )
    })
  }

  beforeEach(() => {
    addRide(history, 'structured-intervals', { id: 'r1', startedAt: new Date(2026, 9, 28, 18, 30) })
    addRide(history, 'ended-early', { id: 'r2', startedAt: new Date(2026, 9, 26, 7, 0) })
    addRide(history, 'ramp-without-ftp', { id: 'r3', startedAt: new Date(2026, 9, 24, 9, 0) })
  })

  afterEach(() => store.stop())

  const lines = () => [...document.querySelectorAll<HTMLElement>('tr.ride-line')]

  it('shows the ride whose row is clicked: when it was, how it ended, power against target and its figures', async () => {
    await showHistory()
    await screen.findByRole('table', { name: 'Rides' })
    expect(noPane('Ride')).toBe(true)
    await click(within(lines()[0]!).getAllByRole('cell')[1]!)
    expect(address()).toBe('/history?ride=r1')
    const ride = pane('Ride')
    expect(within(ride).getByTestId('inspector-ride-date').textContent).toBe('Wednesday, 28 October · 18:30')
    expect(within(ride).getByRole('heading', { level: 3 }).textContent).toBe('Sweet Spot 3×10')
    expect(within(ride).getByText('Complete')).toBeTruthy()
    expect(within(ride).getByText('· FTP 250 W at ride time')).toBeTruthy()
    expect(figures(ride, 'Figures')).toEqual(['Time24:59', 'NP215 W', 'IF0.86'])
    expect(figures(ride, 'More figures').slice(0, 1)).toEqual(['TSS31'])
    expect(within(ride).getByRole('link', { name: 'Open ride' }).getAttribute('href')).toBe('/history/r1')
    // The chart is drawn from the ride's stored samples.
    expect(await within(ride).findByTestId('ride-chart')).toBeTruthy()
    expect(within(ride).getByRole('group', { name: 'Power against target, in 20-second bins' })).toBeTruthy()
    expect(lines()[0]!.hasAttribute('data-selected')).toBe(true)
  })

  it('says a figure the ride doesn’t have with a dash, and that it was simulated', async () => {
    await showHistory('/history?ride=r3')
    await screen.findByRole('table', { name: 'Rides' })
    expect(figures(pane('Ride'), 'More figures')[0]).toBe('TSS–')
    unmount()
    store.stop()
    await showHistory('/history?ride=r2')
    await screen.findByRole('table', { name: 'Rides' })
    expect(within(pane('Ride')).getByText('Ended early')).toBeTruthy()
    expect(within(pane('Ride')).getByText('· Simulated')).toBeTruthy()
  })

  it('says so when the ride’s samples can’t be loaded, and tries again', async () => {
    const samples = [...history.objects.entries()]
    history.objects.clear()
    await showHistory('/history?ride=r1')
    const ride = pane('Ride')
    expect(await within(ride).findByTestId('samples-failed')).toBeTruthy()
    // The figures come from the stored summary: they are there whatever the samples do.
    expect(figures(ride, 'Figures')[0]).toBe('Time24:59')
    for (const [path, bytes] of samples) history.objects.set(path, bytes)
    await click(within(ride).getByRole('button', { name: 'Try again' }))
    expect(await within(ride).findByTestId('ride-chart')).toBeTruthy()
  })

  it('moves from ride to ride with Up and Down, across the weeks, and closes with Escape', async () => {
    await showHistory('/history?ride=r1')
    await screen.findByRole('table', { name: 'Rides' })
    await press('ArrowDown', document.body)
    expect(address()).toBe('/history?ride=r2')
    await press('ArrowDown')
    expect(address()).toBe('/history?ride=r3')
    await press('ArrowDown')
    expect(address()).toBe('/history?ride=r3')
    expect(within(pane('Ride')).getByRole('heading', { level: 3 }).textContent).toBe('Ramp Test')
    // The chart reads its bins with Left and Right: they stay the chart's.
    const chart = await within(pane('Ride')).findByRole('group', { name: 'Power against target, in 20-second bins' })
    chart.focus()
    await press('ArrowUp', chart)
    expect(address()).toBe('/history?ride=r3')
    await press('Escape')
    await waitFor(() => expect(noPane('Ride')).toBe(true))
    expect(address()).toBe('/history')
  })

  it('has no inspector on an iPad or a phone', async () => {
    await showHistory('/history?ride=r1', { desktop: false })
    await screen.findByRole('heading', { name: 'Weekly TSS' })
    expect(noPane('Ride')).toBe(true)
  })
})

describe('the inspector in the shell', () => {
  const anna: Rider = { id: 'rider-a', slot: 1, name: 'Anna' }

  async function mountApp(path: string, options: { desktop?: boolean } = {}): Promise<void> {
    if (options.desktop !== false) restore = asDesktop()
    window.history.replaceState(null, '', path)
    window.localStorage.clear()
    const backend = new FakeBackend()
    backend.session = { id: 'household-1' }
    backend.password = 'correct horse'
    backend.ridersByHousehold.set('household-1', [anna])
    const server = testProfileServices()
    server.backend.rows.set('rider-a', { revision: 3, details: withGoals(emptyDetails, ['raise_ftp']) })
    const store = new AccountStore({ backend, memory: inMemoryRiderMemory({ 'household-1': 'rider-a' }) })
    render(
      <AppContext.Provider value={{ store, history, profile: server.services, strava: new FakeStrava() }}>
        <LibraryProvider services={{ backend: library, loadCatalog: () => Promise.resolve(catalog) }}>
          <PlanProvider services={{ backend: plan }}>
            <App />
          </PlanProvider>
        </LibraryProvider>
      </AppContext.Provider>,
    )
    await act(async () => {
      await store.start()
    })
  }

  const slot = (): HTMLElement => document.querySelector('.inspector-slot') as HTMLElement
  const shell = (): HTMLElement => document.querySelector('.app') as HTMLElement

  it('is drawn in the shell’s slot, beside the page and not in it, and the page makes room while it is there', async () => {
    await mountApp('/library')
    await screen.findByRole('table', { name: 'Curated' })
    expect(slot().parentElement).toBe(shell())
    expect(slot().childElementCount).toBe(0)
    expect(shell().hasAttribute('data-inspector')).toBe(false)
    await click(within(screen.getByRole('row', { name: /2×20 Threshold/u })).getAllByRole('cell')[0]!)
    const workout = pane('Workout')
    expect(slot().contains(workout)).toBe(true)
    expect(screen.getByRole('main').contains(workout)).toBe(false)
    expect(shell().hasAttribute('data-inspector')).toBe(true)
    await press('Escape')
    await waitFor(() => expect(slot().childElementCount).toBe(0))
    expect(shell().hasAttribute('data-inspector')).toBe(false)
  })

  it('goes with the page that filled it, and comes back with the section', async () => {
    await mountApp('/library?workout=th')
    await screen.findByRole('table', { name: 'Curated' })
    expect(pane('Workout')).toBeTruthy()
    const sections = screen.getByRole('navigation', { name: 'Sections' })
    await click(within(sections).getByRole('link', { name: 'Today' }))
    await waitFor(() => expect(slot().childElementCount).toBe(0))
    expect(shell().hasAttribute('data-inspector')).toBe(false)
    // The section's tab brings its screen back as it was left: the same workout picked.
    await click(within(sections).getByRole('link', { name: 'Library' }))
    await screen.findByRole('table', { name: 'Curated' })
    expect(address()).toBe('/library?workout=th')
    expect(pane('Workout')).toBeTruthy()
  })

  it('holds Profile’s goals, as a pane that belongs to the page: no close button, and Escape leaves it', async () => {
    await mountApp('/profile')
    const goals = await screen.findByRole('complementary', { name: 'Goals' })
    expect(slot().contains(goals)).toBe(true)
    expect(within(goals).getByRole('heading', { level: 2 }).textContent).toBe('What are you training for?')
    expect(within(goals).getAllByRole('heading')).toHaveLength(1)
    expect(within(goals).getByRole('region', { name: 'What are you training for?' })).toBeTruthy()
    expect(within(goals).getByRole('button', { name: 'Raise my FTP' }).getAttribute('aria-pressed')).toBe('true')
    expect(within(goals).queryByRole('button', { name: /^Close/u })).toBeNull()
    await press('Escape')
    expect(screen.getByRole('complementary', { name: 'Goals' })).toBeTruthy()
    // Settings has no pane.
    await click(within(screen.getByRole('navigation', { name: 'Profile' })).getByRole('link', { name: 'Settings' }))
    await waitFor(() => expect(slot().childElementCount).toBe(0))
    expect(shell().hasAttribute('data-inspector')).toBe(false)
  })

  it('has nothing in it on an iPad: the slot stays empty', async () => {
    await mountApp('/library?workout=th', { desktop: false })
    await screen.findByRole('link', { name: /2×20 Threshold/u })
    expect(slot().childElementCount).toBe(0)
    expect(shell().hasAttribute('data-inspector')).toBe(false)
  })
})
