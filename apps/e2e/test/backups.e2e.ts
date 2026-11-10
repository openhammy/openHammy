import { readFile } from 'node:fs/promises'
import { type Browser, chromium } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type RunningServer, startBuiltServer } from './server'
import { waitForWrites, watchForProblems } from './watch'

const PASSWORD = 'a household password'

let server: RunningServer
let browser: Browser

beforeAll(async () => {
  server = await startBuiltServer()
  browser = await chromium.launch({ channel: process.env['E2E_BROWSER_CHANNEL'] ?? 'chrome' })
})

afterAll(async () => {
  await browser?.close()
  await server?.stop()
})

describe('backups, the export and the update notice, against the built server', () => {
  it('downloads everything as a zip, keeps the switches across a reload, and reaches no other site', async () => {
    const context = await browser.newContext({ baseURL: server.origin, viewport: { width: 1280, height: 900 }, acceptDownloads: true })
    const problems = await watchForProblems(context, server.origin)
    const page = await context.newPage()

    await page.goto('/')
    await page.getByLabel('Household password', { exact: true }).fill(PASSWORD)
    await page.getByLabel('Type it again').fill(PASSWORD)
    await page.getByRole('button', { name: 'Create password' }).click()
    await page.getByLabel('Name').fill('Alex')
    await page.getByRole('button', { name: 'Start riding' }).click()
    await page.getByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening), Alex$/u }).waitFor()

    // One workout of Alex's own, so the zip has a FIT workout file to show.
    await page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'Library', exact: true }).click()
    await page.getByRole('button', { name: 'Actions for Recovery Spin 40' }).click()
    await page.getByRole('menuitem', { name: 'Edit a copy' }).click()
    await page.getByRole('textbox', { name: 'Workout name' }).fill('Sunday Spin')
    await page.getByRole('button', { name: 'Save workout' }).click()
    await page.getByRole('heading', { level: 2, name: 'Sunday Spin' }).waitFor()
    await waitForWrites(problems)

    await page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'Profile', exact: true }).click()
    // On a computer the household's settings are on Profile's Settings tab.
    await page.getByRole('navigation', { name: 'Profile' }).getByRole('link', { name: 'Settings' }).click()
    const backups = page.getByRole('region', { name: 'Backups' })
    const updates = page.getByRole('region', { name: 'Updates' })
    await backups.waitFor()

    // Download everything: a real zip from the real server.
    const [download] = await Promise.all([page.waitForEvent('download'), backups.getByRole('button', { name: 'Download' }).click()])
    expect(download.suggestedFilename()).toMatch(/^openhammy-export-\d{4}-\d{2}-\d{2}\.zip$/u)
    const zip = await readFile((await download.path()) ?? '')
    expect(zip.subarray(0, 4).toString('latin1')).toBe('PK\u0003\u0004')
    for (const name of ['openhammy-export.json', 'workouts/Alex/Sunday-Spin.fit']) expect(zip.includes(Buffer.from(name))).toBe(true)
    await backups.getByText(/Saved openhammy-export-\d{4}-\d{2}-\d{2}\.zip to your downloads\./u).waitFor()

    // The nightly copy is off until turned on, and stays on after a reload.
    const nightly = backups.getByRole('switch', { name: 'Keep a nightly copy' })
    expect(await nightly.getAttribute('aria-checked')).toBe('false')
    await nightly.click()
    await expect.poll(() => nightly.getAttribute('aria-checked')).toBe('true')
    await backups.getByText('Last copy').waitFor()
    // The update check is on by default, and the page never asks GitHub itself: nothing leaves the server's own origin.
    const check = updates.getByRole('switch', { name: 'Check for updates' })
    expect(await check.getAttribute('aria-checked')).toBe('true')
    await check.click()
    await expect.poll(() => check.getAttribute('aria-checked')).toBe('false')
    await waitForWrites(problems)

    await page.reload()
    await expect.poll(() => page.getByRole('region', { name: 'Backups' }).getByRole('switch', { name: 'Keep a nightly copy' }).getAttribute('aria-checked')).toBe('true')
    await expect.poll(() => page.getByRole('region', { name: 'Updates' }).getByRole('switch', { name: 'Check for updates' }).getAttribute('aria-checked')).toBe('false')
    await page.getByText('Update checks are off.').waitFor()

    // The paid-app line is a link, not a request.
    const line = page.getByRole('link', { name: 'Hammy does it all for you' })
    expect(await line.getAttribute('href')).toMatch(/^https:\/\/apps\.apple\.com\/app\/id6820151693/u)

    await context.close()
    expect(problems.list).toEqual([])
  })
})
