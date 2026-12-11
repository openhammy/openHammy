import type { Browser, BrowserContext, BrowserContextOptions, Locator, Page } from 'playwright-core'
import type { FakeHeartRateStrap, FakeTrainer } from '@openhammy/ride/fakeBluetooth'
import type { BluetoothBridge } from './fakeBluetooth'
import { fakeBluetoothInitScript } from './fakeBluetooth'
import type { RunningServer } from './server'
import { expect } from 'vitest'
import { type Problems, waitForWrites, watchForProblems } from './watch'

// What the ride tests share: a household with an FTP, a very short workout planned for today, and a room
// with a scripted trainer and heart rate strap (the ride package's fake navigator.bluetooth, installed
// before the page starts), driven from the test through `page.evaluate`.

export const PASSWORD = 'a household password'
export const RIDER = 'Anna'
export const WORKOUT = 'Short Spin'

/** A workout of three steps and 70 seconds: 20 s at 50% of FTP, 30 s at 70%, 20 s at 50%. */
const shortWorkout = {
  schemaVersion: 1,
  structure: {
    steps: [
      { seconds: 20, target: 0.5, type: 'steady' },
      { seconds: 30, target: 0.7, type: 'steady' },
      { seconds: 20, target: 0.5, type: 'steady' },
    ],
    targetMode: 'relative',
    tolerance: 0.05,
  },
}

type Session = Awaited<ReturnType<BrowserContext['storageState']>>

/** A household with one rider, an FTP of 250 W (unless `ftp` is false) and the short workout in the Library and planned for today. */
export async function seedRidingHousehold(browser: Browser, server: RunningServer, options: { ftp?: boolean } = {}): Promise<Session> {
  const context = await browser.newContext({ baseURL: server.origin, viewport: { width: 1280, height: 900 } })
  const problems = await watchForProblems(context, server.origin)
  const page = await context.newPage()
  await page.goto('/')
  await page.getByLabel('Household password', { exact: true }).fill(PASSWORD)
  await page.getByLabel('Type it again').fill(PASSWORD)
  await page.getByRole('button', { name: 'Create password' }).click()
  await page.getByLabel('Name').fill(RIDER)
  await page.getByRole('button', { name: 'Start riding' }).click()
  await page.getByRole('heading', { level: 1, name: new RegExp(`, ${RIDER}$`, 'u') }).waitFor()

  if (options.ftp !== false) {
    const sections = page.getByRole('navigation', { name: 'Sections' })
    await sections.getByRole('link', { name: 'Profile', exact: true }).click()
    await page.getByLabel('Enter measured FTP').fill('250')
    await page.getByRole('button', { name: 'Save FTP' }).click()
    await page.getByTestId('current-ftp').getByText('250 W').waitFor()
    await waitForWrites(problems)
  }

  // The workout and its plan entry are made the way the app's own client writes them.
  await page.evaluate(
    async ({ name, document }) => {
      const send = async (path: string, body: unknown): Promise<void> => {
        const response = await fetch(path, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
        if (!response.ok) throw new Error(`${path}: ${response.status}`)
      }
      const profiles = (await (await fetch('/api/profiles')).json()) as { profiles: { id: string }[] }
      const profile = profiles.profiles[0]!.id
      const id = crypto.randomUUID()
      const day = new Date().toLocaleDateString('en-CA')
      const detail = 'A very short ride for testing.'
      await send(`/api/profiles/${profile}/workouts/${id}`, { base_revision: 0, name, focus: 'Endurance', detail, document })
      await send(`/api/profiles/${profile}/plan-entries/${crypto.randomUUID()}`, {
        base_revision: 0,
        day,
        workout_source: 'mine',
        workout_id: id,
        name,
        focus: 'Endurance',
        detail,
        document,
        ride_id: null,
      })
    },
    { name: WORKOUT, document: shortWorkout },
  )
  const session = await context.storageState()
  await context.close()
  if (problems.list.length > 0) throw new Error(`The household could not be made: ${problems.list.join('; ')}`)
  return session
}

/** Plans the short workout again under `name`, `daysAhead` days from today, the way the app's own client writes it. */
export async function planAhead(page: Page, name: string, daysAhead: number): Promise<void> {
  await page.evaluate(
    async ({ name, document, daysAhead }) => {
      const send = async (path: string, body: unknown): Promise<void> => {
        const response = await fetch(path, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
        // Reading the answer to its end finishes the request, so going to another page right after doesn't abort it.
        await response.text()
        if (!response.ok) throw new Error(`${path}: ${response.status}`)
      }
      const profiles = (await (await fetch('/api/profiles')).json()) as { profiles: { id: string }[] }
      const profile = profiles.profiles[0]!.id
      const id = crypto.randomUUID()
      const date = new Date()
      date.setDate(date.getDate() + daysAhead)
      const detail = 'A very short ride for testing.'
      await send(`/api/profiles/${profile}/workouts/${id}`, { base_revision: 0, name, focus: 'Endurance', detail, document })
      await send(`/api/profiles/${profile}/plan-entries/${crypto.randomUUID()}`, {
        base_revision: 0,
        day: date.toLocaleDateString('en-CA'),
        workout_source: 'mine',
        workout_id: id,
        name,
        focus: 'Endurance',
        detail,
        document,
        ride_id: null,
      })
    },
    { name, document: shortWorkout, daysAhead },
  )
}

/** A context with the fake Bluetooth in the page and the household signed in. */
export async function newRidingContext(browser: Browser, server: RunningServer, session: Session, options: BrowserContextOptions = {}): Promise<BrowserContext> {
  const context = await browser.newContext({ ...options, baseURL: server.origin, storageState: session })
  await context.addInitScript({ content: await fakeBluetoothInitScript() })
  return context
}

/** Opens Today and waits for it: on a phone its heading is the planned workout's, in the hero; everywhere else the rider's greeting. */
export async function openToday(page: Page): Promise<void> {
  await page.goto('/')
  const greeting = page.getByRole('heading', { level: 1, name: new RegExp(`, ${RIDER}$`, 'u') })
  const hero = page.getByTestId('today-planned').getByRole('heading', { level: 1, name: WORKOUT, exact: true })
  await greeting.or(hero).first().waitFor()
  await page.getByTestId('today-planned').waitFor()
}

/**
 * Plans another Short Spin for today and opens Today on it. A ride of a planned workout links its entry
 * and makes it Done, so each ride after a household's first needs an entry of its own.
 */
export async function planAndOpenToday(page: Page): Promise<void> {
  await page.goto('/')
  await planAhead(page, WORKOUT, 0)
  await openToday(page)
}

/** Puts a trainer and a heart rate strap in the room; both stream, and the rider is not pedalling yet. */
export async function fillRoom(page: Page): Promise<void> {
  await page.evaluate(() => {
    const bridge = (globalThis as unknown as { openhammyBluetooth: BluetoothBridge & { trainer?: FakeTrainer; strap?: FakeHeartRateStrap } }).openhammyBluetooth
    bridge.trainer = bridge.fake.addTrainer({ connectSeconds: 0.05 })
    bridge.strap = bridge.fake.addHeartRateStrap({ connectSeconds: 0.05 })
    // The scripted trainer pedals by default; the rider sits still until a test calls `pedal`.
    bridge.trainer.mode = 'coast'
    bridge.trainer.startStreaming(0.25)
    bridge.strap.startStreaming(0.5)
  })
}

/** What the rider does: coast (0 W), stall (30 W) or pedal (180 W). */
export async function pedal(page: Page, mode: 'coast' | 'stall' | 'pedal'): Promise<void> {
  await page.evaluate((next) => {
    const bridge = (globalThis as unknown as { openhammyBluetooth: { trainer: FakeTrainer } }).openhammyBluetooth
    bridge.trainer.mode = next
  }, mode)
}

/** The target watts the trainer was asked to hold, in order. */
export async function targetWrites(page: Page): Promise<number[]> {
  return page.evaluate(() => (globalThis as unknown as { openhammyBluetooth: { trainer: FakeTrainer } }).openhammyBluetooth.trainer.targetWrites)
}

/** The trainer's link drops, as when it sleeps or the rider walks out of range. */
export async function dropTrainer(page: Page): Promise<void> {
  await page.evaluate(() => (globalThis as unknown as { openhammyBluetooth: { trainer: FakeTrainer } }).openhammyBluetooth.trainer.dropout())
}

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')

/** Waits until `locator` contains `text` (a screen changes as the ride goes on, so it is waited for, not read once). */
export async function shows(locator: Locator, text: string | RegExp, timeout = 8_000): Promise<void> {
  await locator.filter({ hasText: text }).waitFor({ timeout })
}

/** Waits until `locator`'s text is exactly `text`. */
export async function showsExactly(locator: Locator, text: string, timeout = 8_000): Promise<void> {
  await locator.filter({ hasText: new RegExp(`^\\s*${escaped(text)}\\s*$`, 'u') }).waitFor({ timeout })
}

/** Opens Preflight from Today's planned card, pairs the trainer and the strap, and starts the workout. */
export async function pairAndStart(page: Page): Promise<void> {
  await page.getByTestId('today-ride').click()
  const preflight = page.getByRole('dialog', { name: 'Ready to ride?' })
  await preflight.waitFor()
  await shows(preflight.getByTestId('preflight-verdict'), 'Can’t start yet')
  expect(await preflight.getByRole('button', { name: 'Start workout' }).isDisabled()).toBe(true)
  await preflight.getByRole('button', { name: 'Pair trainer' }).click()
  await shows(preflight.getByTestId('preflight-trainer'), 'connected · ERG ready')
  await preflight.getByRole('button', { name: 'Pair heart rate strap' }).click()
  await shows(preflight.getByTestId('preflight-heart-rate'), 'Scripted strap')
  await shows(preflight.getByTestId('preflight-verdict'), 'Ready')
  await preflight.getByRole('button', { name: 'Start workout' }).click()
  await page.getByTestId('ride-screen').waitFor()
}

/**
 * Rides a few seconds of the workout and ends it there: the ride is saved as it stands (an early
 * ending) and Completion shows it. Leaves Completion open. `whileRiding` runs once the ride screen is on.
 */
export async function rideAFewSeconds(page: Page, seconds = 6, whileRiding?: () => Promise<void>): Promise<void> {
  await fillRoom(page)
  await pairAndStart(page)
  const ride = page.getByTestId('ride-screen')
  await whileRiding?.()
  await pedal(page, 'pedal')
  await shows(ride.getByTestId('ride-state'), 'ERG on', 15_000)
  await page.waitForTimeout(seconds * 1000)
  await ride.getByTestId('ride-end').click()
  await page.getByRole('dialog', { name: 'End the ride?' }).getByRole('button', { name: 'End and save' }).click()
  await page.getByTestId('completion-screen').waitFor()
}

/** How many finished rides this browser still has to upload (the outbox in IndexedDB). */
export async function ridesWaitingToUpload(page: Page): Promise<number> {
  return page.evaluate(async () => {
    // Opening a database that does not exist would create an empty one the app could not use.
    if (!(await indexedDB.databases()).some((database) => database.name === 'openhammy-outbox')) return 0
    return new Promise<number>((resolve, reject) => {
      const opening = indexedDB.open('openhammy-outbox')
      opening.onerror = () => reject(new Error('could not open the outbox'))
      opening.onsuccess = () => {
        const database = opening.result
        const names = database.transaction('files').objectStore('files').getAllKeys()
        names.onsuccess = () => {
          database.close()
          resolve(names.result.filter((name) => String(name).endsWith('.upload')).length)
        }
      }
    })
  })
}

/** Waits until the browser has uploaded every finished ride and the server has answered every write. */
export async function settleUploads(page: Page, problems: Problems): Promise<void> {
  // The ride is kept a moment after it ends; look twice, apart, so "nothing yet" is not taken for "all done".
  await page.waitForTimeout(500)
  await expect.poll(() => ridesWaitingToUpload(page), { message: 'rides are still waiting to upload', timeout: 20_000 }).toBe(0)
  await waitForWrites(problems)
}
