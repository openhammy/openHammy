import { describe, expect, it } from 'vitest'
import { workoutDocument } from './helpers'
import { RIDE_TWO, type Setup, client, makeToken, setup } from './mcpHelpers'

// The tools that change or remove what the AI made, the log they keep and the one-tap undo.

const STEPS = [{ type: 'steady', seconds: 600, target: 0.6 }]
const OTHER_STEPS = [
  { type: 'steady', seconds: 300, target: 0.5 },
  { type: 'repeat', times: 3, steps: [{ type: 'steady', seconds: 120, target: 1.1 }, { type: 'steady', seconds: 120, target: 0.5 }] },
]

async function connected(s: Setup, name = 'Claude Code') {
  const { secret, id } = await makeToken(s.h, { name })
  return { ai: client(s.h, secret), id }
}

const workoutRow = (s: Setup, profile: string, id: string) => s.h.db.prepare('SELECT * FROM workouts WHERE profile_id = ? AND id = ?').get(profile, id) as any
const entryRow = (s: Setup, profile: string, id: string) => s.h.db.prepare('SELECT * FROM plan_entries WHERE profile_id = ? AND id = ?').get(profile, id) as any
const collectionRow = (s: Setup, profile: string, id: string) => s.h.db.prepare('SELECT * FROM collections WHERE profile_id = ? AND id = ?').get(profile, id) as any
const seq = (s: Setup): number => (s.h.db.prepare("SELECT value FROM counters WHERE name = 'seq'").get() as { value: number }).value

async function makeWorkout(ai: Awaited<ReturnType<typeof connected>>['ai'], id = 'ai-w1', name = 'Tempo blocks') {
  const made = await ai.tool('create_workout', { rider: 'Anna', id, name, focus: 'Tempo', detail: 'Three blocks.', steps: STEPS })
  expect(made.isError, JSON.stringify(made.content)).toBe(false)
  return made.structuredContent.workout as { id: string; revision: number }
}

async function makeEntry(ai: Awaited<ReturnType<typeof connected>>['ai'], workoutId: string, day = '2026-11-12', id = 'ai-e1') {
  const planned = await ai.tool('schedule_workout', { rider: 'Anna', day, workout_id: workoutId, id })
  expect(planned.isError, JSON.stringify(planned.content)).toBe(false)
  return planned.structuredContent.entry as { id: string; revision: number }
}

async function changes(s: Setup, tokenId: string) {
  const reply = await s.h.as('GET', `/api/access-tokens/${tokenId}/changes`)
  expect(reply.status).toBe(200)
  return reply.body.changes as { id: number; tool: string; rider_id: string; kind: string; action: string; summary: string; state: string }[]
}

describe('update_workout and delete_workout', () => {
  it('changes a workout the AI made, through the same push the app uses, and keeps the AI mark', async () => {
    const s = await setup()
    const { ai, id } = await connected(s)
    const made = await makeWorkout(ai)
    expect(made.revision).toBe(1)
    const changed = await ai.tool('update_workout', { rider: 'Anna', workout_id: 'ai-w1', base_revision: 1, name: 'Tempo blocks v2', steps: OTHER_STEPS })
    expect(changed.isError, JSON.stringify(changed.content)).toBe(false)
    expect(changed.structuredContent).toMatchObject({ changed: true, workout: { id: 'ai-w1', name: 'Tempo blocks v2', revision: 2, made_by: 'ai', focus: 'Tempo' } })
    expect(workoutRow(s, s.anna, 'ai-w1')).toMatchObject({ revision: 2, name: 'Tempo blocks v2', detail: 'Three blocks.', made_by: 'ai', deleted_at: null })
    expect(JSON.parse(workoutRow(s, s.anna, 'ai-w1').document).structure.steps).toHaveLength(2)
    // The rider's devices get it through the changes feed, at the new revision.
    const feed = await s.h.as('GET', `/api/profiles/${s.anna}/changes?after=0&limit=500`)
    expect(feed.body.changes.find((c: any) => c.kind === 'workout' && c.id === 'ai-w1')).toMatchObject({ revision: 2, name: 'Tempo blocks v2', made_by: 'ai' })
    // The AI reads the revision it needs from the tools.
    const read = (await ai.tool('get_workout', { rider: 'Anna', workout_id: 'ai-w1' })).structuredContent.workout
    expect(read).toMatchObject({ revision: 2, made_by: 'ai' })
    expect((await ai.tool('list_workouts', { rider: 'Anna', source: 'mine' })).structuredContent.workouts.find((w: any) => w.id === 'ai-w1')).toMatchObject({ revision: 2, made_by: 'ai' })
    // The log says what changed and the revision it was.
    const calls = await s.h.as('GET', `/api/access-tokens/${id}/calls`)
    expect(calls.body.calls.find((call: any) => call.tool === 'update_workout')).toMatchObject({ outcome: 'ok', rider_id: s.anna, detail: 'Changed workout “Tempo blocks” (revision 1 → 2)' })
    expect(await changes(s, id)).toEqual([{ id: expect.any(Number), at: expect.any(String), tool: 'update_workout', rider_id: s.anna, kind: 'workout', action: 'update', summary: 'Changed workout “Tempo blocks”', state: 'available' }])
  })

  it('changes only what is sent, and changes nothing when nothing differs', async () => {
    const s = await setup()
    const { ai, id } = await connected(s)
    await makeWorkout(ai)
    const renamed = await ai.tool('update_workout', { rider: 'Anna', workout_id: 'ai-w1', base_revision: 1, focus: 'Endurance' })
    expect(workoutRow(s, s.anna, 'ai-w1')).toMatchObject({ name: 'Tempo blocks', focus: 'Endurance', detail: 'Three blocks.', revision: 2 })
    expect(renamed.structuredContent.changed).toBe(true)
    const before = seq(s)
    const same = await ai.tool('update_workout', { rider: 'Anna', workout_id: 'ai-w1', base_revision: 2, focus: 'Endurance', steps: STEPS })
    expect(same.structuredContent).toMatchObject({ changed: false, workout: { revision: 2 } })
    expect(seq(s)).toBe(before)
    expect(await changes(s, id)).toHaveLength(1)
    expect((await ai.tool('update_workout', { rider: 'Anna', workout_id: 'ai-w1', base_revision: 2 })).isError).toBe(true)
  })

  it('refuses steps the app would not ride, and a workout longer than eight hours, without changing anything', async () => {
    const s = await setup()
    const { ai, id } = await connected(s)
    await makeWorkout(ai)
    const bad = await ai.tool('update_workout', { rider: 'Anna', workout_id: 'ai-w1', base_revision: 1, steps: [{ type: 'steady', seconds: 0, target: 1 }] })
    expect(bad.isError).toBe(true)
    const long = await ai.tool('update_workout', { rider: 'Anna', workout_id: 'ai-w1', base_revision: 1, steps: [{ type: 'repeat', times: 50, steps: [{ type: 'steady', seconds: 3600, target: 0.5 }] }] })
    expect(long.isError).toBe(true)
    expect(workoutRow(s, s.anna, 'ai-w1').revision).toBe(1)
    expect(await changes(s, id)).toEqual([])
  })

  it('refuses a stale base_revision and tells the AI to read again; the rider’s edit is not overwritten', async () => {
    const s = await setup()
    const { ai } = await connected(s)
    await makeWorkout(ai)
    const edited = await s.h.as('PUT', `/api/profiles/${s.anna}/workouts/ai-w1`, { base_revision: 1, name: 'Rider’s own name', focus: 'Custom', detail: '', document: workoutDocument(900) })
    expect(edited.status).toBe(200)
    const stale = await ai.tool('update_workout', { rider: 'Anna', workout_id: 'ai-w1', base_revision: 1, name: 'AI name' })
    expect(stale.isError).toBe(true)
    expect(stale.content[0]!.text).toContain('revision 2')
    expect(workoutRow(s, s.anna, 'ai-w1')).toMatchObject({ name: 'Rider’s own name', revision: 2 })
    // A missing base_revision is refused too.
    expect((await ai.tool('update_workout', { rider: 'Anna', workout_id: 'ai-w1', name: 'x' })).isError).toBe(true)
  })

  it('cannot touch a workout the rider made, a library workout or a workout of another rider', async () => {
    const s = await setup()
    const { ai, id } = await connected(s)
    await makeWorkout(ai)
    const library = (await ai.tool('list_workouts', { rider: 'Anna', source: 'library', limit: 1 })).structuredContent.workouts[0].id
    const rows = () => JSON.stringify([workoutRow(s, s.anna, 'own-1'), seq(s)])
    const before = rows()
    // Anna's own workout, made by Anna.
    for (const refused of [
      await ai.tool('update_workout', { rider: 'Anna', workout_id: 'own-1', base_revision: 1, name: 'Hijacked' }),
      await ai.tool('delete_workout', { rider: 'Anna', workout_id: 'own-1', base_revision: 1 }),
      await ai.tool('update_workout', { rider: 'Anna', workout_id: library, base_revision: 1, name: 'Hijacked' }),
      await ai.tool('delete_workout', { rider: 'Anna', workout_id: library, base_revision: 1 }),
      // Anna's AI workout, asked for as Ben's.
      await ai.tool('update_workout', { rider: 'Ben', workout_id: 'ai-w1', base_revision: 1, name: 'Hijacked' }),
      await ai.tool('delete_workout', { rider: 'Ben', workout_id: 'ai-w1', base_revision: 1 }),
    ]) {
      expect(refused.isError).toBe(true)
    }
    expect(rows()).toBe(before)
    expect(workoutRow(s, s.anna, 'ai-w1')).toMatchObject({ revision: 1, name: 'Tempo blocks', deleted_at: null })
    expect(await changes(s, id)).toEqual([])
    // The refusals are in the log as refused.
    const calls = await s.h.as('GET', `/api/access-tokens/${id}/calls`)
    expect(calls.body.calls.filter((call: any) => call.outcome === 'error')).toHaveLength(6)
  })

  it('cannot touch a workout the rider made even when it has the same id as one the AI could make', async () => {
    const s = await setup()
    const { ai } = await connected(s)
    // The AI retrying create_workout on the rider's id is refused, and so is an edit of it.
    expect((await ai.tool('create_workout', { rider: 'Anna', id: 'own-1', name: 'x', steps: STEPS })).isError).toBe(true)
    expect((await ai.tool('update_workout', { rider: 'Anna', workout_id: 'own-1', base_revision: 1, name: 'x' })).isError).toBe(true)
    expect(workoutRow(s, s.anna, 'own-1')).toMatchObject({ name: 'Anna’s intervals', made_by: null, revision: 1 })
  })

  it('deletes a workout the AI made, as a tombstone the rider’s devices get, and says so again if asked twice', async () => {
    const s = await setup()
    const { ai, id } = await connected(s)
    await makeWorkout(ai)
    const gone = await ai.tool('delete_workout', { rider: 'Anna', workout_id: 'ai-w1', base_revision: 1 })
    expect(gone.structuredContent).toMatchObject({ deleted: true, workout_id: 'ai-w1' })
    expect(workoutRow(s, s.anna, 'ai-w1')).toMatchObject({ revision: 2, deleted_at: expect.any(String), made_by: 'ai' })
    const feed = await s.h.as('GET', `/api/profiles/${s.anna}/changes?after=0&limit=500`)
    expect(feed.body.changes.find((c: any) => c.kind === 'workout' && c.id === 'ai-w1').deleted_at).not.toBeNull()
    expect((await ai.tool('get_workout', { rider: 'Anna', workout_id: 'ai-w1' })).isError).toBe(true)
    expect((await ai.tool('delete_workout', { rider: 'Anna', workout_id: 'ai-w1', base_revision: 1 })).structuredContent).toMatchObject({ deleted: false })
    expect((await ai.tool('update_workout', { rider: 'Anna', workout_id: 'ai-w1', base_revision: 2, name: 'x' })).isError).toBe(true)
    const calls = await s.h.as('GET', `/api/access-tokens/${id}/calls`)
    expect(calls.body.calls.map((call: any) => call.detail).filter(Boolean)).toContain('Deleted workout “Tempo blocks” (was revision 1)')
  })

  it('undoes a change in one tap, once, and not after the item changed again', async () => {
    const s = await setup()
    const { ai, id } = await connected(s)
    await makeWorkout(ai)
    await ai.tool('update_workout', { rider: 'Anna', workout_id: 'ai-w1', base_revision: 1, name: 'Tempo blocks v2', detail: 'New', steps: OTHER_STEPS })
    const [change] = await changes(s, id)
    expect(change).toMatchObject({ tool: 'update_workout', state: 'available' })
    const undone = await s.h.as('POST', `/api/access-tokens/${id}/changes/${change!.id}/undo`)
    expect(undone.status).toBe(200)
    expect(undone.body).toEqual({ status: 'ok', restored_id: null })
    expect(workoutRow(s, s.anna, 'ai-w1')).toMatchObject({ revision: 3, name: 'Tempo blocks', detail: 'Three blocks.', made_by: 'ai' })
    expect(JSON.parse(workoutRow(s, s.anna, 'ai-w1').document).structure.steps).toHaveLength(1)
    expect((await changes(s, id))[0]).toMatchObject({ state: 'undone' })
    expect((await s.h.as('POST', `/api/access-tokens/${id}/changes/${change!.id}/undo`)).body).toEqual({ error: { code: 'already_undone' } })

    // A second change, then the rider edits the workout: the AI's change can no longer be undone over their edit.
    await ai.tool('update_workout', { rider: 'Anna', workout_id: 'ai-w1', base_revision: 3, name: 'Again' })
    await s.h.as('PUT', `/api/profiles/${s.anna}/workouts/ai-w1`, { base_revision: 4, name: 'Rider’s version', focus: 'Custom', detail: '', document: workoutDocument(900) })
    const [latest] = await changes(s, id)
    expect(latest).toMatchObject({ state: 'changed' })
    const refused = await s.h.as('POST', `/api/access-tokens/${id}/changes/${latest!.id}/undo`)
    expect(refused.status).toBe(409)
    expect(refused.body).toEqual({ error: { code: 'changed_since' } })
    expect(workoutRow(s, s.anna, 'ai-w1')).toMatchObject({ name: 'Rider’s version', revision: 5 })
  })

  it('undoes a delete as a copy under a new id, marked as made by an AI', async () => {
    const s = await setup()
    const { ai, id } = await connected(s)
    await makeWorkout(ai)
    await ai.tool('delete_workout', { rider: 'Anna', workout_id: 'ai-w1', base_revision: 1 })
    const [change] = await changes(s, id)
    const undone = await s.h.as('POST', `/api/access-tokens/${id}/changes/${change!.id}/undo`)
    expect(undone.status).toBe(200)
    const copy = workoutRow(s, s.anna, undone.body.restored_id)
    expect(copy).toMatchObject({ revision: 1, name: 'Tempo blocks', focus: 'Tempo', detail: 'Three blocks.', made_by: 'ai', deleted_at: null })
    // The removed workout's own id stays removed (a tombstone never changes).
    expect(workoutRow(s, s.anna, 'ai-w1').deleted_at).not.toBeNull()
    expect((await ai.tool('list_workouts', { rider: 'Anna', source: 'mine' })).structuredContent.workouts.map((w: any) => w.id)).toContain(undone.body.restored_id)
  })
})

describe('move_plan_entry and remove_plan_entry', () => {
  it('moves an entry the AI added and keeps the rest of it', async () => {
    const s = await setup()
    const { ai, id } = await connected(s)
    await makeWorkout(ai)
    const entry = await makeEntry(ai, 'ai-w1')
    expect(entry.revision).toBe(1)
    const moved = await ai.tool('move_plan_entry', { rider: 'Anna', entry_id: 'ai-e1', base_revision: 1, day: '2026-11-14' })
    expect(moved.isError, JSON.stringify(moved.content)).toBe(false)
    expect(moved.structuredContent).toMatchObject({ moved: true, entry: { id: 'ai-e1', day: '2026-11-14', revision: 2, made_by: 'ai' } })
    expect(entryRow(s, s.anna, 'ai-e1')).toMatchObject({ day: '2026-11-14', revision: 2, workout_id: 'ai-w1', name: 'Tempo blocks', ride_id: null, made_by: 'ai', deleted_at: null })
    expect((await ai.tool('get_plan', { rider: 'Anna', from: '2026-11-14', to: '2026-11-14' })).structuredContent.entries[0]).toMatchObject({ id: 'ai-e1', revision: 2, made_by: 'ai' })
    const calls = await s.h.as('GET', `/api/access-tokens/${id}/calls`)
    expect(calls.body.calls.find((call: any) => call.tool === 'move_plan_entry')).toMatchObject({ detail: 'Moved “Tempo blocks” from 2026-11-12 to 2026-11-14 (revision 1 → 2)' })
    // The same day again is no change.
    const before = seq(s)
    expect((await ai.tool('move_plan_entry', { rider: 'Anna', entry_id: 'ai-e1', base_revision: 2, day: '2026-11-14' })).structuredContent.moved).toBe(false)
    expect(seq(s)).toBe(before)
  })

  it('refuses a day out of range, a full day, a stale revision and a bad day', async () => {
    const s = await setup()
    const { ai } = await connected(s)
    await makeWorkout(ai)
    await makeEntry(ai, 'ai-w1')
    for (const day of ['2025-01-01', '2028-01-01', 'next tuesday']) {
      expect((await ai.tool('move_plan_entry', { rider: 'Anna', entry_id: 'ai-e1', base_revision: 1, day })).isError).toBe(true)
    }
    for (let n = 0; n < 10; n += 1) {
      await s.h.db.prepare("INSERT INTO plan_entries (profile_id, id, revision, day, workout_source, workout_id, name, focus, detail, document, made_by, created_at, updated_at, seq) VALUES (?, ?, 1, '2026-11-20', 'mine', 'x', 'n', 'f', '', '{}', NULL, 'x', 'x', 0)").run(s.anna, `fill-${n}`)
    }
    expect((await ai.tool('move_plan_entry', { rider: 'Anna', entry_id: 'ai-e1', base_revision: 1, day: '2026-11-20' })).isError).toBe(true)
    expect((await ai.tool('move_plan_entry', { rider: 'Anna', entry_id: 'ai-e1', base_revision: 5, day: '2026-11-15' })).isError).toBe(true)
    expect(entryRow(s, s.anna, 'ai-e1')).toMatchObject({ day: '2026-11-12', revision: 1 })
  })

  it('cannot move or remove an entry the rider added, nor one that was ridden', async () => {
    const s = await setup()
    const { ai, id } = await connected(s)
    await makeWorkout(ai)
    await makeEntry(ai, 'ai-w1')
    // The rider rides the AI's entry: from then on it is history.
    const ridden = entryRow(s, s.anna, 'ai-e1')
    const saved = await s.h.as('PUT', `/api/profiles/${s.anna}/plan-entries/ai-e1`, {
      base_revision: ridden.revision,
      day: ridden.day,
      workout_source: 'mine',
      workout_id: 'ai-w1',
      name: ridden.name,
      focus: ridden.focus,
      detail: ridden.detail,
      document: JSON.parse(ridden.document),
      ride_id: RIDE_TWO,
      deleted: false,
    })
    expect(saved.status).toBe(200)
    const snapshot = JSON.stringify([entryRow(s, s.anna, 'p1'), entryRow(s, s.anna, 'p2'), entryRow(s, s.anna, 'ai-e1')])
    for (const refused of [
      await ai.tool('move_plan_entry', { rider: 'Anna', entry_id: 'p1', base_revision: 1, day: '2026-11-15' }),
      await ai.tool('remove_plan_entry', { rider: 'Anna', entry_id: 'p1', base_revision: 1 }),
      await ai.tool('move_plan_entry', { rider: 'Anna', entry_id: 'p2', base_revision: 1, day: '2026-11-15' }),
      await ai.tool('remove_plan_entry', { rider: 'Anna', entry_id: 'p2', base_revision: 1 }),
      await ai.tool('move_plan_entry', { rider: 'Anna', entry_id: 'ai-e1', base_revision: 2, day: '2026-11-15' }),
      await ai.tool('remove_plan_entry', { rider: 'Anna', entry_id: 'ai-e1', base_revision: 2 }),
      await ai.tool('remove_plan_entry', { rider: 'Ben', entry_id: 'ai-e1', base_revision: 2 }),
    ]) {
      expect(refused.isError).toBe(true)
    }
    expect(JSON.stringify([entryRow(s, s.anna, 'p1'), entryRow(s, s.anna, 'p2'), entryRow(s, s.anna, 'ai-e1')])).toBe(snapshot)
    expect(await changes(s, id)).toEqual([])
  })

  it('removes an entry the AI added, and says so again if asked twice', async () => {
    const s = await setup()
    const { ai, id } = await connected(s)
    await makeWorkout(ai)
    await makeEntry(ai, 'ai-w1')
    const removed = await ai.tool('remove_plan_entry', { rider: 'Anna', entry_id: 'ai-e1', base_revision: 1 })
    expect(removed.structuredContent).toMatchObject({ removed: true, entry_id: 'ai-e1' })
    expect(entryRow(s, s.anna, 'ai-e1')).toMatchObject({ revision: 2, deleted_at: expect.any(String), made_by: 'ai' })
    expect((await ai.tool('get_plan', { rider: 'Anna', from: '2026-11-12', to: '2026-11-12' })).structuredContent.entries).toEqual([])
    expect((await ai.tool('remove_plan_entry', { rider: 'Anna', entry_id: 'ai-e1', base_revision: 1 })).structuredContent).toMatchObject({ removed: false })
    expect((await ai.tool('move_plan_entry', { rider: 'Anna', entry_id: 'ai-e1', base_revision: 2, day: '2026-11-14' })).isError).toBe(true)
    const calls = await s.h.as('GET', `/api/access-tokens/${id}/calls`)
    expect(calls.body.calls.map((call: any) => call.detail).filter(Boolean)).toContain('Removed “Tempo blocks” on 2026-11-12 (was revision 1)')
  })

  it('undoes a move to the old day, and a removal as a new entry on the same day', async () => {
    const s = await setup()
    const { ai, id } = await connected(s)
    await makeWorkout(ai)
    await makeEntry(ai, 'ai-w1')
    await ai.tool('move_plan_entry', { rider: 'Anna', entry_id: 'ai-e1', base_revision: 1, day: '2026-11-14' })
    const [move] = await changes(s, id)
    expect((await s.h.as('POST', `/api/access-tokens/${id}/changes/${move!.id}/undo`)).status).toBe(200)
    expect(entryRow(s, s.anna, 'ai-e1')).toMatchObject({ day: '2026-11-12', revision: 3, made_by: 'ai', deleted_at: null })

    await ai.tool('remove_plan_entry', { rider: 'Anna', entry_id: 'ai-e1', base_revision: 3 })
    const [removal] = await changes(s, id)
    const undone = await s.h.as('POST', `/api/access-tokens/${id}/changes/${removal!.id}/undo`)
    expect(undone.status).toBe(200)
    expect(entryRow(s, s.anna, undone.body.restored_id)).toMatchObject({ day: '2026-11-12', revision: 1, workout_id: 'ai-w1', name: 'Tempo blocks', made_by: 'ai', ride_id: null, deleted_at: null })
    expect(entryRow(s, s.anna, 'ai-e1').deleted_at).not.toBeNull()
  })

  it('will not undo a move over a change the rider made since', async () => {
    const s = await setup()
    const { ai, id } = await connected(s)
    await makeWorkout(ai)
    await makeEntry(ai, 'ai-w1')
    await ai.tool('move_plan_entry', { rider: 'Anna', entry_id: 'ai-e1', base_revision: 1, day: '2026-11-14' })
    const row = entryRow(s, s.anna, 'ai-e1')
    await s.h.as('PUT', `/api/profiles/${s.anna}/plan-entries/ai-e1`, {
      base_revision: row.revision,
      day: '2026-11-16',
      workout_source: 'mine',
      workout_id: 'ai-w1',
      name: row.name,
      focus: row.focus,
      detail: row.detail,
      document: JSON.parse(row.document),
      ride_id: null,
      deleted: false,
    })
    const [move] = await changes(s, id)
    expect(move).toMatchObject({ state: 'changed' })
    expect((await s.h.as('POST', `/api/access-tokens/${id}/changes/${move!.id}/undo`)).body).toEqual({ error: { code: 'changed_since' } })
    expect(entryRow(s, s.anna, 'ai-e1')).toMatchObject({ day: '2026-11-16', revision: 3 })
  })
})

describe('move_plan_entries and remove_plan_entries: many entries in one call', () => {
  /** The day `index` days after 2026-11-10. */
  const dayAt = (index: number): string => new Date(Date.UTC(2026, 10, 10 + index)).toISOString().slice(0, 10)
  const fifty = (prefix: string) => Array.from({ length: 50 }, (_, index) => ({ day: dayAt(index), workout_id: 'ai-w1', id: `${prefix}-${index}` }))
  const liveAiEntries = (s: Setup): number => (s.h.db.prepare("SELECT COUNT(*) AS n FROM plan_entries WHERE profile_id = ? AND made_by = 'ai' AND deleted_at IS NULL").get(s.anna) as { n: number }).n

  it('reworks a plan of 50 entries in four calls: read, remove, add', async () => {
    const s = await setup()
    const { ai, id } = await connected(s)
    await makeWorkout(ai)
    const added = await ai.tool('plan_week', { rider: 'Anna', entries: fifty('a') })
    expect(added.isError, JSON.stringify(added.content)).toBe(false)
    expect(added.structuredContent.added).toBe(50)

    const plan = (await ai.tool('get_plan', { rider: 'Anna', from: dayAt(0), to: dayAt(49) })).structuredContent
    expect(plan.more_entries_exist).toBe(false)
    const mine = plan.entries.filter((entry: any) => entry.made_by === 'ai')
    expect(mine).toHaveLength(50)
    expect(mine[0]).toMatchObject({ id: 'a-0', day: dayAt(0), revision: 1, workout_id: 'ai-w1', workout_source: 'mine' })

    const removed = await ai.tool('remove_plan_entries', { rider: 'Anna', entries: mine.map((entry: any) => ({ entry_id: entry.id, base_revision: entry.revision })) })
    expect(removed.isError, JSON.stringify(removed.content)).toBe(false)
    expect(removed.structuredContent).toMatchObject({ removed: 50 })
    expect(removed.structuredContent.entries).toHaveLength(50)
    expect(removed.structuredContent.entries.every((entry: any) => entry.removed === true)).toBe(true)
    expect(liveAiEntries(s)).toBe(0)
    // Each removal is logged on its own, so the rider can undo any of them.
    const logged = await changes(s, id)
    expect(logged).toHaveLength(50)
    expect(logged.every((change) => change.tool === 'remove_plan_entries' && change.action === 'remove' && change.state === 'available')).toBe(true)
    const calls = await s.h.as('GET', `/api/access-tokens/${id}/calls`)
    expect(calls.body.calls.find((call: any) => call.tool === 'remove_plan_entries').detail).toBe(
      `Removed 50 plan entries: “Tempo blocks” on ${dayAt(0)}, “Tempo blocks” on ${dayAt(1)}, “Tempo blocks” on ${dayAt(2)} and 47 more`,
    )
    // The same call again finds them removed and changes nothing.
    const again = await ai.tool('remove_plan_entries', { rider: 'Anna', entries: mine.map((entry: any) => ({ entry_id: entry.id, base_revision: entry.revision })) })
    expect(again.structuredContent).toMatchObject({ removed: 0 })
    expect(await changes(s, id)).toHaveLength(50)

    const back = await ai.tool('plan_week', { rider: 'Anna', entries: fifty('b') })
    expect(back.isError, JSON.stringify(back.content)).toBe(false)
    expect(back.structuredContent.added).toBe(50)
    expect(liveAiEntries(s)).toBe(50)
    expect(entryRow(s, s.anna, 'b-49')).toMatchObject({ day: dayAt(49), made_by: 'ai', revision: 1, deleted_at: null })
  })

  it('removes all or none: one entry that is not the AI’s to remove, and nothing is removed', async () => {
    const s = await setup()
    const { ai, id } = await connected(s)
    await makeWorkout(ai)
    await ai.tool('plan_week', { rider: 'Anna', entries: fifty('a').slice(0, 3) })
    const good = [0, 1, 2].map((index) => ({ entry_id: `a-${index}`, base_revision: 1 }))
    const snapshot = () => JSON.stringify(s.h.db.prepare('SELECT * FROM plan_entries ORDER BY id').all())
    const before = snapshot()
    const head = seq(s)
    for (const [bad, message] of [
      [{ entry_id: 'p1', base_revision: 1 }, /entries\[3\]: This plan entry is not one an AI made.*Nothing was removed\./u],
      [{ entry_id: 'p2', base_revision: 1 }, /entries\[3\]: This plan entry is not one an AI made.*Nothing was removed\./u],
      [{ entry_id: 'missing', base_revision: 1 }, /entries\[3\]: No such plan entry.*Nothing was removed\./u],
      [{ entry_id: 'a-0', base_revision: 1 }, /entries\[3\]: this entry_id is in the list twice\. Nothing was removed\./u],
      [{ entry_id: 'a-3' }, /entries\[3\]: No such plan entry.*Nothing was removed\./u],
      [5, /entries\[3\]: it must be an object.*Nothing was removed\./u],
    ] as const) {
      const refused = await ai.tool('remove_plan_entries', { rider: 'Anna', entries: [...good, bad] })
      expect(refused.isError).toBe(true)
      expect(refused.content[0]!.text).toMatch(message)
    }
    // A revision that is not the one the entry has, in the middle of the list.
    const stale = await ai.tool('remove_plan_entries', { rider: 'Anna', entries: [good[0], { entry_id: 'a-1', base_revision: 4 }, good[2]] })
    expect(stale.content[0]!.text).toMatch(/entries\[1\]: The plan entry is at revision 1 now, not 4.*Nothing was removed\./u)
    // Another rider's token-wide reach does not help: the entries are Anna's.
    expect((await ai.tool('remove_plan_entries', { rider: 'Ben', entries: good })).isError).toBe(true)
    expect((await ai.tool('remove_plan_entries', { rider: 'Anna', entries: [] })).isError).toBe(true)
    expect((await ai.tool('remove_plan_entries', { rider: 'Anna', entries: Array.from({ length: 51 }, (_, index) => ({ entry_id: `x-${index}`, base_revision: 1 })) })).content[0]!.text).toMatch(/at most 50/u)
    expect(snapshot()).toBe(before)
    expect(seq(s)).toBe(head)
    expect(await changes(s, id)).toEqual([])
  })

  it('moves all or none, under the rules of move_plan_entry, and each move can be undone', async () => {
    const s = await setup()
    const { ai, id } = await connected(s)
    await makeWorkout(ai)
    await ai.tool('plan_week', { rider: 'Anna', entries: fifty('a').slice(0, 3) })
    const snapshot = () => JSON.stringify(s.h.db.prepare('SELECT * FROM plan_entries ORDER BY id').all())
    const before = snapshot()
    const head = seq(s)
    const first = { entry_id: 'a-0', base_revision: 1, day: dayAt(20) }
    for (const [bad, message] of [
      [{ entry_id: 'p1', base_revision: 1, day: dayAt(21) }, /entries\[1\]: This plan entry is not one an AI made.*Nothing was moved\./u],
      [{ entry_id: 'p2', base_revision: 1, day: dayAt(21) }, /entries\[1\]: This plan entry is not one an AI made.*Nothing was moved\./u],
      [{ entry_id: 'a-1', base_revision: 2, day: dayAt(21) }, /entries\[1\]: The plan entry is at revision 1 now, not 2.*Nothing was moved\./u],
      [{ entry_id: 'a-1', base_revision: 1, day: '2028-01-01' }, /entries\[1\]: day must be from.*Nothing was moved\./u],
      [{ entry_id: 'a-0', base_revision: 2, day: dayAt(21) }, /entries\[1\]: this entry_id is in the list twice\. Nothing was moved\./u],
    ] as const) {
      const refused = await ai.tool('move_plan_entries', { rider: 'Anna', entries: [first, bad] })
      expect(refused.isError).toBe(true)
      expect(refused.content[0]!.text).toMatch(message)
    }
    expect(snapshot()).toBe(before)
    expect(seq(s)).toBe(head)
    expect(await changes(s, id)).toEqual([])

    // An entry that is on its day already is listed and left alone.
    const moved = await ai.tool('move_plan_entries', { rider: 'Anna', entries: [first, { entry_id: 'a-1', base_revision: 1, day: dayAt(21) }, { entry_id: 'a-2', base_revision: 1, day: dayAt(2) }] })
    expect(moved.isError, JSON.stringify(moved.content)).toBe(false)
    expect(moved.structuredContent).toMatchObject({
      moved: 2,
      entries: [
        { id: 'a-0', day: dayAt(20), revision: 2, made_by: 'ai', moved: true },
        { id: 'a-1', day: dayAt(21), revision: 2, made_by: 'ai', moved: true },
        { id: 'a-2', day: dayAt(2), revision: 1, made_by: 'ai', moved: false },
      ],
    })
    expect(entryRow(s, s.anna, 'a-0')).toMatchObject({ day: dayAt(20), revision: 2, made_by: 'ai' })
    const logged = await changes(s, id)
    expect(logged.map((change) => [change.tool, change.action, change.state])).toEqual([
      ['move_plan_entries', 'move', 'available'],
      ['move_plan_entries', 'move', 'available'],
    ])
    const undone = await s.h.as('POST', `/api/access-tokens/${id}/changes/${logged[1]!.id}/undo`)
    expect(undone.status, JSON.stringify(undone.body)).toBe(200)
    expect(entryRow(s, s.anna, 'a-0')).toMatchObject({ day: dayAt(0), revision: 3 })
  })
})

describe('update_collection and delete_collection', () => {
  async function makeCollection(ai: Awaited<ReturnType<typeof connected>>['ai']) {
    await makeWorkout(ai)
    const made = await ai.tool('create_collection', { rider: 'Anna', id: 'ai-c1', name: 'Base block', description: 'Easy.', goal: 'raise_ftp', workouts: [{ workout_id: 'ai-w1' }, { workout_id: 'own-1' }] })
    expect(made.isError, JSON.stringify(made.content)).toBe(false)
    return made.structuredContent.collection as { id: string; revision: number; workout_count: number }
  }

  it('renames and re-describes a collection the AI made, replaces its workouts, and keeps the AI mark', async () => {
    const s = await setup()
    const { ai, id } = await connected(s)
    const made = await makeCollection(ai)
    expect(made.revision).toBe(1)
    const renamed = await ai.tool('update_collection', { rider: 'Anna', collection_id: 'ai-c1', base_revision: 1, name: 'Base block 2', description: 'Easier.', goal: '' })
    expect(renamed.isError, JSON.stringify(renamed.content)).toBe(false)
    expect(renamed.structuredContent).toMatchObject({ changed: true, collection: { id: 'ai-c1', name: 'Base block 2', description: 'Easier.', goal: null, revision: 2, workout_count: 2, made_by: 'ai' } })
    expect(collectionRow(s, s.anna, 'ai-c1')).toMatchObject({ name: 'Base block 2', goal: null, revision: 2, made_by: 'ai', deleted_at: null })
    const replaced = await ai.tool('update_collection', { rider: 'Anna', collection_id: 'ai-c1', base_revision: 2, workouts: [{ workout_id: 'own-1' }, { workout_id: 'ai-w1' }, { workout_id: 'ai-w1' }] })
    expect(replaced.structuredContent.collection).toMatchObject({ workout_count: 3, revision: 3 })
    expect(replaced.structuredContent.collection.workouts.map((w: any) => w.workout_id)).toEqual(['own-1', 'ai-w1', 'ai-w1'])
    expect((await ai.tool('list_collections', { rider: 'Anna' })).structuredContent.collections[0]).toMatchObject({ id: 'ai-c1', revision: 3, made_by: 'ai' })
    const feed = await s.h.as('GET', `/api/profiles/${s.anna}/changes?after=0&limit=500`)
    expect(feed.body.changes.find((c: any) => c.kind === 'collection' && c.id === 'ai-c1')).toMatchObject({ revision: 3, made_by: 'ai', name: 'Base block 2' })
    const calls = await s.h.as('GET', `/api/access-tokens/${id}/calls`)
    expect(calls.body.calls.map((call: any) => call.detail).filter(Boolean)).toContain('Changed collection “Base block” (revision 1 → 2)')
  })

  it('refuses an unknown workout, a bad goal and a stale revision, and changes nothing when nothing differs', async () => {
    const s = await setup()
    const { ai } = await connected(s)
    await makeCollection(ai)
    expect((await ai.tool('update_collection', { rider: 'Anna', collection_id: 'ai-c1', base_revision: 1, workouts: [{ workout_id: 'nope' }] })).isError).toBe(true)
    expect((await ai.tool('update_collection', { rider: 'Anna', collection_id: 'ai-c1', base_revision: 1, goal: 'win_everything' })).isError).toBe(true)
    expect((await ai.tool('update_collection', { rider: 'Anna', collection_id: 'ai-c1', base_revision: 4, name: 'x' })).isError).toBe(true)
    const before = seq(s)
    expect((await ai.tool('update_collection', { rider: 'Anna', collection_id: 'ai-c1', base_revision: 1, name: 'Base block' })).structuredContent.changed).toBe(false)
    expect(seq(s)).toBe(before)
    expect(collectionRow(s, s.anna, 'ai-c1').revision).toBe(1)
  })

  it('cannot touch a collection the rider made', async () => {
    const s = await setup()
    const { ai, id } = await connected(s)
    await makeWorkout(ai)
    const own = await s.h.as('PUT', `/api/profiles/${s.anna}/collections/rider-c1`, {
      base_revision: 0,
      name: 'Rider’s block',
      goal: null,
      document: { schemaVersion: 1, about: 'Mine', items: [] },
    })
    expect(own.status).toBe(200)
    const before = JSON.stringify(collectionRow(s, s.anna, 'rider-c1'))
    for (const refused of [
      await ai.tool('update_collection', { rider: 'Anna', collection_id: 'rider-c1', base_revision: 1, name: 'Hijacked' }),
      await ai.tool('delete_collection', { rider: 'Anna', collection_id: 'rider-c1', base_revision: 1 }),
      await ai.tool('delete_collection', { rider: 'Anna', collection_id: 'a-premade-one', base_revision: 1 }),
    ]) {
      expect(refused.isError).toBe(true)
    }
    expect(JSON.stringify(collectionRow(s, s.anna, 'rider-c1'))).toBe(before)
    expect(await changes(s, id)).toEqual([])
  })

  it('deletes a collection the AI made and undoes it as a copy; undoes an update in place', async () => {
    const s = await setup()
    const { ai, id } = await connected(s)
    await makeCollection(ai)
    await ai.tool('update_collection', { rider: 'Anna', collection_id: 'ai-c1', base_revision: 1, name: 'Renamed' })
    const [update] = await changes(s, id)
    expect((await s.h.as('POST', `/api/access-tokens/${id}/changes/${update!.id}/undo`)).status).toBe(200)
    expect(collectionRow(s, s.anna, 'ai-c1')).toMatchObject({ name: 'Base block', revision: 3, made_by: 'ai' })

    const gone = await ai.tool('delete_collection', { rider: 'Anna', collection_id: 'ai-c1', base_revision: 3 })
    expect(gone.structuredContent).toMatchObject({ deleted: true })
    expect(collectionRow(s, s.anna, 'ai-c1').deleted_at).not.toBeNull()
    expect((await ai.tool('delete_collection', { rider: 'Anna', collection_id: 'ai-c1', base_revision: 3 })).structuredContent.deleted).toBe(false)
    const [removal] = await changes(s, id)
    const undone = await s.h.as('POST', `/api/access-tokens/${id}/changes/${removal!.id}/undo`)
    expect(undone.status).toBe(200)
    expect(collectionRow(s, s.anna, undone.body.restored_id)).toMatchObject({ name: 'Base block', goal: 'raise_ftp', revision: 1, made_by: 'ai', deleted_at: null })
    expect(JSON.parse(collectionRow(s, s.anna, undone.body.restored_id).document).items).toHaveLength(2)
  })
})

describe('the changes by AI list and undo', () => {
  it('is for the signed-in household only, and each token has its own', async () => {
    const s = await setup()
    const first = await connected(s, 'First')
    const second = await connected(s, 'Second')
    await makeWorkout(first.ai)
    await first.ai.tool('update_workout', { rider: 'Anna', workout_id: 'ai-w1', base_revision: 1, name: 'Changed' })
    const [change] = await changes(s, first.id)
    expect(await changes(s, second.id)).toEqual([])
    // Another token's change is not found under this one.
    expect((await s.h.as('POST', `/api/access-tokens/${second.id}/changes/${change!.id}/undo`)).status).toBe(404)
    expect((await s.h.as('GET', '/api/access-tokens/nope/changes')).status).toBe(404)
    expect((await s.h.as('POST', `/api/access-tokens/${first.id}/changes/abc/undo`)).status).toBe(400)
    // No cookie, no list and no undo; the token itself opens nothing of this API.
    expect((await s.h.call('GET', `/api/access-tokens/${first.id}/changes`)).status).toBe(401)
    expect((await s.h.call('POST', `/api/access-tokens/${first.id}/changes/${change!.id}/undo`)).status).toBe(401)
    expect(workoutRow(s, s.anna, 'ai-w1').name).toBe('Changed')
  })

  it('lists the newest first with the rider and what happened, and goes with the token when it is revoked', async () => {
    const s = await setup()
    const { ai, id } = await connected(s)
    await makeWorkout(ai)
    await makeEntry(ai, 'ai-w1')
    await ai.tool('update_workout', { rider: 'Anna', workout_id: 'ai-w1', base_revision: 1, name: 'Two' })
    await ai.tool('move_plan_entry', { rider: 'Anna', entry_id: 'ai-e1', base_revision: 1, day: '2026-11-13' })
    await ai.tool('remove_plan_entry', { rider: 'Anna', entry_id: 'ai-e1', base_revision: 2 })
    expect((await changes(s, id)).map((change) => [change.tool, change.kind, change.action, change.rider_id, change.state])).toEqual([
      ['remove_plan_entry', 'plan_entry', 'remove', s.anna, 'available'],
      ['move_plan_entry', 'plan_entry', 'move', s.anna, 'changed'],
      ['update_workout', 'workout', 'update', s.anna, 'available'],
    ])
    await s.h.as('DELETE', `/api/access-tokens/${id}`)
    expect(s.h.db.prepare('SELECT COUNT(*) AS n FROM ai_changes').get()).toEqual({ n: 0 })
  })

  it('forgets changes older than 180 days with the rest of the log', async () => {
    const s = await setup()
    const { ai, id } = await connected(s)
    await makeWorkout(ai)
    await ai.tool('update_workout', { rider: 'Anna', workout_id: 'ai-w1', base_revision: 1, name: 'Two' })
    expect(await changes(s, id)).toHaveLength(1)
    s.h.clock.advance(181 * 24 * 60 * 60 * 1000)
    expect(await changes(s, id)).toEqual([])
  })
})
