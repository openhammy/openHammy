import { describe, expect, it } from 'vitest'
import { type IntervalsUpload, intervalsActivityLink, intervalsExternalId, intervalsUploadWords, isIntervalsApiKey } from './intervals'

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
