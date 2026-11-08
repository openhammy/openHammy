# Contributing to openHammy

Thank you for looking. openHammy is small and run by a few people, so a few simple rules keep it
manageable.

## What is welcome straight away

- Small fixes: a bug, a typo, a wrong word on a screen, a broken link, a missing test.
- Small improvements that touch one area and need no discussion.

Open a pull request. Say what changed and why in a few lines.

## Discuss it first

For anything bigger, such as a new feature, a new screen, a change to how data is stored or synced,
or a new dependency, **open an issue first** and wait for a reply before writing code. This is not a
test of your idea. It saves you from building something that does not fit, and saves us from
turning down finished work.

## No CLA

There is no contributor licence agreement and no copyright assignment. You keep your copyright. By
sending a contribution you agree it may be distributed under the project's licence, the GNU Affero
General Public License, version 3 (see [LICENSE](LICENSE)). Nothing more.

## Before you open a pull request

```sh
npm install
npm run check
```

`npm run check` runs what CI runs:

1. the forbidden-text check (`scripts/check-forbidden.mjs`),
2. the typecheck for every workspace,
3. the tests for every workspace,
4. the production build.

All four must pass. Please also keep these in mind:

- **No analytics, tracking or outside hosts.** The browser talks to its own server and nothing else
  (`connect-src 'self'`). A change that adds a call to a third party will not be merged.
- **The shared rules live in `packages/domain`.** It has tests that compare against frozen figures
  from the original app (`swiftParity`, `planParity`). If one fails, the code is wrong, not the file.
- **Add a test** for behaviour you change. Screen tests use the in-memory fakes in each feature's
  `fake*.ts` files.
- **Do not add the Hammy name or mascot** to forks or new artwork; see [TRADEMARK.md](TRADEMARK.md).

## Security problems

Do not open a public issue. See [SECURITY.md](SECURITY.md).
