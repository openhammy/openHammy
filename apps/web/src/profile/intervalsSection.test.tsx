// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AppContext } from '../app-context'
import { AccountStore } from '../auth/accountStore'
import { FakeBackend } from '../auth/fakeBackend'
import type { Rider } from '@openhammy/domain'
import { FakeHistory } from '../history/fakeHistory'
import { IntervalsBackendError } from '../intervals/backend'
import { FakeIntervals } from '../intervals/fakeIntervals'
import { inMemoryRiderMemory } from '../riders/memory'
import { FakeStrava } from '../strava/fakeStrava'
import { IntervalsSection } from './IntervalsSection'
import { testProfileServices } from './testServices'

const anna: Rider = { id: 'rider-a', slot: 1, name: 'Anna' }
const KEY = 'abc12345key'

let intervals: FakeIntervals
let store: AccountStore

async function mount(): Promise<void> {
  store = new AccountStore({ backend: new FakeBackend(), memory: inMemoryRiderMemory() })
  await act(async () => {
    render(
      <AppContext.Provider value={{ store, history: new FakeHistory(), profile: testProfileServices().services, strava: new FakeStrava(), intervals }}>
        <IntervalsSection rider={anna} />
      </AppContext.Provider>,
    )
  })
  await screen.findByTestId('intervals-status')
}

const card = (): HTMLElement => screen.getByRole('region', { name: 'intervals.icu' })
const status = (): string => screen.getByTestId('intervals-status').textContent ?? ''
const press = (name: string | RegExp, root: HTMLElement = document.body) =>
  act(async () => {
    fireEvent.click(within(root).getByRole('button', { name }))
  })
const typeKey = (value: string) => fireEvent.change(screen.getByLabelText('API key'), { target: { value } })

beforeEach(() => {
  intervals = new FakeIntervals()
})

afterEach(() => {
  store.stop()
  cleanup()
})

describe('planned workouts on a watch', () => {
  it('points a connected rider at intervals.icu’s planned-workout upload, and shows nothing before connecting', async () => {
    await mount()
    expect(within(card()).queryByText(/Upload planned workouts/u)).toBeNull()
    typeKey(KEY)
    await press('Connect')
    await waitFor(() => expect(status()).toBe('Connected as Ada Rider'))
    expect(within(card()).getByText(/Upload planned workouts in intervals.icu’s settings for your device/u)).toBeTruthy()
  })
})

describe('intervals.icu on Profile', () => {
  it('starts not connected and asks for the rider’s own key, hidden as they type', async () => {
    await mount()
    expect(status()).toBe('Not connected')
    expect(screen.getByLabelText('API key').getAttribute('type')).toBe('password')
    expect(within(card()).getByRole('link', { name: 'Settings' }).getAttribute('rel')).toContain('noopener')
    expect(within(card()).getByText(/Bring your own intervals.icu account/u)).toBeTruthy()
  })

  it('checks the key’s shape before sending anything', async () => {
    await mount()
    typeKey('not a key')
    await press('Connect')
    expect(screen.getByText(/letters and numbers only/u)).toBeTruthy()
    expect(intervals.calls.some((call) => call.startsWith('connect'))).toBe(false)
  })

  it('connects with the key, shows the athlete and clears the key from the page', async () => {
    await mount()
    typeKey(` ${KEY} `)
    await press('Connect')
    expect(await screen.findByText('Connected as Ada Rider')).toBeTruthy()
    expect(intervals.keys.get('rider-a')).toBe(KEY)
    expect(screen.queryByLabelText('API key')).toBeNull()
    expect(card().textContent).not.toContain(KEY)
    expect(document.body.innerHTML).not.toContain(KEY)
  })

  it.each([
    ['api_key_rejected', /didn’t accept that key/u],
    ['athlete_taken', /already connected to another rider/u],
    ['intervals_unavailable', /couldn't be reached/u],
  ])('says what went wrong for %s and keeps the field', async (code, words) => {
    await mount()
    intervals.failNext.set('connect', new IntervalsBackendError(code))
    typeKey(KEY)
    await press('Connect')
    expect((await screen.findByRole('alert')).textContent).toMatch(words)
    expect(status()).toBe('Not connected')
    expect((screen.getByLabelText('API key') as HTMLInputElement).value).toBe(KEY)
  })

  it('counts rides waiting and refused when connected', async () => {
    intervals.connected.set('rider-a', 'Ada Rider')
    intervals.uploadsByProfile.set('rider-a', [
      { rideId: 'a', state: 'queued', activityId: null, attempts: 0, nextAttemptAt: null, detail: null },
      { rideId: 'b', state: 'failed', activityId: null, attempts: 0, nextAttemptAt: null, detail: 'Unsupported file' },
    ])
    await mount()
    expect(screen.getByTestId('intervals-waiting').textContent).toBe('1 ride is waiting to upload.')
    expect(screen.getByTestId('intervals-refused').textContent).toContain('intervals.icu refused 1 ride.')
  })

  it('asks before disconnecting, and forgets the key on the server when confirmed', async () => {
    intervals.connected.set('rider-a', 'Ada Rider')
    intervals.keys.set('rider-a', KEY)
    await mount()
    await press('Disconnect')
    const dialog = screen.getByRole('alertdialog')
    expect(intervals.calls.some((call) => call.startsWith('disconnect'))).toBe(false)
    await press('Disconnect', dialog)
    expect(await screen.findByText('Not connected')).toBeTruthy()
    expect(intervals.keys.has('rider-a')).toBe(false)
  })

  it('offers Disconnect beside the reconnect message, and lets go of the waiting state', async () => {
    intervals.reconnect.add('rider-a')
    await mount()
    expect(screen.getByText(/stopped accepting your key/u)).toBeTruthy()
    await press('Disconnect')
    await press('Disconnect', screen.getByRole('alertdialog'))
    await waitFor(() => expect(screen.queryByText(/stopped accepting your key/u)).toBeNull())
    expect(intervals.calls.some((call) => call.startsWith('disconnect'))).toBe(true)
  })

  it('does not bring the old key back when the rider disconnects and the field returns', async () => {
    await mount()
    typeKey(KEY)
    await press('Connect')
    await screen.findByText('Connected as Ada Rider')
    await press('Disconnect')
    await press('Disconnect', screen.getByRole('alertdialog'))
    expect(((await screen.findByLabelText('API key')) as HTMLInputElement).value).toBe('')
  })

  it('invites a rider whose key stopped working to connect again', async () => {
    intervals.reconnect.add('rider-a')
    await mount()
    expect(within(card()).getByText(/stopped accepting your key/u)).toBeTruthy()
  })
})
