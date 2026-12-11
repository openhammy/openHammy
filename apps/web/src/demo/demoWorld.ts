// The demo's whole server, in the browser: the same in-memory fakes the tests run the app on, filled with
// a believable household. Nothing here is a recording or a real person. Dates are relative to `now`, so the
// demo always looks like it is in the middle of a training block. A fresh world is made on every page load,
// so a reload (or "Reset demo") puts everything back.
import {
  type Catalog,
  type LibraryWorkout,
  type Rider,
  type Slot,
  type StravaUpload,
  emptyDetails,
  makeWorkout,
  newWeightEntry,
  planDayOf,
  repeat,
  steady,
  timestampOf,
  withAge,
  withGoals,
  withUnit,
  withWeight,
  workoutToJSON,
} from '@openhammy/domain'
import { parseRideDetail } from '@openhammy/domain/rideRows'
import type { AccountIdentity } from '@openhammy/domain'
import { FakeBackend } from '../auth/fakeBackend'
import { FakeHistory } from '../history/fakeHistory'
import { FakeLibrary } from '../library/fakeLibrary'
import { FakePlan } from '../plan/fakePlan'
import { FakeProfileBackend } from '../profile/fakeProfileBackend'
import { IntervalsBackendError } from '../intervals/backend'
import { FakeIntervals } from '../intervals/fakeIntervals'
import { StravaBackendError } from '../strava/backend'
import { FakeStrava } from '../strava/fakeStrava'
import { FakeSystem } from '../system/fakeSystem'
import { syntheticRide } from './syntheticRide'

const DAY = 24 * 60 * 60 * 1000

export const demoHouseholdId = 'demo-household'

export const demoRiders: readonly Rider[] = [
  { id: 'rider-alex', slot: 1 as Slot, name: 'Alex' },
  { id: 'rider-sam', slot: 2 as Slot, name: 'Sam' },
]

/** Signing out of a demo only asks "Who's riding?" again: there is no password to give. */
class DemoBackend extends FakeBackend {
  override signOut(): Promise<void> {
    return this.signedOutAndBackIn()
  }

  override signOutEverywhere(): Promise<void> {
    return this.signedOutAndBackIn()
  }

  private signedOutAndBackIn(): Promise<void> {
    const identity: AccountIdentity = { id: this.householdId }
    this.session = null
    this.emit('signedOut', null)
    this.session = identity
    // After the store has dropped the session (it does so once this call returns), so the rider is signed in again at once.
    setTimeout(() => this.emit('signedIn', identity), 0)
    return Promise.resolve()
  }
}

/** Strava is "set up" with Alex connected, so the screens show a connected account. Connecting someone else needs the real Strava, which a demo never calls. */
class DemoStrava extends FakeStrava {
  override authorize(): Promise<string> {
    return Promise.reject(new StravaBackendError('strava_unavailable'))
  }
}

/** intervals.icu starts not connected; connecting needs the real intervals.icu, which a demo never calls. */
class DemoIntervals extends FakeIntervals {
  override connect(): Promise<never> {
    return Promise.reject(new IntervalsBackendError('intervals_unavailable'))
  }
}

export interface DemoWorld {
  readonly now: Date
  readonly backend: DemoBackend
  readonly library: FakeLibrary
  readonly plan: FakePlan
  readonly history: FakeHistory
  readonly profile: FakeProfileBackend
  readonly system: FakeSystem
  readonly strava: DemoStrava
  readonly intervals: DemoIntervals
  readonly catalog: Catalog
}

interface RidePlan {
  readonly daysAgo: number
  readonly workout: string
  readonly stopAt?: number
  /** Ridden from a plan entry (and so Done in the Plan). */
  readonly planned: boolean
}

const alexRides: readonly RidePlan[] = [
  { daysAgo: 1, workout: 'end', planned: true },
  { daysAgo: 2, workout: 'rec', planned: true },
  { daysAgo: 4, workout: 'ss', planned: true },
  { daysAgo: 6, workout: 'vo', stopAt: 0.8, planned: true },
  { daysAgo: 8, workout: 'end', planned: false },
  { daysAgo: 9, workout: 'tempo', planned: true },
  { daysAgo: 11, workout: 'th', planned: true },
  { daysAgo: 13, workout: 'end', planned: false },
  { daysAgo: 15, workout: 'ss', planned: false },
  { daysAgo: 18, workout: 'vo', planned: false },
  { daysAgo: 20, workout: 'th', planned: false },
  { daysAgo: 23, workout: 'tempo', planned: false },
  { daysAgo: 26, workout: 'end', planned: false },
  { daysAgo: 29, workout: 'ss', planned: false },
  { daysAgo: 33, workout: 'ou', planned: false },
  { daysAgo: 37, workout: 'th', planned: false },
  { daysAgo: 41, workout: 'end', planned: false },
]

const samRides: readonly RidePlan[] = [
  { daysAgo: 2, workout: 'end', planned: true },
  { daysAgo: 5, workout: 'tempo', planned: true },
  { daysAgo: 9, workout: 'ss', planned: false },
  { daysAgo: 14, workout: 'end', planned: false },
]

/** The FTP in effect `daysAgo` days back: a rider's FTP went up over the last four months. */
const ftpThen = (ftps: readonly [number, number, number], daysAgo: number): number => (daysAgo > 60 ? ftps[0] : daysAgo > 14 ? ftps[1] : ftps[2])

/** Alex's own workouts, saved in My workouts. */
function myWorkouts(): { id: string; name: string; focus: string; detail: string; workout: ReturnType<typeof makeWorkout> }[] {
  return [
    {
      id: 'mine-hills',
      name: 'Hill repeats 5×6',
      focus: 'Threshold',
      detail: 'Five six-minute climbs just under threshold, with easy spinning between.',
      workout: makeWorkout([steady(600, 0.5, { name: 'Warm-up' }), repeat(5, [steady(360, 0.97, { name: 'Climb', cadence: { min: 65, max: 75 } }), steady(240, 0.5, { name: 'Recover' })]), steady(300, 0.45, { name: 'Cool-down' })]),
    },
    {
      id: 'mine-long',
      name: 'Sunday long and steady',
      focus: 'Endurance',
      detail: 'Ninety minutes in the endurance zone. Keep it conversational.',
      workout: makeWorkout([steady(600, 0.5, { name: 'Warm-up' }), steady(4200, 0.66, { name: 'Steady' }), steady(600, 0.45, { name: 'Cool-down' })]),
    },
    {
      id: 'mine-lunch',
      name: 'Lunch break 30',
      focus: 'Tempo',
      detail: 'Half an hour: two tempo blocks, a shower and back at the desk.',
      workout: makeWorkout([steady(300, 0.5, { name: 'Warm-up' }), repeat(2, [steady(600, 0.82, { name: 'Tempo' }), steady(120, 0.5, { name: 'Easy' })]), steady(180, 0.45, { name: 'Cool-down' })]),
    },
  ]
}

export async function createDemoWorld(catalog: Catalog, now: Date = new Date()): Promise<DemoWorld> {
  const at = (daysAgo: number, hour = 18, minute = 30): Date => {
    const date = new Date(now.getTime() - daysAgo * DAY)
    date.setHours(hour, minute, 0, 0)
    return date
  }
  const curated = (id: string): LibraryWorkout => {
    const found = catalog.library.find((workout) => workout.id === id)
    if (found === undefined) throw new Error(`The catalog has no workout ${id}.`)
    return found
  }
  const mine = myWorkouts()

  // The household and who is in it.
  const backend = new DemoBackend()
  backend.password = 'demo'
  backend.session = { id: backend.householdId }
  backend.ridersByHousehold.set(backend.householdId, [...demoRiders])

  const library = new FakeLibrary()
  const plan = new FakePlan()
  const history = new FakeHistory()
  const profile = new FakeProfileBackend()
  const system = new FakeSystem()
  const strava = new DemoStrava()
  const intervals = new DemoIntervals()

  // Profile details and the FTP history.
  const alexFtp = [232, 241, 248] as const
  const samFtp = [178, 184, 190] as const
  const people = [
    { rider: demoRiders[0]!, ftps: alexFtp, kilograms: 72.4, age: 36, goals: ['raise_ftp', 'climb_better'], unit: 'metric' as const },
    { rider: demoRiders[1]!, ftps: samFtp, kilograms: 64.8, age: 31, goals: ['get_faster'], unit: 'metric' as const },
  ]
  for (const { rider, ftps, kilograms, age, goals, unit } of people) {
    let details = withUnit(emptyDetails, unit)
    details = withAge(details, age)
    details = withGoals(details, goals)
    details = withWeight(details, newWeightEntry(kilograms + 1.6, timestampOf(at(120)), `${rider.id}-w1`))
    details = withWeight(details, newWeightEntry(kilograms, timestampOf(at(10)), `${rider.id}-w2`))
    details = { ...details, onboardedAt: timestampOf(at(120)), heartRateConsent: { isGranted: true, answeredAt: timestampOf(at(120)), erasedThrough: null } }
    profile.rows.set(rider.id, { revision: 4, details })
    profile.ftp.set(rider.id, [
      { id: `${rider.id}-ftp-1`, date: timestampOf(at(120)), watts: ftps[0] },
      { id: `${rider.id}-ftp-2`, date: timestampOf(at(45)), watts: ftps[1] },
      { id: `${rider.id}-ftp-3`, date: timestampOf(at(12)), watts: ftps[2] },
    ])
  }
  // The library reads one FTP for the signed-in rider; the app asks per rider, so both are the current ones.
  library.ftpWatts = alexFtp[2]
  // An AI app suggested a higher FTP for Alex: the Profile shows it to accept or dismiss.
  profile.aiSuggestions.set(demoRiders[0]!.id, [
    { id: 'suggestion-1', watts: 254, reason: 'Your last three threshold sessions were ridden at 97 to 100 percent of target with room to spare. 254 W would keep them hard and honest.', createdAt: timestampOf(at(1, 9, 5)) },
  ])

  // Alex's own workouts and two collections.
  for (const [index, item] of mine.entries()) {
    library.seed(demoRiders[0]!.id, { id: item.id, name: item.name, focus: item.focus, detail: item.detail, document: workoutToJSON(item.workout), createdAt: timestampOf(at(60 - index)) })
  }
  const snapshotOf = (id: string) => {
    const workout = curated(id)
    return { source: 'library', id: workout.id, name: workout.name, focus: workout.focus, detail: workout.detail, workout: workoutToJSON(workout.document) }
  }
  const mineSnapshot = (id: string) => {
    const item = mine.find((candidate) => candidate.id === id)!
    return { source: 'mine', id: item.id, name: item.name, focus: item.focus, detail: item.detail, workout: workoutToJSON(item.workout) }
  }
  library.seedCollection(demoRiders[0]!.id, {
    id: 'collection-spring',
    name: 'Spring build',
    goal: 'raise_ftp',
    createdAt: timestampOf(at(30)),
    document: {
      schemaVersion: 1,
      about: 'Four weeks that mix sweet spot and threshold with one long steady ride, ahead of the first events.',
      items: [
        { id: 'item-1', source: { kind: 'curated', id: 'ss' }, snapshot: snapshotOf('ss') },
        { id: 'item-2', source: { kind: 'curated', id: 'tempo' }, snapshot: snapshotOf('tempo') },
        { id: 'item-3', source: { kind: 'curated', id: 'th' }, snapshot: snapshotOf('th') },
        { id: 'item-4', source: { kind: 'mine', id: 'mine-hills' }, snapshot: mineSnapshot('mine-hills') },
        { id: 'item-5', source: { kind: 'mine', id: 'mine-long' }, snapshot: mineSnapshot('mine-long') },
      ],
    },
  })
  library.seedCollection(demoRiders[0]!.id, {
    id: 'collection-short',
    name: 'Short on time',
    goal: null,
    createdAt: timestampOf(at(14)),
    document: {
      schemaVersion: 1,
      about: 'Rides under 45 minutes for the days that get away.',
      items: [
        { id: 'item-1', source: { kind: 'mine', id: 'mine-lunch' }, snapshot: mineSnapshot('mine-lunch') },
        { id: 'item-2', source: { kind: 'curated', id: 'sprint' }, snapshot: snapshotOf('sprint') },
        { id: 'item-3', source: { kind: 'curated', id: 'rec' }, snapshot: snapshotOf('rec') },
      ],
    },
  })

  // Rides, each worked out by the real encoder, and the plan entries they were ridden from.
  const ridesOf: readonly [Rider, readonly RidePlan[], readonly [number, number, number]][] = [
    [demoRiders[0]!, alexRides, alexFtp],
    [demoRiders[1]!, samRides, samFtp],
  ]
  let counter = 0
  for (const [rider, rides, ftps] of ridesOf) {
    for (const ride of rides) {
      counter += 1
      const id = `00000000-0000-4000-8000-${String(counter).padStart(12, '0')}`
      const workout = curated(ride.workout)
      const entryId = `plan-${rider.id}-${counter}`
      const synthetic = await syntheticRide({
        id,
        profileId: rider.id,
        startedAt: at(ride.daysAgo, 18, 10 + (counter % 5) * 7),
        workout,
        ftpWatts: ftpThen(ftps, ride.daysAgo),
        ...(ride.stopAt === undefined ? {} : { stopAt: ride.stopAt }),
        seed: counter * 7919,
        ...(ride.planned ? { planEntryId: entryId } : {}),
      })
      const path = `demo/${rider.id}/${id}`
      history.add(rider.id, parseRideDetail({ ...synthetic.row, samples_path: path }))
      history.objects.set(path, synthetic.samples)
      if (ride.planned) {
        plan.seed(rider.id, {
          id: entryId,
          day: planDayOf(at(ride.daysAgo)),
          workoutSource: 'library',
          workoutId: workout.id,
          name: workout.name,
          focus: workout.focus,
          detail: workout.detail,
          document: workoutToJSON(workout.document),
          rideId: id,
        })
      }
    }
  }

  // What is still to come: today's ride and the days after it.
  const ahead: { daysAhead: number; source: 'library' | 'mine'; id: string }[] = [
    { daysAhead: 0, source: 'library', id: 'ss' },
    { daysAhead: 2, source: 'library', id: 'end' },
    { daysAhead: 3, source: 'library', id: 'tempo' },
    { daysAhead: 5, source: 'mine', id: 'mine-hills' },
    { daysAhead: 6, source: 'mine', id: 'mine-long' },
    { daysAhead: 9, source: 'library', id: 'vo' },
    { daysAhead: 11, source: 'library', id: 'th' },
  ]
  for (const [index, entry] of ahead.entries()) {
    const day = planDayOf(new Date(now.getTime() + entry.daysAhead * DAY))
    if (entry.source === 'library') {
      const workout = curated(entry.id)
      plan.seed(demoRiders[0]!.id, { id: `plan-ahead-${index}`, day, workoutSource: 'library', workoutId: workout.id, name: workout.name, focus: workout.focus, detail: workout.detail, document: workoutToJSON(workout.document) })
    } else {
      const item = mine.find((candidate) => candidate.id === entry.id)!
      plan.seed(demoRiders[0]!.id, { id: `plan-ahead-${index}`, day, workoutSource: 'mine', workoutId: item.id, name: item.name, focus: item.focus, detail: item.detail, document: workoutToJSON(item.workout) })
    }
  }
  for (const [index, entry] of [
    { daysAhead: 0, id: 'end' },
    { daysAhead: 2, id: 'ss' },
    { daysAhead: 4, id: 'tempo' },
  ].entries()) {
    const workout = curated(entry.id)
    plan.seed(demoRiders[1]!.id, { id: `plan-ahead-sam-${index}`, day: planDayOf(new Date(now.getTime() + entry.daysAhead * DAY)), workoutSource: 'library', workoutId: workout.id, name: workout.name, focus: workout.focus, detail: workout.detail, document: workoutToJSON(workout.document) })
  }
  plan.goals = ['raise_ftp', 'climb_better']

  // The rest of the household's server.
  system.version = 'demo'
  system.checkUpdates = false
  system.addresses = { local: null, remote: ['https://openhammy.example.ts.net/mcp'] }
  system.tokens = [{ id: 'token-demo', name: 'My AI assistant', createdAt: timestampOf(at(20)), lastUsedAt: timestampOf(at(1, 9, 4)) }]
  system.callsByToken.set('token-demo', [
    { at: timestampOf(at(1, 9, 5)), tool: 'suggest_ftp', riderId: demoRiders[0]!.id, outcome: 'ok', detail: 'FTP suggestion 254 W' },
    { at: timestampOf(at(1, 9, 4)), tool: 'list_rides', riderId: demoRiders[0]!.id, outcome: 'ok' },
  ])
  strava.setUp({ [demoRiders[0]!.id]: 'Alex R.' })
  const uploaded: StravaUpload = { rideId: '00000000-0000-4000-8000-000000000001', state: 'uploaded', activityId: 1, attempts: 0, nextAttemptAt: null, detail: null }
  strava.uploadsByProfile.set(demoRiders[0]!.id, [uploaded])

  return { now, backend, library, plan, history, profile, system, strava, intervals, catalog }
}
