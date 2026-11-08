# Server API

What the web client and the server say to each other. The sync rules (compare-and-set revisions,
tombstones, a pull cursor) are the ones the iPhone app already follows; this page is their HTTP form.
The code is in `apps/server/src/` and the tests in `apps/server/test/`.

- Everything is JSON, snake_case on the wire. Times are UTC with microseconds: `2026-10-08T12:00:00.123000Z`.
- A refusal is `{ "error": { "code": "…" } }` with an HTTP status. The code is machine-readable and
  never repeats anything the rider typed.
- Every API answer carries `Cache-Control: no-store`.
- A write (`POST`, `PUT`, `PATCH`, `DELETE`) needs `Sec-Fetch-Site: same-origin` or an `Origin` equal to
  the server's own (the address it is reached at, or one listed in `OPENHAMMY_ORIGIN`), or it is refused
  with `403 cross_site_request`.
- Nothing except `/api/health`, `/api/session` and `/api/auth/*` answers before the household is signed
  in. Until the password exists the answer is `401 household_required`; afterwards `401 not_signed_in`.

## Without a sign-in

| Request | Answer |
|---|---|
| `GET /api/health` | `{ "ok": true }`, or `503 database_unavailable`. For the container health check. |
| `GET /api/session` | `{ household_exists, signed_in, household: { id } \| null }` |
| `POST /api/auth/household` `{ password }` | First run only. `201 { household: { id } }` and the session cookie; `409 household_exists` afterwards; `400 password_too_short / password_too_long`. |
| `POST /api/auth/sign-in` `{ password }` | `200 { household: { id } }` and the cookie; `401 invalid_credentials`; `409 household_missing`; `429 over_request_rate_limit` with `Retry-After`. |
| `POST /api/auth/sign-out` | Ends this browser's session. |
| `POST /api/auth/sign-out-everywhere` | Ends every session. Needs a sign-in. |
| `POST /api/auth/password` `{ current, next }` | Needs a sign-in. `403 wrong_current_password`, `400 same_password`; ends every other session. |

## Signed in

| Request | |
|---|---|
| `GET /api/system` | `{ name, version, schema }` |
| `GET /api/profiles` | `{ profiles: [{ id, slot, name, created_at }] }`, by slot |
| `POST /api/profiles` `{ id?, name, slot?, created_at? }` | Adds a rider (`201`). The same `id` again is the same rider (`200`): a retry may rename it and never moves or re-dates it (`409 profile_changed`). Errors: `409 slot_taken / name_taken / profiles_full`, `400 invalid_name / invalid_slot`. |
| `PATCH /api/profiles/:profile` `{ name }` | Renames. |
| `GET /api/profiles/:profile/changes?after=&limit=` | The changes feed, below. |
| `PUT /api/profiles/:profile/details` | Profile details, compare-and-set. |
| `POST /api/profiles/:profile/ftp-entries` `{ id, entry_date, watts }` | Append only; the same `id` again changes nothing. |
| `POST /api/profiles/:profile/ftp-test-decisions/:ride` `{ choice, watts, decided_at, entry_id? }` | The first answer for a ride wins; only a missing `entry_id` is filled in later. |
| `PUT /api/profiles/:profile/workouts/:id` | Saved workouts, compare-and-set. |
| `PUT /api/profiles/:profile/plan-entries/:id` | Plan entries, compare-and-set. |
| `PUT /api/profiles/:profile/collections/:id` | Custom collections, compare-and-set. |

A household holds at most 8 riders (`MAXIMUM_RIDERS` in `packages/domain/src/riders.ts`). A profile id
the household doesn't have is `404 not_your_profile`.

## Compare-and-set

A write names the revision the device last saw, `base_revision` (0 for a document it made).

- If it is the stored revision, the write is applied and the answer is `200 { "status": "ok", "revision": n }`
  with `n = base + 1`. The server assigns every revision.
- Otherwise nothing is written: `409 { "status": "conflict", "current": { …the stored row… } }`.
- A document the server doesn't have yet is created at revision 1 whatever `base_revision` says, so a
  server restored from an older backup meets a device as at a first meeting.
- A delete is a **tombstone**: send `"deleted": true` (workouts and collections need no content; a plan
  entry sends the whole entry again). The row stays, with `deleted_at` set to the server's time and a
  new revision. A tombstone never changes again: a write to one is a conflict that hands the tombstone
  back, and deleting it a second time answers `ok` with the revision it has. A workout or collection
  deleted before the server ever saw it is not stored (`ok`, revision 0); a plan entry is created
  already removed.

Bodies:

| Document | Fields besides `base_revision` / `deleted` |
|---|---|
| workout | `name` (1–200), `focus` (≤100), `detail` (≤2000), `document` (a workout, read with `parseWorkout`) |
| plan entry | `day` (`YYYY-MM-DD`), `workout_source` (`library` or `mine`), `workout_id`, `name`, `focus`, `detail`, `document`, `ride_id`, `origin?` |
| collection | `name` (1–60), `goal` (a goal key or null), `document` (an object under 1 MB) |
| details | `unit`, `age` (13–100), `goals`, `weights` (uuid, date, 20–300 kg), `onboarding_step`, `onboarded_at`, `heart_rate_consent`, `heart_rate_consent_at`, `heart_rate_erased_through` |

Plan entries: a ride rides at most one live entry (`409 ride_already_planned`). `origin` is
`{ "collection_id", "item_id" }` to set a collection origin, `{}` to clear it, and absent to keep the
stored one while the entry's workout stays the same (another workout drops it).

Details: a push without a heart rate answer leaves the stored answer; an answer older than the stored
one is ignored; the deletion boundary only moves later (`storedConsentAfterPush` in the domain package).

## The changes feed

`GET /api/profiles/:profile/changes?after=<seq>&limit=<n>` replaces a database pull. `after` is the
cursor the last page returned (0 for everything); `limit` is 1–500, 100 by default.

```json
{ "changes": [ { "seq": 41, "kind": "workout", "id": "…", "revision": 2, "name": "…", "deleted_at": null } ],
  "cursor": 41, "has_more": false, "head": 57 }
```

- Changes come in `seq` order. Every write takes the next number of one counter inside its
  transaction, and SQLite runs one write at a time, so a change with a lower `seq` is never committed
  after one with a higher: a pull can't skip a row that lands late.
- A document changed several times appears once, at its latest `seq`. A tombstone is a change.
- `kind` is one of `profile_details`, `ftp_entry`, `ftp_test_decision`, `workout`, `plan_entry`,
  `collection`; a client skips a kind it doesn't know and moves its cursor past it. Rides arrive as new
  kinds in Phase 2.
- `cursor` is the last returned `seq`, or `after` when there were none. Page while `has_more` is true.
- `head` is the latest `seq` in the house. A client whose cursor is **above** `head` is talking to a
  server restored from an older copy and should pull again from 0.
- There is no push channel. The client pulls on focus, after each write and every 60 seconds while the
  page is visible.
