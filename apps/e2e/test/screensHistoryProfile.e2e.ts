import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { type Browser, type Locator, type Page, chromium } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type DevServer, startDevServer } from './devServer'
import { type Device, devices, hitSize, isDesktop, isPhone, isWide, screenshots } from './devices'

// History, a ride, Profile (and the screens it pushes), sign-in, who's riding, the rider switcher and the
// splash in each look, light and dark: Hammy's iOS look on an iPhone and an iPad, Material 3 on an Android
// phone, the flat desktop look on a computer. They run on the development-only screens page (apps/web/screens.html:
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
        expect(await page.evaluate(() => document.documentElement.dataset['platform'])).toBe(device.platform)
        const wide = isWide(device)
        if (isPhone(device) || wide) {
          // A phone and a wide screen show a month at a time, and the seeded rides are days old: go back to the month the sweet spot ride is in.
          await page.getByTestId('history-month-stats').waitFor()
          const sweetSpot = page.getByRole('link', { name: /Sweet Spot 3×10/u })
          for (let step = 0; step < 2 && (await sweetSpot.count()) === 0; step += 1) await page.getByRole('button', { name: 'Previous month' }).click()
        }
        await page.getByRole('link', { name: /Sweet Spot 3×10/u }).first().waitFor()
        await noWiderThanTheScreen(page, device)
        // Rows of a list: each ride with its profile at a phone's and a wide screen's, the weeks' list on an iPad in portrait.
        const rideRows = page.getByRole('main').locator(isPhone(device) || wide ? '[data-testid="history-ride-row"]' : '.ride-row')
        expect(await rideRows.count()).toBeGreaterThanOrEqual(isPhone(device) || wide ? 1 : 3)
        // Every ride is one row you can hit.
        for (const row of await rideRows.all()) expect((await box(row)).height).toBeGreaterThanOrEqual(isDesktop(device) ? 44 : 56)
        expect(await page.getByRole('table').count()).toBe(0)
        if (isPhone(device) || wide) {
          // The month: three totals, a calendar with a dot on each day that has a ride, and each ride with a profile.
          const stats = page.getByTestId('history-month-stats')
          expect(await stats.locator('.ph-stat').count()).toBe(3)
          expect(await page.locator('.ph-day.rode').count()).toBeGreaterThanOrEqual(1)
          const dot = (await box(page.locator('.ph-day.rode .ph-day-number').first()))
          expect(Math.min(dot.width, dot.height)).toBeGreaterThanOrEqual(30)
          const sweet = rideRows.filter({ hasText: 'Sweet Spot 3×10' }).first()
          expect(await sweet.locator('.ph-thumb .chart-plot svg path').count()).toBeGreaterThan(3)
          // The weekly chart is not on History any more: a Training load row pushes it onto a page of its own.
          expect(await page.getByTestId('history-week-total').count()).toBe(0)
          await shot('history-month-full', true)
        } else {
          expect(await page.getByRole('heading', { name: 'Weekly TSS' }).count()).toBeGreaterThan(0)
        }
        if (wide) {
          // A column beside a pane: the list on the left, the newest ride in the pane until one is chosen, each scrolling on its own.
          const column = await box(page.getByRole('region', { name: 'History', exact: true }))
          const ridePane = page.getByRole('region', { name: 'Ride', exact: true })
          const paneBox = await box(ridePane)
          expect(paneBox.x).toBeGreaterThanOrEqual(column.x + column.width - 1)
          expect(paneBox.y).toBe(column.y)
          expect(paneBox.height).toBe(column.height)
          await ridePane.locator('.ride-title').waitFor()
          expect(await page.locator('.inspector-pane').count()).toBe(0)
          expect(await rideRows.first().getAttribute('aria-current')).toBe('true')
        }
        await shot('history')
        if (isPhone(device) || wide) {
          await page.getByTestId('history-training-load').click()
          await page.getByRole('heading', { level: 1, name: 'Training load' }).waitFor()
          await page.getByTestId('history-week-total').waitFor()
          expect(await page.getByRole('group', { name: 'Weekly TSS, oldest week first' }).getByRole('button').count()).toBe(8)
          if (wide) {
            // A wide screen chooses how many weeks the chart shows from the page's bar.
            await page.getByRole('radio', { name: '26 weeks' }).click()
            await expect.poll(() => page.getByRole('group', { name: 'Weekly TSS, oldest week first' }).getByRole('button').count()).toBe(26)
            await page.getByRole('radio', { name: '8 weeks' }).click()
          }
          await noWiderThanTheScreen(page, device)
          await shot('history-training-load')
          await page.getByRole('main').getByRole('link', { name: 'History', exact: true }).click()
          await page.getByTestId('history-month-stats').waitFor()
        } else {
          // The chart is on the page, in eight weeks.
          expect(await page.getByRole('group', { name: 'Weekly TSS, oldest week first' }).getByRole('button').count()).toBe(8)
        }

        // ---------- a ride: Back in the top bar on a phone, the figures, the chart in light or dark, Delete at the foot ----------
        if (wide) {
          // On a wide screen a click chooses the ride: its page is the pane beside the list, named in the address.
          await page.getByRole('link', { name: /Sweet Spot 3×10/u }).first().click()
          await page.waitForURL((url) => url.searchParams.has('ride'))
          const ridePane = page.getByRole('region', { name: 'Ride', exact: true })
          await ridePane.getByRole('heading', { level: 2, name: 'Sweet Spot 3×10' }).waitFor()
          await ridePane.locator('.chart-focus').first().waitFor()
          await ridePane.getByTestId('ride-zones').getByTestId('zone-4').waitFor()
          expect(await page.getByRole('link', { name: /Sweet Spot 3×10/u }).first().getAttribute('aria-current')).toBe('true')
          // Nothing in the pane reaches past it, and the page doesn't scroll sideways.
          const paneBox = await box(ridePane)
          const chart = await box(ridePane.locator('.chart-focus').first())
          expect(chart.x).toBeGreaterThanOrEqual(paneBox.x)
          expect(chart.x + chart.width).toBeLessThanOrEqual(paneBox.x + paneBox.width)
          await noWiderThanTheScreen(page, device)
          await shot('ride')
          const del = ridePane.getByRole('button', { name: 'Delete ride' })
          await del.scrollIntoViewIfNeeded()
          expect((await box(del)).height).toBeGreaterThanOrEqual(44)
          await del.click()
          await page.getByRole('alertdialog', { name: 'Delete this ride?' }).waitFor()
          await shot('ride-delete')
          await page.keyboard.press('Escape')
          await page.getByRole('alertdialog').waitFor({ state: 'detached' })
        } else {
          await page.getByRole('link', { name: /Sweet Spot 3×10/u }).first().click()
          await page.waitForURL(/\/history\/ride-/u)
          await page.getByRole('heading', { level: 1, name: 'Sweet Spot 3×10' }).waitFor()
          await page.locator('.chart-focus').first().waitFor()
          await page.getByTestId('ride-zones').getByTestId('zone-4').waitFor()
          await noWiderThanTheScreen(page, device)
          const back = page.getByRole('main').getByRole('link', { name: 'History', exact: true })
          const backBox = await box(back)
          expect(Math.min(backBox.width, backBox.height)).toBeGreaterThanOrEqual(hitSize(device))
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
        }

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
        } else if (isDesktop(device)) {
          // The desktop look: Training and Settings as tabs in the page's bar, each a list of its sections beside one vertical
          // list of cards on the grouped page. Training has the figures as a card of three, then FTP, weight and the goals.
          const tabs = page.getByRole('navigation', { name: 'Profile' })
          expect(await tabs.getByRole('link', { name: 'Training' }).getAttribute('aria-current')).toBe('page')
          const bar = await box(page.locator('.page-head'))
          expect(bar.height).toBe(56)
          expect(bar.y).toBe(0)
          const figures = page.getByRole('list', { name: 'Your figures' }).getByRole('listitem')
          const [ftpFigure, weightFigure] = [await box(figures.nth(0)), await box(figures.nth(1))]
          expect(weightFigure.y).toBe(ftpFigure.y)
          expect(await figures.nth(0).evaluate((element) => getComputedStyle(element).backgroundColor)).toBe('rgba(0, 0, 0, 0)')
          expect(await figures.nth(1).evaluate((element) => getComputedStyle(element).borderLeftWidth)).toBe('1px')
          expect(await page.getByRole('list', { name: 'Your figures' }).evaluate((element) => getComputedStyle(element).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)')
          // No pane at the window's edge: the goals are a card in the column, as Settings' sections are.
          expect(await page.getByRole('complementary', { name: 'Goals' }).count()).toBe(0)
          const trainingSections = page.getByRole('navigation', { name: 'Training sections' })
          expect(await trainingSections.getByRole('link').count()).toBe(3)
          expect(await trainingSections.locator('.tile-icon').count()).toBe(3)
          const ftp = await box(page.getByRole('region', { name: 'FTP and zones' }))
          const weight = await box(page.getByRole('region', { name: 'Weight' }))
          const goals = await box(page.getByRole('region', { name: 'What are you training for?' }))
          expect(Math.abs(weight.x - ftp.x)).toBeLessThan(2)
          expect(Math.abs(goals.x - ftp.x)).toBeLessThan(2)
          expect(weight.y).toBeGreaterThan(ftp.y + ftp.height)
          expect(goals.y).toBeGreaterThan(weight.y + weight.height)
          expect(ftp.x).toBeGreaterThan((await box(trainingSections)).x + 100)
          expect(await page.getByRole('region', { name: 'FTP and zones' }).evaluate((element) => getComputedStyle(element).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)')
          expect(await page.getByRole('region', { name: 'FTP and zones' }).locator('.tile-icon').first().isVisible()).toBe(true)
          // FTP's entry is a row: its label at the start, the field and Save at the end, on one line.
          const label = await box(page.getByText('Enter measured FTP', { exact: true }))
          const save = await box(page.getByRole('button', { name: 'Save FTP' }))
          expect(save.x).toBeGreaterThan(label.x + label.width)
          expect(Math.abs(save.y + save.height / 2 - (label.y + label.height))).toBeLessThan(24)
          expect(await page.getByRole('region', { name: 'Riders' }).count()).toBe(0)
          await shot('profile')
          await shot('profile-full', true)

          // Settings: the list of its sections, then the sections in one vertical list of rows.
          await tabs.getByRole('link', { name: 'Settings' }).click()
          await page.waitForURL(/\/profile\/settings$/u)
          const sections = page.getByRole('navigation', { name: 'Settings sections' })
          expect(await sections.getByRole('link').count()).toBe(11)
          const riders = await box(page.getByRole('region', { name: 'Riders' }))
          const ai = await box(page.getByRole('region', { name: 'AI connection' }))
          expect(riders.x).toBeGreaterThan((await box(sections)).x + 100)
          expect(Math.abs(ai.x - riders.x)).toBeLessThan(2)
          expect(ai.y).toBeGreaterThan(riders.y + riders.height)
          // Each section is a rounded card on the grouped page with its coloured tile, as on an iPhone and an iPad.
          expect(await page.getByRole('region', { name: 'Riders' }).evaluate((element) => getComputedStyle(element).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)')
          expect(await page.getByRole('region', { name: 'Riders' }).locator('.tile-icon').first().isVisible()).toBe(true)
          expect(await sections.locator('.tile-icon').count()).toBe(11)
          await page.getByRole('region', { name: 'Household' }).waitFor()
          // A row on its card: the label at the start, its control at the end, each inside the card's 16 px padding.
          const heart = page.getByRole('region', { name: 'Heart rate' })
          const toggle = await box(heart.getByRole('switch'))
          const heartBox = await box(heart)
          expect(toggle.x + toggle.width).toBeGreaterThan(heartBox.x + heartBox.width - 20)
          expect((await box(heart.getByText('Save heart rate', { exact: true }))).x).toBeLessThan(heartBox.x + 20)
          await noWiderThanTheScreen(page, device)
          await sections.getByRole('link', { name: 'Updates' }).click()
          await page.waitForURL(/\/profile\/settings\/updates$/u)
          expect(await sections.getByRole('link', { name: 'Updates' }).getAttribute('aria-current')).toBe('true')
          await shot('profile-settings')
          await page.getByRole('navigation', { name: 'Profile' }).getByRole('link', { name: 'Training' }).click()
          await page.getByTestId('figure-ftp').waitFor()
        } else {
          // One column, every section on the page, one under the other.
          const ftp = await box(page.getByRole('region', { name: 'FTP and zones' }))
          const riders = await box(page.getByRole('region', { name: 'Riders' }))
          expect(Math.abs(riders.x - ftp.x)).toBeLessThan(2)
          expect(riders.y).toBeGreaterThan(ftp.y + ftp.height - 2)
          const household = await box(page.getByRole('region', { name: 'Household' }))
          expect(Math.abs(household.x - ftp.x)).toBeLessThan(2)
          expect(household.y).toBeGreaterThan(riders.y + riders.height)
        }
        if (!isDesktop(device)) {
          await shot('profile')
          await shot('profile-full', true)
        }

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
        expect(first.height).toBeGreaterThanOrEqual(hitSize(device, 40))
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
        expect((await box(page.getByRole('button', { name: 'Sign in' }))).height).toBeGreaterThanOrEqual(hitSize(device, 40))
        expect((await box(page.getByLabel('Password'))).height).toBeGreaterThanOrEqual(hitSize(device, 40))
        const form = page.getByRole('form', { name: 'Sign in' })
        if (isDesktop(device)) {
          // No card: the form is a column on the page, with a workout's profile along the foot as a picture.
          expect(await form.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe('rgba(0, 0, 0, 0)')
          const column = await box(form)
          expect(Math.abs(column.x + column.width / 2 - width / 2)).toBeLessThan(2)
          expect(column.width).toBe(380)
          const art = await box(page.locator('.auth-art'))
          expect(art.y + art.height).toBe(device.options.viewport!.height)
          expect(art.y).toBeGreaterThan(column.y + column.height)
        } else {
          expect(await form.evaluate((element) => getComputedStyle(element).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)')
          expect(await page.locator('.auth-art').count()).toBe(0)
        }
        await shot('sign-in')

        await open(page, '', 'createHousehold')
        await page.getByRole('heading', { level: 1, name: 'Create your household password' }).waitFor()
        await noWiderThanTheScreen(page, device)
        await shot('create-household')

        await open(page, '', 'chooseRider')
        await page.getByRole('heading', { level: 1, name: "Who's riding?" }).waitFor()
        await noWiderThanTheScreen(page, device)
        expect((await box(page.getByRole('button', { name: /Anna/u }))).height).toBeGreaterThanOrEqual(56)
        if (isDesktop(device)) expect(await page.getByRole('list').first().evaluate((element) => getComputedStyle(element).backgroundColor)).toBe('rgba(0, 0, 0, 0)')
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
        expect((await box(page.getByRole('button', { name: 'Try again' }))).height).toBeGreaterThanOrEqual(isDesktop(device) ? 30 : 36)
        await shot('splash-failed')

        await context.close()
        expect(errors).toEqual([])
      })
    }
  }
})
