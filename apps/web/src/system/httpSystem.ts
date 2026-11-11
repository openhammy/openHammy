import { HttpError } from '../http/client'
import type { Http } from '../http'
import { type AccessCall, type AccessChange, type AccessToken, type Download, type SystemBackend, SystemBackendError, type SystemStatus } from './backend'

interface WireSystem {
  version: string
  backups: { enabled: boolean; last_at: string | null; count: number; next_at: string | null; failed: boolean }
  update: { enabled: boolean; available: boolean; latest_version: string | null; release_url: string | null; checked_at: string | null }
}

interface WireToken {
  id: string
  name: string
  created_at: string
  last_used_at: string | null
}

const tokenOf = (wire: WireToken): AccessToken => ({ id: wire.id, name: wire.name, createdAt: wire.created_at, lastUsedAt: wire.last_used_at })

const statusOf = (wire: WireSystem): SystemStatus => ({
  version: wire.version,
  backups: { enabled: wire.backups.enabled, lastAt: wire.backups.last_at, count: wire.backups.count, nextAt: wire.backups.next_at, failed: wire.backups.failed },
  update: { enabled: wire.update.enabled, available: wire.update.available, latestVersion: wire.update.latest_version, releaseUrl: wire.update.release_url, checkedAt: wire.update.checked_at },
})

async function asSystem<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    throw error instanceof HttpError ? new SystemBackendError(error.code) : error
  }
}

/** `openhammy-export-2026-11-09.zip`: the day the file was asked for. */
export const downloadName = (now: Date): string => `openhammy-export-${now.toISOString().slice(0, 10)}.zip`

/** The system port over the openHammy server. Every call is to this site's own /api. */
export class HttpSystem implements SystemBackend {
  constructor(
    private readonly http: Http,
    private readonly now: () => Date = () => new Date(),
  ) {}

  status(): Promise<SystemStatus> {
    return asSystem(async () => statusOf((await this.http.client.get<WireSystem>('/api/system')).body))
  }

  setNightlyBackups(on: boolean): Promise<SystemStatus> {
    return asSystem(async () => statusOf((await this.http.client.request<WireSystem>('PATCH', '/api/system', { nightly_backups: on })).body))
  }

  setUpdateCheck(on: boolean): Promise<SystemStatus> {
    return asSystem(async () => statusOf((await this.http.client.request<WireSystem>('PATCH', '/api/system', { update_check: on })).body))
  }

  accessTokens(): Promise<AccessToken[]> {
    return asSystem(async () => (await this.http.client.get<{ tokens: WireToken[] }>('/api/access-tokens')).body.tokens.map(tokenOf))
  }

  createAccessToken(name: string): Promise<{ token: AccessToken; secret: string }> {
    return asSystem(async () => {
      const { body } = await this.http.client.request<{ token: WireToken; secret: string }>('POST', '/api/access-tokens', { name })
      return { token: tokenOf(body.token), secret: body.secret }
    })
  }

  revokeAccessToken(id: string): Promise<void> {
    return asSystem(async () => {
      await this.http.client.request('DELETE', `/api/access-tokens/${encodeURIComponent(id)}`)
    })
  }

  accessTokenCalls(id: string): Promise<AccessCall[]> {
    return asSystem(async () => {
      const { body } = await this.http.client.get<{ calls: { at: string; tool: string; rider_id: string | null; outcome: 'ok' | 'error'; detail?: string | null }[] }>(`/api/access-tokens/${encodeURIComponent(id)}/calls`)
      return body.calls.map((call) => ({ at: call.at, tool: call.tool, riderId: call.rider_id, outcome: call.outcome, detail: call.detail ?? null }))
    })
  }

  accessTokenChanges(id: string): Promise<AccessChange[]> {
    return asSystem(async () => {
      const { body } = await this.http.client.get<{ changes: (Omit<AccessChange, 'riderId'> & { rider_id: string })[] }>(`/api/access-tokens/${encodeURIComponent(id)}/changes`)
      return body.changes.map(({ rider_id: riderId, ...change }) => ({ ...change, riderId }))
    })
  }

  undoAccessTokenChange(id: string, changeId: number): Promise<void> {
    return asSystem(async () => {
      await this.http.client.request('POST', `/api/access-tokens/${encodeURIComponent(id)}/changes/${changeId}/undo`)
    })
  }

  mcpAddresses(): Promise<{ local: string | null; remote: string[] }> {
    return asSystem(async () => (await this.http.client.get<{ local: string | null; remote: string[] }>('/api/access-tokens/addresses')).body)
  }

  downloadEverything(): Promise<Download> {
    return asSystem(async () => ({ bytes: await this.http.client.getBytes('/api/export'), filename: downloadName(this.now()) }))
  }
}
