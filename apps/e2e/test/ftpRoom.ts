import type { Browser, BrowserContext, Page } from 'playwright-core'
import { PASSWORD, RIDER, fillRoom, pedal, shows } from './rideRoom'
import type { RunningServer } from './server'
import { waitForWrites, watchForProblems } from './watch'

// What the FTP test tests share: a household whose rider has not entered an FTP, the Ramp Test opened
// from the Library, and a short ride of it ended early, so there is a result to answer.

type Session = Awaited<ReturnType<BrowserContext['storageState']>>

/** A household with one rider and no FTP, as a new rider's is. */
export async function seedHouseholdWithoutFtp(browser: Browser, server: RunningServer): Promise<Session> {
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
  await waitForWrites(problems)
  const session = await context.storageState({ indexedDB: true })
  await context.close()
  if (problems.list.length > 0) throw new Error(`The household could not be made: ${problems.list.join('; ')}`)
  return session
}

/** The Library's Ramp Test (the classic one, with fixed watts), opened and ready to ride. The app is open on any section. */
export async function openRampTest(page: Page): Promise<void> {
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'Library', exact: true }).click()
  await page.getByRole('heading', { level: 1, name: 'Library' }).waitFor()
  await page.getByRole('button', { name: 'Focus: All' }).click()
  await page.getByRole('menu', { name: 'Focus' }).getByRole('menuitemradio', { name: 'Tests' }).click()
  // On a computer a click picks the row for the inspector, and a second one opens the workout's page.
  await page.getByRole('main').getByRole('link', { name: /^Ramp Test(?! \(FTP)/u }).first().dblclick()
  await page.getByRole('heading', { level: 2, name: 'Ramp Test' }).waitFor()
}

/** From the workout's page to the ride: Preflight says no FTP is needed, the trainer is paired, and the ride starts. */
export async function startRamp(page: Page, look?: (name: string) => Promise<void>): Promise<void> {
  // The room is filled on the page that is open: a new page load would empty it.
  await fillRoom(page)
  await page.getByTestId('ride-button').click()
  const preflight = page.getByRole('dialog', { name: 'Ready to ride?' })
  await preflight.waitFor()
  await shows(preflight, 'No FTP needed')
  await look?.('preflight')
  await preflight.getByRole('button', { name: 'Pair trainer' }).click()
  await shows(preflight.getByTestId('preflight-trainer'), 'connected · ERG ready')
  await shows(preflight.getByTestId('preflight-verdict'), /^Ready/u)
  await preflight.getByRole('button', { name: 'Start Workout' }).click()
  await page.getByTestId('ride-screen').waitFor()
}

/**
 * Pedals at 180 W for just over a minute of ride time and ends the ride: one full minute of recorded
 * power, so the Ramp Test suggests 75% of it, 135 W. The clock is the real one.
 */
export async function rideAMinuteAndEnd(page: Page): Promise<void> {
  const ride = page.getByTestId('ride-screen')
  await pedal(page, 'pedal')
  await shows(ride.getByTestId('ride-state'), 'ERG on', 15_000)
  // Samples are 1 Hz from the first stroke; 66 s of them hold one full minute with room to spare.
  await page.waitForTimeout(66_000)
  await ride.getByTestId('ride-end').click()
  await page.getByRole('dialog', { name: 'End the ride?' }).getByRole('button', { name: 'End and save' }).click()
  await page.getByTestId('completion-screen').waitFor()
}
