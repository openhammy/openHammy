// An FTP test ride whose suggestion the rider has not answered yet, found among the rides saved on this
// device (the ride journal), so a result left unanswered (Completion was closed some other way, the ride
// was recovered after a crash, or the page was reloaded) is still offered on Profile.

import { type FtpSuggestionDecision, type FtpTest, type FtpTestSuggestion, evaluateFtpTest } from '@openhammy/ride/ftpTest'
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
function readChecked(storage: Pick<Storage, 'getItem'> | undefined, riderId: string): Set<string> {
  try {
    const text = storage?.getItem(keyOf(riderId))
    const ids: unknown = text === null || text === undefined ? [] : JSON.parse(text)
    return new Set(Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [])
  } catch {
    return new Set()
  }
}

function writeChecked(storage: Pick<Storage, 'setItem'> | undefined, riderId: string, ids: ReadonlySet<string>): void {
  try {
    storage?.setItem(keyOf(riderId), JSON.stringify([...ids]))
  } catch {
    // Without storage every visit reads the rides again; nothing is lost.
  }
}

/** The saved test rides with a suggestion the rider has not answered, newest first. */
export async function findPendingSuggestions(
  host: SavedRides,
  riderId: string,
  decisions: ReadonlyMap<string, FtpSuggestionDecision>,
  storage: Pick<Storage, 'getItem' | 'setItem'> | undefined = browserStorage(),
): Promise<PendingSuggestion[]> {
  const checked = readChecked(storage, riderId)
  const rides = await host.savedRides(riderId, checked)
  const pending: PendingSuggestion[] = []
  const before = checked.size
  for (const ride of rides) {
    const result = evaluateFtpTest(rideRecord(ride))
    // Not a test, a test with no suggestion, or one already answered: nothing to answer, now or later.
    if (result === undefined || result.outcome.kind !== 'suggestion' || decisions.has(ride.id)) {
      checked.add(ride.id)
      continue
    }
    pending.push({ rideId: ride.id, startedAt: new Date(ride.startedAt * 1000), test: result.test, suggestion: result.outcome.suggestion })
  }
  if (checked.size !== before) writeChecked(storage, riderId, checked)
  return pending
}

function browserStorage(): Storage | undefined {
  try {
    return globalThis.localStorage
  } catch {
    return undefined
  }
}
