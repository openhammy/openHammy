import { FakeSystem } from '../system/fakeSystem'
import { FakeProfileBackend } from './fakeProfileBackend'
import type { ProfileServices } from './services'

export interface TestProfileServices {
  readonly services: ProfileServices
  readonly backend: FakeProfileBackend
  readonly system: FakeSystem
  /** What the page handed to the browser to download. */
  readonly downloads: { filename: string; bytes: Uint8Array; type: string | undefined }[]
}

/** Profile's services with an in-memory server, for tests. */
export function testProfileServices(): TestProfileServices {
  const backend = new FakeProfileBackend()
  const system = new FakeSystem()
  const downloads: TestProfileServices['downloads'] = []
  return {
    services: {
      backend,
      system,
      download: (bytes, filename, type) => void downloads.push({ filename, bytes, type }),
    },
    backend,
    system,
    downloads,
  }
}
