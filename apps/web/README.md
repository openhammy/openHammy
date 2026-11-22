# apps/web

The openHammy web client: a single-page app in TypeScript, React and Vite.

```sh
npm run dev          # this client alone at http://127.0.0.1:5173 (from the repository root, `npm run dev` also starts the server)
npm test             # the Vitest suites (screens run in jsdom)
npm run typecheck
npm run build        # type-checks, then writes dist/ (including sw.js)
npm run build:demo   # the live demo as a static folder, dist-demo/ (see docs/demo.md)
npm run preview:demo # serves it at http://127.0.0.1:4174/
```

## Five ports: the server, and in-memory fakes for tests

Every screen talks to the outside world through five ports. `src/main.tsx` wires each to an adapter
that talks to the openHammy server that served the page; the in-memory fakes stay for the screen tests.

| Port | Server adapter | Fake (tests) | What it carries |
|---|---|---|---|
| `auth/backend.ts` | `auth/httpBackend.ts` | `auth/fakeBackend.ts` | the household password, the session, the riders |
| `library/backend.ts` | `library/httpLibrary.ts` | `library/fakeLibrary.ts` | the rider's saved workouts |
| `plan/backend.ts` | `plan/httpPlan.ts` | `plan/fakePlan.ts` | the Plan |
| `history/backend.ts` | `history/httpHistory.ts` | `history/fakeHistory.ts` | rides and their samples; a delete leaves a tombstone for the other devices |
| `profile/backend.ts` | `profile/httpProfileBackend.ts` | `profile/fakeProfileBackend.ts` | details, FTP and the answers to FTP test suggestions, heart rate, export |

The adapters share `src/http/`: a same-origin `fetch` wrapper and a cache that keeps each rider's data
up to date from the server's changes feed (`GET /api/profiles/:p/changes`, see
[`docs/server-api.md`](../../docs/server-api.md)). Reads go through the feed; writes go to their own
endpoints and show up in the next pull. There is no push channel: the screens pull when the window gets
focus, after each of their own writes, and every 60 seconds while the page is visible
(`src/sync/pulse.ts`). A 401 sends the app back to the household password screen, and sign-out drops
everything pulled.

### Rides: the outbox

A finished ride does not need the server to be saved. The ride journal (IndexedDB, one database per rider)
keeps it as it was ridden, and `ride/rideUploader.ts` puts it in the outbox (`ride/rideOutbox.ts`, the
IndexedDB database `openhammy-outbox`): the ride's row and its gzip samples object, encoded once with the
ride package's codec so every attempt sends the same bytes. The uploader then sends the samples
(`PUT /api/profiles/:p/rides/:id/samples`, with `X-Content-SHA256`) and then the row
(`PUT /api/profiles/:p/rides/:id`), oldest ride first, and forgets the ride once the server has both. A
server that does not answer (no network, 5xx, 401, 429) is "waiting", not a failure: the next attempt is
15 seconds later, then 30, doubling to an hour; coming back online, signing in, a ride just ending and
opening the app try at once, and nothing is sent while a ride is being recorded. A ride the server refuses
for good (the daily limits, a row it cannot read) is kept as a problem and tried again the next time the app
is opened. History lists the rides the server has, and says how many of this rider's rides are still waiting
to upload; Delete ride asks the server (which leaves a tombstone, so the ride disappears on every device) and
then removes this browser's copy.

The household password screen is real: on a server's first run it asks to create the password, and after
that everyone in the household signs in with it before the "Who's riding?" picker.

`npm run dev` at the repository root starts this client (port 5173) and the server it forwards `/api` to
(`127.0.0.1:8080`); `npm run dev:web` starts only the client, and then needs `npm run dev:server`
running in another terminal.

## Installable app

`public/manifest.webmanifest`, the icons in `public/` and `sw/sw.js` make the app
installable. `vite build` emits the service worker as `dist/sw.js` with the list of built files; it
is registered only in production builds, once the page has loaded and the browser is idle. It caches the app shell and the catalog and tries the network
first for page loads (the cached shell opens instead if the network is silent for four seconds). It leaves `/api/*` alone, so nothing the server answers is kept in the browser.

The icons are made from one master, `brand/openhammy-logo.png` (1024 x 1024, the Hammy mascot on
purple; see [TRADEMARK.md](../../TRADEMARK.md)). To change the icon, replace the master and run
`node apps/web/scripts/make-icons.mjs` from the repository root. It rewrites the icons in `public/`
(including the maskable ones, which keep the mascot inside the safe circle), `src/assets/app-icon.png`
and the README hero images in `docs/assets/`. Commit the results.

## Security headers

`headers/security-headers.txt` holds the headers the server sends with every response, most
importantly a Content-Security-Policy with `connect-src 'self'`: the page may talk to its own server
and nothing else. `src/headers.test.ts` checks it. They are not applied by `npm run dev`.

## Size and speed

Only Today, the shell and the ride's engine are in the first download; the other sections (Plan,
Library, History, Profile) and the ride's screens are separate files (`src/ui/lazyScreen.tsx`) that the
app fetches as soon as it is idle after starting, so a tab opens with no wait. Their styles are not split
off: every screen's CSS is in the one stylesheet the page loads, so a screen is never drawn unstyled. `npm run build` then
writes a Brotli (`.br`) and a gzip (`.gz`) copy of every text file in `dist` (`scripts/precompress.mjs`),
which the server sends to a browser that accepts them. `npm run check:bundle` fails when the built app
is over the budget in `scripts/bundle-budget.json`; raise a budget in the same change that needs it.
A test that draws the shell or the ride should `await preloadScreens()` in a `beforeAll`.
