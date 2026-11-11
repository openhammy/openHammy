import { expect } from 'vitest'
import type { BrowserContext, Page, Request } from 'playwright-core'

/**
 * Everything that would be a bug in a shipped app, collected while a test runs: an error or warning
 * in the console (Chrome reports a blocked script or a refused request there too), an uncaught
 * exception, a failed request, an answer of 400 or more, and any request that left the server's own origin.
 * A Content-Security-Policy violation also arrives as a "securitypolicyviolation" event, which is
 * written to the console so it is counted whichever way Chrome reports it.
 */
export interface Problems {
  readonly list: string[]
  /** Writes to the server (PUT, POST, DELETE) that have been sent and not yet answered. */
  readonly writesInFlight: Set<Request>
}

const BLUETOOTH_UNKNOWN_TO_THIS_CHROME = "Error with Permissions-Policy header: Unrecognized feature: 'bluetooth'."

export interface WatchOptions {
  /** Other origins the browser may be sent to as a page (not fetched from): the stand-in for Strava's authorize page. */
  readonly navigateTo?: readonly string[]
}

export async function watchForProblems(context: BrowserContext, origin: string, options: WatchOptions = {}): Promise<Problems> {
  const problems: Problems = { list: [], writesInFlight: new Set() }
  await context.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (event) => {
      console.error(`CSP violation: ${event.violatedDirective} blocked ${event.blockedURI}`)
    })
  })
  const watch = (page: Page): void => {
    page.on('console', (message) => {
      // Chrome on Linux ships without Web Bluetooth, so it does not know the header's `bluetooth`
      // feature and says so. That is the browser, not the app: Chrome where riding works knows it.
      if (message.text() === BLUETOOTH_UNKNOWN_TO_THIS_CHROME) return
      if (message.type() === 'error' || message.type() === 'warning') problems.list.push(`console ${message.type()}: ${message.text()}`)
    })
    page.on('pageerror', (error) => problems.list.push(`uncaught error: ${error.message}`))
    page.on('requestfinished', (request) => problems.writesInFlight.delete(request))
    page.on('requestfailed', (request) => {
      problems.writesInFlight.delete(request)
      // The app reads in the background (its other screens once it is idle, the changes feed all along); a reload,
      // a move to another page or a closed tab cancels a read still on its way, and the browser reports that as an
      // abort. It is not a failure. An aborted write is still one: the change may not have been saved.
      const aborted = request.failure()?.errorText === 'net::ERR_ABORTED'
      if (aborted && request.method() === 'GET') return
      problems.list.push(`request failed: ${request.method()} ${request.url()} (${request.failure()?.errorText ?? 'unknown'})`)
    })
    page.on('response', (response) => {
      if (response.status() >= 400) problems.list.push(`HTTP ${response.status()}: ${response.request().method()} ${response.url()}`)
    })
    page.on('request', (request) => {
      const url = new URL(request.url())
      if (url.origin === origin && url.pathname.startsWith('/api/') && request.method() !== 'GET') problems.writesInFlight.add(request)
      // data: and blob: URLs never leave the page.
      const allowedPage = request.isNavigationRequest() && (options.navigateTo ?? []).includes(url.origin)
      if (url.protocol !== 'data:' && url.protocol !== 'blob:' && url.origin !== origin && !allowedPage) problems.list.push(`request to another origin: ${request.url()}`)
    })
  }
  for (const page of context.pages()) watch(page)
  context.on('page', watch)
  return problems
}

/** Waits until every change the page sent to the server has been answered, so a reload or a second device sees it. */
export async function waitForWrites(problems: Problems): Promise<void> {
  await expect.poll(() => problems.writesInFlight.size, { message: 'the page is still saving' }).toBe(0)
}
