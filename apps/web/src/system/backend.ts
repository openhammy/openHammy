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

/** A personal access token an AI app uses to read this household's training through openHammy's /mcp. The secret itself is shown once, when it is made. */
export interface AccessToken {
  readonly id: string
  readonly name: string
  readonly createdAt: string
  /** When an AI app last used it, or null if none has. */
  readonly lastUsedAt: string | null
}

/** One tool call an AI app made with a token. */
export interface AccessCall {
  readonly at: string
  readonly tool: string
  readonly riderId: string | null
  readonly outcome: 'ok' | 'error'
  /** For a call that created something: what it made, such as `Workout “Sweet spot”`. Absent for a call that only read. */
  readonly detail?: string | null
}

/** One change an AI app made in an item it had created (a workout, a plan entry, a collection), as the Activity sheet lists it. */
export interface AccessChange {
  readonly id: number
  readonly at: string
  readonly tool: string
  readonly riderId: string
  readonly kind: 'workout' | 'plan_entry' | 'collection'
  readonly action: 'update' | 'move' | 'remove'
  /** In a few words, such as `Changed workout “Sweet spot”`. */
  readonly summary: string
  /** `available`: it can be undone. `undone`: it was. `changed`: the item was changed since, so undoing would lose that. */
  readonly state: 'available' | 'undone' | 'changed'
}

/**
 * What Settings needs from the server about itself: its version, the nightly copy, the update notice, the
 * "Download everything" zip and the access tokens of the AI connection. The browser never asks GitHub: the server does, once a day. The app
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

  /** The personal access tokens that exist, oldest first. */
  accessTokens(): Promise<AccessToken[]>
  /** Makes a token for an AI app; it reads every rider, can add workouts, plan entries and collections for them and change or remove only what it added, and can suggest an FTP. The secret is returned here and never again. */
  createAccessToken(name: string): Promise<{ token: AccessToken; secret: string }>
  /** Takes a token away, with the log of what it did. */
  revokeAccessToken(id: string): Promise<void>
  /** The newest calls an AI app made with the token, newest first. */
  accessTokenCalls(id: string): Promise<AccessCall[]>
  /** The newest changes an AI app made to what it had created, newest first. */
  accessTokenChanges(id: string): Promise<AccessChange[]>
  /** Puts an item back the way it was before the change. Refused with `changed_since` when the item was changed after, and `already_undone`. */
  undoAccessTokenChange(id: string, changeId: number): Promise<void>
  /** The addresses of /mcp the server knows: on the computer that runs it (none while it serves HTTPS itself), and the HTTPS addresses the household set. */
  mcpAddresses(): Promise<{ local: string | null; remote: string[] }>
}
