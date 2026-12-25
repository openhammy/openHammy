import { makeWorkout, steady } from '@openhammy/domain'
import { encodeFitWorkout } from '@openhammy/ride/fitWorkout'
import { describe, expect, it, vi } from 'vitest'
import { signedInHarness, workoutDocument } from './helpers'
import { RIDE, rideRow, samplesObject, sha } from './rideFixtures'

const KEY = 'abc12345key'

const entryBody = (overrides: Record<string, unknown> = {}) => ({
  base_revision: 0,
  day: '2026-11-10',
  workout_source: 'library',
  workout_id: 'sweet-spot',
  name: 'Sweet spot',
  focus: 'Threshold',
  detail: 'Two blocks',
  document: workoutDocument(),
  ride_id: null,
  deleted: false,
  ...overrides,
})

/** A FIT workout as intervals.icu hands one over: ten minutes easy, then five at threshold. */
const coachedFit = (): string => Buffer.from(encodeFitWorkout({ id: 'coach', name: 'Coach', document: makeWorkout([steady(600, 0.6), steady(300, 1)]) }, { ftpWatts: 250 })).toString('base64')

/** A rider connected at 11:00 where they are (Berlin), the day the first tests plan around. */
async function connected() {
  const h = await signedInHarness()
  const rider = await h.rider('Anna')
  h.clock.now = new Date('2026-11-08T10:00:00.000Z')
  expect((await h.as('PUT', `/api/intervals/profiles/${rider}/connection`, { api_key: KEY, time_zone: 'Europe/Berlin' })).status).toBe(200)
  const put = (id: string, overrides: Record<string, unknown> = {}) => h.as('PUT', `/api/profiles/${rider}/plan-entries/${id}`, entryBody(overrides))
  const sync = () => h.intervalsService.tick()
  const later = async (seconds: number) => {
    h.clock.advance(seconds * 1000)
    await sync()
  }
  const entries = async () => ((await h.as('GET', `/api/profiles/${rider}/changes?limit=500`)).body.changes as Record<string, unknown>[]).filter((change) => change['kind'] === 'plan_entry')
  const notSynced = async () => (await h.as('GET', `/api/intervals/profiles/${rider}/plan`)).body.not_synced as { direction: string; day: string; name: string; reason: string }[]
  return { h, rider, put, sync, later, entries, notSynced }
}

describe('sending planned workouts to intervals.icu', () => {
  it('makes an indoor workout event with the workout as a FIT file, moves it with the entry and deletes it with the entry', async () => {
    const { h, put, sync } = await connected()
    expect((await put('p1')).status).toBe(200)
    await sync()
    const [made] = h.intervals.to('POST', '/athlete/0/events')
    expect(made!.json).toMatchObject({ category: 'WORKOUT', start_date_local: '2026-11-10T00:00:00', indoor: true, type: 'Ride', name: 'Sweet spot', external_id: 'openhammy-plan-p1' })
    expect(Buffer.from(String(made!.json!['file_contents_base64']), 'base64').subarray(8, 12).toString()).toBe('.FIT')
    expect(String(made!.json!['filename'])).toMatch(/\.fit$/u)
    const [id] = [...h.intervals.events.keys()]

    await sync()
    expect(h.intervals.to('POST', '/athlete/0/events')).toHaveLength(1)
    expect(h.intervals.to('PUT', `/athlete/0/events/${id}`)).toHaveLength(0)

    expect((await put('p1', { base_revision: 1, day: '2026-11-12' })).status).toBe(200)
    await sync()
    expect(h.intervals.to('PUT', `/athlete/0/events/${id}`).map((request) => request.json!['start_date_local'])).toEqual(['2026-11-12T00:00:00'])
    expect(h.intervals.events.size).toBe(1)

    expect((await put('p1', { base_revision: 2, day: '2026-11-12', deleted: true })).status).toBe(200)
    await sync()
    expect(h.intervals.to('DELETE', `/athlete/0/events/${id}`)).toHaveLength(1)
    expect(h.intervals.events.size).toBe(0)
  })

  it('sends only entries from the connection day on, and keeps the event of a ridden entry', async () => {
    const { h, put, sync } = await connected()
    await put('before', { day: '2026-11-07' })
    await put('p1')
    await sync()
    expect(h.intervals.to('POST', '/athlete/0/events').map((request) => request.json!['external_id'])).toEqual(['openhammy-plan-p1'])

    const [id] = [...h.intervals.events.keys()]
    await put('p1', { base_revision: 1, ride_id: RIDE })
    await put('p1', { base_revision: 2, ride_id: RIDE, day: '2026-11-11', deleted: true })
    await sync()
    expect(h.intervals.events.size).toBe(1)
    expect(h.intervals.to('PUT', `/athlete/0/events/${id}`)).toHaveLength(0)
    expect(h.intervals.to('DELETE', `/athlete/0/events/${id}`)).toHaveLength(0)
  })

  // Skipping ridden workouts on send must not skip noticing a missing event on the same pass.
  it('detaches a ridden entry deleted remotely while still sending an unlinked workout', async () => {
    const { h, rider, put, sync } = await connected()
    expect((await put('sent')).status).toBe(200)
    await sync()
    h.intervals.events.clear()
    expect((await put('sent', { base_revision: 1, ride_id: RIDE })).status).toBe(200)
    expect((await put('next')).status).toBe(200)
    await sync()
    expect(h.db.prepare('SELECT entry_id, state FROM intervals_events WHERE profile_id = ? ORDER BY entry_id').all(rider)).toEqual([
      { entry_id: 'next', state: 'synced' },
      { entry_id: 'sent', state: 'detached' },
    ])
    expect((await put('sent', { base_revision: 2, day: '2026-11-12', ride_id: null })).status).toBe(200)
    await sync()
    expect([...h.intervals.events.values()].map((event) => event['external_id'])).toEqual(['openhammy-plan-next'])
    expect(h.intervals.requests.filter((request) => request.method === 'PUT' || request.method === 'DELETE')).toEqual([])
  })

  it('names an entry whose workout cannot be a file, and sends it once it changes', async () => {
    const { h, put, sync, notSynced } = await connected()
    // Fifty-one repeats is more than a FIT workout holds.
    const tooMany = { schemaVersion: 1, structure: { targetMode: 'relative', tolerance: 0.05, steps: [{ type: 'repeat', times: 51, steps: [{ type: 'steady', seconds: 60, target: 0.6 }] }] } }
    expect((await put('p1', { document: tooMany })).status).toBe(200)
    await sync()
    expect(h.intervals.to('POST', '/athlete/0/events')).toHaveLength(0)
    expect(await notSynced()).toEqual([{ direction: 'out', day: '2026-11-10', name: 'Sweet spot', reason: 'This workout has a repeat outside 1 to 50 times.' }])
    await sync()
    expect(h.intervals.to('POST', '/athlete/0/events')).toHaveLength(0)

    await put('p1', { base_revision: 1, document: workoutDocument(900) })
    await sync()
    expect(h.intervals.to('POST', '/athlete/0/events')).toHaveLength(1)
    expect(await notSynced()).toEqual([])
  })

  it('keeps the event of an entry whose changed workout cannot be a file, and deletes it when the entry is removed', async () => {
    const { h, put, sync, notSynced } = await connected()
    const tooMany = { schemaVersion: 1, structure: { targetMode: 'relative', tolerance: 0.05, steps: [{ type: 'repeat', times: 51, steps: [{ type: 'steady', seconds: 60, target: 0.6 }] }] } }
    await put('p1')
    await sync()
    const [id] = [...h.intervals.events.keys()]
    await put('p1', { base_revision: 1, document: tooMany })
    await sync()
    await sync()
    expect(await notSynced()).toHaveLength(1)
    expect(h.intervals.to('PUT', `/athlete/0/events/${id}`)).toHaveLength(0)

    await put('p1', { base_revision: 2, document: workoutDocument(900) })
    await sync()
    expect(h.intervals.to('PUT', `/athlete/0/events/${id}`)).toHaveLength(1)
    expect(h.intervals.to('POST', '/athlete/0/events')).toHaveLength(1)

    await put('p1', { base_revision: 3, document: tooMany })
    await sync()
    await put('p1', { base_revision: 4, document: tooMany, deleted: true })
    await sync()
    expect(h.intervals.to('DELETE', `/athlete/0/events/${id}`)).toHaveLength(1)
    expect(h.intervals.events.size).toBe(0)
  })

  it('takes up an event it made before a reconnect instead of making a second one', async () => {
    const { h, rider, put, sync } = await connected()
    await put('p1')
    await sync()
    const [id] = [...h.intervals.events.keys()]
    expect((await h.as('DELETE', `/api/intervals/profiles/${rider}/connection`)).status).toBe(200)
    expect((await h.as('PUT', `/api/intervals/profiles/${rider}/connection`, { api_key: KEY, time_zone: 'Europe/Berlin' })).status).toBe(200)
    await sync()
    expect(h.intervals.to('POST', '/athlete/0/events')).toHaveLength(1)
    expect(h.intervals.to('PUT', `/athlete/0/events/${id}`)).toHaveLength(1)
    expect(h.intervals.events.size).toBe(1)
    await sync()
    expect(h.intervals.to('PUT', `/athlete/0/events/${id}`)).toHaveLength(1)
  })

  it('takes up an event made before a reconnect for a day beyond the days the calendar is read', async () => {
    const { h, rider, put, sync } = await connected()
    await put('far', { day: '2026-12-20' })
    await sync()
    const [id] = [...h.intervals.events.keys()]
    expect((await h.as('DELETE', `/api/intervals/profiles/${rider}/connection`)).status).toBe(200)
    expect((await h.as('PUT', `/api/intervals/profiles/${rider}/connection`, { api_key: KEY, time_zone: 'Europe/Berlin' })).status).toBe(200)
    await sync()
    expect(h.intervals.to('POST', '/athlete/0/events')).toHaveLength(1)
    expect(h.intervals.to('PUT', `/athlete/0/events/${id}`)).toHaveLength(1)
    expect(h.intervals.events.size).toBe(1)
  })

  it('looks at the plan again at once when it changed while a pass was sending', async () => {
    const { h, put, sync } = await connected()
    await put('p1')
    let once = true
    h.intervals.duringEventCreate = async () => {
      if (!once) return
      once = false
      await put('p2', { workout_id: 'second' })
    }
    await sync()
    expect(h.intervals.to('POST', '/athlete/0/events').map((request) => request.json!['external_id'])).toEqual(['openhammy-plan-p1'])
    await sync()
    expect(h.intervals.to('POST', '/athlete/0/events').map((request) => request.json!['external_id'])).toEqual(['openhammy-plan-p1', 'openhammy-plan-p2'])
  })

  it('waits before trying again after a fault that is not an intervals.icu answer', async () => {
    const { h, sync, later } = await connected()
    const reading = vi.spyOn(h.intervalsService['api'], 'workouts').mockRejectedValue(new Error('unexpected'))
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await sync()
    await sync()
    expect(reading).toHaveBeenCalledTimes(1)
    await later(16)
    expect(reading).toHaveBeenCalledTimes(2)
    quiet.mockRestore()
  })

  it('waits out a 429 and tries the same step again, without making a second event', async () => {
    const { h, put, sync, later } = await connected()
    await put('p1')
    h.intervals.failWith = 429
    h.intervals.retryAfter = 120
    await sync()
    expect(h.intervals.events.size).toBe(0)
    h.intervals.failWith = null
    await later(60)
    expect(h.intervals.events.size).toBe(0)
    await later(70)
    expect(h.intervals.events.size).toBe(1)
  })

  it('keeps the entry and tries the same step again when intervals.icu answers a plan send with a 5xx', async () => {
    const { h, put, sync, later, entries } = await connected()
    await put('p1')
    h.intervals.failNextEventWrite = 503
    await sync()
    expect(h.intervals.events.size).toBe(0)
    expect(await entries()).toMatchObject([{ id: 'p1', made_by: null, deleted_at: null }])
    await later(900)
    expect(h.intervals.events.size).toBe(1)
    expect([...h.intervals.events.values()].map((event) => event['external_id'])).toEqual(['openhammy-plan-p1'])
    await later(900)
    expect(h.intervals.events.size).toBe(1)
    expect(await entries()).toMatchObject([{ id: 'p1', made_by: null, deleted_at: null }])
  })

  it('drops the connection when intervals.icu stops accepting the key', async () => {
    const { h, rider, put, sync } = await connected()
    await put('p1')
    h.intervals.revoke(KEY)
    await sync()
    expect((await h.as('GET', `/api/intervals/profiles/${rider}`)).body).toMatchObject({ connected: false, reconnect_needed: true })
  })
})

describe('reading the calendar into the plan', () => {
  it('makes an entry of a ride workout intervals.icu made, marked as its own, and follows its moves and deletion', async () => {
    const { h, sync, later, entries } = await connected()
    const id = h.intervals.addEvent({ name: 'Coach threshold', start_date_local: '2026-11-11T00:00:00', workout_file_base64: coachedFit() })
    await sync()
    const [entry] = await entries()
    expect(entry).toMatchObject({ id: `intervals-${id}`, day: '2026-11-11', name: 'Coach threshold', made_by: 'intervals', ride_id: null, deleted_at: null })
    const steps = (entry!['document'] as { structure: { steps: { seconds: number; target: number }[] } }).structure.steps
    expect(steps.map((step) => step.seconds)).toEqual([600, 300])

    h.intervals.events.get(id)!['start_date_local'] = '2026-11-13T00:00:00'
    await later(900)
    expect((await entries())[0]).toMatchObject({ day: '2026-11-13', revision: 2 })

    h.intervals.events.delete(id)
    await later(900)
    expect((await entries())[0]).toMatchObject({ deleted_at: expect.any(String) })
  })

  it('reads an event whose file sits in the workout object', async () => {
    const { h, sync, entries } = await connected()
    h.intervals.addEvent({ name: 'Nested', start_date_local: '2026-11-11T00:00:00', workout: { workout_file_base64: coachedFit() } })
    await sync()
    expect(await entries()).toHaveLength(1)
  })

  it('reads a week back and four weeks ahead, only workouts, only from a read of the calendar', async () => {
    const { h, sync } = await connected()
    await sync()
    const [asked] = h.intervals.to('GET', '/athlete/0/events')
    expect(Object.fromEntries(asked!.query)).toEqual({ oldest: '2026-11-01', newest: '2026-12-06', category: 'WORKOUT', ext: 'fit' })
  })

  it('lists what it cannot ride with the reason, and imports none of it', async () => {
    const { h, sync, entries, notSynced } = await connected()
    h.intervals.addEvent({ name: 'Easy jog', type: 'Run', start_date_local: '2026-11-09T00:00:00', workout_file_base64: coachedFit() })
    h.intervals.addEvent({ name: 'Ride by feel', start_date_local: '2026-11-10T00:00:00' })
    h.intervals.addEvent({ name: 'Broken', start_date_local: '2026-11-11T00:00:00', workout_file_base64: Buffer.from('not a fit file').toString('base64') })
    await sync()
    expect(await entries()).toEqual([])
    expect((await notSynced()).map(({ name, reason }) => [name, reason])).toEqual([
      ['Easy jog', 'It is a run workout, and openHammy plans rides'],
      ['Ride by feel', 'It has no steps to ride'],
      ['Broken', expect.stringMatching(/FIT/u)],
    ])
    const stored = h.db.prepare('SELECT event_id FROM intervals_skipped ORDER BY event_id').all() as { event_id: string }[]
    expect(stored.map((row) => row.event_id)).toEqual([...h.intervals.events.keys()].map(String).sort())
  })

  it('does not read again within fifteen minutes, but reads when the Plan is opened', async () => {
    const { h, rider, sync, later } = await connected()
    await sync()
    await later(600)
    expect(h.intervals.to('GET', '/athlete/0/events')).toHaveLength(1)
    expect((await h.as('POST', `/api/intervals/profiles/${rider}/plan/sync`, {})).status).toBe(204)
    await sync()
    expect(h.intervals.to('GET', '/athlete/0/events')).toHaveLength(2)
    await later(900)
    expect(h.intervals.to('GET', '/athlete/0/events')).toHaveLength(3)
  })
})

describe('each side edits what it made', () => {
  it('refuses to move or remove an entry intervals.icu made, but lets a ride be linked to it', async () => {
    const { h, rider, put, sync, entries } = await connected()
    const id = h.intervals.addEvent({ name: 'Coach threshold', start_date_local: '2026-11-11T00:00:00', workout_file_base64: coachedFit() })
    await sync()
    const entry = (await entries())[0]!
    const same = { base_revision: 1, day: '2026-11-11', workout_source: 'mine', workout_id: `intervals-${id}`, name: 'Coach threshold', focus: entry['focus'], detail: entry['detail'], document: entry['document'] }
    const moved = await put(`intervals-${id}`, { ...same, day: '2026-11-12' })
    expect(moved.status).toBe(403)
    expect(moved.body).toEqual({ error: { code: 'owned_by_intervals' } })
    expect((await put(`intervals-${id}`, { ...same, deleted: true })).status).toBe(403)
    expect((await put(`intervals-${id}`, { ...same, name: 'Mine now' })).status).toBe(403)

    const ridden = await h.as('PUT', `/api/profiles/${rider}/plan-entries/intervals-${id}`, { ...entryBody(), ...same, ride_id: RIDE })
    expect(ridden.body).toEqual({ status: 'ok', revision: 2 })
  })

  it('leaves a ridden entry as it was ridden when the event changes or goes', async () => {
    const { h, rider, sync, later, entries } = await connected()
    const id = h.intervals.addEvent({ name: 'Coach threshold', start_date_local: '2026-11-11T00:00:00', workout_file_base64: coachedFit() })
    await sync()
    const entry = (await entries())[0]!
    await h.as('PUT', `/api/profiles/${rider}/plan-entries/intervals-${id}`, { ...entryBody(), base_revision: 1, day: '2026-11-11', workout_source: 'mine', workout_id: `intervals-${id}`, name: 'Coach threshold', focus: entry['focus'], detail: entry['detail'], document: entry['document'], ride_id: RIDE })
    h.intervals.events.get(id)!['name'] = 'Renamed there'
    await later(900)
    h.intervals.events.delete(id)
    await later(900)
    expect((await entries())[0]).toMatchObject({ name: 'Coach threshold', ride_id: RIDE, deleted_at: null })
  })

  it('never reads back an event openHammy made, and overwrites an edit made there with the next change', async () => {
    const { h, put, sync, later, entries } = await connected()
    await put('p1')
    await sync()
    const [id] = [...h.intervals.events.keys()]
    h.intervals.events.get(id!)!['name'] = 'Edited on intervals.icu'
    await later(900)
    expect((await entries()).map((entry) => entry['id'])).toEqual(['p1'])
    expect((await entries())[0]).toMatchObject({ name: 'Sweet spot', made_by: null })
    // Known by its id alone, once the mark is gone from the event.
    delete h.intervals.events.get(id!)!['external_id']
    h.intervals.events.get(id!)!['workout_file_base64'] = coachedFit()
    await later(900)
    expect((await entries()).map((entry) => entry['id'])).toEqual(['p1'])

    await put('p1', { base_revision: 1, day: '2026-11-11' })
    await sync()
    expect(h.intervals.events.get(id!)).toMatchObject({ name: 'Sweet spot', start_date_local: '2026-11-11T00:00:00' })
  })

  it('also does not read back an event with its mark when the event is not on record', async () => {
    const { h, sync, entries } = await connected()
    h.intervals.addEvent({ name: 'Sweet spot', external_id: 'openhammy-plan-gone', start_date_local: '2026-11-10T00:00:00', workout_file_base64: coachedFit() })
    await sync()
    expect(await entries()).toEqual([])
  })

  it('keeps an entry whose event was deleted on intervals.icu, and sends nothing more for it', async () => {
    const { h, put, sync, later, entries } = await connected()
    await put('p1')
    await sync()
    const [id] = [...h.intervals.events.keys()]
    h.intervals.events.delete(id!)
    await later(900)
    expect((await entries()).filter((entry) => entry['deleted_at'] === null)).toHaveLength(1)
    await put('p1', { base_revision: 1, day: '2026-11-11' })
    await sync()
    await put('p1', { base_revision: 2, day: '2026-11-11', deleted: true })
    await sync()
    expect(h.intervals.to('POST', '/athlete/0/events')).toHaveLength(1)
    expect(h.intervals.requests.filter((request) => request.method === 'PUT' || request.method === 'DELETE')).toEqual([])
    expect(h.intervals.events.size).toBe(0)
  })

  it('marks an event as gone when the change sent to it finds it deleted, without listing the entry as unsent', async () => {
    const { h, put, sync, notSynced } = await connected()
    await put('p1')
    await sync()
    const [id] = [...h.intervals.events.keys()]
    h.intervals.events.delete(id!)
    await put('p1', { base_revision: 1, day: '2026-11-11' })
    await sync()
    expect(h.intervals.to('PUT', `/athlete/0/events/${id}`)).toHaveLength(1)
    expect(await notSynced()).toEqual([])
    await put('p1', { base_revision: 2, day: '2026-11-12' })
    await sync()
    expect(h.intervals.to('PUT', `/athlete/0/events/${id}`)).toHaveLength(1)
    expect(h.intervals.to('POST', '/athlete/0/events')).toHaveLength(1)
  })

  it('does not take an event moved out of view for a deleted one', async () => {
    const { h, put, sync, later } = await connected()
    await put('p1')
    await sync()
    const [id] = [...h.intervals.events.keys()]
    h.intervals.events.get(id!)!['start_date_local'] = '2027-03-01T00:00:00'
    await later(900)
    await put('p1', { base_revision: 1, day: '2026-11-12' })
    await sync()
    expect(h.intervals.to('PUT', `/athlete/0/events/${id}`)).toHaveLength(1)
  })

  it('keeps what intervals.icu made when the key stops working, and lets go of it when the rider then disconnects', async () => {
    const { h, rider, sync, later, entries } = await connected()
    const event = h.intervals.addEvent({ name: 'Coach ride', start_date_local: '2026-11-11T00:00:00', workout_file_base64: coachedFit() })
    await sync()
    h.intervals.revoke(KEY)
    await later(900)
    expect((await h.as('GET', `/api/intervals/profiles/${rider}`)).body).toMatchObject({ connected: false, reconnect_needed: true })
    expect((await entries()).find((entry) => entry['id'] === `intervals-${event}`)).toMatchObject({ made_by: 'intervals', deleted_at: null })
    expect((await h.as('DELETE', `/api/intervals/profiles/${rider}/connection`)).status).toBe(200)
    expect((await entries()).find((entry) => entry['id'] === `intervals-${event}`)).toMatchObject({ deleted_at: expect.any(String) })
    expect((await h.as('GET', `/api/intervals/profiles/${rider}`)).body).toMatchObject({ reconnect_needed: false })
  })

  it('keeps what intervals.icu made, locked, when the rider connects again after a dropped key, and follows the calendar from the next read', async () => {
    const { h, rider, sync, later, entries } = await connected()
    const event = h.intervals.addEvent({ name: 'Coach ride', start_date_local: '2026-11-11T00:00:00', workout_file_base64: coachedFit() })
    await sync()
    h.intervals.revoke(KEY)
    await later(900)
    expect((await h.as('GET', `/api/intervals/profiles/${rider}`)).body).toMatchObject({ reconnect_needed: true })

    h.intervals.keys.set('newkey67890', { id: 'i1001', name: 'Ada Rider' })
    expect((await h.as('PUT', `/api/intervals/profiles/${rider}/connection`, { api_key: 'newkey67890', time_zone: 'Europe/Berlin' })).status).toBe(200)
    const pulled = (await entries()).find((entry) => entry['id'] === `intervals-${event}`)!
    expect(pulled).toMatchObject({ made_by: 'intervals', deleted_at: null, day: '2026-11-11' })
    expect((await h.as('PUT', `/api/profiles/${rider}/plan-entries/intervals-${event}`, { ...entryBody(), base_revision: pulled['revision'], day: '2026-11-12', workout_source: 'mine', workout_id: `intervals-${event}`, name: 'Coach ride', document: pulled['document'] })).status).toBe(403)

    h.intervals.events.get(event)!['start_date_local'] = '2026-11-13T00:00:00'
    await later(900)
    expect((await entries()).find((entry) => entry['id'] === `intervals-${event}`)).toMatchObject({ made_by: 'intervals', day: '2026-11-13', deleted_at: null })
  })

  it('lets go of what intervals.icu made when the rider disconnects, keeping a ridden one as their own', async () => {
    const { h, rider, sync, entries } = await connected()
    const kept = h.intervals.addEvent({ name: 'Ridden one', start_date_local: '2026-11-11T00:00:00', workout_file_base64: coachedFit() })
    const other = h.intervals.addEvent({ name: 'Not ridden', start_date_local: '2026-11-12T00:00:00', workout_file_base64: coachedFit() })
    await sync()
    const first = (await entries()).find((entry) => entry['id'] === `intervals-${kept}`)!
    await h.as('PUT', `/api/profiles/${rider}/plan-entries/intervals-${kept}`, { ...entryBody(), base_revision: 1, day: '2026-11-11', workout_source: 'mine', workout_id: `intervals-${kept}`, name: 'Ridden one', focus: first['focus'], detail: first['detail'], document: first['document'], ride_id: RIDE })
    await h.as('DELETE', `/api/intervals/profiles/${rider}/connection`)
    const after = await entries()
    expect(after.find((entry) => entry['id'] === `intervals-${kept}`)).toMatchObject({ made_by: null, deleted_at: null })
    expect(after.find((entry) => entry['id'] === `intervals-${other}`)).toMatchObject({ deleted_at: expect.any(String) })
  })
})

describe('pairing a ride with its planned workout', () => {
  const ride = async (h: Awaited<ReturnType<typeof connected>>['h'], rider: string) => {
    const samples = samplesObject()
    await h.call('PUT', `/api/profiles/${rider}/rides/${RIDE}/samples`, { cookie: h.cookie, bytes: samples, headers: { 'x-content-sha256': sha(samples) } })
    expect((await h.as('PUT', `/api/profiles/${rider}/rides/${RIDE}`, rideRow(samples, { started_at: '2026-11-08T10:30:00.000000Z' }))).status).toBe(200)
  }

  it('uploads a ride of a sent entry with the event it followed', async () => {
    const { h, rider, put, sync } = await connected()
    await put('p1')
    await sync()
    const [id] = [...h.intervals.events.keys()]
    await put('p1', { base_revision: 1, ride_id: RIDE })
    h.clock.advance(60_000)
    await ride(h, rider)
    await sync()
    expect(h.intervals.to('POST', '/athlete/0/activities')[0]!.query.get('paired_event_id')).toBe(String(id))
  })

  it('pairs a ride uploaded with the entry it was ridden from, which the ride itself links', async () => {
    const { h, rider, put, sync, entries } = await connected()
    await put('p1')
    await sync()
    const [id] = [...h.intervals.events.keys()]
    h.clock.advance(60_000)
    const samples = samplesObject()
    await h.call('PUT', `/api/profiles/${rider}/rides/${RIDE}/samples`, { cookie: h.cookie, bytes: samples, headers: { 'x-content-sha256': sha(samples) } })
    expect((await h.as('PUT', `/api/profiles/${rider}/rides/${RIDE}`, rideRow(samples, { started_at: '2026-11-08T10:30:00.000000Z', plan_entry_id: 'p1' }))).status).toBe(200)
    await sync()
    expect(h.intervals.to('POST', '/athlete/0/activities')[0]!.query.get('paired_event_id')).toBe(String(id))
    expect((await entries()).find((entry) => entry['id'] === 'p1')).toMatchObject({ ride_id: RIDE })
  })

  it('pairs a ride of an entry read from intervals.icu too', async () => {
    const { h, rider, sync, entries } = await connected()
    const id = h.intervals.addEvent({ name: 'Coach threshold', start_date_local: '2026-11-11T00:00:00', workout_file_base64: coachedFit() })
    await sync()
    const entry = (await entries())[0]!
    await h.as('PUT', `/api/profiles/${rider}/plan-entries/intervals-${id}`, { ...entryBody(), base_revision: 1, day: '2026-11-11', workout_source: 'mine', workout_id: `intervals-${id}`, name: 'Coach threshold', focus: entry['focus'], detail: entry['detail'], document: entry['document'], ride_id: RIDE })
    h.clock.advance(60_000)
    await ride(h, rider)
    await sync()
    expect(h.intervals.to('POST', '/athlete/0/activities')[0]!.query.get('paired_event_id')).toBe(String(id))
  })

  it('uploads a ride with no planned workout, or one whose event is gone, with no pairing', async () => {
    const { h, rider, put, sync, later } = await connected()
    await put('p1')
    await sync()
    const [id] = [...h.intervals.events.keys()]
    h.intervals.events.delete(id!)
    await later(900)
    await put('p1', { base_revision: 1, ride_id: RIDE })
    h.clock.advance(60_000)
    await ride(h, rider)
    await sync()
    expect(h.intervals.to('POST', '/athlete/0/activities')[0]!.query.has('paired_event_id')).toBe(false)
  })
})
