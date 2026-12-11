import type { Hono } from 'hono'
import type { AppEnv, Services } from '../app'
import { readObject } from '../validate'
import { pullChanges, readCursor, readLimit } from './changes'
import { pushDetails } from './details'
import { pushCollection, pushPlanEntry, pushWorkout } from './documents'
import { addFtpEntry, recordDecision } from './ftp'
import { deleteRide, putRide, putSamples, readSamples, rideIdParam } from './rides'
import { addProfile, listProfiles, renameProfileById, requireProfile } from './profiles'
import { wireProfile } from './rows'

/** A compare-and-set answer as HTTP: 200 when applied, 409 with the stored row when someone else changed it first. */
const answer = (outcome: { status: 'ok' | 'conflict' }): 200 | 409 => (outcome.status === 'ok' ? 200 : 409)

/** The household's profiles and everything that belongs to one: `/api/profiles` and below. All of it needs a sign-in. */
export function registerProfileRoutes(api: Hono<AppEnv>, services: Services): void {
  const { db, clock, newId } = services

  api.get('/profiles', (c) => c.json({ profiles: listProfiles(db).map(wireProfile) }))

  api.post('/profiles', async (c) => {
    const { profile, created } = addProfile(db, clock(), newId, await readObject(c))
    return c.json({ profile }, created ? 201 : 200)
  })

  api.patch('/profiles/:profile', async (c) => {
    const id = requireProfile(db, c.req.param('profile'))
    return c.json({ profile: renameProfileById(db, id, await readObject(c)) })
  })

  api.get('/profiles/:profile/changes', (c) => {
    const id = requireProfile(db, c.req.param('profile'))
    return c.json(pullChanges(db, id, readCursor(c.req.query('after')), readLimit(c.req.query('limit'))))
  })

  api.put('/profiles/:profile/details', async (c) => {
    const id = requireProfile(db, c.req.param('profile'))
    const outcome = pushDetails(db, clock(), id, await readObject(c))
    if (outcome.status === 'ok') services.intervals.bodyChanged(id)
    return c.json(outcome, answer(outcome))
  })

  api.post('/profiles/:profile/ftp-entries', async (c) => {
    const id = requireProfile(db, c.req.param('profile'))
    const entry = addFtpEntry(db, clock(), id, await readObject(c))
    services.intervals.bodyChanged(id)
    return c.json({ status: 'ok', entry })
  })

  api.post('/profiles/:profile/ftp-test-decisions/:ride', async (c) => {
    const id = requireProfile(db, c.req.param('profile'))
    return c.json({ status: 'ok', decision: recordDecision(db, id, c.req.param('ride'), await readObject(c)) })
  })

  api.put('/profiles/:profile/workouts/:id', async (c) => {
    const profile = requireProfile(db, c.req.param('profile'))
    const outcome = pushWorkout(db, clock(), profile, c.req.param('id'), await readObject(c))
    return c.json(outcome, answer(outcome))
  })

  api.put('/profiles/:profile/plan-entries/:id', async (c) => {
    const profile = requireProfile(db, c.req.param('profile'))
    const outcome = pushPlanEntry(db, clock(), profile, c.req.param('id'), await readObject(c))
    if (outcome.status === 'ok') services.intervals.planChanged(profile)
    return c.json(outcome, answer(outcome))
  })

  api.put('/profiles/:profile/collections/:id', async (c) => {
    const profile = requireProfile(db, c.req.param('profile'))
    const outcome = pushCollection(db, clock(), profile, c.req.param('id'), await readObject(c))
    return c.json(outcome, answer(outcome))
  })

  // A finished ride: its samples first (gzip, with their SHA-256 in X-Content-SHA256), then its row.
  api.put('/profiles/:profile/rides/:id/samples', async (c) => {
    const profile = requireProfile(db, c.req.param('profile'))
    const bytes = new Uint8Array(await c.req.arrayBuffer())
    return c.json(putSamples(db, clock(), profile, rideIdParam(c.req.param('id')), bytes, c.req.header('x-content-sha256')))
  })

  api.get('/profiles/:profile/rides/:id/samples', (c) => {
    const profile = requireProfile(db, c.req.param('profile'))
    const { bytes, sha256 } = readSamples(db, profile, rideIdParam(c.req.param('id')))
    return c.body(new Uint8Array(bytes), 200, { 'Content-Type': 'application/gzip', 'X-Content-SHA256': sha256, 'Content-Length': String(bytes.length) })
  })

  api.put('/profiles/:profile/rides/:id', async (c) => {
    const profile = requireProfile(db, c.req.param('profile'))
    const rideId = rideIdParam(c.req.param('id'))
    const outcome = putRide(db, clock(), profile, rideId, await readObject(c))
    // A ride ridden since the rider connected Strava goes up by itself. Strava's trouble never fails a save.
    if (outcome.status === 'ok') {
      try {
        services.strava.enqueueNew(profile, rideId)
      } catch {
        // the rider can still use Upload to Strava
      }
      try {
        services.intervals.enqueueNew(profile, rideId)
      } catch {
        // the rider can still use Upload to intervals.icu
      }
    }
    return c.json(outcome)
  })

  api.delete('/profiles/:profile/rides/:id', (c) => {
    const profile = requireProfile(db, c.req.param('profile'))
    const rideId = rideIdParam(c.req.param('id'))
    const outcome = deleteRide(db, clock(), profile, rideId)
    services.strava.forgetRide(profile, rideId)
    services.intervals.forgetRide(profile, rideId)
    return c.json(outcome)
  })
}
