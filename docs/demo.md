# The live demo

The demo is the openHammy web app running entirely in your browser, on sample data. There is no server to
set up, no account, no trainer and no AI connection to bring: **open <https://openhammy.github.io/openHammy/>**
and click around. (Below: building and running it yourself, and how it is published.) It has a household
with two riders (Alex and Sam), a Plan around today, a Library with two collections of its own, a ride
history with charts and interval results, and a Profile with an FTP history.

You can ride, too. Press Ride on Today, pair the demo trainer and heart rate strap in "Ready to ride?", and
start. The ride screen, ERG control, the interval clock and Completion are the app's real ones; only the
radio is made up. The trainer holds whatever watts the workout asks for, so a ride follows its targets.
Ending a ride saves it in History like any other.

**Nothing you do is sent anywhere.** The page carries a Content-Security-Policy that allows it to talk only
to the host it came from, and the demo makes no requests of its own. Changes live in the page's memory:
reload it, or press **Reset demo** in the marker at the bottom of every screen, and the sample data is back
as it was. A small **Demo** marker with a link to the repository stays on every screen (over a ride it
shrinks to a badge in the corner).

## Run it from the repository

If the link above does not open (the demo is only reachable once the repository is public and Pages is
switched on, see [Publishing it](#publishing-it)), or you want to try a change to it, build it yourself:

```sh
npm install
npm run build:demo     # writes apps/web/dist-demo/, a static folder
npm run preview:demo   # serves it at http://127.0.0.1:4174/
```

`npm run build:demo` serves from the root of a host. To serve from a sub-path, such as
`https://example.org/openHammy/`, say which one when you build, with slashes at both ends:

```sh
DEMO_BASE=/openHammy/ npm run build:demo
DEMO_BASE=/openHammy/ npm run preview:demo   # http://127.0.0.1:4174/openHammy/
```

`dist-demo/` is plain files (`index.html`, `assets/`, a few icons). Any static host can serve it. The app
keeps its screens at addresses like `/openHammy/plan`, so the host should answer an unknown path with
`index.html`: `vite preview` and Cloudflare Pages do; for GitHub Pages copy `index.html` to `404.html`, which
`.github/workflows/demo.yml` does. The demo registers no service worker and needs no headers.

## How it works

The app's screens talk to the outside through five ports (auth, library, plan, history, profile, plus
system, Strava and intervals.icu; see [`apps/web/README.md`](../apps/web/README.md)). The tests already run the whole app
on in-memory fakes of them, so the demo is the smallest seam: the same screens over the same fakes, filled
with sample data. No screen is forked.

| Part | Where |
|---|---|
| The entry and its page | `apps/web/demo.html`, `apps/web/src/demo/main.tsx` |
| The sample household (riders, plan, library, collections, profile, AI suggestion) | `apps/web/src/demo/demoWorld.ts` |
| The ride history, made second by second and worked out by the app's own ride encoder | `apps/web/src/demo/syntheticRide.ts` |
| The made-up trainer, strap and cadence sensor, under the real ride host | `apps/web/src/demo/demoRide.ts` (over `packages/ride/src/fakeBluetooth.ts`) |
| The marker and Reset demo | `apps/web/src/demo/DemoBar.tsx` |
| Serving from a sub-path | `apps/web/src/nav/base.ts` (the router and links add the base), `apps/web/src/demo/baseLinks.ts` |
| The build | `vite build --mode demo` in `apps/web/vite.config.ts` |

Dates in the sample data are relative to today, so the demo always looks like it is in the middle of a
training block. The data is the same every time; it is not a recording of a real person.

A few things behave differently from a real install, on purpose: signing out signs you straight back in
(there is no password), Strava and intervals.icu show a connected rider but cannot connect another, and the AI connection
shows a token that does nothing. Bluetooth is the made-up room in every browser, including Safari and
Firefox, which have no Web Bluetooth of their own.

## Publishing it

`dist-demo/` is a static folder, so any static host can serve it: upload the folder as it is, built for the
root of the host (`npm run build:demo`) or for the sub-path it will live under (`DEMO_BASE=/path/ npm run
build:demo`), and have the host answer an unknown path with `index.html`.

`.github/workflows/demo.yml` publishes the demo to GitHub Pages, at
`https://openhammy.github.io/openHammy/` (the owner's name in lower case, then the repository's name: the
workflow builds for the sub-path `/openHammy/`, which is what the links in the README point at). It runs
**only when started by hand** (Actions, Demo, Run workflow); it does nothing on a push, a pull request or a
schedule. To make the link work, once the repository is public: enable GitHub Pages (Settings, Pages,
Source: GitHub Actions), then start the Demo workflow once. Until both are done the link answers 404 and
the workflow cannot publish. It builds for `/<repository name>/` unless you give it another base (`/`
for a custom domain) and copies `index.html` to `404.html`. CI (`ci.yml`) only checks that the demo builds,
at the root and under a sub-path.

## The screenshots

The pictures in the [README](../README.md#a-look-around) and the [overview](../README.md) at the top of it are
taken from this demo, by a script, so they show the app as it is and can be made again whenever a screen
changes:

```sh
npm run docs:screenshots                  # builds the demo, serves it, writes docs/assets/screens/
npm run docs:screenshots -- --no-build    # reuse apps/web/dist-demo as it is
npm run docs:screenshots -- --only phone-ride,wide-plan
```

It drives Google Chrome (Chromium also works: set `SCREENSHOT_BROWSER_CHANNEL=chromium`, or
`SCREENSHOT_BROWSER_PATH` to an executable) through the screens listed in `scripts/capture-screenshots.mjs`,
each one on a phone (393 x 852) and a computer (1440 x 900), in light and in dark, and saves them as
`docs/assets/screens/<device>-<screen>-<light|dark>.jpg`. The page's clock, locale and time zone are fixed
(a Monday morning in November), so the dates and figures are the same each time; the pixels are not always, so
a run rewrites most files, and a change in the pictures is one to look at, not to read as a diff. For the
ride screen and Completion the page's clock is run ahead 14 minutes, so they show a ride in progress. The
demo's own marker is hidden in these pictures. The overview picture is composed from three of them. To
show a new screen, add it to the list in the script and to the README's gallery; `npm test` fails if the
README or the docs point at a picture that is not there.
