/** What a failed call carries: a machine-readable code, never anything the household typed. */
export class SystemBackendError extends Error {
  readonly code: string

  constructor(code: string) {
    super(code)
    this.name = 'SystemBackendError'
    this.code = code
  }
}

export interface BackupsStatus {
  /** "Keep a nightly copy" is on. */
  readonly enabled: boolean
  /** When the last nightly copy was made, or null when none has been. */
  readonly lastAt: string | null
  /** Nightly copies kept now. */
  readonly count: number
  /** When the next copy is due; null while the nightly copy is off. */
  readonly nextAt: string | null
  /** The last try failed and no copy has been made since. */
  readonly failed: boolean
}

export interface UpdateNotice {
  /** The server asks GitHub once a day. */
  readonly enabled: boolean
  /** A newer version than the one running has been seen. */
  readonly available: boolean
  readonly latestVersion: string | null
  /** The release's page on GitHub. */
  readonly releaseUrl: string | null
  readonly checkedAt: string | null
}

export interface SystemStatus {
  readonly version: string
  readonly backups: BackupsStatus
  readonly update: UpdateNotice
}

export interface Download {
  readonly bytes: Uint8Array
  readonly filename: string
}

/**
 * What Settings needs from the server about itself: its version, the nightly copy, the update notice and
 * the "Download everything" zip. The browser never asks GitHub: the server does, once a day. The app
 * runs on `HttpSystem`; `FakeSystem` is for tests.
 */
export interface SystemBackend {
  status(): Promise<SystemStatus>
  /** Turns "Keep a nightly copy" on or off. */
  setNightlyBackups(on: boolean): Promise<SystemStatus>
  /** Turns the once-a-day update check on or off. */
  setUpdateCheck(on: boolean): Promise<SystemStatus>
  /** Everything the household holds, as one zip. */
  downloadEverything(): Promise<Download>
}
