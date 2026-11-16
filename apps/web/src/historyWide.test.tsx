// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Rider } from '@openhammy/domain'
import { catalog } from '@openhammy/domain/swiftFixtures'
import { BackendError } from './auth/backend'
import { FakeHistory } from './history/fakeHistory'
import { HistoryPage } from './history/HistoryPage'
import { addRide, profileId } from './history/testRides'
import { TrainingLoadPage } from './history/TrainingLoadPage'
import { FakeLibrary } from './library/fakeLibrary'
import { LibraryProvider } from './library/LibraryProvider'
import { FakePlan } from './plan/fakePlan'
import { PlanTestProviders } from './plan/testProviders'
import { asDesktop, asPhone, asTablet, asTabletLandscape } from './ui/testDesktop'

// History on a wide screen, as Hammy's iPad and Mac have it: a column (the month's totals, its calendar, its rides as rows led by their
// profiles, Training load) beside a pane (the ride chosen in the list, the newest until one is). What it looks like is the screenshot
// pass's (apps/e2e); the phone's History is phone.test.tsx's and the iPad-in-portrait's history.test.tsx.

const rider: Rider = { id: profileId, slot: 1, name: 'Anna' }
// Wednesday 14 October 2026, 10:00.
const now = new Date(2026, 9, 14, 10, 0)

let restore: (() => void) | undefined
let history: FakeHistory
let library: FakeLibrary

function mount(ui: React.ReactNode, path = '/history', look: () => () => void = asDesktop) {
  restore = look()
  window.history.replaceState(null, '', path)
  window.localStorage.clear()
  return render(
    <PlanTestProviders plan={new FakePlan()} history={history}>
      <LibraryProvider services={{ backend: library, loadCatalog: () => Promise.resolve(catalog) }}>{ui}</LibraryProvider>
    </PlanTestProviders>,
  )
}

const click = async (element: Element) => {
  await act(async () => {
    fireEvent.click(element)
  })
}
const address = (): string => window.location.pathname + window.location.search
const column = (): HTMLElement => screen.getByRole('region', { name: 'History' })
const pane = (): HTMLElement => screen.getByRole('region', { name: 'Ride' })
const rows = (): HTMLElement[] => within(column()).queryAllByTestId('history-ride-row')
const rowNames = (): string[] => rows().map((row) => row.querySelector('.ph-row-text b')?.textContent ?? '')
const paneTitle = (): string | undefined => pane().querySelector('.ride-title')?.textContent ?? undefined
const dayButton = (day: string): HTMLElement => document.querySelector<HTMLElement>(`button.ph-day[data-day="${day}"]`)!

function rides(): void {
  addRide(history, 'structured-intervals', { id: 'r1', startedAt: new Date(2026, 9, 12, 18, 0), patch: { workout_id: 'ss', workout_name: 'Sweet Spot 3×10' } })
  addRide(history, 'ended-early', { id: 'r2', startedAt: new Date(2026, 9, 6, 7, 0), patch: { workout_id: 'end', workout_name: 'Endurance 60' } })
  addRide(history, 'ramp-without-ftp', { id: 'r3', startedAt: new Date(2026, 9, 6, 17, 0), patch: { workout_id: 'th', workout_name: '2×20 Threshold' } })
}

beforeEach(() => {
  history = new FakeHistory()
  library = new FakeLibrary()
  library.ftpWatts = 250
})

afterEach(() => {
  cleanup()
  restore?.()
  restore = undefined
})

describe('History on a wide screen', () => {
  it('is a column beside a pane: the month, its calendar and its rides led by their profiles, and the newest ride in the pane', async () => {
    rides()
    mount(<HistoryPage rider={rider} now={now} />)
    await screen.findByTestId('history-month-stats')
    expect(within(column()).getByRole('heading', { level: 1, name: 'History' })).toBeTruthy()
    // No table, no inspector, no weekly chart: that is a page of its own, one row away.
    expect(document.querySelector('table, .ride-table, .ride-row')).toBeNull()
    expect(screen.queryByRole('complementary')).toBeNull()
    expect(screen.queryByText('Weekly TSS')).toBeNull()
    expect(within(column()).getByTestId('history-month-stats').textContent).toContain('3 rides')
    expect(screen.getByTestId('history-month-title').textContent).toBe('October 2026')
    expect(within(column()).getByTestId('history-training-load').getAttribute('href')).toBe('/history/training-load')
    // Each ride leads with its workout's profile; the newest ride is the pane's until one is chosen.
    expect(rowNames()).toEqual(['Sweet Spot 3×10', '2×20 Threshold', 'Endurance 60'])
    for (const row of rows().slice(0, 2)) expect(row.querySelector('.ph-thumb .chart-plot')).not.toBeNull()
    expect(rows()[0]!.getAttribute('aria-current')).toBe('true')
    expect(rows()[0]!.hasAttribute('data-selected')).toBe(true)
    expect(await screen.findByTestId('ride-date')).toBeTruthy()
    expect(paneTitle()).toBe('Sweet Spot 3×10')
    // The pane is the ride's page, with no Back of its own and its Delete.
    expect(pane().querySelector('[data-nav-back]')).toBeNull()
    expect(within(pane()).getByRole('button', { name: /Delete ride/u })).toBeTruthy()
  })

  it('shows the ride whose row is clicked, named in the address, replacing the step it added when another is clicked', async () => {
    rides()
    mount(<HistoryPage rider={rider} now={now} />)
    await screen.findByTestId('history-month-stats')
    await click(rows()[2]!)
    expect(address()).toBe('/history?ride=r2')
    await waitFor(() => expect(paneTitle()).toBe('Endurance 60'))
    expect(rows()[2]!.getAttribute('aria-current')).toBe('true')
    expect(rows()[0]!.hasAttribute('data-selected')).toBe(false)
    const index = window.history.state?.openhammy?.index
    await click(rows()[1]!)
    expect(address()).toBe('/history?ride=r3')
    expect(window.history.state?.openhammy?.index).toBe(index)
    await waitFor(() => expect(paneTitle()).toBe('2×20 Threshold'))
  })

  it('steps the pane through the rides listed with Up and Down, staying at the ends', async () => {
    rides()
    mount(<HistoryPage rider={rider} now={now} />)
    await screen.findByTestId('history-month-stats')
    await waitFor(() => expect(paneTitle()).toBe('Sweet Spot 3×10'))
    const press = async (key: string) => {
      await act(async () => {
        fireEvent.keyDown(document.body, { key })
      })
    }
    await press('ArrowUp')
    expect(address()).toBe('/history')
    await press('ArrowDown')
    expect(address()).toBe('/history?ride=r3')
    await waitFor(() => expect(paneTitle()).toBe('2×20 Threshold'))
    expect(document.activeElement).toBe(rows()[1])
    await press('ArrowDown')
    await press('ArrowDown')
    expect(address()).toBe('/history?ride=r2')
    await waitFor(() => expect(paneTitle()).toBe('Endurance 60'))
    await press('ArrowUp')
    expect(address()).toBe('/history?ride=r3')
    expect(rows()[1]!.getAttribute('aria-current')).toBe('true')
  })

  it('shows the ride an address names, so a reload keeps it, and the one a ride’s own address names', async () => {
    rides()
    mount(<HistoryPage rider={rider} now={now} />, '/history?ride=r2')
    await screen.findByTestId('history-month-stats')
    await waitFor(() => expect(paneTitle()).toBe('Endurance 60'))
    cleanup()
    restore?.()
    mount(<HistoryPage rider={rider} now={now} routedRide="r3" />, '/history/r3')
    await screen.findByTestId('history-month-stats')
    await waitFor(() => expect(address()).toBe('/history?ride=r3'))
    await waitFor(() => expect(paneTitle()).toBe('2×20 Threshold'))
  })

  it('falls back to the newest ride when the ride an address names is not there', async () => {
    rides()
    mount(<HistoryPage rider={rider} now={now} />, '/history?ride=gone')
    await screen.findByTestId('history-month-stats')
    await waitFor(() => expect(paneTitle()).toBe('Sweet Spot 3×10'))
  })

  it('lists only the rides of a day chosen in the calendar, with a way back to all of them', async () => {
    rides()
    mount(<HistoryPage rider={rider} now={now} />)
    await screen.findByTestId('history-month-stats')
    // A day without a ride is no stop; one with rides is a button that names them.
    expect(dayButton('2026-10-07')).toBeNull()
    expect(document.querySelector('.ph-day[data-day="2026-10-07"]')?.tagName).toBe('SPAN')
    expect(dayButton('2026-10-06').getAttribute('aria-label')).toBe('Tue 6 Oct, 2 rides, zone 4')
    await click(dayButton('2026-10-06'))
    expect(dayButton('2026-10-06').getAttribute('aria-pressed')).toBe('true')
    expect(rowNames()).toEqual(['2×20 Threshold', 'Endurance 60'])
    expect(screen.getByRole('heading', { name: 'Tue 6 Oct' })).toBeTruthy()
    await click(screen.getByTestId('history-show-all'))
    expect(rowNames()).toHaveLength(3)
    expect(screen.getByRole('heading', { name: 'Rides' })).toBeTruthy()
    // A second tap on the day lets it go, and so does another month.
    await click(dayButton('2026-10-06'))
    await click(dayButton('2026-10-06'))
    expect(rowNames()).toHaveLength(3)
    await click(dayButton('2026-10-12'))
    await click(screen.getByRole('button', { name: 'Previous month' }))
    expect(screen.queryByTestId('history-show-all')).toBeNull()
  })

  it('gives a deleted ride’s place to the next older one, and to the newest when none was chosen', async () => {
    rides()
    mount(<HistoryPage rider={rider} now={now} />, '/history?ride=r3')
    await screen.findByTestId('history-month-stats')
    await waitFor(() => expect(paneTitle()).toBe('2×20 Threshold'))
    await click(within(pane()).getByRole('button', { name: /Delete ride/u }))
    await click(screen.getByRole('button', { name: 'Delete Ride' }))
    await waitFor(() => expect(rowNames()).toEqual(['Sweet Spot 3×10', 'Endurance 60']))
    await waitFor(() => expect(address()).toBe('/history?ride=r2'))
    await waitFor(() => expect(paneTitle()).toBe('Endurance 60'))
    // Deleting the newest while nothing is chosen: the pane follows to the one that is now newest.
    cleanup()
    restore?.()
    mount(<HistoryPage rider={rider} now={now} />)
    await screen.findByTestId('history-month-stats')
    await waitFor(() => expect(paneTitle()).toBe('Sweet Spot 3×10'))
    await click(within(pane()).getByRole('button', { name: /Delete ride/u }))
    await click(screen.getByRole('button', { name: 'Delete Ride' }))
    await waitFor(() => expect(paneTitle()).toBe('Endurance 60'))
    expect(address()).toBe('/history')
  })

  it('says so before the first ride, in the pane, with no column of rides', async () => {
    mount(<HistoryPage rider={rider} now={now} />)
    expect(await screen.findByTestId('history-empty')).toBeTruthy()
    expect(pane().contains(screen.getByTestId('history-empty'))).toBe(true)
    expect(within(column()).queryByTestId('history-month-stats')).toBeNull()
    expect(within(column()).getByRole('heading', { level: 1, name: 'History' })).toBeTruthy()
  })

  it('says why the rides could not be loaded, in the column, and tries again', async () => {
    history.failNext.set('listRides', new BackendError('network'))
    mount(<HistoryPage rider={rider} now={now} />)
    expect(await within(column()).findByRole('alert')).toBeTruthy()
    await click(within(column()).getByRole('button', { name: 'Try again' }))
    expect(await screen.findByTestId('history-empty')).toBeTruthy()
  })

  it('is the same on an iPad in landscape', async () => {
    rides()
    mount(<HistoryPage rider={rider} now={now} />, '/history', asTabletLandscape)
    await screen.findByTestId('history-month-stats')
    await waitFor(() => expect(paneTitle()).toBe('Sweet Spot 3×10'))
    await click(rows()[2]!)
    expect(address()).toBe('/history?ride=r2')
  })
})

describe('Training load on a wide screen', () => {
  it('chooses how many weeks the chart shows from the page’s bar', async () => {
    rides()
    mount(<TrainingLoadPage rider={rider} now={now} />, '/history/training-load')
    const bars = () => within(screen.getByRole('group', { name: /Weekly TSS/u })).getAllByRole('button')
    const weeks = await screen.findByRole('radiogroup', { name: 'Weeks in the chart' })
    expect(weeks.closest('.page-head')).not.toBeNull()
    expect(within(weeks).getByRole('radio', { name: '8 weeks' }).getAttribute('aria-checked')).toBe('true')
    expect(bars()).toHaveLength(8)
    await click(within(weeks).getByRole('radio', { name: '26 weeks' }))
    expect(bars()).toHaveLength(26)
    expect(document.querySelector('.tss-plot')?.hasAttribute('data-dense')).toBe(true)
    await click(within(weeks).getByRole('radio', { name: '4 weeks' }))
    expect(bars()).toHaveLength(4)
    expect(document.querySelector('.tss-plot')?.hasAttribute('data-dense')).toBe(false)
  })

  it('keeps its eight weeks, with no choice, on an iPad in portrait and a phone', async () => {
    rides()
    mount(<TrainingLoadPage rider={rider} now={now} />, '/history/training-load', asTablet)
    await screen.findByRole('group', { name: /Weekly TSS/u })
    expect(screen.queryByRole('radiogroup', { name: 'Weeks in the chart' })).toBeNull()
  })
})

describe('History where it is not wide', () => {
  it('stays a list of rows, eight weeks, on an iPad in portrait', async () => {
    rides()
    mount(<HistoryPage rider={rider} now={now} />, '/history', asTablet)
    await screen.findByRole('heading', { name: 'Weekly TSS' })
    expect(document.querySelector('.split')).toBeNull()
    expect(screen.queryByRole('table')).toBeNull()
    expect(document.querySelectorAll('a.ride-row')).toHaveLength(3)
    expect(screen.queryByRole('region', { name: 'Ride' })).toBeNull()
  })

  it('stays the month and its rows on a phone, a ride opening its own page', async () => {
    rides()
    mount(<HistoryPage rider={rider} now={now} />, '/history', () => asPhone())
    await screen.findByTestId('history-month-stats')
    expect(document.querySelector('.split')).toBeNull()
    // The calendar's days are not buttons there: no day filter.
    expect(document.querySelector('button.ph-day')).toBeNull()
    await click(screen.getAllByTestId('history-ride-row')[0]!)
    expect(window.location.pathname).toBe('/history/r1')
  })
})
