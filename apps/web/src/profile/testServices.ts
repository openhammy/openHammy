import { FakeProfileBackend } from './fakeProfileBackend'
import type { ProfileServices } from './services'

export interface TestProfileServices {
  readonly services: ProfileServices
  readonly backend: FakeProfileBackend
  /** What the page handed to the browser to download. */
  readonly downloads: { filename: string; blob: Blob }[]
}

/** Profile's services with an in-memory server, for tests. */
export function testProfileServices(): TestProfileServices {
  const backend = new FakeProfileBackend()
  const downloads: { filename: string; blob: Blob }[] = []
  return {
    services: {
      backend,
      download: (blob, filename) => void downloads.push({ filename, blob }),
    },
    backend,
    downloads,
  }
}
