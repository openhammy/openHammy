// @vitest-environment jsdom
import { RideJournal, rideFileName } from '@openhammy/ride/journal'
import { MemoryJournalStorage } from '@openhammy/ride/journalStorage'
import { afterEach, expect, it, vi } from 'vitest'
import { RideHost } from '../ride/rideHost'
import { rampRide } from '../ride/testFtpRide'
import { FakeSensors, FakeWakeLock, shortWorkout } from '../ride/testRide'
import { findPendingSuggestions } from './pendingSuggestions'

// Profile should avoid replaying a finished non-test, but never lose a suggestion or depend on the hint.
const anna = { id: 'anna', name: 'Anna' }

function setup() {
  const storage = new MemoryJournalStorage()
  const sensors = new FakeSensors()
  const host = new RideHost({ journalStorage: () => storage, createSensors: () => sensors, wakeLock: new FakeWakeLock() })
  const finish = async () => {
    host.openPreflight({ workout: shortWorkout, riderId: anna.id, savesHeartRate: () => false })
    sensors.connect('trainer', 'Scripted trainer')
    host.start({ watts: 250, setOn: new Date() }, { weight: null, unit: 'metric' })
    sensors.trainerPowerObservations.send(180)
    await host.end()
    return host.getState().completion!.ride
  }
  return { host, storage, finish }
}

afterEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
})

it('skips the new ride on the first scan, without skipping an older ride or another rider’s test', async () => {
  const { host, storage, finish } = setup()
  const ride = await finish()
  const older = rampRide()
  await RideJournal.importFinalized(storage, older)
  const read = vi.spyOn(storage, 'read')
  const pending = await findPendingSuggestions(host, anna.id, new Map())
  expect(read.mock.calls).toEqual([[rideFileName(older.id)]])
  expect(pending.map((item) => item.suggestion.watts)).toEqual([150])
  const other = setup()
  await RideJournal.importFinalized(other.storage, rampRide({ id: ride.id }))
  expect((await findPendingSuggestions(other.host, 'ben', new Map())).map((item) => item.rideId)).toEqual([ride.id])
})

it('keeps a recovered Ramp Test discoverable until answered', async () => {
  const { host, storage } = setup()
  const test = rampRide()
  const journal = await RideJournal.create(storage, test)
  for (const sample of test.samples) await journal.recordSample(sample)
  await host.checkRecovery([anna], anna.id)
  await host.resolveRecovery(true)
  expect((await findPendingSuggestions(host, anna.id, new Map())).map((item) => item.suggestion.watts)).toEqual([150])
  const decisions = new Map([[test.id, { rideId: test.id, choice: 'dismissed' as const, watts: 150, date: new Date(), entryId: null }]])
  expect(await findPendingSuggestions(host, anna.id, decisions)).toEqual([])
})

it('does not mark an in-memory completion whose journal failed to flush', async () => {
  const { host, storage, finish } = setup()
  vi.spyOn(storage, 'create').mockRejectedValueOnce(new Error('disk full'))
  const ride = await finish()
  expect(await storage.list()).toEqual([])
  await RideJournal.importFinalized(storage, ride)
  const read = vi.spyOn(storage, 'read')
  await findPendingSuggestions(host, anna.id, new Map())
  expect(read).toHaveBeenCalledWith(rideFileName(ride.id))
})

it('falls back to reading the journal if the browser refuses the hint', async () => {
  const { host, storage, finish } = setup()
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('quota exceeded')
  })
  const ride = await finish()
  const read = vi.spyOn(storage, 'read')
  await findPendingSuggestions(host, anna.id, new Map())
  expect(read).toHaveBeenCalledWith(rideFileName(ride.id))
})
