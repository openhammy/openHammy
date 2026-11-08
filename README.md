# openHammy

openHammy is a self-hosted copy of Hammy that a household runs on its own computer. It serves a web
app that riders open in a browser or add to the home screen of a phone or tablet. Workouts, the
Plan, profiles and rides stay on that computer, in one data folder. There is no account anywhere
else, no analytics and no tracking.

> **Status: pre-release. This repository is private for now.** Nothing here is ready to install.
> Phase 1A, the repository skeleton and the web client, is what exists today.

## What works today

The web client runs in your browser against in-memory stand-ins for the server, so nothing is stored
and a reload starts over:

- the household password screen (a placeholder: the first visit "creates" a password in memory);
- "Who's riding?", with up to two riders;
- Today, the Plan (week and month), the Library with the curated workouts and collections, the
  workout editor, History, and Profile (FTP and zones, weight, goals, units, heart rate consent);
- an installable shell: a web app manifest and a service worker that keeps the app shell offline.

## What comes next

| Phase | What |
|---|---|
| 1B | The server (Node, Hono, SQLite): household login, profiles, sync, and the client's real adapters |
| 1C | Docker image, compose with a Tailscale sidecar, the install guide, end-to-end tests |
| 2 | Riding in the browser over Web Bluetooth (trainer, heart rate, cadence) |
| 3 | Recorded rides in History, FIT export, FTP tests, custom collections |
| 4 | Strava, with an app you create yourself |

## Layout

```
apps/web/          the web client (React, Vite)
apps/server/       placeholder: the server arrives with Phase 1B
packages/domain/   the rules shared by the client and, later, the server: workout model, plan, validation
packages/ride/     placeholder: the ride engine arrives with Phase 2
packages/catalog/  the curated workout library and collections (catalog.json)
docker/            placeholder: the image and compose files arrive with Phase 1C
docs/              documentation
```

## Develop

You need Node 22 or newer (CI uses Node 24).

```sh
npm install
npm run dev          # the web client at http://127.0.0.1:5173
npm run check        # forbidden-text check, typecheck, tests and build, as CI runs them
```

See [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request.

## Licence

openHammy is licensed under the [GNU Affero General Public License, version 3](LICENSE). The Hammy
name and mascot are not covered by that licence: see [TRADEMARK.md](TRADEMARK.md). Some files belong
to others and are excluded from the grant: see [NOTICE](NOTICE). To report a security problem, see
[SECURITY.md](SECURITY.md).
