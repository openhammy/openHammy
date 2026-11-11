import { beforeEach, describe, expect, it } from 'vitest'
import { BackendError } from '../auth/backend'
import { type PlanOrigin, type PlannedWorkout, addItem, createCollection, curatedSource, customPlacements, findEntry, liveEntries, makeSources, removeUpcomingCustom, replaceWorkout, workoutToJSON } from '@openhammy/domain'
import { catalog } from '@openhammy/domain/swiftFixtures'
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

  it('keeps an entry an AI app added marked, also after it is moved', async () => {
    seed(1, '2026-10-30', th, { madeBy: 'ai' })
    seed(2, '2026-10-31', end, { madeBy: null })
    const store = await loaded()
    expect(store.getState().plan.map((entry) => entry.madeBy)).toEqual(['ai', undefined])
    await store.move(id(1), '2026-11-02')
    expect(liveEntries(store.getState().plan).find((entry) => entry.id === id(1))).toMatchObject({ day: '2026-11-02', madeBy: 'ai' })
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

// MARK: Entries made from a collection of the rider's own

describe("entries made from a rider's own collection", () => {
  const origin: PlanOrigin = { collectionId: id(900), itemId: id(901) }
  const monday = '2026-10-12'
  const originOf = (store: PlanStore, entryId: string) => findEntry(store.getState().plan, entryId)?.origin ?? null

  it('carries the origin to the account and to another device, and keeps it when that device moves the entry', async () => {
    const a = await loaded()
    const added = await a.add(th, monday, origin)
    expect(added.kind).toBe('ok')
    const entryId = added.kind === 'ok' ? added.value.id : ''
    expect(plan.row(profileId, entryId)).toMatchObject({ collectionId: origin.collectionId, collectionItemId: origin.itemId })

    const b = await loaded()
    expect(originOf(b, entryId)).toEqual(origin)

    // The Ramp Test that opens a collection has the collection and no item.
    const start: PlanOrigin = { collectionId: origin.collectionId, itemId: null }
    const test = await a.add(end, '2026-10-13', start)
    const testId = test.kind === 'ok' ? test.value.id : ''
    await b.load()
    expect(originOf(b, testId)).toEqual(start)

    // Moving it on the other device keeps the origin on both, and an entry with none stays none.
    await b.move(entryId, '2026-10-14')
    await a.load()
    expect(findEntry(a.getState().plan, entryId)?.day).toBe('2026-10-14')
    expect(originOf(a, entryId)).toEqual(origin)
    expect(plan.row(profileId, entryId)).toMatchObject({ collectionId: origin.collectionId, collectionItemId: origin.itemId })
    const plain = await a.add(th, '2026-10-15')
    expect(plan.row(profileId, plain.kind === 'ok' ? plain.value.id : '')).toMatchObject({ collectionId: null, collectionItemId: null })
  })

  it('an entry whose origin the account was never told of is sent once', async () => {
    seed(1, monday, th)
    const store = await loaded()
    expect(plan.row(profileId, id(1))?.collectionId ?? null).toBeNull()
    // As an earlier build left it: agreed with the account, without an origin. Giving it one makes it differ.
    const settled = store.getState().plan
    expect(settled).toHaveLength(1)
    await store.remove(id(1))
    const back = await store.reinstate({ ...settled[0]!, origin })
    expect(back.kind).toBe('ok')
    expect(plan.row(profileId, back.kind === 'ok' ? back.value.id : '')).toMatchObject({ collectionId: origin.collectionId })
    const sent = pushes().length
    await store.load()
    expect(pushes()).toHaveLength(sent)
  })

  it('swapping the workout of an entry takes it out of its collection on every device', async () => {
    const a = await loaded()
    const added = await a.add(th, monday, origin)
    const entryId = added.kind === 'ok' ? added.value.id : ''
    const b = await loaded()
    // The domain's rule for replacing a workout: the entry loses its origin, and the account follows.
    expect(findEntry(replaceWorkout(a.getState().plan, entryId, end), entryId)?.origin).toBeUndefined()
    plan.seed(profileId, { ...plan.row(profileId, entryId)!, revision: 2, workoutId: end.id, name: end.name, focus: end.focus, detail: end.detail, document: workoutToJSON(end.workout), collectionId: null, collectionItemId: null })
    await b.load()
    expect(findEntry(b.getState().plan, entryId)?.workout.id).toBe('end')
    expect(originOf(b, entryId)).toBeNull()
  })

  it('removing a collection from the Plan removes its entries on the account, and they stay gone', async () => {
    const sources = makeSources({ curated: catalog.library })
    const { collection: empty } = createCollection([], { name: 'Block', id: id(950) })
    let collection = empty
    for (let index = 0; index < 4; index += 1) collection = addItem(collection, curatedSource(catalog.library[0]!.id), sources, { id: id(960 + index) }).collection
    const store = await loaded()
    const placements = customPlacements(collection, true, monday, [2, 4, 6], store.getState().plan, sources)!
    const added = await store.addPlacements(placements, {})
    expect(added.kind === 'ok' && added.value.added).toHaveLength(4)
    // The collection's own entries, and one the rider added themselves.
    const own = await store.add(end, '2026-10-30')
    expect(own.kind).toBe('ok')

    const today = '2026-10-14'
    const removal = await store.removeUpcomingCustom(collection, today)
    expect(removal.kind).toBe('ok')
    const removed = removal.kind === 'ok' ? removal.value.replaced : []
    // The first Tuesday is past.
    expect(removed).toHaveLength(3)
    for (const entry of removed) expect(plan.row(profileId, entry.id)?.deletedAt).not.toBeNull()
    expect(removeUpcomingCustom(collection, store.getState().plan, today, { at: 'now' }).addition.replaced).toEqual([])

    // After a reload (a relaunch) the pull brings nothing back.
    const again = await loaded()
    expect(liveEntries(again.getState().plan).map((entry) => entry.workout.id).sort()).toEqual(['end', catalog.library[0]!.id])
    expect(pushes().filter((call) => call.includes('delete')).length).toBe(3)
  })

  it('deleting a collection leaves its entries and their origin alone', async () => {
    const a = await loaded()
    const added = await a.add(th, monday, origin)
    const entryId = added.kind === 'ok' ? added.value.id : ''
    const b = await loaded()
    // The collection is deleted elsewhere: the Plan never hears of it.
    await b.load()
    expect(findEntry(b.getState().plan, entryId)?.deletedAt).toBeNull()
    expect(originOf(b, entryId)).toEqual(origin)
  })
})
