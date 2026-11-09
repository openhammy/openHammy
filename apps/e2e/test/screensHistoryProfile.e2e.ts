import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { type Browser, type Locator, type Page, chromium } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type DevServer, startDevServer } from './devServer'
import { type Device, devices, screenshots } from './devices'

// History, a ride, Profile (and the screens it pushes), sign-in, who's riding, the rider switcher and the
// splash in each look, light and dark: Hammy's iOS look on an iPhone and an iPad, Material 3 on an Android
// phone, the sidebar on a computer. They run on the development-only screens page (apps/web/screens.html:
// the whole app on in-memory data), so that every look has rides to show without riding them. Screenshots go to
// E2E_SCREENSHOT_DIR next to the others; the test checks what a screenshot can't be trusted to show.

let server: DevServer
let browser: Browser

beforeAll(async () => {
  server = await startDevServer()
  browser = await chromium.launch({ channel: process.env['E2E_BROWSER_CHANNEL'] ?? 'chrome' })
  mkdirSync(screenshots, { recursive: true })
})

afterAll(async () => {
  await browser?.close()
  await server?.stop()
})

async function box(locator: Locator): Promise<{ x: number; y: number; width: number; height: number }> {
  const found = await locator.boundingBox()
  if (found === null) throw new Error(`${String(locator)} is not on the page`)
  return found
}

async function noWiderThanTheScreen(page: Page, device: Device): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(device.options.viewport!.width)
}

/** Opens a screen of the app on the screens page: the page loads at /screens.html, and the app's own router moves to `path`. */
async function open(page: Page, path: string, state = 'app'): Promise<void> {
  // The dev server may reload the page once while it optimises what the page imports: go again if that cuts the first load short.
  await page.goto(`/screens.html?state=${state}`).catch(() => page.goto(`/screens.html?state=${state}`))
  if (state !== 'app') return
  await page.getByRole('navigation', { name: 'Sections' }).waitFor()
  await page.evaluate((to) => {
    window.history.pushState({ openhammy: { index: 1 } }, '', to)
    window.dispatchEvent(new PopStateEvent('popstate'))
  }, path)
}

describe('History, a ride, Profile and the account screens in each look', () => {
  for (const device of devices) {
    for (const colorScheme of ['light', 'dark'] as const) {
      it(`${device.name}, ${colorScheme}`, async () => {
        // Less motion: the slides and the sheets' rise are left out, so each screenshot is the screen at rest.
        const context = await browser.newContext({ ...device.options, baseURL: server.origin, colorScheme, reducedMotion: 'reduce' })
        const page = await context.newPage()
        const errors: string[] = []
        page.on('pageerror', (error) => errors.push(error.message))
        const { width } = device.options.viewport!
        const shot = (name: string, fullPage = false) => page.screenshot({ path: join(screenshots, `${name}-${device.name}-${colorScheme}.png`), fullPage })

        // ---------- History: the weekly load, then the rides by week ----------
        await open(page, '/history')
        await page.getByRole('heading', { level: 1, name: 'History' }).waitFor()
        await page.getByRole('link', { name: /Sweet Spot 3×10/u }).first().waitFor()
        expect(await page.evaluate(() => document.documentElement.dataset['platform'])).toBe(device.platform)
        await noWiderThanTheScreen(page, device)
        expect(await page.getByRole('main').locator('.ride-row').count()).toBeGreaterThanOrEqual(3)
        // Every ride is one row you can hit.
        for (const row of await page.getByRole('main').locator('.ride-row').all()) expect((await box(row)).height).toBeGreaterThanOrEqual(56)
        await shot('history')

        // ---------- a ride: Back in the top bar on a phone, the figures, the chart in light or dark, Delete at the foot ----------
        await page.getByRole('link', { name: /Sweet Spot 3×10/u }).first().click()
        await page.waitForURL(/\/history\/ride-/u)
        await page.getByRole('heading', { level: 1, name: 'Sweet Spot 3×10' }).waitFor()
        await page.locator('.chart-focus').first().waitFor()
        await page.getByTestId('ride-zones').getByTestId('zone-4').waitFor()
        await noWiderThanTheScreen(page, device)
        const back = page.getByRole('main').getByRole('link', { name: 'History', exact: true })
        const backBox = await box(back)
        expect(Math.min(backBox.width, backBox.height)).toBeGreaterThanOrEqual(44)
        if (device.compact) expect(backBox.y).toBeLessThan(80)
        const del = page.getByRole('button', { name: 'Delete ride' })
        expect((await box(del)).height).toBeGreaterThanOrEqual(44)
        await shot('ride')
        await shot('ride-full', true)
        await del.click()
        await page.getByRole('alertdialog', { name: 'Delete this ride?' }).waitFor()
        await shot('ride-delete')
        await page.keyboard.press('Escape')
        await page.getByRole('alertdialog').waitFor({ state: 'detached' })

        // ---------- Profile ----------
        await open(page, '/profile')
        await page.getByRole('heading', { level: 1, name: 'Profile' }).waitFor()
        await page.getByTestId('figure-ftp').waitFor()
        await noWiderThanTheScreen(page, device)
        if (device.compact) {
          // The ⚙ in the top bar at the trailing edge, the rider card, the settings rows, Sign out at the foot.
          const gear = await box(page.getByRole('button', { name: 'Account' }))
          expect(gear.y).toBeLessThan(64)
          expect(gear.x + gear.width).toBeGreaterThan(width - 70)
          expect(Math.min(gear.width, gear.height)).toBeGreaterThanOrEqual(44)
          await page.getByRole('region', { name: 'Rider' }).getByRole('button', { name: 'Switch rider' }).waitFor()
          expect(await page.getByRole('link', { name: 'Units', exact: false }).count()).toBeGreaterThan(0)
          // Nothing of the household's account is on the page itself: its sections are pushed.
          expect(await page.getByRole('heading', { level: 2, name: 'Household' }).count()).toBe(0)
          await page.getByRole('button', { name: 'Sign out', exact: true }).waitFor()
        } else {
          // Two columns, every section on the page.
          const ftp = await box(page.getByRole('region', { name: 'FTP and zones' }))
          const riders = await box(page.getByRole('region', { name: 'Riders' }))
          expect(riders.x).toBeGreaterThan(ftp.x + ftp.width - 2)
          await page.getByRole('region', { name: 'Household' }).waitFor()
        }
        await shot('profile')
        await shot('profile-full', true)

        if (device.compact) {
          // A row pushes its screen, with Back to Profile in the top bar.
          await page.getByRole('link', { name: /^Units/u }).click()
          await page.waitForURL(/\/profile\/units$/u)
          await page.getByRole('region', { name: 'Units' }).waitFor()
          expect(await page.locator('.top-bar').isVisible()).toBe(true)
          const profileBack = await box(page.getByRole('main').getByRole('link', { name: 'Profile', exact: true }))
          expect(profileBack.y).toBeLessThan(80)
          await shot('profile-units')
          await page.getByRole('main').getByRole('link', { name: 'Profile', exact: true }).click()
          await page.waitForURL((url) => url.pathname === '/profile')

          await page.getByRole('link', { name: /^Goals/u }).click()
          await page.getByRole('list', { name: 'Goals' }).waitFor()
          await shot('profile-goals')
          await page.getByRole('main').getByRole('link', { name: 'Profile', exact: true }).click()
          await page.waitForURL((url) => url.pathname === '/profile')

          await page.getByRole('link', { name: /^Riders/u }).click()
          await page.getByRole('region', { name: 'Riders' }).waitFor()
          await shot('profile-riders')
          await page.getByRole('main').getByRole('link', { name: 'Profile', exact: true }).click()
          await page.waitForURL((url) => url.pathname === '/profile')

          await page.getByRole('button', { name: 'Account' }).click()
          await page.waitForURL(/\/profile\/account$/u)
          await page.getByRole('region', { name: 'Household' }).waitFor()
          await shot('profile-account')
          await page.getByRole('main').getByRole('link', { name: 'Profile', exact: true }).click()
          await page.waitForURL((url) => url.pathname === '/profile')
        }

        // ---------- the rider switcher: an action sheet ----------
        const switcher = device.compact ? page.getByRole('region', { name: 'Rider' }).getByRole('button', { name: 'Switch rider' }) : page.getByRole('button', { name: 'Switch rider' })
        await switcher.click()
        const sheet = page.getByRole('dialog', { name: "Who's riding?" })
        await sheet.waitFor()
        expect(await page.evaluate(() => document.querySelector('dialog')?.matches(':modal'))).toBe(true)
        expect(await sheet.getByRole('button', { name: 'Anna' }).getAttribute('aria-current')).toBe('true')
        const first = await box(sheet.getByRole('button', { name: 'Ben' }))
        expect(first.height).toBeGreaterThanOrEqual(44)
        if (device.compact) {
          // From the bottom of the screen, as iOS's and Material's sheets are.
          const panel = await box(sheet.locator('div').last())
          expect(panel.y).toBeGreaterThan(device.options.viewport!.height / 2)
        }
        await shot('switch-rider')
        await sheet.getByRole('button', { name: 'Ben' }).click()
        await sheet.waitFor({ state: 'detached' })
        await page.getByTestId('figure-ftp').waitFor()

        // ---------- sign-in, a first run, who's riding, a first rider, the splashes ----------
        await open(page, '', 'signedOut')
        await page.getByRole('heading', { level: 1, name: 'Sign in' }).waitFor()
        await noWiderThanTheScreen(page, device)
        expect((await box(page.getByRole('button', { name: 'Sign in' }))).height).toBeGreaterThanOrEqual(44)
        expect((await box(page.getByLabel('Password'))).height).toBeGreaterThanOrEqual(44)
        await shot('sign-in')

        await open(page, '', 'createHousehold')
        await page.getByRole('heading', { level: 1, name: 'Create your household password' }).waitFor()
        await noWiderThanTheScreen(page, device)
        await shot('create-household')

        await open(page, '', 'chooseRider')
        await page.getByRole('heading', { level: 1, name: "Who's riding?" }).waitFor()
        await noWiderThanTheScreen(page, device)
        expect((await box(page.getByRole('button', { name: /Anna/u }))).height).toBeGreaterThanOrEqual(56)
        await shot('who-is-riding')

        await open(page, '', 'createRider')
        await page.getByRole('heading', { level: 1, name: "Who's riding?" }).waitFor()
        await page.getByLabel('Name').waitFor()
        await shot('first-rider')

        await open(page, '', 'starting')
        await page.getByRole('heading', { level: 1, name: 'Starting openHammy…' }).waitFor()
        await shot('splash')

        await open(page, '', 'ridersFailed')
        await page.getByRole('heading', { level: 1, name: "Couldn't load your riders" }).waitFor()
        expect((await box(page.getByRole('button', { name: 'Try again' }))).height).toBeGreaterThanOrEqual(36)
        await shot('splash-failed')

        await context.close()
        expect(errors).toEqual([])
      })
    }
  }
})
