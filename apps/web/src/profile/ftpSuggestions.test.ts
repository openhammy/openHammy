import { describe, expect, it } from 'vitest'
import { FtpTest, type FtpTestSuggestion } from '@openhammy/ride/ftpTest'
import { ProfileBackendError } from './backend'
import { FakeProfileBackend } from './fakeProfileBackend'
import { FtpSuggestions } from './ftpSuggestions'
import { ProfileStore } from './profileStore'

const rider = 'rider-a'
const ride = '00000000-0000-4000-8000-000000000001'
const other = '00000000-0000-4000-8000-000000000002'
const suggestion: FtpTestSuggestion = { test: FtpTest.ramp, watts: 225, measuredWatts: 300, windowStart: 0, coverage: 1 }
const noon = new Date(Date.UTC(2026, 10, 9, 12))

/** A browser's localStorage. */
function browserStore(): Pick<Storage, 'getItem' | 'setItem'> {
  const items = new Map<string, string>()
  return { getItem: (key) => items.get(key) ?? null, setItem: (key, value) => void items.set(key, value) }
}

/** One device: its own profile store and suggestions over the shared account. */
async function device(backend: FakeProfileBackend, local = browserStore()) {
  const store = new ProfileStore({ backend, accountId: 'household', profileId: rider, now: () => noon })
  await store.load()
  const suggestions = new FtpSuggestions({ backend, profileId: rider, profile: { addManual: (watts, date, rideId) => store.addAcceptedFtp(watts, date, rideId) }, now: () => noon, local })
  await suggestions.open()
  return { store, suggestions, local }
}

describe('FtpSuggestions', () => {
  it('opensReadyWithNoAnswers', async () => {
    const { suggestions } = await device(new FakeProfileBackend())
    expect(suggestions.getState().status).toBe('ready')
    expect(suggestions.decision(ride)).toBeUndefined()
  })

  it('acceptAddsADatedFtpEntryAndKeepsTheAnswerInTheAccountWithItsEntry', async () => {
    const backend = new FakeProfileBackend()
    const { store, suggestions } = await device(backend)
    await suggestions.accept(suggestion, ride)
    expect(store.getState().ftp).toEqual([{ id: ride, date: '2026-11-09T12:00:00.000000Z', watts: 225 }])
    expect(suggestions.decision(ride)).toMatchObject({ choice: 'accepted', watts: 225, entryId: ride })
    expect(backend.decisions.get(rider)?.get(ride)).toEqual({ rideId: ride, choice: 'accepted', watts: 225, decidedAt: '2026-11-09T12:00:00.000000Z', entryId: ride })
    // Only the finished answer was sent: an acceptance with no entry yet is not final.
    expect(backend.calls.filter((call) => call.startsWith('pushDecision'))).toHaveLength(1)
  })

  it('dismissLeavesTheFtpAloneAndIsSentAtOnce', async () => {
    const backend = new FakeProfileBackend()
    const { store, suggestions } = await device(backend)
    await suggestions.dismiss(suggestion, ride)
    expect(store.getState().ftp).toEqual([])
    expect(suggestions.decision(ride)).toMatchObject({ choice: 'dismissed', watts: 225, entryId: null })
    expect(backend.decisions.get(rider)?.get(ride)).toMatchObject({ choice: 'dismissed', entryId: null })
  })

  it('theFirstAnswerToARideStandsAndAskingAgainChangesNothing', async () => {
    const backend = new FakeProfileBackend()
    const { store, suggestions } = await device(backend)
    await suggestions.dismiss(suggestion, ride)
    await suggestions.accept(suggestion, ride)
    expect(store.getState().ftp).toEqual([])
    expect(suggestions.decision(ride)?.choice).toBe('dismissed')
    expect(suggestions.getState().failures.size).toBe(0)
  })

  it('aFailedFtpWriteLeavesNoAnswerAndSaysWhy', async () => {
    const backend = new FakeProfileBackend()
    const { store, suggestions } = await device(backend)
    backend.failNext.set('addFtp', new ProfileBackendError('network'))
    await suggestions.accept(suggestion, ride)
    expect(store.getState().ftp).toEqual([])
    expect(suggestions.decision(ride)).toBeUndefined()
    expect(backend.decisions.get(rider)).toBeUndefined()
    expect(suggestions.getState().failures.get(ride)).toBe("FTP wasn't updated: openHammy can't be reached. Check your connection.")
    // The rider can try again, and it works.
    await suggestions.accept(suggestion, ride)
    expect(suggestions.decision(ride)?.choice).toBe('accepted')
    expect(suggestions.getState().failures.has(ride)).toBe(false)
  })

  it('anAcceptanceWhoseSavedEntryLostItsAnswerAddsNoSecondEntryWhenAcceptedAgain', async () => {
    const backend = new FakeProfileBackend()
    const { store, suggestions } = await device(backend)
    const original = backend.addFtp.bind(backend)
    backend.addFtp = async (profileId, entry) => {
      await original(profileId, entry)
      backend.addFtp = original
      throw new ProfileBackendError('network')
    }
    await suggestions.accept(suggestion, ride)
    expect(suggestions.decision(ride)).toBeUndefined()
    expect(suggestions.getState().failures.has(ride)).toBe(true)
    await suggestions.accept(suggestion, ride)
    expect(backend.ftp.get(rider)).toEqual([{ id: ride, date: '2026-11-09T12:00:00.000000Z', watts: 225 }])
    expect(store.getState().ftp).toHaveLength(1)
    expect(suggestions.decision(ride)).toMatchObject({ choice: 'accepted', entryId: ride })
  })

  it('anAcceptanceWhoseHistoryReloadFailsIsKeptAndCannotBeAcceptedTwice', async () => {
    const backend = new FakeProfileBackend()
    const { store, suggestions } = await device(backend)
    backend.failNext.set('fetchFtp', new ProfileBackendError('network'))
    await suggestions.accept(suggestion, ride)
    expect(store.getState().ftp).toHaveLength(1)
    expect(suggestions.decision(ride)).toMatchObject({ choice: 'accepted', entryId: ride })
    expect(suggestions.getState().failures.has(ride)).toBe(false)
    expect(backend.decisions.get(rider)?.get(ride)).toMatchObject({ choice: 'accepted', entryId: ride })
    await suggestions.accept(suggestion, ride)
    expect(backend.ftp.get(rider)).toHaveLength(1)
  })

  it('anAcceptanceTheAccountDidNotGetIsSentAgainAndCannotBeAcceptedTwice', async () => {
    const backend = new FakeProfileBackend()
    const { store, suggestions } = await device(backend)
    backend.failNext.set('pushDecision', new ProfileBackendError('network'))
    await suggestions.accept(suggestion, ride)
    expect(store.getState().ftp).toHaveLength(1)
    expect(suggestions.decision(ride)).toMatchObject({ choice: 'accepted', entryId: ride })
    expect(backend.decisions.get(rider)?.get(ride)).toBeUndefined()
    await suggestions.refresh()
    expect(backend.decisions.get(rider)?.get(ride)).toMatchObject({ choice: 'accepted', watts: 225, entryId: ride })
    // Another device sees the answer and adds no second entry.
    const second = await device(backend)
    expect(second.suggestions.decision(ride)).toMatchObject({ choice: 'accepted', entryId: ride })
    await second.suggestions.accept(suggestion, ride)
    expect(backend.ftp.get(rider)).toHaveLength(1)
  })

  it('anAcceptanceTheAccountDidNotGetIsSentWhenTheAppOpensAgainAndCountsAsAnsweredMeanwhile', async () => {
    const backend = new FakeProfileBackend()
    const first = await device(backend)
    backend.failNext.set('pushDecision', new ProfileBackendError('network'))
    await first.suggestions.accept(suggestion, ride)
    expect(backend.decisions.get(rider)?.get(ride)).toBeUndefined()
    // The app is closed and opened again, still unable to send it.
    backend.failNext.set('pushDecision', new ProfileBackendError('network'))
    const reopened = await device(backend, first.local)
    expect(backend.decisions.get(rider)?.get(ride)).toBeUndefined()
    expect(reopened.suggestions.decision(ride)).toMatchObject({ choice: 'accepted', entryId: ride })
    await reopened.suggestions.accept(suggestion, ride)
    expect(backend.ftp.get(rider)).toHaveLength(1)
    // Opened once more with the account reachable: it is sent, and nothing is left to send.
    const again = await device(backend, first.local)
    expect(backend.decisions.get(rider)?.get(ride)).toEqual({ rideId: ride, choice: 'accepted', watts: 225, decidedAt: '2026-11-09T12:00:00.000000Z', entryId: ride })
    expect(again.suggestions.decision(ride)).toMatchObject({ choice: 'accepted', entryId: ride })
    const pushes = backend.calls.filter((call) => call.startsWith('pushDecision')).length
    await device(backend, first.local)
    expect(backend.calls.filter((call) => call.startsWith('pushDecision'))).toHaveLength(pushes)
  })

  it('anAcceptanceAnsweredOtherwiseByTheAccountIsNotSentAgain', async () => {
    const backend = new FakeProfileBackend()
    const { suggestions, local } = await device(backend)
    const original = backend.pushDecision.bind(backend)
    backend.pushDecision = (profileId, decision) => {
      backend.decisions.set(rider, new Map([[ride, { rideId: ride, choice: 'dismissed', watts: 225, decidedAt: '2026-11-09T11:00:00.000000Z', entryId: null }]]))
      backend.pushDecision = original
      return original(profileId, decision)
    }
    await suggestions.accept(suggestion, ride)
    const pushes = backend.calls.filter((call) => call.startsWith('pushDecision')).length
    await suggestions.refresh()
    await suggestions.dismiss(suggestion, other)
    await device(backend, local)
    expect(backend.calls.filter((call) => call.startsWith(`pushDecision ${rider} ${ride}`))).toHaveLength(1)
    expect(backend.calls.filter((call) => call.startsWith('pushDecision'))).toHaveLength(pushes + 1)
  })

  it('aDismissThatCannotBeSentIsNotRecordedAndSaysWhy', async () => {
    const backend = new FakeProfileBackend()
    const { suggestions } = await device(backend)
    backend.failNext.set('pushDecision', new ProfileBackendError('network'))
    await suggestions.dismiss(suggestion, ride)
    expect(suggestions.decision(ride)).toBeUndefined()
    expect(suggestions.getState().failures.get(ride)).toBe("The decision wasn't saved: openHammy can't be reached. Check your connection.")
    expect(suggestions.getState().saving.size).toBe(0)
  })

  it('answersFromAnotherDeviceAreAdoptedAndNotAnsweredTwice', async () => {
    const backend = new FakeProfileBackend()
    const first = await device(backend)
    const second = await device(backend)
    await first.suggestions.accept(suggestion, ride)
    expect(second.suggestions.decision(ride)).toBeUndefined()
    await second.suggestions.refresh()
    expect(second.suggestions.decision(ride)).toMatchObject({ choice: 'accepted', entryId: ride })
    // Answering it again on the second device adds no second entry.
    await second.suggestions.accept(suggestion, ride)
    await second.store.refresh()
    expect(second.store.getState().ftp).toHaveLength(1)
    expect(backend.ftp.get(rider)).toHaveLength(1)
  })

  it('aRideAnsweredElsewhereSinceTheCardOpenedIsNotAnsweredHere', async () => {
    const backend = new FakeProfileBackend()
    const first = await device(backend)
    const second = await device(backend)
    await first.suggestions.dismiss(suggestion, ride)
    // The second device has not pulled yet; its accept reads the account first.
    await second.suggestions.accept(suggestion, ride)
    expect(second.suggestions.decision(ride)?.choice).toBe('dismissed')
    expect(backend.ftp.get(rider) ?? []).toEqual([])
  })

  it('dismissingOnTwoDevicesAtOnceKeepsTheFirstAnswerOfTheAccount', async () => {
    const backend = new FakeProfileBackend()
    const { suggestions } = await device(backend)
    backend.decisions.set(rider, new Map([[ride, { rideId: ride, choice: 'accepted', watts: 230, decidedAt: '2026-11-09T11:00:00.000000Z', entryId: 'e-x' }]]))
    await suggestions.dismiss(suggestion, ride)
    expect(suggestions.decision(ride)).toMatchObject({ choice: 'accepted', watts: 230 })
  })

  it('answersTheAccountCannotGiveMeanNoResultCanBeAccepted', async () => {
    const backend = new FakeProfileBackend()
    backend.fetchDecisions = () => Promise.reject(new ProfileBackendError('network'))
    const store = new ProfileStore({ backend, accountId: 'household', profileId: rider })
    const suggestions = new FtpSuggestions({ backend, profileId: rider, profile: { addManual: (watts, date, rideId) => store.addAcceptedFtp(watts, date, rideId) } })
    await suggestions.open()
    expect(suggestions.getState().status).toBe('unavailable')
    expect(suggestions.getState().error).toContain("Earlier FTP test decisions couldn't be read, so test results can't be accepted")
    await suggestions.accept(suggestion, ride)
    expect(suggestions.decision(ride)).toBeUndefined()
    expect(suggestions.getState().failures.get(ride)).toContain("couldn't be read")
    expect(backend.ftp.get(rider) ?? []).toEqual([])
  })

  it('anAccountThatAnswersAgainOpensTheAnswersWhenTheRiderTries', async () => {
    const backend = new FakeProfileBackend()
    backend.failNext.set('fetchDecisions', new ProfileBackendError('network'))
    const store = new ProfileStore({ backend, accountId: 'household', profileId: rider })
    const suggestions = new FtpSuggestions({ backend, profileId: rider, profile: { addManual: (watts, date, rideId) => store.addAcceptedFtp(watts, date, rideId) } })
    await suggestions.open()
    expect(suggestions.getState().status).toBe('unavailable')
    await suggestions.accept(suggestion, ride)
    expect(suggestions.getState().status).toBe('ready')
    expect(suggestions.decision(ride)?.choice).toBe('accepted')
  })

  it('aRefreshThatFailsKeepsWhatIsShown', async () => {
    const backend = new FakeProfileBackend()
    const { suggestions } = await device(backend)
    await suggestions.dismiss(suggestion, other)
    backend.failNext.set('fetchDecisions', new ProfileBackendError('network'))
    await suggestions.refresh()
    expect(suggestions.getState().status).toBe('ready')
    expect(suggestions.decision(other)?.choice).toBe('dismissed')
  })
})
