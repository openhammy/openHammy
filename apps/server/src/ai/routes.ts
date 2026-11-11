import type { Hono } from 'hono'
import type { AppEnv, Services } from '../app'
import { badRequest, notFound } from '../errors'
import { idParam, readObject } from '../validate'
import { recentChanges, undoChange } from './changes'
import { createToken, listTokens, pruneAudit, recentCalls, revokeToken, tokenExists, wireToken } from './tokens'

/**
 * `/api/access-tokens`: the personal access tokens Settings makes for AI apps. They are made, listed and
 * revoked with the household's sign-in; the tokens themselves only open `/mcp`, never this API.
 */
export function registerAccessTokenRoutes(api: Hono<AppEnv>, services: Services): void {
  const { db, clock } = services

  api.get('/access-tokens', (c) => c.json({ tokens: listTokens(db).map(wireToken) }))

  // Where an AI app reaches /mcp: on the computer that runs openHammy (none while the server speaks HTTPS itself, where 127.0.0.1 would not match its certificate) and at the addresses the household set in OPENHAMMY_ORIGIN.
  api.get('/access-tokens/addresses', (c) =>
    c.json({
      local: services.config.tls === null ? `http://127.0.0.1:${services.config.localPort}/mcp` : null,
      remote: services.config.allowedOrigins.map((origin) => `${origin}/mcp`),
    }),
  )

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
    return c.json({ calls: recentCalls(db, id).map((call) => ({ at: call.at, tool: call.tool, rider_id: call.riderId, outcome: call.outcome, detail: call.detail })) })
  })

  // What an AI app changed in the items it had created, newest first, each with whether it can still be undone.
  api.get('/access-tokens/:id/changes', (c) => {
    const id = idParam(c.req.param('id'))
    if (!tokenExists(db, id)) throw notFound('unknown_token')
    pruneAudit(db, clock())
    return c.json({ changes: recentChanges(db, id).map((change) => ({ id: change.id, at: change.at, tool: change.tool, rider_id: change.riderId, kind: change.kind, action: change.action, summary: change.summary, state: change.state })) })
  })

  // Undo one of them: the item goes back the way it was, unless it was changed since (409 changed_since).
  api.post('/access-tokens/:id/changes/:change/undo', (c) => {
    const id = idParam(c.req.param('id'))
    if (!tokenExists(db, id)) throw notFound('unknown_token')
    const change = Number(c.req.param('change'))
    if (!Number.isSafeInteger(change) || change < 1) throw badRequest('invalid_change')
    const { restoredId } = undoChange(db, clock(), id, change)
    return c.json({ status: 'ok', restored_id: restoredId })
  })
}
