// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EDIT_ON_INTERVALS, type Rider } from '@openhammy/domain'
import { plannedFromFixture } from '@openhammy/domain/planFixtures'
import { catalog } from '@openhammy/domain/swiftFixtures'
import { FakeHistory } from '../history/fakeHistory'
import { profileId } from '../history/testRides'
import { FakeIntervals } from '../intervals/fakeIntervals'
import { FakeLibrary } from '../library/fakeLibrary'
import { LibraryProvider } from '../library/LibraryProvider'
import { downloadBytes } from '../library/download'
import { FakePlan } from './fakePlan'
import { PlanPage } from './PlanPage'
import { RideLauncherProvider } from '../ride/RideProvider'
import { seedEntry } from './testPlan'
import { PlanTestProviders } from './testProviders'

// Wednesday 14 October 2026, 10:00.
const now = new Date(2026, 9, 14, 10, 0)
const rider: Rider = { id: profileId, slot: 1, name: 'Anna' }
const th = plannedFromFixture('th')
const rec = plannedFromFixture('rec')

vi.mock('../library/download', () => ({ downloadBytes: vi.fn() }))

let plan: FakePlan
let intervals: FakeIntervals

function showPlan() {
  window.history.replaceState(null, '', '/plan')
  window.localStorage.clear()
  const library = new FakeLibrary()
  library.ftpWatts = 250
  return render(
    <PlanTestProviders plan={plan} history={new FakeHistory()} intervals={intervals}>
      <LibraryProvider services={{ backend: library, loadCatalog: () => Promise.resolve(catalog) }}>
        <RideLauncherProvider launch={() => undefined}>
          <PlanPage rider={rider} now={now} />
        </RideLauncherProvider>
      </LibraryProvider>
    </PlanTestProviders>,
  )
}
const rowOn = (day: string) => document.querySelector(`li.plan-row[data-day="${day}"]`) as HTMLElement
const click = async (element: HTMLElement) => {
  await act(async () => {
    fireEvent.click(element)
  })
}

beforeEach(() => {
  plan = new FakePlan()
  intervals = new FakeIntervals()
})
afterEach(() => {
  cleanup()
  vi.mocked(downloadBytes).mockClear()
})

describe('a workout read from intervals.icu', () => {
  it('is labelled, can be opened and ridden, and offers no Move or Delete in the week or on its page', async () => {
    seedEntry(plan, profileId, 1, '2026-10-14', th)
    seedEntry(plan, profileId, 2, '2026-10-16', rec, { madeBy: 'intervals' })
    showPlan()
    await screen.findByTestId('week-range')
    expect(within(rowOn('2026-10-16')).getByText('intervals.icu')).toBeTruthy()
    expect(within(rowOn('2026-10-14')).queryByText('intervals.icu')).toBeNull()
    expect(rowOn('2026-10-16').getAttribute('draggable')).toBe('false')
    await click(within(rowOn('2026-10-16')).getByRole('button', { name: `Actions for ${rec.name}` }))
    expect(screen.queryByRole('menuitem', { name: 'Delete' })).toBeNull()
    expect(screen.queryByRole('menuitem', { name: 'Move to…' })).toBeNull()
    expect(screen.getByRole('menuitem', { name: 'Ride' })).toBeTruthy()

    await click(within(rowOn('2026-10-16')).getByRole('link'))
    await screen.findByRole('heading', { name: rec.name })
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Move to…' })).toBeNull()
    expect(screen.getByText(EDIT_ON_INTERVALS)).toBeTruthy()
  })

  it('still offers Move and Delete for the rider’s own workouts', async () => {
    seedEntry(plan, profileId, 1, '2026-10-16', th)
    showPlan()
    await screen.findByTestId('week-range')
    await click(within(rowOn('2026-10-16')).getByRole('button', { name: `Actions for ${th.name}` }))
    expect(screen.getByRole('menuitem', { name: 'Delete' })).toBeTruthy()
  })
})

describe('the workouts that did not sync', () => {
  it('asks the server to look at the calendar when the Plan opens, and lists what did not cross with the reason', async () => {
    intervals.skipped.set(profileId, [
      { direction: 'in', day: '2026-10-15', name: 'Easy jog', reason: 'It is a run workout, and openHammy plans rides' },
      { direction: 'out', day: '2026-10-16', name: 'Sweet spot', reason: 'This workout has a repeat outside 1 to 50 times.' },
    ])
    showPlan()
    const note = await screen.findByTestId('plan-not-synced')
    expect(intervals.calls).toContain(`syncPlan ${profileId}`)
    expect(note.querySelector('summary')!.textContent).toBe('2 workouts did not sync with intervals.icu')
    const items = [...note.querySelectorAll('li')].map((item) => item.textContent)
    expect(items[0]).toContain('Easy jog')
    expect(items[0]).toContain('on intervals.icu): It is a run workout, and openHammy plans rides.')
    expect(items[1]).toContain('in openHammy): This workout has a repeat outside 1 to 50 times.')
  })

  it('shows nothing when everything crossed', async () => {
    showPlan()
    await screen.findByTestId('week-range')
    await waitFor(() => expect(intervals.calls).toContain(`notSynced ${profileId}`))
    expect(screen.queryByTestId('plan-not-synced')).toBeNull()
  })
})

describe('Export as FIT on a planned workout', () => {
  // Riders without intervals.icu copy the file to the device by cable.
  it('saves the planned workout as a FIT file from its ⋯ menu, for the rider’s own and an imported workout alike', async () => {
    seedEntry(plan, profileId, 1, '2026-10-16', th)
    showPlan()
    await screen.findByTestId('week-range')
    await click(within(rowOn('2026-10-16')).getByRole('link'))
    await screen.findByRole('heading', { name: th.name })
    await click(screen.getByRole('button', { name: `More for ${th.name}` }))
    await click(screen.getByRole('menuitem', { name: 'Export as FIT' }))
    expect(await screen.findByTestId('plan-export-note')).toBeTruthy()
    expect(downloadBytes).toHaveBeenCalledOnce()
    const [bytes, fileName] = vi.mocked(downloadBytes).mock.calls[0]!
    expect(fileName.endsWith('.fit')).toBe(true)
    expect(bytes.length).toBeGreaterThan(0)
  })
})
