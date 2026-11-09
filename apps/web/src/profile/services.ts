import { downloadBytes } from '../library/download'
import type { SystemBackend } from '../system/backend'
import type { ProfileBackend } from './backend'

/** What Profile talks to besides the account store: the household's data, the server itself (backups, updates, the export) and the browser's downloads. */
export interface ProfileServices {
  readonly backend: ProfileBackend
  readonly system: SystemBackend
  readonly download: (bytes: Uint8Array, filename: string, type?: string) => void
}

export function createProfileServices(backend: ProfileBackend, system: SystemBackend): ProfileServices {
  return {
    backend,
    system,
    download: downloadBytes,
  }
}
