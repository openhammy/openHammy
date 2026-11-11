import { type Browser, chromium, type Locator } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type DevServer, startDevServer } from './devServer'
import { devices } from './devices'

// A touch screen has no hover: a hover style there stays on after a tap, until the next tap somewhere else.
// So a row tapped on a phone goes back to how it looked before, and a mouse over a row on a computer still lights it.

let server: DevServer
let browser: Browser

beforeAll(async () => {
  server = await startDevServer()
  browser = await chromium.launch({ channel: process.env['E2E_BROWSER_CHANNEL'] ?? 'chrome' })
})

afterAll(async () => {
  await browser?.close()
  await server?.stop()
})

const background = (element: Locator) => element.evaluate((node) => getComputedStyle(node).backgroundColor)

async function rowOnPrimitives(deviceName: string) {
  const device = devices.find((candidate) => candidate.name === deviceName)!
  const context = await browser.newContext({ ...device.options, baseURL: server.origin, reducedMotion: 'reduce' })
  const page = await context.newPage()
  await page.goto('/primitives.html')
  await page.getByRole('heading', { level: 1, name: 'Primitives' }).waitFor()
  const row = page.getByRole('link', { name: /FTP/u }).first()
  await row.waitFor()
  const hoverColour = await page.evaluate(() => {
    const probe = document.createElement('div')
    probe.style.background = 'var(--row-hover)'
    document.body.append(probe)
    const colour = getComputedStyle(probe).backgroundColor
    probe.remove()
    return colour
  })
  return { context, page, row, hoverColour }
}

describe('Hover on a touch screen and with a mouse', () => {
  it('a tapped row on a phone does not keep the hover background', async () => {
    const { context, row, hoverColour } = await rowOnPrimitives('iphone')
    const resting = await background(row)
    expect(resting).not.toBe(hoverColour)
    await row.tap()
    await expect.poll(() => row.evaluate((node) => node.matches(':active')), { timeout: 5_000 }).toBe(false)
    expect(await row.evaluate((node) => node.matches(':hover'))).toBe(true)
    expect(await background(row)).toBe(resting)
    await context.close()
  })

  it('a row under the mouse on a computer shows the hover background', async () => {
    const { context, row, hoverColour } = await rowOnPrimitives('desktop')
    expect(await background(row)).not.toBe(hoverColour)
    await row.hover()
    await expect.poll(() => background(row)).toBe(hoverColour)
    await context.close()
  })
})
