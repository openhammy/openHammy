import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { type Browser, type Page, chromium } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type Device, devices, screenshots } from './devices'
import { type RunningServer, startBuiltServer } from './server'
import { fillRoom, newRidingContext, openToday, pedal, seedRidingHousehold, shows } from './rideRoom'
import { watchForProblems } from './watch'

// Preflight, the ride (portrait and, on a phone or a tablet, landscape), the strip it becomes behind the
// tabs, the End question and Completion, in each look, light and dark: the iOS look on an iPhone, in
// Bluefy (a page with the browser's bars around it, not a home-screen app) and on an iPad, Material 3 on
// an Android phone, the sidebar on a computer. Screenshots go to E2E_SCREENSHOT_DIR beside the others; the
// test checks what a screenshot can't be trusted to show: that nothing is wider than the screen, that
// every control is 44 px or more and sits in the lower part of the screen, and that landscape fits.

let server: RunningServer
let browser: Browser
let session: Awaited<ReturnType<typeof seedRidingHousehold>>

beforeAll(async () => {
  server = await startBuiltServer()
  browser = await chromium.launch({ channel: process.env['E2E_BROWSER_CHANNEL'] ?? 'chrome' })
  mkdirSync(screenshots, { recursive: true })
})

afterAll(async () => {
  await browser?.close()
  await server?.stop()
})

/** Bluefy is WebKit with an iPhone's user agent and the browser's own bars around the page. */
const iphone = devices.find((device) => device.name === 'iphone')!
const bluefy: Device = { ...iphone, name: 'bluefy', options: { ...iphone.options, viewport: { width: 393, height: 690 } } }
const looks: readonly Device[] = [...devices, bluefy]

/** The controls a rider presses while riding: each is at least 44 px each way. */
const controls = ['ride-minimise', 'ride-end', 'ride-intensity-down', 'ride-intensity-up', 'ride-pause', 'ride-extend', 'ride-skip']

async function checkFits(page: Page, width: number, height: number, lower: boolean): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  for (const id of controls) {
    const box = (await page.getByTestId(id).boundingBox())!
    expect(Math.min(box.width, box.height), id).toBeGreaterThanOrEqual(44)
    expect(box.x + box.width, id).toBeLessThanOrEqual(width + 1)
    expect(box.y + box.height, id).toBeLessThanOrEqual(height + 1)
  }
  if (lower) {
    // The controls that act on the ride are in the bottom reach zone: the lower part of the screen.
    for (const id of ['ride-intensity-down', 'ride-intensity-up', 'ride-pause', 'ride-extend', 'ride-skip']) {
      const box = (await page.getByTestId(id).boundingBox())!
      expect(box.y, id).toBeGreaterThan(height * 0.55)
    }
  }
}

describe('Preflight, the ride and Completion in each look', () => {
  it('starts with a household that has an FTP and a very short workout planned for today', async () => {
    session = await seedRidingHousehold(browser, server)
  })

  for (const device of looks) {
    for (const colorScheme of ['light', 'dark'] as const) {
      it(`${device.name}, ${colorScheme}`, async () => {
        const name = `${device.name}-${colorScheme}`
        const context = await newRidingContext(browser, server, session, { ...device.options, colorScheme, reducedMotion: 'reduce' })
        const problems = await watchForProblems(context, server.origin)
        const page = await context.newPage()
        const { width, height } = device.options.viewport!
        await openToday(page)
        await fillRoom(page)

        // Preflight: first with nothing paired, then ready.
        await page.getByTestId('today-ride').click()
        const preflight = page.getByRole('dialog', { name: 'Ready to ride?' })
        await preflight.waitFor()
        await shows(preflight.getByTestId('preflight-verdict'), 'Can’t start yet')
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
        await page.screenshot({ path: join(screenshots, `preflight-${name}.png`) })
        await preflight.getByRole('button', { name: 'Pair trainer' }).click()
        await shows(preflight.getByTestId('preflight-trainer'), 'ERG ready')
        await preflight.getByRole('button', { name: 'Pair heart rate strap' }).click()
        await shows(preflight.getByTestId('preflight-heart-rate'), 'bpm')
        await shows(preflight.getByTestId('preflight-verdict'), /^Ready/u)
        await page.screenshot({ path: join(screenshots, `preflight-ready-${name}.png`) })
        const start = preflight.getByRole('button', { name: 'Start Workout' })
        expect((await start.boundingBox())!.height).toBeGreaterThanOrEqual(44)
        await start.click()

        // The ride, waiting for the first stroke and then pedalling at ERG.
        const ride = page.getByTestId('ride-screen')
        await ride.waitFor()
        await shows(ride.getByTestId('ride-state'), 'Waiting for pedalling')
        await page.screenshot({ path: join(screenshots, `ride-waiting-${name}.png`) })
        await pedal(page, 'pedal')
        await shows(ride.getByTestId('ride-state'), 'ERG on', 15_000)
        await page.waitForTimeout(2200)
        await checkFits(page, width, height, true)
        await page.screenshot({ path: join(screenshots, `ride-${name}.png`) })

        // Landscape, on a phone or a tablet.
        if (device.options.isMobile === true && height > width) {
          await page.setViewportSize({ width: height, height: width })
          await page.waitForTimeout(300)
          expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(height)
          for (const id of ['ride-pause', 'ride-extend', 'ride-skip', 'ride-end']) {
            const box = (await page.getByTestId(id).boundingBox())!
            expect(Math.min(box.width, box.height), id).toBeGreaterThanOrEqual(44)
            expect(box.y + box.height, id).toBeLessThanOrEqual(width + 1)
          }
          await page.screenshot({ path: join(screenshots, `ride-landscape-${name}.png`) })
          await page.setViewportSize({ width, height })
          await page.waitForTimeout(300)
        }

        // Minimised: the ride is a strip above the tab bar (or in the corner, beside the sidebar).
        await ride.getByTestId('ride-minimise').click()
        await ride.waitFor({ state: 'detached' })
        const strip = page.getByTestId('ride-strip')
        await strip.waitFor()
        const stripBox = (await strip.boundingBox())!
        expect(stripBox.y + stripBox.height).toBeLessThanOrEqual(height)
        if (device.compact) {
          const nav = (await page.getByRole('navigation', { name: 'Sections' }).boundingBox())!
          expect(stripBox.y + stripBox.height).toBeLessThanOrEqual(nav.y + 1)
        }
        expect(Math.min(stripBox.height, (await page.getByTestId('ride-resume').boundingBox())!.height)).toBeGreaterThanOrEqual(44)
        await page.screenshot({ path: join(screenshots, `ride-strip-${name}.png`) })
        await page.getByTestId('ride-resume').click()
        await ride.waitFor()

        // Ending asks first; ending saves what was ridden and shows it.
        await ride.getByTestId('ride-end').click()
        const sheet = page.getByRole('dialog', { name: 'End the ride?' })
        await sheet.waitFor()
        await page.screenshot({ path: join(screenshots, `ride-end-${name}.png`) })
        await sheet.getByRole('button', { name: 'End and save' }).click()
        const completion = page.getByTestId('completion-screen')
        await completion.waitFor()
        await shows(completion, 'Ride ended')
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
        await page.screenshot({ path: join(screenshots, `completion-${name}.png`) })
        await completion.getByTestId('completion-done').click()
        await completion.waitFor({ state: 'detached' })

        await context.close()
        expect(problems.list).toEqual([])
      })
    }
  }
})
