import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { type Browser, type Locator, type Page, chromium } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type DevServer, startDevServer } from './devServer'
import { screenshots } from './devices'

// The inspector in a narrow computer window: from 921 px up the page makes room for the 332 px pane, so the
// pane never lies over anything that can still be used. The Library's tables, History's and the Plan's week
// board compress into the width that is left, without the page or the main column scrolling sideways. They
// So do a workout's page beside its add-to-day inspector and the editor's page beside the selected step, and
// the Add a workout dialog keeps its two panes inside the window. They
// run on the development-only screens page (apps/web/screens.html: the whole app on in-memory data).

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

async function open(page: Page, path: string): Promise<void> {
  await page.goto('/screens.html?state=app').catch(() => page.goto('/screens.html?state=app'))
  await page.getByRole('navigation', { name: 'Sections' }).waitFor()
  await page.evaluate((to) => {
    window.history.pushState({ openhammy: { index: 1 } }, '', to)
    window.dispatchEvent(new PopStateEvent('popstate'))
  }, path)
}

/** The pane at the window's right edge, everything in `content` to its left, and nothing scrolling sideways. */
async function besideThePane(page: Page, width: number, inspector: Locator, content: Locator): Promise<void> {
  const pane = await box(inspector)
  expect(pane.width).toBe(332)
  expect(pane.x + pane.width).toBe(width)
  const edge = await content.evaluateAll((elements) => Math.max(...elements.map((element) => element.getBoundingClientRect().right)))
  expect(edge, 'what can be used ends where the pane begins').toBeLessThanOrEqual(pane.x)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  expect(await page.locator('.main').evaluate((main) => main.scrollWidth - main.clientWidth)).toBeLessThanOrEqual(0)
  // The page's bar keeps every control whole and in reach: none is squeezed or cut short.
  const bar = page.locator('.page-head').first()
  const controls = bar.locator(':scope > *, [role="tab"], [role="radio"], button')
  expect(await controls.evaluateAll((elements) => Math.max(...elements.map((element) => element.getBoundingClientRect().right)))).toBeLessThanOrEqual(pane.x)
  expect(await controls.evaluateAll((elements) => elements.filter((element) => element.scrollWidth > element.clientWidth + 1).map((element) => element.outerHTML.slice(0, 80)))).toEqual([])
}

describe('The inspector beside the page in a narrow computer window', () => {
  for (const width of [1000, 921]) {
    it(`${width} px`, async () => {
      const context = await browser.newContext({ viewport: { width, height: 800 }, deviceScaleFactor: 2, baseURL: server.origin, reducedMotion: 'reduce' })
      const page = await context.newPage()
      const errors: string[] = []
      page.on('pageerror', (error) => errors.push(error.message))
      const shot = (name: string) => page.screenshot({ path: join(screenshots, `${name}-narrow-${width}.png`) })

      // ---------- the Library: a workout picked, its TSS and its ⋯ still in reach ----------
      await open(page, '/library')
      const curated = page.getByRole('table', { name: 'Curated' })
      const row = curated.getByRole('row', { name: /2×20 Threshold/u })
      await row.getByRole('link').click()
      const workout = page.getByRole('complementary', { name: 'Workout' })
      await workout.getByRole('heading', { level: 3, name: '2×20 Threshold' }).waitFor()
      await besideThePane(page, width, workout, curated.locator('th, td, .row-more'))
      // The sections are the bar's flat tabs (desktop.css), not the segmented control's padded segments: the
      // desktop look still wins over the control's own stylesheet when the Library is fetched on its own.
      expect(await page.locator('.library-head').getByRole('tab').evaluateAll((tabs) => tabs.map((tab) => getComputedStyle(tab).paddingInline))).toEqual(['0px', '0px', '0px'])
      await row.hover()
      await row.getByRole('button', { name: 'Actions for 2×20 Threshold' }).click({ trial: true })
      await shot('library-inspector')
      await page.keyboard.press('Escape')
      await workout.waitFor({ state: 'detached' })

      // ---------- the collections ----------
      await page.getByRole('tab', { name: /^Collections/u }).click()
      const collections = page.getByRole('table', { name: 'Collections' })
      await collections.locator('tr[data-collection]').first().getByRole('link').click()
      const collection = page.getByRole('complementary', { name: 'Collection' })
      await collection.getByRole('heading', { level: 3 }).waitFor()
      await besideThePane(page, width, collection, collections.locator('th, td, button'))
      await shot('library-collection-inspector')
      await page.keyboard.press('Escape')
      await collection.waitFor({ state: 'detached' })

      // ---------- a workout's page: its bar, its chart and its steps beside the add-to-day inspector ----------
      await open(page, '/library')
      await page.getByRole('table', { name: 'Curated' }).getByRole('row', { name: /2×20 Threshold/u }).getByRole('link').click()
      await page.getByRole('complementary', { name: 'Workout' }).getByRole('link', { name: 'Details' }).click()
      await page.getByRole('heading', { level: 2, name: '2×20 Threshold' }).waitFor()
      const addToPlan = page.getByRole('complementary', { name: 'Add to Plan' })
      await addToPlan.getByRole('region', { name: 'Add 2×20 Threshold to a day' }).waitFor()
      const structure = page.getByRole('table', { name: 'Structure' })
      await besideThePane(page, width, addToPlan, page.locator('.structure-table :is(th, td), .chart-plot, .stat'))
      expect(await structure.locator('tbody tr').count()).toBeGreaterThanOrEqual(4)
      // The strip of figures keeps every figure whole.
      expect(await page.locator('.stat-tiles .stat b').evaluateAll((figures) => figures.filter((figure) => figure.scrollWidth > figure.clientWidth + 1).length)).toBe(0)
      await shot('workout-detail')

      // ---------- the editor's page: a step picked, its row and the bar's buttons beside the inspector ----------
      await page.getByTestId('pinned-actions').getByRole('button', { name: 'Edit a copy' }).click()
      const editor = page.getByRole('region', { name: 'Edit a copy' })
      const steps = editor.getByRole('list', { name: 'Steps' })
      await steps.locator('.step-main').nth(3).click()
      const step = page.getByRole('complementary', { name: 'Step' })
      await step.getByRole('region', { name: 'Step details' }).waitFor()
      await besideThePane(page, width, step, editor.locator('.step-row, .step-time, .stepper button, .chart-plot, .steps-add button'))
      // A step's row still says its target, under its name.
      const target = await box(steps.locator('.step-row.selected .step-text span'))
      expect(target.width).toBeGreaterThan(40)
      // Every control of the step fits the pane.
      const paneBox = await box(step)
      expect(await step.locator('input, button').evaluateAll((elements) => Math.max(...elements.map((element) => element.getBoundingClientRect().right)))).toBeLessThanOrEqual(paneBox.x + paneBox.width)
      expect(await step.locator('.pane-body').evaluate((body) => body.scrollWidth - body.clientWidth)).toBeLessThanOrEqual(0)
      await shot('editor-step')
      await editor.getByRole('button', { name: 'Cancel' }).click()
      await editor.waitFor({ state: 'detached' })

      // ---------- History: a ride picked ----------
      await open(page, '/history')
      const rides = page.getByRole('table', { name: 'Rides' })
      await rides.getByRole('link', { name: /Sweet Spot 3×10/u }).first().click()
      const ride = page.getByRole('complementary', { name: 'Ride' })
      await ride.getByRole('heading', { level: 3, name: 'Sweet Spot 3×10' }).waitFor()
      await besideThePane(page, width, ride, rides.locator('th, td'))
      await shot('history-inspector')
      await page.keyboard.press('Escape')
      await ride.waitFor({ state: 'detached' })

      // ---------- the Plan: a workout on the board picked, Saturday and Sunday still in reach ----------
      await open(page, '/plan')
      const days = page.getByRole('region', { name: 'Days of the week' })
      await days.locator('li.today').getByRole('button', { name: /^Add a workout on/u }).click()
      const picker = page.getByRole('dialog', { name: 'Add a workout' })
      await picker.getByRole('button', { name: /^2×20 Threshold/u }).click()
      // The dialog keeps its list and its preview side by side, inside the window.
      const panel = await box(picker.locator('.picker-panel'))
      expect(panel.x).toBeGreaterThanOrEqual(0)
      expect(panel.x + panel.width).toBeLessThanOrEqual(width)
      const list = await box(picker.locator('.picker-list'))
      const preview = await box(picker.getByRole('region', { name: 'Preview' }))
      expect(list.width).toBeGreaterThanOrEqual(360)
      expect(list.x + list.width).toBeLessThanOrEqual(preview.x + 1)
      expect(await picker.locator('.picker-head').evaluate((head) => head.scrollWidth - head.clientWidth)).toBeLessThanOrEqual(0)
      expect(await picker.locator('.choice-pick b').evaluateAll((names) => names.filter((name) => name.scrollWidth > name.clientWidth + 1).length)).toBe(0)
      await shot('plan-add')
      await picker.getByRole('button', { name: 'Add 2×20 Threshold' }).click()
      const block = days.locator('li.today .board-block')
      await block.getByRole('link', { name: /2×20 Threshold/u }).click()
      const planned = page.getByRole('complementary', { name: 'Planned workout' })
      await planned.getByRole('heading', { level: 3, name: '2×20 Threshold' }).waitFor()
      expect(await days.locator('li[data-day]').count()).toBe(7)
      await besideThePane(page, width, planned, days.locator('li[data-day], .board-block, .rest-add'))
      // Every day keeps a column you can drop on, and its date reads.
      for (const day of await days.locator('li[data-day]').all()) {
        expect((await box(day)).width).toBeGreaterThanOrEqual(40)
        const date = day.locator('.plan-date')
        expect(await date.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0)
      }
      // A workout's state stays on its block as its mark, inside the block, and its word stays in the link's name.
      const state = block.locator('.state svg')
      await state.waitFor({ state: 'visible' })
      const mark = await box(state)
      const blockBox = await box(block)
      expect(mark.width).toBeGreaterThan(0)
      expect(mark.x + mark.width).toBeLessThanOrEqual(blockBox.x + blockBox.width)
      await block.getByRole('link', { name: /2×20 Threshold.*Today/u }).waitFor()
      expect(await block.locator('.state').evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0)
      await shot('plan-week-inspector')

      expect(errors).toEqual([])
      await context.close()
    })
  }
})
