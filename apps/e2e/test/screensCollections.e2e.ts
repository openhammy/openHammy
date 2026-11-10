import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { type Browser, type BrowserContext, type Locator, type Page, chromium } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type Device, devices, hitSize, isDesktop, screenshots } from './devices'
import { type RunningServer, startBuiltServer } from './server'
import { waitForWrites, watchForProblems } from './watch'

// A rider's own collections in each look, light and dark: Hammy's iOS look on an iPhone and an iPad,
// Material 3 on an Android phone, the sidebar on a computer. A household makes its collections the way a
// person would (New collection, Add to collection from the workouts' menus, Add to Plan) and the pass
// screenshots the Collections tab, a collection's page and its menus, the form, the Add to collection and
// Add to Plan sheets and the delete question. Screenshots go to E2E_SCREENSHOT_DIR next to the other
// screens'; the test checks what a screenshot can't be trusted to show: that nothing is wider than the
// screen, that every sheet fits it, and that the buttons are big enough to hit.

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

/** Adds the workout on the open Library list to the collection `name` from its card's ⋯ menu. */
async function addToCollection(page: Page, workout: string, name: string): Promise<void> {
  await page.getByRole('button', { name: `Actions for ${workout}`, exact: true }).evaluate((button: HTMLButtonElement) => button.click())
  await page.getByRole('menu', { name: `Actions for ${workout}`, exact: true }).getByRole('menuitem', { name: 'Add to collection' }).click()
  const sheet = page.getByRole('dialog', { name: 'Add to collection' })
  await sheet.getByRole('button', { name: `Add to ${name}` }).click()
  await sheet.getByRole('status').getByText(`Added to ${name}`).waitFor()
  await sheet.getByRole('button', { name: 'Done' }).click()
  await sheet.waitFor({ state: 'detached' })
}

/** A household with one rider, an FTP of 250 W, and two collections: "Base block" (three workouts, on the Plan) and "Winter" (one). */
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

  // Two collections, made from the Collections tab.
  await sections.getByRole('link', { name: 'Library', exact: true }).click()
  await page.getByRole('tab', { name: 'Collections' }).click()
  for (const [name, goal] of [
    ['Winter', 'Stay fit through winter'],
    ['Base block', 'Raise my FTP'],
  ] as const) {
    await page.getByRole('button', { name: 'New collection' }).click()
    const form = page.getByRole('dialog', { name: 'New collection' })
    await form.getByLabel('Name').fill(name)
    await form.getByLabel('Description').fill(`${name}: easy rides to build a base.`)
    await form.getByRole('button', { name: new RegExp(goal, 'u') }).click()
    await form.getByRole('button', { name: 'Save' }).click()
    await page.getByRole('heading', { level: 2, name }).waitFor()
    await page.getByRole('link', { name: 'Collections' }).first().click()
    await page.getByRole('heading', { name: 'Your collections' }).waitFor()
  }

  // Fill them from the Library's cards.
  await page.getByRole('tab', { name: 'Curated' }).click()
  await page.getByRole('main').getByRole('link', { name: /2×20 Threshold/u }).first().waitFor()
  await addToCollection(page, '2×20 Threshold', 'Base block')
  await addToCollection(page, '3×12 Sweet Spot', 'Base block')
  await addToCollection(page, 'Ramp Test', 'Base block')
  await addToCollection(page, '3×12 Sweet Spot', 'Winter')

  // Base block goes on the Plan: next week, on Tuesday, Thursday and Saturday.
  await page.getByRole('tab', { name: 'Collections' }).click()
  // A click picks the collection for the inspector; a second one opens its page.
  await page.getByRole('main').getByRole('link', { name: /Base block/u }).first().dblclick()
  await page.getByRole('heading', { level: 2, name: 'Base block' }).waitFor()
  await page.getByRole('button', { name: 'Add to Plan' }).click()
  await page.getByRole('dialog', { name: 'Add to Plan' }).getByRole('button', { name: 'Add 3 workouts' }).click()
  await page.getByTestId('week-range').waitFor()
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
 * Opens an address. On Android a closed sheet takes its own history entry off a moment later (`history.go`),
 * which would abort a navigation started meanwhile or take the page back after it: so it waits for that first.
 */
async function open(page: Page, path: string): Promise<void> {
  await page.waitForFunction(() => (history.state as { openhammy?: { sheet?: string } } | null)?.openhammy?.sheet === undefined)
  await page.goto(path)
}

async function noWiderThanTheScreen(page: Page, device: Device): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(device.options.viewport!.width)
}

/** A sheet or alert fits the screen, and on a phone nothing of it is cut off at the sides. */
async function fitsTheScreen(dialog: Locator, device: Device): Promise<void> {
  const { width, height } = device.options.viewport!
  const panel = await box(dialog.locator('> div, [data-detent]').first())
  expect(panel.x).toBeGreaterThanOrEqual(-1)
  expect(panel.x + panel.width).toBeLessThanOrEqual(width + 1)
  expect(panel.y + panel.height).toBeLessThanOrEqual(height + 1)
}

describe("A rider's own collections in each look", () => {
  // The tests below run in order, after this one, on the household it makes.
  it('starts with a household that has two collections of its own, one on the Plan', seedHousehold, 180_000)

  for (const device of devices) {
    for (const colorScheme of ['light', 'dark'] as const) {
      it(`${device.name}, ${colorScheme}`, async () => {
        // Less motion: the slides and the sheets' rise are left out, so each screenshot is the screen at rest.
        const context = await browser.newContext({ ...device.options, baseURL: server.origin, colorScheme, reducedMotion: 'reduce', storageState: session })
        const problems = await watchForProblems(context, server.origin)
        const page = await context.newPage()
        const shot = (name: string) => page.screenshot({ path: join(screenshots, `${name}-${device.name}-${colorScheme}.png`) })

        // ---------- the Collections tab: the collection on the Plan pinned, then Your collections ----------
        await open(page, '/library/collections')
        await page.getByRole('heading', { level: 1, name: 'Library' }).waitFor()
        const pinned = page.getByTestId('collections-in-plan')
        await pinned.getByText('3 upcoming workouts in your Plan').waitFor()
        // Cards in a group on a phone and an iPad; on a computer a group of rows in the collections' table.
        const yours = isDesktop(device) ? page.getByTestId('collections-yours') : page.getByRole('group', { name: 'Your collections' })
        await yours.getByRole('link', { name: /Winter/u }).waitFor()
        expect(await (isDesktop(device) ? yours.locator('tr[data-collection]') : yours.getByRole('article')).count()).toBe(1)
        expect(await page.getByRole('button', { name: 'New collection' }).count()).toBe(1)
        expect((await box(page.getByRole('button', { name: 'New collection' }))).height).toBeGreaterThanOrEqual(Math.min(36, hitSize(device)))
        await noWiderThanTheScreen(page, device)
        await shot('collections-custom')

        // ---------- New collection: a form in a sheet ----------
        await page.getByRole('button', { name: 'New collection' }).click()
        const created = page.getByRole('dialog', { name: 'New collection' })
        await created.waitFor()
        await fitsTheScreen(created, device)
        expect((await box(created.getByRole('button', { name: 'Save' }))).height).toBeGreaterThanOrEqual(Math.min(36, hitSize(device)))
        await created.getByLabel('Name').fill('Climbing')
        await created.getByRole('button', { name: /Climb better/u }).click()
        await shot('collection-form-new')
        await created.getByRole('button', { name: 'Cancel' }).click()
        // Closing with changes asks first.
        await page.getByRole('alertdialog', { name: 'Discard your changes?' }).getByRole('button', { name: 'Discard changes' }).click()
        await created.waitFor({ state: 'detached' })

        // ---------- a collection of the rider's own: its page, its rows and their menus ----------
        if (isDesktop(device)) {
          // A click picks the collection for the inspector: what it is, its workouts as bars, and Add to Plan.
          await yours.getByRole('link', { name: /Winter/u }).click()
          const inspector = page.getByRole('complementary', { name: 'Collection' })
          await inspector.getByRole('heading', { level: 3, name: 'Winter' }).waitFor()
          await inspector.getByText('Your collection · Stay fit through winter').waitFor()
          await inspector.getByRole('button', { name: 'Add to Plan' }).waitFor()
          await noWiderThanTheScreen(page, device)
          await shot('collection-custom-inspector')
          // Its page is one more click away.
          await inspector.getByRole('link', { name: 'Details' }).click()
        } else {
          await yours.getByRole('link', { name: /Winter/u }).click()
        }
        await page.getByRole('heading', { level: 2, name: 'Winter' }).waitFor()
        await page.getByText('Your collection · Stay fit through winter').waitFor()
        await noWiderThanTheScreen(page, device)
        await page.getByRole('button', { name: 'Add to Plan' }).waitFor()
        await shot('collection-custom')
        await page.getByRole('button', { name: 'Actions for 3×12 Sweet Spot' }).evaluate((button: HTMLButtonElement) => button.click())
        await page.getByRole('menu', { name: 'Actions for 3×12 Sweet Spot' }).waitFor()
        await shot('collection-custom-row-menu')
        await page.keyboard.press('Escape')

        // The workout in it: pushed one more level, with the collection named over its title.
        await page.locator('.slot-list').getByRole('link', { name: /3×12 Sweet Spot/u }).click()
        await page.getByText('From Winter', { exact: true }).waitFor()
        await noWiderThanTheScreen(page, device)
        await shot('collection-custom-workout')
        await page.getByRole('button', { name: 'More for 3×12 Sweet Spot' }).evaluate((button: HTMLButtonElement) => button.click())
        await page.getByRole('menuitem', { name: 'Add to collection' }).click()
        const adding = page.getByRole('dialog', { name: 'Add to collection' })
        await adding.waitFor()
        await fitsTheScreen(adding, device)
        await adding.getByText('Add 3×12 Sweet Spot to a collection').waitFor()
        await adding.getByText('Already in').first().waitFor()
        await shot('add-to-collection')
        await adding.getByRole('button', { name: 'Cancel' }).click()
        await adding.waitFor({ state: 'detached' })
        await page.getByRole('link', { name: 'Winter' }).first().click()
        await page.getByRole('heading', { level: 2, name: 'Winter' }).waitFor()

        // ---------- Edit: the name, the description, the goal and the order of the workouts ----------
        await page.getByRole('button', { name: 'More for Winter' }).evaluate((button: HTMLButtonElement) => button.click())
        await page.getByRole('menuitem', { name: 'Edit' }).click()
        const edit = page.getByRole('dialog', { name: 'Edit collection' })
        await edit.waitFor()
        await fitsTheScreen(edit, device)
        await edit.getByRole('button', { name: 'Remove 3×12 Sweet Spot' }).waitFor()
        await shot('collection-form-edit')
        await edit.getByRole('button', { name: 'Cancel' }).click()
        await edit.waitFor({ state: 'detached' })

        // ---------- Add to Plan: the days, the weeks they make, and what already sits there ----------
        await page.getByRole('button', { name: 'Add to Plan' }).click()
        const addToPlan = page.getByRole('dialog', { name: 'Add to Plan' })
        await addToPlan.waitFor()
        await fitsTheScreen(addToPlan, device)
        await addToPlan.getByTestId('add-totals').waitFor()
        await shot('collection-add-to-plan')
        await addToPlan.getByRole('button', { name: 'Cancel' }).click()
        await addToPlan.waitFor({ state: 'detached' })

        // ---------- Delete: the question says what stays ----------
        await page.getByRole('button', { name: 'More for Winter' }).evaluate((button: HTMLButtonElement) => button.click())
        await page.getByRole('menuitem', { name: 'Delete collection' }).click()
        const alert = page.getByRole('alertdialog', { name: "Delete 'Winter'?" })
        await alert.waitFor()
        await alert.getByText(/Workouts already on your Plan stay there/u).waitFor()
        await shot('collection-delete')
        await alert.getByRole('button', { name: 'Cancel' }).click()
        await alert.waitFor({ state: 'detached' })

        // ---------- the collection on the Plan: where it is, and Remove from Plan ----------
        await open(page, '/library/collections')
        const onPlan = page.getByTestId('collections-in-plan').getByRole('link', { name: /Base block/u })
        if (isDesktop(device)) {
          // The inspector says where the collection stands on the Plan, and takes it off.
          await onPlan.click()
          const inspector = page.getByRole('complementary', { name: 'Collection' })
          await inspector.getByTestId('collection-plan-status').getByText('3 upcoming workouts in your Plan').waitFor()
          await inspector.getByRole('button', { name: 'Remove from Plan' }).waitFor()
          await inspector.getByRole('link', { name: 'Details' }).click()
        } else {
          await onPlan.click()
        }
        await page.getByRole('heading', { level: 2, name: 'Base block' }).waitFor()
        await page.getByTestId('collection-plan-status').getByText('3 upcoming workouts in your Plan').waitFor()
        await page.getByRole('button', { name: 'Remove from Plan' }).waitFor()
        await noWiderThanTheScreen(page, device)
        await shot('collection-custom-on-plan')

        await context.close()
        expect(problems.list).toEqual([])
      }, 180_000)
    }
  }
})
