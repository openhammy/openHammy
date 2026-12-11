import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { type Browser, type BrowserContext, type Locator, type Page, chromium } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type Device, devices, hitSize, isDesktop, isPhone, isWide, screenshots } from './devices'
import { type RunningServer, startBuiltServer } from './server'
import { waitForWrites, watchForProblems } from './watch'

// The Library, a workout, the workout editor and the Plan in each look, light and dark: Hammy's iOS look
// on an iPhone and an iPad, Material 3 on an Android phone, and on a computer the flat desktop look (the
// Library as tables, and the inspector at the right edge for the row that is picked; a workout's page
// under a bar with its add-to-day inspector, the editor as a page with the step's details in the
// inspector, and Add a workout as a dialog of two panes). The Plan is a column beside a pane on every
// wide screen, a computer and an iPad in landscape alike: the week's strip, the day's card and Coming
// up beside the workout or the month's calendar. Screenshots go to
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

/**
 * The inspector at rest: in the shell's slot at the window's right edge, 332 px wide and as tall as the window, with
 * the page ending where it begins (`beside`: something of the page that reaches its right edge).
 */
async function inspectorSitsBesideThePage(page: Page, device: Device, inspector: Locator, beside: Locator): Promise<void> {
  const { width, height } = device.options.viewport!
  const pane = await box(inspector)
  expect(pane.width).toBe(332)
  expect(pane.x + pane.width).toBe(width)
  expect(pane.y).toBe(0)
  expect(pane.height).toBe(height)
  const content = await box(beside)
  expect(content.x + content.width).toBeLessThanOrEqual(pane.x)
  expect(await inspector.evaluate((element) => element.parentElement?.className)).toBe('inspector-slot')
  // Its bar lines up with the page's.
  expect((await box(inspector.locator('.pane-head'))).height).toBe((await box(page.locator('.page-head'))).height)
  await noWiderThanTheScreen(page, device)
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
          // A collection's row, picked: the inspector says what it is for and how big it is, and puts it on the Plan.
          const table = page.getByRole('table', { name: 'Collections' })
          await table.locator('tr[data-collection="ftp-builder-8"]').getByRole('link').click()
          await page.waitForURL((url) => url.searchParams.get('collection') === 'ftp-builder-8')
          const collection = page.getByRole('complementary', { name: 'Collection' })
          await collection.getByRole('heading', { level: 3, name: 'FTP Builder · 8 weeks' }).waitFor()
          await collection.getByTestId('collection-plan-status').getByText('Not on your Plan yet').waitFor()
          await collection.getByRole('button', { name: 'Add to Plan' }).waitFor()
          await inspectorSitsBesideThePage(page, device, collection, table)
          await shot('library-collection-inspector')
          await page.keyboard.press('Escape')
          await collection.waitFor({ state: 'detached' })
          await page.waitForURL((url) => url.search === '')
        }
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
        if (isDesktop(device)) {
          // On a computer a click picks the row first: the inspector shows the workout beside the table.
          const table = page.getByRole('table', { name: 'Curated' })
          const row = table.getByRole('row', { name: /2×20 Threshold/u })
          await row.getByRole('link').click()
          await page.waitForURL((url) => url.pathname === '/library' && url.searchParams.has('workout'))
          const workout = page.getByRole('complementary', { name: 'Workout' })
          await workout.getByRole('heading', { level: 3, name: '2×20 Threshold' }).waitFor()
          expect(await workout.getByLabel('Planned load').locator('div').allTextContents()).toEqual(['Duration1:10:00', 'IF0.86', 'TSS87', 'Peak243 W'])
          expect(await workout.getByRole('region', { name: 'Structure' }).getByRole('listitem').count()).toBeGreaterThanOrEqual(4)
          expect(await row.getAttribute('data-selected')).toBe('')
          expect(await row.evaluate((element) => getComputedStyle(element).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)')
          await inspectorSitsBesideThePage(page, device, workout, table)
          for (const name of ['Add to Plan', 'Edit a copy']) expect((await box(workout.getByRole('button', { name, exact: true }))).height).toBeGreaterThanOrEqual(hitSize(device))
          await shot('library-inspector')

          // The arrow keys move the selection down the table, and the inspector follows.
          await page.keyboard.press('ArrowDown')
          await expect.poll(() => workout.getByRole('heading', { level: 3 }).textContent()).not.toBe('2×20 Threshold')
          await page.keyboard.press('ArrowUp')
          await workout.getByRole('heading', { level: 3, name: '2×20 Threshold' }).waitFor()

          // Add to Plan: the days of this week, in the inspector.
          await workout.getByRole('button', { name: 'Add to Plan' }).click()
          const chooser = workout.getByRole('region', { name: 'Add 2×20 Threshold to a day' })
          expect(await chooser.getByRole('button', { name: /^Add to / }).count()).toBe(7)
          const today = chooser.locator('.day-pick', { hasText: 'Today' })
          expect(await today.textContent()).toContain('2×20 Threshold')
          expect((await box(today)).height).toBeGreaterThanOrEqual(hitSize(device))
          await shot('library-inspector-add')
          await chooser.getByRole('button', { name: 'Cancel' }).click()
          await chooser.waitFor({ state: 'detached' })

          // Escape closes it; then its page, from Details.
          await page.keyboard.press('Escape')
          await workout.waitFor({ state: 'detached' })
          await page.waitForURL((url) => url.pathname === '/library' && url.search === '')
          await row.getByRole('link').click()
          await workout.getByRole('link', { name: 'Details' }).click()
        } else {
          await page.getByRole('main').getByRole('link', { name: /2×20 Threshold/u }).first().click()
        }
        await page.waitForURL(/\/library\/workout\//u)
        await page.getByRole('heading', { level: 2, name: '2×20 Threshold' }).waitFor()
        await noWiderThanTheScreen(page, device)
        const phone = isPhone(device)
        const pinned = page.getByTestId('pinned-actions')
        // A phone has no bar of buttons over its tab bar: Ride is the top bar's prominent button and Edit a copy is in the ⋯ menu.
        const rideButton = page.getByTestId('ride-button')
        const editCopy = phone ? page.getByRole('menuitem', { name: 'Edit a copy' }) : pinned.getByRole('button', { name: 'Edit a copy' })
        const pinnedBox = phone ? await box(rideButton) : await box(pinned)
        if (phone) {
          expect(await pinned.count()).toBe(0)
          expect(pinnedBox.y, 'Ride is in the top bar').toBeLessThan(80)
          expect(Math.min(pinnedBox.width, pinnedBox.height)).toBeGreaterThanOrEqual(device.platform === 'android' ? 40 : 44)
        } else if (device.compact) {
          // In reach of the thumb: just above the tab bar, and there whatever the scroll.
          const barTop = (await box(tabBar)).y
          expect(pinnedBox.y + pinnedBox.height).toBeLessThanOrEqual(barTop)
          expect(barTop - (pinnedBox.y + pinnedBox.height)).toBeLessThan(40)
        }
        if (!phone) expect((await box(editCopy)).height).toBeGreaterThanOrEqual(hitSize(device))
        if (isDesktop(device)) {
          // A page under a bar: the way back, the workout's name and its actions in the bar's 56 px.
          const bar = await box(page.locator('.page-head'))
          expect(bar.y).toBe(0)
          expect(bar.height).toBe(56)
          const back = page.locator('.page-head [data-nav-back]')
          expect(await back.textContent()).toBe('Library')
          for (const part of [back, pinned, page.getByRole('button', { name: 'More for 2×20 Threshold' })]) {
            const partBox = await box(part)
            expect(partBox.y).toBeGreaterThanOrEqual(bar.y)
            expect(partBox.y + partBox.height).toBeLessThanOrEqual(bar.y + bar.height)
          }
          // The steps are a table, with the watts at the rider's FTP in their own column.
          const structure = page.getByRole('table', { name: 'Structure' })
          expect(await structure.getByRole('columnheader').allTextContents()).toEqual(['Block', 'Target', 'Power at FTP 250 W', 'Time'])
          expect(await structure.getByRole('row', { name: /^Repeat ×2/u }).getByRole('cell').allTextContents()).toEqual(['20:00 Z4 + 5:00 Z1', '', '50:00'])
          expect(await structure.getByRole('row', { name: /^Interval · Z4/u }).getByRole('cell').allTextContents()).toEqual(['97%', '243 W', '20:00'])
          expect(await page.locator('.structure-list').count()).toBe(0)
          // The inspector puts it on a day of the week and says how its time splits between the zones.
          const addToPlan = page.getByRole('complementary', { name: 'Add to Plan' })
          const chooser = addToPlan.getByRole('region', { name: 'Add 2×20 Threshold to a day' })
          expect(await chooser.getByRole('button', { name: /^Add to / }).count()).toBe(7)
          expect(await chooser.locator('.day-pick', { hasText: 'Today' }).textContent()).toContain('2×20 Threshold')
          expect(await addToPlan.getByRole('region', { name: 'Time in zone' }).getByRole('listitem').allTextContents()).toEqual(['Z1 Active recovery19:00', 'Z2 Endurance11:00', 'Z4 Threshold40:00'])
          await inspectorSitsBesideThePage(page, device, addToPlan, structure)
          // Add to Plan in the bar puts the inspector away and brings it back.
          const toggle = pinned.getByRole('button', { name: 'Add to Plan' })
          expect(await toggle.getAttribute('aria-expanded')).toBe('true')
          await toggle.click()
          await addToPlan.waitFor({ state: 'detached' })
          expect(await toggle.getAttribute('aria-expanded')).toBe('false')
          await toggle.click()
          await addToPlan.waitFor()
        }
        await shot('workout-detail')
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
        await page.waitForTimeout(150)
        if (device.compact) {
          await expect.poll(() => page.locator('.top-bar').getAttribute('data-collapsed')).toBe('')
          expect(await page.locator('.top-bar-title').getAttribute('data-title')).toBe('2×20 Threshold')
          expect(Math.abs((await box(phone ? rideButton : pinned)).y - pinnedBox.y)).toBeLessThan(2)
        }
        await shot('workout-detail-scrolled')

        // ---------- the editor: a full-screen sheet on a phone with Cancel and Save in its top bar; a page on a computer ----------
        if (phone) await page.getByRole('button', { name: 'More for 2×20 Threshold' }).click()
        await editCopy.click()
        const editor = page.getByRole(isDesktop(device) ? 'region' : 'dialog', { name: 'Edit a copy' })
        await editor.waitFor()
        const details = page.getByRole('region', { name: 'Step details' })
        if (isDesktop(device)) {
          // A page in the workout's place, the sidebar still beside it: Undo, Redo, Cancel and Save in its bar.
          expect(await page.locator('dialog.editor').count()).toBe(0)
          expect(await page.getByRole('heading', { level: 2, name: '2×20 Threshold' }).count()).toBe(0)
          await tabBar.getByRole('link', { name: 'Library', exact: true }).waitFor()
          const bar = await box(editor.locator('.page-head'))
          expect(bar.height).toBe(56)
          for (const name of ['Undo', 'Redo', 'Cancel', 'Save workout']) {
            const button = await box(editor.getByRole('button', { name, exact: true }))
            expect(button.y).toBeGreaterThanOrEqual(bar.y)
            expect(button.y + button.height).toBeLessThanOrEqual(bar.y + bar.height)
            expect(Math.min(button.width, button.height)).toBeGreaterThanOrEqual(hitSize(device))
          }
          expect(await page.getByTestId('inspector').count()).toBe(0)
          await noWiderThanTheScreen(page, device)
          await shot('editor')

          // Add step opens its card on the button that was pressed: right under it when the window has room, otherwise at its side, never far away; and inside the window.
          for (const name of ['Add step', 'Add repeat']) {
            const pressed = editor.getByRole('button', { name, exact: true })
            const pressedBox = await box(pressed)
            await pressed.click()
            const card = page.getByRole('dialog', { name })
            await card.waitFor()
            const cardBox = await box(card)
            const overlapsAcross = cardBox.x <= pressedBox.x + pressedBox.width && cardBox.x + cardBox.width >= pressedBox.x
            const overlapsDown = cardBox.y <= pressedBox.y + pressedBox.height && cardBox.y + cardBox.height >= pressedBox.y
            const under = overlapsAcross && cardBox.y >= pressedBox.y + pressedBox.height && cardBox.y - (pressedBox.y + pressedBox.height) < 24
            const above = overlapsAcross && cardBox.y + cardBox.height <= pressedBox.y && pressedBox.y - (cardBox.y + cardBox.height) < 24
            const beside = overlapsDown && (Math.abs(cardBox.x - (pressedBox.x + pressedBox.width)) < 24 || Math.abs(cardBox.x + cardBox.width - pressedBox.x) < 24)
            expect(under || above || beside, `${name}: the card is on its button (${JSON.stringify({ pressedBox, cardBox })})`).toBe(true)
            expect(cardBox.x).toBeGreaterThanOrEqual(0)
            expect(cardBox.y).toBeGreaterThanOrEqual(0)
            expect(cardBox.x + cardBox.width).toBeLessThanOrEqual(width)
            expect(cardBox.y + cardBox.height).toBeLessThanOrEqual(height)
            if (name === 'Add step') {
              await shot('editor-add-step')
              // Typing an exact figure makes the card taller: it is placed again, so Add and Add another stay inside the window.
              await card.locator('.fine-tune-value').first().click()
              await card.locator('.fine-tune-value[aria-expanded="true"]').waitFor()
              await page.waitForFunction(() => {
                const element = document.querySelector('[data-testid="popover"]')
                return element !== null && element.getBoundingClientRect().bottom <= window.innerHeight
              })
              const grown = await box(card)
              expect(grown.height).toBeGreaterThan(cardBox.height)
              expect(grown.y).toBeGreaterThanOrEqual(0)
              expect(grown.y + grown.height).toBeLessThanOrEqual(height)
              for (const action of ['Add', 'Add another']) {
                const button = await box(card.getByRole('button', { name: action, exact: true }))
                expect(button.y).toBeGreaterThanOrEqual(0)
                expect(button.y + button.height, `${action} is inside the window`).toBeLessThanOrEqual(height)
              }
            }
            // Closing it adds nothing.
            await page.keyboard.press('Escape')
            await card.waitFor({ state: 'detached' })
          }
          expect(await editor.getByRole('list', { name: 'Steps' }).locator('.step-main').count()).toBe(6)

          // Select puts a pick mark ahead of each row and keeps the row as it was: zone stripe, name to the left, target and time on one line.
          await editor.getByTestId('editor-select').click()
          const pickRows = editor.getByRole('list', { name: 'Steps' }).locator('.step-row.picking:not(.repeat-row) .step-main')
          await pickRows.first().waitFor()
          const pickLayout = await pickRows.evaluateAll((rows) =>
            rows.map((row) => {
              const mark = row.querySelector('.pick-mark')!.getBoundingClientRect()
              const bar = row.querySelector('.bar')!.getBoundingClientRect()
              const name = row.querySelector('.step-text b')!.getBoundingClientRect()
              const time = row.querySelector('.step-time')!
              const timeBox = time.getBoundingClientRect()
              return { mark, bar, name, timeHeight: timeBox.height, timeTop: timeBox.top, timeRight: timeBox.right, rowRight: row.getBoundingClientRect().right, clipped: [...row.querySelectorAll('.step-text span, .step-time')].some((cell) => cell.scrollWidth > cell.clientWidth + 1) }
            }),
          )
          for (const row of pickLayout) {
            expect(row.mark.right).toBeLessThanOrEqual(row.bar.left)
            expect(row.bar.width).toBeLessThanOrEqual(4)
            expect(row.name.left - row.bar.right).toBeLessThan(24)
            expect(row.timeHeight).toBeLessThan(row.name.height * 1.5)
            // The time stays on the name's line, at the row's right end, not dropped to a line of its own.
            expect(row.timeTop, JSON.stringify(row)).toBeLessThan(row.name.bottom)
            expect(row.rowRight - row.timeRight, JSON.stringify(row)).toBeLessThan(24)
            expect(row.clipped, JSON.stringify(row)).toBe(false)
          }
          await shot('editor-select')
          await editor.getByTestId('editor-select').click()
          await editor.getByRole('list', { name: 'Steps' }).locator('.step-row.picking').first().waitFor({ state: 'detached' })

          // A step, picked: its details are in the inspector, and its row and its block in the chart are marked.
          const steps = editor.getByRole('list', { name: 'Steps' })
          await steps.locator('.step-main').nth(3).click()
          const step = page.getByRole('complementary', { name: 'Step' })
          await step.getByRole('heading', { level: 2, name: 'Step · Interval · Z4' }).waitFor()
          await details.waitFor()
          expect(await details.evaluate((element) => element.closest('.inspector-pane') !== null)).toBe(true)
          expect(await steps.locator('.step-row.selected').count()).toBe(1)
          await inspectorSitsBesideThePage(page, device, step, steps)
          for (const name of ['Duplicate', 'Delete']) expect((await box(step.getByRole('button', { name }))).height).toBeGreaterThanOrEqual(hitSize(device))
          await shot('editor-step')

          // A change there is drawn at once and can be undone from the bar; Escape puts the inspector away first.
          await step.getByRole('button', { name: 'Longer by 15 seconds' }).click()
          await expect.poll(() => steps.locator('.step-row.selected .step-time').textContent()).toBe('20:15')
          await editor.getByRole('button', { name: 'Undo' }).click()
          await expect.poll(() => steps.locator('.step-row.selected .step-time').textContent()).toBe('20:00')
          await editor.getByRole('button', { name: 'Redo' }).click()
          await page.keyboard.press('Escape')
          await step.waitFor({ state: 'detached' })
          await editor.waitFor()

          // Going elsewhere with unsaved changes asks first, from the sidebar as from Cancel.
          await tabBar.getByRole('link', { name: 'Plan', exact: true }).click()
          const leaving = page.getByRole('alertdialog', { name: 'Discard your changes?' })
          await leaving.getByRole('button', { name: 'Keep editing' }).click()
          await editor.waitFor()
          expect(new URL(page.url()).pathname).toMatch(/^\/library\/workout\//u)
          await editor.getByRole('button', { name: 'Cancel' }).click()
          await leaving.getByRole('button', { name: 'Discard' }).click()
          await editor.waitFor({ state: 'detached' })
          // The workout's page is back where the editor was.
          await page.getByRole('heading', { level: 2, name: '2×20 Threshold' }).waitFor()
        } else {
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
        }

        // ---------- Today on a phone, with an FTP: the workout planned for today is the hero ----------
        if (isPhone(device)) {
          await tabBar.getByRole('link', { name: 'Today', exact: true }).click()
          const hero = page.getByTestId('today-planned')
          await hero.getByRole('heading', { level: 1, name: '2×20 Threshold' }).waitFor()
          expect(await hero.textContent()).toContain('Up next')
          expect(await hero.textContent()).toContain('IF 0.86 · TSS 87')
          // Its profile is drawn at the rider's FTP, in the hero itself.
          expect(await hero.getByTestId('today-profile').locator('.chart-plot svg path').count()).toBeGreaterThanOrEqual(5)
          // Ride is the biggest thing on it, and the ⋯ beside it is as tall.
          const ride = await box(hero.getByRole('button', { name: 'Ride', exact: true }))
          const more = await box(hero.getByRole('button', { name: 'More for 2×20 Threshold' }))
          expect(ride.height).toBeGreaterThanOrEqual(52)
          expect(ride.width).toBeGreaterThan(more.width * 2)
          expect(more.height).toBeGreaterThanOrEqual(hitSize(device))
          if (device.platform === 'ios') expect((await box(hero)).width).toBeGreaterThanOrEqual(width - 1)
          // Under it: This week as seven days, and the ride just made is not there yet (no rides).
          expect(await page.getByTestId('today-this-week').getByRole('listitem').count()).toBe(7)
          expect(await page.locator('.planned-card, .day-bars, .today-hero').count()).toBe(0)
          await noWiderThanTheScreen(page, device)
          await shot('today-ready')
        }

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
        const wide = isWide(device)
        /** Week or Month: the segmented control at the top of the Plan, on a phone and a wide screen as well. */
        const showMode = (mode: 'Week' | 'Month') => page.getByRole('radio', { name: mode }).click()
        if (phone || wide) {
          // A strip of seven days and the chosen day (today) as one card with its profile, and Ride, Move and Swap.
          const strip = page.getByRole('list', { name: 'Days of the week' })
          await strip.getByRole('button').first().waitFor()
          expect(await strip.getByRole('button').count()).toBe(7)
          for (const day of await strip.getByRole('button').all()) expect((await box(day)).height).toBeGreaterThanOrEqual(hitSize(device))
          expect(await strip.locator('[aria-pressed="true"]').count()).toBe(1)
          expect(await page.locator('li.plan-row[data-day]').count()).toBe(0)
          const card = page.getByTestId('plan-day-card')
          await card.getByText('2×20 Threshold').first().waitFor()
          // The profile is drawn, the FTP line is under it, and the three buttons are big enough to hit.
          expect(await card.getByTestId('plan-day-profile').locator('.chart-plot svg path').count()).toBeGreaterThanOrEqual(5)
          expect(await card.locator('.ftp-line').textContent()).toBe('FTP 250 W')
          for (const name of ['Ride', 'Move 2×20 Threshold', 'Swap 2×20 Threshold']) expect((await box(card.getByRole('button', { name, exact: true }))).height).toBeGreaterThanOrEqual(hitSize(device))
          // The week's load is in the header, and the day's own load in the card.
          expect(await page.getByTestId('week-load-total').textContent()).toMatch(/^0 of \d+ TSS$/u)
        } else {
          // On an iPad in portrait the week is a list: wait for the days themselves.
          await days.locator('li[data-day]').first().waitFor()
          expect(await days.locator('li[data-day]').count()).toBe(7)
        }
        let columnBefore: { x: number; y: number; width: number; height: number } | null = null
        if (wide) {
          // A column beside a pane: the week on the left, today's workout (the week's own) in the pane, each filling the screen's height.
          const column = page.getByRole('region', { name: 'Plan', exact: true })
          const pane = page.getByRole('region', { name: 'Workout', exact: true })
          const columnBox = await box(column)
          const paneBox = await box(pane)
          columnBefore = columnBox
          expect(paneBox.x).toBeGreaterThanOrEqual(columnBox.x + columnBox.width - 1)
          expect(paneBox.y).toBe(columnBox.y)
          expect(paneBox.height).toBe(columnBox.height)
          expect(columnBox.width).toBeGreaterThanOrEqual(340)
          expect(paneBox.width).toBeGreaterThanOrEqual(520)
          await pane.getByRole('heading', { level: 2, name: '2×20 Threshold' }).waitFor()
          expect(await page.getByTestId('plan-day-card').getAttribute('data-selected')).toBe('')
          for (const name of ['Move to…', 'Delete']) expect((await box(pane.getByRole('button', { name, exact: true }))).height).toBeGreaterThanOrEqual(hitSize(device))
          expect(await page.locator('.board-day, .week-board, .inspector-pane').count()).toBe(0)
        } else {
          expect(await page.locator('.split').count()).toBe(0)
        }
        await shot('plan-week')
        if (wide) {
          // Choosing another day in the strip: its card shows, and the pane follows to its workout.
          // Not a fixed weekday: on that weekday it is today, already chosen, and the address would not change.
          const strip = page.getByRole('list', { name: 'Days of the week' })
          await strip.locator('li:not([data-today]) button').first().click()
          await page.waitForURL((url) => url.searchParams.has('entry') || url.searchParams.has('day'))
          await page.getByTestId('plan-day-rest').or(page.getByTestId('plan-day-card')).first().waitFor()
          await strip.locator('li[data-today] button').click()
          await page.getByRole('region', { name: 'Workout', exact: true }).getByRole('heading', { level: 2, name: '2×20 Threshold' }).waitFor()
        }

        // A workout's row: its ⋯ menu.
        await (phone || wide ? page : days).getByRole('button', { name: 'Actions for 2×20 Threshold' }).evaluate((button: HTMLButtonElement) => button.click())
        await page.getByRole('menu', { name: '2×20 Threshold' }).waitFor()
        await shot('plan-row-menu')
        await page.keyboard.press('Escape')

        await showMode('Month')
        await page.getByTestId('month-title').waitFor()
        await noWiderThanTheScreen(page, device)
        if (device.compact) {
          // The month fits a phone: seven days across, each big enough to tap.
          const cell = await box(page.locator('.calendar .day').first())
          expect(cell.width).toBeGreaterThanOrEqual(40)
          expect(cell.height).toBeGreaterThanOrEqual(40)
        }
        if (wide) {
          // Month replaces only the pane: the column stays exactly where it was, minus its strip.
          const column = page.getByRole('region', { name: 'Plan', exact: true })
          await page.getByRole('region', { name: 'Month', exact: true }).waitFor()
          const columnAfter = await box(column)
          expect(columnAfter).toEqual(columnBefore)
          expect(await column.getByRole('list', { name: 'Days of the week' }).count()).toBe(0)
          expect(await page.getByTestId('plan-day-card').count()).toBe(1)
          // A grid whose days name their workouts; the day the column shows is the one marked.
          const todayCell = page.locator('.day-cell.today')
          expect(await todayCell.locator('.day-chip').allTextContents()).toEqual(['Today: 2×20 Threshold'])
          expect(await page.locator('.day-cell.selected').count()).toBe(1)
          await noWiderThanTheScreen(page, device)
        }
        await shot('plan-month')
        if (wide) {
          // A day chosen in the calendar moves the column to its week and shows the day's card; the calendar stays the pane.
          // Another day of this month: today's next sibling is missing when today ends a week row (a Sunday).
          const otherDay = await page.locator('.day-cell:not(.today):not(.outside) .day').first().getAttribute('data-day')
          const other = page.locator('.day-cell').filter({ has: page.locator(`.day[data-day="${otherDay}"]`) })
          await other.getByRole('button').click()
          await page.waitForURL((url) => url.searchParams.has('day'))
          await page.getByTestId('plan-day-heading').waitFor()
          expect(await other.getAttribute('class')).toContain('selected')
          expect(await page.getByRole('region', { name: 'Month', exact: true }).count()).toBe(1)
          // A workout opened from the day's card is a page over the month, with a way back to the calendar.
          await page.locator('.day-cell.today').getByRole('button').click()
          await page.getByTestId('plan-day-card').getByRole('link', { name: /2×20 Threshold/u }).click()
          await page.getByRole('region', { name: 'Month', exact: true }).getByRole('heading', { level: 2 }).waitFor()
          await page.getByRole('button', { name: 'Month', exact: true }).click()
          await page.getByTestId('plan-month').waitFor()
        }
        if (wide) {
          // A week with nothing on it: the pane has its own card, the column its strip.
          await page.getByRole('radio', { name: 'Week' }).click()
          await page.getByRole('button', { name: 'Next week' }).click()
          await page.getByRole('region', { name: 'Nothing planned this week' }).waitFor()
          expect(await page.getByRole('list', { name: 'Days of the week' }).getByRole('button').count()).toBe(7)
          await shot('plan-week-empty')
          await page.getByRole('button', { name: 'Back to today' }).click()
          await page.getByTestId('plan-day-card').getByText('2×20 Threshold').waitFor()
          await page.getByRole('radio', { name: 'Month' }).click()
        }
        await showMode('Week')
        await page.getByTestId('week-range').waitFor()

        // ---------- Add a workout, from the toolbar and from a day's +: each row is a chart, a name and details, and a small Add ----------
        for (const entry of ['toolbar', 'day'] as const) {
          if (entry === 'toolbar') await page.getByRole('button', { name: 'Add workout', exact: true }).click()
          else if (phone || wide) {
            // A rest day chosen in the strip offers a workout on its card.
            await page.getByRole('list', { name: 'Days of the week' }).locator('li[data-kind="rest"] button').first().click()
            await page.getByTestId('plan-day-rest').getByRole('button', { name: /^Add a workout on/u }).click()
          } else await days.getByRole('button', { name: /^Add a workout on/u }).first().click()
          const picker = page.getByRole('dialog', { name: 'Add a workout' })
          await picker.waitFor()
          if (isDesktop(device)) {
            // Two panes: the list with the first row picked, that workout beside it, and where it goes at the foot.
            const panel = await box(picker.locator('.picker-panel'))
            expect(panel.width).toBe(1000)
            expect(panel.height).toBe(680)
            expect(Math.abs(panel.x + panel.width / 2 - width / 2)).toBeLessThan(2)
            const rows = picker.getByRole('list', { name: 'Curated' }).locator('.choice-pick')
            expect(await rows.count()).toBeGreaterThanOrEqual(10)
            expect(await rows.first().getAttribute('aria-pressed')).toBe('true')
            expect((await box(rows.first())).height).toBe(52)
            const preview = picker.getByRole('region', { name: 'Preview' })
            const firstName = await rows.first().locator('.choice-text b').textContent()
            expect(await preview.getByRole('heading', { level: 3 }).textContent()).toBe(firstName)
            // Another row, picked: the preview and the button at the foot follow it.
            await picker.getByRole('button', { name: /^2×20 Threshold/u }).click()
            await preview.getByRole('heading', { level: 3, name: '2×20 Threshold' }).waitFor()
            expect(await preview.getByLabel('Planned load').locator('div').allTextContents()).toEqual(['Duration1:10:00', 'IF0.86', 'TSS87', 'Peak243 W'])
            expect(await preview.getByRole('region', { name: 'Structure' }).getByRole('listitem').count()).toBeGreaterThanOrEqual(4)
            const addButton = picker.getByRole('button', { name: 'Add 2×20 Threshold', exact: true })
            expect((await box(addButton)).height).toBeGreaterThanOrEqual(hitSize(device))
            expect(await picker.locator('.picker-target').textContent()).toMatch(/^Adds to \w{3} \d+ \w{3}\. \w{3} (is empty|already has .+)\.$/u)
            const list = await box(picker.locator('.picker-list'))
            const previewBox = await box(preview)
            expect(list.x + list.width).toBeLessThanOrEqual(previewBox.x + 1)
            expect(previewBox.x + previewBox.width).toBeLessThanOrEqual(panel.x + panel.width)
            if (entry === 'toolbar') await shot('plan-add-curated')
            // The search narrows the list, and the pick moves to what is left.
            await picker.getByRole('searchbox', { name: 'Search workouts' }).fill('tempo')
            await expect.poll(() => rows.count()).toBe(1)
            await picker.getByRole('button', { name: 'Add 3×15 Tempo', exact: true }).waitFor()
            await picker.getByRole('searchbox', { name: 'Search workouts' }).fill('nothing like this')
            await picker.getByTestId('pick-empty').waitFor()
            expect(await picker.getByRole('button', { name: 'Add', exact: true }).isDisabled()).toBe(true)
            if (entry === 'toolbar') await shot('plan-add-empty')
            // A collection's week.
            await picker.getByRole('tab', { name: 'Collections' }).click()
            await picker.getByRole('list', { name: 'Collections' }).locator('.choice-pick').first().waitFor()
            await picker.getByTestId('pick-week').getByText('Week 1').waitFor()
            await picker.getByRole('button', { name: 'Next week' }).click()
            await picker.getByTestId('pick-week').getByText('Week 2').waitFor()
            if (entry === 'toolbar') await shot('plan-add-collections')
            await picker.getByRole('tab', { name: 'My workouts' }).click()
            await picker.getByTestId('pick-empty').getByText('No workouts of your own yet.').waitFor()
            await picker.getByRole('button', { name: 'Cancel' }).click()
            await picker.waitFor({ state: 'detached' })
            continue
          }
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
