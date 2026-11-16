import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { type Browser, type BrowserContext, type Page, chromium } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type Device, devices, hitSize, isDesktop, isPhone, isWide, screenshots, waitForToday } from './devices'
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
  // The seeding window is a computer's: the Plan's heading adds a workout on the day shown, today.
  await page.getByRole('button', { name: 'Add workout', exact: true }).first().click()
  // The seeding window is a computer's: the dialog's row is picked, then added from its foot.
  const picker = page.getByRole('dialog', { name: 'Add a workout' })
  await picker.getByRole('button', { name: /^2×20 Threshold/u }).click()
  await picker.getByRole('button', { name: 'Add 2×20 Threshold' }).click()
  await page.getByTestId('plan-day-card').getByText('2×20 Threshold').waitFor()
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
          // The desktop look: a narrow sidebar on its own surface, the grouped grey page with the blue hero and white cards on it.
          expect(box.width).toBeLessThanOrEqual(208)
          const surface = (selector: string) => page.locator(selector).first().evaluate((element) => getComputedStyle(element).backgroundColor)
          expect(await surface('.sidebar')).not.toBe(background)
          expect(await surface('.tw-hero')).not.toBe('rgba(0, 0, 0, 0)')
          expect(await surface('.tw-card')).not.toBe(await surface('.main'))
          expect(await page.evaluate(() => getComputedStyle(document.querySelector('.app')!).fontSize)).toBe('14px')
          // What to set up first is one line across the page, between the hero and the cards.
          const plannedBox = (await planned.boundingBox())!
          const first = (await page.getByTestId('today-first-ride').boundingBox())!
          expect(first.y).toBeGreaterThanOrEqual(plannedBox.y + plannedBox.height - 1)
          expect(first.width).toBeGreaterThan(plannedBox.width / 2)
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
          // An iPad in portrait or landscape: the blue hero, then the cards on the grouped grey.
          expect(await planned.getByRole('listitem').count()).toBe(0)
          expect(await page.locator('.tw-card').first().evaluate((element) => getComputedStyle(element).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)')
          // Before the first ride, with what to set up first above the cards, Today still fits the screen without scrolling.
          await page.getByTestId('today-first-ride').waitFor()
          expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(device.options.viewport!.height)
        }

        if (!isPhone(device)) {
          // The cards' tops line up across the columns: Coming up with the week's TSS, then Recent rides with FTP. Where the width is one
          // column's (an iPad in portrait) Coming up is above, the week and FTP side by side, then Recent rides.
          const place = async (id: string) => (await page.getByTestId(id).boundingBox())!
          const [coming, week, recent, ftp] = [await place('today-coming-up'), await place('today-this-week'), await place('today-recent'), await place('today-ftp')]
          if (device.options.viewport!.width > 1100) {
            expect(Math.abs(coming.y - week.y)).toBeLessThanOrEqual(1)
            expect(Math.abs(recent.y - ftp.y)).toBeLessThanOrEqual(1)
            expect(week.x).toBeGreaterThanOrEqual(coming.x + coming.width)
            expect(recent.y).toBeGreaterThanOrEqual(coming.y + coming.height - 1)
          } else {
            expect(Math.abs(week.y - ftp.y)).toBeLessThanOrEqual(1)
            expect(week.y).toBeGreaterThanOrEqual(coming.y + coming.height - 1)
            expect(recent.y).toBeGreaterThanOrEqual(week.y + week.height - 1)
          }
          // The household has one workout planned and no FTP: Coming up is all suggestions, in black and white.
          expect(await page.getByTestId('today-suggestion').count()).toBe(3)
          expect(await page.getByTestId('today-suggestion').first().locator('.chart').evaluate((element) => getComputedStyle(element).filter)).toContain('grayscale')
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
        // On a phone and a wide screen the Plan's + adds a workout on the day shown; on an iPad in portrait a rest day's row does.
        await (isPhone(device) || isWide(device) ? page.getByRole('button', { name: 'Add workout', exact: true }).first() : page.getByRole('button', { name: /^Add a workout on/u }).first()).click()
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

describe('Today on an iPad, with a plan and rides', () => {
  // Last in the file: it gives the household an FTP, three planned rides and three ridden, one of them ended early, which
  // the looks above do not expect.
  it('gives the household an FTP, three planned rides and three ridden, one ended early', async () => {
    const context = await browser.newContext({ baseURL: server.origin, storageState: session })
    const page = await context.newPage()
    await page.goto('/')
    await page.evaluate(async () => {
      const call = async (method: string, path: string, body: unknown) => {
        const response = await fetch(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
        if (!response.ok) throw new Error(`${path}: ${response.status} ${await response.text()}`)
      }
      const profile = ((await (await fetch('/api/profiles')).json()) as { profiles: { id: string }[] }).profiles[0]!.id
      await call('POST', `/api/profiles/${profile}/ftp-entries`, { id: crypto.randomUUID(), entry_date: new Date(Date.now() - 10 * 86400e3).toISOString(), watts: 250 })
      const workout = crypto.randomUUID()
      const steps = [[600, 0.55], [720, 0.9], [300, 0.5], [720, 0.9], [300, 0.5], [720, 0.9], [600, 0.5]] as const
      const document = { schemaVersion: 1, structure: { steps: steps.map(([seconds, target]) => ({ seconds, target, type: 'steady' })), targetMode: 'relative', tolerance: 0.05 } }
      const name = 'Long Ride 120 + Sweet Spot' // as long as the catalog's names, too long for one line on an iPad
      await call('PUT', `/api/profiles/${profile}/workouts/${workout}`, { base_revision: 0, name, focus: 'Sweet Spot', detail: 'Three blocks', document })
      for (const days of [1, 2, 4]) {
        await call('PUT', `/api/profiles/${profile}/plan-entries/${crypto.randomUUID()}`, {
          base_revision: 0, day: new Date(Date.now() + days * 86400e3).toLocaleDateString('en-CA'), workout_source: 'mine', workout_id: workout, name, focus: 'Sweet Spot', detail: 'Three blocks', document, ride_id: null,
        })
      }
      for (const [ending, daysAgo, seconds] of [['ended_early', 1, 1200], ['completed', 2, 3960], ['completed', 3, 3960]] as const) {
        const ride = crypto.randomUUID()
        await call('PUT', `/api/profiles/${profile}/rides/${ride}`, {
          id: ride, schema_version: 1, ftp_watts: 250, source: 'trainer', ending, started_at: new Date(Date.now() - daysAgo * 86400e3).toISOString(),
          workout_id: workout, workout_name: name, planned_seconds: 3960, tolerance: 0.05, duration_seconds: seconds,
          summary: { duration: seconds, powerCoverage: 1, ftpWatts: 250, averagePower: 180, normalizedPower: 200, intensityFactor: 0.8, trainingStressScore: 25, workKilojoules: 600 },
          step_results: { tolerance: 0.05, controlledResistance: true, steps: [], spans: [] }, events: [], sample_count: 0, calc_version: 1,
        })
      }
    })
    await context.close()
  })

  const iPads = devices.filter((each) => each.platform === 'ios' && !isPhone(each))
  const landscape = iPads.find((each) => each.name === 'ipad-landscape')!
  // The 13-inch iPad in landscape: wider, with its tiles as narrow as the 11-inch's.
  iPads.push({ ...landscape, name: 'ipad13-landscape', options: { ...landscape.options, viewport: { width: 1366, height: 1024 } } })
  for (const device of iPads) {
    it(`${device.name}: Today fits the screen and each pill sits on the line of its figures`, async () => {
      const context = await browser.newContext({ ...device.options, baseURL: server.origin, storageState: session })
      const problems = await watchForProblems(context, server.origin)
      const page = await context.newPage()
      await openToday(page, device)
      const pills = page.locator('.tw-tile .tw-pill')
      await page.getByTestId('today-recent').locator('.tw-pill', { hasText: 'Ended early' }).waitFor()
      await page.getByTestId('today-coming-up').locator('.tw-pill', { hasText: 'tomorrow' }).waitFor()
      await page.screenshot({ path: join(screenshots, `today-${device.name}-planned.png`) })

      expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(device.options.viewport!.height)
      for (const pill of await pills.all()) {
        const inline = await pill.evaluate((element) => {
          const box = element.getBoundingClientRect()
          const figures = element.previousElementSibling!.getBoundingClientRect()
          return Math.abs(box.top + box.height / 2 - (figures.top + figures.height / 2)) < 6 && box.left >= figures.right - 1
        })
        expect(inline).toBe(true)
      }
      await context.close()
      expect(problems.list).toEqual([])
    })
  }
})
