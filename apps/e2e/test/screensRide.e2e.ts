import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { type Browser, type Page, chromium } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type Device, devices, screenshots } from './devices'
import { type RunningServer, startBuiltServer } from './server'
import { fillRoom, newRidingContext, pedal, planAhead, planAndOpenToday, seedRidingHousehold, shows } from './rideRoom'
import { watchForProblems } from './watch'

// Preflight, the ride (portrait and, on a phone or a tablet, landscape), the strip it becomes behind the
// tabs, the End question and Completion, in each look, light and dark: the iOS look on an iPhone, in
// Bluefy (a page with the browser's bars around it, not a home-screen app) and on an iPad, Material 3 on
// an Android phone, the sidebar on a computer. Screenshots go to E2E_SCREENSHOT_DIR beside the others; the
// test checks what a screenshot can't be trusted to show: that nothing is wider than the screen, that
// every control is 44 px or more and sits in the lower part of the screen, and that landscape fits.
// A computer's ride is then ridden further (the last test): into the second interval, so the chart of the
// power so far has a line, paused, and ended with another workout planned, so Completion names what is next.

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

/**
 * A phone held upright shows the whole ride without scrolling: the workout profile is on screen and sits above the controls,
 * the board needs no scroll, no row says "No sensor" or "No weight", and the next step is on two lines, not wrapped mid-figure.
 */
async function checkBoardFits(page: Page, width: number, height: number): Promise<void> {
  const profile = (await page.getByTestId('ride-timeline').boundingBox())!
  const controlsTop = (await page.getByTestId('ride-intensity-down').boundingBox())!.y
  expect(profile.y, 'the profile starts on screen').toBeGreaterThanOrEqual(0)
  expect(profile.y + profile.height, 'the profile is above the controls').toBeLessThanOrEqual(controlsTop + 1)
  expect(profile.x + profile.width).toBeLessThanOrEqual(width + 1)
  expect(profile.height, 'the profile is tall enough to read').toBeGreaterThanOrEqual(28)
  const scrolls = await page.evaluate(() => {
    const board = document.querySelector('[data-pinned]')!
    return board.scrollHeight - board.clientHeight
  })
  expect(scrolls, 'the board does not scroll').toBeLessThanOrEqual(1)
  // The worst case: a cadence source and a weight too, so four rows of sensors. The board still fits, and the profile still sits above the controls.
  const worst = await page.evaluate(() => {
    const grid = document.querySelector('[class*="_sensors_"]')!
    const added = [grid.children[0]!.cloneNode(true), grid.children[0]!.cloneNode(true)]
    for (const node of added) grid.appendChild(node)
    const board = document.querySelector('[data-pinned]')!
    const plot = document.querySelector('[data-testid="ride-timeline"]')!.getBoundingClientRect()
    const controls = document.querySelector('[data-testid="ride-intensity-down"]')!.getBoundingClientRect()
    const result = { scrolls: board.scrollHeight - board.clientHeight, gap: controls.top - plot.bottom, plotHeight: plot.height }
    for (const node of added) grid.removeChild(node)
    return result
  })
  expect(worst.scrolls, 'with four sensor rows the board does not scroll').toBeLessThanOrEqual(1)
  expect(worst.gap, 'with four sensor rows the profile is above the controls').toBeGreaterThanOrEqual(-1)
  expect(worst.plotHeight, 'with four sensor rows the profile can still be read').toBeGreaterThanOrEqual(28)
  const words = (await page.getByTestId('ride-screen').textContent()) ?? ''
  expect(words).not.toContain('No sensor')
  expect(words).not.toContain('No weight')
  expect((await page.getByTestId('ride-next').boundingBox())!.height, 'the next step is two lines at most').toBeLessThanOrEqual(52)
  const power = (await page.getByTestId('ride-power').boundingBox())!
  expect(power.y + power.height, 'the power is on screen').toBeLessThanOrEqual(height)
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
        await planAndOpenToday(page)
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
        const start = preflight.getByRole('button', { name: 'Start workout' })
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
        if (device.compact && width <= 600) await checkBoardFits(page, width, height)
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

describe('The ride and Completion on a computer, with something recorded', () => {
  it('draws the wide board with every control in one row, pauses, and names what is next on the plan', async () => {
    const device = devices.find((each) => each.name === 'desktop')!
    const { width, height } = device.options.viewport!
    const context = await newRidingContext(browser, server, session, { ...device.options, colorScheme: 'light', reducedMotion: 'reduce' })
    const problems = await watchForProblems(context, server.origin)
    const page = await context.newPage()
    await planAndOpenToday(page)
    await planAhead(page, 'Tomorrow Spin', 1)
    await fillRoom(page)
    /** The same moment in both appearances. */
    const shoot = async (name: string): Promise<void> => {
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
        await page.screenshot({ path: join(screenshots, `${name}-desktop-${colorScheme}.png`) })
      }
      await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
    }

    await page.getByTestId('today-ride').click()
    const preflight = page.getByRole('dialog', { name: 'Ready to ride?' })
    await preflight.getByRole('button', { name: 'Pair trainer' }).click()
    await shows(preflight.getByTestId('preflight-trainer'), 'ERG ready')
    await preflight.getByRole('button', { name: 'Start workout' }).click()

    // Into the second interval, so the target has stepped.
    const ride = page.getByTestId('ride-screen')
    await ride.waitFor()
    await pedal(page, 'pedal')
    await shows(ride.getByTestId('ride-interval'), 'Interval 2 of 3', 40_000)
    await shows(ride.getByTestId('ride-elapsed'), /0:4[2-9]/u, 40_000)
    // Hammy's board has no power-so-far chart, and no training stress while riding.
    expect(await ride.getByTestId('ride-so-far').count()).toBe(0)
    expect(await ride.getByTestId('ride-tss').count()).toBe(0)
    await shows(ride.getByTestId('ride-connections'), 'Trainer connected')
    // The page doesn't scroll sideways, and everything, the profile and the one row of controls included, fits the window.
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    const power = (await ride.getByTestId('ride-power').boundingBox())!
    expect(power.height).toBeGreaterThanOrEqual(72)
    const controls = ['ride-intensity-down', 'ride-intensity-up', 'ride-extend', 'ride-pause', 'ride-skip']
    const rows = new Set<number>()
    for (const id of [...controls, 'ride-end', 'ride-left-in-step']) {
      const box = (await ride.getByTestId(id).boundingBox())!
      expect(box.y + box.height, id).toBeLessThanOrEqual(height)
      if (controls.includes(id)) rows.add(Math.round(box.y / 10))
    }
    expect(rows.size, 'the controls sit in one row').toBe(1)
    // End is in the top bar, at least 44 px.
    const end = (await ride.getByTestId('ride-end').boundingBox())!
    expect(end.y).toBeLessThan(60)
    expect(Math.min(end.width, end.height)).toBeGreaterThanOrEqual(44)
    const clock = (await ride.getByTestId('ride-clock').boundingBox())!
    expect(clock.y + clock.height).toBeLessThanOrEqual(height)
    await shoot('ride-chart')

    await ride.getByTestId('ride-pause').click()
    await shows(ride.getByTestId('ride-pause'), 'Resume')
    await shows(ride.getByTestId('ride-chip'), 'Paused')
    await shoot('ride-paused')
    await ride.getByTestId('ride-pause').click()
    await shows(ride.getByTestId('ride-pause'), 'Pause')

    await ride.getByTestId('ride-end').click()
    await page.getByRole('dialog', { name: 'End the ride?' }).getByRole('button', { name: 'End and save' }).click()
    const completion = page.getByTestId('completion-screen')
    await completion.waitFor()
    await shows(completion, 'Ride ended')
    expect(await completion.getByRole('table').getByRole('row').count()).toBeGreaterThanOrEqual(3)
    expect(await completion.getByTestId('completion-chart').locator('path.line.power').count()).toBeGreaterThan(0)
    const next = completion.getByTestId('completion-next').getByRole('link')
    await shows(next, 'Tomorrow Spin')
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    await shoot('completion-next')

    // What is next opens its page, and Completion is out of the way.
    await next.click()
    await completion.waitFor({ state: 'detached' })
    // A wide screen opens the workout in the Plan's pane: its address is the Plan's, with the workout chosen.
    await page.waitForURL(/\/plan\/workout\/|\/plan\?.*entry=/u)
    await page.getByText('Tomorrow Spin').first().waitFor()

    await context.close()
    expect(problems.list).toEqual([])
  })
})
