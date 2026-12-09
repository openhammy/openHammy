import { type Browser, chromium } from 'playwright-core'
import type { FakeTrainer } from '@openhammy/ride/fakeBluetooth'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type RunningServer, startBuiltServer } from './server'
import { fillRoom, newRidingContext, openToday, pedal, seedRidingHousehold, settleUploads, shows, showsExactly } from './rideRoom'
import { watchForProblems } from './watch'

// A free ride (no plan, no FTP step) ridden over the fake trainer: the rider shifts virtual gears, and
// the trainer is sent the flat road until the first shift, then one road grade per shift.

let server: RunningServer
let browser: Browser

beforeAll(async () => {
  server = await startBuiltServer()
  browser = await chromium.launch({
    channel: process.env['E2E_BROWSER_CHANNEL'] ?? 'chrome',
  })
})

afterAll(async () => {
  await browser?.close()
  await server?.stop()
})

const writes = (page: import('playwright-core').Page): Promise<number[][]> =>
  page.evaluate(() => (globalThis as unknown as { openhammyBluetooth: { trainer: FakeTrainer } }).openhammyBluetooth.trainer.writes.map((bytes) => [...bytes]))

describe('riding a free ride', () => {
  it('shifts gears from Today and ends in a ride named Free ride', async () => {
    const session = await seedRidingHousehold(browser, server)
    const context = await newRidingContext(browser, server, session, {
      viewport: { width: 1280, height: 900 },
    })
    const problems = await watchForProblems(context, server.origin)
    const page = await context.newPage()
    await openToday(page)
    await fillRoom(page)

    await page.getByTestId('today-free-ride').click()
    const preflight = page.getByRole('dialog', { name: 'Ready to ride?' })
    await preflight.waitFor()
    await preflight.getByRole('button', { name: 'Pair trainer' }).click()
    await shows(preflight.getByTestId('preflight-trainer'), 'connected')
    await preflight.getByRole('button', { name: 'Start workout' }).click()
    const ride = page.getByTestId('ride-screen')
    await ride.waitFor()

    // Waiting for the first pedal stroke, then the rider is in gear 4 of 24 (the flat road) with no speed to go by.
    await pedal(page, 'pedal')
    await showsExactly(ride.getByTestId('ride-gear'), 'Gear 4 of 24', 15_000)
    expect(await ride.getByTestId('ride-intensity-up').count()).toBe(0)
    expect(await writes(page)).toContainEqual([0x11, 0, 0, 0, 0, 0x28, 0x33])
    const before = (await writes(page)).filter((bytes) => bytes[0] === 0x11).length

    // One press of "harder" is one road grade: 0.5 % steeper than the flat road, in hundredths of a percent.
    await ride.getByTestId('ride-gear-up').click()
    await showsExactly(ride.getByTestId('ride-gear'), 'Gear 5 of 24')
    await page.keyboard.press('ArrowRight')
    await showsExactly(ride.getByTestId('ride-gear'), 'Gear 6 of 24')
    await page.keyboard.press('PageDown')
    await showsExactly(ride.getByTestId('ride-gear'), 'Gear 7 of 24')
    await page.keyboard.press('ArrowLeft')
    await showsExactly(ride.getByTestId('ride-gear'), 'Gear 6 of 24')
    // Gear 6 is two shifts above the flat road: +1.00 %. The last command is waited for, as a shift's command may follow a moment after it.
    await expect
      .poll(async () => (await writes(page)).filter((bytes) => bytes[0] === 0x11).at(-1), { timeout: 8_000 })
      .toEqual([0x11, 0, 0, 100, 0, 0x28, 0x33])
    expect((await writes(page)).filter((bytes) => bytes[0] === 0x11).length).toBeGreaterThan(before)

    await ride.getByTestId('ride-power-line').waitFor()
    expect(await ride.textContent()).not.toContain('holds this target')
    await ride.getByTestId('ride-end').click()
    await page.getByRole('dialog', { name: 'End the ride?' }).getByRole('button', { name: 'End and save' }).click()
    const completion = page.getByTestId('completion-screen')
    await completion.waitFor()
    await shows(completion, 'Free ride')
    await shows(completion, 'Ride complete')
    await completion.getByTestId('completion-saved').waitFor()
    expect(await completion.getByTestId('completion-ring').count()).toBe(0)
    expect(await completion.locator('.key-target').count()).toBe(0)
    await completion.getByTestId('completion-done').click()
    await settleUploads(page, problems)
    expect(problems.list).toEqual([])
    await context.close()
  })

  it('rides a free ride in a household that has no FTP', async () => {
    // A household is made once per server, so this one rides on a server of its own.
    const bare = await startBuiltServer()
    try {
      const session = await seedRidingHousehold(browser, bare, { ftp: false })
      const context = await newRidingContext(browser, bare, session, {
        viewport: { width: 1280, height: 900 },
      })
      const problems = await watchForProblems(context, bare.origin)
      const page = await context.newPage()
      await openToday(page)
      await fillRoom(page)
      await page.getByTestId('today-free-ride').click()
      const preflight = page.getByRole('dialog', { name: 'Ready to ride?' })
      await preflight.waitFor()
      await preflight.getByRole('button', { name: 'Pair trainer' }).click()
      await shows(preflight.getByTestId('preflight-trainer'), 'connected')
      await preflight.getByRole('button', { name: 'Start workout' }).click()
      const ride = page.getByTestId('ride-screen')
      await ride.waitFor()
      await pedal(page, 'pedal')
      await showsExactly(ride.getByTestId('ride-gear'), 'Gear 4 of 24', 15_000)
      await ride.getByTestId('ride-gear-up').click()
      await showsExactly(ride.getByTestId('ride-gear'), 'Gear 5 of 24')
      await ride.getByTestId('ride-end').click()
      await page.getByRole('dialog', { name: 'End the ride?' }).getByRole('button', { name: 'End and save' }).click()
      const completion = page.getByTestId('completion-screen')
      await completion.waitFor()
      await shows(completion, 'Free ride')
      await completion.getByTestId('completion-done').click()
      await settleUploads(page, problems)
      expect(problems.list).toEqual([])
      await context.close()
    } finally {
      await bare.stop()
    }
  })
})
