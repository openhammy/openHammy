import { describe, expect, it } from 'vitest'
import { type AccountIdentity, emptyDetails, steady, makeWorkout, workoutToJSON } from '@openhammy/domain'
import { BackendError, UNIQUE_VIOLATION } from '../auth/backend'
import { HttpAccountBackend } from '../auth/httpBackend'
import { asDataApiRow, loadFixture } from '@openhammy/domain/fixtures/rides'
import { HttpHistory } from '../history/httpHistory'
import type { LocalRides } from '../history/localRides'
import { HttpLibrary } from '../library/httpLibrary'
import { HttpPlan } from '../plan/httpPlan'
import { ProfileBackendError } from '../profile/backend'
import { HttpProfileBackend } from '../profile/httpProfileBackend'
import { createHttp } from '.'
import { HttpError } from './client'

type Change = { seq: number; kind: string } & Record<string, unknown>
interface Call {
  method: string
  path: string
  body: unknown
  headers: Record<string, string>
}
interface Reply {
  status: number
  body: unknown
}

/** A stand-in for the server: the changes feed over a list of changes, and whatever else a test scripts. */
class FakeServer {
  changes: Change[] = []
  /** What the feed reports as the latest write; defaults to the last change's seq. */
  head: number | null = null
  calls: Call[] = []
  scripted = new Map<string, Reply>()
  /** Answers of bytes, by path (a ride's samples). */
  objects = new Map<string, Uint8Array>()
  offline = false
  pageCalls = 0
  private holdPage: (() => Promise<void>) | undefined

  /** Freeze the answer before a later write can change what the next request will see. */
  delayNextPage() {
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const started = new Promise<void>((resolve) => {
      this.holdPage = () => {
        this.holdPage = undefined
        resolve()
        return gate
      }
    })
    return { started, release }
  }

  fetch: typeof fetch = async (input, init) => {
    const url = new URL(String(input), 'https://openhammy.test')
    const method = init?.method ?? 'GET'
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : init?.body ?? undefined
    this.calls.push({ method, path: url.pathname + url.search, body, headers: { ...(init?.headers as Record<string, string> | undefined) } })
    if (this.offline) throw new TypeError('Failed to fetch')
    const object = method === 'GET' ? this.objects.get(url.pathname) : undefined
    if (object !== undefined) return new Response(object as BodyInit, { status: 200, headers: { 'Content-Type': 'application/gzip' } })
    const reply = this.answer(method, url, body)
    const response = new Response(JSON.stringify(reply.body), { status: reply.status, headers: { 'Content-Type': 'application/json' } })
    if (url.pathname.endsWith('/changes') && this.holdPage) await this.holdPage()
    return response
  }

  private answer(method: string, url: URL, _body: unknown): Reply {
    const scripted = this.scripted.get(`${method} ${url.pathname}`)
    if (scripted !== undefined) return scripted
    if (method === 'GET' && url.pathname.endsWith('/changes')) {
      this.pageCalls += 1
      const after = Number(url.searchParams.get('after'))
      const limit = Number(url.searchParams.get('limit'))
      const found = this.changes.filter((change) => change.seq > after)
      const page = found.slice(0, limit)
      return {
        status: 200,
        body: { changes: page, cursor: page.at(-1)?.seq ?? after, has_more: found.length > limit, head: this.head ?? this.changes.at(-1)?.seq ?? 0 },
      }
    }
    return { status: 404, body: { error: { code: 'not_found' } } }
  }
}

const document = workoutToJSON(makeWorkout([steady(600, 0.6)], 'relative', 0.05))
const workout = (seq: number, id: string, extra: Record<string, unknown> = {}): Change => ({
  seq,
  kind: 'workout',
  id,
  revision: 1,
  name: `Workout ${id}`,
  focus: 'Custom',
  detail: '',
  document,
  created_at: new Date(Date.UTC(2026, 9, 1, 0, 0, seq)).toISOString().replace('Z', '000Z'),
  deleted_at: null,
  ...extra,
})

function setup() {
  const server = new FakeServer()
  const http = createHttp(server.fetch)
  return { server, http }
}

describe('the http client', () => {
  it('turns a lost connection into the code "network"', async () => {
    const { server, http } = setup()
    server.offline = true
    await expect(http.client.get('/api/session')).rejects.toMatchObject({ name: 'HttpError', code: 'network', status: 0 })
  })

  it('carries the server’s code, and falls back for an answer that is not JSON', async () => {
    const { server, http } = setup()
    server.scripted.set('GET /api/a', { status: 403, body: { error: { code: 'cross_site_request' } } })
    await expect(http.client.get('/api/a')).rejects.toMatchObject({ code: 'cross_site_request', status: 403 })
    server.scripted.set('GET /api/b', { status: 502, body: 'bad gateway' })
    await expect(http.client.get('/api/b')).rejects.toMatchObject({ code: 'server_error' })
  })

  it('announces a 401 that means “not signed in”, but not a refused password', async () => {
    const { server, http } = setup()
    let announced = 0
    http.client.onSignedOut(() => (announced += 1))
    server.scripted.set('POST /api/auth/sign-in', { status: 401, body: { error: { code: 'invalid_credentials' } } })
    await expect(http.client.request('POST', '/api/auth/sign-in', {})).rejects.toBeInstanceOf(HttpError)
    expect(announced).toBe(0)
    server.scripted.set('GET /api/profiles', { status: 401, body: { error: { code: 'not_signed_in' } } })
    await expect(http.client.get('/api/profiles')).rejects.toMatchObject({ code: 'not_signed_in' })
    expect(announced).toBe(1)
  })

  it('returns the body of an accepted status such as a 409 conflict', async () => {
    const { server, http } = setup()
    server.scripted.set('PUT /api/x', { status: 409, body: { status: 'conflict' } })
    await expect(http.client.request('PUT', '/api/x', {}, { accept: [409] })).resolves.toEqual({ status: 409, body: { status: 'conflict' } })
  })

  it('throws a 409 that is a refusal rather than a conflict', async () => {
    const { server, http } = setup()
    server.scripted.set('PUT /api/x', { status: 409, body: { error: { code: 'ride_already_planned' } } })
    await expect(http.client.request('PUT', '/api/x', {}, { accept: [409] })).rejects.toMatchObject({ code: 'ride_already_planned', status: 409 })
  })

  it('sends the cookie with same-origin requests and JSON bodies', async () => {
    let seen: RequestInit | undefined
    const { http } = {
      http: createHttp((_input, init) => {
        seen = init
        return Promise.resolve(new Response('{}'))
      }),
    }
    await http.client.request('POST', '/api/x', { a: 1 })
    expect(seen?.credentials).toBe('same-origin')
    expect(seen?.body).toBe('{"a":1}')
  })
})

describe('the http client and bytes', () => {
  it('sends a body of bytes as they are, with the headers asked for', async () => {
    const { server, http } = setup()
    server.scripted.set('PUT /api/x/samples', { status: 200, body: { status: 'ok' } })
    const bytes = new Uint8Array([31, 139, 8, 0])
    await expect(http.client.request('PUT', '/api/x/samples', undefined, { bytes, headers: { 'X-Content-SHA256': 'abc' } })).resolves.toEqual({ status: 200, body: { status: 'ok' } })
    const call = server.calls.at(-1)!
    expect(call.body).toBe(bytes)
    expect(call.headers).toMatchObject({ 'Content-Type': 'application/gzip', 'X-Content-SHA256': 'abc', Accept: 'application/json' })
  })

  it('reads bytes, and reports a failure with the server’s code or as "network"', async () => {
    const { server, http } = setup()
    server.objects.set('/api/x/samples', new Uint8Array([1, 2, 3]))
    expect(Array.from(await http.client.getBytes('/api/x/samples'))).toEqual([1, 2, 3])
    server.scripted.set('GET /api/y/samples', { status: 404, body: { error: { code: 'samples_not_found' } } })
    await expect(http.client.getBytes('/api/y/samples')).rejects.toMatchObject({ code: 'samples_not_found', status: 404 })
    server.scripted.set('GET /api/z/samples', { status: 401, body: { error: { code: 'not_signed_in' } } })
    let announced = 0
    http.client.onSignedOut(() => (announced += 1))
    await expect(http.client.getBytes('/api/z/samples')).rejects.toMatchObject({ code: 'not_signed_in' })
    expect(announced).toBe(1)
    server.offline = true
    await expect(http.client.getBytes('/api/x/samples')).rejects.toMatchObject({ code: 'network', status: 0 })
  })
})

describe('the changes cache', () => {
  it('shares the full 500-row pages allowed by the changes API, then only asks after what it has', async () => {
    const { server, http } = setup()
    server.changes = Array.from({ length: 500 }, (_, index) => workout(index + 1, `w${index}`))
    server.changes.push({ seq: 501, kind: 'ride', id: 'gone', deleted_at: '2026-10-12T08:00:00.000000Z' })
    const [snapshot, deleted] = await Promise.all([http.changes.sync('p1'), new HttpPlan(http).deletedRides('p1', ['gone'])])
    expect(snapshot.workouts.size).toBe(500)
    expect(deleted).toEqual(['gone'])
    expect(server.calls.map((call) => call.path)).toEqual([
      '/api/profiles/p1/changes?after=0&limit=500',
      '/api/profiles/p1/changes?after=500&limit=500',
    ])
    server.calls = []
    server.changes.push(workout(502, 'w0', { revision: 2, name: 'Renamed' }))
    const again = await http.changes.sync('p1')
    expect(server.calls.map((call) => call.path)).toEqual(['/api/profiles/p1/changes?after=501&limit=500'])
    expect(again.workouts.size).toBe(500)
    expect(again.workouts.get('w0')?.name).toBe('Renamed')
  })

  it('skips a kind it does not know but moves past it', async () => {
    const { server, http } = setup()
    server.changes = [{ seq: 1, kind: 'from_the_future', id: 'x' }, workout(2, 'a')]
    const snapshot = await http.changes.sync('p1')
    expect(snapshot.cursor).toBe(2)
    expect([...snapshot.workouts.keys()]).toEqual(['a'])
  })

  it('starts over when the server is behind the cursor, as after a restore from an older backup', async () => {
    const { server, http } = setup()
    server.changes = [workout(1, 'a'), workout(2, 'b'), workout(3, 'c')]
    await http.changes.sync('p1')
    // The server comes back from a backup that only had the first workout.
    server.changes = [workout(1, 'a')]
    server.calls = []
    const readers = await Promise.all([http.changes.sync('p1'), http.changes.sync('p1')])
    for (const snapshot of readers) expect([...snapshot.workouts.keys()]).toEqual(['a'])
    expect(server.calls.map((call) => new URLSearchParams(call.path.split('?')[1]).get('after'))).toEqual(['3', '0'])
  })

  it('forgets everything on reset, so another sign-in starts from nothing', async () => {
    const { server, http } = setup()
    server.changes = [workout(1, 'a')]
    await http.changes.sync('p1')
    const pending = http.changes.sync('p1')
    http.changes.reset()
    server.calls = []
    server.changes = [workout(2, 'b')]
    const fresh = http.changes.sync('p1')
    await expect(pending).rejects.toMatchObject({ code: 'not_signed_in' })
    expect([...(await fresh).workouts.keys()]).toEqual(['b'])
    expect(server.calls).toHaveLength(1)
    expect(server.calls[0]?.path).toContain('after=0')
  })

  it('queues one fresh pull for readers after a write during an active pull', async () => {
    const { server, http } = setup()
    const library = new HttpLibrary(http)
    server.changes = [workout(1, 'a')]
    const delay = server.delayNextPage()
    const first = library.fetchWorkouts('p1')
    await delay.started
    server.scripted.set('PUT /api/profiles/p1/workouts/a', { status: 200, body: { status: 'ok', revision: 2 } })
    await library.pushWorkout('p1', 'a', 1, null)
    server.changes = [workout(2, 'a', { revision: 2, deleted_at: '2026-10-12T08:00:00.000000Z' })]
    const second = library.fetchWorkouts('p1')
    const third = library.fetchWorkouts('p1')
    delay.release()
    expect((await first).map((row) => row.id)).toEqual(['a'])
    expect(await Promise.all([second, third])).toEqual([[], []])
    expect(server.pageCalls).toBe(2)
    expect(server.calls.at(-1)?.path).toContain('after=1')
  })

  it('lets a second rider read independently while the first rider waits', async () => {
    const { server, http } = setup()
    server.changes = [workout(1, 'tempo')]
    const delay = server.delayNextPage()
    server.scripted.set('GET /api/profiles/p2/changes', {
      status: 200,
      body: { changes: [workout(2, 'hills')], cursor: 2, head: 2, has_more: false },
    })
    const first = http.changes.sync('p1')
    const [second, other] = await Promise.all([http.changes.sync('p2'), new HttpLibrary(http).fetchWorkouts('p2')])
    delay.release()
    expect([...(await first).workouts.keys()]).toEqual(['tempo'])
    expect([...second.workouts.keys()]).toEqual(['hills'])
    expect(other.map((row) => row.id)).toEqual(['hills'])
    expect(server.calls).toHaveLength(2)
  })

  it('shares a failed pull but still runs the next queued read', async () => {
    const { server, http } = setup()
    const path = 'GET /api/profiles/p1/changes'
    server.scripted.set(path, { status: 503, body: {} })
    const delay = server.delayNextPage()
    const failed = Promise.allSettled([http.changes.sync('p1'), http.changes.sync('p1')])
    await delay.started
    server.scripted.delete(path)
    server.changes = [workout(1, 'tempo')]
    const next = http.changes.sync('p1')
    delay.release()
    expect(await failed).toMatchObject([{ status: 'rejected', reason: { status: 503 } }, { status: 'rejected', reason: { status: 503 } }])
    expect([...(await next).workouts.keys()]).toEqual(['tempo'])
    expect(server.calls).toHaveLength(2)
  })

  it('drops queued reads on sign-out without disturbing a new sign-in, even after an old restore reply', async () => {
    const { server, http } = setup()
    const account = new HttpAccountBackend(http)
    server.changes = [workout(3, 'old')]
    await http.changes.sync('p1')
    server.changes = [workout(1, 'backup')]
    const old = server.delayNextPage()
    const active = http.changes.sync('p1')
    await old.started
    const stale = Promise.allSettled([active, http.changes.sync('p1')])
    server.scripted.set('POST /api/auth/sign-out', { status: 200, body: { ok: true } })
    await account.signOut()
    server.scripted.set('POST /api/auth/sign-in', { status: 200, body: { household: { id: 'h1' } } })
    await account.signInWithPassword('correct horse')
    server.changes = [workout(4, 'new')]
    const current = server.delayNextPage()
    const fresh = http.changes.sync('p1')
    await current.started
    const queued = http.changes.sync('p1')
    old.release()
    for (const result of await stale) expect(result).toMatchObject({ status: 'rejected', reason: { code: 'not_signed_in' } })
    const joined = http.changes.sync('p1')
    current.release()
    for (const snapshot of await Promise.all([fresh, queued, joined])) expect([...snapshot.workouts.keys()]).toEqual(['new'])
    expect(server.pageCalls).toBe(4)
    expect(server.calls.at(-1)?.path).toContain('after=4')
  })
})

describe('the Library adapter', () => {
  it('lists live workouts oldest first and the current FTP', async () => {
    const { server, http } = setup()
    server.changes = [
      workout(2, 'b'),
      workout(1, 'a'),
      workout(3, 'gone', { deleted_at: '2026-10-02T00:00:00.000000Z' }),
      { seq: 4, kind: 'ftp_entry', id: 'f1', entry_date: '2026-01-01T00:00:00.000000Z', watts: 200 },
      { seq: 5, kind: 'ftp_entry', id: 'f2', entry_date: '2026-03-01T00:00:00.000000Z', watts: 250 },
    ]
    const library = new HttpLibrary(http)
    expect((await library.fetchWorkouts('p1')).map((row) => row.id)).toEqual(['a', 'b'])
    expect((await library.fetchWorkouts('p1'))[0]).toMatchObject({ revision: 1, createdAt: '2026-10-01T00:00:01.000000Z', deletedAt: null })
    expect(await library.fetchFtp('p1')).toBe(250)
  })

  it('sends the whole content, or only a delete, and maps a conflict to the stored row', async () => {
    const { server, http } = setup()
    const library = new HttpLibrary(http)
    server.scripted.set('PUT /api/profiles/p1/workouts/w', { status: 200, body: { status: 'ok', revision: 2 } })
    const content = { name: 'Sweet', focus: 'Custom', detail: 'd', document: makeWorkout([steady(600, 0.6)], 'relative', 0.05) }
    expect(await library.pushWorkout('p1', 'w', 1, content)).toEqual({ status: 'ok', revision: 2 })
    expect(server.calls.at(-1)?.body).toEqual({ base_revision: 1, name: 'Sweet', focus: 'Custom', detail: 'd', document })
    await library.pushWorkout('p1', 'w', 2, null)
    expect(server.calls.at(-1)?.body).toEqual({ base_revision: 2, deleted: true })
    server.scripted.set('PUT /api/profiles/p1/workouts/w', { status: 409, body: { status: 'conflict', current: workout(9, 'w', { revision: 5 }) } })
    expect(await library.pushWorkout('p1', 'w', 1, content)).toMatchObject({ status: 'conflict', current: { id: 'w', revision: 5, deletedAt: null } })
  })

  it('reports a lost connection as a BackendError "network"', async () => {
    const { server, http } = setup()
    server.offline = true
    await expect(new HttpLibrary(http).fetchWorkouts('p1')).rejects.toEqual(new BackendError('network'))
  })
})

describe('the Plan adapter', () => {
  const entry = (seq: number, id: string, extra: Record<string, unknown> = {}): Change => ({
    seq,
    kind: 'plan_entry',
    id,
    revision: 1,
    day: '2026-10-20',
    workout_source: 'library',
    workout_id: 'x',
    name: 'X',
    focus: 'Endurance',
    detail: '',
    document,
    ride_id: null,
    schema_version: 1,
    collection_id: null,
    collection_item_id: null,
    created_at: '2026-10-01T00:00:00.000000Z',
    deleted_at: null,
    ...extra,
  })

  it('reads live entries and the goals from the feed', async () => {
    const { server, http } = setup()
    server.changes = [entry(1, 'b'), entry(2, 'a'), entry(3, 'c', { deleted_at: '2026-10-05T00:00:00.000000Z' }), { seq: 4, kind: 'profile_details', revision: 1, goals: ['endurance'], weights: [] }]
    const plan = new HttpPlan(http)
    expect((await plan.fetchEntries('p1')).map((row) => [row.id, row.workoutSource, row.schemaVersion])).toEqual([
      ['a', 'library', 1],
      ['b', 'library', 1],
    ])
    expect(await plan.fetchGoals('p1')).toEqual(['endurance'])
    expect(await plan.deletedRides('p1', ['r'])).toEqual([])
    server.changes = [...server.changes, { seq: 5, kind: 'ride', id: 'gone', deleted_at: '2026-10-12T08:00:00.000000Z' }]
    expect(await plan.deletedRides('p1', ['r', 'gone'])).toEqual(['gone'])
  })

  it('maps a second live entry for one ride to the unique-key violation, and a conflict to the stored entry', async () => {
    const { server, http } = setup()
    const plan = new HttpPlan(http)
    const push = {
      id: 'e',
      baseRevision: 0,
      day: '2026-10-20',
      workout: { source: 'library' as const, id: 'x', name: 'X', focus: 'Endurance', detail: '', workout: makeWorkout([steady(600, 0.6)], 'relative', 0.05) },
      rideId: 'ride-1',
      deleted: false,
    }
    server.scripted.set('PUT /api/profiles/p1/plan-entries/e', { status: 409, body: { error: { code: 'ride_already_planned' } } })
    await expect(plan.push('p1', push)).rejects.toEqual(new BackendError(UNIQUE_VIOLATION))
    server.scripted.set('PUT /api/profiles/p1/plan-entries/e', { status: 409, body: { status: 'conflict', current: entry(7, 'e', { revision: 3, deleted_at: '2026-10-05T00:00:00.000000Z' }) } })
    expect(await plan.push('p1', push)).toMatchObject({ status: 'conflict', current: { id: 'e', revision: 3, deletedAt: '2026-10-05T00:00:00.000000Z' } })
    expect(server.calls.at(-1)?.body).toMatchObject({ base_revision: 0, workout_source: 'library', workout_id: 'x', ride_id: 'ride-1', deleted: false, day: '2026-10-20' })
  })
})

describe('the History adapter', () => {
  const fixture = loadFixture('structured-intervals')
  const ride = (seq: number, id: string, startedAt: string, extra: Record<string, unknown> = {}): Change => ({
    seq,
    kind: 'ride',
    ...asDataApiRow(fixture),
    id,
    started_at: startedAt,
    samples_path: `/api/profiles/p1/rides/${id}/samples`,
    deleted_at: null,
    ...extra,
  })
  const tombstone = (seq: number, id: string): Change => ({ seq, kind: 'ride', id, deleted_at: '2026-10-12T08:00:00.000000Z' })

  it('lists the live rides newest first, leaves out the deleted and the unreadable, and counts the ones waiting on this device', async () => {
    const { server, http } = setup()
    server.changes = [
      ride(1, 'old', '2026-10-01T08:00:00.000000Z'),
      ride(2, 'new', '2026-10-09T08:00:00.000000Z'),
      ride(3, 'gone', '2026-10-05T08:00:00.000000Z'),
      tombstone(4, 'gone'),
      ride(5, 'future', '2026-10-06T08:00:00.000000Z', { schema_version: 99 }),
    ]
    const local: LocalRides = { waiting: () => Promise.resolve(2), forget: () => Promise.resolve() }
    const list = await new HttpHistory(http, local).listRides('p1')
    expect(list.rides.map((each) => each.id)).toEqual(['new', 'old'])
    expect(list).toMatchObject({ unreadable: 1, waiting: 2 })
    expect(list.rides[0]).toMatchObject({ workoutName: fixture.row['workout_name'], samplesPath: '/api/profiles/p1/rides/new/samples' })
    expect(await new HttpHistory(http).listRides('p1')).toMatchObject({ waiting: 0 })
  })

  it('has no rides before any is recorded, and reads the answers to FTP test rides', async () => {
    const { server, http } = setup()
    server.changes = [{ seq: 1, kind: 'ftp_test_decision', ride_id: 'r1', choice: 'accepted', watts: 260, decided_at: '2026-10-10T08:00:00.000000Z', entry_id: null }]
    const history = new HttpHistory(http)
    expect(await history.listRides('p1')).toEqual({ rides: [], unreadable: 0, waiting: 0 })
    expect(await history.loadRide('p1', 'r1')).toBeNull()
    expect(await history.ftpTestDecision('p1', 'r1')).toEqual({ choice: 'accepted', watts: 260, decidedAt: new Date('2026-10-10T08:00:00.000Z') })
    expect(await history.ftpTestDecision('p1', 'other')).toBeNull()
  })

  it('reads the FTPs an AI app suggested from the changes feed', async () => {
    const { server, http } = setup()
    server.changes = [
      { seq: 1, kind: 'ftp_suggestion', id: 'ai-1', watts: 262, reason: 'Stronger.', created_at: '2026-11-08T09:00:00.000000Z' },
      { seq: 2, kind: 'something_newer', id: 'x' },
    ]
    expect(await new HttpProfileBackend(http).fetchAiSuggestions('p1')).toEqual([{ id: 'ai-1', watts: 262, reason: 'Stronger.', createdAt: '2026-11-08T09:00:00.000000Z' }])
  })

  it('opens a ride with its intervals and events, and finds nothing for a deleted or unknown one', async () => {
    const { server, http } = setup()
    server.changes = [ride(1, 'r1', '2026-10-09T08:00:00.000000Z'), ride(2, 'r2', '2026-10-09T09:00:00.000000Z'), tombstone(3, 'r2'), ride(4, 'r3', '2026-10-09T10:00:00.000000Z', { step_results: 'nonsense' })]
    const history = new HttpHistory(http)
    const opened = await history.loadRide('p1', 'r1')
    expect(opened).toMatchObject({ id: 'r1', samplesSha256: fixture.row['samples_sha256'] })
    expect(opened?.intervals.steps.length).toBeGreaterThan(0)
    expect(await history.loadRide('p1', 'r2')).toBeNull()
    expect(await history.loadRide('p1', 'nobody')).toBeNull()
    await expect(history.loadRide('p1', 'r3')).rejects.toMatchObject({ code: 'ride_unreadable' })
  })

  it('downloads a ride’s samples from the server’s own path only', async () => {
    const { server, http } = setup()
    server.objects.set('/api/profiles/p1/rides/r1/samples', new Uint8Array([9, 8, 7]))
    const history = new HttpHistory(http)
    expect(Array.from(await history.downloadSamples('/api/profiles/p1/rides/r1/samples'))).toEqual([9, 8, 7])
    await expect(history.downloadSamples('https://elsewhere.example/samples')).rejects.toMatchObject({ code: 'samples_failed' })
    expect(server.calls.some((call) => call.path.includes('elsewhere'))).toBe(false)
    await expect(history.downloadSamples('/api/profiles/p1/rides/r2/samples')).rejects.toMatchObject({ code: 'samples_failed' })
    server.offline = true
    await expect(history.downloadSamples('/api/profiles/p1/rides/r1/samples')).rejects.toMatchObject({ code: 'network' })
  })

  it('deletes on the server, removes this device’s copy, and reads the tombstone on the next pull', async () => {
    const { server, http } = setup()
    server.changes = [ride(1, 'r1', '2026-10-09T08:00:00.000000Z')]
    const forgotten: string[] = []
    const history = new HttpHistory(http, { waiting: () => Promise.resolve(0), forget: (profile, id) => Promise.resolve(void forgotten.push(`${profile}/${id}`)) })
    expect((await history.listRides('p1')).rides).toHaveLength(1)
    server.scripted.set('DELETE /api/profiles/p1/rides/r1', { status: 200, body: { status: 'ok', deleted_at: '2026-10-12T08:00:00.000000Z' } })
    await history.deleteRide('p1', 'r1')
    expect(server.calls.at(-1)).toMatchObject({ method: 'DELETE', path: '/api/profiles/p1/rides/r1' })
    expect(forgotten).toEqual(['p1/r1'])
    server.changes = [...server.changes, tombstone(2, 'r1')]
    expect((await history.listRides('p1')).rides).toEqual([])
    expect(await history.loadRide('p1', 'r1')).toBeNull()
  })

  it('keeps this device’s copy when the server could not delete the ride, and says why', async () => {
    const { server, http } = setup()
    const forgotten: string[] = []
    const history = new HttpHistory(http, { waiting: () => Promise.resolve(0), forget: (_profile, id) => Promise.resolve(void forgotten.push(id)) })
    server.scripted.set('DELETE /api/profiles/p1/rides/r1', { status: 500, body: { error: { code: 'internal_error' } } })
    await expect(history.deleteRide('p1', 'r1')).rejects.toMatchObject({ code: 'delete_failed' })
    server.offline = true
    await expect(history.deleteRide('p1', 'r1')).rejects.toMatchObject({ code: 'network' })
    expect(forgotten).toEqual([])
  })
})

describe('the Profile adapter', () => {
  const detailsChange = (extra: Record<string, unknown> = {}): Change => ({
    seq: 3,
    kind: 'profile_details',
    revision: 2,
    schema_version: 1,
    unit: 'metric',
    age: 40,
    goals: ['endurance'],
    weights: [],
    onboarding_step: null,
    onboarded_at: null,
    heart_rate_consent: null,
    heart_rate_consent_at: null,
    heart_rate_erased_through: null,
    ...extra,
  })

  it('reads the details row and the FTP entries', async () => {
    const { server, http } = setup()
    const backend = new HttpProfileBackend(http)
    expect(await backend.fetchDetails('p1')).toBeNull()
    server.changes = [detailsChange(), { seq: 4, kind: 'ftp_entry', id: 'f', entry_date: '2026-03-01T00:00:00.000000Z', watts: 250 }]
    expect(await backend.fetchDetails('p1')).toMatchObject({ revision: 2, details: { unit: 'metric', age: 40, goals: ['endurance'] } })
    expect(await backend.fetchFtp('p1')).toEqual([{ id: 'f', date: '2026-03-01T00:00:00.000000Z', watts: 250 }])
  })

  it('refuses a row from a newer version instead of misreading it', async () => {
    const { server, http } = setup()
    server.changes = [detailsChange({ schema_version: 99 })]
    await expect(new HttpProfileBackend(http).fetchDetails('p1')).rejects.toEqual(new ProfileBackendError('details_newer'))
  })

  it('pushes the details in the API’s field names and reads a conflict as a row', async () => {
    const { server, http } = setup()
    const backend = new HttpProfileBackend(http)
    server.scripted.set('PUT /api/profiles/p1/details', { status: 200, body: { status: 'ok', revision: 3 } })
    const details = { ...emptyDetails, unit: 'imperial' as const, goals: ['endurance'], heartRateConsent: { isGranted: true, answeredAt: '2026-10-01T00:00:00.000000Z', erasedThrough: null } }
    expect(await backend.pushDetails('p1', 2, details)).toEqual({ status: 'ok', revision: 3 })
    expect(server.calls.at(-1)?.body).toEqual({
      base_revision: 2,
      unit: 'imperial',
      age: null,
      goals: ['endurance'],
      weights: [],
      onboarding_step: null,
      onboarded_at: null,
      heart_rate_consent: true,
      heart_rate_consent_at: '2026-10-01T00:00:00.000000Z',
      heart_rate_erased_through: null,
    })
    server.scripted.set('PUT /api/profiles/p1/details', { status: 409, body: { status: 'conflict', current: { ...detailsChange(), revision: 5 } } })
    expect(await backend.pushDetails('p1', 2, details)).toMatchObject({ status: 'conflict', current: { revision: 5, details: { age: 40 } } })
  })

  it('reads the answers to FTP test rides and sends one in the API’s field names', async () => {
    const { server, http } = setup()
    const backend = new HttpProfileBackend(http)
    server.changes = [{ seq: 1, kind: 'ftp_test_decision', ride_id: 'r1', choice: 'accepted', watts: 260, decided_at: '2026-10-10T08:00:00.000000Z', entry_id: 'f' }]
    expect(await backend.fetchDecisions('p1')).toEqual([{ rideId: 'r1', choice: 'accepted', watts: 260, decidedAt: '2026-10-10T08:00:00.000000Z', entryId: 'f' }])
    // The first answer wins: what comes back is the answer the account holds, which may not be the one sent.
    server.scripted.set('POST /api/profiles/p1/ftp-test-decisions/r2', {
      status: 200,
      body: { status: 'ok', decision: { ride_id: 'r2', choice: 'dismissed', watts: 240, decided_at: '2026-10-09T08:00:00.000000Z', entry_id: null } },
    })
    const held = await backend.pushDecision('p1', { rideId: 'r2', choice: 'accepted', watts: 250, decidedAt: '2026-10-11T08:00:00.000000Z', entryId: 'g' })
    expect(server.calls.at(-1)?.body).toEqual({ choice: 'accepted', watts: 250, decided_at: '2026-10-11T08:00:00.000000Z', entry_id: 'g' })
    expect(held).toEqual({ rideId: 'r2', choice: 'dismissed', watts: 240, decidedAt: '2026-10-09T08:00:00.000000Z', entryId: null })
    server.offline = true
    await expect(backend.pushDecision('p1', held)).rejects.toEqual(new ProfileBackendError('network'))
  })

  it('adds an FTP entry and has no rides to strip', async () => {
    const { server, http } = setup()
    const backend = new HttpProfileBackend(http)
    server.scripted.set('POST /api/profiles/p1/ftp-entries', { status: 200, body: { status: 'ok' } })
    await backend.addFtp('p1', { id: 'f', date: '2026-03-01T00:00:00.000000Z', watts: 250 })
    expect(server.calls.at(-1)?.body).toEqual({ id: 'f', entry_date: '2026-03-01T00:00:00.000000Z', watts: 250 })
    expect(await backend.ridesToStrip('p1', '2026-10-01T00:00:00.000000Z')).toEqual([])
  })
})

describe('the account adapter', () => {
  function account() {
    const { server, http } = setup()
    const backend = new HttpAccountBackend(http)
    const events: [string, AccountIdentity | null][] = []
    backend.onAuthChange((event, identity) => events.push([event, identity]))
    return { server, http, backend, events }
  }

  it('reads the first-run state and the restored session from /api/session', async () => {
    const { server, backend } = account()
    server.scripted.set('GET /api/session', { status: 200, body: { household_exists: false, signed_in: false, household: null } })
    expect(await backend.hasHousehold()).toBe(false)
    expect(await backend.getSession()).toBeNull()
    server.scripted.set('GET /api/session', { status: 200, body: { household_exists: true, signed_in: true, household: { id: 'h1' } } })
    expect(await backend.hasHousehold()).toBe(true)
    expect(await backend.getSession()).toEqual({ id: 'h1' })
  })

  it('creates the household and signs in, announcing it and dropping what was cached', async () => {
    const { server, http, backend, events } = account()
    server.changes = [workout(1, 'a')]
    await http.changes.sync('p1')
    server.scripted.set('POST /api/auth/household', { status: 201, body: { household: { id: 'h1' } } })
    await backend.createHousehold('correct horse')
    expect(server.calls.at(-1)?.body).toEqual({ password: 'correct horse' })
    expect(events).toEqual([['signedIn', { id: 'h1' }]])
    server.calls = []
    await http.changes.sync('p1')
    expect(server.calls[0]?.path).toContain('after=0')
  })

  it('reports a refused password with the server’s code', async () => {
    const { server, backend, events } = account()
    server.scripted.set('POST /api/auth/sign-in', { status: 401, body: { error: { code: 'invalid_credentials' } } })
    await expect(backend.signInWithPassword('nope nope')).rejects.toEqual(new BackendError('invalid_credentials'))
    server.scripted.set('POST /api/auth/sign-in', { status: 429, body: { error: { code: 'over_request_rate_limit' } } })
    await expect(backend.signInWithPassword('nope nope')).rejects.toEqual(new BackendError('over_request_rate_limit'))
    expect(events).toEqual([])
  })

  it('goes back to signed out when the server says so from any call', async () => {
    const { server, http, backend, events } = account()
    server.scripted.set('PUT /api/profiles/p1/workouts/w', { status: 401, body: { error: { code: 'not_signed_in' } } })
    await expect(new HttpLibrary(http).pushWorkout('p1', 'w', 0, null)).rejects.toEqual(new BackendError('not_signed_in'))
    expect(events).toEqual([['signedOut', null]])
    void backend
  })

  it('signs out here even when the server can’t be reached, but everywhere only once the server has done it', async () => {
    const { server, backend, events } = account()
    server.offline = true
    await expect(backend.signOut()).rejects.toEqual(new BackendError('network'))
    expect(events).toEqual([['signedOut', null]])
    await expect(backend.signOutEverywhere()).rejects.toEqual(new BackendError('network'))
    expect(events).toEqual([['signedOut', null]])
    server.offline = false
    server.scripted.set('POST /api/auth/sign-out-everywhere', { status: 200, body: { ok: true } })
    await backend.signOutEverywhere()
    expect(events).toEqual([['signedOut', null], ['signedOut', null]])
  })

  it('reads the riders and saves one, mapping the refusals the store knows', async () => {
    const { server, backend } = account()
    server.scripted.set('GET /api/profiles', {
      status: 200,
      body: { profiles: [{ id: 'r1', slot: 1, name: 'Anna', created_at: 'x' }, { id: 'odd', slot: 99, name: 'Skipped', created_at: 'x' }] },
    })
    expect(await backend.fetchRiders('h1')).toEqual([{ id: 'r1', slot: 1, name: 'Anna' }])
    const rider = { id: 'r2', slot: 2 as const, name: 'Ben', createdAt: new Date('2026-10-30T10:00:00Z') }
    server.scripted.set('POST /api/profiles', { status: 201, body: { profile: {} } })
    await backend.saveRider('h1', rider)
    expect(server.calls.at(-1)?.body).toEqual({ id: 'r2', name: 'Ben', slot: 2, created_at: '2026-10-30T10:00:00.000Z' })
    server.scripted.set('POST /api/profiles', { status: 409, body: { error: { code: 'slot_taken' } } })
    await expect(backend.saveRider('h1', rider)).rejects.toEqual(new BackendError(UNIQUE_VIOLATION))
    server.scripted.set('POST /api/profiles', { status: 409, body: { error: { code: 'profiles_full' } } })
    await expect(backend.saveRider('h1', rider)).rejects.toEqual(new BackendError('rider_save_failed'))
    server.scripted.set('PATCH /api/profiles/r2', { status: 409, body: { error: { code: 'name_taken' } } })
    await expect(backend.renameRider('r2', 'Anna')).rejects.toEqual(new BackendError('rider_save_failed'))
  })
})
