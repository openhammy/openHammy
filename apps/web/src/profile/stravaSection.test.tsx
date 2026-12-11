// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from '../App'
import { AppContext } from '../app-context'
import { AccountStore } from '../auth/accountStore'
import { FakeBackend } from '../auth/fakeBackend'
import type { Rider } from '@openhammy/domain'
import { FakeHistory } from '../history/fakeHistory'
import { FakePlan } from '../plan/fakePlan'
import { PlanProvider } from '../plan/PlanProvider'
import { inMemoryRiderMemory } from '../riders/memory'
import { StravaBackendError } from '../strava/backend'
import { FakeIntervals } from '../intervals/fakeIntervals'
import { FakeStrava } from '../strava/fakeStrava'
import { type TestProfileServices, testProfileServices } from './testServices'

const anna: Rider = { id: 'rider-a', slot: 1, name: 'Anna' }
const ben: Rider = { id: 'rider-b', slot: 2, name: 'Ben' }
const SECRET = 'abcdef0123456789abcdef0123456789abcdef01'

let backend: FakeBackend
let server: TestProfileServices
let strava: FakeStrava
const assign = vi.fn()
const realLocation = window.location

async function mount(options: { riders?: Rider[]; path?: string; phoneProfile?: boolean } = {}): Promise<void> {
  window.history.replaceState(null, '', options.path ?? '/profile')
  backend.session = { id: 'household-1' }
  backend.password = 'correct horse'
  backend.ridersByHousehold.set('household-1', options.riders ?? [anna])
  const store = new AccountStore({ backend, memory: inMemoryRiderMemory({ 'household-1': 'rider-a' }), newId: () => 'created-rider' })
  render(
    <AppContext.Provider value={{ store, history: new FakeHistory(), profile: server.services, strava, intervals: new FakeIntervals() }}>
      <PlanProvider services={{ backend: new FakePlan() }}>
        <App />
      </PlanProvider>
    </AppContext.Provider>,
  )
  await act(async () => {
    await store.start()
  })
  await screen.findByRole('heading', { level: 1, name: 'Profile' })
  if (options.phoneProfile !== true) await screen.findByTestId('strava-status')
}

const card = (): HTMLElement => screen.getByRole('region', { name: 'Strava' })
const status = (): string => screen.getByTestId('strava-status').textContent ?? ''
const press = (name: string | RegExp, root: HTMLElement = document.body) =>
  act(async () => {
    fireEvent.click(within(root).getByRole('button', { name }))
  })
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })

beforeEach(() => {
  backend = new FakeBackend()
  server = testProfileServices()
  strava = new FakeStrava()
  assign.mockClear()
  // The real location, except that going to Strava is recorded instead of followed.
  const stand = new Proxy({} as Location, {
    get(_target, key) {
      if (key === 'assign') return assign
      const value = Reflect.get(realLocation, key) as unknown
      return typeof value === 'function' ? (value as () => unknown).bind(realLocation) : value
    },
  })
  Object.defineProperty(window, 'location', { configurable: true, value: stand })
})

afterEach(() => {
  cleanup()
  Object.defineProperty(window, 'location', { configurable: true, value: realLocation })
})

describe('Strava before the household has an app', () => {
  it('says what is needed, including the subscription, and offers the free way', async () => {
    await mount()
    expect(status()).toBe('Not connected')
    expect(within(card()).getByText(/needs a Strava subscription/u)).toBeTruthy()
    expect(within(card()).getByText(/download a ride’s FIT file and upload it on strava.com/u)).toBeTruthy()
    expect(within(card()).queryByRole('button', { name: 'Connect with Strava' })).toBeNull()
    expect(within(card()).queryByAltText('Powered by Strava')).toBeNull()
  })

  it('opens the numbered helper with the exact callback domain and a copy button', async () => {
    const writeText = vi.fn(() => Promise.resolve())
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    await mount()
    await press('Set up Strava')
    const sheet = screen.getByRole('dialog', { name: 'Set up Strava' })
    expect(within(sheet).getAllByRole('listitem').length).toBeGreaterThanOrEqual(3)
    expect(within(sheet).getByRole('link', { name: 'strava.com/settings/api' }).getAttribute('rel')).toContain('noopener')
    expect((within(sheet).getByLabelText('Authorization Callback Domain') as HTMLInputElement).value).toBe('openhammy.tail1234.ts.net')
    await press('Copy', sheet)
    expect(writeText).toHaveBeenCalledWith('openhammy.tail1234.ts.net')
    expect(within(sheet).getByRole('button', { name: 'Copied' })).toBeTruthy()
  })

  it('falls back to selecting the domain when the clipboard is not there', async () => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: () => Promise.reject(new Error('no')) } })
    await mount()
    await press('Set up Strava')
    await press('Copy', screen.getByRole('dialog'))
    expect(await screen.findByText('Selected. Copy it with your keyboard.')).toBeTruthy()
  })

  it('checks the Client ID and Client Secret before sending anything', async () => {
    await mount()
    await press('Set up Strava')
    type('Client ID', 'abc')
    type('Client Secret', 'short')
    await press('Save', screen.getByRole('dialog'))
    expect(screen.getByText('The Client ID is a number, such as 123456.')).toBeTruthy()
    expect(screen.getByText(/Paste the Client Secret/u)).toBeTruthy()
    expect(strava.calls.some((call) => call.startsWith('saveApp'))).toBe(false)
  })

  it('saves them, closes, and then offers Connect with Strava; the secret is never drawn on the page', async () => {
    await mount()
    await press('Set up Strava')
    type('Client ID', '123456')
    type('Client Secret', SECRET)
    expect((screen.getByLabelText('Client Secret') as HTMLInputElement).type).toBe('password')
    await press('Save', screen.getByRole('dialog'))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(strava.clientId).toBe('123456')
    expect(strava.secret).toBe(SECRET)
    expect(await screen.findByRole('button', { name: 'Connect with Strava' })).toBeTruthy()
    expect(within(card()).getByText('Client ID 123456')).toBeTruthy()
    expect(within(card()).getByAltText('Powered by Strava')).toBeTruthy()
    expect(document.body.innerHTML).not.toContain(SECRET)
  })

  it('shows a refusal from the server inside the helper', async () => {
    strava.failNext.set('saveApp', new StravaBackendError('riders_connected'))
    await mount()
    await press('Set up Strava')
    type('Client ID', '123456')
    type('Client Secret', SECRET)
    await press('Save', screen.getByRole('dialog'))
    expect((await screen.findByRole('alert')).textContent).toContain('Disconnect riders first')
  })
})

describe('Strava with an app', () => {
  beforeEach(() => strava.setUp())

  it('sends the browser to the address the server gave when the rider connects', async () => {
    await mount()
    await press('Connect with Strava')
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://www.strava.com/oauth/authorize?client_id=123456&state=fake-state'))
    expect(strava.calls).toContain('authorize rider-a')
  })

  it('uses Strava’s own image, unchanged, at half size', async () => {
    await mount()
    const image = within(screen.getByRole('button', { name: 'Connect with Strava' })).getByRole('img')
    expect([image.getAttribute('width'), image.getAttribute('height')]).toEqual(['237', '48'])
  })

  it('says if the connect could not start', async () => {
    strava.failNext.set('authorize', new StravaBackendError('strava_not_set_up'))
    await mount()
    await press('Connect with Strava')
    expect((await screen.findByRole('alert')).textContent).toBe('Set up the Strava app first.')
    expect(assign).not.toHaveBeenCalled()
  })

  it('asks the rider to reconnect when Strava stopped accepting them', async () => {
    strava.reconnect.add('rider-a')
    await mount()
    expect(within(card()).getByText('Strava stopped accepting openHammy. Reconnect Strava to upload the waiting rides.')).toBeTruthy()
    expect(within(card()).getByRole('button', { name: 'Connect with Strava' })).toBeTruthy()
  })

  it('says that a second rider needs the app’s capacity raised', async () => {
    strava.connected.set('rider-b', 'Ben Rider')
    await mount({ riders: [anna, ben] })
    expect(within(card()).getByText(/raise your app’s athlete capacity to 10/u)).toBeTruthy()
  })

  it('does not mention the capacity to the first rider', async () => {
    await mount()
    expect(within(card()).queryByText(/athlete capacity/u)).toBeNull()
  })

  it('edits the app: the id is there, the secret has to be typed again', async () => {
    await mount()
    await press('Edit')
    expect((screen.getByLabelText('Client ID') as HTMLInputElement).value).toBe('123456')
    expect((screen.getByLabelText('Client Secret') as HTMLInputElement).value).toBe('')
    expect(document.body.innerHTML).not.toContain(strava.secret!)
  })

  it('removes the app after asking, and refuses while a rider is connected', async () => {
    await mount()
    await press('Remove')
    await press('Remove', screen.getByRole('alertdialog'))
    await waitFor(() => expect(strava.clientId).toBeNull())
    expect(await screen.findByRole('button', { name: 'Set up Strava' })).toBeTruthy()
  })

  it('names the riders to disconnect first when removing is refused', async () => {
    strava.connected.set('rider-b', 'Ben Rider')
    await mount({ riders: [anna, ben] })
    await press('Remove')
    await press('Remove', screen.getByRole('alertdialog'))
    expect((await within(screen.getByRole('alertdialog')).findByText(/Disconnect riders first/u)).textContent).toContain('Disconnect riders first')
    expect(strava.clientId).toBe('123456')
  })
})

describe('Strava connected', () => {
  beforeEach(() => strava.setUp({ 'rider-a': 'Ada Rider' }))

  it('says who it is connected as and how rides get there', async () => {
    await mount()
    expect(status()).toBe('Connected as Ada Rider')
    expect(within(card()).getByText('New rides upload automatically; older rides have Upload to Strava on their page.')).toBeTruthy()
    expect(within(card()).queryByRole('button', { name: 'Connect with Strava' })).toBeNull()
  })

  it('counts the rides that are waiting and the ones Strava refused', async () => {
    strava.uploadsByProfile.set('rider-a', [
      { rideId: 'a', state: 'queued', activityId: null, attempts: 0, nextAttemptAt: null, detail: null },
      { rideId: 'b', state: 'processing', activityId: null, attempts: 0, nextAttemptAt: null, detail: null },
      { rideId: 'c', state: 'failed', activityId: null, attempts: 0, nextAttemptAt: null, detail: 'bad' },
      { rideId: 'd', state: 'uploaded', activityId: 1, attempts: 0, nextAttemptAt: null, detail: null },
    ])
    await mount()
    expect(screen.getByTestId('strava-waiting').textContent).toBe('2 rides are waiting to upload.')
    expect(screen.getByTestId('strava-refused').textContent).toContain('Strava refused 1 ride.')
  })

  it('asks before it disconnects, and then shows Connect again', async () => {
    await mount()
    await press('Disconnect')
    expect(within(screen.getByRole('alertdialog')).getByText('openHammy will be removed from your Strava apps and stop uploading. Activities already on Strava stay.')).toBeTruthy()
    expect(strava.calls.some((call) => call.startsWith('disconnect'))).toBe(false)
    await press('Disconnect', screen.getByRole('alertdialog'))
    await waitFor(() => expect(status()).toBe('Not connected'))
    expect(strava.connected.size).toBe(0)
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(await screen.findByRole('button', { name: 'Connect with Strava' })).toBeTruthy()
  })

  it('keeps the connection and says so when Strava can’t be reached', async () => {
    strava.failNext.set('disconnect', new StravaBackendError('strava_unavailable'))
    await mount()
    await press('Disconnect')
    await press('Disconnect', screen.getByRole('alertdialog'))
    expect((await within(screen.getByRole('alertdialog')).findByText("Strava couldn't be reached, so nothing was changed. Try again.")).textContent).toBeTruthy()
    expect(status()).toBe('Connected as Ada Rider')
  })

  it('does nothing when the rider changes their mind', async () => {
    await mount()
    await press('Disconnect')
    await press('Cancel', screen.getByRole('alertdialog'))
    expect(strava.calls.some((call) => call.startsWith('disconnect'))).toBe(false)
  })
})

describe('coming back from Strava', () => {
  beforeEach(() => strava.setUp())

  it('says it connected, and takes the answer out of the address', async () => {
    strava.connected.set('rider-a', 'Ada Rider')
    await mount({ path: '/profile/strava?strava=connected' })
    expect(await screen.findByText('Connected to Strava.')).toBeTruthy()
    await waitFor(() => expect(window.location.search).toBe(''))
  })

  it.each([
    ['denied', 'You didn’t allow openHammy to add activities'],
    ['scope', 'Strava needs permission to add activities'],
    ['expired', 'That sign-in took too long'],
    ['taken', 'already connected to another rider'],
    ['rejected', 'Check the Client ID and Client Secret'],
    ['unavailable', 'Strava couldn’t be reached'],
  ])('explains "%s"', async (outcome, words) => {
    await mount({ path: `/profile/strava?strava=${outcome}` })
    expect((await screen.findByRole('alert')).textContent).toContain(words)
    expect(status()).toBe('Not connected')
  })
})

describe('Strava on a phone', () => {
  const matchMedia = window.matchMedia
  beforeEach(() => {
    window.matchMedia = ((query: string) => ({ matches: query.includes('max-width'), media: query })) as unknown as typeof window.matchMedia
  })
  afterEach(() => {
    window.matchMedia = matchMedia
  })

  it('shows the row’s state on Profile: Set up, Not connected, Connected', async () => {
    const row = async () => (await screen.findByTestId('strava-row-status')).textContent
    await mount({ path: '/profile', phoneProfile: true })
    await waitFor(async () => expect(await row()).toBe('Set up'))
    cleanup()
    strava.setUp()
    await mount({ path: '/profile', phoneProfile: true })
    await waitFor(async () => expect(await row()).toBe('Not connected'))
    cleanup()
    strava.connected.set('rider-a', 'Ada Rider')
    await mount({ path: '/profile', phoneProfile: true })
    await waitFor(async () => expect(await row()).toBe('Connected'))
  })

  it('opens from its address with the outcome shown', async () => {
    strava.setUp()
    await mount({ path: '/profile/strava?strava=denied' })
    expect((await screen.findByRole('alert')).textContent).toContain('You didn’t allow')
  })
})
