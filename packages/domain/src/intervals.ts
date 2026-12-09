// What the server and the web app agree on about intervals.icu: the shapes the API sends, the rule for
// the rider's API key, the name a ride is uploaded under and the words the rider reads. Nothing here
// talks to intervals.icu or to storage. The wait between tries is Strava's (`retryDelaySeconds`).

/** Where a rider finds their API key: Settings, Developer Settings. */
export const INTERVALS_SETTINGS_URL = 'https://intervals.icu/settings'

/** intervals.icu's address for an activity's page, which the app links to. */
export const INTERVALS_ACTIVITY_URL = 'https://intervals.icu/activities/'

/** The id intervals.icu remembers a ride by, so the same ride is recognised later. */
export const intervalsExternalId = (rideId: string): string => `openhammy-${rideId}`

const API_KEY_PATTERN = /^[A-Za-z0-9]{8,64}$/u

/** An intervals.icu API key is a run of letters and digits. */
export const isIntervalsApiKey = (value: string): boolean => API_KEY_PATTERN.test(value)

/** One rider's intervals.icu standing. The key is never part of it. */
export interface IntervalsStatus {
  readonly connected: boolean
  readonly athleteName: string | null
  readonly connectedAt: string | null
  /** intervals.icu stopped accepting this rider's key and rides are waiting for a new one. */
  readonly reconnectNeeded: boolean
}

/**
 * Where a ride stands:
 * - `queued`: waiting to be sent (or to be tried again);
 * - `uploaded`: it is on intervals.icu;
 * - `failed`: intervals.icu refused the file; the rider can try again;
 * - `reconnect`: waiting for the rider to connect again with a working key.
 */
export type IntervalsUploadState = 'queued' | 'uploaded' | 'failed' | 'reconnect'

export interface IntervalsUpload {
  readonly rideId: string
  readonly state: IntervalsUploadState
  /** intervals.icu's id for the activity, such as i123456; null until it exists, and for a duplicate it did not name. */
  readonly activityId: string | null
  /** How many tries in a row failed. */
  readonly attempts: number
  readonly nextAttemptAt: string | null
  /** Why `failed`: intervals.icu's own words, cut short. */
  readonly detail: string | null
}

/** The words under a ride on its page. */
export function intervalsUploadWords(upload: IntervalsUpload | null): string {
  if (upload === null) return 'Not on intervals.icu'
  switch (upload.state) {
    case 'queued':
      return upload.attempts > 0 ? 'Waiting to try again' : 'Waiting to upload'
    case 'uploaded':
      return 'On intervals.icu'
    case 'failed':
      return 'intervals.icu refused the file'
    case 'reconnect':
      return 'Reconnect intervals.icu to upload'
  }
}

/** The text of a link to the ride on intervals.icu. */
export const VIEW_ON_INTERVALS = 'View on intervals.icu'

/** The rider's activity list, for an upload intervals.icu called a duplicate without naming the activity. */
export const INTERVALS_ACTIVITIES_URL = 'https://intervals.icu/activities'

export const intervalsActivityLink = (activityId: string | null): string => (activityId === null ? INTERVALS_ACTIVITIES_URL : `${INTERVALS_ACTIVITY_URL}${encodeURIComponent(activityId)}`)
