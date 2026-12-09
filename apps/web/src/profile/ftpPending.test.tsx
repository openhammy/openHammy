// @vitest-environment jsdom
import { type ReactNode } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Rider } from '@openhammy/domain'
import type { StoredRide } from '@openhammy/ride/journal'
import { AppContext } from '../app-context'
import { AccountStore } from '../auth/accountStore'
import { FakeBackend } from '../auth/fakeBackend'
import { FakeHistory } from '../history/fakeHistory'
import { RideHostProvider } from '../ride/RideProvider'
import type { RideHost } from '../ride/rideHost'
import { rampRide } from '../ride/testFtpRide'
import { inMemoryRiderMemory } from '../riders/memory'
import { FakeIntervals } from '../intervals/fakeIntervals'
import { FakeStrava } from '../strava/fakeStrava'
import { FtpSection } from './FtpSection'
import { ProfileProvider } from './profile-context'
import { type TestProfileServices, testProfileServices } from './testServices'

const anna: Rider = { id: 'rider-a', slot: 1, name: 'Anna' }
const waiting = '00000000-0000-4000-8000-0000000000a1'
let server: TestProfileServices

function mount(rides: StoredRide[], withHost = true): void {
  const store = new AccountStore({ backend: new FakeBackend(), memory: inMemoryRiderMemory({}) })
  const host = { savedRides: async (_rider: string, excluding: ReadonlySet<string>) => rides.filter((ride) => !excluding.has(ride.id)) } as unknown as RideHost
  const page = (children: ReactNode) => (withHost ? <RideHostProvider host={host}>{children}</RideHostProvider> : <>{children}</>)
  render(
    <AppContext.Provider value={{ store, history: new FakeHistory(), profile: server.services, strava: new FakeStrava(), intervals: new FakeIntervals() }}>
      <ProfileProvider rider={anna}>{page(<FtpSection />)}</ProfileProvider>
    </AppContext.Provider>,
  )
}

beforeEach(() => {
  server = testProfileServices()
  localStorage.clear()
})

afterEach(() => {
  cleanup()
})

describe('Profile’s FTP section with a test result waiting', () => {
  it('offers the suggestion of a saved test ride that was never answered', async () => {
    server.backend.ftp.set('rider-a', [{ id: 'e1', date: '2026-01-05T09:00:00.000000Z', watts: 120 }])
    mount([rampRide({ id: waiting })])
    const card = await screen.findByTestId('ftp-pending-card')
    expect(within(card).getByTestId('ftp-test-suggestion').textContent).toBe('150W suggested')
    expect(card.textContent).toContain('Your FTP now: 120 W')
    expect(screen.getByTestId('ftp-pending').textContent).toMatch(/Ridden .*2026\./u)
  })

  it('accepting adds the dated entry, shows it as the current FTP and takes the offer away', async () => {
    mount([rampRide({ id: waiting })])
    const card = await screen.findByTestId('ftp-pending-card')
    await act(async () => {
      fireEvent.click(within(card).getByTestId('ftp-test-accept'))
    })
    await waitFor(() => expect(screen.getByTestId('current-ftp').textContent).toBe('150 W'))
    await waitFor(() => expect(screen.queryByTestId('ftp-pending-card')).toBeNull())
    expect(server.backend.decisions.get('rider-a')?.get(waiting)).toMatchObject({ choice: 'accepted', watts: 150 })
    expect(server.backend.ftp.get('rider-a')).toHaveLength(1)
  })

  it('dismissing takes the offer away and leaves the FTP', async () => {
    mount([rampRide({ id: waiting })])
    const card = await screen.findByTestId('ftp-pending-card')
    await act(async () => {
      fireEvent.click(within(card).getByTestId('ftp-test-dismiss'))
    })
    await waitFor(() => expect(screen.queryByTestId('ftp-pending-card')).toBeNull())
    expect(screen.getByTestId('current-ftp').textContent).toBe('Not entered')
    expect(server.backend.ftp.get('rider-a') ?? []).toEqual([])
  })

  it('does not offer a result the rider answered on another device', async () => {
    server.backend.decisions.set('rider-a', new Map([[waiting, { rideId: waiting, choice: 'accepted', watts: 150, decidedAt: '2026-11-09T09:00:00.000000Z', entryId: 'e9' }]]))
    mount([rampRide({ id: waiting })])
    await screen.findByLabelText('Enter measured FTP')
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    expect(screen.queryByTestId('ftp-pending-card')).toBeNull()
  })

  it('offers nothing where riding isn’t offered', async () => {
    mount([rampRide({ id: waiting })], false)
    await screen.findByLabelText('Enter measured FTP')
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    expect(screen.queryByTestId('ftp-pending-card')).toBeNull()
  })
})
