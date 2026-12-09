import { type Browser, chromium } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type FakeIntervalsHost, startFakeIntervals } from './fakeIntervalsHost'
import { type RunningServer, startBuiltServer } from './server'
import { WORKOUT, newRidingContext, rideAFewSeconds, seedRidingHousehold, settleUploads } from './rideRoom'
import { watchForProblems } from './watch'

// intervals.icu, end to end, with a stand-in behind a real port: a rider pastes their own API key, the
// server checks it, a ride is ridden and arrives as exactly one activity, and disconnecting forgets the key.
// The run fails on any console error, failed request, CSP violation or request to another site: the
// browser only ever talks to the openHammy server, never to intervals.icu.

const KEY = 'abc12345key'

let intervals: FakeIntervalsHost
let server: RunningServer
let browser: Browser
let session: Awaited<ReturnType<typeof seedRidingHousehold>>

beforeAll(async () => {
  intervals = await startFakeIntervals()
  server = await startBuiltServer({ OPENHAMMY_INTERVALS_URL: intervals.origin })
  browser = await chromium.launch({ channel: process.env['E2E_BROWSER_CHANNEL'] ?? 'chrome' })
})

// Chrome takes a while to close after a ride on the fake trainer (the ride tests are the same), sometimes over a minute.
afterAll(async () => {
  await browser?.close()
  await server?.stop()
  await intervals?.stop()
}, 180_000)

const desktop = { viewport: { width: 1280, height: 900 } }

describe('intervals.icu with a rider’s own API key', () => {
  it('starts with a household that has a short workout planned for today', async () => {
    session = await seedRidingHousehold(browser, server)
  })

  it('refuses a wrong key, then connects the rider as the athlete the right key belongs to', async () => {
    const context = await newRidingContext(browser, server, session, desktop)
    const problems = await watchForProblems(context, server.origin)
    const page = await context.newPage()
    await page.goto('/profile/settings/intervals')
    const card = page.getByRole('region', { name: 'intervals.icu' })
    await card.getByTestId('intervals-status').filter({ hasText: 'Not connected' }).waitFor()

    await card.getByLabel('API key').fill('wrongkey123')
    await card.getByRole('button', { name: 'Connect' }).click()
    await page.getByText(/intervals\.icu (did not|didn’t|does not|doesn’t) accept/iu).waitFor()
    await card.getByTestId('intervals-status').filter({ hasText: 'Not connected' }).waitFor()
    // The refusal is the one expected problem: the server answers 400 and the browser logs it.
    expect(problems.list.map((problem) => problem.replace(/\/profiles\/[0-9a-f-]+\//u, '/profiles/rider/'))).toEqual([
      `HTTP 400: PUT ${server.origin}/api/intervals/profiles/rider/connection`,
      'console error: Failed to load resource: the server responded with a status of 400 (Bad Request)',
    ])
    problems.list.length = 0

    await card.getByLabel('API key').fill(KEY)
    await card.getByRole('button', { name: 'Connect' }).click()
    await card.getByTestId('intervals-status').filter({ hasText: 'Connected as Ada Rider' }).waitFor()
    expect(await page.content()).not.toContain(KEY)
    expect(intervals.intervals.to('GET', '/athlete/0')).toHaveLength(2)
    await context.close()
    expect(problems.list).toEqual([])
  })

  it('uploads a ride by itself as one activity and links to it', async () => {
    const context = await newRidingContext(browser, server, session, desktop)
    const problems = await watchForProblems(context, server.origin)
    const page = await context.newPage()
    await page.goto('/')
    await page.getByTestId('today-planned').waitFor()
    await rideAFewSeconds(page)
    await page.getByTestId('completion-screen').getByTestId('completion-done').click()
    await settleUploads(page, problems)

    // The server, not the browser, sends the file.
    await expect.poll(() => intervals.intervals.to('POST', '/athlete/0/activities').length, { message: 'intervals.icu has not received the ride', timeout: 30_000 }).toBe(1)
    const [upload] = intervals.intervals.to('POST', '/athlete/0/activities')
    expect(upload!.query.get('name')).toBe(WORKOUT)
    expect(upload!.query.get('external_id')).toMatch(/^openhammy-[0-9a-f-]{36}$/u)
    expect(Buffer.from(upload!.file!.subarray(8, 12)).toString('latin1')).toBe('.FIT')
    expect(upload!.headers.get('user-agent')).toMatch(/^openHammy\//u)

    const rideId = upload!.query.get('external_id')!.slice('openhammy-'.length)
    await page.goto(`/history/${rideId}`)
    const link = page.getByRole('link', { name: 'View on intervals.icu' })
    await link.waitFor({ timeout: 40_000 })
    expect(await link.getAttribute('href')).toBe('https://intervals.icu/activities/i5000')

    // A reload does not send it again.
    await page.reload()
    await link.waitFor()
    expect(intervals.intervals.to('POST', '/athlete/0/activities')).toHaveLength(1)
    await context.close()
    expect(problems.list).toEqual([])
  })

  it('disconnects: the key is forgotten, and the rider can connect again', async () => {
    const context = await newRidingContext(browser, server, session, desktop)
    const problems = await watchForProblems(context, server.origin)
    const page = await context.newPage()
    await page.goto('/profile/settings/intervals')
    const card = page.getByRole('region', { name: 'intervals.icu' })
    await card.getByTestId('intervals-status').filter({ hasText: 'Connected as Ada Rider' }).waitFor()
    await card.getByRole('button', { name: 'Disconnect' }).click()
    const confirm = page.getByRole('alertdialog', { name: 'Disconnect intervals.icu?' })
    await confirm.getByRole('button', { name: 'Disconnect' }).click()
    await card.getByTestId('intervals-status').filter({ hasText: 'Not connected' }).waitFor()
    await card.getByLabel('API key').waitFor()
    await context.close()
    expect(problems.list).toEqual([])
  })
})
