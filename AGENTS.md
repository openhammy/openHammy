# AGENTS.md

Guidance for AI coding agents working in this repository. People should read
[CONTRIBUTING.md](CONTRIBUTING.md) too; the rules there apply to agents.

openHammy is a self-hosted web version of Hammy for one household: a React client, a small Node
server with SQLite, and a ride engine for Web Bluetooth. It is licensed AGPL-3.0.

## Layout

```
apps/web/          the web client (React, Vite). Talks to the outside through five ports
                   (auth, library, plan, history, profile: each has a backend.ts and a fake*.ts)
apps/server/       the server (Node, Hono, SQLite)
packages/domain/   rules shared by client and server: workout model, plan, validation, wording
packages/ride/     the ride engine (sensors, FTMS, ERG, recording). Phase 2 in progress: no DOM; Web Bluetooth only in webBluetooth.ts
packages/catalog/  the curated workout library (catalog.json)
docker/            image, compose and the Tailscale serve.json
docs/              documentation
scripts/           check-forbidden.mjs and other repo checks
```

## Commands

Run from the repository root. Node 22 or newer; CI uses Node 24 (`.nvmrc`).

```sh
npm install
npm run dev          # server (8080) and web client together; open http://127.0.0.1:5173
npm test             # tests for every workspace (Vitest)
npm run typecheck
npm run build
npm run check        # forbidden-text check, typecheck, tests, build, bundle size: what CI runs, except its browser test and Docker build
```

Run `npm run check` before you finish. Run one workspace with `npm test --workspace @openhammy/web`
(or `@openhammy/domain`).

## Rules

- **Ride and ERG logic gets tests.** Anything that controls a trainer, runs the ride clock, sets ERG
  targets or records samples ships with tests in the same change.
- **Ported Swift tests stay one to one.** Each Swift test becomes one TypeScript test with the same
  figures. Never change a frozen fixture in `packages/domain/src/fixtures` to make a test pass;
  if `swiftParity` or `planParity` fails, the code is wrong.
- **No analytics, no tracking, no outside hosts.** The browser talks only to its own server
  (`connect-src 'self'`). The server's only outbound calls are the optional update check on GitHub
  and, once a rider connects them, the user's own Strava app and the rider's own intervals.icu account. `npm run check:forbidden` guards some of this; do not work
  around it.
- **Keep it dependency-light.** Do not add a dependency without a reason that you state, and not at
  all for bigger changes that have not been discussed (see CONTRIBUTING.md).
- **Shared rules live in `packages/domain`,** once, not in both the client and the server.
- **The openHammy icon is the one sanctioned use of the Hammy mascot:** the committed master
  `apps/web/brand/openhammy-logo.png` and the files generated from it. Do not alter that icon, and do
  not add the Hammy name or any other Hammy artwork. See TRADEMARK.md.
- **Leave `CHANGELOG.md` alone.** Release notes are written at release time.
- **Never commit secrets or a data folder** (`openhammy-data/`, `.env`).

## Commits

Every commit made with Claude ends with this trailer line, which is how the project discloses that it
is built with Claude:

```
Co-Authored-By: Claude <noreply@anthropic.com>
```

Do not add `Signed-off-by` lines; there is no sign-off requirement.
