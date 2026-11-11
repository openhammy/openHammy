import type { Hono } from 'hono'
import type { AppEnv, Services } from '../app'
import { notFound } from '../errors'
import { idParam, readObject } from '../validate'
import { createToken, listTokens, pruneAudit, recentCalls, revokeToken, tokenExists, wireToken } from './tokens'

/**
 * `/api/access-tokens`: the personal access tokens Settings makes for AI apps. They are made, listed and
 * revoked with the household's sign-in; the tokens themselves only open `/mcp`, never this API.
 */
export function registerAccessTokenRoutes(api: Hono<AppEnv>, services: Services): void {
  const { db, clock } = services

  api.get('/access-tokens', (c) => c.json({ tokens: listTokens(db).map(wireToken) }))

  // The secret is in this answer and nowhere else; the database keeps only its hash.
  api.post('/access-tokens', async (c) => {
    const { token, secret } = createToken(db, clock(), await readObject(c))
    return c.json({ token: wireToken(token), secret }, 201)
  })

  api.delete('/access-tokens/:id', (c) => {
    revokeToken(db, idParam(c.req.param('id')))
    return c.json({ ok: true })
  })

  // What an AI app did with one token: the newest calls, newest first.
  api.get('/access-tokens/:id/calls', (c) => {
    const id = idParam(c.req.param('id'))
    if (!tokenExists(db, id)) throw notFound('unknown_token')
    pruneAudit(db, clock())
    return c.json({ calls: recentCalls(db, id).map((call) => ({ at: call.at, tool: call.tool, rider_id: call.riderId, outcome: call.outcome })) })
  })
}
