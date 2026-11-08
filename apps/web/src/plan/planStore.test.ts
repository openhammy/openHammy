import { beforeEach, describe, expect, it } from 'vitest'
import { BackendError } from '../auth/backend'
import { type PlannedWorkout, liveEntries, workoutToJSON } from '@openhammy/domain'
import { plannedFromFixture } from '@openhammy/domain/planFixtures'
import { FakeHistory } from '../history/fakeHistory'
import { addRide, profileId } from '../history/testRides'
import { FakePlan } from './fakePlan'
import { PlanStore } from './planStore'

const th = plannedFromFixture('th')
const end = plannedFromFixture('end')

let plan: FakePlan
let history: FakeHistory
let counter: number

const id = (number: number) => `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`

function makeStore(): PlanStore {
  return new PlanStore({ backend: plan, history, profileId, newId: () => id(++counter), now: () => new Date(Date.UTC(2026, 9, 30, 12, 0, 0)) })
}

async function loaded(): Promise<PlanStore> {
  const store = makeStore()
  await store.load()
  return store
}

/** A row another device wrote. */
function seed(number: number, day: string, workout: PlannedWorkout = th, extra: Record<string, unknown> = {}) {
  return plan.seed(profileId, {
    id: id(number),
    day,
    workoutSource: workout.source,
    workoutId: workout.id,
    name: workout.name,
    focus: workout.focus,
    detail: workout.detail,
    document: workoutToJSON(workout.workout),
    ...extra,
  })
}

const days = (store: PlanStore) => liveEntries(store.getState().plan).map((entry) => `${entry.day} ${entry.workout.id}`)
const pushes = () => plan.calls.filter((call) => call.startsWith('push'))
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

beforeEach(() => {
  plan = new FakePlan()
  history = new FakeHistory()
  counter = 100
})

describe('reading the plan', () => {
  it('loads the entries, the rides and the goals, and links a ride to its entry', async () => {
    addRide(history, 'structured-intervals', { id: 'ride-1', startedAt: new Date(2026, 9, 28, 18, 0) })
    seed(1, '2026-10-28', th, { rideId: 'ride-1' })
    seed(2, '2026-10-30', end)
    plan.goals = ['race']
    const store = await loaded()
    const state = store.getState()
    expect(state.status).toBe('ready')
    expect(days(store)).toEqual(['2026-10-28 th', '2026-10-30 end'])
    expect(state.plan[0]?.rideId).toBe('ride-1')
    expect(state.rides.map((ride) => ride.id)).toEqual(['ride-1'])
    expect(state.goals).toEqual(['race'])
    expect(state.deletedRides.size).toBe(0)
  })

  it('does not count a ride the rider deleted, and skips what a newer version wrote', async () => {
    seed(1, '2026-10-28', th, { rideId: 'ride-gone' })
    seed(2, '2026-10-29', end, { schemaVersion: 2 })
    seed(3, '2026-10-30', end, { document: { schemaVersion: 99 } })
    plan.deletedRideIds.add('ride-gone')
    const store = await loaded()
    expect(store.getState().deletedRides.has('ride-gone')).toBe(true)
    expect(store.getState().hidden).toBe(2)
    expect(days(store)).toEqual(['2026-10-28 th'])
  })

  it('says why when the plan cannot be loaded, and tries again', async () => {
    plan.failNext.set('fetchEntries', new BackendError('network'))
    const store = makeStore()
    await store.load()
    expect(store.getState().status).toBe('failed')
    expect(store.getState().error).toMatch(/Can't reach openHammy/u)
    await store.load()
    expect(store.getState().status).toBe('ready')
  })
})

describe('writing the plan', () => {
  it('adds an entry through push_plan_entry with revision 0, then moves it against revision 1', async () => {
    const store = await loaded()
    const added = await store.add(th, '2026-10-30')
    expect(added.kind).toBe('ok')
    const entry = added.kind === 'ok' ? added.value : null
    expect(plan.row(profileId, entry!.id)).toMatchObject({ day: '2026-10-30', workoutId: 'th', revision: 1, workoutSource: 'library' })
    expect(plan.row(profileId, entry!.id)?.document).toEqual(workoutToJSON(th.workout))
    expect(await store.move(entry!.id, '2026-10-31')).toEqual({ kind: 'ok', value: undefined })
    expect(plan.row(profileId, entry!.id)).toMatchObject({ day: '2026-10-31', revision: 2 })
    expect(pushes()).toEqual([`push ${profileId} ${entry!.id} base 0`, `push ${profileId} ${entry!.id} base 1`])
  })

  it('shows a change before the account has it', async () => {
    const store = await loaded()
    let release: () => void = () => undefined
    plan.hold.set('push', new Promise<void>((resolve) => (release = resolve)))
    const pending = store.add(th, '2026-10-30')
    expect(days(store)).toEqual(['2026-10-30 th'])
    expect(plan.live(profileId)).toHaveLength(0)
    release()
    await pending
    expect(plan.live(profileId)).toHaveLength(1)
  })

  it('keeps a change made while the plan reloads, and reads the plan again once the account has it', async () => {
    const store = await loaded()
    let releaseFetch: () => void = () => undefined
    let releasePush: () => void = () => undefined
    plan.hold.set('fetchEntries', new Promise<void>((resolve) => (releaseFetch = resolve)))
    plan.hold.set('push', new Promise<void>((resolve) => (releasePush = resolve)))
    const reload = store.load()
    await settle()
    const added = store.add(th, '2026-10-30')
    plan.hold.delete('fetchEntries')
    releaseFetch()
    await settle()
    expect(days(store)).toEqual(['2026-10-30 th'])
    releasePush()
    await Promise.all([reload, added])
    expect(days(store)).toEqual(['2026-10-30 th'])
    expect(plan.calls.filter((call) => call.startsWith('push') || call.startsWith('fetchEntries')).slice(-2)).toEqual([expect.stringMatching(/^push /u), `fetchEntries ${profileId}`])
  })

  it('swaps two workouts when one is dropped on the other, and leaves a ridden one where it is', async () => {
    addRide(history, 'structured-intervals', { id: 'ride-1', startedAt: new Date(2026, 9, 27, 18, 0) })
    seed(1, '2026-10-30', th)
    seed(2, '2026-10-31', end)
    seed(3, '2026-10-27', th, { rideId: 'ride-1' })
    const store = await loaded()
    const result = await store.drop(id(1), '2026-10-31')
    expect(result).toEqual({ kind: 'ok', value: { kind: 'swapped', with: id(2) } })
    expect(plan.row(profileId, id(1))?.day).toBe('2026-10-31')
    expect(plan.row(profileId, id(2))?.day).toBe('2026-10-30')
    const ridden = await store.drop(id(3), '2026-10-31')
    expect(ridden).toEqual({ kind: 'failed', message: 'A ridden workout stays on its day.' })
    expect(plan.row(profileId, id(3))?.day).toBe('2026-10-27')
  })

  it('removes an entry as a tombstone and puts it back as a new one, Done again when it was ridden', async () => {
    addRide(history, 'structured-intervals', { id: 'ride-1', startedAt: new Date(2026, 9, 27, 18, 0) })
    seed(1, '2026-10-27', th, { rideId: 'ride-1' })
    const store = await loaded()
    const removed = await store.remove(id(1))
    expect(removed.kind).toBe('ok')
    expect(plan.row(profileId, id(1))?.deletedAt).not.toBeNull()
    expect(days(store)).toEqual([])
    const back = await store.reinstate(removed.kind === 'ok' ? removed.value : (undefined as never))
    expect(back.kind).toBe('ok')
    const restored = back.kind === 'ok' ? back.value : undefined
    expect(restored?.id).not.toBe(id(1))
    expect(plan.row(profileId, restored!.id)).toMatchObject({ day: '2026-10-27', rideId: 'ride-1', revision: 1, deletedAt: null })
    // The removal itself stays, so no other device brings the old entry back.
    expect(plan.row(profileId, id(1))?.deletedAt).not.toBeNull()
  })

  it('never sends a removal of an entry the account never had', async () => {
    const store = await loaded()
    let release: () => void = () => undefined
    plan.hold.set('push', new Promise<void>((resolve) => (release = resolve)))
    const added = store.add(th, '2026-10-30')
    const entry = store.getState().plan[0]!
    const removed = store.remove(entry.id)
    release()
    await Promise.all([added, removed])
    // The first push was already on its way; the removal that followed is a tombstone on top of it.
    expect(plan.row(profileId, entry.id)?.deletedAt).not.toBeNull()
    expect(pushes().length).toBeLessThanOrEqual(2)
  })

  it('copies last week into an empty week, once', async () => {
    seed(1, '2026-10-19', th)
    seed(2, '2026-10-21', end)
    const store = await loaded()
    const copied = await store.copyLastWeek('2026-10-26')
    expect(copied.kind === 'ok' ? copied.value.map((entry) => entry.day) : null).toEqual(['2026-10-26', '2026-10-28'])
    expect(plan.live(profileId)).toHaveLength(4)
    const again = await store.copyLastWeek('2026-10-26')
    expect(again.kind === 'ok' ? again.value : null).toEqual([])
    expect(plan.live(profileId)).toHaveLength(4)
  })
})

describe('two devices', () => {
  it("joins a move made here with a different workout another device put on the entry, and sends one entry", async () => {
    seed(1, '2026-10-30', th)
    const store = await loaded()
    // Another device swaps the workout and the revision moves on.
    plan.rows.set(`${profileId}/${id(1)}`, { ...plan.row(profileId, id(1))!, revision: 2, workoutId: 'end', name: end.name, focus: end.focus, detail: end.detail, document: workoutToJSON(end.workout) })
    const moved = await store.move(id(1), '2026-11-02')
    expect(moved.kind).toBe('ok')
    expect(plan.row(profileId, id(1))).toMatchObject({ day: '2026-11-02', workoutId: 'end', revision: 3 })
    expect(plan.live(profileId)).toHaveLength(1)
    expect(days(store)).toEqual(['2026-11-02 end'])
  })

  it('lets this device\'s day win when both moved it', async () => {
    seed(1, '2026-10-30', th)
    const store = await loaded()
    plan.rows.set(`${profileId}/${id(1)}`, { ...plan.row(profileId, id(1))!, revision: 2, day: '2026-11-05' })
    await store.move(id(1), '2026-11-02')
    expect(plan.row(profileId, id(1))).toMatchObject({ day: '2026-11-02', revision: 3 })
  })

  it('takes a removal made on another device and never brings the entry back', async () => {
    seed(1, '2026-10-30', th)
    const store = await loaded()
    plan.rows.set(`${profileId}/${id(1)}`, { ...plan.row(profileId, id(1))!, revision: 2, deletedAt: '2026-10-30T08:00:00Z' })
    const moved = await store.move(id(1), '2026-11-02')
    expect(moved.kind).toBe('ok')
    expect(days(store)).toEqual([])
    expect(plan.row(profileId, id(1))?.deletedAt).not.toBeNull()
    expect(plan.row(profileId, id(1))?.day).toBe('2026-10-30')
  })

  it('keeps the ride another device linked while this one moves the entry', async () => {
    addRide(history, 'structured-intervals', { id: 'ride-1', startedAt: new Date(2026, 9, 28, 18, 0) })
    seed(1, '2026-10-30', th)
    const store = await loaded()
    plan.rows.set(`${profileId}/${id(1)}`, { ...plan.row(profileId, id(1))!, revision: 2, rideId: 'ride-1' })
    await store.move(id(1), '2026-11-02')
    expect(plan.row(profileId, id(1))).toMatchObject({ day: '2026-11-02', rideId: 'ride-1' })
  })
})

describe('when a write fails', () => {
  it('says so, and shows the plan as the account has it', async () => {
    seed(1, '2026-10-30', th)
    const store = await loaded()
    plan.failNext.set('push', new BackendError('network'))
    const result = await store.move(id(1), '2026-11-02')
    expect(result.kind).toBe('failed')
    expect(store.getState().error).toMatch(/Can't reach openHammy/u)
    expect(days(store)).toEqual(['2026-10-30 th'])
  })

  it('sends a change made while the plan is read again after a failed write', async () => {
    seed(1, '2026-10-30', th)
    const store = await loaded()
    plan.failNext.set('push', new BackendError('network'))
    let release: () => void = () => undefined
    plan.hold.set('fetchEntries', new Promise<void>((resolve) => (release = resolve)))
    const failed = store.move(id(1), '2026-11-02')
    await settle()
    const added = store.add(end, '2026-11-03')
    plan.hold.delete('fetchEntries')
    release()
    expect((await failed).kind).toBe('failed')
    expect((await added).kind).toBe('ok')
    expect(plan.live(profileId).map((row) => `${row.day} ${row.workoutId}`).sort()).toEqual(['2026-10-30 th', '2026-11-03 end'])
    expect(days(store).sort()).toEqual(['2026-10-30 th', '2026-11-03 end'])
  })

  it('refuses a workout the plan cannot hold, with the app\'s words', async () => {
    const store = await loaded()
    const result = await store.add({ ...th, name: '   ' }, '2026-10-30')
    expect(result).toEqual({ kind: 'failed', message: "That workout can't be planned." })
    expect(pushes()).toEqual([])
  })
})
