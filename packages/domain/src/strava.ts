// What the server and the web app agree on about Strava: the shapes the API sends, the rules for the
// app's credentials, the name a ride is uploaded under, the wait between tries and the words the
// rider reads. Nothing here talks to Strava or to storage.

/** The one permission openHammy asks for: to add activities. It never reads from Strava. */
export const STRAVA_SCOPE = 'activity:write'

/** Strava's address for a ride's page, which the app links to ("View on Strava"). */
export const STRAVA_ACTIVITY_URL = 'https://www.strava.com/activities/'

/** Where the household creates the app that openHammy connects through. */
export const STRAVA_API_SETTINGS_URL = 'https://www.strava.com/settings/api'

/** The name Strava remembers a ride's file by, so uploading it twice is answered as a duplicate. */
export const stravaExternalId = (rideId: string): string => `openhammy-${rideId}.fit`

// MARK: Credentials

const CLIENT_ID_PATTERN = /^[0-9]{3,12}$/u
const CLIENT_SECRET_PATTERN = /^[A-Za-z0-9]{16,128}$/u

/** Strava's client id is a number. */
export const isStravaClientId = (value: string): boolean => CLIENT_ID_PATTERN.test(value)

/** The client secret is a run of letters and digits (Strava's are 40 hex characters). */
export const isStravaClientSecret = (value: string): boolean => CLIENT_SECRET_PATTERN.test(value)

// MARK: The wire

/** Whether the household has entered its Strava app, and what it needs to type into Strava. The secret is never part of it. */
export interface StravaAppStatus {
  readonly configured: boolean
  /** The client id the household saved; it is public. Null until it is saved. */
  readonly clientId: string | null
  /** The host Strava's "Authorization Callback Domain" must hold, such as openhammy.tail1234.ts.net. */
  readonly callbackDomain: string
  /** The full address Strava sends the browser back to. */
  readonly redirectUri: string
}

/** One rider's Strava standing. */
export interface StravaStatus {
  /** The household has entered its Strava app, so Connect can start. */
  readonly configured: boolean
  readonly connected: boolean
  readonly athleteName: string | null
  readonly connectedAt: string | null
  /** Strava stopped accepting this rider's connection and rides are waiting for them to connect again. */
  readonly reconnectNeeded: boolean
  /** How many other riders of the household are connected: the second one needs the app's capacity raised. */
  readonly othersConnected: number
}

/**
 * Where a ride stands:
 * - `queued`: waiting to be sent (or to be tried again);
 * - `processing`: Strava has the file and is working on it;
 * - `uploaded`: it is on Strava;
 * - `failed`: Strava refused the file; the rider can try again;
 * - `reconnect`: waiting for the rider to connect Strava again.
 */
export type StravaUploadState = 'queued' | 'processing' | 'uploaded' | 'failed' | 'reconnect'

export interface StravaUpload {
  readonly rideId: string
  readonly state: StravaUploadState
  /** Strava's id for the activity; null until it exists, and for a duplicate Strava did not name. */
  readonly activityId: number | null
  /** How many tries in a row failed. */
  readonly attempts: number
  readonly nextAttemptAt: string | null
  /** Why `failed`: Strava's own words, cut short. */
  readonly detail: string | null
}

// MARK: Waiting

const FIRST_RETRY_SECONDS = 15
const LONGEST_RETRY_SECONDS = 60 * 60

/** The wait before try number `attempts` + 1 after `attempts` failures in a row: 15 s, 30 s, 60 s, doubling, never over an hour. */
export function retryDelaySeconds(attempts: number): number {
  const failures = Math.max(1, Math.floor(attempts))
  // 2 ** 12 already passes the cap, so a long run of failures can't overflow.
  return Math.min(FIRST_RETRY_SECONDS * 2 ** Math.min(failures - 1, 12), LONGEST_RETRY_SECONDS)
}

/** How long after sending a file to ask Strava whether it is done. */
export const POLL_SECONDS = 10

// MARK: Wording

/** The words under a ride on its page. */
export function stravaUploadWords(upload: StravaUpload | null): string {
  if (upload === null) return 'Not on Strava'
  switch (upload.state) {
    case 'queued':
      return upload.attempts > 0 ? 'Waiting to try again' : 'Waiting to upload'
    case 'processing':
      return 'Strava is processing it'
    case 'uploaded':
      return 'On Strava'
    case 'failed':
      return 'Strava refused the file'
    case 'reconnect':
      return 'Reconnect Strava to upload'
  }
}

/** The text of a link to the ride on Strava. Strava's brand rules prescribe these words. */
export const VIEW_ON_STRAVA = 'View on Strava'

/** The rider's activities, for an upload Strava called a duplicate without naming the activity. */
export const STRAVA_ACTIVITIES_URL = 'https://www.strava.com/athlete/training'

export const stravaActivityLink = (activityId: number | null): string => (activityId === null ? STRAVA_ACTIVITIES_URL : `${STRAVA_ACTIVITY_URL}${activityId}`)

/** What a rider reads for each reason the connection did not happen, as the callback page reports it. */
export function stravaConnectOutcomeWords(outcome: string): string | null {
  switch (outcome) {
    case 'connected':
      return null
    case 'denied':
      return 'You didn’t allow openHammy to add activities, so nothing was connected.'
    case 'scope':
      return 'Strava needs permission to add activities. Connect again and leave the permission to upload activities switched on.'
    case 'expired':
      return 'That sign-in took too long, or came from another browser. Try Connect with Strava again.'
    case 'taken':
      return 'That Strava athlete is already connected to another rider.'
    case 'rejected':
      return 'Strava didn’t accept the connection. Check the Client ID and Client Secret, and that the callback domain matches.'
    case 'unavailable':
      return 'Strava couldn’t be reached. Try again in a moment.'
    default:
      return 'The connection with Strava did not finish. Try again.'
  }
}
