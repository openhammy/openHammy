// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppContext } from '../app-context'
import { AccountStore } from '../auth/accountStore'
import { FakeBackend } from '../auth/fakeBackend'
import type { IntervalsUpload, Rider } from '@openhammy/domain'
import { IntervalsBackendError } from '../intervals/backend'
import { FakeIntervals } from '../intervals/fakeIntervals'
import { testProfileServices } from '../profile/testServices'
import { inMemoryRiderMemory } from '../riders/memory'
import { FakeStrava } from '../strava/fakeStrava'
import { RideDetailPage } from './RideDetailPage'
import { FakeHistory } from './fakeHistory'
import { addRide, profileId } from './testRides'

const rider: Rider = { id: profileId, slot: 1, name: 'Anna' }
const upload = (patch: Partial<IntervalsUpload> = {}): IntervalsUpload => ({ rideId: 'r1', state: 'queued', activityId: null, attempts: 0, nextAttemptAt: null, detail: null, ...patch })

let history: FakeHistory
let intervals: FakeIntervals
let store: AccountStore

async function showRide(): Promise<void> {
  store = new AccountStore({ backend: new FakeBackend(), memory: inMemoryRiderMemory() })
  await act(async () => {
    render(
      <AppContext.Provider value={{ store, history, profile: testProfileServices().services, strava: new FakeStrava(), intervals }}>
        <RideDetailPage rider={rider} rideId="r1" />
      </AppContext.Provider>,
    )
  })
  await screen.findByRole('heading', { level: 1 })
}

const section = (): HTMLElement | null => screen.queryByRole('region', { name: 'intervals.icu' })

beforeEach(() => {
  history = new FakeHistory()
  intervals = new FakeIntervals()
  intervals.connected.set(profileId, 'Ada Rider')
  addRide(history, 'structured-intervals', { id: 'r1', startedAt: new Date(2026, 8, 24, 18, 42) })
  window.history.replaceState(null, '', '/history/r1')
})

afterEach(() => {
  vi.useRealTimers()
  store.stop()
  cleanup()
})

describe('a ride’s intervals.icu row', () => {
  it('is not there for a rider who isn’t using intervals.icu', async () => {
    intervals.connected.clear()
    await showRide()
    await waitFor(() => expect(intervals.calls).toContain(`uploads ${profileId}`))
    expect(section()).toBeNull()
  })

  it('offers Upload to intervals.icu for a ride that was never sent, and shows it on its way', async () => {
    await showRide()
    await act(async () => {
      fireEvent.click(await screen.findByRole('button', { name: 'Upload to intervals.icu' }))
    })
    expect(intervals.calls).toContain(`uploadRide ${profileId} r1`)
    expect(await screen.findByText('Uploading to intervals.icu…')).toBeTruthy()
    expect(screen.getByText('Waiting to upload')).toBeTruthy()
  })

  it('asks again every five seconds while the ride waits, and links to the activity once it is there', async () => {
    intervals.uploadsByProfile.set(profileId, [upload()])
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    await showRide()
    expect(await screen.findByText('Waiting to upload')).toBeTruthy()
    intervals.uploadsByProfile.set(profileId, [upload({ state: 'uploaded', activityId: 'i5000' })])
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000)
    })
    expect(await screen.findByText('On intervals.icu')).toBeTruthy()
    const link = screen.getByRole('link', { name: 'View on intervals.icu' })
    expect(link.getAttribute('href')).toBe('https://intervals.icu/activities/i5000')
    expect(link.getAttribute('rel')).toContain('noopener')
  })

  it('shows what intervals.icu said when it refused the file, and Retry sends it again', async () => {
    intervals.uploadsByProfile.set(profileId, [upload({ state: 'failed', detail: 'Unsupported file' })])
    await showRide()
    expect(await screen.findByText('Unsupported file')).toBeTruthy()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Retry/u }))
    })
    expect(intervals.calls).toContain(`uploadRide ${profileId} r1`)
  })

  it('sends a rider whose key stopped working back to connect', async () => {
    intervals.connected.clear()
    intervals.reconnect.add(profileId)
    intervals.uploadsByProfile.set(profileId, [upload({ state: 'reconnect' })])
    await showRide()
    const row = await screen.findByText('Reconnect intervals.icu to upload')
    await act(async () => {
      fireEvent.click(row)
    })
    expect(window.location.pathname).toBe('/profile/intervals')
  })

  it('says why when sending fails', async () => {
    await showRide()
    intervals.failNext.set('uploadRide', new IntervalsBackendError('reconnect_required'))
    await act(async () => {
      fireEvent.click(await screen.findByRole('button', { name: 'Upload to intervals.icu' }))
    })
    expect((await screen.findByRole('alert')).textContent).toBe('Reconnect intervals.icu to upload.')
  })
})
