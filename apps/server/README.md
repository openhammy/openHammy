# apps/server

The openHammy server: one Node process that serves `/api/*` and the built web app (`apps/web/dist`),
with everything the household owns in one SQLite file.

Node 24 LTS, TypeScript, [Hono](https://hono.dev) and `better-sqlite3`. The shared rules in
`packages/domain` validate what the server stores, with the same code the client uses to write it.

```sh
npm run build --workspace @openhammy/web     # the web app the server serves (once, and after client changes)
npm run dev:server                           # tsx watch: http://127.0.0.1:8080, data in ./data
npm run dev                                  # the same server and the web client together (see below)
npm test --workspace @openhammy/server
npm run build --workspace @openhammy/server  # type-checks, then bundles dist/openhammy.mjs
node apps/server/dist/openhammy.mjs          # run the bundle (the `openhammy` command)
```

The web client's dev server (port 5173) forwards `/api` to this server, so the client can be worked on
with hot reload against real data. `npm run dev` at the repository root starts both.

## Settings

All optional. They come from the environment.

| Variable | Default | Meaning |
|---|---|---|
| `OPENHAMMY_DATA_DIR` | `./data` | The data folder. `openhammy.sqlite` lives in it, and `backups/` next to it. In the container this is `/data`. |
| `PORT` | `8080` | Port to listen on. |
| `HOST` | `127.0.0.1` | Address to listen on. The container image uses `0.0.0.0`; compose publishes it on the host's `127.0.0.1` only. |
| `OPENHAMMY_WEB_DIR` | `apps/web/dist` | The built web app. It must contain the `_headers` file `vite build` writes. |
| `OPENHAMMY_ORIGIN` | none | The server's own public address(es), comma separated, such as `https://openhammy.example.ts.net`: writes whose `Origin` is exactly one of them are accepted. Set it when HTTPS is ended by a proxy that is not trusted (the Docker compose and Tailscale Serve setups), where the server cannot see its own address. Must be `http://` or `https://`; the server refuses to start on anything else. |
| `TLS_CERT`, `TLS_KEY` | none | Files of a certificate and its private key (PEM). Set both, or neither: with both the server speaks HTTPS itself (the `docker/compose.tls.yaml` setup, [docs/https.md](../../docs/https.md)); with one it refuses to start. Read once at start, so restart after renewing. |
| `OPENHAMMY_STRAVA_URL` | `https://www.strava.com` | Where the server's Strava calls go. Only a test points it elsewhere, at a stand-in for Strava; leave it unset. |
| `OPENHAMMY_INTERVALS_URL` | `https://intervals.icu` | Where the server's intervals.icu calls go. Only a test points it elsewhere, at a stand-in for intervals.icu; leave it unset. |
| `OPENHAMMY_TRUSTED_PROXIES` | `loopback` | Addresses of reverse proxies whose `X-Forwarded-For` and `X-Forwarded-Proto` are believed. `loopback` is `127.0.0.1` and `::1`. Set it empty to believe no proxy; the Docker compose setup does. |

## Export, backups and the update check

- `GET /api/export` is the "Download everything" zip: the JSON, every ride as a FIT activity and every
  own workout as a FIT workout (`src/system/export.ts`).
- The optional nightly copy (`src/system/backups.ts`) is a setting in `settings` that the household
  turns on in the web app; the copy before a schema change (`src/db/index.ts`) is always made.
- The update check (`src/system/updates.ts`) asks `api.github.com` once a day for the latest release and
  can be turned off in the web app. It is the server's only outbound call besides Strava and intervals.icu.

Tests give them a fake clock and a fake GitHub (`test/fakeGithub.ts`). The behaviour is described in
[docs/backup-and-restore.md](../../docs/backup-and-restore.md) and [docs/server-api.md](../../docs/server-api.md).

## The household password

- On a first run the web app shows **Create your household password** and the API refuses everything
  else (`401 household_required`) until it is set. There is no setting that turns the password off and
  no signed-out mode.
- The password is hashed with scrypt (`node:crypto`; the cost is stored with the hash). It has to be
  8 to 256 characters, the same rule the client shows.
- Signing in sets one cookie, `__Host-openhammy-session`: `HttpOnly; Secure; SameSite=Lax; Path=/`,
  valid for a year and renewed whenever the browser uses it (at most every 6 hours). The database keeps
  only a SHA-256 of the token. The `Secure` flag means a browser stores it only for an HTTPS address or
  for `localhost` / `127.0.0.1`.
- **Sign out everywhere** (`POST /api/auth/sign-out-everywhere`) ends every session. Changing the
  password ends every other one.
- Sign-in, first-run creation and the current-password check of a change share a limit of **5 attempts a
  minute per address**. Behind a trusted proxy the address it put last in `X-Forwarded-For` counts; with no trusted proxy (as in
  the Docker compose setup) everyone behind the proxy shares one limit.
- A forgotten password is reset on the machine that runs the server, with no email:

  ```sh
  docker compose exec openhammy openhammy reset-password     # in the container
  node apps/server/dist/openhammy.mjs reset-password          # from a checkout
  ```

  It asks for the new password twice (or reads one line with `--password-stdin`), then signs every
  browser out. The server can keep running.

The first visitor to a brand-new server sets the password, so create it before sharing the address.

## Writes only from the server's own pages

Every request that is not `GET`, `HEAD` or `OPTIONS` has to carry `Sec-Fetch-Site: same-origin`, or an
`Origin` header exactly equal to the server's own origin; anything else gets `403 cross_site_request`.
`SameSite=Lax` alone would not be enough: `ts.net` is a public suffix, so another machine on the same
tailnet is "same-site". Scripts that call the API (`curl`) therefore send `-H "Origin: https://<the address>"`.
Browsers that do not send `Sec-Fetch-Site` (before 2023) rely on the `Origin` rule, so a server behind HTTPS it
does not terminate itself and does not trust (`OPENHAMMY_TRUSTED_PROXIES` empty) needs `OPENHAMMY_ORIGIN`.

## Data folder

```
data/
  openhammy.sqlite     everything: the password hash, sessions, profiles, workouts, the Plan, ...
  backups/             a copy taken before a schema step runs on existing data
```

The schema is a list of numbered steps in `src/db/migrations.ts`, applied on start. A step that has run
is never edited. `0003_strava` adds the Strava tables (a rider's tokens, the upload queue and the sign-ins in flight). `0004_ai_access` adds `access_tokens` and `ai_audit` for the AI connection (see [docs/ai.md](../../docs/ai.md)). `0008_intervals` adds a rider's intervals.icu key and upload queue. Every table that sync
reads has a `seq` column, stamped from one counter (`counters.seq`) inside the write's transaction.

## What is in `src/`

| Path | |
|---|---|
| `cli.ts`, `server.ts` | the `openhammy` command and the listener |
| `app.ts` | the Hono app: headers, CSRF, the sign-in gate, the routes |
| `auth/` | scrypt, sessions, the guess limit, the auth routes |
| `security/` | the CSRF rule, the header file, the client address |
| `sync/` | profiles, details, FTP, workouts, plan entries, collections, rides (a row and its gzip samples) and the changes feed |
| `strava/` | the household's Strava app, each rider's tokens, the upload queue and its worker, the FIT file built from a stored ride ([docs/strava.md](../../docs/strava.md)) |
| `intervals/` | each rider's intervals.icu API key, the upload queue and its worker, and the FTP and weight sync ([docs/intervals.md](../../docs/intervals.md)) |
| `ai/` | the personal access tokens for AI apps, their call log and the `/api/access-tokens` routes ([docs/ai.md](../../docs/ai.md)) |
| `mcp/` | the read-only MCP server at `/mcp` and its tools |
| `db/` | opening the file, the migrations, the `seq` counter |
| `static.ts` | serves `apps/web/dist`, falling back to `index.html` for the app's pages, and the build's `.br` or `.gz` copy of a file to a browser that accepts it |
| `compression.ts` | reading `Accept-Encoding`, and gzipping JSON answers of 1 KB or more |
| `resetPassword.ts` | the `reset-password` command |
| `system/qr.ts` | the QR encoder behind `openhammy qr <address>`, which `docker/start.sh` uses to show a phone where to go |

The wire format is described in [`docs/server-api.md`](../../docs/server-api.md).
