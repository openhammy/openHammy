<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/hero-dark.svg">
    <img src="docs/assets/hero-light.svg" alt="openHammy" width="720">
  </picture>
</p>

<p align="center">
  <a href="https://github.com/openhammy/openHammy/actions/workflows/ci.yml"><img src="https://github.com/openhammy/openHammy/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-AGPL--3.0-blue" alt="Licence: AGPL-3.0"></a>
</p>

<p align="center">
  <a href="docs/install.md"><img src="docs/assets/button-self-host.svg" alt="Self-host with Docker" height="48"></a>
  &nbsp;
  <a href="https://apps.apple.com/app/id6820151693"><img src="docs/assets/button-app-store.svg" alt="Hammy on the App Store" height="48"></a>
</p>

<p align="center">
  <a href="docs/README.md">Docs</a> · <a href="https://github.com/openhammy/openHammy/discussions">Discussions</a> · <a href="CHANGELOG.md">Changelog</a>
</p>

> **Status: pre-release.** There is no released image yet, so you build it from this repository
> (the [Quick start](#quick-start) shows how). Riding is in but has not been tried on real trainers
> yet. See [Roadmap](#roadmap).

## Try the demo

The demo is the web app running entirely in your browser, on sample data: no server, no account, no
trainer. Click around, or start a ride on the made-up trainer. Nothing you do is sent anywhere.

<!-- DEMO-URL: add the live demo link here once the demo is hosted (docs/demo.md, "Publishing it"). -->

```sh
npm install
npm run build:demo && npm run preview:demo   # http://127.0.0.1:4174/
```

More in [docs/demo.md](docs/demo.md).

## Why openHammy

openHammy is a self-hosted copy of [Hammy](https://apps.apple.com/app/id6820151693), the indoor
cycling app. You run it on a computer at home, with one `docker compose up`, and open it in a
browser or from the home screen of your phone or tablet. Your workouts, your Plan, your profiles and
your rides stay in one folder on that computer. There is no account anywhere else, no analytics and
no tracking.

Everything in openHammy is free, and nothing in it is switched off to push you elsewhere. It is made
for one household: several riders, one login.

Hammy, the paid app, is the other way to do the same thing. It sells convenience, not features you
are missing here: no hosting to set up, a native iPhone and iPad app, Garmin watch sync, and Strava
connected without creating your own Strava app. If you like to host your own, openHammy is for you.

> Don't want to self-host? [Hammy does it all for you](https://apps.apple.com/app/id6820151693)

## Features

What exists today (the server keeps the household's data in one SQLite file in its data folder and
serves the web client, which syncs with it):

- **Household login.** One household password, created on the first visit and entered once per
  device (sessions last a year); there is no setting that turns it off.
- **Library and editor.** The curated workouts and collections, and an editor for your own workouts
  with a profile chart. Add step asks for the length and the zone (seven zone keys, a fine-tune value
  you can type in % of FTP or watts); Select picks several steps to set together, and one Undo puts
  them back. Any workout can be exported as a FIT workout file, and a FIT workout file can
  be imported as one of your own.
- **Your own collections.** Put workouts together for a goal (Add to collection on any workout), reorder
  and edit them, and add the whole collection to your Plan.
- **Plan.** Week and month views, adding workouts and collections (curated or your own) to days, planned load.
- **History.** Rides with a power chart, details and weekly training load. A ride exported as a FIT file
  names openHammy and its version as its source.
- **The ride screen.** Keeps the screen on, and with a heart rate strap draws the live heart rate as a line
  over the workout's profile, with its average and highest reading.
- **Profiles.** "Who's riding?", with up to eight riders, each with FTP and power zones, weight, goals, units
  and heart rate consent.
- **Strava, with an app of your own.** Connect each rider to Strava through an app you create on
  your own Strava account (a Strava subscription is needed to create one). Rides upload from the
  server, with a note of what is waiting; see [docs/strava.md](docs/strava.md).
- **Your data is yours.** *Profile › Backups* has *Download everything*: one zip with your rides as FIT files,
  your own workouts as FIT workout files and a JSON file with the rest. An optional nightly copy of
  the database (off until you turn it on) keeps the last 14 in the data folder, and a copy is made
  before any update changes the database. To put one back, see
  [docs/backup-and-restore.md](docs/backup-and-restore.md).
- **Connect your own AI.** *Profile › Settings › AI connection* makes access tokens for AI apps on your own
  computer (Claude Code, Codex, Cursor, VS Code, Kimi Code, LM Studio and others), which can then read your
  rides (down to their samples), plan and workouts through an MCP server, add workouts, plan entries and collections (marked AI), change or remove only what it added itself (each change can be undone), and suggest an FTP that changes only if you accept it. Your own subscription pays for the AI;
  openHammy never calls one. See [docs/ai.md](docs/ai.md).
- **An update notice.** Once a day the server asks GitHub whether a newer release exists, and Profile
  says so. You can turn the check off there; it is the only call openHammy makes besides the Strava
  app you set up yourself.
- **Settings of this device and About.** *Keep screen awake* is on unless you turn it off, and asks the
  browser's Screen Wake Lock for the screen while openHammy is open; *About openHammy* shows the
  version, the licence and support links, and the licences of the libraries openHammy is built with.
- **Installable.** A web app manifest and a service worker keep the app shell available offline.
- **One command to run.** `./start.sh` (or `docker compose up -d`) starts the server and, if you want
  access from other devices, a Tailscale container that provides the HTTPS address. The script prints
  that address and a QR code of it.

Coming, in the order of the [roadmap](#roadmap):

- **Riding** (Phase 2, in progress): a smart trainer in ERG mode, heart rate and cadence over Web
  Bluetooth. The ride screens are in. A finished ride is saved in the browser, uploaded to your
  server as soon as it answers (a ride finished while the server is out of reach waits, and survives a
  reload), and shows in History on every device; deleting it there deletes it on the server. The
  built-in FTP tests can be ridden from the Library (the Ramp Test even before you know your FTP):
  afterwards Completion suggests an FTP, and you accept or dismiss it. Accepting adds a dated FTP
  entry; your answer is kept in your account, so the suggestion is not offered again on another
  device.

## Quick start

You need a computer that stays on, with [Docker](https://docs.docker.com/get-started/get-docker/)
(including Compose) and git. Both Intel/AMD and ARM (a Raspberry Pi 4 or 5, a Mac with an Apple chip)
work; [docs/hosts.md](docs/hosts.md) has the details. On a Mac, read
[On a Mac](docs/install.md#on-a-mac) first. On that computer:

```sh
git clone https://github.com/openhammy/openHammy.git
cd openHammy/docker
cp .env.example .env
./start.sh --build
```

`./start.sh --build` builds the image from the files you cloned (a few minutes the first time, and it
downloads Node's base image and the npm packages), starts it, waits until openHammy answers, and then
prints the address to open it at. Once there is a release, plain `./start.sh` downloads the release image
(about 65 MB) instead. With no Tailscale key the address is
<http://127.0.0.1:8080> on that computer: open it and choose the household password. That is a complete
setup, with no account anywhere. Once Tailscale is added (below), the same script prints the
`https://` address and a QR code of it, so a phone can open it by scanning the screen.

Without the script, the same start is `docker compose -f compose.yaml -f compose.build.yaml up -d --build`
(it prints no message at the end), if you prefer to run Compose yourself. If port 8080 is busy,
put `OPENHAMMY_PORT=8081` in `.env` and run it again.

> This note disappears with the first release: there is no image to download until then, which is why
> the commands above say `--build`.

There are two equal ways to use it:

- **On this computer only.** No Tailscale, no account. Open <http://127.0.0.1:8080> in Chrome or Edge on
  the computer that hosts it, ride there with a Bluetooth trainer, and add it as an app from the browser.
  What it cannot do: other devices cannot reach it, Safari has no Web Bluetooth, and the computer must
  be awake.
- **Also on phones, tablets and other computers.** Add Tailscale: a Tailscale container in the same
  compose file gives the app an HTTPS address that your devices can reach from anywhere, and only your
  devices. That takes a free Tailscale account, one key in `.env` and two settings in its admin console.
  Or use your own HTTPS ([docs/https.md](docs/https.md)).

Start with the first; add the second whenever you want other devices. [docs/install.md](docs/install.md)
has every step, the home-screen install, resetting the password and a section for the Mac. To update
later: `git pull`, then `docker compose pull`, then `./start.sh` (the image does not carry the script or
the compose file, so `docker compose pull` alone is not enough; [docs/update.md](docs/update.md)).

To work on the code instead, see [Develop](CONTRIBUTING.md#develop). The dev client forwards `/api` to a
server on port 8080; [apps/server/README.md](apps/server/README.md) covers running it, its settings
and the household password.

## Devices and browsers

Everything except riding works in any modern browser. Riding needs Web Bluetooth, which only
Chromium browsers have, and which iPhones and iPads do not have in any browser except Bluefy. Riding
is new and has not been tried on real trainers yet; this table is the plan, and the first real-trainer
tests will confirm it.

| Where you open it | The app (Library, Plan, History, Profile) | Riding |
|---|---|---|
| Chrome or Edge on Windows, macOS, Linux | Yes | Yes (Linux may need a Chrome flag) |
| Other Chromium browsers (Brave, Opera) | Yes | Yes (Brave needs a setting turned on) |
| Firefox or Safari on a computer | Yes | No: no Web Bluetooth |
| Chrome on Android, in the browser or installed | Yes | Yes |
| iPhone or iPad, **home-screen shortcut** | Yes | No: a home-screen shortcut cannot reach Bluetooth |
| iPhone or iPad, **in Bluefy** | Yes | Yes: open the same openHammy address in Bluefy |

On an iPhone or iPad, add openHammy to the home screen for everyday use. To ride, open the same
address in Bluefy ([docs/ios.md](docs/ios.md)). Or ride from a laptop or an Android device. If a trainer
does not connect, see [docs/bluetooth.md](docs/bluetooth.md).

HTTPS is required for the service worker, the home-screen install and Web Bluetooth, except on the
computer that hosts openHammy, where `http://127.0.0.1` counts as secure. For other devices the install
guide uses Tailscale to provide HTTPS; [docs/https.md](docs/https.md) shows the way without Tailscale,
with a certificate of your own.

## Your data

Everything lives in one folder that you choose, mounted at `/data` in the container:

| Path | What it is |
|---|---|
| `openhammy.sqlite` | Everything: settings, profiles, rides and their samples, workouts, the Plan, collections |
| `backups/` | Nightly copies of the database if you turn that on, and the copy made before an update changes the database |
| `tailscale/` | The Tailscale container's node state, so the address survives restarts |

Back this folder up. It holds every rider's rides and heart rate, and it is not encrypted; see
[SECURITY.md](SECURITY.md). Nothing leaves the computer except an optional once-a-day check for a new
release on GitHub and, if you turn it on, uploads to the Strava app you set up yourself.

## Docs

| I want to | Read |
|---|---|
| Install it | [docs/install.md](docs/install.md) |
| Update it, or go back a release | [docs/update.md](docs/update.md) |
| Know what computer it needs | [docs/hosts.md](docs/hosts.md) |
| Use my own HTTPS certificate, not Tailscale, for other devices | [docs/https.md](docs/https.md) |
| Ride from an iPhone or iPad | [docs/ios.md](docs/ios.md) |
| Fix a trainer that will not connect | [docs/bluetooth.md](docs/bluetooth.md) |
| Connect Strava | [docs/strava.md](docs/strava.md) |
| Connect my own AI (Claude Code, Codex, Cursor…) | [docs/ai.md](docs/ai.md) |
| Back up and restore my data | [docs/backup-and-restore.md](docs/backup-and-restore.md) |
| See all the docs | [docs/README.md](docs/README.md) |
| Report a security problem | [SECURITY.md](SECURITY.md) |
| Fix something or add something | [CONTRIBUTING.md](CONTRIBUTING.md) |
| Work on the code with an AI tool | [AGENTS.md](AGENTS.md) |
| Know what the name and icon rules are | [TRADEMARK.md](TRADEMARK.md) |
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

[CONTRIBUTING.md](CONTRIBUTING.md) says what is welcome and how.

## How openHammy is built

openHammy is built with Claude Code. A person decides what
goes in, reviews it and ships every release; the AI tool writes much of the code under that
direction. Tests guard the logic: the ride and workout rules are checked against figures frozen from
the original app, and a change that breaks one is wrong, not the test. Claude is named as co-author
on the commits it helped write (the `Co-Authored-By` trailer), so the history shows it.

If you work on openHammy with an AI tool, that is fine. See "Using AI tools" in
[CONTRIBUTING.md](CONTRIBUTING.md) and the rules in [AGENTS.md](AGENTS.md).

## Licence

openHammy is licensed under the [GNU Affero General Public License, version 3](LICENSE).

> [!IMPORTANT]
> Some things are not covered by the AGPL:
>
> - The **Hammy name, mascot and icon artwork** are not under the AGPL. If you publish a fork, give
>   it another name and other artwork. See [TRADEMARK.md](TRADEMARK.md).
> - The **Strava brand assets** (the Connect with Strava button and the Powered by Strava logos)
>   belong to Strava and are used under Strava's brand guidelines. See [NOTICE](NOTICE).

To report a security problem, see [SECURITY.md](SECURITY.md).
