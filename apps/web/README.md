# apps/web

The openHammy web client: a single-page app in TypeScript, React and Vite.

```sh
npm run dev          # http://127.0.0.1:5173, from the repository root or this folder
npm test             # the Vitest suites (screens run in jsdom)
npm run typecheck
npm run build        # type-checks, then writes dist/ (including sw.js)
```

## Five ports, in-memory fakes

Every screen talks to the outside world through five ports. Until the server exists (Phase 1B)
`src/main.tsx` wires each to its in-memory fake, so the app runs with no backend and a reload starts
over. The fakes are also what the screen tests use.

| Port | Fake | What it carries |
|---|---|---|
| `auth/backend.ts` | `auth/fakeBackend.ts` | the household password, the session, the riders |
| `library/backend.ts` | `library/fakeLibrary.ts` | the rider's saved workouts |
| `plan/backend.ts` | `plan/fakePlan.ts` | the Plan |
| `history/backend.ts` | `history/fakeHistory.ts` | rides and their samples |
| `profile/backend.ts` | `profile/fakeProfileBackend.ts` | details, FTP, heart rate, export |

The household password screen in this build is a placeholder: the fake accepts whatever the first
visitor types, and forgets it on reload.

## Installable app

`public/manifest.webmanifest`, the placeholder icons in `public/` and `sw/sw.js` make the app
installable. `vite build` emits the service worker as `dist/sw.js` with the list of built files; it
is registered only in production builds. It caches the app shell and the catalog and tries the network
first for page loads. It leaves `/api/*` alone, so nothing the server answers is kept in the browser.

The icons are neutral placeholders written by `scripts/make-placeholder-icons.mjs`, not the openHammy
icon, which is not chosen yet.

## Security headers

`headers/security-headers.txt` holds the headers the server sends with every response, most
importantly a Content-Security-Policy with `connect-src 'self'`: the page may talk to its own server
and nothing else. `src/headers.test.ts` checks it. They are not applied by `npm run dev`.
