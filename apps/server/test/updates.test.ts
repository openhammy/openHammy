import { describe, expect, it } from 'vitest'
import { signedInHarness } from './helpers'

describe('turning the update check on', () => {
  it('answers with the status of the check it made at once', async () => {
    const h = await signedInHarness()
    expect((await h.as('PATCH', '/api/system', { update_check: false })).body.update).toMatchObject({ enabled: false, checked_at: null })
    expect(h.github.requests).toHaveLength(0)
    const reply = await h.as('PATCH', '/api/system', { update_check: true })
    expect(reply.status).toBe(200)
    expect(h.github.requests).toHaveLength(1)
    expect(reply.body.update).toMatchObject({ enabled: true, available: true, latest_version: '1.3.0', release_url: 'https://github.com/openhammy/openHammy/releases/tag/v1.3.0' })
    expect(reply.body.update.checked_at).not.toBeNull()
  })

  it('still answers when GitHub cannot be reached', async () => {
    const h = await signedInHarness()
    await h.as('PATCH', '/api/system', { update_check: false })
    h.github.unreachable = true
    const reply = await h.as('PATCH', '/api/system', { update_check: true })
    expect(reply.status).toBe(200)
    expect(h.github.requests).toHaveLength(1)
    expect(reply.body.update).toMatchObject({ enabled: true, available: false, latest_version: null, checked_at: null })
  })
})
