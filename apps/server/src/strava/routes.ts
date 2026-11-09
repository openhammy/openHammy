import type { StravaStatus, StravaUpload } from '@openhammy/domain'
import type { Context, Hono } from 'hono'
import type { AppEnv, Services } from '../app'
import { requireProfile } from '../sync/profiles'
import { ownOrigin } from '../security/csrf'
import { readObject } from '../validate'
import { rideIdParam } from '../sync/rides'

/**
 * The address the rider's browser reaches the server at, for Strava to send it back to. Behind a proxy
 * that ends HTTPS (Tailscale Serve) the server can't see its public address, so a configured
 * OPENHAMMY_ORIGIN that matches the Host the request came to is used as it is.
 */
export function publicOrigin(c: Context, services: Pick<Services, 'config'>): string {
  const host = new URL(c.req.url).host
  const configured = services.config.allowedOrigins.find((origin) => new URL(origin).host === host) ?? (services.config.allowedOrigins.length === 1 ? services.config.allowedOrigins[0] : undefined)
  return configured ?? ownOrigin(c, services.config)
}

const wireStatus = (status: StravaStatus) => ({
  configured: status.configured,
  connected: status.connected,
  athlete_name: status.athleteName,
  connected_at: status.connectedAt,
  reconnect_needed: status.reconnectNeeded,
  others_connected: status.othersConnected,
})

const wireUpload = (upload: StravaUpload) => ({
  ride_id: upload.rideId,
  state: upload.state,
  activity_id: upload.activityId,
  attempts: upload.attempts,
  next_attempt_at: upload.nextAttemptAt,
  detail: upload.detail,
})

/** `/api/strava/*`: the household's Strava app, each rider's connection and their uploads. All of it needs a sign-in. */
export function registerStravaRoutes(api: Hono<AppEnv>, services: Services): void {
  const { db, strava } = services

  const appBody = (c: Context) => {
    const origin = publicOrigin(c, services)
    const clientId = strava.clientId()
    return { configured: clientId !== null, client_id: clientId, callback_domain: new URL(origin).hostname, redirect_uri: `${origin}/strava/callback` }
  }

  api.get('/strava/app', (c) => c.json(appBody(c)))

  api.put('/strava/app', async (c) => {
    const body = await readObject(c)
    strava.saveApp(body['client_id'], body['client_secret'])
    return c.json(appBody(c))
  })

  api.delete('/strava/app', (c) => {
    strava.removeApp()
    return c.json(appBody(c))
  })

  api.get('/strava/profiles/:profile', (c) => c.json(wireStatus(strava.status(requireProfile(db, c.req.param('profile'))))))

  api.post('/strava/profiles/:profile/authorize', async (c) => {
    const profile = requireProfile(db, c.req.param('profile'))
    const body = await readObject(c)
    const url = strava.beginAuthorize(profile, c.get('session').id, `${publicOrigin(c, services)}/strava/callback`, body['time_zone'])
    return c.json({ url })
  })

  api.delete('/strava/profiles/:profile/connection', async (c) => {
    const profile = requireProfile(db, c.req.param('profile'))
    await strava.disconnect(profile)
    return c.json(wireStatus(strava.status(profile)))
  })

  api.get('/strava/profiles/:profile/uploads', (c) => c.json({ uploads: strava.uploads(requireProfile(db, c.req.param('profile'))).map(wireUpload) }))

  api.post('/strava/profiles/:profile/rides/:ride/upload', async (c) => {
    const profile = requireProfile(db, c.req.param('profile'))
    const body = await readObject(c)
    return c.json({ upload: wireUpload(strava.requestUpload(profile, rideIdParam(c.req.param('ride')), body['time_zone'])) })
  })
}
