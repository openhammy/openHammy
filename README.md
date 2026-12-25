<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/hero-dark.svg">
    <img src="docs/assets/hero-light.svg" alt="openHammy" width="720">
  </picture>
</p>

<p align="center">
  <a href="https://github.com/openhammy/openHammy/actions/workflows/ci.yml"><img src="https://github.com/openhammy/openHammy/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-AGPL--3.0--or--later-blue" alt="Licence: AGPL-3.0-or-later"></a>
</p>

<p align="center">
  <a href="https://openhammy.github.io/openHammy/"><img src="docs/assets/button-demo.svg" alt="Try the demo" height="48"></a>
  &nbsp;
  <a href="docs/install.md"><img src="docs/assets/button-self-host.svg" alt="Self-host with Docker" height="48"></a>
  &nbsp;
  <a href="https://apps.apple.com/app/id6820151693"><img src="docs/assets/button-app-store.svg" alt="Hammy on the App Store" height="48"></a>
</p>

<p align="center">
  <a href="docs/README.md">Docs</a> · <a href="docs/features.md">Features</a> · <a href="https://github.com/openhammy/openHammy/discussions">Discussions</a> · <a href="CHANGELOG.md">Changelog</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/screens/overview-dark.jpg">
    <img src="docs/assets/screens/overview-light.jpg" alt="openHammy on a computer and on two phones: the Plan, Today and the ride screen" width="880">
  </picture>
</p>

> **Status: pre-release.** There is no released image yet, so you build it from this repository
> (the [Quick start](#quick-start) shows how). Riding is in: a full workout has been ridden on a real
> smart trainer in ERG mode, with a heart-rate strap, in Chrome on a Mac. Other trainers, browsers and
> devices are not confirmed yet. See [Roadmap](#roadmap).

openHammy is a self-hosted copy of [Hammy](https://apps.apple.com/app/id6820151693), the indoor cycling
app, for one household: several riders, one login. You run it on a computer at home with one
`docker compose up` and open it in a browser, or from the home screen of a phone or tablet. Your
workouts, Plan, profiles and rides stay in one folder on that computer. No account anywhere else, no
analytics, no tracking. Everything in it is free, and nothing is switched off to push you elsewhere.

> Don't want to self-host? [Hammy does it all for you](https://apps.apple.com/app/id6820151693): no hosting,
> a native iPhone and iPad app, Garmin watch sync, and Strava connected without creating your own Strava
> app.

## A look around

Every picture here was taken from the demo by a script ([how](docs/demo.md#the-screenshots)), so it shows
the app as it is. They follow your light or dark theme.

### On a phone

<table>
  <tr>
    <td align="center" valign="top"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/screens/phone-today-dark.jpg"><img src="docs/assets/screens/phone-today-light.jpg" alt="Today on a phone: the next workout with a Ride button, this week, the last ride" width="170"></picture><br><sub><b>Today</b><br>The next ride, the week, your last ride</sub></td>
    <td align="center" valign="top"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/screens/phone-plan-dark.jpg"><img src="docs/assets/screens/phone-plan-light.jpg" alt="Plan on a phone: a week of days with the day's workout" width="170"></picture><br><sub><b>Plan</b><br>The week, and what is planned each day</sub></td>
    <td align="center" valign="top"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/screens/phone-library-dark.jpg"><img src="docs/assets/screens/phone-library-light.jpg" alt="Library on a phone: curated workouts with their profiles" width="170"></picture><br><sub><b>Library</b><br>Curated workouts, collections, your own</sub></td>
    <td align="center" valign="top"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/screens/phone-workout-dark.jpg"><img src="docs/assets/screens/phone-workout-light.jpg" alt="A workout on a phone: its profile chart, duration, IF, TSS and steps" width="170"></picture><br><sub><b>Workout</b><br>The profile and the steps</sub></td>
    <td align="center" valign="top"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/screens/phone-history-dark.jpg"><img src="docs/assets/screens/phone-history-light.jpg" alt="History on a phone: a month calendar and the rides" width="170"></picture><br><sub><b>History</b><br>A month of rides, and the load</sub></td>
  </tr>
  <tr>
    <td align="center" valign="top"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/screens/phone-ride-detail-dark.jpg"><img src="docs/assets/screens/phone-ride-detail-light.jpg" alt="A ride in History on a phone: power, target and heart rate in one chart" width="170"></picture><br><sub><b>A ride</b><br>Power against target, and heart rate</sub></td>
    <td align="center" valign="top"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/screens/phone-profile-dark.jpg"><img src="docs/assets/screens/phone-profile-light.jpg" alt="Profile on a phone: FTP, weight, W/kg and a suggested FTP" width="170"></picture><br><sub><b>Profile</b><br>FTP, weight, an FTP to accept or dismiss</sub></td>
    <td align="center" valign="top"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/screens/phone-preflight-dark.jpg"><img src="docs/assets/screens/phone-preflight-light.jpg" alt="Ready to ride? on a phone: trainer, FTP, heart rate and cadence checks" width="170"></picture><br><sub><b>Ready to ride?</b><br>Trainer, FTP and heart rate, checked</sub></td>
    <td align="center" valign="top"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/screens/phone-ride-dark.jpg"><img src="docs/assets/screens/phone-ride-light.jpg" alt="The ride screen on a phone in ERG mode" width="170"></picture><br><sub><b>Riding</b><br>ERG mode, the interval clock, heart rate</sub></td>
    <td align="center" valign="top"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/screens/phone-completion-dark.jpg"><img src="docs/assets/screens/phone-completion-light.jpg" alt="Completion on a phone: time, power, work and calories of the ride" width="170"></picture><br><sub><b>Completion</b><br>What the ride came to</sub></td>
  </tr>
</table>

### On a computer

<table>
  <tr>
    <td align="center" valign="top"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/screens/wide-today-dark.jpg"><img src="docs/assets/screens/wide-today-light.jpg" alt="Today on a computer" width="430"></picture><br><sub><b>Today</b><br>The next ride, coming up, recent rides, FTP</sub></td>
    <td align="center" valign="top"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/screens/wide-plan-dark.jpg"><img src="docs/assets/screens/wide-plan-light.jpg" alt="Plan on a computer: the week in a column beside the selected workout" width="430"></picture><br><sub><b>Plan</b><br>A week beside the day's workout</sub></td>
  </tr>
  <tr>
    <td align="center" valign="top"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/screens/wide-library-dark.jpg"><img src="docs/assets/screens/wide-library-light.jpg" alt="Library on a computer" width="430"></picture><br><sub><b>Library</b><br>Curated workouts and your own</sub></td>
    <td align="center" valign="top"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/screens/wide-workout-dark.jpg"><img src="docs/assets/screens/wide-workout-light.jpg" alt="A workout on a computer: profile chart, zones and steps" width="430"></picture><br><sub><b>Workout</b><br>Profile, zones and every step</sub></td>
  </tr>
  <tr>
    <td align="center" valign="top"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/screens/wide-history-dark.jpg"><img src="docs/assets/screens/wide-history-light.jpg" alt="History on a computer: a month of rides beside the selected ride's chart" width="430"></picture><br><sub><b>History</b><br>The month beside a ride's power chart</sub></td>
    <td align="center" valign="top"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/screens/wide-training-load-dark.jpg"><img src="docs/assets/screens/wide-training-load-light.jpg" alt="Training load on a computer: weekly TSS as bars" width="430"></picture><br><sub><b>Training load</b><br>Weekly TSS over 4, 8 or 26 weeks</sub></td>
  </tr>
  <tr>
    <td align="center" valign="top"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/screens/wide-profile-dark.jpg"><img src="docs/assets/screens/wide-profile-light.jpg" alt="Profile on a computer: FTP, a suggested FTP and the FTP history" width="430"></picture><br><sub><b>Profile</b><br>FTP and zones, weight, goals</sub></td>
    <td align="center" valign="top"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/screens/wide-ride-dark.jpg"><img src="docs/assets/screens/wide-ride-light.jpg" alt="The ride screen on a computer" width="430"></picture><br><sub><b>Riding</b><br>The ride screen on a wide display</sub></td>
  </tr>
</table>

## What it does

| | |
|---|---|
| **Library** | The curated workouts and collections, an editor for your own, FIT workout files in and out |
| **Plan** | Week and month views, workouts and collections on days, planned load |
| **History** | Every ride with its power chart, weekly training load, FIT export |
| **Riding** | A smart trainer in ERG mode, heart rate and cadence over Web Bluetooth (in progress) |
| **Profiles** | Up to eight riders, each with FTP, zones, weight, goals and units |
| **Strava** | Rides upload through a Strava app you create yourself |
| **Your own AI** | Claude Code, Codex, Cursor and others can read your rides and add workouts, over MCP |
| **Your data** | Download everything in one zip, an optional nightly backup, a one-folder database |
| **Installable** | Add it to the home screen; the app shell works offline |

All of it, with the details: [docs/features.md](docs/features.md).

## Quick start

You need a computer that stays on and runs [Docker](https://docs.docker.com/get-started/get-docker/)
with Compose (and `buildx` until the first release). Both Intel/AMD and ARM machines work, including
a Raspberry Pi 4 or 5 and a Mac with an Apple chip. See [docs/hosts.md](docs/hosts.md) for the
details. Run this command on the computer that will host openHammy (if it is a Mac, read
[On a Mac](docs/install.md#on-a-mac) first):

```sh
curl -fsSL https://raw.githubusercontent.com/openhammy/openHammy/main/install.sh | sh
```

It checks Docker, downloads openHammy (using a source tarball if `git` is missing), asks whether to
use it on this computer only (no account, no keys) or also on phones via Tailscale, writes
`docker/.env` with mode `0600`, starts openHammy, and prints the address. With no Tailscale key that
is <http://127.0.0.1:8080>: open it and choose the household password. If you prefer to let an AI
agent install it for you, copy the prompt in
[docs/install.md](docs/install.md#install-with-an-ai-agent).

To do the steps by hand instead:

```sh
git clone https://github.com/openhammy/openHammy.git
cd openHammy/docker
cp .env.example .env
./start.sh --build
```

`./start.sh --build` builds the image from the files you cloned (a few minutes the first time), starts
it, waits until openHammy answers, and prints the address to open it at. With no Tailscale key that is
<http://127.0.0.1:8080> on that computer: open it and choose the household password. That is a complete
setup, with no account anywhere. Once Tailscale is added, the same script prints an `https://` address
and a QR code of it, so a phone can open it by scanning the screen.

> There is no release image to download yet, which is why the command says `--build`. Once there is one,
> plain `./start.sh` downloads it (about 65 MB).

Other ways in: [on Windows](docs/install.md#on-windows), [with an AI agent doing it for you](docs/install.md#install-with-an-ai-agent),
and [openHammy alone, with no Tailscale container](docs/install.md#only-openhammy-no-tailscale-container).

There are two equal ways to use it, and you can start with the first and add the second whenever you
want other devices:

- **On this computer only.** No Tailscale, no account. Open <http://127.0.0.1:8080> in Chrome or Edge on
  the computer that hosts it, ride there with a Bluetooth trainer, and add it as an app from the browser.
- **Also on phones, tablets and other computers.** Add Tailscale: a free account, one key in `.env` and
  two settings in its admin console give the app an HTTPS address that only your devices can reach. Or
  use your own HTTPS ([docs/https.md](docs/https.md)). The phone steps, for an iPhone and for Android, each
  in order: [docs/phone.md](docs/phone.md).

[docs/install.md](docs/install.md) has every step, running Compose yourself, a busy port 8080, the
home-screen install and resetting the password. To update later: `git pull`, then `./start.sh --build` (once
there is a release image, `docker compose pull` comes between them; do not run it before: it stops with
`denied`) ([docs/update.md](docs/update.md)). To work on the code instead, see
[Develop](CONTRIBUTING.md#develop); [apps/server/README.md](apps/server/README.md) covers running the
server.

## Devices and browsers

Everything except riding works in any modern browser. Riding needs Web Bluetooth: Chrome and Edge (and
other Chromium browsers) on a computer or Android have it. Firefox and Safari do not, and an iPhone or
iPad can ride only in [Bluefy](docs/ios.md), not from the home-screen icon. Riding is new: a full workout
has been ridden on a real trainer in Chrome on a Mac, and the other browsers are not confirmed yet. The
full table, and why HTTPS matters, is in
[docs/devices.md](docs/devices.md); if a trainer does not connect, see
[docs/bluetooth.md](docs/bluetooth.md).

## Your data

Everything lives in one folder that you choose, mounted at `/data` in the container: `openhammy.sqlite`
(settings, profiles, rides and their samples, workouts, the Plan, collections), `backups/` (the optional
nightly copies, and the copy made before an update changes the database) and `tailscale/` (the node
state, so the address survives restarts).

Back this folder up. It holds every rider's rides and heart rate, and it is not encrypted; see
[SECURITY.md](SECURITY.md). Nothing leaves the computer except an optional once-a-day check for a new
release on GitHub and, if you turn it on, uploads to the Strava app you set up yourself or to a rider's own intervals.icu account.

## Docs

| I want to | Read |
|---|---|
| Click around without installing anything | [docs/demo.md](docs/demo.md) |
| See everything it does | [docs/features.md](docs/features.md) |
| Install it | [docs/install.md](docs/install.md) |
| Install it on Windows | [docs/install.md#on-windows](docs/install.md#on-windows) |
| Have an AI agent install it for me | [docs/install.md#install-with-an-ai-agent](docs/install.md#install-with-an-ai-agent) |
| Use it on my iPhone or Android phone, in order | [docs/phone.md](docs/phone.md) |
| Update it, or go back a release | [docs/update.md](docs/update.md) |
| Know what computer it needs | [docs/hosts.md](docs/hosts.md) |
| Know which browsers and devices can ride | [docs/devices.md](docs/devices.md) |
| Use my own HTTPS certificate, not Tailscale, for other devices | [docs/https.md](docs/https.md) |
| Ride from an iPhone or iPad | [docs/ios.md](docs/ios.md) |
| Fix a trainer that will not connect | [docs/bluetooth.md](docs/bluetooth.md) |
| Connect Strava | [docs/strava.md](docs/strava.md) |
| Connect my own AI (Claude Code, Codex, Cursor…) | [docs/ai.md](docs/ai.md) |
| Back up and restore my data | [docs/backup-and-restore.md](docs/backup-and-restore.md) |
| See all the docs | [docs/README.md](docs/README.md) |
| Get help | [SUPPORT.md](SUPPORT.md) |
| Report a security problem | [SECURITY.md](SECURITY.md) |
| Fix something or add something | [CONTRIBUTING.md](CONTRIBUTING.md) |
| Work on the code with an AI tool | [AGENTS.md](AGENTS.md) |
| Know what the name and icon rules are | [TRADEMARK.md](TRADEMARK.md) |
| Know how we treat each other | [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) |
| See what is bundled and under which licence | [NOTICE](NOTICE) |
| Read what changed in a release | [CHANGELOG.md](CHANGELOG.md) |

## Roadmap

| Phase | What |
|---|---|
| 1B | The server (Node, Hono, SQLite): household login, profiles, sync, and the client's real adapters |
| 1C | Docker image, compose with a Tailscale sidecar, the install guide, end-to-end tests |
| 2 | Riding in the browser over Web Bluetooth (trainer, heart rate, cadence), with rides saved to the server and shown in History |
| 3 | FIT export, FIT workout import, FTP tests, custom collections |
| 4 | Strava, with an app you create yourself |
| 5 | Export everything, nightly backup, update notice, the release pipeline |

Phase 2 is in progress; every other phase above is built. After version 1: connecting an AI assistant
to your own openHammy through MCP. The order is the plan.

## Community

- **Questions:** [Discussions › Q&A](https://github.com/openhammy/openHammy/discussions/categories/q-a)
- **Ideas:** [Discussions › Ideas](https://github.com/openhammy/openHammy/discussions/categories/ideas).
  Bigger features start here, before any code.
- **Show your setup:** [Discussions › Show and tell](https://github.com/openhammy/openHammy/discussions/categories/show-and-tell)
- **Bugs and agreed work:** [Issues](https://github.com/openhammy/openHammy/issues). Issues are for
  work that is already agreed.

[CONTRIBUTING.md](CONTRIBUTING.md) says what is welcome and how, and [SUPPORT.md](SUPPORT.md) where to get help.
Everyone taking part follows the [code of conduct](CODE_OF_CONDUCT.md).

## How openHammy is built

openHammy is built with Claude Code. A person decides what
goes in, reviews it and ships every release; the AI tool writes much of the code under that
direction. Tests guard the logic: the ride and workout rules are checked against figures frozen from
the original app, and a change that breaks one is wrong, not the test. Claude is named as co-author
on the commits it helped write (the `Co-Authored-By` trailer), so the history shows it.

If you work on openHammy with an AI tool, that is fine. See "Using AI tools" in
[CONTRIBUTING.md](CONTRIBUTING.md) and the rules in [AGENTS.md](AGENTS.md).

## Licence

openHammy is licensed under the [GNU Affero General Public License, version 3](LICENSE) or (at your
option) any later version (SPDX: `AGPL-3.0-or-later`).

> [!IMPORTANT]
> Some things are not covered by the AGPL:
>
> - The **Hammy name, mascot and icon artwork** are not under the AGPL. If you publish a fork, give
>   it another name and other artwork. See [TRADEMARK.md](TRADEMARK.md).
> - The **Strava brand assets** (the Connect with Strava button and the Powered by Strava logos)
>   belong to Strava and are used under Strava's brand guidelines. See [NOTICE](NOTICE).

To report a security problem, see [SECURITY.md](SECURITY.md).
