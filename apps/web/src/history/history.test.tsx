// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { App } from '../App'
import { AppContext } from '../app-context'
import { AccountStore } from '../auth/accountStore'
import { BackendError } from '../auth/backend'
import { FakeBackend } from '../auth/fakeBackend'
import type { Rider } from '@openhammy/domain'
import { FakePlan } from '../plan/fakePlan'
import { PlanProvider } from '../plan/PlanProvider'
import { testProfileServices } from '../profile/testServices'
import { inMemoryRiderMemory } from '../riders/memory'
import { HistoryPage } from './HistoryPage'
import { RideDetailPage } from './RideDetailPage'
import { FakeHistory } from './fakeHistory'
import { syncPulse } from '../sync/pulse'
import { addRide, profileId } from './testRides'
import { FakeIntervals } from '../intervals/fakeIntervals'
import { FakeStrava } from '../strava/fakeStrava'

const rider: Rider = { id: profileId, slot: 1, name: 'Anna' }
// Thursday 29 October 2026.
const now = new Date(2026, 9, 29, 12, 0)

let history: FakeHistory
let store: AccountStore

function services(ui: React.ReactNode) {
  store = new AccountStore({ backend: new FakeBackend(), memory: inMemoryRiderMemory() })
  return (
    <AppContext.Provider value={{ store, history, profile: testProfileServices().services, strava: new FakeStrava(), intervals: new FakeIntervals() }}>{ui}</AppContext.Provider>
  )
}

async function showHistory(): Promise<void> {
  await act(async () => {
    render(services(<HistoryPage rider={rider} now={now} />))
  })
}

async function showRide(rideId: string): Promise<void> {
  await act(async () => {
    render(services(<RideDetailPage rider={rider} rideId={rideId} />))
  })
}

beforeEach(() => {
  history = new FakeHistory()
  window.history.replaceState(null, '', '/history')
})

afterEach(() => {
  store.stop()
  cleanup()
})

describe('History', () => {
  it('says so before the first ride, and draws no load card', async () => {
    await showHistory()
    expect(await screen.findByTestId('history-empty')).toBeTruthy()
    expect(screen.getByText(/Rides you record show here/u)).toBeTruthy()
    expect(screen.queryByText('Weekly TSS')).toBeNull()
  })

  it('shows the Weekly TSS card, then the rides by week with day, date, name, duration, how they ended and TSS', async () => {
    addRide(history, 'structured-intervals', { id: 'r1', startedAt: new Date(2026, 9, 28, 18, 30) })
    addRide(history, 'ended-early', { id: 'r2', startedAt: new Date(2026, 9, 26, 7, 0) })
    addRide(history, 'ramp-without-ftp', { id: 'r3', startedAt: new Date(2026, 9, 24, 9, 0) })
    addRide(history, 'no-samples', { id: 'r4', startedAt: new Date(2026, 8, 30, 9, 0) })
    await showHistory()

    expect(await screen.findByRole('heading', { name: 'Weekly TSS' })).toBeTruthy()
    expect(screen.getByTestId('history-load-subtitle').textContent).toBe('Actual · 8 weeks')
    const bars = within(screen.getByRole('group', { name: /Weekly TSS/u })).getAllByRole('button')
    expect(bars).toHaveLength(8)
    // This week is highlighted and its total is in the header: the ride with a TSS.
    expect(bars.at(-1)!.getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByTestId('history-week-total').textContent).toMatch(/^\d+ TSS\s*This week$/u)

    const titles = screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent)
    expect(titles).toEqual(['Weekly TSS', 'This week', 'Last week', '28 Sep – 4 Oct'])

    const thisWeek = within(screen.getByRole('region', { name: 'This week' }))
    const rows = thisWeek.getAllByRole('link')
    expect(rows).toHaveLength(2)
    expect(rows[0]!.textContent).toMatch(/^Wed28Sweet Spot 3×10/u)
    expect(rows[0]!.textContent).toMatch(/24:59.*TSS/u)
    expect(rows[0]!.getAttribute('href')).toBe('/history/r1')
    expect(rows[1]!.textContent).toMatch(/Mon26Endurance 60.*Ended early · Simulated/u)

    const lastWeek = within(screen.getByRole('region', { name: 'Last week' })).getByRole('link')
    expect(lastWeek.textContent).toMatch(/Sat24Ramp Test/u)
    // No FTP on the ride, so no TSS: a dash, not 0.
    expect(within(lastWeek).getByLabelText('No TSS')).toBeTruthy()

    // A ride recorded without a context is just "Ride".
    const old = within(screen.getByRole('region', { name: '28 Sep – 4 Oct' })).getByRole('link')
    expect(old.textContent).toMatch(/^Wed30Ride0:00/u)
  })

  it('shows Recovered for a ride finalized by launch recovery', async () => {
    addRide(history, 'structured-intervals', { id: 'r1', startedAt: new Date(2026, 9, 28, 18, 30), patch: { ending: 'interrupted' } })
    await showHistory()
    expect((await screen.findByRole('link')).textContent).toMatch(/Recovered/u)
  })

  it('selects another week in the chart and goes back to this week', async () => {
    addRide(history, 'structured-intervals', { id: 'r1', startedAt: new Date(2026, 9, 28, 18, 30) })
    addRide(history, 'structured-intervals', { id: 'r2', startedAt: new Date(2026, 9, 20, 18, 30) })
    await showHistory()
    const bars = within(await screen.findByRole('group', { name: /Weekly TSS/u })).getAllByRole('button')
    fireEvent.click(bars.at(-2)!)
    expect(screen.getByTestId('history-week-total').textContent).toMatch(/Week of 19 Oct · 1 ride/u)
    expect(bars.at(-2)!.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(bars.at(-2)!)
    expect(screen.getByTestId('history-week-total').textContent).toMatch(/This week/u)
  })

  it('counts rides a newer version wrote, without showing them', async () => {
    addRide(history, 'structured-intervals', { id: 'r1', startedAt: new Date(2026, 9, 28, 18, 30) })
    history.unreadable = 2
    await showHistory()
    expect((await screen.findByTestId('history-unreadable')).textContent).toMatch(/2 rides were saved by a newer version/u)
  })

  it('says how many finished rides are waiting to upload', async () => {
    history.waiting = 1
    await showHistory()
    expect((await screen.findByTestId('history-waiting')).textContent).toMatch(/^1 ride is saved on this device and waiting to upload/u)
    cleanup()
    history.waiting = 3
    await showHistory()
    expect((await screen.findByTestId('history-waiting')).textContent).toMatch(/^3 rides are saved on this device and waiting to upload/u)
    cleanup()
    history.waiting = 0
    await showHistory()
    await screen.findByTestId('history-empty')
    expect(screen.queryByTestId('history-waiting')).toBeNull()
  })

  it('brings in a ride that arrived since, on the pulse, without blanking the list', async () => {
    addRide(history, 'structured-intervals', { id: 'r1', startedAt: new Date(2026, 9, 28, 18, 30) })
    await showHistory()
    expect(await screen.findAllByRole('link')).toHaveLength(1)
    addRide(history, 'ended-early', { id: 'r2', startedAt: new Date(2026, 9, 28, 19, 30) })
    let sawLoading = false
    const watcher = new MutationObserver(() => {
      if (screen.queryByText('Loading rides…') !== null) sawLoading = true
    })
    watcher.observe(document.body, { childList: true, subtree: true })
    await act(async () => syncPulse.fire())
    await waitFor(() => expect(screen.getAllByRole('link')).toHaveLength(2))
    watcher.disconnect()
    expect(sawLoading).toBe(false)
  })

  it('keeps the rides on screen when a pulse cannot reach the server', async () => {
    addRide(history, 'structured-intervals', { id: 'r1', startedAt: new Date(2026, 9, 28, 18, 30) })
    await showHistory()
    expect(await screen.findAllByRole('link')).toHaveLength(1)
    history.failNext.set('listRides', new BackendError('network'))
    await act(async () => syncPulse.fire())
    expect(history.calls.filter((call) => call.startsWith('listRides'))).toHaveLength(2)
    expect(screen.getAllByRole('link')).toHaveLength(1)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('says when rides could not be loaded and tries again', async () => {
    addRide(history, 'structured-intervals', { id: 'r1', startedAt: new Date(2026, 9, 28, 18, 30) })
    history.failNext.set('listRides', new BackendError('network'))
    await showHistory()
    expect((await screen.findByRole('alert')).textContent).toMatch(/openHammy can't be reached/u)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    })
    expect(await screen.findByRole('link')).toBeTruthy()
  })

  it('reads only the active rider’s rides', async () => {
    addRide(history, 'structured-intervals', { id: 'r1', startedAt: new Date(2026, 9, 28, 18, 30), profile: 'someone-else' })
    await showHistory()
    expect(await screen.findByTestId('history-empty')).toBeTruthy()
    expect(history.calls).toEqual([`listRides ${profileId}`])
  })
})

describe('a ride', () => {
  const started = new Date(2026, 8, 24, 18, 42)

  it('shows when it started, what it was, how it ended and its FTP, and the stored figures', async () => {
    const ride = addRide(history, 'structured-intervals', { id: 'r1', startedAt: started })
    await showRide('r1')
    expect((await screen.findByRole('heading', { level: 1 })).textContent).toBe('Sweet Spot 3×10')
    expect(screen.getByTestId('ride-date').textContent).toBe('Thursday, 24 September · 18:42')
    expect(screen.getByTestId('ride-ending').textContent).toBe('Complete')
    expect(screen.getByTestId('ride-ftp').textContent).toBe('· FTP 250 W at ride time')
    const tile = (id: string) => screen.getByTestId(`ride-${id}`).textContent
    expect(tile('time')).toContain('24:59')
    expect(tile('np')).toContain(String(Math.round(ride.summary.normalizedPower!)))
    expect(tile('if')).toContain(ride.summary.intensityFactor!.toFixed(2))
    expect(tile('tss')).toContain(String(Math.round(ride.summary.trainingStressScore!)))
    expect(tile('hr')).toContain(String(Math.round(ride.summary.averageHeartRate!)))
    expect(tile('work')).toContain(String(Math.round(ride.summary.workKilojoules!)))
  })

  it('explains a figure the ride cannot support, and marks a simulated ride that ended early', async () => {
    addRide(history, 'ended-early', { id: 'r2', startedAt: started })
    addRide(history, 'ramp-without-ftp', { id: 'r3', startedAt: started })
    await showRide('r2')
    expect(await screen.findByText('Simulated')).toBeTruthy()
    expect(screen.getByTestId('ride-ending').textContent).toBe('Ended early')
    expect(screen.getByTestId('ride-hr').textContent).toContain('Not recorded')
    cleanup()
    await showRide('r3')
    expect(await screen.findByTestId('ride-ftp')).toBeTruthy()
    expect(screen.getByTestId('ride-ftp').textContent).toBe('· No FTP at ride time')
    expect(screen.getByTestId('ride-tss').textContent).toContain('No FTP on this ride')
    expect(screen.getByTestId('ride-if').textContent).toContain('No FTP on this ride')
  })

  it('downloads the samples, checks them and draws power against target and heart rate', async () => {
    const ride = addRide(history, 'structured-intervals', { id: 'r1', startedAt: started })
    await showRide('r1')
    const chart = await screen.findByTestId('ride-chart')
    expect(history.calls).toContain(`downloadSamples ${ride.samplesPath}`)
    expect(chart.querySelectorAll('path.line.power').length).toBeGreaterThan(0)
    expect(chart.querySelectorAll('path.line.heart').length).toBeGreaterThan(0)
    expect(chart.querySelectorAll('path.target').length).toBeGreaterThan(0)
    // The ERG release the phone stored is shaded and listed.
    expect(chart.querySelectorAll('rect.span.released')).toHaveLength(1)
    expect(screen.getByText(/ERG released: 1 time, 1:00 in total/u)).toBeTruthy()
  })

  it('reads a bin with the arrow keys', async () => {
    addRide(history, 'structured-intervals', { id: 'r1', startedAt: started })
    await showRide('r1')
    await screen.findByTestId('ride-chart')
    const readout = screen.getByTestId('chart-readout')
    expect(readout.textContent).toMatch(/Hover the chart/u)
    const focus = screen.getByRole('group', { name: /Power against target/u })
    fireEvent.keyDown(focus, { key: 'ArrowRight' })
    expect(readout.textContent).toMatch(/^0:00–0:20Power 150 W\s*Target 150 W\s*Heart rate 111 bpm/u)
    fireEvent.keyDown(focus, { key: 'ArrowRight' })
    expect(readout.textContent).toMatch(/^0:20–0:40Power 150 W\s*Target 150 W\s*Heart rate 112 bpm/u)
    fireEvent.keyDown(focus, { key: 'End' })
    expect(readout.textContent).toMatch(/^24:40–25:00/u)
    fireEvent.keyDown(focus, { key: 'Home' })
    expect(readout.textContent).toMatch(/^0:00–0:20/u)
    fireEvent.blur(focus)
    expect(readout.textContent).toMatch(/Hover the chart/u)
  })

  it('shows the time in each zone at the ride’s own FTP', async () => {
    addRide(history, 'structured-intervals', { id: 'r1', startedAt: started })
    await showRide('r1')
    await screen.findByTestId('ride-chart')
    const zones = within(screen.getByTestId('ride-zones'))
    expect(zones.getAllByRole('listitem')).toHaveLength(7)
    const percent = (zone: number) => Number(within(screen.getByTestId(`zone-${zone}`)).getByText(/%$/u).textContent!.replace('%', ''))
    const total = [1, 2, 3, 4, 5, 6, 7].reduce((sum, zone) => sum + percent(zone), 0)
    expect(total).toBeGreaterThanOrEqual(98)
    expect(total).toBeLessThanOrEqual(102)
    expect(percent(4)).toBeGreaterThan(30) // the 250 W work at an FTP of 250 W
    expect(screen.getByTestId('zone-1').textContent).toMatch(/Z1 · Active recovery/u)
  })

  it('says why there is no time in zone for a ride without an FTP', async () => {
    addRide(history, 'ramp-without-ftp', { id: 'r3', startedAt: started })
    await showRide('r3')
    expect((await screen.findByTestId('zones-unavailable')).textContent).toBe("This ride has no FTP, so its power can't be placed in zones.")
  })

  it('says a ride with no samples has none, without downloading anything', async () => {
    addRide(history, 'no-samples', { id: 'r4', startedAt: started })
    await showRide('r4')
    expect((await screen.findByTestId('ride-no-samples')).textContent).toBe('No samples were recorded.')
    expect(screen.getByTestId('zones-unavailable').textContent).toBe('No power was recorded, so there is no time in zone.')
    expect(history.calls.some((call) => call.startsWith('downloadSamples'))).toBe(false)
    expect(screen.getByTestId('no-intervals').textContent).toBe('No intervals were recorded.')
  })

  it('lists the intervals the phone stored', async () => {
    addRide(history, 'structured-intervals', { id: 'r1', startedAt: started })
    await showRide('r1')
    const first = await screen.findByTestId('interval-0')
    expect(first.textContent).toMatch(/Interval 1/u)
    expect(first.textContent).toMatch(/5:00/u)
    expect(first.textContent).toMatch(/Target\s*150 W/u)
    expect(screen.getByTestId('interval-2').textContent).toMatch(/Released/u)
    expect(within(screen.getByTestId('interval-1')).getByText('In band').nextSibling!.textContent).toMatch(/^\d+%$/u)
  })

  it('shows a free ride as a power chart with no intervals and no target', async () => {
    addRide(history, 'structured-intervals', { id: 'r1', startedAt: started, patch: { workout_id: 'free-ride', workout_name: 'Free ride' } })
    await showRide('r1')
    await screen.findByTestId('ride-chart')
    expect(screen.queryByTestId('interval-0')).toBeNull()
    expect(screen.queryByText('Intervals')).toBeNull()
    expect(screen.getByRole('heading', { name: 'Power' })).toBeTruthy()
    expect(screen.queryByText('Power vs target')).toBeNull()
  })

  it('shows what the rider decided about an FTP test, and nothing for a ride that was not a test', async () => {
    addRide(history, 'ramp-without-ftp', { id: 'r3', startedAt: started })
    history.decisions.set(`${profileId}/r3`, { choice: 'accepted', watts: 231, decidedAt: new Date(2026, 8, 24, 19, 0) })
    await showRide('r3')
    expect((await screen.findByTestId('ftp-test-title')).textContent).toBe('FTP set to 231 W from this ride')
    const card = screen.getByTestId('ftp-test-card')
    expect(card.textContent).toMatch(/FTP test · Ramp Test/u)
    expect(card.textContent).toMatch(/Added to your FTP history on 24 Sep 2026\. Rides you saved earlier keep the FTP they were ridden with\./u)
    cleanup()
    addRide(history, 'structured-intervals', { id: 'r1', startedAt: started })
    history.decisions.set(`${profileId}/r1`, { choice: 'accepted', watts: 260, decidedAt: started })
    await showRide('r1')
    await screen.findByTestId('ride-chart')
    expect(screen.queryByTestId('ftp-test-card')).toBeNull()
  })

  it('shows a dismissed suggestion as unchanged', async () => {
    addRide(history, 'ramp-without-ftp', { id: 'r3', startedAt: started })
    history.decisions.set(`${profileId}/r3`, { choice: 'dismissed', watts: 231, decidedAt: started })
    await showRide('r3')
    expect((await screen.findByTestId('ftp-test-title')).textContent).toBe('Dismissed · FTP unchanged')
    expect(screen.getByTestId('ftp-test-card').textContent).toMatch(/The suggestion of 231 W was not used\./u)
  })

  it('says the ride is gone when it was deleted somewhere else', async () => {
    await showRide('missing')
    expect((await screen.findByTestId('ride-gone')).textContent).toMatch(/This ride is gone.*It was deleted from History\./u)
  })

  describe('whose samples cannot be shown', () => {
    it('because they are not the object the row names', async () => {
      const ride = addRide(history, 'structured-intervals', { id: 'r1', startedAt: started })
      const bytes = new Uint8Array(history.objects.get(ride.samplesPath!)!)
      bytes[10] = bytes[10]! ^ 0xff
      history.objects.set(ride.samplesPath!, bytes)
      await showRide('r1')
      expect((await screen.findByTestId('samples-failed')).textContent).toMatch(/don't match what was saved/u)
      // The page still shows what the row holds.
      expect(screen.getByTestId('ride-tss')).toBeTruthy()
      expect(screen.getByTestId('interval-0')).toBeTruthy()
    })

    it('because the download failed, until they are tried again', async () => {
      addRide(history, 'structured-intervals', { id: 'r1', startedAt: started })
      history.failNext.set('downloadSamples', new BackendError('network'))
      await showRide('r1')
      expect((await screen.findByTestId('samples-failed')).textContent).toMatch(/openHammy can't be reached/u)
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
      })
      expect(await screen.findByTestId('ride-chart')).toBeTruthy()
    })
  })

  describe('Delete', () => {
    it('asks first and says copies in Strava are not touched', async () => {
      addRide(history, 'structured-intervals', { id: 'r1', startedAt: started })
      await showRide('r1')
      await screen.findByTestId('ride-chart')
      fireEvent.click(screen.getByRole('button', { name: /Delete ride/u }))
      const dialog = screen.getByRole('alertdialog', { name: 'Delete this ride?' })
      expect(dialog.textContent).toContain(
        "Sweet Spot 3×10 on Thu 24 Sep is removed from History on all your devices and from openHammy. Copies already in Strava aren't touched. This can't be undone.",
      )
      expect(history.calls.some((call) => call.startsWith('deleteRide'))).toBe(false)
      fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
      expect(screen.queryByRole('alertdialog')).toBeNull()
      expect(history.calls.some((call) => call.startsWith('deleteRide'))).toBe(false)
    })

    it('cancels with Escape', async () => {
      addRide(history, 'structured-intervals', { id: 'r1', startedAt: started })
      await showRide('r1')
      await screen.findByTestId('ride-chart')
      fireEvent.click(screen.getByRole('button', { name: /Delete ride/u }))
      fireEvent.keyDown(window, { key: 'Escape' })
      expect(screen.queryByRole('alertdialog')).toBeNull()
    })

    it('deletes through the app’s tombstone call and goes back to History', async () => {
      addRide(history, 'structured-intervals', { id: 'r1', startedAt: started })
      window.history.replaceState(null, '', '/history/r1')
      await showRide('r1')
      await screen.findByTestId('ride-chart')
      fireEvent.click(screen.getByRole('button', { name: /Delete ride/u }))
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Delete Ride' }))
      })
      expect(history.calls).toContain(`deleteRide ${profileId} r1`)
      await waitFor(() => expect(window.location.pathname).toBe('/history'))
      expect((await history.listRides(profileId)).rides).toHaveLength(0)
    })

    it('says so and keeps the ride when the delete fails', async () => {
      addRide(history, 'structured-intervals', { id: 'r1', startedAt: started })
      history.failNext.set('deleteRide', new BackendError('network'))
      await showRide('r1')
      await screen.findByTestId('ride-chart')
      fireEvent.click(screen.getByRole('button', { name: /Delete ride/u }))
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Delete Ride' }))
      })
      expect((await screen.findByTestId('delete-error')).textContent).toBe("The ride wasn't deleted: openHammy can't be reached. Check your connection.")
      expect(window.location.pathname).toBe('/history')
      expect(screen.getByRole('alertdialog')).toBeTruthy()
    })
  })
})

describe('inside the app', () => {
  it('opens a ride from the list, keeps History current in the sidebar, and goes back', async () => {
    const backend = new FakeBackend()
    backend.session = { id: 'household-1' }
    backend.ridersByHousehold.set('household-1', [rider])
    store = new AccountStore({ backend, memory: inMemoryRiderMemory() })
    const yesterday = new Date(Date.now() - 36 * 3_600_000)
    addRide(history, 'structured-intervals', { id: 'r1', startedAt: yesterday })
    window.history.replaceState(null, '', '/history')
    render(
      <AppContext.Provider value={{ store, history, profile: testProfileServices().services, strava: new FakeStrava(), intervals: new FakeIntervals() }}>
        <PlanProvider services={{ backend: new FakePlan() }}>
          <App />
        </PlanProvider>
      </AppContext.Provider>,
    )
    await act(async () => {
      await store.start()
    })
    const row = await screen.findByRole('link', { name: /Sweet Spot 3×10/u })
    await act(async () => {
      fireEvent.click(row)
    })
    expect(window.location.pathname).toBe('/history/r1')
    expect((await screen.findByRole('heading', { level: 1 })).textContent).toBe('Sweet Spot 3×10')
    expect(screen.getByRole('link', { name: 'History', current: 'page' })).toBeTruthy()
    await screen.findByTestId('ride-chart')
    await act(async () => {
      fireEvent.click(screen.getByRole('link', { name: 'History', current: false }))
    })
    // Back is the browser's own Back to the list it came from, which the browser runs a moment later.
    await waitFor(() => expect(window.location.pathname).toBe('/history'))
    expect(await screen.findByRole('heading', { level: 2, name: 'Weekly TSS' })).toBeTruthy()
  })
})
