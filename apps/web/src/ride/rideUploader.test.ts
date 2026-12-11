import { type StoredRide, rideEvent, rideSample } from '@openhammy/ride/journal'
import { MemoryJournalStorage } from '@openhammy/ride/journalStorage'
import { describe, expect, it } from 'vitest'
import { HttpError } from '../http/client'
import { RideOutbox } from './rideOutbox'
import { FIRST_RETRY_MS, LONGEST_RETRY_MS, RideUploader, type RideUploadApi, type UploadAnswer, isTemporary, retryDelay } from './rideUploader'

const anna = 'a1111111-1111-4111-8111-111111111111'
const tom = 'b2222222-2222-4222-8222-222222222222'
const ids = ['c0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000003']

/** A ride of `seconds` seconds at 180 W, started at a given time. */
function ride(id: string, startedAt = 1_790_000_000, seconds = 5, withSamples = true): StoredRide {
  return {
    id,
    startedAt,
    ftpWatts: 250,
    context: { workoutId: 'short-spin', workoutName: 'Short Spin', plannedSeconds: 70, source: 'trainer', tolerance: 0.05 },
    samples: withSamples ? Array.from({ length: seconds }, (_, index) => rideSample(startedAt + index, { power: 180, targetPower: 125, cadence: 90, elapsed: index })) : [],
    events: [rideEvent(startedAt, 'stepEntered', { value: 0, elapsed: 0 }), rideEvent(startedAt + seconds, 'workoutCompleted', { elapsed: seconds })],
    outcome: 'finalized',
  }
}

interface Call {
  readonly step: 'samples' | 'ride'
  readonly profileId: string
  readonly rideId: string
  readonly bytes?: Uint8Array
  readonly sha256?: string
  readonly row?: Record<string, unknown>
}

/** A server that can be told to fail, and remembers what it was sent. */
class FakeApi implements RideUploadApi {
  calls: Call[] = []
  failures: unknown[] = []
  answers: UploadAnswer = 'ok'

  private async enter(): Promise<void> {
    const failure = this.failures.shift()
    if (failure !== undefined) throw failure
  }

  async putSamples(profileId: string, rideId: string, bytes: Uint8Array, sha256: string): Promise<UploadAnswer> {
    this.calls.push({ step: 'samples', profileId, rideId, bytes, sha256 })
    await this.enter()
    return this.answers
  }

  async putRide(profileId: string, rideId: string, row: Record<string, unknown>): Promise<UploadAnswer> {
    this.calls.push({ step: 'ride', profileId, rideId, row })
    await this.enter()
    return this.answers
  }

  get order(): string[] {
    return this.calls.map((call) => `${call.step}:${call.rideId.slice(-1)}`)
  }
}

const down = (): HttpError => new HttpError(0, 'network')

/** A clock and a one-timer scheduler that run when time is moved on. */
class Clock {
  now = 1_000_000
  timer: { at: number; run: () => void } | null = null
  readonly setTimer = (run: () => void, milliseconds: number): unknown => {
    this.timer = { at: this.now + milliseconds, run }
    return this.timer
  }
  readonly clearTimer = (handle: unknown): void => {
    if (this.timer === handle) this.timer = null
  }
  /** Moves on, runs the timer if it came due, and lets the upload it starts finish. */
  async advance(milliseconds: number, uploader: RideUploader): Promise<void> {
    this.now += milliseconds
    const timer = this.timer
    if (timer !== null && timer.at <= this.now) {
      this.timer = null
      timer.run()
    }
    await uploader.flush('due')
  }
  /** Milliseconds until the timer, or null. */
  get wait(): number | null {
    return this.timer === null ? null : this.timer.at - this.now
  }
}

function setup(options: { storage?: MemoryJournalStorage; api?: FakeApi; clock?: Clock; hold?: () => boolean } = {}) {
  const storage = options.storage ?? new MemoryJournalStorage()
  const api = options.api ?? new FakeApi()
  const clock = options.clock ?? new Clock()
  const outbox = new RideOutbox(storage)
  const uploader = new RideUploader({ outbox, api, now: () => clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer, ...(options.hold === undefined ? {} : { hold: options.hold }) })
  const finish = async (stored: StoredRide, riderId = anna): Promise<void> => {
    uploader.add({ riderId, ride: stored, planEntryId: undefined })
    await uploader.kept()
    await uploader.flush()
  }
  return { storage, api, clock, outbox, uploader, finish }
}

describe('uploading a finished ride', () => {
  it('sends the samples first and then the row, and forgets the ride once the server has both', async () => {
    const { api, outbox, finish } = setup()
    await finish(ride(ids[0]!))
    expect(api.order).toStrictEqual(['samples:1', 'ride:1'])
    const [samples, row] = api.calls
    expect(samples).toMatchObject({ profileId: anna, rideId: ids[0] })
    expect(row?.profileId).toBe(anna)
    expect(row?.row).toMatchObject({ id: ids[0], ending: 'completed', sample_count: 5, ftp_watts: 250, workout_name: 'Short Spin', schema_version: 1, samples_sha256: samples?.sha256 })
    // The profile is in the URL and the samples path is the server's to name.
    expect(row?.row).not.toHaveProperty('profile_id')
    expect(row?.row).not.toHaveProperty('samples_path')
    expect(await outbox.list()).toStrictEqual([])
  })

  it('sends the object the row names: its hash is the hash of the bytes', async () => {
    const { api, finish } = setup()
    await finish(ride(ids[0]!))
    const samples = api.calls[0]!
    expect(samples.sha256).toMatch(/^[0-9a-f]{64}$/u)
    expect(samples.bytes?.length).toBeGreaterThan(0)
    const hash = await crypto.subtle.digest('SHA-256', samples.bytes as BufferSource)
    expect(Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('')).toBe(samples.sha256)
  })

  it('uploads a ride that recorded no samples with its row alone', async () => {
    const { api, finish } = setup()
    await finish(ride(ids[0]!, 1_790_000_000, 0, false))
    expect(api.order).toStrictEqual(['ride:1'])
    expect(api.calls[0]?.row).toMatchObject({ sample_count: 0 })
    expect(api.calls[0]?.row).not.toHaveProperty('samples_sha256')
  })

  it('takes the oldest ride first', async () => {
    const { api, uploader, clock } = setup()
    api.failures = [down()]
    uploader.add({ riderId: anna, ride: ride(ids[1]!, 1_790_000_100), planEntryId: undefined })
    await uploader.kept()
    clock.now += 1
    uploader.add({ riderId: anna, ride: ride(ids[0]!, 1_790_000_000), planEntryId: undefined })
    await uploader.kept()
    await uploader.flush('now')
    // The first pass found the server down at the first ride; then both go, in the order they were finished.
    expect(api.calls.filter((call) => call.step === 'ride').map((call) => call.rideId.slice(-1))).toStrictEqual(['2', '1'])
  })

  it('keeps the ride when the server does not answer, and tries again after 15 seconds, then 30', async () => {
    const { api, clock, uploader, outbox, finish } = setup()
    api.failures = [down(), down()]
    await finish(ride(ids[0]!))
    expect(api.order).toStrictEqual(['samples:1'])
    expect(await outbox.list()).toMatchObject([{ rideId: ids[0], attempts: 1, problem: null, nextAttemptAt: clock.now + FIRST_RETRY_MS }])
    expect(clock.wait).toBe(FIRST_RETRY_MS)

    // Too early: nothing is sent.
    await clock.advance(FIRST_RETRY_MS - 1, uploader)
    expect(api.order).toStrictEqual(['samples:1'])
    await clock.advance(1, uploader)
    expect(api.order).toStrictEqual(['samples:1', 'samples:1'])
    expect(await outbox.list()).toMatchObject([{ attempts: 2, nextAttemptAt: clock.now + 2 * FIRST_RETRY_MS }])
    expect(clock.wait).toBe(2 * FIRST_RETRY_MS)

    await clock.advance(2 * FIRST_RETRY_MS, uploader)
    expect(api.order).toStrictEqual(['samples:1', 'samples:1', 'samples:1', 'ride:1'])
    expect(await outbox.list()).toStrictEqual([])
    expect(clock.wait).toBeNull()
  })

  it('sends the same bytes every time, so the server sees one ride', async () => {
    const { api, clock, uploader, finish } = setup()
    api.failures = [down(), down()]
    await finish(ride(ids[0]!))
    await clock.advance(FIRST_RETRY_MS, uploader)
    await clock.advance(2 * FIRST_RETRY_MS, uploader)
    const sent = api.calls.filter((call) => call.step === 'samples')
    expect(sent).toHaveLength(3)
    expect(new Set(sent.map((call) => call.sha256)).size).toBe(1)
    expect(sent.every((call) => Buffer.from(call.bytes!).equals(Buffer.from(sent[0]!.bytes!)))).toBe(true)
  })

  it('survives a reload: a new uploader over the same storage sends the waiting ride', async () => {
    const first = setup()
    first.api.failures = [down()]
    await first.finish(ride(ids[0]!))
    first.uploader.stop()
    expect(first.api.order).toStrictEqual(['samples:1'])

    const second = setup({ storage: first.storage })
    expect(await second.uploader.waiting(anna)).toStrictEqual({ total: 1, refused: 0 })
    await second.uploader.start()
    expect(second.api.order).toStrictEqual(['samples:1', 'ride:1'])
    expect(await second.outbox.list()).toStrictEqual([])
    expect(await second.uploader.waiting(anna)).toStrictEqual({ total: 0, refused: 0 })
  })

  // The ride-to-Plan link: the server links the entry a ride names as it stores it, which marks the entry Done.
  it('sends the plan entry a ride was ridden from with its row, also after a reload, and none for a ride from elsewhere', async () => {
    // The page closes while a ride is still on, so nothing went up yet.
    const first = setup({ hold: () => true })
    first.uploader.add({ riderId: anna, ride: ride(ids[0]!, 1_790_000_000), planEntryId: 'e7a1c3d2-0b4f-4e6a-9c58-2f1d0a9b8c7e' })
    first.uploader.add({ riderId: anna, ride: ride(ids[1]!, 1_790_000_100), planEntryId: undefined })
    await first.uploader.kept()
    first.uploader.stop()
    expect(first.api.calls).toStrictEqual([])

    const second = setup({ storage: first.storage })
    await second.uploader.start()
    expect(second.api.order).toStrictEqual(['samples:1', 'ride:1', 'samples:2', 'ride:2'])
    const rows = second.api.calls.filter((call) => call.step === 'ride').map((call) => call.row)
    expect(rows[0]).toMatchObject({ id: ids[0], plan_entry_id: 'e7a1c3d2-0b4f-4e6a-9c58-2f1d0a9b8c7e' })
    expect(rows[1]).not.toHaveProperty('plan_entry_id')
  })

  it('tries at once, whatever the wait, when told the server may be back', async () => {
    const { api, uploader, finish } = setup()
    api.failures = [down()]
    await finish(ride(ids[0]!))
    await uploader.flush('due')
    expect(api.order).toStrictEqual(['samples:1'])
    await uploader.flush('now')
    expect(api.order).toStrictEqual(['samples:1', 'samples:1', 'ride:1'])
  })

  it('stops at the first ride when the server is down, and makes the others wait as long', async () => {
    let riding = true
    const { api, clock, outbox, uploader } = setup({ hold: () => riding })
    uploader.add({ riderId: anna, ride: ride(ids[0]!, 1_790_000_000), planEntryId: undefined })
    uploader.add({ riderId: tom, ride: ride(ids[1]!, 1_790_000_100), planEntryId: undefined })
    await uploader.kept()
    riding = false
    api.failures = [down()]
    await uploader.flush('now')
    // The second ride was not tried while the first found nobody there.
    expect(api.order).toStrictEqual(['samples:1'])
    expect((await outbox.list()).map((item) => item.nextAttemptAt)).toStrictEqual([clock.now + FIRST_RETRY_MS, clock.now + FIRST_RETRY_MS])
    expect(clock.wait).toBe(FIRST_RETRY_MS)
  })

  it('takes a 5xx, a 401 and a 429 as the server not being there yet', async () => {
    for (const status of [500, 502, 401, 408, 429]) {
      const { api, outbox, finish } = setup()
      api.failures = [new HttpError(status, status === 401 ? 'not_signed_in' : 'x')]
      await finish(ride(ids[0]!))
      expect(await outbox.list(), String(status)).toMatchObject([{ attempts: 1, problem: null }])
    }
  })

  it('treats samples the server asks for again as a reason to start over, not a refusal', async () => {
    const { api, outbox, finish } = setup()
    api.failures = [undefined, new HttpError(409, 'samples_missing')]
    await finish(ride(ids[0]!))
    expect(await outbox.list()).toMatchObject([{ attempts: 1, problem: null }])
  })

  it('forgets a ride the rider deleted on another device', async () => {
    const { api, outbox, finish } = setup()
    api.answers = 'deleted'
    await finish(ride(ids[0]!))
    expect(await outbox.list()).toStrictEqual([])
    expect(api.order).toStrictEqual(['samples:1', 'ride:1'])
  })

  it('keeps a ride the server refuses for good as a problem, goes on with the others, and tries it again only at the next launch', async () => {
    let riding = true
    const { api, outbox, uploader } = setup({ hold: () => riding })
    // The first ride's samples are accepted and then its row refused.
    api.failures = [undefined, new HttpError(400, 'daily_ride_limit')]
    uploader.add({ riderId: anna, ride: ride(ids[0]!, 1_790_000_000), planEntryId: undefined })
    uploader.add({ riderId: anna, ride: ride(ids[1]!, 1_790_000_100), planEntryId: undefined })
    await uploader.kept()
    riding = false
    await uploader.flush('now')
    expect(api.order).toStrictEqual(['samples:1', 'ride:1', 'samples:2', 'ride:2'])
    expect(await outbox.list()).toMatchObject([{ rideId: ids[0], problem: 'daily_ride_limit', attempts: 1 }])
    expect(await uploader.waiting(anna)).toStrictEqual({ total: 1, refused: 1 })

    // Neither the clock nor coming back online tries it again.
    await uploader.flush('due')
    await uploader.flush('now')
    expect(api.calls).toHaveLength(4)
    await uploader.flush('launch')
    expect(api.order.slice(4)).toStrictEqual(['samples:1', 'ride:1'])
    expect(await outbox.list()).toStrictEqual([])
  })

  it('does not set the clock for a refused ride', async () => {
    const { api, clock, finish } = setup()
    api.failures = [new HttpError(400, 'invalid_samples')]
    await finish(ride(ids[0]!))
    expect(clock.wait).toBeNull()
  })

  it('does nothing while a ride is being recorded, and picks up when it is over', async () => {
    let riding = true
    const { api, clock, outbox, uploader, finish } = setup({ hold: () => riding })
    await finish(ride(ids[0]!))
    expect(api.calls).toHaveLength(0)
    expect(await outbox.list()).toHaveLength(1)
    expect(clock.wait).toBe(FIRST_RETRY_MS)
    riding = false
    await uploader.flush('now')
    expect(api.order).toStrictEqual(['samples:1', 'ride:1'])
  })

  it('keeps a ride once however often it is handed over', async () => {
    const { api, outbox, uploader } = setup()
    api.failures = [down()]
    for (let times = 0; times < 3; times += 1) uploader.add({ riderId: anna, ride: ride(ids[0]!), planEntryId: undefined })
    await uploader.kept()
    expect(await outbox.list()).toHaveLength(1)
  })

  it('does not keep a ride that is not finished', async () => {
    const { api, outbox, uploader } = setup()
    uploader.add({ riderId: anna, ride: { ...ride(ids[0]!), outcome: null }, planEntryId: undefined })
    await uploader.kept()
    expect(await outbox.list()).toStrictEqual([])
    expect(api.calls).toHaveLength(0)
  })

  it('counts the waiting rides of each rider apart, and tells the listeners when the outbox changes', async () => {
    const { api, uploader } = setup()
    api.failures = [down(), down()]
    let changes = 0
    uploader.subscribe(() => (changes += 1))
    uploader.add({ riderId: anna, ride: ride(ids[0]!, 1_790_000_000), planEntryId: undefined })
    uploader.add({ riderId: tom, ride: ride(ids[1]!, 1_790_000_100), planEntryId: undefined })
    await uploader.kept()
    expect(await uploader.waiting(anna)).toStrictEqual({ total: 1, refused: 0 })
    expect(await uploader.waiting(tom)).toStrictEqual({ total: 1, refused: 0 })
    expect(changes).toBeGreaterThanOrEqual(2)
    const before = changes
    await uploader.flush('now')
    expect(changes).toBeGreaterThan(before)
    expect(await uploader.waiting(anna)).toStrictEqual({ total: 0, refused: 0 })
  })
})

describe('the retry schedule', () => {
  it('doubles from 15 seconds to an hour and stays there', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9, 20].map(retryDelay)).toStrictEqual([15_000, 30_000, 60_000, 120_000, 240_000, 480_000, 960_000, 1_920_000, LONGEST_RETRY_MS, LONGEST_RETRY_MS])
  })

  it('knows a server that is not there from one that says no', () => {
    expect(isTemporary(new HttpError(0, 'network'))).toBe(true)
    expect(isTemporary(new HttpError(503, 'server_error'))).toBe(true)
    expect(isTemporary(new HttpError(409, 'samples_missing'))).toBe(true)
    expect(isTemporary(new HttpError(400, 'daily_ride_limit'))).toBe(false)
    expect(isTemporary(new HttpError(404, 'not_your_profile'))).toBe(false)
    expect(isTemporary(new HttpError(409, 'ride_exists'))).toBe(false)
    expect(isTemporary(new Error('x'))).toBe(false)
  })
})

describe('the outbox', () => {
  const item = { profileId: anna, rideId: ids[0]!, row: { id: ids[0] }, samplesSha256: 'a'.repeat(64), addedAt: 5, attempts: 0, nextAttemptAt: 0, problem: null }

  it('keeps an item and its bytes, and gives them back', async () => {
    const outbox = new RideOutbox(new MemoryJournalStorage())
    await outbox.add(item, new Uint8Array([1, 2, 3]))
    expect(await outbox.list()).toStrictEqual([item])
    expect(Array.from((await outbox.samples(item)) ?? [])).toStrictEqual([1, 2, 3])
    await outbox.update({ ...item, attempts: 2 })
    expect(await outbox.list()).toMatchObject([{ attempts: 2 }])
    await outbox.remove(item)
    expect(await outbox.list()).toStrictEqual([])
  })

  it('leaves an item that is already there alone', async () => {
    const outbox = new RideOutbox(new MemoryJournalStorage())
    await outbox.add(item, new Uint8Array([1]))
    await outbox.update({ ...item, attempts: 3 })
    await outbox.add(item, new Uint8Array([9]))
    expect(await outbox.list()).toMatchObject([{ attempts: 3 }])
    expect(Array.from((await outbox.samples(item)) ?? [])).toStrictEqual([1])
  })

  it('drops a record it cannot read, and bytes that have no record', async () => {
    const storage = new MemoryJournalStorage()
    const outbox = new RideOutbox(storage)
    await outbox.add(item, new Uint8Array([1]))
    await storage.replace(`${anna}.${ids[1]}.upload`, new TextEncoder().encode('{ not json'))
    await storage.replace(`${anna}.${ids[2]}.samples`, new Uint8Array([7]))
    expect((await outbox.list()).map((each) => each.rideId)).toStrictEqual([ids[0]])
    expect((await storage.list()).sort()).toStrictEqual([`${anna}.${ids[0]}.samples`, `${anna}.${ids[0]}.upload`].sort())
  })

  it('leaves the bytes of an add that is between its two writes after the first listing', async () => {
    const storage = new MemoryJournalStorage()
    const outbox = new RideOutbox(storage)
    expect(await outbox.list()).toStrictEqual([])
    const second = { ...item, rideId: ids[1]! }
    await storage.replace(`${anna}.${ids[1]}.samples`, new Uint8Array([4]))
    expect(await outbox.list()).toStrictEqual([])
    await storage.replace(`${anna}.${ids[1]}.upload`, new TextEncoder().encode(JSON.stringify({ version: 1, ...second })))
    expect(await outbox.list()).toStrictEqual([second])
    expect(Array.from((await outbox.samples(second)) ?? [])).toStrictEqual([4])
  })

  it('does not bring back an item that was removed', async () => {
    const outbox = new RideOutbox(new MemoryJournalStorage())
    await outbox.add(item, new Uint8Array([1]))
    await outbox.remove(item)
    await outbox.update({ ...item, attempts: 1 })
    expect(await outbox.list()).toStrictEqual([])
  })
})
