import { readFileSync } from 'node:fs'
import { type Browser, chromium } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { devices } from './devices'
import { type RunningServer, startBuiltServer } from './server'
import { WORKOUT, dropTrainer, fillRoom, newRidingContext, openToday, pairAndStart, pedal, planAndOpenToday, seedRidingHousehold, settleUploads, shows, showsExactly, targetWrites } from './rideRoom'
import { watchForProblems } from './watch'

// A short workout ridden end to end in Chrome, over the ride package's fake navigator.bluetooth and its
// simulated trainer: Preflight (pairing, the checks), the first pedal stroke, ERG, pause, intensity, a
// held Skip, minimising the ride into the strip, a dropout and the reconnect, the end of the workout and
// its Completion screen with the FIT file, ending a ride early, and an interrupted ride offered back at
// the next visit. The clock is the real one: the workout is 70 seconds.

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
const pixel = devices.find((device) => device.name === 'pixel')!.options

describe('riding a short workout', () => {
  // The tests below run in order, after this one, on the household it makes.
  it('starts with a household that has an FTP and a very short workout planned for today', async () => {
    session = await seedRidingHousehold(browser, server)
  })

  it('rides it from Preflight to Completion, with a pause, a skip, a dropout and a minimised ride', async () => {
    const context = await newRidingContext(browser, server, session, desktop)
    const problems = await watchForProblems(context, server.origin)
    const page = await context.newPage()
    await openToday(page)
    await fillRoom(page)
    await pairAndStart(page)
    const ride = page.getByTestId('ride-screen')

    // Waiting for the first pedal stroke: the clock has not started and nothing is recorded.
    await shows(ride.getByTestId('ride-state'), 'Waiting for pedalling')
    await showsExactly(ride.getByTestId('ride-interval'), 'Interval 1 of 3')
    expect(await ride.getByTestId('ride-pause').isDisabled()).toBe(true)
    expect(await page.evaluate(() => document.querySelector('video[data-wake-video]') !== null || 'wakeLock' in navigator)).toBe(true)

    // Pedalling starts the clock, and ERG holds 50% of 250 W.
    await pedal(page, 'pedal')
    await shows(ride.getByTestId('ride-state'), 'ERG on', 15_000)
    await shows(ride.getByTestId('ride-target'), '125')
    await showsExactly(ride.getByTestId('ride-power'), '180')
    expect(await targetWrites(page)).toContain(125)

    // Intensity moves the target by a percent.
    await ride.getByTestId('ride-intensity-up').click()
    await showsExactly(ride.getByTestId('ride-intensity'), '101%')
    await shows(ride.getByTestId('ride-target'), '126')
    await ride.getByTestId('ride-intensity-down').click()
    await showsExactly(ride.getByTestId('ride-intensity'), '100%')

    // Pause stops the clock and holds the trainer at its floor; Resume goes on.
    await ride.getByTestId('ride-pause').click()
    await showsExactly(ride.getByTestId('ride-chip'), 'Paused')
    const leftWhilePaused = await ride.getByTestId('ride-left-in-step').textContent()
    await page.waitForTimeout(1500)
    expect(await ride.getByTestId('ride-left-in-step').textContent()).toBe(leftWhilePaused)
    await ride.getByTestId('ride-pause').click()
    await showsExactly(ride.getByTestId('ride-chip'), 'ERG on')

    // Minimised, the ride goes on behind the tabs and the strip brings it back.
    await ride.getByTestId('ride-minimise').click()
    await ride.waitFor({ state: 'detached' })
    const strip = page.getByTestId('ride-strip')
    await shows(strip, 'Ride in progress')
    await shows(strip, 'running')
    await page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'Library', exact: true }).click()
    await strip.waitFor()
    await page.getByTestId('ride-resume').click()
    await ride.waitFor()

    // A tap on Skip says how to use it; holding it for a second skips the interval.
    const skip = ride.getByTestId('ride-skip')
    await skip.click()
    await shows(skip, 'Hold to skip')
    await showsExactly(ride.getByTestId('ride-interval'), 'Interval 1 of 3')
    const box = (await skip.boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.waitForTimeout(1300)
    await page.mouse.up()
    await showsExactly(ride.getByTestId('ride-interval'), 'Interval 2 of 3')
    await shows(ride.getByTestId('ride-target'), '175')

    // The trainer drops out: the clock goes on, the chip says so, and it comes back by itself, with no chooser.
    await dropTrainer(page)
    await showsExactly(ride.getByTestId('ride-chip'), 'Reconnecting')
    await showsExactly(ride.getByTestId('ride-chip'), 'ERG on', 20_000)
    expect(await page.evaluate(() => (globalThis as unknown as { openhammyBluetooth: { fake: { requests: unknown[] } } }).openhammyBluetooth.fake.requests.length)).toBe(2)

    // Interval 3 is the last: it cannot be skipped, and the workout ends by itself. End closes the finished ride at once.
    await showsExactly(ride.getByTestId('ride-interval'), 'Interval 3 of 3', 40_000)
    expect(await skip.isDisabled()).toBe(true)
    await shows(ride.getByTestId('ride-state'), 'Ride complete', 40_000)
    await showsExactly(ride.getByTestId('ride-interval'), 'Workout complete')
    await ride.getByTestId('ride-end').click()
    const completion = page.getByTestId('completion-screen')
    await completion.waitFor()
    await shows(completion, 'Ride complete')
    await shows(completion, WORKOUT)
    await completion.getByTestId('completion-saved').waitFor()
    await completion.getByTestId('completion-time').waitFor()
    await shows(completion.getByTestId('completion-avg-power'), 'W')
    await shows(completion.getByTestId('completion-zones'), 'Z2')
    // The skipped interval is in the results as skipped; the dropout is a stretch of the chart.
    await shows(completion.getByTestId('completion-interval-0'), 'Skipped')

    const download = page.waitForEvent('download')
    await completion.getByTestId('completion-fit').click()
    const file = await download
    expect(file.suggestedFilename()).toMatch(/^\d{4}-\d{2}-\d{2}-Short-Spin\.fit$/u)
    const path = await file.path()
    const bytes = readFileSync(path)
    expect(bytes.subarray(8, 12).toString('latin1')).toBe('.FIT')
    expect(bytes.length).toBeGreaterThan(200)

    await completion.getByTestId('completion-done').click()
    await completion.waitFor({ state: 'detached' })
    await settleUploads(page, problems)
    await context.close()
    expect(problems.list).toEqual([])
  })

  it('ends a ride early after a question, and keeps what was ridden', async () => {
    const context = await newRidingContext(browser, server, session, pixel)
    const problems = await watchForProblems(context, server.origin)
    const page = await context.newPage()
    await planAndOpenToday(page)
    await fillRoom(page)
    await pairAndStart(page)
    const ride = page.getByTestId('ride-screen')
    await pedal(page, 'pedal')
    await shows(ride.getByTestId('ride-state'), 'ERG on', 15_000)
    await page.waitForTimeout(3000)

    await ride.getByTestId('ride-end').click()
    const sheet = page.getByRole('dialog', { name: 'End the ride?' })
    await sheet.waitFor()
    await shows(sheet, 'ridden · interval 1 of 3')
    await sheet.getByRole('button', { name: 'Keep riding' }).click()
    await sheet.waitFor({ state: 'detached' })
    await ride.getByTestId('ride-end').click()
    await page.getByRole('dialog', { name: 'End the ride?' }).getByRole('button', { name: 'End and save' }).click()

    const completion = page.getByTestId('completion-screen')
    await completion.waitFor()
    await shows(completion, 'Ride ended')
    await shows(completion.getByTestId('completion-interval-0'), 'Partial')
    await completion.getByTestId('completion-done').click()
    // The ride is over: Today offers the ride again, and nothing is left running.
    await expect.poll(() => page.getByTestId('ride-strip').count()).toBe(0)
    await settleUploads(page, problems)
    await context.close()
    expect(problems.list).toEqual([])
  })

  it('shows the Reload message over the screen when the Completion screen cannot be fetched', async () => {
    // No service worker, so the page itself fetches Completion's code, and the connection refuses it.
    const context = await newRidingContext(browser, server, session, { ...pixel, serviceWorkers: 'block' })
    let completionFetches = 0
    await context.route(/\/assets\/CompletionScreen-[^/]*\.js$/u, (route) => {
      completionFetches += 1
      return route.abort()
    })
    const problems = await watchForProblems(context, server.origin)
    const page = await context.newPage()
    await planAndOpenToday(page)
    await fillRoom(page)
    await pairAndStart(page)
    const ride = page.getByTestId('ride-screen')
    await pedal(page, 'pedal')
    await shows(ride.getByTestId('ride-state'), 'ERG on', 15_000)
    // The ride screen asked for Completion as soon as it opened.
    expect(completionFetches).toBeGreaterThan(0)
    await page.waitForTimeout(2000)
    await ride.getByTestId('ride-end').click()
    await page.getByRole('dialog', { name: 'End the ride?' }).getByRole('button', { name: 'End and save' }).click()

    const alert = page.getByRole('alert').filter({ hasText: 'This screen could not be loaded' })
    await alert.waitFor()
    const box = await alert.getByRole('button', { name: 'Reload' }).boundingBox()
    const viewport = page.viewportSize()!
    expect(box).not.toBeNull()
    expect(box!.y).toBeGreaterThanOrEqual(0)
    expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height)
    // Nothing covers it: the message is what a tap in its middle lands on.
    const onTop = await page.evaluate(
      ({ x, y }) => document.elementFromPoint(x, y)?.textContent ?? '',
      { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 },
    )
    expect(onTop).toBe('Reload')
    await settleUploads(page, problems)
    await context.close()
  })

  it('draws Completion with its styles when only the stylesheets the page links can be fetched', async () => {
    // No service worker, so the page itself fetches everything, and only the stylesheets index.html links get through.
    const html = await (await fetch(server.origin)).text()
    const linked = new Set([...html.matchAll(/href="(\/assets\/[^"]+\.css)"/gu)].map((match) => match[1]))
    expect(linked.size).toBeGreaterThan(0)
    const context = await newRidingContext(browser, server, session, { ...pixel, serviceWorkers: 'block' })
    const refused: string[] = []
    await context.route(/\/assets\/[^/]*\.css$/u, (route) => {
      const path = new URL(route.request().url()).pathname
      if (linked.has(path)) return route.continue()
      refused.push(path)
      return route.abort()
    })
    const problems = await watchForProblems(context, server.origin)
    const page = await context.newPage()
    await planAndOpenToday(page)
    await fillRoom(page)
    await pairAndStart(page)
    const ride = page.getByTestId('ride-screen')
    await pedal(page, 'pedal')
    await shows(ride.getByTestId('ride-state'), 'ERG on', 15_000)
    await page.waitForTimeout(2000)
    await ride.getByTestId('ride-end').click()
    await page.getByRole('dialog', { name: 'End the ride?' }).getByRole('button', { name: 'End and save' }).click()

    const completion = page.getByTestId('completion-screen')
    await completion.waitFor()
    // Its own rules apply: a borderless cover over the whole viewport, not the browser's plain dialog.
    const look = await completion.evaluate((element) => {
      const style = getComputedStyle(element)
      return { position: style.position, border: style.borderTopWidth, top: element.getBoundingClientRect().top }
    })
    expect(look).toEqual({ position: 'fixed', border: '0px', top: 0 })
    expect(refused).toEqual([])
    await completion.getByTestId('completion-done').click()
    await settleUploads(page, problems)
    await context.close()
  })

  it('offers an interrupted ride back at the next visit, and saves it as a partial ride', async () => {
    const context = await newRidingContext(browser, server, session, desktop)
    const problems = await watchForProblems(context, server.origin)
    const page = await context.newPage()
    await planAndOpenToday(page)
    await fillRoom(page)
    await pairAndStart(page)
    const ride = page.getByTestId('ride-screen')
    await pedal(page, 'pedal')
    await shows(ride.getByTestId('ride-state'), 'ERG on', 15_000)
    await page.waitForTimeout(4000)

    // The tab goes away mid-ride; the journal on this device is all that is left.
    await page.reload()
    const offer = page.getByRole('dialog', { name: 'We saved your last ride' })
    await offer.waitFor()
    await shows(offer.getByTestId('recovery-explanation'), `The session for ${WORKOUT} was interrupted.`)
    await offer.getByRole('button', { name: 'Discard…' }).click()
    await page.getByRole('alertdialog', { name: 'Discard this ride?' }).getByRole('button', { name: 'Cancel' }).click()
    await offer.getByTestId('recovery-save').click()
    await offer.waitFor({ state: 'detached' })
    await settleUploads(page, problems)

    // It is not offered again, and the workout it was ridden from is done.
    await page.reload()
    await shows(page.getByTestId('today-rest-day'), 'Done for today')
    await page.waitForTimeout(1000)
    expect(await page.getByRole('dialog', { name: 'We saved your last ride' }).count()).toBe(0)
    await context.close()
    expect(problems.list).toEqual([])
  })

  it('says why a browser without Web Bluetooth cannot ride, and offers no pairing', async () => {
    const context = await browser.newContext({ ...desktop, baseURL: server.origin, storageState: session })
    // A browser with no Web Bluetooth: the API is not there.
    await context.addInitScript(() => {
      Object.defineProperty(Navigator.prototype, 'bluetooth', { value: undefined, configurable: true })
      Object.defineProperty(navigator, 'bluetooth', { value: undefined, configurable: true })
    })
    const problems = await watchForProblems(context, server.origin)
    const page = await context.newPage()
    await planAndOpenToday(page)
    await page.getByTestId('today-ride').click()
    const preflight = page.getByRole('dialog', { name: 'Ready to ride?' })
    await preflight.waitFor()
    await shows(preflight.getByTestId('preflight-unsupported'), 'Riding isn’t available in this browser')
    await shows(preflight.getByTestId('preflight-unsupported'), 'Web Bluetooth')
    expect(await preflight.getByRole('button', { name: 'Start workout' }).isDisabled()).toBe(true)
    for (const name of ['Pair trainer', 'Pair heart rate strap']) expect(await preflight.getByRole('button', { name }).isDisabled()).toBe(true)
    await context.close()
    expect(problems.list).toEqual([])
  })
})
