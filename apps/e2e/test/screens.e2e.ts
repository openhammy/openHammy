import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { type Browser, type BrowserContext, type Page, chromium } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type Device, devices, hitSize, isDesktop, isPhone, screenshots, waitForToday } from './devices'
import { type RunningServer, startBuiltServer } from './server'
import { waitForWrites, watchForProblems } from './watch'

// Today in each look, light and dark: Hammy's iOS look on an iPhone and an iPad, Material 3 on an
// Android phone, the flat desktop look on a computer. Each screenshot is written to E2E_SCREENSHOT_DIR (or a
// folder in the system's temporary directory) for a person to look at; the test itself checks what a
// screenshot can't be trusted to show: the platform picked, where the sections are, and that nothing
// is wider than the screen.

const PASSWORD = 'a household password'

let server: RunningServer
let browser: Browser
/** The household's signed-in session, reused by every look: the server allows five sign-ins a minute. */
let session: Awaited<ReturnType<BrowserContext['storageState']>>

beforeAll(async () => {
  server = await startBuiltServer()
  browser = await chromium.launch({ channel: process.env['E2E_BROWSER_CHANNEL'] ?? 'chrome' })
  mkdirSync(screenshots, { recursive: true })
})

afterAll(async () => {
  await browser?.close()
  await server?.stop()
})

/** A household with one rider and a workout planned for today, made the way a person would make it. */
async function seedHousehold(): Promise<void> {
  const context = await browser.newContext({ baseURL: server.origin, viewport: { width: 1280, height: 900 } })
  const problems = await watchForProblems(context, server.origin)
  const page = await context.newPage()
  await page.goto('/')
  await page.getByLabel('Household password', { exact: true }).fill(PASSWORD)
  await page.getByLabel('Type it again').fill(PASSWORD)
  await page.getByRole('button', { name: 'Create password' }).click()
  await page.getByLabel('Name').fill('Anna')
  await page.getByRole('button', { name: 'Start riding' }).click()
  await page.getByRole('heading', { level: 1, name: /, Anna$/u }).waitFor()

  await page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'Plan', exact: true }).click()
  const today = page.locator('li', { has: page.locator('.plan-date.today') })
  await today.getByRole('button', { name: /^Add a workout on/u }).click()
  // The seeding window is a computer's: the dialog's row is picked, then added from its foot.
  const picker = page.getByRole('dialog', { name: 'Add a workout' })
  await picker.getByRole('button', { name: /^2×20 Threshold/u }).click()
  await picker.getByRole('button', { name: 'Add 2×20 Threshold' }).click()
  await page.getByRole('region', { name: 'Days of the week' }).getByText('2×20 Threshold').waitFor()
  await waitForWrites(problems)
  session = await context.storageState()
  await context.close()
  expect(problems.list).toEqual([])
}

async function openToday(page: Page, device: Device): Promise<void> {
  await page.goto('/')
  await waitForToday(page, device)
  await page.getByTestId('today-planned').waitFor()
}

describe('Today in each look', () => {
  // The tests below run in order, after this one, on the household it makes.
  it('starts with a household that has a workout planned for today', seedHousehold)

  for (const device of devices) {
    for (const colorScheme of ['light', 'dark'] as const) {
      it(`${device.name}, ${colorScheme}`, async () => {
        const context = await browser.newContext({ ...device.options, baseURL: server.origin, colorScheme, storageState: session })
        const problems = await watchForProblems(context, server.origin)
        const page = await context.newPage()
        await openToday(page, device)

        expect(await page.evaluate(() => document.documentElement.dataset['platform'])).toBe(device.platform)

        // Nothing is wider than the screen.
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(device.options.viewport!.width)

        // The sections: a tab bar along the bottom on a compact screen, a sidebar on the left otherwise.
        const nav = page.getByRole('navigation', { name: 'Sections' })
        const box = (await nav.boundingBox())!
        const { width, height } = device.options.viewport!
        if (device.compact) {
          expect(box.y + box.height).toBeGreaterThan(height - 40)
          expect(box.y).toBeGreaterThan(height - 140)
          // Sign out moves to Profile; the sidebar's foot is not shown.
          expect(await page.getByRole('button', { name: 'Sign out' }).isVisible()).toBe(false)
        } else {
          expect(box.x).toBeLessThan(40)
          expect(box.width).toBeLessThan(width / 3)
          expect(await page.getByRole('button', { name: 'Sign out' }).isVisible()).toBe(true)
        }
        // Each tab is big enough to hit.
        for (const link of await nav.getByRole('link').all()) {
          const tab = (await link.boundingBox())!
          expect(Math.min(tab.width, tab.height)).toBeGreaterThanOrEqual(hitSize(device, 32))
        }

        // The page follows the system's appearance.
        const background = await page.evaluate(() => getComputedStyle(document.body).backgroundColor)
        const [red = 0, green = 0, blue = 0] = (background.match(/\d+/gu) ?? []).map(Number)
        if (colorScheme === 'dark') expect(red + green + blue).toBeLessThan(150)
        else expect(red + green + blue).toBeGreaterThan(600)

        const planned = page.getByTestId('today-planned')
        if (isDesktop(device)) {
          // The desktop look: a narrow sidebar on its own surface, the page flat (a card has no background
          // of its own), and the planned workout with its structure, beside This week.
          expect(box.width).toBeLessThanOrEqual(208)
          const surface = (selector: string) => page.locator(selector).first().evaluate((element) => getComputedStyle(element).backgroundColor)
          expect(await surface('.planned-card')).toBe('rgba(0, 0, 0, 0)')
          expect(await surface('.sidebar')).not.toBe(background)
          expect(await surface('.page-head.today-hero')).toBe('rgba(0, 0, 0, 0)')
          expect(await page.locator('.planned-card').evaluate((element) => getComputedStyle(element).borderRadius)).toBe('0px')
          expect(await page.evaluate(() => getComputedStyle(document.querySelector('.app')!).fontSize)).toBe('14px')
          expect(await planned.getByRole('listitem').count()).toBeGreaterThanOrEqual(4)
          const week = (await page.getByTestId('today-this-week').boundingBox())!
          const plannedBox = (await planned.boundingBox())!
          expect(week.x).toBeGreaterThan(plannedBox.x + plannedBox.width)
          // What to set up first is one line across both columns, over them.
          const first = (await page.getByTestId('today-first-ride').boundingBox())!
          expect(first.y + first.height).toBeLessThanOrEqual(plannedBox.y)
          expect(first.width).toBeGreaterThan(plannedBox.width)
          expect(first.height).toBeLessThan(60)
        } else if (isPhone(device)) {
          // A phone: the next ride is the page. With no FTP yet, the hero asks for one where the workout would be (the
          // household has none), runs edge to edge on iOS and is a card inset from the edges on Android, and the planned
          // workout is the first row under it.
          const { width: screenWidth } = device.options.viewport!
          const hero = page.getByTestId('today-first-ride')
          await hero.getByRole('heading', { level: 1, name: 'Set your FTP' }).waitFor()
          const heroBox = (await hero.boundingBox())!
          if (device.platform === 'ios') {
            expect(heroBox.x).toBeLessThanOrEqual(0.5)
            expect(heroBox.width).toBeGreaterThanOrEqual(screenWidth - 1)
            expect(heroBox.y).toBeLessThanOrEqual(0.5)
          } else {
            expect(heroBox.x).toBeGreaterThanOrEqual(8)
            expect(await hero.evaluate((element) => parseFloat(getComputedStyle(element).borderTopLeftRadius))).toBeGreaterThanOrEqual(24)
          }
          const enter = (await hero.getByRole('link', { name: 'Enter your FTP' }).boundingBox())!
          expect(enter.height).toBeGreaterThanOrEqual(hitSize(device))
          expect(await planned.getByRole('link', { name: /2×20 Threshold/u }).count()).toBe(1)
          // This week is seven days, today's filled; there are no cards from the old layout.
          const week = page.getByTestId('today-this-week')
          expect(await week.getByRole('listitem').count()).toBe(7)
          expect(await week.locator('[aria-current="date"]').count()).toBe(1)
          expect(await page.locator('.planned-card, .day-bars, .today-hero').count()).toBe(0)
          for (const link of await week.getByRole('link').all()) expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(hitSize(device))
        } else {
          // An iPad in portrait keeps its cards and has no structure on Today.
          expect(await planned.getByRole('listitem').count()).toBe(0)
          expect(await page.locator('.planned-card').evaluate((element) => getComputedStyle(element).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)')
        }

        await page.screenshot({ path: join(screenshots, `today-${device.name}-${colorScheme}.png`) })

        const scrollable = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight > 300)
        if (device.compact && scrollable) {
          // Scrolled: the large title has collapsed into the top bar.
          await page.evaluate(() => window.scrollTo(0, 400))
          await expect.poll(() => page.locator('.top-bar').getAttribute('data-collapsed')).toBe('')
          await page.waitForTimeout(250)
          await page.screenshot({ path: join(screenshots, `today-${device.name}-${colorScheme}-scrolled.png`) })
        }

        await context.close()
        expect(problems.list).toEqual([])
      })
    }
  }
})

describe('Navigation and sheets in each look', () => {
  for (const device of devices) {
    for (const colorScheme of ['light', 'dark'] as const) {
      it(`${device.name}, ${colorScheme}`, async () => {
        // Less motion: the slides and the sheets' rise are left out, so each screenshot is the screen at rest.
        const context = await browser.newContext({ ...device.options, baseURL: server.origin, colorScheme, reducedMotion: 'reduce', storageState: session })
        const problems = await watchForProblems(context, server.origin)
        const page = await context.newPage()
        const { width, height } = device.options.viewport!
        await openToday(page, device)

        // A workout pushed on the Library: its Back is in the top bar on a phone, above the page otherwise.
        await page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'Library', exact: true }).click()
        // On a computer a click picks the row for the inspector, and a second one opens the workout's page.
        const workoutLink = page.getByRole('main').getByRole('link', { name: /2×20 Threshold/u }).first()
        await (isDesktop(device) ? workoutLink.dblclick() : workoutLink.click())
        await page.waitForURL(/\/library\/workout\//u)
        const back = page.getByRole('main').getByRole('link', { name: 'Library', exact: true })
        const backBox = (await back.boundingBox())!
        expect(Math.min(backBox.width, backBox.height)).toBeGreaterThanOrEqual(hitSize(device))
        if (device.compact) expect(backBox.y).toBeLessThan(80)
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
        await page.screenshot({ path: join(screenshots, `workout-${device.name}-${colorScheme}.png`) })
        await back.click()
        await page.waitForURL((url) => url.pathname === '/library')

        // A sheet: from the bottom with a grabber on a phone, a card in the middle otherwise (on a computer, the dialog of two panes).
        await page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'Plan', exact: true }).click()
        // On a phone the Plan's + adds a workout on the day shown; elsewhere a rest day's row does.
        await (isPhone(device) ? page.getByRole('button', { name: 'Add workout', exact: true }) : page.getByRole('button', { name: /^Add a workout on/u }).first()).click()
        const sheet = page.getByRole('dialog', { name: 'Add a workout' })
        await sheet.waitFor()
        const panel = (await sheet.locator(isDesktop(device) ? '.picker-panel' : '[data-detent]').boundingBox())!
        if (device.compact) {
          expect(Math.abs(panel.y + panel.height - height)).toBeLessThan(2)
        } else {
          expect(Math.abs(panel.x + panel.width / 2 - width / 2)).toBeLessThan(2)
          expect(panel.y).toBeGreaterThan(8)
        }
        // The page under it is inert: the dialog is in the top layer, opened with showModal().
        expect(await page.evaluate(() => document.querySelector('dialog')?.matches(':modal'))).toBe(true)
        await page.screenshot({ path: join(screenshots, `add-sheet-${device.name}-${colorScheme}.png`) })
        await page.keyboard.press('Escape')
        await sheet.waitFor({ state: 'detached' })

        // An alert: a question before something is lost.
        await page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'Profile', exact: true }).click()
        // On a phone the household's account is a screen Profile pushes (its ⚙ opens it); on a computer it is on
        // Profile's Settings tab; otherwise it is on the page.
        if (device.compact) await page.getByRole('button', { name: 'Account' }).click()
        if (isDesktop(device)) await page.getByRole('navigation', { name: 'Profile' }).getByRole('link', { name: 'Settings' }).click()
        await page.getByRole('button', { name: 'Sign out everywhere' }).click()
        const alert = page.getByRole('alertdialog', { name: 'Sign out everywhere?' })
        await alert.waitFor()
        await page.screenshot({ path: join(screenshots, `alert-${device.name}-${colorScheme}.png`) })
        await alert.getByRole('button', { name: 'Cancel' }).click()
        await alert.waitFor({ state: 'detached' })

        await context.close()
        expect(problems.list).toEqual([])
      })
    }
  }
})
