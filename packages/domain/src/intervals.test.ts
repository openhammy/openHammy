import { describe, expect, it } from 'vitest'
import { type IntervalsUpload, type SentEvent, type SendableEntry, eventSkipReason, intervalsActivityLink, intervalsExternalId, intervalsPlanExternalId, intervalsUploadWords, isIntervalsApiKey, isOpenHammyEventId, planOwner, planSendAction, pulledEntryId } from './intervals'

const upload = (patch: Partial<IntervalsUpload>): IntervalsUpload => ({ rideId: 'r1', state: 'queued', activityId: null, attempts: 0, nextAttemptAt: null, detail: null, ...patch })

describe('intervals.icu wording and rules', () => {
  it('names a ride’s upload so a later look can tell it by the ride', () => {
    expect(intervalsExternalId('8f3c2b1a-6d5e-4f70-9a1b-2c3d4e5f6a7b')).toBe('openhammy-8f3c2b1a-6d5e-4f70-9a1b-2c3d4e5f6a7b')
  })

  it.each([
    ['abc12345key', true],
    ['A1b2C3d4', true],
    ['short', false],
    ['has space in it', false],
    ['with-dash-1234', false],
    ['x'.repeat(65), false],
  ])('judges the API key %j as %s', (key, valid) => {
    expect(isIntervalsApiKey(key)).toBe(valid)
  })

  it('says where a ride stands', () => {
    expect(intervalsUploadWords(null)).toBe('Not on intervals.icu')
    expect(intervalsUploadWords(upload({}))).toBe('Waiting to upload')
    expect(intervalsUploadWords(upload({ attempts: 2 }))).toBe('Waiting to try again')
    expect(intervalsUploadWords(upload({ state: 'uploaded' }))).toBe('On intervals.icu')
    expect(intervalsUploadWords(upload({ state: 'failed' }))).toBe('intervals.icu refused the file')
    expect(intervalsUploadWords(upload({ state: 'reconnect' }))).toBe('Reconnect intervals.icu to upload')
  })

  it('links to the activity, or to the list when intervals.icu did not name it', () => {
    expect(intervalsActivityLink('i5000')).toBe('https://intervals.icu/activities/i5000')
    expect(intervalsActivityLink(null)).toBe('https://intervals.icu/activities')
  })
})

describe('which side edits a planned workout', () => {
  const entry = (patch: Partial<SendableEntry> = {}): SendableEntry => ({ day: '2026-11-10', removed: false, ridden: false, key: 'k1', ...patch })
  const sent = (patch: Partial<SentEvent> = {}): SentEvent => ({ hasEvent: true, sentKey: 'k1', detached: false, failedKey: null, ...patch })
  const connectedDay = '2026-11-08'

  it('names the entry and the event so each is found again', () => {
    expect(intervalsPlanExternalId('e1')).toBe('openhammy-plan-e1')
    expect(pulledEntryId('9001')).toBe('intervals-9001')
    expect(isOpenHammyEventId('openhammy-plan-e1')).toBe(true)
    expect(isOpenHammyEventId('zwift-1')).toBe(false)
    expect(isOpenHammyEventId(undefined)).toBe(false)
  })

  it('gives an entry to intervals.icu only when intervals.icu made it', () => {
    expect(planOwner('intervals')).toBe('intervals')
    expect(planOwner('ai')).toBe('openhammy')
    expect(planOwner(null)).toBe('openhammy')
  })

  it.each([
    ['sends an entry from the connection day on', entry(), null, 'create'],
    ['sends one on the connection day itself', entry({ day: '2026-11-08' }), null, 'create'],
    ['leaves an earlier day alone', entry({ day: '2026-11-07' }), null, 'none'],
    ['does not send an entry already removed', entry({ removed: true }), null, 'none'],
    ['does not send an entry already ridden', entry({ ridden: true }), null, 'none'],
    ['moves the event when the day or workout changed', entry({ key: 'k2' }), sent(), 'update'],
    ['does nothing when nothing changed', entry(), sent(), 'none'],
    ['deletes the event when the entry is removed', entry({ removed: true }), sent(), 'delete'],
    ['keeps the event of a ridden entry as it is', entry({ ridden: true, key: 'k2' }), sent(), 'none'],
    ['keeps the event of a ridden entry even when the entry is removed', entry({ ridden: true, removed: true }), sent(), 'none'],
    ['keeps tracking an entry moved before the connection day', entry({ day: '2026-11-01', key: 'k2' }), sent(), 'update'],
    ['never makes an event again once it was deleted on intervals.icu', entry({ key: 'k2' }), sent({ detached: true }), 'none'],
    ['does not delete what is already gone', entry({ removed: true }), sent({ detached: true }), 'none'],
    ['has nothing to delete for an entry that never got an event', entry({ removed: true }), sent({ hasEvent: false, sentKey: null }), 'none'],
    ['tries an entry that failed again only when it changed', entry({ key: 'k2' }), sent({ hasEvent: false, sentKey: null, failedKey: 'k1' }), 'create'],
    ['does not retry an entry that failed and did not change', entry(), sent({ hasEvent: false, sentKey: null, failedKey: 'k1' }), 'none'],
    ['does not resend a change intervals.icu refused for an entry with an event', entry({ key: 'k2' }), sent({ sentKey: null, failedKey: 'k2' }), 'none'],
    ['updates the event of a refused entry once it changes again', entry({ key: 'k3' }), sent({ sentKey: null, failedKey: 'k2' }), 'update'],
    ['deletes the event of a refused entry that is removed', entry({ key: 'k2', removed: true }), sent({ sentKey: null, failedKey: 'k2' }), 'delete'],
  ] as const)('%s', (_, planned, state, action) => {
    expect(planSendAction(planned, state, connectedDay)).toBe(action)
  })

  it('leaves out events that are not rides, or have nothing to ride', () => {
    expect(eventSkipReason({ type: 'Ride', hasFile: true })).toBeNull()
    expect(eventSkipReason({ type: 'VirtualRide', hasFile: true })).toBeNull()
    expect(eventSkipReason({ type: undefined, hasFile: true })).toBeNull()
    expect(eventSkipReason({ type: 'Run', hasFile: true })).toBe('It is a run workout, and openHammy plans rides')
    expect(eventSkipReason({ type: 'Ride', hasFile: false })).toBe('It has no steps to ride')
  })
})
