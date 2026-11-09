// A stand-in for GitHub's "latest release" endpoint, for the server's tests. It never touches the network:
// the update checker is handed its `fetch`.

export interface GithubRequest {
  readonly url: string
  readonly headers: Headers
}

export class FakeGithub {
  readonly requests: GithubRequest[] = []
  /** The release the endpoint answers with. */
  release: Record<string, unknown> | null = { tag_name: 'v1.3.0', html_url: 'https://github.com/openhammy/openHammy/releases/tag/v1.3.0', draft: false, prerelease: false }
  /** Answer with this status instead (a rate limit, an outage). */
  status = 200
  /** Fail without an answer, as when the network is down. */
  unreachable = false

  readonly fetch: typeof fetch = (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    this.requests.push({ url, headers: new Headers(init?.headers) })
    if (this.unreachable) return Promise.reject(new TypeError('fetch failed'))
    if (this.status !== 200 || this.release === null) return Promise.resolve(new Response(JSON.stringify({ message: 'no' }), { status: this.status === 200 ? 404 : this.status }))
    return Promise.resolve(new Response(JSON.stringify(this.release), { status: 200, headers: { 'Content-Type': 'application/json' } }))
  }
}
