import { type Browser, type Page, chromium } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type RunningServer, startBuiltServer } from './server'
import { waitForWrites, watchForProblems } from './watch'

const PASSWORD = 'a household password'

let server: RunningServer
let browser: Browser

beforeAll(async () => {
  server = await startBuiltServer()
  // Chrome, as installed on the machine (GitHub's runners have it): no browser download is needed.
  browser = await chromium.launch({ channel: process.env['E2E_BROWSER_CHANNEL'] ?? 'chrome' })
})

afterAll(async () => {
  await browser?.close()
  await server?.stop()
})

/** "Who's riding?" appears after sign-in when the household has more than one rider. */
async function pickRiderIfAsked(page: Page, name: string): Promise<void> {
  const choice = page.getByRole('button', { name: new RegExp(`^${name}`, 'u') })
  const app = page.getByRole('navigation', { name: 'Sections' })
  await choice.or(app).first().waitFor()
  if (await choice.isVisible()) await choice.click()
  await app.waitFor()
}

/** Opens a section from the sidebar; some pages have other links with the same words in them. */
async function goTo(page: Page, section: 'Today' | 'Plan' | 'Library' | 'History' | 'Profile'): Promise<void> {
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: section, exact: true }).click()
}

describe('a household using the built server', () => {
  it('creates a password and a rider, edits a workout, plans it, and finds it all again', async () => {
    const context = await browser.newContext({ baseURL: server.origin, viewport: { width: 1280, height: 900 } })
    const problems = await watchForProblems(context, server.origin)
    const page = await context.newPage()

    // First run: the household password.
    await page.goto('/')
    await expect.poll(() => page.getByRole('heading', { level: 1, name: 'Create your household password' }).isVisible()).toBe(true)
    await page.getByLabel('Household password', { exact: true }).fill(PASSWORD)
    await page.getByLabel('Type it again').fill(PASSWORD)
    await page.getByRole('button', { name: 'Create password' }).click()

    // The first rider.
    await page.getByRole('heading', { level: 1, name: "Who's riding?" }).waitFor()
    await page.getByLabel('Name').fill('Alex')
    await page.getByRole('button', { name: 'Start riding' }).click()
    await page.getByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening), Alex$/u }).waitFor()

    // Add a second rider on Profile.
    await goTo(page, 'Profile')
    // On a computer the household's settings are on Profile's Settings tab.
    await page.getByRole('navigation', { name: 'Profile' }).getByRole('link', { name: 'Settings' }).click()
    await page.getByRole('button', { name: 'Add rider' }).click()
    await page.getByRole('dialog', { name: 'Add a rider' }).getByLabel('Name').fill('Sam')
    await page.getByRole('dialog', { name: 'Add a rider' }).getByRole('button', { name: 'Add rider' }).click()
    await page.getByRole('list', { name: 'Riders' }).getByText('Sam').waitFor()

    // Edit a workout: make a copy of a curated one, then change it again after it is saved.
    await goTo(page, 'Library')
    await page.getByRole('button', { name: 'Actions for Recovery Spin 40' }).click()
    await page.getByRole('menuitem', { name: 'Edit a copy' }).click()
    await page.getByRole('textbox', { name: 'Workout name' }).fill('Sunday Spin')
    await page.getByRole('button', { name: 'Save workout' }).click()
    await page.getByRole('heading', { level: 2, name: 'Sunday Spin' }).waitFor()
    await page.getByRole('button', { name: 'Edit', exact: true }).click()
    await page.getByRole('textbox', { name: 'Workout name' }).fill('Sunday Easy Spin')
    await page.getByRole('button', { name: 'Save workout' }).click()
    await page.getByRole('heading', { level: 2, name: 'Sunday Easy Spin' }).waitFor()

    // Plan it for the last day of this week.
    await goTo(page, 'Plan')
    // The column's strip chooses the last day; its card offers a workout.
    await page.getByRole('list', { name: 'Days of the week' }).getByRole('button').last().click()
    await page.getByTestId('plan-day-rest').getByRole('button', { name: /^Add a workout on/u }).click()
    await page.getByRole('dialog', { name: 'Add a workout' }).getByRole('tab', { name: 'My workouts' }).click()
    await page.getByRole('button', { name: 'Add Sunday Easy Spin' }).click()
    // The pane follows the week by itself to its one workout.
    await page.getByRole('region', { name: 'Workout', exact: true }).getByText('Sunday Easy Spin').first().waitFor()

    await waitForWrites(problems)

    // Reload: the cookie signs this browser in again, and everything is still there.
    await page.reload()
    await pickRiderIfAsked(page, 'Alex')
    await goTo(page, 'Plan')
    await page.getByRole('region', { name: 'Workout', exact: true }).getByText('Sunday Easy Spin').first().waitFor()
    await goTo(page, 'Library')
    await page.getByRole('tab', { name: 'My workouts' }).click()
    await page.getByText('Sunday Easy Spin').first().waitFor()
    await goTo(page, 'Profile')
    await page.getByRole('navigation', { name: 'Profile' }).getByRole('link', { name: 'Settings' }).click()
    await page.getByRole('list', { name: 'Riders' }).getByText('Sam').waitFor()

    // A second device: a fresh browser with no cookie signs in with the password and sees the same.
    const other = await browser.newContext({ baseURL: server.origin, viewport: { width: 390, height: 844 } })
    const otherProblems = await watchForProblems(other, server.origin)
    const phone = await other.newPage()
    await phone.goto('/')
    await phone.getByLabel('Password', { exact: true }).fill(PASSWORD)
    await phone.getByRole('button', { name: 'Sign in' }).click()
    await pickRiderIfAsked(phone, 'Alex')
    await goTo(phone, 'Plan')
    // A phone's Plan shows the chosen day (today) as a card and the rest of the week under Coming up.
    await phone.getByRole('main').getByText('Sunday Easy Spin').first().waitFor()

    await context.close()
    await other.close()

    // Nothing went wrong in either browser: no console error or warning, no failed or refused request,
    // no Content-Security-Policy violation, nothing sent anywhere but the server itself.
    expect(problems.list).toEqual([])
    expect(otherProblems.list).toEqual([])
  })

  // The check above only means something if it can fail. This asks the page to reach another site, which
  // the Content-Security-Policy forbids, and expects the watcher to report the violation.
  it('notices a page that tries to reach another site', async () => {
    const context = await browser.newContext({ baseURL: server.origin })
    const problems = await watchForProblems(context, server.origin)
    const page = await context.newPage()
    await page.goto('/')
    await page.evaluate(() => fetch('https://example.invalid/').catch(() => undefined))
    await expect.poll(() => problems.list.some((problem) => problem.includes('CSP violation: connect-src'))).toBe(true)
    await context.close()
  })
})
