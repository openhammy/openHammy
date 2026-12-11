# Security policy

openHammy is a hobby project run by a few people. This page says how to report a problem, what to
expect, and, honestly, what openHammy protects and what it does not.

## Supported versions

Only the **latest release** gets security fixes. There are no long-term-support branches. Until the
first release, only the `main` branch is supported. To get a fix, update to the latest release.

## Reporting a vulnerability

Please **do not open a public issue** for a security problem.

Report it privately with GitHub's private vulnerability reporting:
**[Report a vulnerability](https://github.com/openhammy/openHammy/security/advisories/new)**
(the *Security* tab of the repository, then *Report a vulnerability*). Only the maintainers see it.
There is no email address for reports.

Please include what you found, the steps to reproduce it, and the version or commit.

### What to expect

This is a hobby project. There is no service-level agreement and no bug bounty.

- A maintainer will usually reply within about a week, and sometimes sooner. If a week passes with no
  reply, add a comment on your report.
- Fixes land as time allows. A serious problem comes first.
- When a fix is released, the advisory is published and you are credited if you want to be.
- Please give us a reasonable time to fix a problem before you tell anyone else.

## What is in scope

openHammy runs on a computer you control and keeps its data in one folder there. Problems that matter
most: reaching data without the household password, bypassing the cross-site write check, the server
or browser sending data to a third party, and anything that exposes the password hash, session
cookies, the Strava client secret and tokens or a rider's intervals.icu API key.

Not in scope: problems that need access to the computer or the data folder in the first place (see
below), and a Tailscale, Docker or browser problem that is not caused by openHammy.

## Security model

This describes what the server does. It was checked against the server's code on 22 November 2026; the
files that do each thing are named in brackets so you can read them yourself.

openHammy is meant for **one household on a private network**: your own computer, used on that
computer or reached over Tailscale. It is not meant to be put on the open internet.

### What it does

- **One required household password.** Until it is set, every call that reads or changes data answers
  `401 household_required`. Only the health check (`{"ok":true}`), the call that says whether a password
  exists, and the sign-in calls answer without a sign-in (`apps/server/src/app.ts`); the web app's own files are
  public too. That is also why the first person to open a new openHammy chooses the password: do it before you
  share any address. There is no way to turn the password off. It is stored only as a salted scrypt
  hash (from Node's `node:crypto`; `auth/password.ts`).
- **Sessions.** A successful sign-in sets a cookie named `__Host-openhammy-session` that is `HttpOnly`,
  `Secure` and `SameSite=Lax` (the `__Host-` prefix makes a browser refuse it unless it is `Secure` and
  not shared with a parent domain; `auth/context.ts`). The database keeps only a SHA-256 of its random
  value, not the value (`auth/sessions.ts`). A session lasts one year and is renewed when used (at most
  every six hours). "Sign out everywhere" on the Profile page revokes all sessions at once, and so does
  changing the password (the one you changed it in stays) or resetting it. There is no way to revoke one
  other session.
- **Login attempts are limited**, to 5 a minute per address, counted together over signing in, choosing the
  first password and the password check of a change, and every attempt counts, right or wrong
  (`auth/rateLimit.ts`, `auth/routes.ts`). In the Docker compose setup the server believes no
  `X-Forwarded-For`, so the whole household, behind Tailscale's HTTPS, shares one limit: a wrong guess from
  any device counts for all of them. (Run on its own, without that setting, the server believes a proxy on
  the same machine and reads the address it adds; `security/clientIp.ts`.)
- **Cross-site write protection.** `SameSite=Lax` is not enough on its own: `ts.net` is on the Public
  Suffix List, so every service on your tailnet (`something.<tailnet>.ts.net`) counts as the *same
  site* as openHammy. So every request under `/api` that changes anything must also either carry
  `Sec-Fetch-Site: same-origin` or have an `Origin` header that matches openHammy's own address (or one
  listed in `OPENHAMMY_ORIGIN`). A write with neither is refused with `403 cross_site_request`
  (`security/csrf.ts`).
- **The browser talks to its own server and nothing else.** The page's Content-Security-Policy has
  `connect-src 'self'` and `default-src 'self'`, with no framing (`frame-ancestors 'none'`). The server
  adds it to every response, with HSTS, `nosniff` and a strict referrer policy
  (`apps/web/headers/security-headers.txt`, `security/headers.ts`).
- **AI apps get their own key, which you can revoke.** The connection point for an AI app (`/mcp`) takes an
  access token you make in the app (`ohm_` and a random value; only its hash is kept; at most 20), not the
  household password and not a cookie. A token reads every rider's data and can add workouts, plan entries and
  collections, and tidy up only what an AI added itself: it cannot touch rides, FTP or settings
  ([docs/ai.md](docs/ai.md)). Each token is limited to 600 calls a minute, and wrong tokens to 20 tries a
  minute per address (`app.ts`). Changing or resetting the household password revokes every token
  (`ai/tokens.ts`). The calls an AI made are logged for 180 days.
- **openHammy's container has little to work with.** In the compose files it runs as an ordinary user with all Linux
  capabilities dropped, `no-new-privileges`, a read-only filesystem apart from the data folder and a scratch
  space in memory, and the port is published on `127.0.0.1` only. The exception is `compose.tls.yaml`
  (your own certificate), which listens on your network on purpose ([docs/https.md](docs/https.md)).
- **No analytics, no tracking, no accounts elsewhere.** The only outbound calls are an optional
  once-a-day check for a new release on GitHub (on by default, and it can be turned off; it sends nothing
  about the household) and, once a rider connects, the
  server's calls to the Strava app you create yourself (connecting, uploading rides, disconnecting) and to
  the rider's own intervals.icu account (checking their key, uploading rides, sending FTP and weight, and making, moving, deleting and reading their calendar's planned workouts).
  The browser never talks to Strava or intervals.icu and is never sent a token, the client secret or an API key.
- **Forgotten password.** It is reset by a command run on the host computer. There is no email and no
  recovery link.
- **The Strava client secret and each rider's Strava tokens** are stored in the SQLite file, in plain
  text, so protect that file (and its backups) like the password. Disconnecting a rider revokes their
  authorization at Strava and deletes their tokens. See [docs/strava.md](docs/strava.md).
- **Each rider's intervals.icu API key** is stored there the same way. A key opens that rider's whole
  intervals.icu account, and intervals.icu has no call to end one: disconnecting deletes the key here, and
  the rider revokes it in their intervals.icu settings. See [docs/intervals.md](docs/intervals.md).

### What it does not do

- **It does not encrypt the data folder.** `openhammy.sqlite`, `backups/` and the other files are
  plain files. Anyone who can read them can read every rider's rides, heart rate, Strava tokens
  and secret and intervals.icu keys. Use full-disk encryption on the computer if that matters to you. Backups hold
  everything, too.
- **The plain port is reachable on the tailnet too.** Tailscale's container runs in userspace mode,
  so a tailnet device can open `http://openhammy:8080` directly, without HTTPS. It meets the same
  password and the same shared sign-in limit, and cannot fake its address to get around it, because
  the server believes no forwarded headers there. Browsers do not send the `Secure` session cookie
  over plain HTTP (except to `127.0.0.1` on the computer itself), so a session cannot be used that way
  from another device.
- **Anyone on your tailnet can reach the login page.** Tailscale decides who is on the tailnet, not
  openHammy. They cannot get past it without the household password, but they can try it (within the
  rate limit). Share the tailnet, and the node, with people you trust.
- **There is one password for the household.** There are no separate accounts, no roles and no
  per-profile secrets. Anyone signed in can open every rider's profile, change it and delete rides.
- **No two-factor sign-in, no audit log.**
- **The address is public in one way.** Tailscale puts the device's full name in the public
  certificate-transparency log, so `openhammy.<tailnet>.ts.net` is publicly *visible*. It is still
  reachable only from the tailnet.
- **It does not protect against the computer it runs on.** Someone with access to the host, the
  Docker daemon or the data folder can do anything.
- **It is not hardened for the open internet.** Do not expose it with Tailscale Funnel, port
  forwarding or a public reverse proxy.
