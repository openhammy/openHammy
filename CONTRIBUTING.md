# Contributing to openHammy

Thank you for looking. openHammy is small and run by a few people, so a few simple rules keep it
manageable.

## What is welcome straight away

- Small fixes: a bug, a typo, a wrong word on a screen, a broken link, a missing test.
- Small improvements that touch one area and need no discussion.

Open a pull request. Say what changed and why in a few lines.

## Your first contribution

New here? A small change is the best way in, and the review of it is how you learn what we care about.
Good first changes:

- a step in the docs that did not work for you or was unclear (the Windows steps in
  [docs/install.md](docs/install.md#on-windows) especially, which nobody has confirmed yet);
- a wrong or awkward word on a screen, a broken link, a typo;
- a missing test for something that already works.

Issues that suit a beginner carry the
[`good first issue`](https://github.com/openhammy/openHammy/labels/good%20first%20issue) label. There may be
none open right now: then pick one of the above, or ask in
[Discussions › Q&A](https://github.com/openhammy/openHammy/discussions/categories/q-a).

The way: fork the repository, clone your fork, `npm install`, `npm run dev` and look at what you will
change ([Develop](#develop)), make the change, run `npm run check`, and open a pull request that says
what changed and why in a few lines. The first time, CI waits for a maintainer to approve it
([What CI does](#what-ci-does)). Everyone taking part follows the [code of conduct](CODE_OF_CONDUCT.md).

## Discuss it first

For anything bigger, such as a new feature, a new screen, a change to how data is stored or synced,
or a new dependency, **start a discussion in
[Discussions › Ideas](https://github.com/openhammy/openHammy/discussions/categories/ideas) and wait for
a reply before writing code.** Bigger features are only accepted after the idea was agreed there.
Once it is, an issue is opened for it. This is not a test of your idea. It saves you from building
something that does not fit, and saves us from turning down finished work.

Issues are for work that is already agreed: bugs, and features that were discussed. Questions go to
[Discussions › Q&A](https://github.com/openhammy/openHammy/discussions/categories/q-a).

## Where to ask what

| I want to | Go to |
|---|---|
| Ask how something works, or why | [Discussions › Q&A](https://github.com/openhammy/openHammy/discussions/categories/q-a) |
| Suggest a feature or a change | [Discussions › Ideas](https://github.com/openhammy/openHammy/discussions/categories/ideas) |
| Show my setup or what I built | [Discussions › Show and tell](https://github.com/openhammy/openHammy/discussions/categories/show-and-tell) |
| Report a bug | [New issue › Bug report](https://github.com/openhammy/openHammy/issues/new/choose) |
| Ask for a small improvement (one area, no discussion needed) | [New issue › Small improvement](https://github.com/openhammy/openHammy/issues/new/choose) |
| Work on an agreed feature | The issue that was opened for it |
| Report a security problem | [SECURITY.md](SECURITY.md), privately. Never a public issue. |
| Report behaviour that broke the code of conduct | [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md), privately |
| Find the right place, or get help installing | [SUPPORT.md](SUPPORT.md) |
| Fix something small | Open a pull request |

## Layout

```
apps/web/          the web client (React, Vite)
apps/server/       the server (Node, Hono, SQLite)
packages/domain/   the rules shared by the client and the server: workout model, plan, validation
packages/ride/     the ride engine (Phase 2 in progress; see packages/ride/README.md)
packages/catalog/  the curated workout library and collections (catalog.json)
docker/            the image, the compose file with the Tailscale container, and serve.json
apps/e2e/          the browser test: Chrome drives the built server and web app
docs/              documentation
```

The client and the server share `packages/domain` so that a rule exists once. Please keep it that
way: put a rule that both need there, not in each.

## Develop

You need Node 22 or newer (CI uses Node 24).

```sh
npm install
npm run dev          # the server and the web client together: open http://127.0.0.1:5173
npm test             # the tests for the repo scripts and every workspace
npm run typecheck
npm run check        # forbidden-text check, typecheck, tests, build and bundle size, as CI runs them
npm run e2e          # after npm run build: Chrome walks through the built app (CI runs this too)
```

`npm run dev` starts the server (port 8080, its data in `apps/server/data`) and the web client (port
5173, which forwards `/api` to the server) in one terminal; Ctrl+C stops both. The first time you open
the client it asks you to create a household password: that is your own local one, nothing to look up.
To run one of them alone, use `npm run dev:server` or `npm run dev:web`. To try the Docker image you
changed, `./start.sh --build` in `docker/` ([docker/README.md](docker/README.md)).

## Guidelines

- **Keep it dependency-light.** A new dependency needs a reason, and for anything but a tiny fix it
  is a discussion first. The browser should ship little code and the server should stay small. When a
  dependency that runs (not a development tool) is added, removed or updated, run
  `node scripts/generate-licences.mjs` and commit `apps/web/src/profile/licences.json`, the list on
  Settings › About openHammy › Licences; `npm test` fails until you do.
- **Click through what you touched.** Run the app and use the change, in the browser you changed it
  for. Tests do not replace looking. Say in the pull request where you tried it.
- **Ride and ERG logic gets a test.** Trainer control, the ride clock, ERG targets, recording and
  recovery are easy to get subtly wrong and nearly impossible to check by clicking. Behaviour you
  change gets a test; screen tests use the in-memory fakes in each feature's `fake*.ts` files.
- **Ported Swift tests stay one to one.** The ride logic is a port of an existing Swift
  implementation. Each Swift test becomes one TypeScript test with the same figures.
  `packages/domain` also compares against figures frozen from that implementation (`swiftParity`,
  `planParity`). If one fails, the code is wrong, not the file.
- **No analytics, tracking or outside hosts.** The browser talks to its own server and nothing else
  (`connect-src 'self'`). The server's own calls go only to GitHub (the update check) and to the Strava and
  intervals.icu accounts a rider connects. A change that adds a call to any other third party will not be merged.
- **Leave `CHANGELOG.md` alone.** Release notes are written when a release is made.
- **Do not add the Hammy name or mascot** to forks or new artwork; see [TRADEMARK.md](TRADEMARK.md).

## Using AI tools

Use whatever tools you like, including AI assistants. The bar is the same as for any contribution:

- you understand every line you send, and can explain why it is there;
- you ran it and tried it yourself, not only the tests;
- you answer review questions yourself, not by pasting the tool's answer back;
- it follows the guidelines above and does not add code you cannot vouch for.

A pull request that looks generated, was not tried and cannot be explained will be closed. openHammy
is itself built with Claude Code (see [README.md](README.md#how-openhammy-is-built)); the rules for
agents are in [AGENTS.md](AGENTS.md).

## What CI does

On every pull request, CI installs the dependencies, runs the forbidden-text check, the typecheck,
the tests, the build, the bundle-size check and the end-to-end test (Chrome against the built server, failing on any console
error or Content-Security-Policy violation), and builds the Docker image and starts it. All must pass;
`npm run check` runs all but the last two locally, and `npm run e2e` the browser test once you have built
(it uses the Chrome installed on your machine).

**The first time you contribute, CI waits for a maintainer to approve it** before it runs. That is
GitHub's default for new contributors and not a judgement of your change. Run `npm run check` first,
and approval is quick.

## Licence: no CLA, no sign-off

There is no contributor licence agreement, no copyright assignment and no `Signed-off-by` line to
add. You keep your copyright. By sending a contribution you agree it may be distributed under the
project's licence, the GNU Affero General Public License, version 3 or (at your option) any later
version (`AGPL-3.0-or-later`; see [LICENSE](LICENSE)). Nothing more.

## Security problems

Do not open a public issue. See [SECURITY.md](SECURITY.md).
