import { mkdirSync } from 'node:fs'
import { type Browser, type Page, chromium } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type FakeIntervalsHost, startFakeIntervals } from './fakeIntervalsHost'
import { type RunningServer, startBuiltServer } from './server'
import { WORKOUT, newRidingContext, planAhead, rideAFewSeconds, seedRidingHousehold } from './rideRoom'
import { waitForWrites, watchForProblems } from './watch'

// Planned workouts both ways between Plan and an intervals.icu calendar (the stand-in behind a real port):
// what openHammy plans lands on the calendar, a coach's ride workout lands in Plan marked intervals.icu
// without Move or Delete, a run is listed with its reason, and when the key stops working the rider can
// let the coach's workouts go with Disconnect. Pictures go to the folder named by E2E_PICTURES, when set.

const KEY = 'abc12345key'
const PICTURES = process.env['E2E_PICTURES']

let intervals: FakeIntervalsHost
let server: RunningServer
let browser: Browser
let session: Awaited<ReturnType<typeof seedRidingHousehold>>

beforeAll(async () => {
  intervals = await startFakeIntervals()
  server = await startBuiltServer({ OPENHAMMY_INTERVALS_URL: intervals.origin })
  browser = await chromium.launch({ channel: process.env['E2E_BROWSER_CHANNEL'] ?? 'chrome' })
  if (PICTURES !== undefined) mkdirSync(PICTURES, { recursive: true })
})

afterAll(async () => {
  await browser?.close()
  await server?.stop()
  await intervals?.stop()
}, 180_000)

const desktop = { viewport: { width: 1280, height: 900 } }
const dayOffset = (): number => (new Date().getDay() === 0 ? -1 : 1)
const dateAt = (offset: number): string => {
  const date = new Date()
  date.setDate(date.getDate() + offset)
  return date.toLocaleDateString('en-CA')
}


/** Changes a plan entry the way the app's own client writes it: the whole entry again, on its current revision. */
async function changeEntry(page: Page, entryId: string, overrides: Record<string, unknown>): Promise<void> {
  await page.evaluate(
    async ({ entryId, overrides }) => {
      const profiles = (await (await fetch('/api/profiles')).json()) as { profiles: { id: string }[] }
      const profile = profiles.profiles[0]!.id
      const changes = (await (await fetch(`/api/profiles/${profile}/changes?limit=500`)).json()) as { changes: Record<string, unknown>[] }
      const current = changes.changes.find((item) => item['kind'] === 'plan_entry' && item['id'] === entryId)!
      const { kind: _kind, id: _id, seq: _seq, updated_at: _updated, created_at: _created, revision, deleted_at: _deleted, made_by: _by, ...rest } = current
      const response = await fetch(`/api/profiles/${profile}/plan-entries/${entryId}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...rest, base_revision: revision, deleted: false, ...overrides }) })
      if (!response.ok) throw new Error(`plan entry: ${response.status}`)
    },
    { entryId, overrides },
  )
}

describe('planned workouts and intervals.icu', () => {
  it('sends the planned workout to the calendar as an event of its own after the rider connects', async () => {
    session = await seedRidingHousehold(browser, server)
    const context = await newRidingContext(browser, server, session, desktop)
    const problems = await watchForProblems(context, server.origin)
    const page = await context.newPage()
    await page.goto('/profile/settings/intervals')
    const card = page.getByRole('region', { name: 'intervals.icu' })
    await card.getByLabel('API key').fill(KEY)
    await card.getByRole('button', { name: 'Connect' }).click()
    await card.getByTestId('intervals-status').filter({ hasText: 'Connected as Ada Rider' }).waitFor()
    await expect.poll(() => intervals.intervals.to('POST', '/athlete/0/events').length, { message: 'the plan did not reach the calendar', timeout: 30_000 }).toBe(1)
    const [made] = intervals.intervals.to('POST', '/athlete/0/events')
    expect(made!.json).toMatchObject({ category: 'WORKOUT', name: WORKOUT, indoor: true, start_date_local: `${dateAt(0)}T00:00:00` })
    expect(String(made!.json!['external_id'])).toMatch(/^openhammy-plan-[0-9a-f-]{36}$/u)
    expect(Buffer.from(String(made!.json!['file_contents_base64']), 'base64').subarray(8, 12).toString('latin1')).toBe('.FIT')
    await context.close()
    expect(problems.list).toEqual([])
  })

  it('moves the event with the entry and deletes it with the entry, as the app’s own client writes them', async () => {
    const context = await newRidingContext(browser, server, session, desktop)
    const problems = await watchForProblems(context, server.origin)
    const page = await context.newPage()
    await page.goto('/plan')
    await planAhead(page, 'Second spin', 3)
    await expect.poll(() => intervals.intervals.to('POST', '/athlete/0/events').length, { message: 'the second workout did not reach the calendar', timeout: 30_000 }).toBe(2)
    const made = intervals.intervals.to('POST', '/athlete/0/events')[1]!
    const entryId = String(made.json!['external_id']).slice('openhammy-plan-'.length)
    const eventId = [...intervals.intervals.events.keys()][1]!
    const change = (overrides: Record<string, unknown>): Promise<void> => changeEntry(page, entryId, overrides)
    await change({ day: dateAt(2) })
    await expect.poll(() => intervals.intervals.to('PUT', `/athlete/0/events/${eventId}`).length, { message: 'the move did not reach the calendar', timeout: 30_000 }).toBe(1)
    expect(intervals.intervals.events.get(eventId)).toMatchObject({ start_date_local: `${dateAt(2)}T00:00:00` })
    await change({ day: dateAt(2), deleted: true })
    await expect.poll(() => intervals.intervals.to('DELETE', `/athlete/0/events/${eventId}`).length, { message: 'the removal did not reach the calendar', timeout: 30_000 }).toBe(1)
    expect(intervals.intervals.events.has(eventId)).toBe(false)
    expect(intervals.intervals.to('POST', '/athlete/0/events')).toHaveLength(2)
    await context.close()
    expect(problems.list).toEqual([])
  })

  it('never reads back an event it made, overwrites an edit made there, and sends nothing more once the event is deleted there', async () => {
    const context = await newRidingContext(browser, server, session, desktop)
    const problems = await watchForProblems(context, server.origin)
    const page = await context.newPage()
    await page.goto('/plan')
    await planAhead(page, 'Third spin', 4)
    await expect.poll(() => intervals.intervals.to('POST', '/athlete/0/events').length, { timeout: 30_000 }).toBe(3)
    const made = intervals.intervals.to('POST', '/athlete/0/events')[2]!
    const entryId = String(made.json!['external_id']).slice('openhammy-plan-'.length)
    const eventId = [...intervals.intervals.events.keys()][1]!
    intervals.intervals.events.get(eventId)!['name'] = 'Edited on intervals.icu'
    // A calendar that lists its workout file, as intervals.icu does for a coach's, would give a read-back something to import.
    intervals.intervals.events.get(eventId)!['workout_file_base64'] = String(made.json!['file_contents_base64'])
    // Opening Plan asks the server to read the calendar now; the edited event must not come back as a workout.
    const reads = intervals.intervals.to('GET', '/athlete/0/events').length
    await page.evaluate(async () => {
      const profiles = (await (await fetch('/api/profiles')).json()) as { profiles: { id: string }[] }
      await fetch(`/api/intervals/profiles/${profiles.profiles[0]!.id}/plan/sync`, { method: 'POST' })
    })
    await expect.poll(() => intervals.intervals.to('GET', '/athlete/0/events').length, { timeout: 30_000 }).toBeGreaterThan(reads)
    await page.waitForTimeout(2000)
    // The page does not reload Plan on its own after a fetch, so ask the server what it holds.
    const pulled = await page.evaluate(async () => {
      const profiles = (await (await fetch('/api/profiles')).json()) as { profiles: { id: string }[] }
      const changes = (await (await fetch(`/api/profiles/${profiles.profiles[0]!.id}/changes?limit=500`)).json()) as { changes: Record<string, unknown>[] }
      return changes.changes.filter((item) => item['kind'] === 'plan_entry' && item['made_by'] === 'intervals' && item['deleted_at'] === null).map((item) => String(item['name']))
    })
    expect(pulled).toEqual([])
    await changeEntry(page, entryId, { day: dateAt(3) })
    await expect.poll(() => intervals.intervals.to('PUT', `/athlete/0/events/${eventId}`).length, { timeout: 30_000 }).toBe(1)
    expect(intervals.intervals.events.get(eventId)).toMatchObject({ name: 'Third spin', start_date_local: `${dateAt(3)}T00:00:00` })

    intervals.intervals.events.delete(eventId)
    await changeEntry(page, entryId, { day: dateAt(2) })
    await expect.poll(() => intervals.intervals.to('PUT', `/athlete/0/events/${eventId}`).length, { timeout: 30_000 }).toBe(2)
    await changeEntry(page, entryId, { day: dateAt(3) })
    await page.waitForTimeout(8000)
    expect(intervals.intervals.to('PUT', `/athlete/0/events/${eventId}`)).toHaveLength(2)
    expect(intervals.intervals.to('POST', '/athlete/0/events')).toHaveLength(3)
    await context.close()
    expect(problems.list).toEqual([])
  })

  it('shows a coach’s ride workout in Plan marked intervals.icu, rideable but not movable, and lists a run with its reason', async () => {
    const fit = String(intervals.intervals.to('POST', '/athlete/0/events')[0]!.json!['file_contents_base64'])
    const start = `${dateAt(dayOffset())}T00:00:00`
    intervals.intervals.addEvent({ name: 'Coach threshold', start_date_local: start, workout_file_base64: fit })
    intervals.intervals.addEvent({ name: 'Easy jog', type: 'Run', start_date_local: start, workout_file_base64: fit })
    const context = await newRidingContext(browser, server, session, desktop)
    const problems = await watchForProblems(context, server.origin)
    const page = await context.newPage()
    await page.goto('/plan')
    const row = page.locator('li.plan-row', { hasText: 'Coach threshold' })
    await row.waitFor({ timeout: 30_000 })
    await row.getByText('intervals.icu').waitFor()
    expect(await row.getAttribute('draggable')).toBe('false')
    // The swipe tray offers Ride and nothing that edits it.
    expect(await row.locator('.swipe-action').evaluateAll((buttons) => buttons.map((button) => button.getAttribute('aria-label')))).toEqual(['Ride: Coach threshold'])
    const notes = page.getByTestId('plan-not-synced')
    await notes.waitFor({ timeout: 30_000 })
    await notes.locator('summary').click()
    await notes.getByText(/Easy jog/u).waitFor()
    expect(await notes.textContent()).toContain('It is a run workout, and openHammy plans rides')
    if (PICTURES !== undefined) await page.screenshot({ path: `${PICTURES}/plan-screen.png` })
    await context.close()
    expect(problems.list).toEqual([])
  })

  it('uploads a ride of a planned workout with the event it followed once the ride is linked to the entry', async () => {
    const context = await newRidingContext(browser, server, session, desktop)
    const page = await context.newPage()
    await page.goto('/')
    await page.getByTestId('today-planned').waitFor()
    const first = intervals.intervals.to('POST', '/athlete/0/events')[0]!
    const entryId = String(first.json!['external_id']).slice('openhammy-plan-'.length)
    const eventId = String([...intervals.intervals.events.keys()][0])
    // The calendar is down while the ride is saved, so its upload waits; the link is made meanwhile, as a client of the plan API would.
    intervals.intervals.failWith = 503
    await rideAFewSeconds(page)
    await page.getByTestId('completion-screen').getByTestId('completion-done').click()
    const rideId = await page.evaluate(async () => {
      const profiles = (await (await fetch('/api/profiles')).json()) as { profiles: { id: string }[] }
      for (let attempt = 0; attempt < 60; attempt += 1) {
        const changes = (await (await fetch(`/api/profiles/${profiles.profiles[0]!.id}/changes?limit=500`)).json()) as { changes: Record<string, unknown>[] }
        const ride = changes.changes.find((item) => item['kind'] === 'ride')
        if (ride !== undefined) return String(ride['id'])
        await new Promise((resolve) => setTimeout(resolve, 500))
      }
      throw new Error('the ride did not reach the server')
    })
    await changeEntry(page, entryId, { ride_id: rideId })
    intervals.intervals.failWith = null
    await expect.poll(() => intervals.intervals.to('POST', '/athlete/0/activities').some((request) => request.query.get('paired_event_id') !== null), { message: 'the ride did not upload with its event', timeout: 90_000 }).toBe(true)
    expect(intervals.intervals.to('POST', '/athlete/0/activities').at(-1)!.query.get('paired_event_id')).toBe(eventId)
    await context.close()
  })

  it('keeps the coach’s workout when the key stops working and offers Disconnect, which lets it go', async () => {
    intervals.intervals.revoke(KEY)
    const context = await newRidingContext(browser, server, session, desktop)
    const problems = await watchForProblems(context, server.origin)
    const page = await context.newPage()
    await page.goto('/plan')
    await page.locator('li.plan-row', { hasText: 'Coach threshold' }).waitFor({ timeout: 30_000 })
    // The plan pass runs at the next opening of Plan or change; ask for it and wait for the drop.
    await page.goto('/profile/settings/intervals')
    const card = page.getByRole('region', { name: 'intervals.icu' })
    await card.getByText(/stopped accepting your key/u).waitFor({ timeout: 40_000 })
    await page.goto('/plan')
    await page.locator('li.plan-row', { hasText: 'Coach threshold' }).waitFor()
    await page.goto('/profile/settings/intervals')
    await card.getByText(/stopped accepting your key/u).waitFor()
    if (PICTURES !== undefined) await page.screenshot({ path: `${PICTURES}/profile-reconnect-needed.png` })
    await card.getByRole('button', { name: 'Disconnect' }).click()
    const confirm = page.getByRole('alertdialog', { name: 'Disconnect intervals.icu?' })
    await confirm.getByText(/leave Plan, except ones you rode/u).waitFor()
    await confirm.getByRole('button', { name: 'Disconnect' }).click()
    await card.getByTestId('intervals-status').filter({ hasText: 'Not connected' }).waitFor()
    await waitForWrites(problems)
    await page.goto('/plan')
    await page.getByRole('heading', { name: WORKOUT }).first().waitFor()
    expect(await page.locator('li.plan-row', { hasText: 'Coach threshold' }).count()).toBe(0)
    await context.close()
    expect(problems.list).toEqual([])
  })
})
