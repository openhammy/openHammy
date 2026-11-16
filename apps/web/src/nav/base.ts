// Where the app lives on its host. The normal build is served from the root of its own server, so the
// base is empty and nothing here changes anything. The demo build (`npm run build:demo`) can be served
// from a sub-path (https://example.org/openHammy/), and then every address the app puts in the browser
// carries that prefix, while the app itself keeps working with the paths it always had ("/plan").

/** The sub-path the app is served from, without a trailing slash; empty at the root of a host. */
export const basePath: string = import.meta.env.BASE_URL.replace(/\/+$/u, '')

/** `pathname` without the base: the app's own path ("/plan"). A path outside the base is returned as it is. */
export function appPath(pathname: string, base: string = basePath): string {
  if (base === '' || (pathname !== base && !pathname.startsWith(`${base}/`))) return pathname
  return pathname.slice(base.length) || '/'
}

/** The address the browser shows for an app path (with its query, if any): the base in front of it. */
export function browserPath(path: string, base: string = basePath): string {
  return `${base}${path}`
}

/** The address bar's path as the app knows it. */
export const appPathname = (): string => appPath(window.location.pathname)
