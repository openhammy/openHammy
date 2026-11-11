import { beforeEach, describe, expect, it } from 'vitest'
import { BackendError } from '../auth/backend'
import { type LibraryWorkout, type Step, makeWorkout, newWorkoutDraft, ramp, repeat, steady, workoutToJSON } from '@openhammy/domain'
import { catalog } from '@openhammy/domain/swiftFixtures'
import { FakeLibrary } from './fakeLibrary'
import { LibraryStore } from './libraryStore'

const profile = 'rider-a'
let backend: FakeLibrary
let ids: string[]
let store: LibraryStore

const document = (steps: readonly Step[] = [steady(300, 0.5)], mode: 'relative' | 'absolute' = 'relative', tolerance = 0.05) =>
  workoutToJSON(makeWorkout(steps, mode, tolerance))

beforeEach(() => {
  backend = new FakeLibrary()
  ids = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333']
  store = new LibraryStore({ backend, profileId: profile })
})

const nextId = (): string => ids.shift() ?? crypto.randomUUID()
const curated = (id: string): LibraryWorkout => catalog.library.find((workout) => workout.id === id)!

describe('loading', () => {
  it('lists the rider\'s own workouts oldest first, with the FTP', async () => {
    backend.ftpWatts = 262
    backend.seed(profile, { id: 'a', name: 'First', document: document() })
    backend.seed(profile, { id: 'b', name: 'Second', document: document([ramp(60, 0.5, 0.9)]) })
    backend.seed('rider-b', { id: 'c', name: "Someone else's", document: document() })
    await store.load()
    const state = store.getState()
    expect(state.status).toBe('ready')
    expect(state.ftpWatts).toBe(262)
    expect(state.saved.map((item) => item.workout.name)).toEqual(['First', 'Second'])
    expect(state.saved[0]!.revision).toBe(1)
    expect(state.saved[0]!.workout.curated).toBe(false)
  })

  it('keeps what an AI app made marked, through an edit, and leaves a copy of it unmarked', async () => {
    backend.seed(profile, { id: 'made', name: 'From an AI', document: document(), madeBy: 'ai' })
    backend.seed(profile, { id: 'mine', name: 'Mine', document: document(), madeBy: null })
    await store.load()
    const [made, mine] = store.getState().saved.map((item) => item.workout)
    expect(made!.madeBy).toBe('ai')
    expect(mine!.madeBy).toBeUndefined()
    const edited = await store.save({ mode: 'edit', id: nextId(), source: made!, name: 'Edited', steps: [steady(600, 0.6)] })
    expect(edited.kind === 'saved' && edited.workout.madeBy).toBe('ai')
    expect(store.getState().saved.find((item) => item.workout.id === 'made')!.workout.madeBy).toBe('ai')
    const copy = await store.save({ mode: 'copy', id: nextId(), source: made!, name: 'Copy', steps: [steady(600, 0.6)] })
    expect(copy.kind === 'saved' && copy.workout.madeBy).toBeUndefined()
  })

  it('leaves out deleted workouts and counts the ones this version cannot show', async () => {
    backend.seed(profile, { id: 'live', name: 'Live', document: document() })
    backend.seed(profile, { id: 'gone', name: 'Gone', document: document(), deletedAt: '2026-10-02T00:00:00Z' })
    backend.seed(profile, { id: 'newer', name: 'From the future', document: { schemaVersion: 2, structure: {} } })
    backend.seed(profile, { id: 'watts', name: 'Fixed watts', document: document([steady(60, 200)], 'absolute') })
    backend.seed(profile, { id: 'blank', name: '   ', document: document() })
    backend.seed(profile, { id: 'broken', name: 'Broken', document: document([steady(0, 0.5)]) })
    await store.load()
    expect(store.getState().saved.map((item) => item.workout.id)).toEqual(['live'])
    expect(store.getState().hidden).toBe(4)
  })

  it('says so when the workouts cannot be read, and keeps the list on a failed refresh', async () => {
    backend.failNext.set('fetchWorkouts', new BackendError('network'))
    await store.load()
    expect(store.getState().status).toBe('failed')
    expect(store.getState().error).toContain("Can't reach openHammy")
    backend.seed(profile, { id: 'a', name: 'First', document: document() })
    await store.load()
    expect(store.getState().status).toBe('ready')
    backend.failNext.set('fetchWorkouts', new BackendError('network'))
    await store.load()
    expect(store.getState().status).toBe('ready')
    expect(store.getState().saved).toHaveLength(1)
    expect(store.getState().error).not.toBeNull()
  })

  it('works without an FTP and when the FTP cannot be read', async () => {
    backend.failNext.set('fetchFtp', new BackendError('network'))
    await store.load()
    expect(store.getState().status).toBe('ready')
    expect(store.getState().ftpWatts).toBeNull()
  })
})

describe('saving', () => {
  it('adds a new workout in the app\'s format: relative, 5% tolerance, Custom, version 1', async () => {
    await store.load()
    const outcome = await store.save({ id: nextId(), mode: 'new', source: newWorkoutDraft('draft'), name: '  Over-unders  ', steps: [steady(300, 0.5), ramp(60, 0.6, 1.2)] })
    expect(outcome.kind).toBe('saved')
    const row = backend.row(profile, ids.length === 2 ? '11111111-1111-4111-8111-111111111111' : '')!
    expect(row.name).toBe('Over-unders')
    expect(row.focus).toBe('Custom')
    expect(row.detail).toBe('A workout built by you.')
    expect(row.revision).toBe(1)
    expect(row.document).toEqual({
      schemaVersion: 1,
      structure: {
        targetMode: 'relative',
        tolerance: 0.05,
        steps: [
          { type: 'steady', seconds: 300, target: 0.5 },
          { type: 'ramp', seconds: 60, from: 0.6, to: 1.2 },
        ],
      },
    })
    expect(store.getState().saved.map((item) => item.workout.name)).toEqual(['Over-unders'])
  })

  it('saves a copy of a curated workout under its focus and description, leaving the original alone', async () => {
    const source = curated('ss')
    await store.load()
    const outcome = await store.save({ id: nextId(), mode: 'copy', source, name: `${source.name} Copy`, steps: [...source.document.structure.steps, steady(60, 0.4)] })
    expect(outcome.kind).toBe('saved')
    const row = [...backend.rows.values()][0]!
    expect(row.name).toBe('3×12 Sweet Spot Copy')
    expect(row.focus).toBe('Sweet Spot')
    expect(row.detail).toBe(source.detail)
    expect(source.document.structure.steps).toHaveLength(3)
  })

  it('duplicates one of the rider\'s own keeping its whole document', async () => {
    backend.seed(profile, { id: 'mine', name: 'Mine', focus: 'Tempo', detail: 'Tempo blocks.', document: document([steady(600, 0.8)], 'relative', 0.1) })
    await store.load()
    const source = store.find('mine')!.workout
    await store.save({ id: nextId(), mode: 'copy', source, name: 'Mine Copy', steps: [steady(600, 0.8)] })
    const copy = [...backend.rows.values()].find((row) => row.name === 'Mine Copy')!
    expect(copy.id).not.toBe('mine')
    expect(copy.focus).toBe('Tempo')
    expect((copy.document as { structure: { tolerance: number } }).structure.tolerance).toBe(0.1)
    expect(backend.row(profile, 'mine')!.revision).toBe(1)
  })

  it('edits in place against the revision it last saw, keeping the id, focus and tolerance', async () => {
    backend.seed(profile, { id: 'mine', name: 'Mine', focus: 'Tempo', detail: 'Tempo blocks.', document: document([steady(600, 0.8)], 'relative', 0.1) })
    await store.load()
    const source = store.find('mine')!.workout
    const first = await store.save({ id: nextId(), mode: 'edit', source, name: 'Mine, longer', steps: [steady(900, 0.8)] })
    expect(first.kind).toBe('saved')
    expect(backend.row(profile, 'mine')).toMatchObject({ name: 'Mine, longer', focus: 'Tempo', revision: 2 })
    expect((backend.row(profile, 'mine')!.document as { structure: { tolerance: number } }).structure.tolerance).toBe(0.1)
    expect(store.find('mine')!.revision).toBe(2)
    const second = await store.save({ id: nextId(), mode: 'edit', source: store.find('mine')!.workout, name: 'Mine, longest', steps: [steady(1200, 0.8)] })
    expect(second.kind).toBe('saved')
    expect(backend.row(profile, 'mine')!.revision).toBe(3)
    expect(backend.calls.filter((call) => call.startsWith('pushWorkout')).map((call) => call.split(' base ')[1])).toEqual(['1', '2'])
  })

  it('keeps both when the workout was changed on another device first', async () => {
    backend.seed(profile, { id: 'mine', name: 'Mine', document: document([steady(600, 0.8)]) })
    await store.load()
    const source = store.find('mine')!.workout
    // Another device edits it first.
    await backend.pushWorkout(profile, 'mine', 1, { name: 'Mine (phone)', focus: 'Custom', detail: 'x', document: makeWorkout([steady(300, 0.6)]) })
    const outcome = await store.save({ id: nextId(), mode: 'edit', source, name: 'Mine (web)', steps: [steady(900, 0.9)] })
    expect(outcome).toMatchObject({ kind: 'saved', notice: expect.stringContaining('(conflict copy)') })
    expect(backend.row(profile, 'mine')).toMatchObject({ name: 'Mine (phone)', revision: 2 })
    const names = store.getState().saved.map((item) => item.workout.name).sort()
    expect(names).toEqual(['Mine (phone)', 'Mine (web) (conflict copy)'])
    expect(store.find('mine')!.revision).toBe(2)
  })

  it('keeps the edit as a new workout when the original was deleted on another device', async () => {
    backend.seed(profile, { id: 'mine', name: 'Mine', document: document() })
    await store.load()
    const source = store.find('mine')!.workout
    await backend.pushWorkout(profile, 'mine', 1, null)
    const outcome = await store.save({ id: nextId(), mode: 'edit', source, name: 'Mine', steps: [steady(900, 0.9)] })
    expect(outcome.kind).toBe('saved')
    expect(store.getState().saved.map((item) => item.workout.name)).toEqual(['Mine (conflict copy)'])
  })

  it('refuses an unnamed or unsaveable workout without touching the account', async () => {
    await store.load()
    const calls = backend.calls.length
    expect(await store.save({ id: nextId(), mode: 'new', source: newWorkoutDraft('d'), name: '   ', steps: [steady(300, 0.5)] })).toEqual({ kind: 'failed', message: 'A name is needed to save.' })
    expect((await store.save({ id: nextId(), mode: 'new', source: newWorkoutDraft('d'), name: 'X', steps: [repeat(51, [steady(1, 1)])] })).kind).toBe('failed')
    expect((await store.save({ id: nextId(), mode: 'edit', source: newWorkoutDraft('nope'), name: 'X', steps: [steady(300, 0.5)] })).kind).toBe('failed')
    expect(backend.calls).toHaveLength(calls)
  })

  it('reports a network failure and leaves the list as it was', async () => {
    await store.load()
    backend.failNext.set('pushWorkout', new BackendError('network'))
    const outcome = await store.save({ id: nextId(), mode: 'new', source: newWorkoutDraft('d'), name: 'X', steps: [steady(300, 0.5)] })
    expect(outcome).toMatchObject({ kind: 'failed', message: expect.stringContaining("Can't reach openHammy") })
    expect(store.getState().saved).toEqual([])
  })
})

describe('deleting', () => {
  it('leaves a tombstone that every device learns of', async () => {
    backend.seed(profile, { id: 'mine', name: 'Mine', document: document() })
    await store.load()
    expect(await store.remove('mine')).toEqual({ kind: 'removed' })
    expect(backend.row(profile, 'mine')).toMatchObject({ revision: 2 })
    expect(backend.row(profile, 'mine')!.deletedAt).not.toBeNull()
    expect(store.getState().saved).toEqual([])
    await store.load()
    expect(store.getState().saved).toEqual([])
  })

  it('keeps a workout that was edited on another device meanwhile', async () => {
    backend.seed(profile, { id: 'mine', name: 'Mine', document: document() })
    await store.load()
    await backend.pushWorkout(profile, 'mine', 1, { name: 'Edited elsewhere', focus: 'Custom', detail: 'x', document: makeWorkout([steady(300, 0.6)]) })
    const outcome = await store.remove('mine')
    expect(outcome).toMatchObject({ kind: 'kept' })
    expect(store.getState().saved.map((item) => item.workout.name)).toEqual(['Edited elsewhere'])
    expect(backend.row(profile, 'mine')!.deletedAt).toBeNull()
  })

  it('treats a workout already deleted elsewhere as deleted', async () => {
    backend.seed(profile, { id: 'mine', name: 'Mine', document: document() })
    await store.load()
    await backend.pushWorkout(profile, 'mine', 1, null)
    expect(await store.remove('mine')).toEqual({ kind: 'removed' })
    expect(store.getState().saved).toEqual([])
  })

  it('reports a failure and keeps the workout', async () => {
    backend.seed(profile, { id: 'mine', name: 'Mine', document: document() })
    await store.load()
    backend.failNext.set('pushWorkout', new BackendError('network'))
    expect((await store.remove('mine')).kind).toBe('failed')
    expect(store.getState().saved).toHaveLength(1)
  })
})

describe('retrying and refreshing', () => {
  /** The next push commits on the server but its answer never arrives. */
  const loseNextAnswer = (): void => {
    const push = backend.pushWorkout.bind(backend)
    backend.pushWorkout = async (...args) => {
      backend.pushWorkout = push
      await push(...args)
      throw new BackendError('network')
    }
  }

  it('adds a new workout once when a save is retried after its answer was lost', async () => {
    await store.load()
    const request = { id: nextId(), mode: 'new' as const, source: newWorkoutDraft('d'), name: 'Once', steps: [steady(300, 0.5)] }
    loseNextAnswer()
    expect((await store.save(request)).kind).toBe('failed')
    expect(await store.save(request)).toMatchObject({ kind: 'saved', notice: null })
    expect([...backend.rows.values()].map((row) => row.name)).toEqual(['Once'])
    expect(store.getState().saved.map((item) => [item.workout.name, item.revision])).toEqual([['Once', 1]])
  })

  it('saves a changed retry over the workout whose answer was lost', async () => {
    await store.load()
    const request = { id: nextId(), mode: 'new' as const, source: newWorkoutDraft('d'), name: 'Once', steps: [steady(300, 0.5)] }
    loseNextAnswer()
    expect((await store.save(request)).kind).toBe('failed')
    expect(await store.save({ ...request, name: 'Once, longer', steps: [steady(600, 0.5)] })).toMatchObject({ kind: 'saved', notice: null })
    expect([...backend.rows.values()].map((row) => [row.name, row.revision])).toEqual([['Once, longer', 2]])
    expect(store.getState().saved.map((item) => [item.workout.name, item.revision])).toEqual([['Once, longer', 2]])
  })

  it('keeps a workout deleted elsewhere deleted and saves the retry as a new one', async () => {
    await store.load()
    const request = { id: nextId(), mode: 'new' as const, source: newWorkoutDraft('d'), name: 'Once', steps: [steady(300, 0.5)] }
    loseNextAnswer()
    expect((await store.save(request)).kind).toBe('failed')
    await backend.pushWorkout(profile, request.id, 1, null)
    const outcome = await store.save({ ...request, steps: [steady(600, 0.5)] })
    expect(outcome.kind).toBe('saved')
    const saved = outcome.kind === 'saved' ? outcome.workout : null
    expect(saved?.id).not.toBe(request.id)
    expect(backend.row(profile, request.id)!.deletedAt).not.toBeNull()
    expect(backend.row(profile, saved!.id)).toMatchObject({ name: 'Once (conflict copy)', revision: 1, deletedAt: null })
    expect(store.getState().saved.map((item) => item.workout.id)).toEqual([saved!.id])
  })

  it('keeps an edit made elsewhere and saves the retry as a conflict copy', async () => {
    await store.load()
    const request = { id: nextId(), mode: 'new' as const, source: newWorkoutDraft('d'), name: 'Once', steps: [steady(300, 0.5)] }
    loseNextAnswer()
    expect((await store.save(request)).kind).toBe('failed')
    await backend.pushWorkout(profile, request.id, 1, { name: 'Renamed on the phone', focus: 'Custom', detail: 'A workout built by you.', document: makeWorkout([steady(300, 0.5)]) })
    const outcome = await store.save({ ...request, steps: [steady(600, 0.5)] })
    expect(outcome.kind).toBe('saved')
    expect(backend.row(profile, request.id)).toMatchObject({ name: 'Renamed on the phone', revision: 2 })
    const names = [...backend.rows.values()].map((row) => row.name).sort()
    expect(names).toEqual(['Once (conflict copy)', 'Renamed on the phone'])
  })

  it('makes no conflict copy when an edit is retried after its answer was lost', async () => {
    backend.seed(profile, { id: 'mine', name: 'Mine', document: document() })
    await store.load()
    const request = { id: nextId(), mode: 'edit' as const, source: store.find('mine')!.workout, name: 'Mine, longer', steps: [steady(900, 0.8)] }
    loseNextAnswer()
    expect((await store.save(request)).kind).toBe('failed')
    expect(await store.save(request)).toMatchObject({ kind: 'saved', notice: null })
    expect([...backend.rows.values()].map((row) => row.name)).toEqual(['Mine, longer'])
    expect(store.find('mine')!.revision).toBe(2)
  })

  it('does not bring back a workout deleted while a refresh was reading', async () => {
    backend.seed(profile, { id: 'mine', name: 'Mine', document: document() })
    await store.load()
    const fetch = backend.fetchWorkouts.bind(backend)
    let release = (): void => {}
    backend.fetchWorkouts = async (profileId) => {
      backend.fetchWorkouts = fetch
      const rows = await fetch(profileId)
      await new Promise<void>((resolve) => (release = resolve))
      return rows
    }
    const refresh = store.load()
    expect(await store.remove('mine')).toEqual({ kind: 'removed' })
    release()
    await refresh
    expect(store.getState().saved).toEqual([])
  })

  it('does not drop a workout added while a refresh was reading', async () => {
    await store.load()
    const fetch = backend.fetchWorkouts.bind(backend)
    let release = (): void => {}
    backend.fetchWorkouts = async (profileId) => {
      backend.fetchWorkouts = fetch
      const rows = await fetch(profileId)
      await new Promise<void>((resolve) => (release = resolve))
      return rows
    }
    const refresh = store.load()
    const outcome = await store.save({ id: nextId(), mode: 'new', source: newWorkoutDraft('d'), name: 'Added meanwhile', steps: [steady(300, 0.5)] })
    expect(outcome.kind).toBe('saved')
    release()
    await refresh
    expect(store.getState().saved.map((item) => item.workout.name)).toEqual(['Added meanwhile'])
  })
})
