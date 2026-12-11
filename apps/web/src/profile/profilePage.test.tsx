// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from '../App'
import { AppContext } from '../app-context'
import { AccountStore } from '../auth/accountStore'
import { BackendError } from '../auth/backend'
import { FakeBackend } from '../auth/fakeBackend'
import { HAMMY_LINK_SETTINGS, HOW_TO_CONNECT_AI_URL, HOW_TO_RESTORE_URL, HOW_TO_UPDATE_URL, type ProfileDetails, type Rider, emptyDetails, newWeightEntry, withGoals, withWeight } from '@openhammy/domain'
import { FakeHistory } from '../history/fakeHistory'
import { FakePlan } from '../plan/fakePlan'
import { PlanProvider } from '../plan/PlanProvider'
import { inMemoryRiderMemory } from '../riders/memory'
import { type TestProfileServices, testProfileServices } from './testServices'
import { packSamples } from './samples'
import { FakeIntervals } from '../intervals/fakeIntervals'
import { FakeStrava } from '../strava/fakeStrava'
import { SystemBackendError } from '../system/backend'

const anna: Rider = { id: 'rider-a', slot: 1, name: 'Anna' }
const ben: Rider = { id: 'rider-b', slot: 2, name: 'Ben' }

let backend: FakeBackend
let store: AccountStore
let server: TestProfileServices

async function mount(options: { riders?: Rider[] } = {}): Promise<void> {
  backend.session = { id: 'household-1' }
  backend.password = 'correct horse'
  backend.ridersByHousehold.set('household-1', options.riders ?? [anna])
  store = new AccountStore({
    backend,
    memory: inMemoryRiderMemory({ 'household-1': 'rider-a' }),
    newId: () => 'created-rider',
    now: () => new Date('2026-10-30T10:00:00Z'),
  })
  render(
    <AppContext.Provider value={{ store, history: new FakeHistory(), profile: server.services, strava: new FakeStrava(), intervals: new FakeIntervals() }}>
      <PlanProvider services={{ backend: new FakePlan() }}>
        <App />
      </PlanProvider>
    </AppContext.Provider>,
  )
  await act(async () => {
    await store.start()
  })
  await screen.findByRole('heading', { level: 1, name: 'Profile' })
  await screen.findByRole('heading', { name: 'FTP and zones' })
}

const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })

async function press(name: string | RegExp, within_: HTMLElement = document.body, role = 'button'): Promise<void> {
  await act(async () => {
    fireEvent.click(within(within_).getByRole(role, { name }))
  })
}

const pressSwitch = (name: string) => press(name, document.body, 'switch')

const card = (name: string): HTMLElement => screen.getByRole('region', { name })
const dialog = (): HTMLElement => screen.getByRole('dialog')

beforeEach(() => {
  backend = new FakeBackend()
  server = testProfileServices()
  window.history.replaceState(null, '', '/profile')
})

afterEach(() => {
  cleanup()
})

describe('Profile for a new rider', () => {
  it('shows nothing that wasn’t entered, and no mascot', async () => {
    await mount()
    expect(screen.getByTestId('figure-ftp').textContent).toBe('FTP—')
    expect(screen.getByTestId('figure-weight').textContent).toBe('Weight—')
    expect(screen.getByTestId('figure-wkg').textContent).toBe('W/kg—')
    expect(screen.getByTestId('current-ftp').textContent).toBe('Not entered')
    expect(screen.getByTestId('current-weight').textContent).toBe('Not entered')
    expect(screen.getByTestId('goals-summary').textContent).toBe('Not set')
    expect(screen.getByText('Z1')).toBeTruthy()
    expect(within(card('FTP and zones')).getAllByText('FTP not entered')).toHaveLength(7)
    const main = screen.getByRole('main')
    expect(main.querySelector('img[alt*="ammy" i], .mascot')).toBeNull()
  })

  it('reads the rider’s own details and FTP history from the account', async () => {
    server.backend.rows.set('rider-a', {
      revision: 3,
      details: withGoals(withWeight(emptyDetails, newWeightEntry(70, '2026-09-01T08:00:00.000000Z', 'w1')), ['climb_better', 'raise_ftp']),
    })
    server.backend.ftp.set('rider-a', [
      { id: 'f1', date: '2026-03-01T08:00:00.000000Z', watts: 220 },
      { id: 'f2', date: '2026-09-01T08:00:00.000000Z', watts: 250 },
    ])
    await mount()
    await waitFor(() => expect(screen.getByTestId('current-ftp').textContent).toBe('250 W'))
    expect(screen.getByTestId('figure-wkg').textContent).toMatch(/3\.57/u)
    expect(screen.getByTestId('goals-summary').textContent).toBe('Raise my FTP, Climb better')
    expect(within(card('FTP and zones')).getByText('Coggan zones · FTP 250 W')).toBeTruthy()
    expect(within(card('FTP and zones')).getByText('138–187 W')).toBeTruthy()
    expect(within(card('FTP and zones')).getByText('+30 W since March')).toBeTruthy()
    expect(within(card('FTP and zones')).getByRole('list', { name: 'FTP entries' }).children).toHaveLength(2)
  })

  it('says it could not load the details, and still offers the household actions', async () => {
    server.backend.failNext.set('fetchDetails', new (await import('./backend')).ProfileBackendError('network'))
    backend.session = { id: 'household-1' }
    backend.password = 'x'
    backend.ridersByHousehold.set('household-1', [anna])
    store = new AccountStore({ backend, memory: inMemoryRiderMemory(), newId: () => 'x' })
    render(
      <AppContext.Provider value={{ store, history: new FakeHistory(), profile: server.services, strava: new FakeStrava(), intervals: new FakeIntervals() }}>
        <PlanProvider services={{ backend: new FakePlan() }}>
          <App />
        </PlanProvider>
      </AppContext.Provider>,
    )
    await act(async () => {
      await store.start()
    })
    expect(await screen.findByText('Couldn’t load Anna’s details')).toBeTruthy()
    expect(screen.getAllByRole('button', { name: 'Sign out' }).length).toBeGreaterThan(0)
  })
})

describe('FTP', () => {
  it('saves a measured FTP dated now and the zones follow it', async () => {
    await mount()
    const save = screen.getByRole('button', { name: 'Save FTP' }) as HTMLButtonElement
    expect(save.disabled).toBe(true)
    type('Enter measured FTP', '49')
    expect(save.disabled).toBe(true)
    type('Enter measured FTP', '250')
    expect(save.disabled).toBe(false)
    await press('Save FTP')
    await waitFor(() => expect(screen.getByTestId('current-ftp').textContent).toBe('250 W'))
    expect((screen.getByLabelText('Enter measured FTP') as HTMLInputElement).value).toBe('')
    expect(screen.getByTestId('figure-ftp').textContent).toBe('FTP250 W')
    const zones = within(screen.getByRole('table', { name: 'Power zones' }))
    expect(zones.getByText('0–137 W')).toBeTruthy()
    expect(zones.getByText('above 375 W')).toBeTruthy()
    expect(server.backend.ftp.get('rider-a')?.[0]?.watts).toBe(250)
  })

  it('shows why a save failed, under the FTP field', async () => {
    await mount()
    server.backend.failNext.set('addFtp', new (await import('./backend')).ProfileBackendError('network'))
    type('Enter measured FTP', '250')
    await press('Save FTP')
    expect((await within(card('FTP and zones')).findByRole('alert')).textContent).toBe("openHammy can't be reached. Check your connection.")
    expect(screen.getByTestId('current-ftp').textContent).toBe('Not entered')
  })
})

describe('weight and units', () => {
  it('saves a weight in the rider’s unit and works out W/kg with the FTP', async () => {
    server.backend.ftp.set('rider-a', [{ id: 'f', date: '2026-03-01T08:00:00.000000Z', watts: 250 }])
    server.backend.rows.set('rider-a', { revision: 1, details: { ...emptyDetails, unit: 'metric' } })
    await mount()
    type('Enter weight', '68,75')
    await press('Save weight')
    await waitFor(() => expect(screen.getByTestId('current-weight').textContent).toBe('68.8 kg'))
    expect(screen.getByTestId('figure-wkg').textContent).toMatch(/3\.6/u)
    expect(server.backend.rows.get('rider-a')?.details.weights).toHaveLength(1)
  })

  it('switches units and reads the same weight back in pounds', async () => {
    server.backend.rows.set('rider-a', {
      revision: 1,
      details: { ...withWeight(emptyDetails, newWeightEntry(72, '2026-09-01T08:00:00.000000Z', 'w1')), unit: 'metric' },
    })
    await mount()
    expect(screen.getByTestId('current-weight').textContent).toBe('72 kg')
    await press('Imperial', document.body, 'radio')
    await waitFor(() => expect(screen.getByTestId('current-weight').textContent).toBe('158.7 lb'))
    expect(server.backend.rows.get('rider-a')?.details.unit).toBe('imperial')
    expect(screen.getByRole('radio', { name: 'Imperial' }).getAttribute('aria-checked')).toBe('true')
  })

  it('removes a wrong entry from the history', async () => {
    server.backend.rows.set('rider-a', {
      revision: 1,
      details: { ...withWeight(withWeight(emptyDetails, newWeightEntry(72, '2026-09-01T08:00:00.000000Z', 'old')), newWeightEntry(90, '2026-09-02T08:00:00.000000Z', 'typo')), unit: 'metric' },
    })
    await mount()
    expect(screen.getByTestId('current-weight').textContent).toBe('90 kg')
    await press(/^Remove 90 kg/u)
    await waitFor(() => expect(screen.getByTestId('current-weight').textContent).toBe('72 kg'))
  })

  it('refuses a weight that isn’t one before sending anything', async () => {
    await mount()
    type('Enter weight', '12')
    expect((screen.getByRole('button', { name: 'Save weight' }) as HTMLButtonElement).disabled).toBe(true)
  })
})

describe('goals', () => {
  it('shows the app’s seven goals and saves the picks', async () => {
    await mount()
    const goals = within(screen.getByRole('list', { name: 'Goals' }))
    expect(goals.getAllByRole('button').map((button) => button.textContent)).toEqual([
      'Raise my FTP',
      'Get faster',
      'Climb better',
      'Race',
      'Long rides and events',
      'Stay fit through winter',
      'Come back after a break',
    ])
    const save = screen.getByRole('button', { name: 'Save goals' }) as HTMLButtonElement
    expect(save.disabled).toBe(true)
    await press('Race', screen.getByRole('list', { name: 'Goals' }))
    await press('Climb better', screen.getByRole('list', { name: 'Goals' }))
    expect(goals.getByRole('button', { name: 'Race' }).getAttribute('aria-pressed')).toBe('true')
    expect(save.disabled).toBe(false)
    await press('Save goals')
    await waitFor(() => expect(screen.getByTestId('goals-summary').textContent).toBe('Climb better, Race'))
    expect(server.backend.rows.get('rider-a')?.details.goals).toEqual(['climb_better', 'race'])
  })

  it('keeps a goal a later version added when the others are changed', async () => {
    server.backend.rows.set('rider-a', { revision: 1, details: withGoals(emptyDetails, ['race', 'from_the_future']) })
    await mount()
    await press('Race', screen.getByRole('list', { name: 'Goals' }))
    await press('Save goals')
    await waitFor(() => expect(server.backend.rows.get('rider-a')?.details.goals).toEqual(['from_the_future']))
  })
})

describe('heart rate', () => {
  it('turns on with one click and says what it saves', async () => {
    await mount()
    const toggle = screen.getByRole('switch', { name: 'Save heart rate' })
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    expect(within(card('Heart rate')).getByText(/openHammy asks the first time a heart rate strap connects/u)).toBeTruthy()
    expect(within(card('Heart rate')).queryByRole('button', { name: /Delete heart rate/u })).toBeNull()
    await pressSwitch('Save heart rate')
    await waitFor(() => expect(toggle.getAttribute('aria-checked')).toBe('true'))
    expect(server.backend.rows.get('rider-a')?.details.heartRateConsent?.isGranted).toBe(true)
  })

  it('turning it off asks first, then deletes from the past rides in the account', async () => {
    server.backend.rows.set('rider-a', {
      revision: 1,
      details: { ...emptyDetails, heartRateConsent: { isGranted: true, answeredAt: '2026-10-01T00:00:00.000000Z', erasedThrough: null } },
    })
    await server.backend.addRide('household-1', 'rider-a', {
      id: 'ride-1',
      startedAt: '2026-10-05T08:00:00.000000Z',
      samples: { version: 1, count: 2, t: [1, 2], heartRate: [130, 131] },
      summary: { averageHeartRate: 130 },
    })
    await mount()
    const toggle = screen.getByRole('switch', { name: 'Save heart rate' })
    expect(toggle.getAttribute('aria-checked')).toBe('true')
    await pressSwitch('Save heart rate')
    expect(within(dialog()).getByRole('heading', { name: 'Turn off saving Anna’s heart rate?' })).toBeTruthy()
    expect(dialog().textContent).toContain('deletes the heart rate already saved in past rides')
    expect(dialog().textContent).toContain('It can’t be brought back. Strava keeps what it already has.')
    // Cancelling changes nothing.
    await press('Cancel', dialog())
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(server.backend.rows.get('rider-a')?.details.heartRateConsent?.isGranted).toBe(true)

    await pressSwitch('Save heart rate')
    await press('Turn off and delete', dialog())
    await waitFor(() => expect(toggle.getAttribute('aria-checked')).toBe('false'))
    await waitFor(() => expect(within(card('Heart rate')).getByRole('status').textContent).toBe('Heart rate was deleted from 1 ride.'))
    const consent = server.backend.rows.get('rider-a')?.details.heartRateConsent
    expect(consent?.isGranted).toBe(false)
    expect(consent?.erasedThrough).not.toBeNull()
    expect(server.backend.rides.get('rider-a')?.[0]?.erasedAt).not.toBeNull()
    // Now the delete button for rides saved before the rider was asked is there.
    expect(within(card('Heart rate')).getByRole('button', { name: 'Delete heart rate from past rides' })).toBeTruthy()
  })

  it('offers to delete from past rides while saving is off, after asking', async () => {
    server.backend.rows.set('rider-a', {
      revision: 1,
      details: { ...emptyDetails, heartRateConsent: { isGranted: false, answeredAt: '2026-10-01T00:00:00.000000Z', erasedThrough: null } },
    })
    const { object } = await packSamples({ version: 1, count: 1, t: [1], heartRate: [140] })
    void object
    await server.backend.addRide('household-1', 'rider-a', {
      id: 'ride-1',
      startedAt: '2026-09-05T08:00:00.000000Z',
      samples: { version: 1, count: 1, t: [1], heartRate: [140] },
      summary: { averageHeartRate: 140 },
    })
    await mount()
    await press('Delete heart rate from past rides')
    expect(within(dialog()).getByRole('heading', { name: 'Delete Anna’s heart rate from past rides?' })).toBeTruthy()
    await press('Delete heart rate', dialog())
    await waitFor(() => expect(server.backend.rides.get('rider-a')?.[0]?.erasedAt).not.toBeNull())
    await waitFor(() => expect(within(card('Heart rate')).getByRole('status').textContent).toBe('Heart rate was deleted from 1 ride.'))
  })
})

describe('riders', () => {
  it('renames a rider with the app’s name rules', async () => {
    await mount({ riders: [anna, ben] })
    await press('Rename Anna')
    type('Name', 'Ben')
    expect(within(dialog()).getByRole('alert').textContent).toBe('Another rider already has that name.')
    expect((within(dialog()).getByRole('button', { name: 'Save name' }) as HTMLButtonElement).disabled).toBe(true)
    type('Name', 'Anne')
    await press('Save name', dialog())
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(within(card('Riders')).getByText('Anne')).toBeTruthy()
    expect(screen.getByTestId('active-rider').textContent).toBe('Anne')
    expect(backend.ridersByHousehold.get('household-1')?.[0]?.name).toBe('Anne')
  })

  it('adds a second rider in the free slot with the FTP, weight and age typed, and stays on the rider riding', async () => {
    await mount()
    await press('Add rider')
    type('Name', 'Ben')
    type('FTP (optional)', '180')
    type(/^Weight in/u, '75')
    type('Age (optional)', '12')
    expect(within(dialog()).getByText("An age has to be between 13 and 100.")).toBeTruthy()
    expect((within(dialog()).getByRole('button', { name: 'Add rider' }) as HTMLButtonElement).disabled).toBe(true)
    type('Age (optional)', '34')
    await press('Add rider', dialog())
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(backend.saved.at(-1)).toMatchObject({ slot: 2, name: 'Ben' })
    expect(server.backend.ftp.get('created-rider')?.[0]?.watts).toBe(180)
    const details = server.backend.rows.get('created-rider')?.details as ProfileDetails
    expect(details.age).toBe(34)
    expect(details.weights[0]?.kilograms).toBeGreaterThan(30)
    expect(screen.getByTestId('active-rider').textContent).toBe('Anna')
    expect(within(card('Riders')).getByRole('button', { name: /Switch/u })).toBeTruthy()
    expect(within(card('Riders')).getByRole('button', { name: 'Add rider' })).toBeTruthy()
  })

  it('offers no ninth rider', async () => {
    const eight: Rider[] = ([1, 2, 3, 4, 5, 6, 7, 8] as const).map((slot) => ({ id: slot === 1 ? 'rider-a' : `rider-${slot}`, slot, name: slot === 1 ? 'Anna' : `Rider ${slot}` }))
    await mount({ riders: eight })
    expect(within(card('Riders')).queryByRole('button', { name: 'Add rider' })).toBeNull()
    expect(within(card('Riders')).getByText('A household has room for 8 riders, and all are in use.')).toBeTruthy()
  })

  it('switches rider and loads that rider’s details', async () => {
    server.backend.ftp.set('rider-b', [{ id: 'f', date: '2026-03-01T08:00:00.000000Z', watts: 300 }])
    await mount({ riders: [anna, ben] })
    expect(screen.getByTestId('current-ftp').textContent).toBe('Not entered')
    await press(/^Switch/u, card('Riders'))
    await waitFor(() => expect(screen.getByTestId('active-rider').textContent).toBe('Ben'))
    await waitFor(() => expect(screen.getByTestId('current-ftp').textContent).toBe('300 W'))
  })
})

describe('Strava', () => {
  it('says Strava is not connected and offers to set the household’s app up', async () => {
    await mount()
    expect(within(card('Strava')).getByTestId('strava-status').textContent).toBe('Not connected')
    expect(within(card('Strava')).getByRole('button', { name: 'Set up Strava' })).toBeTruthy()
    expect(within(card('Strava')).queryByRole('button', { name: 'Connect with Strava' })).toBeNull()
  })
})

describe('household', () => {
  it('shows the household password row and no email, plan or sign-in provider', async () => {
    await mount()
    const household = card('Household')
    expect(within(household).getByText('Household password')).toBeTruthy()
    expect(within(household).queryByText('Email')).toBeNull()
    expect(within(household).queryByText(/Hammy Pro/u)).toBeNull()
    expect(within(household).queryByRole('button', { name: /Delete account/u })).toBeNull()
  })

  it('changes the password after checking the current one', async () => {
    await mount()
    await press('Change password')
    type('Current household password', 'wrong one')
    type('New password', 'a different horse')
    await press('Change password', dialog())
    expect((await within(dialog()).findByRole('alert')).textContent).toBe("That isn't the current household password.")
    type('Current household password', 'correct horse')
    await press('Change password', dialog())
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(within(card('Household')).getByRole('status').textContent).toBe('Your password was changed.')
    expect(backend.password).toBe('a different horse')
  })

  it('signs out from the household card', async () => {
    await mount()
    await press('Sign out', card('Household'))
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeTruthy()
  })

  it('signs out everywhere after asking, and the call reaches the server', async () => {
    await mount()
    await press('Sign out everywhere', card('Household'))
    expect(backend.calls).not.toContain('signOutEverywhere')
    await press('Cancel', screen.getByRole('alertdialog'))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    await press('Sign out everywhere', card('Household'))
    await press('Sign out everywhere', screen.getByRole('alertdialog'))
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeTruthy()
    expect(backend.calls).toContain('signOutEverywhere')
  })

  it('stays signed in and says so when signing out everywhere fails', async () => {
    await mount()
    backend.failNext.set('signOutEverywhere', new BackendError('network'))
    await press('Sign out everywhere', card('Household'))
    await press('Sign out everywhere', screen.getByRole('alertdialog'))
    expect(await within(card('Household')).findByRole('alert')).toBeTruthy()
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(screen.queryByRole('heading', { name: 'Sign in' })).toBeNull()
    expect(backend.calls).toContain('signOutEverywhere')
  })
})

describe('backups', () => {
  const backups = (): HTMLElement => screen.getByRole('region', { name: 'Backups' })

  it('keeps no nightly copy until the household turns it on, and says what it does', async () => {
    await mount()
    expect(await within(backups()).findByRole('switch', { name: 'Keep a nightly copy' })).toBeTruthy()
    expect(within(backups()).getByRole('switch', { name: 'Keep a nightly copy' }).getAttribute('aria-checked')).toBe('false')
    expect(within(backups()).getByText(/3:00 a\.m\., server time.*newest 14/u)).toBeTruthy()
    expect(within(backups()).queryByText('Last copy')).toBeNull()
    expect(server.system.nightly).toBe(false)
  })

  it('turns the nightly copy on and off on the server and shows the state the server answers with', async () => {
    await mount()
    await waitFor(() => expect(within(backups()).getByRole('switch', { name: 'Keep a nightly copy' }).hasAttribute('disabled')).toBe(false))
    await press('Keep a nightly copy', backups(), 'switch')
    await waitFor(() => expect(within(backups()).getByRole('switch', { name: 'Keep a nightly copy' }).getAttribute('aria-checked')).toBe('true'))
    expect(server.system.calls).toContain('setNightlyBackups true')
    expect(within(backups()).getByTestId('last-backup').textContent).toBe('None yet')
    await press('Keep a nightly copy', backups(), 'switch')
    await waitFor(() => expect(within(backups()).getByRole('switch', { name: 'Keep a nightly copy' }).getAttribute('aria-checked')).toBe('false'))
    expect(server.system.calls).toContain('setNightlyBackups false')
    expect(within(backups()).queryByText('Last copy')).toBeNull()
  })

  it('shows when the last copy was made and when the last try failed', async () => {
    server.system.nightly = true
    server.system.lastBackupAt = '2026-11-09T02:00:00.000000Z'
    await mount()
    const last = await within(backups()).findByTestId('last-backup')
    expect(last.textContent).toMatch(/2026|Nov/u)
    expect(within(backups()).queryByText(/The last try failed/u)).toBeNull()
    cleanup()
    server.system.backupFailed = true
    await mount()
    expect(await within(backups()).findByText(/The last try failed/u)).toBeTruthy()
  })

  it('says when the switch could not be changed, and leaves it as it was', async () => {
    await mount()
    await waitFor(() => expect(within(backups()).getByRole('switch', { name: 'Keep a nightly copy' }).hasAttribute('disabled')).toBe(false))
    server.system.failNext.set('setNightlyBackups', new SystemBackendError('network'))
    await press('Keep a nightly copy', backups(), 'switch')
    expect((await within(backups()).findByRole('alert')).textContent).toContain("openHammy can't be reached")
    expect(within(backups()).getByRole('switch', { name: 'Keep a nightly copy' }).getAttribute('aria-checked')).toBe('false')
  })

  it('hands the server’s zip over as a download', async () => {
    server.system.zip = new Uint8Array([0x50, 0x4b, 3, 4, 9])
    await mount()
    await press('Download', backups())
    await waitFor(() => expect(server.downloads).toHaveLength(1))
    const [download] = server.downloads
    expect(download?.filename).toBe('openhammy-export-2026-11-09.zip')
    expect([...(download?.bytes ?? [])]).toEqual([0x50, 0x4b, 3, 4, 9])
    expect(download?.type).toBe('application/zip')
    expect(await within(backups()).findByText('Saved openhammy-export-2026-11-09.zip to your downloads.')).toBeTruthy()
  })

  it('shows that it is preparing while the zip is made, and says when it could not be made', async () => {
    let release = (): void => undefined
    server.system.holdDownload = new Promise((resolve) => {
      release = resolve
    })
    await mount()
    await press('Download', backups())
    expect(within(backups()).getByRole('button', { name: 'Preparing…' }).hasAttribute('disabled')).toBe(true)
    await act(async () => {
      release()
    })
    await waitFor(() => expect(server.downloads).toHaveLength(1))
    server.system.failNext.set('downloadEverything', new SystemBackendError('server_error'))
    await press('Download', backups())
    expect((await within(backups()).findByRole('alert')).textContent).toContain("That didn't work (server_error)")
    expect(server.downloads).toHaveLength(1)
  })

  it('has no Export row in the Household card any more, and links to how to restore', async () => {
    await mount()
    expect(within(card('Household')).queryByText('Export my data')).toBeNull()
    const link = within(backups()).getByRole('link', { name: 'How to restore a backup' })
    expect(link.getAttribute('href')).toBe(HOW_TO_RESTORE_URL)
    expect(link.getAttribute('rel')).toContain('noopener')
  })
})

describe('the AI connection', () => {
  const ai = (): HTMLElement => screen.getByRole('region', { name: 'AI connection' })
  const clipboard = navigator.clipboard
  afterEach(() => {
    Object.defineProperty(navigator, 'clipboard', { value: clipboard, configurable: true })
  })

  it('says what it is, with no tokens at first, and links to how to connect', async () => {
    await mount()
    expect(await within(ai()).findByText('No tokens yet')).toBeTruthy()
    expect(within(ai()).getByText(/add workouts, plan entries and collections for any rider in the household\. It can change or remove only what it added itself/u)).toBeTruthy()
    expect(within(ai()).getByText(/openHammy never calls an AI itself\./u)).toBeTruthy()
    const link = within(ai()).getByRole('link', { name: 'How to connect an AI' })
    expect(link.getAttribute('href')).toBe(HOW_TO_CONNECT_AI_URL)
    expect(link.getAttribute('rel')).toContain('noopener')
  })

  it('makes a token, shows its secret once and lists it', async () => {
    const copied: string[] = []
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: (text: string) => Promise.resolve(void copied.push(text)) }, configurable: true })
    await mount({ riders: [anna, ben] })
    await within(ai()).findByText('No tokens yet')
    await press('Make a token', ai())
    expect(within(dialog()).getByRole('button', { name: 'Make token' }).hasAttribute('disabled')).toBe(true)
    type('Name', '  Claude Code on my MacBook ')
    await press('Make token', dialog())

    const secret = (await within(dialog()).findByLabelText('Access token')) as HTMLInputElement
    expect(secret.value).toBe(server.system.nextSecret)
    expect(secret.readOnly).toBe(true)
    expect(within(dialog()).getByText(/shown once/u)).toBeTruthy()
    expect(within(dialog()).getByText(`${window.location.origin}/mcp`)).toBeTruthy()
    await press('Copy', dialog())
    expect(copied).toEqual([server.system.nextSecret])
    expect(server.system.calls).toContain('createAccessToken Claude Code on my MacBook')

    await press('Done', dialog())
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(await within(ai()).findByText('Claude Code on my MacBook')).toBeTruthy()
    expect(within(ai()).getByText('Never used.')).toBeTruthy()
    // The secret is not on the page any more, and the list never had it.
    expect(document.body.textContent).not.toContain(server.system.nextSecret)
  })

  async function makeToken(): Promise<HTMLElement> {
    await mount()
    await within(ai()).findByText('No tokens yet')
    await press('Make a token', ai())
    type('Name', 'Claude Code on my MacBook')
    await press('Make token', dialog())
    await within(dialog()).findByLabelText('Access token')
    return dialog()
  }

  it('says what a token can do: read, and add workouts, plan entries and collections, nothing else', async () => {
    const sheet = await makeToken()
    expect(within(sheet).getByText(/add workouts, plan entries and collections for them, change or remove what it added itself, and suggest an FTP/u)).toBeTruthy()
  })

  it('offers "Set up in…" for seven apps, and shows the chosen one with the address and token written in', async () => {
    const copied: string[] = []
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: (text: string) => Promise.resolve(void copied.push(text)) }, configurable: true })
    const sheet = await makeToken()
    const group = within(sheet).getByRole('group', { name: 'Set up in…' })
    expect(within(group).getAllByRole('button').map((button) => button.textContent)).toEqual(['Claude Code', 'Codex', 'Cursor', 'VS Code', 'Kimi Code', 'LM Studio', 'Claude Desktop'])
    expect(within(sheet).queryByRole('button', { name: /^Copy .*setup/u })).toBeNull()

    await press('Cursor', sheet)
    const address = `${window.location.origin}/mcp`
    const text = within(sheet).getByLabelText('Cursor setup').textContent ?? ''
    expect(text).toContain(`"url": "${address}"`)
    expect(text).toContain(`"Authorization": "Bearer ${server.system.nextSecret}"`)
    expect(within(sheet).getByText(/Add to ~\/\.cursor\/mcp\.json/u)).toBeTruthy()
    expect(within(group).getByRole('button', { name: 'Cursor' }).getAttribute('aria-pressed')).toBe('true')

    await press('Copy Cursor setup', sheet)
    expect(copied).toEqual([text])
    expect(within(sheet).getByRole('button', { name: 'Copy Cursor setup' }).textContent).toBe('Copied')
    // The token's own Copy button still copies the token.
    await press('Copy', sheet)
    expect(copied[1]).toBe(server.system.nextSecret)
  })

  it('shows both parts of an app that needs two, each with its own copy button', async () => {
    const sheet = await makeToken()
    await press('Codex', sheet)
    expect(within(sheet).getByLabelText('~/.codex/config.toml').textContent).toContain('bearer_token_env_var = "OPENHAMMY_TOKEN"')
    expect(within(sheet).getByLabelText('Where you start Codex').textContent).toBe(`export OPENHAMMY_TOKEN=${server.system.nextSecret}`)
    expect(within(sheet).getAllByRole('button', { name: /^Copy / }).length).toBeGreaterThanOrEqual(2)
    await press('Claude Code', sheet)
    expect(within(sheet).getByLabelText('Claude Code setup').textContent).toContain(`claude mcp add --transport http openhammy ${window.location.origin}/mcp`)
    expect(within(sheet).queryByLabelText('~/.codex/config.toml')).toBeNull()
  })

  it('offers the Tailscale address the server knows too, and writes the one chosen', async () => {
    server.system.addresses = { local: 'http://127.0.0.1:8080/mcp', remote: ['https://openhammy.example.ts.net/mcp'] }
    const sheet = await makeToken()
    const choice = within(sheet).getByRole('group', { name: 'Address' })
    const radios = within(choice).getAllByRole('radio') as HTMLInputElement[]
    expect(radios.map((radio) => radio.parentElement?.textContent)).toEqual([
      `AI app on the computer that runs openHammy${window.location.origin}/mcp`,
      'AI app on another computerhttps://openhammy.example.ts.net/mcp',
    ])
    expect(radios[0]!.checked).toBe(true)
    await press('Claude Code', sheet)
    expect(within(sheet).getByLabelText('Claude Code setup').textContent).toContain(`${window.location.origin}/mcp`)
    await act(async () => {
      fireEvent.click(radios[1]!)
    })
    const text = within(sheet).getByLabelText('Claude Code setup').textContent ?? ''
    expect(text).toContain('https://openhammy.example.ts.net/mcp')
    expect(text).not.toContain(`${window.location.origin}/mcp`)
  })

  it('falls back to this page’s address when the server cannot say which others it knows', async () => {
    server.system.failNext.set('mcpAddresses', new SystemBackendError('network'))
    const sheet = await makeToken()
    expect(within(sheet).queryByRole('group', { name: 'Address' })).toBeNull()
    expect(within(sheet).getByText(`${window.location.origin}/mcp`)).toBeTruthy()
    await press('LM Studio', sheet)
    expect(within(sheet).getByLabelText('LM Studio setup').textContent).toContain(`"url": "${window.location.origin}/mcp"`)
  })

  it('selects the text when the browser will not let the page copy', async () => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('denied')) }, configurable: true })
    const sheet = await makeToken()
    await press('Kimi Code', sheet)
    await press('Copy Kimi Code setup', sheet)
    expect(within(sheet).getAllByRole('status').some((status) => /Selected/u.test(status.textContent ?? ''))).toBe(true)
  })

  it('says why a token could not be made, and keeps the form', async () => {
    await mount()
    await within(ai()).findByText('No tokens yet')
    await press('Make a token', ai())
    type('Name', 'One too many')
    server.system.failNext.set('createAccessToken', new SystemBackendError('too_many_tokens'))
    await press('Make token', dialog())
    expect((await within(dialog()).findByRole('alert')).textContent).toContain('20 access tokens already')
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('One too many')
  })

  it('shows when a token was last used and what it asked for', async () => {
    server.system.tokens = [{ id: 't1', name: 'Codex', createdAt: '2026-11-01T09:00:00.000000Z', lastUsedAt: '2026-11-09T08:30:00.000000Z' }]
    server.system.callsByToken.set('t1', [
      { at: '2026-11-09T08:31:00.000000Z', tool: 'create_workout', riderId: 'rider-a', outcome: 'ok', detail: 'Workout “Sweet spot”' },
      { at: '2026-11-09T08:30:00.000000Z', tool: 'get_ride', riderId: 'rider-a', outcome: 'ok' },
      { at: '2026-11-09T08:29:00.000000Z', tool: 'get_plan', riderId: 'rider-b', outcome: 'error' },
    ])
    await mount({ riders: [anna, ben] })
    expect(await within(ai()).findByText('Codex')).toBeTruthy()
    expect(within(ai()).queryByText(/Never used/u)).toBeNull()
    expect(within(ai()).getByText(/^Last used/u)).toBeTruthy()
    await press('What Codex asked for', ai())
    const calls = await within(dialog()).findByRole('list', { name: 'Recent calls' })
    const items = within(calls).getAllByRole('listitem')
    expect(items).toHaveLength(3)
    expect(items[0]!.textContent).toContain('create_workout')
    expect(items[0]!.textContent).toContain('Made: Workout “Sweet spot”')
    expect(items[1]!.textContent).toContain('get_ride')
    expect(items[1]!.textContent).toContain('Anna')
    expect(items[1]!.textContent).not.toContain('Made:')
    expect(items[2]!.textContent).toContain('get_plan')
    expect(items[2]!.textContent).toContain('refused')
  })

  describe('changes by AI', () => {
    const change = (id: number, summary: string, state: 'available' | 'undone' | 'changed' = 'available') =>
      ({ id, at: `2026-11-09T08:3${id}:00.000000Z`, tool: 'update_workout', riderId: 'rider-a', kind: 'workout', action: 'update', summary, state }) as const

    async function open(): Promise<HTMLElement> {
      server.system.tokens = [{ id: 't1', name: 'Codex', createdAt: '2026-11-01T09:00:00.000000Z', lastUsedAt: '2026-11-09T08:30:00.000000Z' }]
      await mount({ riders: [anna, ben] })
      await within(ai()).findByText('Codex')
      await press('What Codex asked for', ai())
      return dialog()
    }

    it('lists what the AI changed in what it added, newest first, with an Undo for each that can be undone', async () => {
      server.system.changesByToken.set('t1', [change(3, 'Moved “Tempo” from 2026-11-12 to 2026-11-14'), change(2, 'Deleted workout “Old”', 'undone'), change(1, 'Changed workout “Sweet spot”', 'changed')])
      const sheet = await open()
      const list = await within(sheet).findByRole('list', { name: 'Changes by AI' })
      const items = within(list).getAllByRole('listitem')
      expect(items.map((item) => item.querySelector('b')?.textContent)).toEqual(['Moved “Tempo” from 2026-11-12 to 2026-11-14', 'Deleted workout “Old”', 'Changed workout “Sweet spot”'])
      expect(items[0]!.textContent).toContain('Anna')
      expect(items[1]!.textContent).toContain('undone')
      expect(items[2]!.textContent).toContain('changed since')
      expect(within(list).getAllByRole('button').map((button) => button.getAttribute('aria-label'))).toEqual(['Undo: Moved “Tempo” from 2026-11-12 to 2026-11-14'])
      expect(within(sheet).getByText(/never what you made/u)).toBeTruthy()
    })

    it('undoes a change in one tap and shows it as undone', async () => {
      server.system.changesByToken.set('t1', [change(1, 'Changed workout “Sweet spot”')])
      const sheet = await open()
      await press('Undo: Changed workout “Sweet spot”', sheet)
      await waitFor(() => expect(server.system.calls).toContain('undoAccessTokenChange t1 1'))
      expect(await within(sheet).findByText(/· undone/u)).toBeTruthy()
      expect(within(sheet).queryByRole('button', { name: /^Undo/u })).toBeNull()
    })

    it('says why a change could not be undone, and keeps it listed', async () => {
      server.system.changesByToken.set('t1', [change(1, 'Changed workout “Sweet spot”')])
      const sheet = await open()
      await within(sheet).findByRole('list', { name: 'Changes by AI' })
      server.system.failNext.set('undoAccessTokenChange', new SystemBackendError('changed_since'))
      await press('Undo: Changed workout “Sweet spot”', sheet)
      expect((await within(sheet).findByRole('alert')).textContent).toContain('changed after the AI changed it')
      expect(within(sheet).getByRole('button', { name: 'Undo: Changed workout “Sweet spot”' })).toBeTruthy()
    })

    it('says so when the AI has changed nothing', async () => {
      const sheet = await open()
      expect(await within(sheet).findByText(/It has not changed or removed anything it added/u)).toBeTruthy()
    })
  })

  it('says when a token has never been used', async () => {
    server.system.tokens = [{ id: 't1', name: 'Codex', createdAt: '2026-11-01T09:00:00.000000Z', lastUsedAt: null }]
    await mount()
    await within(ai()).findByText('Codex')
    await press('What Codex asked for', ai())
    expect(await within(dialog()).findByText(/No AI app has used this token/u)).toBeTruthy()
  })

  it('revokes a token after asking, and keeps it when the answer is cancel', async () => {
    server.system.tokens = [{ id: 't1', name: 'Codex', createdAt: '2026-11-01T09:00:00.000000Z', lastUsedAt: null }]
    await mount()
    await within(ai()).findByText('Codex')
    await press('Revoke Codex', ai())
    expect(screen.getByRole('alertdialog').textContent).toContain('stops working at once')
    await press('Cancel', screen.getByRole('alertdialog'))
    expect(server.system.tokens).toHaveLength(1)
    await press('Revoke Codex', ai())
    await press('Revoke', screen.getByRole('alertdialog'))
    await waitFor(() => expect(server.system.tokens).toHaveLength(0))
    expect(server.system.calls).toContain('revokeAccessToken t1')
    expect(await within(ai()).findByText('No tokens yet')).toBeTruthy()
  })
})

describe('updates', () => {
  const updates = (): HTMLElement => screen.getByRole('region', { name: 'Updates' })

  it('says the running version is the newest when nothing newer has been seen', async () => {
    await mount()
    expect(await within(updates()).findByText('openHammy 1.2.0')).toBeTruthy()
    expect(within(updates()).getByText('Not checked yet.')).toBeTruthy()
    expect(within(updates()).queryByText(/is available/u)).toBeNull()
  })

  it('shows the notice with its two links when a newer version is available', async () => {
    server.system.latestVersion = '1.3.0'
    await mount()
    expect(await within(updates()).findByText('openHammy 1.3.0 is available.')).toBeTruthy()
    const whatsNew = within(updates()).getByRole('link', { name: 'What’s new' })
    expect(whatsNew.getAttribute('href')).toBe('https://github.com/openhammy/openHammy/releases/tag/v1.3.0')
    const how = within(updates()).getByRole('link', { name: 'How to update' })
    expect(how.getAttribute('href')).toBe(HOW_TO_UPDATE_URL)
    for (const link of [whatsNew, how]) {
      expect(link.getAttribute('target')).toBe('_blank')
      expect(link.getAttribute('rel')).toBe('noopener noreferrer')
    }
  })

  it('turns the daily check off and on on the server', async () => {
    await mount()
    await waitFor(() => expect(within(updates()).getByRole('switch', { name: 'Check for updates' }).hasAttribute('disabled')).toBe(false))
    expect(within(updates()).getByRole('switch', { name: 'Check for updates' }).getAttribute('aria-checked')).toBe('true')
    await press('Check for updates', updates(), 'switch')
    await waitFor(() => expect(within(updates()).getByRole('switch', { name: 'Check for updates' }).getAttribute('aria-checked')).toBe('false'))
    expect(server.system.calls).toContain('setUpdateCheck false')
    expect(within(updates()).getByText('Update checks are off.')).toBeTruthy()
    await press('Check for updates', updates(), 'switch')
    await waitFor(() => expect(within(updates()).getByRole('switch', { name: 'Check for updates' }).getAttribute('aria-checked')).toBe('true'))
  })

  it('says what the check sends, and that the browser itself never asks', async () => {
    await mount()
    expect(within(updates()).getByText(/Nothing about you or your rides is sent/u)).toBeTruthy()
  })
})

describe('this device', () => {
  const device = (): HTMLElement => screen.getByRole('region', { name: 'This device' })
  const awake = () => within(device()).getByRole('switch', { name: 'Keep screen awake' })

  beforeEach(() => {
    localStorage.clear()
  })

  it('keeps the screen awake unless it is turned off, and says the ride always does', async () => {
    await mount()
    expect(awake().getAttribute('aria-checked')).toBe('true')
    expect(within(device()).getByText('The ride screen always stays awake.')).toBeTruthy()
    await pressSwitch('Keep screen awake')
    expect(awake().getAttribute('aria-checked')).toBe('false')
    expect(localStorage.getItem('openhammy.keepScreenAwake')).toBe('off')
    await pressSwitch('Keep screen awake')
    expect(awake().getAttribute('aria-checked')).toBe('true')
    expect(localStorage.getItem('openhammy.keepScreenAwake')).toBe('on')
  })

  it('remembers the choice on this device, and asks the browser for the screen only while it is on', async () => {
    const requests: string[] = []
    const releases: string[] = []
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: {
        request: async (type: string) => {
          requests.push(type)
          return { released: false, release: async () => void releases.push(type), addEventListener: () => undefined }
        },
      },
    })
    try {
      await mount()
      await waitFor(() => expect(requests).toEqual(['screen']))
      await pressSwitch('Keep screen awake')
      await waitFor(() => expect(releases).toEqual(['screen']))
      expect(requests).toHaveLength(1)
      cleanup()
      await mount()
      expect(awake().getAttribute('aria-checked')).toBe('false')
      expect(requests).toHaveLength(1)
    } finally {
      Reflect.deleteProperty(navigator, 'wakeLock')
    }
  })
})

describe('about openHammy', () => {
  const about = (): HTMLElement => screen.getByRole('region', { name: 'About openHammy' })
  const legal = (): HTMLElement => screen.getByRole('region', { name: 'Legal and support' })

  it('says the version it runs, and has only the legal and support links: no privacy text, no open-source section', async () => {
    await mount()
    await waitFor(() => expect(within(about()).getByTestId('about-version').textContent).toBe('1.2.0'))
    for (const name of ['Licence', 'Source code', 'Support', 'Trademark']) expect(within(legal()).getByText(name)).toBeTruthy()
    expect(within(legal()).getByRole('link', { name: /GNU Affero General Public License/u }).getAttribute('href')).toBe('https://github.com/openhammy/openHammy/blob/main/LICENSE')
    for (const link of within(legal()).getAllByRole('link').filter((link) => !/^Licences/u.test(link.textContent ?? ''))) {
      expect(link.getAttribute('target')).toBe('_blank')
      expect(link.getAttribute('rel')).toBe('noopener noreferrer')
    }
    expect(screen.queryByRole('region', { name: /privacy/iu })).toBeNull()
    expect(screen.queryByRole('region', { name: /open.?source software/iu })).toBeNull()
    expect(screen.queryByTestId('licences')).toBeNull()
  })

  it('opens the licences of the libraries it is built with under About, each with its licence text, and hides them again, in place', async () => {
    await mount()
    // Down at About, opening and hiding the list keeps the page where it is.
    Object.defineProperty(window, 'scrollY', { value: 900, configurable: true })
    const scrolls = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    try {
      await press(/^Licences/u, legal(), 'link')
      expect(window.location.pathname).toBe('/profile/settings/about/licences')
      await screen.findByTestId('licences')
      await press(/^Licences/u, legal(), 'link')
      expect(window.location.pathname).toBe('/profile/settings/about')
      expect(scrolls).not.toHaveBeenCalled()
    } finally {
      scrolls.mockRestore()
      Reflect.deleteProperty(window, 'scrollY')
    }
    await press(/^Licences/u, legal(), 'link')
    expect(screen.getByRole('region', { name: 'FTP and zones' })).toBeTruthy()
    const list = await screen.findByTestId('licences')
    expect(screen.getByRole('region', { name: 'Licences' }).contains(list)).toBe(true)
    for (const name of ['react', 'react-dom', 'hono', 'better-sqlite3']) expect(within(list).getByText(name)).toBeTruthy()
    // Development tools are not what runs.
    expect(within(list).queryByText('vite')).toBeNull()
    expect(within(list).getAllByText(/^[\d.]+ · MIT$/u).length).toBeGreaterThan(3)
    const react = within(list).getByText('react').closest('details')!
    expect(react.querySelector('pre')?.textContent).toContain('Permission is hereby granted')
    await press(/^Licences/u, legal(), 'link')
    expect(window.location.pathname).toBe('/profile/settings/about')
    expect(screen.queryByTestId('licences')).toBeNull()
  })
})

describe('the paid-Hammy line', () => {
  it('is one line with one link, to the address set for Settings', async () => {
    await mount()
    const link = screen.getByRole('link', { name: 'Hammy does it all for you' })
    expect(link.getAttribute('href')).toBe(HAMMY_LINK_SETTINGS)
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.getAttribute('rel')).toBe('noopener noreferrer')
    expect(link.parentElement?.textContent).toBe('Don’t want to self-host? Hammy does it all for you')
  })
})

describe('privacy', () => {
  it('has no analytics switch: openHammy shares nothing', async () => {
    await mount()
    expect(screen.queryByRole('switch', { name: 'Share usage data' })).toBeNull()
    expect(screen.queryByRole('region', { name: 'Privacy' })).toBeNull()
  })
})
