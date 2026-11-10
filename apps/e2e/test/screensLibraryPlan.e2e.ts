import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { type Browser, type BrowserContext, type Locator, type Page, chromium } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type Device, devices, hitSize, isDesktop, screenshots } from './devices'
import { type RunningServer, startBuiltServer } from './server'
import { waitForWrites, watchForProblems } from './watch'

// The Library, a workout, the workout editor and the Plan in each look, light and dark: Hammy's iOS look
// on an iPhone and an iPad, Material 3 on an Android phone, and on a computer the flat desktop look (the
// Library as tables, the week as a board, the month as a grid). Screenshots go to
// E2E_SCREENSHOT_DIR next to Today's; the test checks what a screenshot can't be trusted to show: where
// the toolbar and the pinned actions sit, that the editor fills a phone's screen with Cancel and Save in
// its top bar, that a step can be dragged into place with a finger, and that nothing is wider than the screen.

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

/** A household with one rider, an FTP of 250 W, and two workouts on this week's Plan, made the way a person would make them. */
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

  const sections = page.getByRole('navigation', { name: 'Sections' })
  await sections.getByRole('link', { name: 'Profile', exact: true }).click()
  await page.getByLabel('Enter measured FTP').fill('250')
  await page.getByRole('button', { name: 'Save FTP' }).click()
  await page.getByTestId('current-ftp').getByText('250 W').waitFor()
  await waitForWrites(problems)

  await sections.getByRole('link', { name: 'Plan', exact: true }).click()
  const today = page.locator('li', { has: page.locator('.plan-date.today') })
  await today.getByRole('button', { name: /^Add a workout on/u }).click()
  await page.getByRole('dialog', { name: 'Add a workout' }).getByRole('button', { name: 'Add 2×20 Threshold' }).click()
  await page.getByRole('region', { name: 'Days of the week' }).getByText('2×20 Threshold').waitFor()
  await waitForWrites(problems)
  session = await context.storageState()
  await context.close()
  expect(problems.list).toEqual([])
}

/** The box of an element that is on the page. */
async function box(locator: Locator): Promise<{ x: number; y: number; width: number; height: number }> {
  const found = await locator.boundingBox()
  if (found === null) throw new Error(`${String(locator)} is not on the page`)
  return found
}

/**
 * The rows of the Add a workout sheet at their size: the name has room to read (a sweep of the whole row, not a one-
 * letter column), the details stay at a line or two, and Add is the small round button, not a stretched one.
 */
async function addRowsAreCompact(dialog: Locator, device: Device): Promise<void> {
  const { width } = device.options.viewport!
  const row = await box(dialog.locator('.choice-row').first())
  const name = await box(dialog.locator('.choice-row').first().locator('.choice-text b'))
  const details = await box(dialog.locator('.choice-row').first().locator('.choice-text .t'))
  const add = await box(dialog.locator('.choice-row').first().locator('.choice-add'))
  const chart = await box(dialog.locator('.choice-row').first().locator('.choice-chart'))
  expect(name.width, 'the name has room to read').toBeGreaterThanOrEqual(Math.min(160, width * 0.35))
  expect(name.width, 'the name takes the middle of the row').toBeGreaterThan(row.width * 0.3)
  expect(name.height, 'the name stays on a line or two').toBeLessThan(60)
  expect(details.height, 'the details stay on a line or two').toBeLessThan(60)
  expect(add.width, 'Add is a small round button').toBeLessThanOrEqual(60)
  expect(add.height).toBeLessThanOrEqual(60)
  expect(row.height, 'the row is a normal row').toBeLessThan(100)
  const clipped = await dialog.locator('.choice-list').first().evaluate((list) => list.scrollHeight - list.clientHeight)
  expect(clipped, 'the list is as tall as its rows: the sheet scrolls, the list does not clip').toBeLessThanOrEqual(1)
  expect(chart.x + chart.width, 'chart, then name, then Add, left to right').toBeLessThanOrEqual(name.x + 1)
  expect(name.x + name.width).toBeLessThanOrEqual(add.x + 1)
  expect(add.x + add.width).toBeLessThanOrEqual(row.x + row.width + 1)
}

async function noWiderThanTheScreen(page: Page, device: Device): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(device.options.viewport!.width)
}

/** The steps as the editor lists them, top to bottom, by what doesn't change with their place (a title does: the first step is the warm-up). */
function stepTitles(page: Page): Promise<string[]> {
  return page
    .getByRole('list', { name: 'Steps' })
    .locator('.step-main')
    .evaluateAll((rows) => rows.map((row) => `${row.querySelector('.step-text span')?.textContent ?? ''} ${row.querySelector('.step-time')?.textContent ?? ''}`))
}

/**
 * Drags the handle of the step row `from` (0 first) down by `rows` rows with one finger, through Chrome's
 * own touch input: touchstart, touchmove, touchend, as a phone sends them.
 */
async function dragStepWithFinger(page: Page, from: number, rows: number): Promise<void> {
  const handles = page.getByRole('list', { name: 'Steps' }).getByTestId('drag-handle')
  await handles.nth(from).scrollIntoViewIfNeeded()
  const start = await box(handles.nth(from))
  const row = await box(page.getByRole('list', { name: 'Steps' }).locator('[data-row-id]').nth(from))
  const x = start.x + start.width / 2
  const y = start.y + start.height / 2
  const cdp = await page.context().newCDPSession(page)
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', at: number) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y: at, id: 1 }] })
  await touch('touchStart', y)
  const distance = row.height * rows + row.height * 0.3
  for (let step = 1; step <= 8; step += 1) await touch('touchMove', y + (distance * step) / 8)
  await touch('touchEnd', y + distance)
  await cdp.detach()
}

describe('The Library, a workout, the editor and the Plan in each look', () => {
  // The tests below run in order, after this one, on the household it makes.
  it('starts with a household that has an FTP and a workout planned for today', seedHousehold)

  for (const device of devices) {
    for (const colorScheme of ['light', 'dark'] as const) {
      it(`${device.name}, ${colorScheme}`, async () => {
        // Less motion: the slides and the sheets' rise are left out, so each screenshot is the screen at rest.
        const context = await browser.newContext({ ...device.options, baseURL: server.origin, colorScheme, reducedMotion: 'reduce', storageState: session })
        const problems = await watchForProblems(context, server.origin)
        const page = await context.newPage()
        const { width, height } = device.options.viewport!
        const shot = (name: string) => page.screenshot({ path: join(screenshots, `${name}-${device.name}-${colorScheme}.png`) })
        const tabBar = page.getByRole('navigation', { name: 'Sections' })

        // ---------- the Library: large title, + in the toolbar, the sections as a segmented control, search, filter menus, cards ----------
        await page.goto('/library')
        await page.getByRole('heading', { level: 1, name: 'Library' }).waitFor()
        await page.getByRole('main').getByRole('link', { name: /2×20 Threshold/u }).first().waitFor()
        await noWiderThanTheScreen(page, device)
        const add = page.getByRole('button', { name: 'Add workout', exact: true })
        const addBox = await box(add)
        expect(Math.min(addBox.width, addBox.height)).toBeGreaterThanOrEqual(hitSize(device))
        if (device.compact) {
          // In the top bar, at its trailing edge.
          expect(addBox.y).toBeLessThan(64)
          expect(addBox.x + addBox.width).toBeGreaterThan(width - 70)
        }
        expect(await page.getByRole('tablist', { name: 'Library sections' }).getByRole('tab').allTextContents()).toEqual(['Curated', 'Collections', 'My workouts · 0'])
        for (const filter of ['Focus', 'Duration', 'TSS']) await page.getByRole('button', { name: new RegExp(`^${filter}: `, 'u') }).waitFor()
        if (isDesktop(device)) {
          // A table, a row a workout, with its columns named; the sections are tabs in the page's bar.
          const table = page.getByRole('table', { name: 'Curated' })
          expect(await table.getByRole('columnheader').allTextContents()).toEqual(['Name', 'Focus', 'Profile', 'Time', 'IF', 'TSS', 'Actions'])
          expect(await table.locator('tbody tr').count()).toBeGreaterThanOrEqual(10)
          const row = table.getByRole('row', { name: /2×20 Threshold/u })
          // The focus, the profile (a picture), the length, and IF and TSS at the rider's FTP; the last cell is the row's ⋯.
          expect((await row.getByRole('cell').allTextContents()).slice(0, 5)).toEqual(['Threshold', '', '1:10:00', '0.86', '87'])
          expect((await box(row)).height).toBeLessThanOrEqual(46)
          const bar = await box(page.locator('.page-head'))
          const tabs = await box(page.getByRole('tablist', { name: 'Library sections' }))
          expect(tabs.y).toBeGreaterThanOrEqual(bar.y)
          expect(tabs.y + tabs.height).toBeLessThanOrEqual(bar.y + bar.height + 1)
          expect(await page.locator('.workout-card').count()).toBe(0)
        } else {
          expect(await page.getByRole('region', { name: 'Curated' }).getByRole('article').count()).toBeGreaterThanOrEqual(10)
          expect(await page.getByRole('table').count()).toBe(0)
        }
        await shot('library')

        // A filter menu open, then a filter on.
        await page.getByRole('button', { name: 'Focus: All' }).click()
        const focus = page.getByRole('menu', { name: 'Focus' })
        await focus.waitFor()
        const menuBox = await box(focus)
        expect(menuBox.x).toBeGreaterThanOrEqual(0)
        expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(width)
        await shot('library-filter')
        await focus.getByRole('menuitemradio', { name: 'Threshold' }).click()
        const listed = isDesktop(device) ? page.getByRole('table', { name: 'Curated' }).locator('tbody tr') : page.getByRole('region', { name: 'Curated' }).getByRole('article')
        await expect.poll(() => listed.count()).toBe(2)
        if (isDesktop(device)) await shot('library-filtered')
        await page.getByRole('button', { name: 'Clear' }).click()

        await page.getByRole('tab', { name: 'Collections' }).click()
        await page.waitForURL((url) => url.pathname === '/library/collections')
        await page.getByRole('main').getByRole('link', { name: /FTP Builder/u }).first().waitFor()
        await noWiderThanTheScreen(page, device)
        if (isDesktop(device)) {
          const table = page.getByRole('table', { name: 'Collections' })
          expect(await table.getByRole('columnheader').allTextContents()).toEqual(['Collection', 'Goals', 'Weeks', 'Rides a week', 'Hours a week', 'Shape'])
          expect(await page.getByTestId('collection-count').textContent()).toBe(`${await table.locator('tr[data-collection]').count()} collections`)
          expect(await page.getByRole('button', { name: 'New collection' }).count()).toBe(1)
        }
        await shot('library-collections')
        if (isDesktop(device)) {
          // My workouts with none yet: a quiet line and what to do, no card.
          await page.getByRole('tab', { name: /^My workouts/u }).click()
          await page.getByRole('heading', { name: 'Nothing of your own yet' }).waitFor()
          expect(await page.locator('.empty-card').evaluate((element) => getComputedStyle(element).backgroundColor)).toBe('rgba(0, 0, 0, 0)')
          await shot('library-mine-empty')
        }
        await page.getByRole('tab', { name: 'Curated' }).click()
        await page.waitForURL((url) => url.pathname === '/library')

        // ---------- a workout: pushed, its ⋯ and Back in the top bar on a phone, Edit a copy pinned at the bottom ----------
        await page.getByRole('main').getByRole('link', { name: /2×20 Threshold/u }).first().click()
        await page.waitForURL(/\/library\/workout\//u)
        await page.getByRole('heading', { level: 2, name: '2×20 Threshold' }).waitFor()
        await noWiderThanTheScreen(page, device)
        const pinned = page.getByTestId('pinned-actions')
        const editCopy = pinned.getByRole('button', { name: 'Edit a copy' })
        const pinnedBox = await box(pinned)
        if (device.compact) {
          // In reach of the thumb: just above the tab bar, and there whatever the scroll.
          const barTop = (await box(tabBar)).y
          expect(pinnedBox.y + pinnedBox.height).toBeLessThanOrEqual(barTop)
          expect(barTop - (pinnedBox.y + pinnedBox.height)).toBeLessThan(40)
        }
        expect((await box(editCopy)).height).toBeGreaterThanOrEqual(hitSize(device))
        await shot('workout-detail')
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
        await page.waitForTimeout(150)
        if (device.compact) {
          await expect.poll(() => page.locator('.top-bar').getAttribute('data-collapsed')).toBe('')
          expect(await page.locator('.top-bar-title').getAttribute('data-title')).toBe('2×20 Threshold')
          expect(Math.abs((await box(pinned)).y - pinnedBox.y)).toBeLessThan(2)
        }
        await shot('workout-detail-scrolled')

        // ---------- the editor: a full-screen sheet on a phone with Cancel and Save in its top bar ----------
        await editCopy.click()
        const editor = page.getByRole('dialog', { name: 'Edit a copy' })
        await editor.waitFor()
        const panel = await box(editor.locator('.editor-panel'))
        if (device.compact) {
          expect(panel.x).toBe(0)
          expect(panel.y).toBe(0)
          expect(panel.width).toBe(width)
          expect(panel.height).toBe(height)
        } else {
          expect(Math.abs(panel.x + panel.width / 2 - width / 2)).toBeLessThan(2)
        }
        for (const name of ['Cancel', 'Save workout']) {
          const button = await box(editor.getByRole('button', { name }))
          expect(button.y - panel.y).toBeLessThan(70)
          expect(button.height).toBeGreaterThanOrEqual(Math.min(40, hitSize(device)))
        }
        expect(await page.evaluate(() => document.querySelector('dialog.editor')?.matches(':modal'))).toBe(true)
        await shot('editor')

        // A step's details: a sheet with detents on a phone, beside the steps at regular widths.
        await editor.getByRole('list', { name: 'Steps' }).locator('.step-main').first().click()
        const details = page.getByRole('region', { name: 'Step details' })
        await details.waitFor()
        if (device.compact) {
          const sheet = page.getByRole('dialog').filter({ has: details })
          const sheetPanel = await box(sheet.locator('[data-detent]'))
          expect(await sheet.locator('[data-detent]').getAttribute('data-detent')).toBe('medium')
          expect(Math.abs(sheetPanel.y + sheetPanel.height - height)).toBeLessThan(2)
          expect(sheetPanel.height).toBeLessThanOrEqual(height / 2 + 1)
          await shot('editor-step')
          await page.keyboard.press('Escape')
          await details.waitFor({ state: 'detached' })
        } else {
          await shot('editor-step')
        }

        // Reordering with a finger, by the handle: the first step goes below the second.
        if (device.options.hasTouch === true) {
          const before = await stepTitles(page)
          await dragStepWithFinger(page, 0, 1)
          await expect.poll(() => stepTitles(page)).toEqual([before[1], before[0], ...before.slice(2)])
          // Moved, not selected: on a phone no sheet came up.
          if (device.compact) expect(await details.count()).toBe(0)
        }

        await editor.getByRole('button', { name: 'Cancel' }).click()
        const discard = page.getByRole('alertdialog', { name: 'Discard your changes?' })
        if (device.options.hasTouch === true) {
          await discard.getByRole('button', { name: 'Discard' }).click()
        }
        await editor.waitFor({ state: 'detached' })

        // ---------- the Plan: Week and Month, the week stepper, the days as a grouped list ----------
        await tabBar.getByRole('link', { name: 'Plan', exact: true }).click()
        await page.getByTestId('week-range').waitFor()
        await noWiderThanTheScreen(page, device)
        const addWorkout = await box(page.getByRole('button', { name: 'Add workout', exact: true }))
        if (device.compact) {
          expect(addWorkout.y).toBeLessThan(64)
          expect(addWorkout.x + addWorkout.width).toBeGreaterThan(width - 70)
        }
        const days = page.getByRole('region', { name: 'Days of the week' })
        // On a computer the bar names the week before the plan is in: wait for the days themselves.
        await days.locator('li[data-day]').first().waitFor()
        expect(await days.locator('li[data-day]').count()).toBe(7)
        if (isDesktop(device)) {
          // A board: the seven days side by side, today's workout in its column with its load at the foot, and the bar stepping the weeks.
          const columns = await Promise.all((await days.locator('li[data-day]').all()).map((day) => box(day)))
          for (const [index, column] of columns.entries()) {
            expect(column.y).toBe(columns[0]!.y)
            if (index > 0) expect(column.x).toBeGreaterThan(columns[index - 1]!.x)
          }
          const todayColumn = days.locator('li.today')
          await todayColumn.getByRole('link', { name: /2×20 Threshold/u }).waitFor()
          expect(await todayColumn.getByTestId('day-load').textContent()).toBe('Planned87')
          const bar = await box(page.locator('.page-head'))
          for (const name of ['Previous week', 'Next week', 'Today']) {
            const button = await box(page.getByRole('button', { name, exact: true }))
            expect(button.y).toBeGreaterThanOrEqual(bar.y)
            expect(button.y + button.height).toBeLessThanOrEqual(bar.y + bar.height)
            expect(Math.min(button.width, button.height)).toBeGreaterThanOrEqual(hitSize(device))
          }
        } else {
          expect(await page.locator('.week-board').count()).toBe(0)
        }
        await shot('plan-week')

        // A workout's row: its ⋯ menu.
        await days.getByRole('button', { name: 'Actions for 2×20 Threshold' }).evaluate((button: HTMLButtonElement) => button.click())
        await page.getByRole('menu', { name: '2×20 Threshold' }).waitFor()
        await shot('plan-row-menu')
        await page.keyboard.press('Escape')

        await page.getByRole('radio', { name: 'Month' }).click()
        await page.getByTestId('month-title').waitFor()
        await noWiderThanTheScreen(page, device)
        if (device.compact) {
          // The month fits a phone: seven days across, each big enough to tap.
          const cell = await box(page.locator('.calendar .day').first())
          expect(cell.width).toBeGreaterThanOrEqual(40)
          expect(cell.height).toBeGreaterThanOrEqual(40)
        }
        if (isDesktop(device)) {
          // A grid whose days name their workouts; the chosen day's workouts are in the list beside it.
          const todayCell = page.locator('.day-cell.today')
          expect(await todayCell.locator('.day-chip').allTextContents()).toEqual(['Today: 2×20 Threshold'])
          const grid = await box(page.locator('.month-grid'))
          const side = await box(page.locator('.month-side'))
          expect(side.x).toBeGreaterThan(grid.x + grid.width)
          await page.getByRole('region', { name: /Today$/u }).getByRole('link', { name: /2×20 Threshold/u }).waitFor()
        }
        await shot('plan-month')
        if (isDesktop(device)) {
          // A week with nothing on it: the board stays, under one quiet line.
          await page.getByRole('radio', { name: 'Week' }).click()
          await page.getByRole('button', { name: 'Next week' }).click()
          await page.getByRole('region', { name: 'Nothing planned this week' }).waitFor()
          expect(await days.locator('li[data-day]').count()).toBe(7)
          await shot('plan-week-empty')
          await page.getByRole('button', { name: 'Today', exact: true }).click()
          await days.getByText('2×20 Threshold').waitFor()
          await page.getByRole('radio', { name: 'Month' }).click()
        }
        await page.getByRole('radio', { name: 'Week' }).click()
        await page.getByTestId('week-range').waitFor()

        // ---------- Add a workout, from the toolbar and from a day's +: each row is a chart, a name and details, and a small Add ----------
        for (const entry of ['toolbar', 'day'] as const) {
          if (entry === 'toolbar') await page.getByRole('button', { name: 'Add workout', exact: true }).click()
          else await days.getByRole('button', { name: /^Add a workout on/u }).first().click()
          const picker = page.getByRole('dialog', { name: 'Add a workout' })
          await picker.waitFor()
          for (const [tab, name] of [['Curated', 'curated'], ['Collections', 'collections']] as const) {
            // The tabs scroll with the sheet's body, so after a long list they can sit under its header: click without scrolling.
            await picker.getByRole('tab', { name: tab }).evaluate((button: HTMLButtonElement) => button.click())
            await picker.locator('.choice-row').first().waitFor()
            await addRowsAreCompact(picker, device)
            if (entry === 'toolbar') {
              await page.waitForTimeout(300)
              await shot(`plan-add-${name}`)
            }
          }
          await picker.getByRole('tab', { name: 'My workouts' }).evaluate((button: HTMLButtonElement) => button.click())
          await page.keyboard.press('Escape')
          await picker.waitFor({ state: 'detached' })
        }

        // ---------- Add one week of a collection to the Plan: the week stepper, from this week on ----------
        // On Android a closed sheet takes its history entry off a moment later: let that step back land before going elsewhere.
        await page.waitForFunction(() => (history.state as { openhammy?: { sheet?: string } } | null)?.openhammy?.sheet === undefined)
        await page.goto('/library/collection/ftp-builder-8')
        await page.getByRole('button', { name: 'Add Week 2 to Plan' }).click()
        const addWeek = page.getByRole('dialog', { name: 'Add Week 2 to Plan' })
        await addWeek.waitFor()
        const stepper = addWeek.getByRole('group', { name: 'Start week' })
        await stepper.waitFor()
        const startsOn = await stepper.getByTestId('start-week-range').textContent()
        await stepper.getByRole('button', { name: 'Next week' }).click()
        await stepper.getByRole('button', { name: 'Next week' }).click()
        await stepper.getByRole('button', { name: 'Next week' }).click()
        expect(await stepper.getByTestId('start-week-range').textContent()).not.toBe(startsOn)
        await stepper.getByTestId('start-week-relative').filter({ hasText: /^In \d+ weeks$/u }).waitFor()
        await noWiderThanTheScreen(page, device)
        const weekPanel = await box(addWeek.locator('> div, [data-detent]').first())
        expect(weekPanel.x).toBeGreaterThanOrEqual(-1)
        expect(weekPanel.x + weekPanel.width).toBeLessThanOrEqual(width + 1)
        const stepperBox = await box(stepper)
        expect(stepperBox.x).toBeGreaterThanOrEqual(weekPanel.x - 1)
        expect(stepperBox.x + stepperBox.width).toBeLessThanOrEqual(weekPanel.x + weekPanel.width + 1)
        await shot('plan-add-week')
        await addWeek.getByRole('button', { name: 'Cancel' }).click()
        await addWeek.waitFor({ state: 'detached' })

        await context.close()
        expect(problems.list).toEqual([])
      })
    }
  }
})
