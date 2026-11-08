import type { ProfileBackend } from './backend'
import { downloadBlob } from './accountExport'

/** What Profile talks to besides the account store: the household's data and the browser's downloads. */
export interface ProfileServices {
  readonly backend: ProfileBackend
  readonly download: (blob: Blob, filename: string) => void
}

export function createProfileServices(backend: ProfileBackend): ProfileServices {
  return {
    backend,
    download: downloadBlob,
  }
}
