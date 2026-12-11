// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppContext } from '../app-context'
import { AccountStore } from '../auth/accountStore'
import { FakeBackend } from '../auth/fakeBackend'
import type { Rider, StravaUpload } from '@openhammy/domain'
import { testProfileServices } from '../profile/testServices'
import { inMemoryRiderMemory } from '../riders/memory'
import { StravaBackendError } from '../strava/backend'
import { FakeIntervals } from '../intervals/fakeIntervals'
import { FakeStrava } from '../strava/fakeStrava'
import { RideDetailPage } from './RideDetailPage'
import { FakeHistory } from './fakeHistory'
import { addRide, profileId } from './testRides'

const rider: Rider = { id: profileId, slot: 1, name: 'Anna' }
const upload = (patch: Partial<StravaUpload> = {}): StravaUpload => ({ rideId: 'r1', state: 'queued', activityId: null, attempts: 0, nextAttemptAt: null, detail: null, ...patch })

let history: FakeHistory
let strava: FakeStrava
let store: AccountStore

async function showRide(): Promise<void> {
  store = new AccountStore({ backend: new FakeBackend(), memory: inMemoryRiderMemory() })
  await act(async () => {
    render(
      <AppContext.Provider value={{ store, history, profile: testProfileServices().services, strava, intervals: new FakeIntervals() }}>
        <RideDetailPage rider={rider} rideId="r1" />
      </AppContext.Provider>,
    )
  })
  await screen.findByRole('heading', { level: 1 })
}

const section = (): HTMLElement | null => screen.queryByRole('region', { name: 'Strava' })

beforeEach(() => {
  history = new FakeHistory()
  strava = new FakeStrava()
  strava.setUp({ [profileId]: 'Ada Rider' })
  addRide(history, 'structured-intervals', { id: 'r1', startedAt: new Date(2026, 8, 24, 18, 42) })
  window.history.replaceState(null, '', '/history/r1')
})

afterEach(() => {
  vi.useRealTimers()
  store.stop()
  cleanup()
})

describe('a ride’s Strava row', () => {
  it('is not there for a rider who isn’t using Strava', async () => {
    strava.connected.clear()
    await showRide()
    await waitFor(() => expect(strava.calls).toContain(`uploads ${profileId}`))
    expect(section()).toBeNull()
  })

  it('offers Upload to Strava for a ride that was never sent, and shows it on its way', async () => {
    await showRide()
    await act(async () => {
      fireEvent.click(await screen.findByRole('button', { name: 'Upload to Strava' }))
    })
    expect(strava.calls).toContain(`uploadRide ${profileId} r1`)
    expect(await screen.findByText('Uploading to Strava…')).toBeTruthy()
    expect(screen.getByText('Waiting to upload')).toBeTruthy()
  })

  it('says Strava is processing a ride that is on its way, and asks again every five seconds until it is there', async () => {
    strava.uploadsByProfile.set(profileId, [upload({ state: 'processing' })])
    // Only the clock of the poll is faked, so the screen's own waiting still runs.
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    await showRide()
    expect(await screen.findByText('Strava is processing it')).toBeTruthy()
    const asked = strava.calls.filter((call) => call.startsWith('uploads')).length
    strava.uploadsByProfile.set(profileId, [upload({ state: 'uploaded', activityId: 5000 })])
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000)
    })
    vi.useRealTimers()
    expect(strava.calls.filter((call) => call.startsWith('uploads')).length).toBeGreaterThan(asked)
    expect(await screen.findByText('View on Strava')).toBeTruthy()
  })

  it('links a ride that is on Strava with Strava’s words, bold and in Strava orange, opening in a new tab', async () => {
    strava.uploadsByProfile.set(profileId, [upload({ state: 'uploaded', activityId: 5000 })])
    await showRide()
    const link = (await screen.findByRole('link', { name: 'View on Strava' })) as HTMLAnchorElement
    expect(link.href).toBe('https://www.strava.com/activities/5000')
    expect(link.target).toBe('_blank')
    expect(link.rel).toContain('noopener')
    expect(link.className).toContain('strava-link')
    expect(screen.getByText('On Strava')).toBeTruthy()
  })

  it('goes to the rider’s activities when Strava called it a duplicate without naming one', async () => {
    strava.uploadsByProfile.set(profileId, [upload({ state: 'uploaded', activityId: null })])
    await showRide()
    expect(((await screen.findByRole('link', { name: 'View on Strava' })) as HTMLAnchorElement).href).toBe('https://www.strava.com/athlete/training')
  })

  it('gives Strava’s reason for a refused file and a Retry', async () => {
    strava.uploadsByProfile.set(profileId, [upload({ state: 'failed', detail: 'The file is malformed' })])
    await showRide()
    expect(await screen.findByText('Strava refused the file')).toBeTruthy()
    expect(screen.getByText('The file is malformed')).toBeTruthy()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Retry/u }))
    })
    expect(strava.calls).toContain(`uploadRide ${profileId} r1`)
    expect(await screen.findByText('Uploading to Strava…')).toBeTruthy()
  })

  it('sends a rider whose connection ended to Reconnect', async () => {
    strava.connected.clear()
    strava.reconnect.add(profileId)
    strava.uploadsByProfile.set(profileId, [upload({ state: 'reconnect' })])
    await showRide()
    const link = (await screen.findByRole('link', { name: 'Reconnect Strava to upload' })) as HTMLAnchorElement
    expect(link.getAttribute('href')).toBe('/profile/strava')
  })

  it('also offers a reconnect for a ride that was never queued', async () => {
    strava.connected.clear()
    strava.reconnect.add(profileId)
    await showRide()
    expect(await screen.findByRole('link', { name: 'Reconnect Strava to upload' })).toBeTruthy()
  })

  it('says why a ride with no samples cannot go', async () => {
    strava.failNext.set('uploadRide', new StravaBackendError('ride_has_no_samples'))
    await showRide()
    await act(async () => {
      fireEvent.click(await screen.findByRole('button', { name: 'Upload to Strava' }))
    })
    expect((await screen.findByRole('alert')).textContent).toContain('No samples were recorded for this ride')
    expect(within(section() ?? document.body).getByRole('button', { name: 'Upload to Strava' })).toBeTruthy()
  })

  it('offers a simulated ride the same manual upload', async () => {
    history = new FakeHistory()
    addRide(history, 'ended-early', { id: 'r1', startedAt: new Date(2026, 8, 24, 18, 42) })
    await showRide()
    expect(await screen.findByText('Simulated')).toBeTruthy()
    expect(await screen.findByRole('button', { name: 'Upload to Strava' })).toBeTruthy()
  })
})
