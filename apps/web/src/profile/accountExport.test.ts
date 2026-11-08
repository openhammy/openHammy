import { beforeEach, describe, expect, it } from 'vitest'
import { type ProfileDetails, type Rider, emptyDetails, withAge } from '@openhammy/domain'
import { ProfileBackendError } from './backend'
import { buildAccountExport, exportFileName } from './accountExport'
import { FakeProfileBackend } from './fakeProfileBackend'
import { packSamples } from './samples'

const account = 'household-1'
const anna: Rider = { id: 'rider-a', slot: 1, name: 'Anna' }
const ben: Rider = { id: 'rider-b', slot: 2, name: 'Ben' }

let backend: FakeProfileBackend

const samples = { version: 1, count: 2, t: [1, 2], power: [200, 210], heartRate: [120, 125] }

async function seedRide(profile: string, id: string, startedAt: string): Promise<void> {
  const { object } = await packSamples(samples)
  backend.objects.set(`path/${id}`, object)
  const rows = backend.tables.get(`rides:${profile}`) ?? []
  rows.push({
    profile_id: profile,
    id,
    started_at: startedAt,
    summary: { normalizedPower: 205, averageHeartRate: 122, maximumHeartRate: 125 },
    events: [],
    samples_path: `path/${id}`,
    sync_tx: '1',
  })
  backend.tables.set(`rides:${profile}`, rows)
}

async function run(riders: Rider[]): Promise<Record<string, unknown>> {
  const blob = await buildAccountExport({
    backend,
    account: { id: account },
    riders,
    now: new Date('2026-10-30T10:00:00Z'),
  })
  return JSON.parse(await blob.text()) as Record<string, unknown>
}

beforeEach(() => {
  backend = new FakeProfileBackend()
})

describe('the export', () => {
  it('holds every rider’s details, FTP, workouts, plan and rides with their samples', async () => {
    const details: ProfileDetails = {
      ...withAge(emptyDetails, 41),
      heartRateConsent: { isGranted: true, answeredAt: '2026-09-01T00:00:00.000000Z', erasedThrough: null },
    }
    backend.rows.set('rider-a', { revision: 2, details })
    backend.ftp.set('rider-a', [
      { id: 'f2', date: '2026-06-01T00:00:00.000000Z', watts: 260 },
      { id: 'f1', date: '2026-01-01T00:00:00.000000Z', watts: 240 },
    ])
    backend.tables.set('workouts:rider-a', [{ profile_id: 'rider-a', id: 'w1', name: 'Sweet spot', document: { steps: [] }, sync_tx: '9' }])
    backend.tables.set('plan_entries:rider-a', [{ profile_id: 'rider-a', id: 'p1', day: '2026-11-02', name: 'Sweet spot' }])
    await seedRide('rider-a', 'ride-1', '2026-10-01T08:00:00+00:00')

    const file = await run([anna, ben])
    expect(file).toMatchObject({ format: 'openhammy-export', version: 1, exportedAt: '2026-10-30T10:00:00.000Z', account: { id: account } })
    const [first, second] = file['riders'] as Record<string, unknown>[]
    expect(first).toMatchObject({ id: 'rider-a', slot: 1, name: 'Anna' })
    expect((first?.['details'] as Record<string, unknown>)['age']).toBe(41)
    expect(first?.['ftpEntries']).toEqual([
      { id: 'f1', date: '2026-01-01T00:00:00.000000Z', watts: 240 },
      { id: 'f2', date: '2026-06-01T00:00:00.000000Z', watts: 260 },
    ])
    // The server's own bookkeeping is left out.
    expect(first?.['workouts']).toEqual([{ id: 'w1', name: 'Sweet spot', document: { steps: [] } }])
    expect(first?.['planEntries']).toEqual([{ id: 'p1', day: '2026-11-02', name: 'Sweet spot' }])
    const rides = first?.['rides'] as Record<string, unknown>[]
    expect(rides).toHaveLength(1)
    expect(rides[0]).not.toHaveProperty('sync_tx')
    expect(rides[0]?.['samples']).toEqual(samples)
    expect(second).toMatchObject({ id: 'rider-b', details: null, ftpEntries: [], workouts: [], planEntries: [], rides: [] })
  })

  it('leaves heart rate out for a rider who never said yes, in the samples and in the summary', async () => {
    await seedRide('rider-a', 'ride-1', '2026-10-01T08:00:00+00:00')
    const [rider] = (await run([anna]))['riders'] as { rides: { samples: Record<string, unknown>; summary: Record<string, unknown> }[] }[]
    expect(rider?.rides[0]?.samples).toEqual({ version: 1, count: 2, t: [1, 2], power: [200, 210] })
    expect(rider?.rides[0]?.summary).toEqual({ normalizedPower: 205 })
  })

  it('keeps heart rate only for rides after a deletion boundary', async () => {
    backend.rows.set('rider-a', {
      revision: 1,
      details: { ...emptyDetails, heartRateConsent: { isGranted: true, answeredAt: '2026-10-10T00:00:00.000000Z', erasedThrough: '2026-10-05T00:00:00.000000Z' } },
    })
    await seedRide('rider-a', 'before', '2026-10-01T08:00:00+00:00')
    await seedRide('rider-a', 'after', '2026-10-20T08:00:00+00:00')
    const [rider] = (await run([anna]))['riders'] as { rides: { id: string; samples: Record<string, unknown> }[] }[]
    expect(rider?.rides.find((ride) => ride.id === 'before')?.samples).not.toHaveProperty('heartRate')
    expect(rider?.rides.find((ride) => ride.id === 'after')?.samples).toHaveProperty('heartRate')
  })

  it('pages through more rows than one page holds', async () => {
    backend.tables.set(
      'workouts:rider-a',
      Array.from({ length: 450 }, (_, index) => ({ profile_id: 'rider-a', id: `w${index}`, name: `W${index}` })),
    )
    const [rider] = (await run([anna]))['riders'] as { workouts: unknown[] }[]
    expect(rider?.workouts).toHaveLength(450)
  })

  it('fails rather than hand over a file with a ride missing', async () => {
    await seedRide('rider-a', 'ride-1', '2026-10-01T08:00:00+00:00')
    backend.objects.delete('path/ride-1')
    await expect(run([anna])).rejects.toBeInstanceOf(ProfileBackendError)
  })

  it('names the file by day', () => {
    expect(exportFileName(new Date('2026-10-30T23:59:00Z'))).toBe('openhammy-export-2026-10-30.json')
  })
})
