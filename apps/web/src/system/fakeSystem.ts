import { type AccessCall, type AccessChange, type AccessToken, type Download, type SystemBackend, SystemBackendError, type SystemStatus } from './backend'

/** An in-memory server for tests: its version, the two switches, and the zip it hands out. It records what was called. */
export class FakeSystem implements SystemBackend {
  calls: string[] = []
  version = '1.2.0'
  nightly = false
  lastBackupAt: string | null = null
  backupCount = 0
  backupFailed = false
  checkUpdates = true
  latestVersion: string | null = null
  releaseUrl: string | null = null
  zip = new Uint8Array([0x50, 0x4b, 0x05, 0x06])
  failNext = new Map<string, SystemBackendError>()
  /** Holds the next "Download everything" until the test lets it go. */
  holdDownload: Promise<void> | null = null

  tokens: AccessToken[] = []
  /** The addresses of /mcp this server knows. */
  addresses: { local: string | null; remote: string[] } = { local: 'http://127.0.0.1:8080/mcp', remote: [] }
  /** What the next token made is called by the server: its id and secret. */
  nextSecret = 'ohm_test-secret-0123456789abcdefghijklmnopqrstuvwxyz'
  callsByToken = new Map<string, AccessCall[]>()
  changesByToken = new Map<string, AccessChange[]>()

  private record(call: string): void {
    this.calls.push(call)
    const name = call.split(' ')[0] ?? call
    const error = this.failNext.get(name)
    if (error !== undefined) {
      this.failNext.delete(name)
      throw error
    }
  }

  private snapshot(): SystemStatus {
    const available = this.latestVersion !== null && this.latestVersion !== this.version
    return {
      version: this.version,
      backups: { enabled: this.nightly, lastAt: this.lastBackupAt, count: this.backupCount, nextAt: this.nightly ? '2026-11-10T03:00:00.000000Z' : null, failed: this.backupFailed },
      update: {
        enabled: this.checkUpdates,
        available,
        latestVersion: this.latestVersion,
        releaseUrl: this.latestVersion === null ? null : (this.releaseUrl ?? `https://github.com/openhammy/openHammy/releases/tag/v${this.latestVersion}`),
        checkedAt: this.latestVersion === null ? null : '2026-11-09T09:00:00.000000Z',
      },
    }
  }

  status(): Promise<SystemStatus> {
    this.record('status')
    return Promise.resolve(this.snapshot())
  }

  setNightlyBackups(on: boolean): Promise<SystemStatus> {
    this.record(`setNightlyBackups ${on}`)
    this.nightly = on
    return Promise.resolve(this.snapshot())
  }

  setUpdateCheck(on: boolean): Promise<SystemStatus> {
    this.record(`setUpdateCheck ${on}`)
    this.checkUpdates = on
    return Promise.resolve(this.snapshot())
  }

  async downloadEverything(): Promise<Download> {
    this.record('downloadEverything')
    if (this.holdDownload !== null) await this.holdDownload
    return { bytes: this.zip, filename: 'openhammy-export-2026-11-09.zip' }
  }

  accessTokens(): Promise<AccessToken[]> {
    this.record('accessTokens')
    return Promise.resolve([...this.tokens])
  }

  createAccessToken(name: string): Promise<{ token: AccessToken; secret: string }> {
    this.record(`createAccessToken ${name}`)
    const token: AccessToken = { id: `token-${this.tokens.length + 1}`, name, createdAt: '2026-11-09T09:00:00.000000Z', lastUsedAt: null }
    this.tokens.push(token)
    return Promise.resolve({ token, secret: this.nextSecret })
  }

  revokeAccessToken(id: string): Promise<void> {
    this.record(`revokeAccessToken ${id}`)
    this.tokens = this.tokens.filter((token) => token.id !== id)
    return Promise.resolve()
  }

  // Async, so a failure is a rejected promise, as the real call's is.
  async mcpAddresses(): Promise<{ local: string | null; remote: string[] }> {
    this.record('mcpAddresses')
    return { local: this.addresses.local, remote: [...this.addresses.remote] }
  }

  // Async, so a failure is a rejected promise, as the real call's is.
  async accessTokenChanges(id: string): Promise<AccessChange[]> {
    this.record(`accessTokenChanges ${id}`)
    return [...(this.changesByToken.get(id) ?? [])]
  }

  async undoAccessTokenChange(id: string, changeId: number): Promise<void> {
    this.record(`undoAccessTokenChange ${id} ${changeId}`)
    const list = this.changesByToken.get(id) ?? []
    this.changesByToken.set(
      id,
      list.map((change) => (change.id === changeId ? { ...change, state: 'undone' as const } : change)),
    )
  }

  accessTokenCalls(id: string): Promise<AccessCall[]> {
    this.record(`accessTokenCalls ${id}`)
    return Promise.resolve([...(this.callsByToken.get(id) ?? [])])
  }
}
