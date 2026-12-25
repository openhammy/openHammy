import { describe, expect, it } from 'vitest'
import type { FtpSuggestionDecision } from '@openhammy/ride/ftpTest'
import type { StoredRide } from '@openhammy/ride/journal'
import { rampRide } from '../ride/testFtpRide'
import { findPendingSuggestions } from './pendingSuggestions'

const first = '00000000-0000-4000-8000-0000000000a1'
const second = '00000000-0000-4000-8000-0000000000a2'
const plain = '00000000-0000-4000-8000-0000000000b1'

/** A browser's storage in memory. */
function memory(): Pick<Storage, 'getItem' | 'setItem'> & { values: Map<string, string> } {
  const values = new Map<string, string>()
  return { values, getItem: (key) => values.get(key) ?? null, setItem: (key, value) => void values.set(key, value) }
}

/** The journal's saved rides, newest first, remembering which were read. */
function journal(rides: StoredRide[]) {
  const read: string[] = []
  return {
    read,
    async savedRides(_rider: string, excluding: ReadonlySet<string>) {
      const rides_ = rides.filter((ride) => !excluding.has(ride.id))
      read.push(...rides_.map((ride) => ride.id))
      return rides_
    },
  }
}

const answered = (rideId: string): Map<string, FtpSuggestionDecision> =>
  new Map([[rideId, { rideId, choice: 'dismissed', watts: 150, date: new Date(), entryId: null }]])

describe('pending FTP test suggestions', () => {
  it('findsTheTestRidesWithASuggestionNobodyAnsweredNewestFirst', async () => {
    const rides = journal([rampRide({ id: second, startedAt: 2_000_000_000, watts: 240 }), rampRide({ id: first, startedAt: 1_999_000_000 })])
    const found = await findPendingSuggestions(rides, 'rider-a', new Map(), memory())
    expect(found.map((each) => [each.rideId, each.suggestion.watts, each.test.name])).toEqual([
      [second, 180, 'Ramp Test'],
      [first, 150, 'Ramp Test'],
    ])
  })

  it('leavesOutAnsweredRidesAndRidesWithNothingToAnswer', async () => {
    const notATest: StoredRide = { ...rampRide({ id: plain }), context: { workoutId: 'short-spin', workoutName: 'Short Spin', plannedSeconds: 70, source: 'trainer' } }
    const rides = journal([rampRide({ id: second, seconds: 30 }), rampRide({ id: first }), notATest])
    expect(await findPendingSuggestions(rides, 'rider-a', answered(first), memory())).toEqual([])
  })

  it('doesNotReadARideAgainOnceItHasNothingLeftToAnswer', async () => {
    const storage = memory()
    const rides = journal([rampRide({ id: second, seconds: 30 }), rampRide({ id: first })])
    expect((await findPendingSuggestions(rides, 'rider-a', new Map(), storage)).map((each) => each.rideId)).toEqual([first])
    expect(rides.read.sort()).toEqual([first, second].sort())
    rides.read.length = 0
    // The ride with no suggestion is not read again; the one still waiting is.
    expect((await findPendingSuggestions(rides, 'rider-a', new Map(), storage)).map((each) => each.rideId)).toEqual([first])
    expect(rides.read).toEqual([first])
    rides.read.length = 0
    await findPendingSuggestions(rides, 'rider-a', answered(first), storage)
    rides.read.length = 0
    await findPendingSuggestions(rides, 'rider-a', answered(first), storage)
    expect(rides.read).toEqual([])
  })

  it('keepsEachRidersChecksApart', async () => {
    const storage = memory()
    await findPendingSuggestions(journal([rampRide({ id: second, seconds: 30 })]), 'rider-a', new Map(), storage)
    const other = journal([rampRide({ id: second, seconds: 30 })])
    await findPendingSuggestions(other, 'rider-b', new Map(), storage)
    expect(other.read).toEqual([second])
  })

  it('merges checks made by another tab while Profile was reading the journal', async () => {
    const storage = memory()
    const older = rampRide({ id: first, seconds: 30 })
    const newer = rampRide({ id: second, seconds: 30 })
    await findPendingSuggestions({
      async savedRides() {
        await findPendingSuggestions(journal([newer]), 'rider-a', new Map(), storage)
        return [older]
      },
    }, 'rider-a', new Map(), storage)
    const next = journal([older, newer])
    await findPendingSuggestions(next, 'rider-a', new Map(), storage)
    expect(next.read).toEqual([])
  })

  it('worksWithoutBrowserStorage', async () => {
    const throwing = {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {
        throw new Error('blocked')
      },
    }
    const found = await findPendingSuggestions(journal([rampRide({ id: first })]), 'rider-a', new Map(), throwing)
    expect(found.map((each) => each.rideId)).toEqual([first])
  })
})
