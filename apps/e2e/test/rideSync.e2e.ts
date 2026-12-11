import { type Browser, type Page, chromium } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type RunningServer, startBuiltServer } from './server'
import { RIDER, WORKOUT, newRidingContext, openToday, planAndOpenToday, rideAFewSeconds, ridesWaitingToUpload, seedRidingHousehold, settleUploads, shows } from './rideRoom'
import { type Problems, watchForProblems } from './watch'

// Rides save, sync and show in History, against the built server: a short workout ridden over the fake
// trainer is uploaded from the browser's outbox, listed in History, still there after a reload, shown on a
// second device that never rode it (its row and its samples come from the server) and deleted for both. And
// the other way round: the server is down when the ride ends, the ride waits in the browser, survives a
// reload, and is uploaded once the server answers.

let server: RunningServer
let browser: Browser
let session: Awaited<ReturnType<typeof seedRidingHousehold>>

beforeAll(async () => {
  server = await startBuiltServer()
  browser = await chromium.launch({ channel: process.env['E2E_BROWSER_CHANNEL'] ?? 'chrome' })
})

afterAll(async () => {
  await browser?.close()
  await server?.stop()
})

const desktop = { viewport: { width: 1280, height: 900 } }
const phone = { viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true }

async function goToHistory(page: Page): Promise<void> {
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'History', exact: true }).click()
  await page.getByRole('heading', { level: 1, name: 'History' }).waitFor()
}

/** A ride in History: its row in the month's list on a phone and a wide screen, in the list on a tablet in portrait. */
const rideRow = 'a.ph-ride-row, a.ride-row'

/** The id of the ride an address names: `/history/<id>` on a phone, `/history?ride=<id>` where the ride is chosen beside the list. */
function rideIdIn(address: string): string | null {
  const url = new URL(address)
  return url.searchParams.get('ride') ?? url.pathname.split('/')[2] ?? null
}

/** History's rides, once it has finished loading. */
async function rideRows(page: Page) {
  await page.waitForFunction((link) => document.querySelector(`[data-testid="history-empty"], ${link}`) !== null, rideRow)
  return page.locator(rideRow)
}

/** Opens the only ride in History and waits for its samples: the chart and the time in zone are drawn from them. */
async function openTheRide(page: Page): Promise<void> {
  const rows = await rideRows(page)
  expect(await rows.count()).toBe(1)
  await shows(rows.first(), WORKOUT)
  await shows(rows.first(), 'Ended early')
  // A row opens the ride: its page, or, on a wide screen, the pane beside the list.
  await rows.first().click()
  await page.getByRole('heading', { level: page.viewportSize()!.width > 920 ? 2 : 1, name: WORKOUT }).waitFor()
  await shows(page.getByTestId('ride-ending'), 'Ended early')
  await page.getByTestId('ride-chart').waitFor()
  await shows(page.getByTestId('ride-zones'), 'Z2')
  expect(await page.getByTestId('samples-failed').count()).toBe(0)
  await shows(page.getByTestId('interval-0'), 'Partial')
}

/** The rides in the server's changes feed for this rider, as a script on the page would read them. */
async function rideChanges(page: Page): Promise<Record<string, unknown>[]> {
  return page.evaluate(async () => {
    const profiles = (await (await fetch('/api/profiles')).json()) as { profiles: { id: string }[] }
    const feed = (await (await fetch(`/api/profiles/${profiles.profiles[0]!.id}/changes?limit=500`)).json()) as { changes: Record<string, unknown>[] }
    return feed.changes.filter((change) => change['kind'] === 'ride')
  })
}

/** The only problems a test with the server down may meet: the browser's own notes that it could not connect. */
function unexpected(problems: Problems): string[] {
  return problems.list.filter((problem) => !/net::ERR_|Failed to load resource|request failed: (PUT|GET) .*\/api\//u.test(problem))
}

describe('rides save, sync and show in History', () => {
  // The tests below run in order, after this one, on the household it makes.
  it('starts with a household that has an FTP and a very short workout planned for today', async () => {
    session = await seedRidingHousehold(browser, server)
  })

  it('uploads a ridden workout, lists it in History, keeps it through a reload, shows it on a second device and deletes it everywhere', async () => {
    const context = await newRidingContext(browser, server, session, desktop)
    const problems = await watchForProblems(context, server.origin)
    const page = await context.newPage()
    await openToday(page)
    await rideAFewSeconds(page)
    const completion = page.getByTestId('completion-screen')
    await shows(completion, 'Ride ended')
    await completion.getByTestId('completion-done').click()
    await completion.waitFor({ state: 'detached' })
    await settleUploads(page, problems)

    // The server has the ride, and History lists it with its samples.
    const [stored] = await rideChanges(page)
    expect(stored).toMatchObject({ kind: 'ride', workout_name: WORKOUT, ending: 'ended_early', ftp_watts: 250, deleted_at: null })
    expect(Number(stored?.['sample_count'])).toBeGreaterThan(3)
    await goToHistory(page)
    await openTheRide(page)
    const rideId = rideIdIn(page.url())
    expect(rideId).not.toBeNull()

    // A reload loses nothing: it all comes from the server again.
    await page.reload()
    await page.getByRole('heading', { level: 2, name: WORKOUT }).waitFor()
    await page.getByTestId('ride-chart').waitFor()
    await page.goto('/')
    await goToHistory(page)
    expect(await (await rideRows(page)).count()).toBe(1)

    // A second device that never rode it gets the row and the samples from the server.
    const other = await newRidingContext(browser, server, session, phone)
    const otherProblems = await watchForProblems(other, server.origin)
    const phonePage = await other.newPage()
    await phonePage.goto('/history')
    await phonePage.getByRole('heading', { level: 1, name: 'History' }).waitFor()
    expect(await ridesWaitingToUpload(phonePage)).toBe(0)
    await openTheRide(phonePage)
    expect(rideIdIn(phonePage.url())).toBe(rideId)

    // Deleting it there deletes it on the server, so the first device loses it too.
    await phonePage.getByRole('button', { name: 'Delete ride' }).click()
    const confirm = phonePage.getByRole('alertdialog', { name: 'Delete this ride?' })
    await confirm.waitFor()
    await confirm.getByRole('button', { name: 'Delete Ride' }).click()
    await phonePage.getByRole('heading', { level: 1, name: 'History' }).waitFor()
    await phonePage.getByTestId('history-empty').waitFor()
    expect(await rideChanges(phonePage)).toMatchObject([{ kind: 'ride', id: stored?.['id'] }])
    // Only the id and the time of the delete are left of it.
    expect(Object.keys((await rideChanges(phonePage))[0]!).sort()).toEqual(['deleted_at', 'id', 'kind', 'seq'])
    expect(otherProblems.list).toEqual([])
    await other.close()

    await page.reload()
    await page.getByRole('heading', { level: 1, name: 'History' }).waitFor()
    await page.getByTestId('history-empty').waitFor()
    expect(await rideChanges(page)).toHaveLength(1)
    expect(problems.list).toEqual([])
    await context.close()
  })

  it('keeps a ride when the server is down at the end of it, through a reload, and uploads it when the server answers', async () => {
    const context = await newRidingContext(browser, server, session, desktop)
    const problems = await watchForProblems(context, server.origin)
    const page = await context.newPage()
    await planAndOpenToday(page)

    // The server goes away mid-ride; the ride does not care.
    await rideAFewSeconds(page, 6, () => server.interrupt())
    const completion = page.getByTestId('completion-screen')
    await shows(completion, 'Ride ended')
    await completion.getByTestId('completion-saved').waitFor()
    await completion.getByTestId('completion-done').click()
    await completion.waitFor({ state: 'detached' })
    await expect.poll(() => ridesWaitingToUpload(page)).toBe(1)

    // The server is back; a reload (the outbox is in the browser) starts the upload at once, without waiting out the retry.
    await server.resume()
    await page.reload()
    await page.getByRole('heading', { level: 1, name: new RegExp(`, ${RIDER}$`, 'u') }).waitFor()
    await expect.poll(() => ridesWaitingToUpload(page), { timeout: 20_000 }).toBe(0)

    await goToHistory(page)
    await openTheRide(page)
    // The first ride's tombstone is still in the feed; this one is the only live ride.
    expect((await rideChanges(page)).filter((change) => change['deleted_at'] === null)).toMatchObject([{ workout_name: WORKOUT }])
    expect(unexpected(problems)).toEqual([])
    await context.close()
  })

  it('uploads a ride that waited for the server by itself, without a reload, when the retry comes', async () => {
    const context = await newRidingContext(browser, server, session, desktop)
    const problems = await watchForProblems(context, server.origin)
    const page = await context.newPage()
    await planAndOpenToday(page)
    await rideAFewSeconds(page, 6, () => server.interrupt())
    await page.getByTestId('completion-done').click()
    await expect.poll(() => ridesWaitingToUpload(page)).toBe(1)
    await server.resume()
    // The first retry is 15 seconds after the failure; the page does it on its own.
    await expect.poll(() => ridesWaitingToUpload(page), { timeout: 45_000, interval: 1000 }).toBe(0)
    await goToHistory(page)
    expect(await (await rideRows(page)).count()).toBe(2)
    expect(unexpected(problems)).toEqual([])
    await context.close()
  })
})
