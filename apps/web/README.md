# apps/web

The openHammy web client: a single-page app in TypeScript, React and Vite.

```sh
npm run dev          # http://127.0.0.1:5173, from the repository root or this folder
npm test             # the Vitest suites (screens run in jsdom)
npm run typecheck
npm run build        # type-checks, then writes dist/ (including sw.js)
```

## Five ports: the server, and in-memory fakes for tests

Every screen talks to the outside world through five ports. `src/main.tsx` wires each to an adapter
that talks to the openHammy server that served the page; the in-memory fakes stay for the screen tests.

| Port | Server adapter | Fake (tests) | What it carries |
|---|---|---|---|
| `auth/backend.ts` | `auth/httpBackend.ts` | `auth/fakeBackend.ts` | the household password, the session, the riders |
| `library/backend.ts` | `library/httpLibrary.ts` | `library/fakeLibrary.ts` | the rider's saved workouts |
| `plan/backend.ts` | `plan/httpPlan.ts` | `plan/fakePlan.ts` | the Plan |
| `history/backend.ts` | `history/httpHistory.ts` | `history/fakeHistory.ts` | rides and their samples (rides arrive in Phase 2) |
| `profile/backend.ts` | `profile/httpProfileBackend.ts` | `profile/fakeProfileBackend.ts` | details, FTP, heart rate, export |

The adapters share `src/http/`: a same-origin `fetch` wrapper and a cache that keeps each rider's data
up to date from the server's changes feed (`GET /api/profiles/:p/changes`, see
[`docs/server-api.md`](../../docs/server-api.md)). Reads go through the feed; writes go to their own
endpoints and show up in the next pull. There is no push channel: the screens pull when the window gets
focus, after each of their own writes, and every 60 seconds while the page is visible
(`src/sync/pulse.ts`). A 401 sends the app back to the household password screen, and sign-out drops
everything pulled.

The household password screen is real: on a server's first run it asks to create the password, and after
that everyone in the household signs in with it before the "Who's riding?" picker.

`npm run dev` forwards `/api` to a server on `127.0.0.1:8080` (`npm run dev` in `apps/server`).

## Installable app

`public/manifest.webmanifest`, the icons in `public/` and `sw/sw.js` make the app
installable. `vite build` emits the service worker as `dist/sw.js` with the list of built files; it
is registered only in production builds. It caches the app shell and the catalog and tries the network
first for page loads. It leaves `/api/*` alone, so nothing the server answers is kept in the browser.

The icons are made from one master, `brand/openhammy-logo.png` (1024 x 1024, the Hammy mascot on
purple; see [TRADEMARK.md](../../TRADEMARK.md)). To change the icon, replace the master and run
`node apps/web/scripts/make-icons.mjs` from the repository root. It rewrites the icons in `public/`
(including the maskable ones, which keep the mascot inside the safe circle), `src/assets/app-icon.png`
and the README hero images in `docs/assets/`. Commit the results.

## Security headers

`headers/security-headers.txt` holds the headers the server sends with every response, most
importantly a Content-Security-Policy with `connect-src 'self'`: the page may talk to its own server
and nothing else. `src/headers.test.ts` checks it. They are not applied by `npm run dev`.
