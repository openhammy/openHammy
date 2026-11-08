import { gunzipSync } from 'node:zlib'
import { beforeEach, describe, expect, it } from 'vitest'
import { emptyDetails, withAge } from '@openhammy/domain'
import { ProfileBackendError } from './backend'
import { FakeProfileBackend } from './fakeProfileBackend'
import { ErasureIncomplete, eraseRideHeartRates } from './heartRateErasure'
import { ProfileStore } from './profileStore'
import { hasHeartRate, readSamples } from './samples'

const account = 'household-1'
const profile = 'rider-a'
let clock = new Date('2026-10-30T10:00:00.000Z')

let backend: FakeProfileBackend
let store: ProfileStore

const samples = (withHeartRate: boolean) => ({
  version: 1,
  count: 3,
  t: [1, 2, 3],
  power: [200, 210, 220],
  ...(withHeartRate ? { heartRate: [120, 121, 122] } : {}),
})

async function ride(id: string, startedAt: string, withHeartRate = true): Promise<void> {
  await backend.addRide(account, profile, {
    id,
    startedAt,
    samples: samples(withHeartRate),
    summary: { averageHeartRate: withHeartRate ? 121 : undefined, maximumHeartRate: withHeartRate ? 122 : undefined, normalizedPower: 210 },
  })
}

beforeEach(() => {
  clock = new Date('2026-10-30T10:00:00.000Z')
  backend = new FakeProfileBackend()
  store = new ProfileStore({ backend, accountId: account, profileId: profile, newId: () => 'id', now: () => clock })
})

describe('the heart rate switch', () => {
  it('turns on with a yes that is dated now and carries no deletion', async () => {
    await store.load()
    expect(await store.answerHeartRate(true)).toBe(true)
    const consent = backend.rows.get(profile)?.details.heartRateConsent
    expect(consent).toEqual({ isGranted: true, answeredAt: '2026-10-30T10:00:00.000000Z', erasedThrough: null })
    expect(backend.calls.filter((call) => call.startsWith('ridesToStrip'))).toEqual([])
  })

  it('turning it off records the boundary and deletes heart rate from the saved rides, in the account', async () => {
    await ride('r1', '2026-10-01T08:00:00.000000Z')
    await ride('r2', '2026-10-20T08:00:00.000000Z')
    await ride('r3', '2026-10-30T09:59:00.000000Z', false)
    await store.load()
    await store.answerHeartRate(true)
    clock = new Date('2026-10-30T11:00:00.000Z')
    expect(await store.answerHeartRate(false)).toBe(true)

    const consent = backend.rows.get(profile)?.details.heartRateConsent
    expect(consent).toEqual({ isGranted: false, answeredAt: '2026-10-30T11:00:00.000000Z', erasedThrough: '2026-10-30T11:00:00.000000Z' })
    for (const id of ['r1', 'r2']) {
      const stored = backend.rides.get(profile)?.find((item) => item.id === id)
      expect(stored?.erasedAt).not.toBeNull()
      expect(stored?.summary).toEqual({ normalizedPower: 210 })
      expect(hasHeartRate(stored?.samples ?? { version: 1, count: 0, t: [] })).toBe(false)
    }
    // The ride without heart rate was looked at and left as it was.
    expect(backend.rides.get(profile)?.find((item) => item.id === 'r3')?.erasedAt).toBeNull()
    expect(store.getState().notice).toBe('Heart rate was deleted from 2 rides.')
    expect(store.getState().erasing).toBeNull()
  })

  it('stores each stripped ride as a new object named by its hash, in the rider’s own folder, and keeps the other columns', async () => {
    await ride('r1', '2026-10-01T08:00:00.000000Z')
    await store.load()
    await store.answerHeartRate(true)
    await store.answerHeartRate(false)
    const uploads = backend.calls.filter((call) => call.startsWith('uploadSamples '))
    expect(uploads).toHaveLength(1)
    const path = uploads[0]?.replace('uploadSamples ', '') ?? ''
    expect(path).toMatch(/^household-1\/rider-a\/r1-[0-9a-f]{64}\.json\.gz$/u)
    const document = JSON.parse(gunzipSync(backend.objects.get(path) ?? new Uint8Array()).toString('utf8')) as Record<string, unknown>
    expect(document).toEqual({ version: 1, count: 3, t: [1, 2, 3], power: [200, 210, 220] })
  })

  it('does not touch rides that started after the boundary', async () => {
    await ride('late', '2026-10-31T08:00:00.000000Z')
    await store.load()
    await store.answerHeartRate(true)
    await store.answerHeartRate(false)
    expect(backend.rides.get(profile)?.[0]?.erasedAt).toBeNull()
    expect(backend.rides.get(profile)?.[0]?.samples?.heartRate).toEqual([120, 121, 122])
  })

  it('records the boundary even when some rides fail, and carries on when the rider runs it again', async () => {
    await ride('r1', '2026-10-01T08:00:00.000000Z')
    await ride('r2', '2026-10-02T08:00:00.000000Z')
    await ride('r3', '2026-10-03T08:00:00.000000Z')
    await store.load()
    await store.answerHeartRate(true)
    backend.failEraseOf = 'r2'
    expect(await store.answerHeartRate(false)).toBe(false)
    expect(store.getState().error).toMatch(/couldn't be removed from 1 ride yet/u)
    expect(backend.rows.get(profile)?.details.heartRateConsent?.erasedThrough).not.toBeNull()
    expect(backend.rides.get(profile)?.map((item) => item.erasedAt !== null)).toEqual([true, false, true])

    expect(await store.deleteHeartRate()).toBe(true)
    expect(backend.rides.get(profile)?.every((item) => item.erasedAt !== null)).toBe(true)
    // Only the ride that was missed is read again.
    expect(backend.calls.filter((call) => call === 'eraseRideHeartRate r1')).toHaveLength(1)
  })

  it('deleting from past rides while saving is off moves the boundary to now and never back', async () => {
    await ride('old', '2026-10-01T08:00:00.000000Z')
    await store.load()
    await store.answerHeartRate(false)
    expect(backend.rows.get(profile)?.details.heartRateConsent).toEqual({
      isGranted: false,
      answeredAt: '2026-10-30T10:00:00.000000Z',
      erasedThrough: null,
    })
    clock = new Date('2026-10-30T12:00:00.000Z')
    expect(await store.deleteHeartRate()).toBe(true)
    expect(backend.rows.get(profile)?.details.heartRateConsent?.erasedThrough).toBe('2026-10-30T12:00:00.000000Z')
    expect(backend.rides.get(profile)?.[0]?.erasedAt).not.toBeNull()
    // An older clock cannot pull the boundary back.
    clock = new Date('2026-10-30T08:00:00.000Z')
    await store.deleteHeartRate()
    expect(backend.rows.get(profile)?.details.heartRateConsent?.erasedThrough).toBe('2026-10-30T12:00:00.000000Z')
  })

  it('allowing again keeps the earlier deletion boundary', async () => {
    await store.load()
    await store.answerHeartRate(true)
    clock = new Date('2026-10-30T11:00:00.000Z')
    await store.answerHeartRate(false)
    clock = new Date('2026-10-30T12:00:00.000Z')
    await store.answerHeartRate(true)
    expect(backend.rows.get(profile)?.details.heartRateConsent).toEqual({
      isGranted: true,
      answeredAt: '2026-10-30T12:00:00.000000Z',
      erasedThrough: '2026-10-30T11:00:00.000000Z',
    })
  })

  it('merges with another device’s answer: the later answer wins, and a deletion there is kept', async () => {
    await store.load()
    clock = new Date('2026-10-30T10:30:00.000Z')
    backend.beforePush = () => {
      backend.beforePush = null
      // A phone, a moment earlier, turned it off and deleted.
      backend.writeElsewhere(profile, {
        ...withAge(emptyDetails, 30),
        heartRateConsent: { isGranted: false, answeredAt: '2026-10-30T10:10:00.000000Z', erasedThrough: '2026-10-30T10:10:00.000000Z' },
      })
    }
    expect(await store.answerHeartRate(true)).toBe(true)
    expect(backend.rows.get(profile)?.details.age).toBe(30)
    expect(backend.rows.get(profile)?.details.heartRateConsent).toEqual({
      isGranted: true,
      answeredAt: '2026-10-30T10:30:00.000000Z',
      erasedThrough: '2026-10-30T10:10:00.000000Z',
    })
  })
})

describe('erasing the account’s copies', () => {
  it('reports progress and stops at the first thing that cannot be read without losing the others', async () => {
    await ride('r1', '2026-10-01T08:00:00.000000Z')
    await ride('r2', '2026-10-02T08:00:00.000000Z')
    backend.objects.delete('stored/r1')
    const progress: string[] = []
    await expect(
      eraseRideHeartRates({
        backend,
        accountId: account,
        profileId: profile,
        through: '2026-10-30T00:00:00.000000Z',
        onProgress: ({ done, total }) => progress.push(`${done}/${total}`),
      }),
    ).rejects.toBeInstanceOf(ErasureIncomplete)
    expect(progress).toEqual(['0/2', '1/2', '2/2'])
    // The ride that could be read was finished.
    expect(backend.rides.get(profile)?.[1]?.erasedAt).not.toBeNull()
  })

  it('surfaces a server refusal as a failure for that ride only', async () => {
    await ride('r1', '2026-10-01T08:00:00.000000Z')
    backend.failNext.set('uploadSamples', new ProfileBackendError('samples_upload_failed'))
    await expect(
      eraseRideHeartRates({ backend, accountId: account, profileId: profile, through: '2026-10-30T00:00:00.000000Z' }),
    ).rejects.toMatchObject({ failed: 1 })
    expect(await readSamples(backend.objects.get('stored/r1') ?? new Uint8Array())).toBeTruthy()
  })
})
