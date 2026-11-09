import { describe, expect, it } from 'vitest'
import { POLL_SECONDS, isStravaClientId, isStravaClientSecret, retryDelaySeconds, stravaActivityLink, stravaConnectOutcomeWords, stravaExternalId, stravaUploadWords } from './strava'

describe('the name a ride is uploaded under', () => {
  it('is the ride’s id with the app’s name in front, so Strava can tell a second upload from the first', () => {
    expect(stravaExternalId('0f6c1d3e-2b9a-4c58-9d7e-1a2b3c4d5e6f')).toBe('openhammy-0f6c1d3e-2b9a-4c58-9d7e-1a2b3c4d5e6f.fit')
  })
})

describe('the app’s credentials', () => {
  it('takes a numeric client id', () => {
    expect(isStravaClientId('123456')).toBe(true)
    for (const bad of ['', '12', '12 34', 'abc123', '1234567890123']) expect(isStravaClientId(bad)).toBe(false)
  })

  it('takes a client secret of letters and digits', () => {
    expect(isStravaClientSecret('a'.repeat(40))).toBe(true)
    for (const bad of ['', 'short', 'has space in it 0123456789', `${'a'.repeat(40)}\n`, 'a'.repeat(129)]) expect(isStravaClientSecret(bad)).toBe(false)
  })
})

describe('the wait between tries', () => {
  it('starts at 15 seconds and doubles', () => {
    expect([1, 2, 3, 4, 5].map(retryDelaySeconds)).toEqual([15, 30, 60, 120, 240])
  })

  it('never goes over an hour, however long Strava is away', () => {
    expect(retryDelaySeconds(9)).toBe(3600)
    expect(retryDelaySeconds(10_000)).toBe(3600)
  })

  it('treats no failures as the first', () => {
    expect(retryDelaySeconds(0)).toBe(15)
  })

  it('asks Strava about a file ten seconds after sending it', () => {
    expect(POLL_SECONDS).toBe(10)
  })
})

describe('the words a rider reads', () => {
  const upload = (state: Parameters<typeof stravaUploadWords>[0] extends infer U ? (U extends { state: infer S } ? S : never) : never, attempts = 0) => ({
    rideId: 'r',
    state,
    activityId: null,
    attempts,
    nextAttemptAt: null,
    detail: null,
  })

  it('says each state of an upload', () => {
    expect(stravaUploadWords(null)).toBe('Not on Strava')
    expect(stravaUploadWords(upload('queued'))).toBe('Waiting to upload')
    expect(stravaUploadWords(upload('queued', 2))).toBe('Waiting to try again')
    expect(stravaUploadWords(upload('processing'))).toBe('Strava is processing it')
    expect(stravaUploadWords(upload('uploaded'))).toBe('On Strava')
    expect(stravaUploadWords(upload('failed'))).toBe('Strava refused the file')
    expect(stravaUploadWords(upload('reconnect'))).toBe('Reconnect Strava to upload')
  })

  it('links to the activity, or to the rider’s activities when Strava named none', () => {
    expect(stravaActivityLink(123)).toBe('https://www.strava.com/activities/123')
    expect(stravaActivityLink(null)).toBe('https://www.strava.com/athlete/training')
  })

  it('has a sentence for each way the connection can fail, and none for success', () => {
    expect(stravaConnectOutcomeWords('connected')).toBeNull()
    for (const outcome of ['denied', 'scope', 'expired', 'taken', 'rejected', 'unavailable', 'anything else']) expect(stravaConnectOutcomeWords(outcome)).toEqual(expect.any(String))
  })
})
