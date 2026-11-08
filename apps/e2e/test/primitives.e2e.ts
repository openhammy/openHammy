import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { type Browser, chromium } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type DevServer, startDevServer } from './devServer'
import { devices, screenshots } from './devices'

// The primitives (ui/controls and ui/sheet) in each look, light and dark, on the development-only
// primitives page: the inset list with a row swiped open, the segmented control, switches, buttons, text
// fields and filter menus, then a menu, a sheet, an alert and an action sheet open. Screenshots go next to
// the Today ones; the test checks what a screenshot can't be trusted to show.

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

describe('The primitives in each look', () => {
  for (const device of devices) {
    for (const colorScheme of ['light', 'dark'] as const) {
      it(`${device.name}, ${colorScheme}`, async () => {
        const context = await browser.newContext({ ...device.options, baseURL: server.origin, colorScheme, reducedMotion: 'reduce' })
        const page = await context.newPage()
        const errors: string[] = []
        page.on('pageerror', (error) => errors.push(error.message))
        const { width, height } = device.options.viewport!
        await page.goto('/primitives.html')
        await page.getByRole('heading', { level: 1, name: 'Primitives' }).waitFor()
        expect(await page.evaluate(() => document.documentElement.dataset['platform'])).toBe(device.platform)
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
        const shot = (name: string, fullPage = false) => page.screenshot({ path: join(screenshots, `primitives-${name}-${device.name}-${colorScheme}.png`), fullPage })

        // One row with its swipe actions showing (through the same button the keyboard uses).
        await page.getByRole('button', { name: 'Actions for 2×20 Threshold' }).evaluate((button: HTMLButtonElement) => button.click())
        await expect.poll(() => page.getByRole('button', { name: 'Delete: 2×20 Threshold' }).isVisible()).toBe(true)
        await shot('page', true)
        await page.getByRole('button', { name: 'Actions for 2×20 Threshold' }).evaluate((button: HTMLButtonElement) => button.click())

        // Controls big enough to hit on a touch screen.
        if (device.options.hasTouch === true) {
          for (const control of [page.getByRole('radio', { name: 'Week' }), page.getByRole('switch', { name: 'Save heart rate' }), page.getByRole('button', { name: 'Focus: Threshold' })]) {
            const box = (await control.boundingBox())!
            expect(box.height, await control.textContent() ?? '').toBeGreaterThanOrEqual(31)
          }
        }

        // A filter menu, next to its button and inside the window.
        await page.getByRole('button', { name: 'Focus: Threshold' }).click()
        const menu = page.getByRole('menu', { name: 'Focus' })
        await menu.waitFor()
        const menuBox = (await menu.boundingBox())!
        expect(menuBox.x).toBeGreaterThanOrEqual(0)
        expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(width)
        await shot('menu')
        await page.keyboard.press('Escape')
        await menu.waitFor({ state: 'hidden' })

        // A sheet with medium and large detents: half the screen on a phone, a card at regular widths.
        await page.getByRole('button', { name: 'Open a sheet' }).click()
        const sheet = page.getByRole('dialog', { name: 'Add a workout' })
        await sheet.waitFor()
        const panel = (await sheet.locator('[data-detent]').boundingBox())!
        if (device.compact) {
          expect(Math.abs(panel.y + panel.height - height)).toBeLessThan(2)
          expect(panel.height).toBeLessThanOrEqual(height / 2 + 1)
        } else {
          expect(Math.abs(panel.x + panel.width / 2 - width / 2)).toBeLessThan(2)
        }
        await shot('sheet')
        await page.keyboard.press('Escape')
        await sheet.waitFor({ state: 'detached' })

        await page.getByRole('button', { name: 'Open an alert' }).click()
        const alert = page.getByRole('alertdialog', { name: 'Delete this ride?' })
        await alert.waitFor()
        await shot('alert')
        await alert.getByRole('button', { name: 'Cancel' }).click()

        await page.getByRole('button', { name: 'Open an action sheet' }).click()
        const actions = page.getByRole('dialog', { name: 'Monday’s workout' })
        await actions.waitFor()
        await shot('actions')
        await actions.getByRole('button', { name: 'Cancel' }).click()

        await page.getByRole('button', { name: 'Open a menu' }).click()
        await page.getByRole('menu', { name: 'Workout' }).waitFor()
        await shot('context-menu')

        await context.close()
        expect(errors).toEqual([])
      })
    }
  }
})
