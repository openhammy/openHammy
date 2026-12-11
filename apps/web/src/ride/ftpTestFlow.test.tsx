// @vitest-environment jsdom
import { type ReactNode } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Rider } from '@openhammy/domain'
import { AppContext } from '../app-context'
import { AccountStore } from '../auth/accountStore'
import { FakeBackend } from '../auth/fakeBackend'
import { FakeHistory } from '../history/fakeHistory'
import { ProfileBackendError } from '../profile/backend'
import { ProfileProvider } from '../profile/profile-context'
import { inMemoryRiderMemory } from '../riders/memory'
import { FakeIntervals } from '../intervals/fakeIntervals'
import { FakeStrava } from '../strava/fakeStrava'
import { type TestProfileServices, testProfileServices } from '../profile/testServices'
import { CompletionScreen } from './CompletionScreen'
import type { CompletedRide, RideHost } from './rideHost'
import { rampRide } from './testFtpRide'
import { shortWorkout } from './testRide'

const anna: Rider = { id: 'rider-a', slot: 1, name: 'Anna' }
let server: TestProfileServices
let dismiss: ReturnType<typeof vi.fn>

function Around({ children }: { children: ReactNode }) {
  const store = new AccountStore({ backend: new FakeBackend(), memory: inMemoryRiderMemory({}) })
  return (
    <AppContext.Provider value={{ store, history: new FakeHistory(), profile: server.services, strava: new FakeStrava(), intervals: new FakeIntervals() }}>
      <ProfileProvider rider={anna}>{children}</ProfileProvider>
    </AppContext.Provider>
  )
}

async function mount(ride = rampRide()): Promise<void> {
  const host = { dismissCompletion: dismiss } as unknown as RideHost
  const completion: CompletedRide = { ride, workout: shortWorkout }
  render(
    <Around>
      <CompletionScreen host={host} completion={completion} />
    </Around>,
  )
  // The rider's answers and FTP are read as the app opens.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

const done = () => screen.getByTestId('completion-done') as HTMLButtonElement
const card = () => screen.getByTestId('ftp-test-card')
const press = async (id: string): Promise<void> => {
  await act(async () => {
    fireEvent.click(screen.getByTestId(id))
  })
}

beforeEach(() => {
  server = testProfileServices()
  dismiss = vi.fn()
})

afterEach(() => {
  cleanup()
})

describe('an FTP test ride on Completion', () => {
  it('shows the suggestion with its basis, and waits for an answer before Done', async () => {
    await mount()
    expect(within(card()).getByText('FTP test · Ramp Test')).toBeTruthy()
    expect(within(card()).getByTestId('ftp-test-suggestion').textContent).toBe('150W suggested')
    expect(card().textContent).toContain('75% of your best recorded minute, 200 W')
    expect(within(card()).getByTestId('ftp-test-now').textContent).toBe('No FTP is entered yet.')
    expect(screen.getByRole('button', { name: 'Use 150 W as my FTP' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Dismiss' })).toBeTruthy()
    expect(done().disabled).toBe(true)
    expect(screen.getByTestId('completion-awaits').textContent).toContain('Use or dismiss')
    // Done does nothing, and neither do Escape or the back gesture, until the rider has answered.
    fireEvent.click(done())
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(dismiss).not.toHaveBeenCalled()
  })

  it('accepting adds a dated FTP entry, keeps the answer in the account and lets Done through', async () => {
    await mount()
    await press('ftp-test-accept')
    await waitFor(() => expect(within(card()).getByTestId('ftp-test-decided')).toBeTruthy())
    expect(card().textContent).toContain('FTP set to 150 W from this ride')
    expect(card().textContent).toContain('Rides you saved earlier keep the FTP they were ridden with.')
    const entries = server.backend.ftp.get('rider-a') ?? []
    expect(entries).toHaveLength(1)
    expect(entries[0]?.watts).toBe(150)
    expect(server.backend.decisions.get('rider-a')?.get('00000000-0000-4000-8000-0000000000a1')).toMatchObject({ choice: 'accepted', watts: 150, entryId: entries[0]?.id })
    expect(done().disabled).toBe(false)
    expect(screen.queryByTestId('completion-awaits')).toBeNull()
    fireEvent.click(done())
    expect(dismiss).toHaveBeenCalledTimes(1)
  })

  it('dismissing leaves the FTP alone and says so', async () => {
    await mount()
    await press('ftp-test-dismiss')
    await waitFor(() => expect(within(card()).getByTestId('ftp-test-decided')).toBeTruthy())
    expect(card().textContent).toContain('Dismissed · FTP unchanged')
    expect(card().textContent).toContain('The suggestion of 150 W was not used.')
    expect(server.backend.ftp.get('rider-a') ?? []).toEqual([])
    expect(server.backend.decisions.get('rider-a')?.size).toBe(1)
    expect(done().disabled).toBe(false)
  })

  it('names the FTP the rider has now', async () => {
    server.backend.ftp.set('rider-a', [{ id: 'e1', date: '2026-01-05T09:00:00.000000Z', watts: 250 }])
    await mount()
    await waitFor(() => expect(within(card()).getByTestId('ftp-test-now').textContent).toBe('Your FTP now: 250 W'))
  })

  it('says why a test ride gives no suggestion, and does not hold Done', async () => {
    await mount(rampRide({ seconds: 30 }))
    expect(within(card()).getByTestId('ftp-test-none').textContent).toContain('No full minute of the ramp had recorded power')
    expect(card().textContent).toContain('Your FTP is unchanged.')
    expect(screen.queryByTestId('ftp-test-accept')).toBeNull()
    expect(done().disabled).toBe(false)
  })

  it('shows an answer given earlier instead of asking again', async () => {
    server.backend.decisions.set('rider-a', new Map([['00000000-0000-4000-8000-0000000000a1', { rideId: '00000000-0000-4000-8000-0000000000a1', choice: 'dismissed', watts: 150, decidedAt: '2026-11-09T09:00:00.000000Z', entryId: null }]]))
    await mount()
    await waitFor(() => expect(within(card()).getByTestId('ftp-test-decided')).toBeTruthy())
    expect(screen.queryByTestId('ftp-test-accept')).toBeNull()
    expect(done().disabled).toBe(false)
  })

  it('a failed save says why, changes nothing and lets the rider close or try again', async () => {
    await mount()
    server.backend.failNext.set('addFtp', new ProfileBackendError('network'))
    await press('ftp-test-accept')
    await waitFor(() => expect(within(card()).getByTestId('ftp-test-failure')).toBeTruthy())
    expect(within(card()).getByTestId('ftp-test-failure').textContent).toBe("FTP wasn't updated: openHammy can't be reached. Check your connection.")
    expect(server.backend.ftp.get('rider-a') ?? []).toEqual([])
    expect(done().disabled).toBe(false)
    await press('ftp-test-accept')
    await waitFor(() => expect(within(card()).getByTestId('ftp-test-decided')).toBeTruthy())
    expect(server.backend.ftp.get('rider-a')).toHaveLength(1)
  })

  it('answers that cannot be read are said, and the screen can be closed', async () => {
    server.backend.fetchDecisions = () => Promise.reject(new ProfileBackendError('network'))
    await mount()
    await waitFor(() => expect(within(card()).getByTestId('ftp-test-blocked')).toBeTruthy())
    expect(within(card()).getByTestId('ftp-test-blocked').textContent).toContain("Earlier FTP test decisions couldn't be read, so test results can't be accepted")
    expect((screen.getByTestId('ftp-test-accept') as HTMLButtonElement).disabled).toBe(true)
    expect(done().disabled).toBe(false)
  })

  it('a ride that is not a test shows no result', async () => {
    await mount({ ...rampRide(), context: { workoutId: 'short-spin', workoutName: 'Short Spin', plannedSeconds: 70, source: 'trainer' } })
    expect(screen.queryByTestId('ftp-test-card')).toBeNull()
    expect(done().disabled).toBe(false)
  })
})
