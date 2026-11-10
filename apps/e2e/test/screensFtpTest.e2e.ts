import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { type Browser, chromium } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { devices, hitSize, screenshots } from './devices'
import { openRampTest, rideAMinuteAndEnd, seedHouseholdWithoutFtp, startRamp } from './ftpRoom'
import { type RunningServer, startBuiltServer } from './server'
import { newRidingContext, shows } from './rideRoom'
import { waitForWrites, watchForProblems } from './watch'

// The FTP test's screens in each look, light and dark: Preflight for the Ramp Test with no FTP, the
// result on Completion with its two answers, and the same result waiting on Profile after the page was
// reloaded without answering. iPhone, Pixel, iPad (portrait) and a computer; every look rides its own
// minute at the same time. Screenshots go to E2E_SCREENSHOT_DIR beside the others. The test checks what
// a screenshot can't be trusted to show: nothing is wider than the screen, and the answers are 44 px or
// more each way.

let server: RunningServer
let browser: Browser
let session: Awaited<ReturnType<typeof seedHouseholdWithoutFtp>>

beforeAll(async () => {
  server = await startBuiltServer()
  browser = await chromium.launch({ channel: process.env['E2E_BROWSER_CHANNEL'] ?? 'chrome' })
  mkdirSync(screenshots, { recursive: true })
})

afterAll(async () => {
  await browser?.close()
  await server?.stop()
})

const looks = devices.filter((device) => ['iphone', 'pixel', 'ipad-portrait', 'desktop'].includes(device.name))

describe('the FTP test in each look', () => {
  it('starts with a household whose rider has no FTP', async () => {
    session = await seedHouseholdWithoutFtp(browser, server)
  })

  it('rides, answers on Completion or on Profile, in light and dark on every device', async () => {
    const runs = looks.flatMap((device) => (['light', 'dark'] as const).map((colorScheme) => ({ device, colorScheme })))
    await Promise.all(
      runs.map(async ({ device, colorScheme }, index) => {
        const name = `${device.name}-${colorScheme}`
        const { width } = device.options.viewport!
        const context = await newRidingContext(browser, server, session, { ...device.options, colorScheme, reducedMotion: 'reduce' })
        const problems = await watchForProblems(context, server.origin)
        const page = await context.newPage()
        const shot = (what: string) => page.screenshot({ path: join(screenshots, `${what}-${name}.png`) })
        const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth), name).toBeLessThanOrEqual(width)

        await page.goto('/')
        await page.getByRole('heading', { level: 1, name: /, Anna$/u }).waitFor()
        await openRampTest(page)
        await startRamp(page, async () => {
          await fits()
          await shot('ftp-preflight')
        })
        await rideAMinuteAndEnd(page)

        // The result, waiting for an answer.
        const completion = page.getByTestId('completion-screen')
        const card = completion.getByTestId('ftp-test-card')
        await shows(card.getByTestId('ftp-test-suggestion'), '135')
        await card.scrollIntoViewIfNeeded()
        await fits()
        for (const id of ['ftp-test-accept', 'ftp-test-dismiss', 'completion-done']) {
          const box = (await completion.getByTestId(id).boundingBox())!
          expect(Math.min(box.width, box.height), `${name} ${id}`).toBeGreaterThanOrEqual(hitSize(device))
        }
        await shot('ftp-completion')

        if (index % 2 === 0) {
          // Answered on Completion.
          await card.getByTestId('ftp-test-accept').click()
          await shows(card.getByTestId('ftp-test-decided'), 'FTP set to 135 W')
          await card.scrollIntoViewIfNeeded()
          await shot('ftp-completion-accepted')
          await completion.getByTestId('completion-done').click()
          await completion.waitFor({ state: 'detached' })
        } else {
          // The page goes away with the result unanswered; Profile offers it, from the ride kept on this device.
          await page.reload()
          await page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'Profile', exact: true }).click()
          const pending = page.getByTestId('ftp-pending-card')
          await pending.waitFor()
          await shows(pending, '135')
          await pending.scrollIntoViewIfNeeded()
          await fits()
          await shot('ftp-profile-pending')
          await pending.getByTestId('ftp-test-dismiss').click()
          await pending.waitFor({ state: 'detached' })
        }
        await waitForWrites(problems)
        await context.close()
        expect(problems.list, name).toEqual([])
      }),
    )
  })
})
