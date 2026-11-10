import { type Browser, chromium } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type FakeStravaHost, startFakeStrava } from './fakeStravaHost'
import { type RunningServer, startBuiltServer } from './server'
import { WORKOUT, newRidingContext, rideAFewSeconds, seedRidingHousehold, settleUploads } from './rideRoom'
import { watchForProblems } from './watch'

// Strava, end to end, with a stand-in for Strava behind a real port: the household saves its Strava app,
// a rider connects (the browser goes to the stand-in's authorize page and comes back to the server, which
// trades the code for tokens itself), a ride is ridden and arrives as exactly one trainer activity, and
// disconnecting revokes the authorization. The run fails on any console error, failed request, CSP
// violation or request to another site: the browser is only ever sent to Strava's page, never calls it.

let strava: FakeStravaHost
let server: RunningServer
let browser: Browser
let session: Awaited<ReturnType<typeof seedRidingHousehold>>

beforeAll(async () => {
  strava = await startFakeStrava()
  server = await startBuiltServer({ OPENHAMMY_STRAVA_URL: strava.origin })
  browser = await chromium.launch({ channel: process.env['E2E_BROWSER_CHANNEL'] ?? 'chrome' })
})

// Chrome takes a while to close after a ride on the fake trainer (the ride tests are the same), sometimes over a minute.
afterAll(async () => {
  await browser?.close()
  await server?.stop()
  await strava?.stop()
}, 180_000)

const desktop = { viewport: { width: 1280, height: 900 } }

describe('Strava with an app of the household’s own', () => {
  it('starts with a household that has a short workout planned for today', async () => {
    session = await seedRidingHousehold(browser, server)
  })

  it('saves the Strava app, then connects the rider through Strava’s page and back', async () => {
    const context = await newRidingContext(browser, server, session, desktop)
    const problems = await watchForProblems(context, server.origin, { navigateTo: [strava.origin] })
    const page = await context.newPage()
    // Strava's section: on Profile's Settings tab on a computer.
    await page.goto('/profile/settings/strava')
    const card = page.getByRole('region', { name: 'Strava' })
    await card.getByTestId('strava-status').filter({ hasText: 'Not connected' }).waitFor()

    // The helper names the exact domain Strava has to be told, and keeps the secret on the server.
    await card.getByRole('button', { name: 'Set up Strava' }).click()
    const sheet = page.getByRole('dialog', { name: 'Set up Strava' })
    await sheet.waitFor()
    expect(await sheet.getByLabel('Authorization Callback Domain').inputValue()).toBe(new URL(server.origin).hostname)
    await sheet.getByLabel('Client ID').fill(strava.strava.clientId)
    await sheet.getByLabel('Client Secret').fill(strava.strava.clientSecret)
    await sheet.getByRole('button', { name: 'Save' }).click()
    await sheet.waitFor({ state: 'detached' })
    await card.getByRole('button', { name: 'Connect with Strava' }).waitFor()
    expect(await page.content()).not.toContain(strava.strava.clientSecret)

    // Saying no on Strava's page connects nothing, and says so.
    strava.strava.approve = false
    await card.getByRole('button', { name: 'Connect with Strava' }).click()
    await page.getByText('You didn’t allow openHammy to add activities').waitFor()
    await card.getByTestId('strava-status').filter({ hasText: 'Not connected' }).waitFor()
    expect(new URL(page.url()).search).toBe('')

    // Saying yes connects the rider as the athlete Strava names.
    strava.strava.approve = true
    await card.getByRole('button', { name: 'Connect with Strava' }).click()
    await card.getByTestId('strava-status').filter({ hasText: 'Connected as Ada Rider' }).waitFor()
    expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe('/profile/strava')
    expect(await page.content()).not.toContain(strava.strava.clientSecret)
    expect(strava.strava.to('/oauth/token')).toHaveLength(1)

    await context.close()
    expect(problems.list).toEqual([])
  })

  it('uploads a ride by itself as one trainer activity, and links to it', async () => {
    const context = await newRidingContext(browser, server, session, desktop)
    const problems = await watchForProblems(context, server.origin, { navigateTo: [strava.origin] })
    const page = await context.newPage()
    await page.goto('/')
    await page.getByTestId('today-planned').waitFor()
    await rideAFewSeconds(page)
    await page.getByTestId('completion-screen').getByTestId('completion-done').click()
    await settleUploads(page, problems)

    // The server, not the browser, sends the file.
    await expect.poll(() => strava.strava.files.length, { message: 'Strava has not received the ride', timeout: 30_000 }).toBe(1)
    const [file] = strava.strava.files
    expect(file!.name).toBe(WORKOUT)
    expect(file!.externalId).toMatch(/^openhammy-[0-9a-f-]{36}\.fit$/u)
    expect(Buffer.from(file!.bytes.subarray(8, 12)).toString('latin1')).toBe('.FIT')
    const upload = strava.strava.to('/api/v3/uploads')[0]!
    expect(upload.fields).toMatchObject({ data_type: 'fit', trainer: '1', name: WORKOUT })

    // It is asked about until it is done, then the ride's page links to the activity.
    const rideId = file!.externalId.slice('openhammy-'.length, -'.fit'.length)
    await page.goto(`/history/${rideId}`)
    const link = page.getByRole('link', { name: 'View on Strava' })
    await link.waitFor({ timeout: 40_000 })
    expect(await link.getAttribute('href')).toBe('https://www.strava.com/activities/5000')

    // A reload and a visit later do not send it again.
    await page.reload()
    await link.waitFor()
    expect(strava.strava.to('/api/v3/uploads')).toHaveLength(1)
    await context.close()
    expect(problems.list).toEqual([])
  })

  it('disconnects: Strava is told to revoke, and the rider can connect again', async () => {
    const context = await newRidingContext(browser, server, session, desktop)
    const problems = await watchForProblems(context, server.origin, { navigateTo: [strava.origin] })
    const page = await context.newPage()
    // Strava's section: on Profile's Settings tab on a computer.
    await page.goto('/profile/settings/strava')
    const card = page.getByRole('region', { name: 'Strava' })
    await card.getByTestId('strava-status').filter({ hasText: 'Connected as Ada Rider' }).waitFor()
    await card.getByRole('button', { name: 'Disconnect' }).click()
    const confirm = page.getByRole('alertdialog', { name: 'Disconnect Strava?' })
    await confirm.getByRole('button', { name: 'Disconnect' }).click()
    await card.getByTestId('strava-status').filter({ hasText: 'Not connected' }).waitFor()
    await card.getByRole('button', { name: 'Connect with Strava' }).waitFor()

    const revoke = strava.strava.to('/oauth/revoke')
    expect(revoke).toHaveLength(1)
    expect(revoke[0]!.headers.get('authorization')).toMatch(/^Basic /u)
    await context.close()
    expect(problems.list).toEqual([])
  })
})
