// An FTP test ride whose suggestion the rider has not answered yet, found among the rides saved on this
// device (the ride journal), so a result left unanswered (Completion was closed some other way, the ride
// was recovered after a crash, or the page was reloaded) is still offered on Profile.

import { type FtpSuggestionDecision, type FtpTest, type FtpTestSuggestion, evaluateFtpTest, ftpTestOf } from '@openhammy/ride/ftpTest'
import { type StoredRide, rideRecord } from '@openhammy/ride/journal'

export interface PendingSuggestion {
  readonly rideId: string
  readonly startedAt: Date
  readonly test: FtpTest
  readonly suggestion: FtpTestSuggestion
}

/** What the journal's saved rides give to answer: reads rides it has not looked at yet, and notes those with nothing left to answer. */
export interface SavedRides {
  savedRides(riderId: string, excluding: ReadonlySet<string>): Promise<StoredRide[]>
}

const keyOf = (riderId: string): string => `openhammy.ftp-test-rides-checked.${riderId}`

/** The ids of rides already known to have nothing to answer; kept in this browser so they are not read again. */
function readChecked(storage: Pick<Storage, 'getItem'> | undefined, riderId: string): Set<string> | undefined {
  try {
    const text = storage?.getItem(keyOf(riderId))
    const ids: unknown = text === null || text === undefined ? [] : JSON.parse(text)
    return new Set(Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [])
  } catch (error) {
    // Replace malformed JSON, but never overwrite ids that storage refused to let us read.
    return error instanceof SyntaxError ? new Set() : undefined
  }
}

type CheckedStorage = Pick<Storage, 'getItem' | 'setItem'>

async function addChecked(storage: CheckedStorage | undefined, riderId: string, ids: readonly string[]): Promise<void> {
  if (storage === undefined || ids.length === 0) return
  // A save or another tab can add ids while Profile is reading journals. Merge only the new
  // checks, under a per-rider Web Lock where available, never the snapshot from before the scan.
  const merge = () => {
    const checked = readChecked(storage, riderId)
    if (checked === undefined) return
    for (const id of ids) checked.add(id)
    storage.setItem(keyOf(riderId), JSON.stringify([...checked]))
  }
  try {
    const locks = globalThis.navigator?.locks
    if (locks === undefined) merge()
    else await locks.request(keyOf(riderId), merge)
  } catch {
    // This is only a hint. If locks or storage are denied, Profile reads the journals as before.
  }
}

/** A finalized ride already has its context in memory. Leave every test for Profile to evaluate. */
export function noteSavedRide(riderId: string, ride: Pick<StoredRide, 'id' | 'context'>): void {
  if (ride.context !== null && ftpTestOf({ context: ride.context }) === undefined) {
    void addChecked(browserStorage(), riderId, [ride.id])
  }
}

/** The saved test rides with a suggestion the rider has not answered, newest first. */
export async function findPendingSuggestions(
  host: SavedRides,
  riderId: string,
  decisions: ReadonlyMap<string, FtpSuggestionDecision>,
  storage: CheckedStorage | undefined = browserStorage(),
): Promise<PendingSuggestion[]> {
  const rides = await host.savedRides(riderId, readChecked(storage, riderId) ?? new Set())
  const pending: PendingSuggestion[] = []
  const checked: string[] = []
  for (const ride of rides) {
    const result = evaluateFtpTest(rideRecord(ride))
    // Not a test, a test with no suggestion, or one already answered: nothing to answer, now or later.
    if (result === undefined || result.outcome.kind !== 'suggestion' || decisions.has(ride.id)) {
      checked.push(ride.id)
      continue
    }
    pending.push({ rideId: ride.id, startedAt: new Date(ride.startedAt * 1000), test: result.test, suggestion: result.outcome.suggestion })
  }
  await addChecked(storage, riderId, checked)
  return pending
}

function browserStorage(): Storage | undefined {
  try {
    return globalThis.localStorage
  } catch {
    return undefined
  }
}
