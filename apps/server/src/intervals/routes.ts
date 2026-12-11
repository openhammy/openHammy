import type { IntervalsStatus, IntervalsUpload } from '@openhammy/domain'
import type { Hono } from 'hono'
import type { AppEnv, Services } from '../app'
import { requireProfile } from '../sync/profiles'
import { rideIdParam } from '../sync/rides'
import { readObject } from '../validate'

const wireStatus = (status: IntervalsStatus) => ({
  connected: status.connected,
  athlete_name: status.athleteName,
  connected_at: status.connectedAt,
  reconnect_needed: status.reconnectNeeded,
})

const wireUpload = (upload: IntervalsUpload) => ({
  ride_id: upload.rideId,
  state: upload.state,
  activity_id: upload.activityId,
  attempts: upload.attempts,
  next_attempt_at: upload.nextAttemptAt,
  detail: upload.detail,
})

/** `/api/intervals/*`: each rider's connection with their own intervals.icu account and their uploads. All of it needs a sign-in. */
export function registerIntervalsRoutes(api: Hono<AppEnv>, services: Services): void {
  const { db, intervals } = services

  api.get('/intervals/profiles/:profile', (c) => c.json(wireStatus(intervals.status(requireProfile(db, c.req.param('profile'))))))

  api.put('/intervals/profiles/:profile/connection', async (c) => {
    const profile = requireProfile(db, c.req.param('profile'))
    const body = await readObject(c)
    await intervals.connect(profile, body['api_key'], body['time_zone'])
    return c.json(wireStatus(intervals.status(profile)))
  })

  api.delete('/intervals/profiles/:profile/connection', async (c) => {
    const profile = requireProfile(db, c.req.param('profile'))
    await intervals.disconnect(profile)
    return c.json(wireStatus(intervals.status(profile)))
  })

  api.get('/intervals/profiles/:profile/uploads', (c) => c.json({ uploads: intervals.uploads(requireProfile(db, c.req.param('profile'))).map(wireUpload) }))

  api.post('/intervals/profiles/:profile/rides/:ride/upload', async (c) => {
    const profile = requireProfile(db, c.req.param('profile'))
    const body = await readObject(c)
    return c.json({ upload: wireUpload(intervals.requestUpload(profile, rideIdParam(c.req.param('ride')), body['time_zone'])) })
  })
}
