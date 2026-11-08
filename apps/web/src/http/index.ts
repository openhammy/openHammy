import { ChangesCache } from './changes'
import { HttpClient } from './client'

export interface Http {
  readonly client: HttpClient
  readonly changes: ChangesCache
}

/** The browser's connection to its own server and the cache of what it pulled. */
export function createHttp(send?: typeof fetch): Http {
  const client = new HttpClient(send)
  return { client, changes: new ChangesCache(client) }
}
