// The FTP profile a ride starts from, ported from the Swift suite FTPProfileTests: the two cases of it
// that are about the value (`entryValidationAndNoImplicitFTP`, `datedOrderingAndRideSnapshot`). The
// others are about the Swift store's file (atomic reload, a corrupt file, a failed write) and the
// field text, which `profileDomain.test.ts` has; the entries are kept by the server here, and adopting
// them is tested with the sync cases in `packages/ride` (`adoptingFTPEntriesKeepsIdsIsIdempotentAndNeverRemoves`).
import { describe, expect, it } from 'vitest'
import { FtpProfile, FtpProfileError, type FtpProfileErrorKind } from './ftp'
import { flatten, makeWorkout, steady, targetEnds } from './workout'

const earlier = new Date(1_700_000_000_000)
const later = new Date(1_710_000_000_000)

function kindOf(action: () => unknown): FtpProfileErrorKind | undefined {
  try {
    action()
  } catch (error) {
    if (error instanceof FtpProfileError) return error.kind
    throw error
  }
  return undefined
}

describe('FTPProfileTests', () => {
  it('entryValidationAndNoImplicitFTP', () => {
    const empty = new FtpProfile()
    expect(empty.currentFtp(later)).toBeNull()
    expect(kindOf(() => empty.readyForRide(later))).toBe('noExplicitFtp')
    for (const watts of [-1, 0, 49, 2001, 250.5, Number.NaN]) {
      expect(kindOf(() => new FtpProfile().addManual(watts, earlier)), `${watts} W`).toBe('invalidWatts')
    }
    expect(kindOf(() => new FtpProfile().addManual(250, new Date(Number.NaN)))).toBe('invalidDate')
    expect(kindOf(() => new FtpProfile().addManual(50, earlier) && new FtpProfile().addManual(2000, earlier))).toBeUndefined()
  })

  it('datedOrderingAndRideSnapshot', () => {
    const profile = new FtpProfile()
    const first = profile.addManual(250, later, '00000000-0000-4000-8000-000000000001')
    profile.addManual(220, earlier)
    expect(profile.currentFtp(earlier)?.watts).toBe(220)
    expect(profile.currentFtp(new Date(earlier.getTime() - 1))).toBeNull()
    expect(profile.history().map((entry) => entry.watts)).toEqual([250, 220])
    const snapshot = profile.readyForRide(later)
    expect(snapshot.watts).toBe(250)
    expect(snapshot.entryId).toBe(first.id)
    profile.addManual(275, later, '00000000-0000-4000-8000-000000000002')
    expect(profile.history().map((entry) => entry.watts)).toEqual([275, 250, 220])
    expect(profile.readyForRide(later).watts).toBe(275)
    expect(snapshot.watts).toBe(250) // Ride-time value does not follow future profile edits.
    expect(kindOf(() => profile.addManual(300, later, '00000000-0000-4000-8000-000000000002'))).toBe('invalidHistory')
    expect(kindOf(() => profile.readyForRide(new Date(Number.NaN)))).toBe('invalidDate')
    const flat = flatten(makeWorkout([steady(60, 0.8)]))
    expect(targetEnds(flat.steps[0]!)[0] * snapshot.watts).toBe(200)
  })

  it('a history with one id twice is refused', () => {
    const entry = { id: '00000000-0000-4000-8000-000000000001', date: '2026-10-08T12:00:00.000000Z', watts: 250 }
    expect(kindOf(() => new FtpProfile([entry, entry]))).toBe('invalidHistory')
    expect(new FtpProfile([entry]).history()).toEqual([entry])
  })
})
