import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { FakeStrava, type FakeStravaOptions } from '../../server/test/fakeStrava'

export interface FakeStravaHost {
  /** Where the server is told Strava is (OPENHAMMY_STRAVA_URL), such as http://127.0.0.1:41235 */
  readonly origin: string
  /** The stand-in's state: what it was asked, what it accepted, and the switches that make it misbehave. */
  readonly strava: FakeStrava
  stop(): Promise<void>
}

/**
 * The stand-in for Strava (the server's tests use the same one) behind a real port, so the built
 * server and Chrome can talk to it: the authorize page that sends the browser back with a code, the
 * token and revoke endpoints and the upload endpoints. Nothing leaves the machine.
 */
export async function startFakeStrava(options: FakeStravaOptions = {}): Promise<FakeStravaHost> {
  const strava = new FakeStrava(options)
  const server = createServer((incoming, outgoing) => {
    const chunks: Buffer[] = []
    incoming.on('data', (chunk: Buffer) => chunks.push(chunk))
    incoming.on('end', () => {
      const headers = new Headers()
      for (const [name, value] of Object.entries(incoming.headers)) if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(', ') : value)
      const body = chunks.length === 0 || incoming.method === 'GET' || incoming.method === 'HEAD' ? undefined : Buffer.concat(chunks)
      const request = new Request(`http://${incoming.headers.host ?? '127.0.0.1'}${incoming.url ?? '/'}`, { method: incoming.method ?? 'GET', headers, ...(body === undefined ? {} : { body }) })
      void strava.handle(request).then(
        async (response) => {
          // One request per connection: a pooled connection the stand-in closes at the wrong moment would fail a call that real Strava would not.
          outgoing.writeHead(response.status, { ...Object.fromEntries(response.headers), Connection: 'close' })
          outgoing.end(Buffer.from(await response.arrayBuffer()))
        },
        () => {
          outgoing.writeHead(500)
          outgoing.end()
        },
      )
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    origin: `http://127.0.0.1:${port}`,
    strava,
    stop: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections()
      }),
  }
}
