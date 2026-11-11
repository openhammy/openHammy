import { type Browser, chromium } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { devices } from './devices'
import { openRampTest, rideAMinuteAndEnd, seedHouseholdWithoutFtp, startRamp } from './ftpRoom'
import { type RunningServer, startBuiltServer } from './server'
import { newRidingContext, shows } from './rideRoom'
import { waitForWrites, watchForProblems } from './watch'

// An FTP test ridden in Chrome over the ride package's fake trainer, by a rider who has no FTP: the Ramp
// Test from the Library (the one test that rides without an FTP), a minute of power, End and save, and
// the result on Completion with Accept and Dismiss. Done waits for the answer; accepting adds the dated
// FTP; the answer is the account's, so a second device sees it and the suggestion
// does not come back. The clock is the real one: the ride is a bit over a minute.

let server: RunningServer
let browser: Browser
let session: Awaited<ReturnType<typeof seedHouseholdWithoutFtp>>

beforeAll(async () => {
  server = await startBuiltServer()
  browser = await chromium.launch({ channel: process.env['E2E_BROWSER_CHANNEL'] ?? 'chrome' })
})

afterAll(async () => {
  await browser?.close()
  await server?.stop()
})

const desktop = { viewport: { width: 1280, height: 900 } }
const pixel = devices.find((device) => device.name === 'pixel')!.options

describe('riding an FTP test to a suggestion', () => {
  it('starts with a household whose rider has no FTP', async () => {
    session = await seedHouseholdWithoutFtp(browser, server)
  })

  it('rides the Ramp Test without an FTP, and accepts the suggestion on Completion', async () => {
    const context = await newRidingContext(browser, server, session, desktop)
    const problems = await watchForProblems(context, server.origin)
    const page = await context.newPage()
    await page.goto('/')
    await page.getByRole('heading', { level: 1, name: /, Anna$/u }).waitFor()
    await openRampTest(page)
    await startRamp(page)
    await rideAMinuteAndEnd(page)

    const completion = page.getByTestId('completion-screen')
    const card = completion.getByTestId('ftp-test-card')
    await shows(card, 'FTP test · Ramp Test')
    // 180 W held for the minute: 75% of it. No FTP was entered, so the ride has none and the card says so.
    await shows(card.getByTestId('ftp-test-suggestion'), '135')
    await shows(card, '75% of your best recorded minute, 180 W')
    await shows(card.getByTestId('ftp-test-now'), 'No FTP is entered yet.')
    await shows(completion.getByTestId('completion-if'), 'No FTP on this ride')

    // Done waits for the answer.
    expect(await completion.getByTestId('completion-done').isDisabled()).toBe(true)
    await page.keyboard.press('Escape')
    expect(await completion.isVisible()).toBe(true)

    await card.getByRole('button', { name: 'Use 135 W as my FTP' }).click()
    await shows(card.getByTestId('ftp-test-decided'), 'FTP set to 135 W from this ride')
    expect(await completion.getByTestId('completion-done').isDisabled()).toBe(false)
    await completion.getByTestId('completion-done').click()
    await completion.waitFor({ state: 'detached' })
    await waitForWrites(problems)

    // The FTP is in Profile, dated, and the account holds the answer.
    const sections = page.getByRole('navigation', { name: 'Sections' })
    await sections.getByRole('link', { name: 'Profile', exact: true }).click()
    await shows(page.getByTestId('current-ftp'), '135 W')
    expect(await page.getByTestId('ftp-pending-card').count()).toBe(0)
    // The answer is the account's: one decision for the ride, with the entry it made.
    const feed = await page.evaluate(async () => {
      const profiles = (await (await fetch('/api/profiles')).json()) as { profiles: { id: string }[] }
      const changes = (await (await fetch(`/api/profiles/${profiles.profiles[0]!.id}/changes?after=0`)).json()) as { changes: Record<string, unknown>[] }
      return changes.changes
    })
    const entries = feed.filter((change) => change['kind'] === 'ftp_entry')
    const decisions = feed.filter((change) => change['kind'] === 'ftp_test_decision')
    expect(entries.map((entry) => entry['watts'])).toEqual([135])
    expect(decisions).toHaveLength(1)
    expect(decisions[0]).toMatchObject({ choice: 'accepted', watts: 135, entry_id: entries[0]?.['id'] })
    // Closing the page while a pull is on the way would report that pull as failed.
    await page.waitForLoadState('networkidle')
    await context.close()
    expect(problems.list).toEqual([])
  })

  it('finds the answer after a reload and on a second device, and does not offer the result again', async () => {
    const context = await newRidingContext(browser, server, session, pixel)
    const problems = await watchForProblems(context, server.origin)
    const page = await context.newPage()
    await page.goto('/profile')
    // A phone's Profile is a list: the FTP is the value on its FTP and zones row.
    await shows(page.getByTestId('ftp-row-value'), '135 W')
    // The ride is saved on the first device only, and answered: nothing is waiting here.
    expect(await page.getByTestId('ftp-pending-card').count()).toBe(0)
    await page.waitForLoadState('networkidle')
    await context.close()
    expect(problems.list).toEqual([])
  })
})
