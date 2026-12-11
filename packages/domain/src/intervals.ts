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

// MARK: Planned workouts
//
// A planned workout lives in openHammy's Plan and on the rider's intervals.icu calendar. Each side edits
// only what it made: an entry openHammy made is sent out, moved and removed from here, and an event
// intervals.icu made is read into the Plan and left alone by openHammy.

/** The id intervals.icu remembers a planned workout by. */
export const intervalsPlanExternalId = (entryId: string): string => `openhammy-plan-${entryId}`

/** Whether an event's external id marks it as one openHammy made, which is never read back into the Plan. */
export const isOpenHammyEventId = (externalId: unknown): boolean => typeof externalId === 'string' && externalId.startsWith('openhammy-')

/** The id of the Plan entry an intervals.icu event becomes, fixed by the event so a later read finds the same entry. */
export const pulledEntryId = (eventId: string): string => `intervals-${eventId}`

/** The days a read of the calendar covers: a week back to four weeks ahead. */
export const INTERVALS_PLAN_DAYS_BACK = 7
export const INTERVALS_PLAN_DAYS_AHEAD = 28

/** Where a Plan entry came from, which says which side edits it. */
export type PlanOwner = 'openhammy' | 'intervals'

export const planOwner = (madeBy: string | null | undefined): PlanOwner => (madeBy === 'intervals' ? 'intervals' : 'openhammy')

/** The words on an entry that intervals.icu made. */
export const FROM_INTERVALS = 'intervals.icu'

/** The words when a rider tries to change an entry that intervals.icu made. */
export const EDIT_ON_INTERVALS = 'This workout comes from intervals.icu. Change or remove it there.'

/** What the worker does for an entry openHammy made. */
export type PlanSendAction = 'create' | 'update' | 'delete' | 'none'

/** An entry openHammy made, as far as sending it needs to know. */
export interface SendableEntry {
  /** The entry's day, YYYY-MM-DD. */
  readonly day: string
  readonly removed: boolean
  /** A ride has been ridden for it. */
  readonly ridden: boolean
  /** Changes whenever the day or the workout does, so a change is told from no change. */
  readonly key: string
}

/** What was last done for the entry at intervals.icu; null when nothing was. */
export interface SentEvent {
  readonly hasEvent: boolean
  readonly sentKey: string | null
  /** The event was deleted on intervals.icu: openHammy keeps its entry and sends nothing more for it. */
  readonly detached: boolean
  /** intervals.icu refused this key of the entry, or it could not be turned into a file: it is not sent again until the entry changes. */
  readonly failedKey: string | null
}

/**
 * What to do at intervals.icu for an entry openHammy made. Entries from the connection day on are sent; a
 * ridden entry's event stays as it is; a removal deletes the event; an event deleted on intervals.icu is
 * not made again.
 */
export function planSendAction(entry: SendableEntry, sent: SentEvent | null, connectedDay: string): PlanSendAction {
  if (sent === null) return entry.removed || entry.ridden || entry.day < connectedDay ? 'none' : 'create'
  if (sent.detached || entry.ridden) return 'none'
  if (entry.removed) return sent.hasEvent ? 'delete' : 'none'
  if (sent.failedKey === entry.key) return 'none'
  if (!sent.hasEvent) return 'create'
  return sent.sentKey === entry.key ? 'none' : 'update'
}

/** A calendar event's cycling sports: the ones a ride on a trainer can follow. */
const RIDE_TYPE = /Ride$|^Cyclocross$/u

/** Why openHammy leaves an event out of the Plan, or null when it can ride it. `hasFile` is whether intervals.icu gave a FIT workout. */
export function eventSkipReason(event: { readonly type: unknown; readonly hasFile: boolean }): string | null {
  if (typeof event.type === 'string' && event.type !== '' && !RIDE_TYPE.test(event.type)) return `It is a ${event.type.toLowerCase()} workout, and openHammy plans rides`
  if (!event.hasFile) return 'It has no steps to ride'
  return null
}

/** One workout that is not going the other way, for the list in Plan. */
export interface PlanSyncSkip {
  readonly direction: 'in' | 'out'
  readonly day: string
  readonly name: string
  readonly reason: string
}
