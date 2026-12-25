# Server API

What the web client and the server say to each other. The sync rules (compare-and-set revisions,
tombstones, a pull cursor) are the ones the iPhone app already follows; this page is their HTTP form.
The code is in `apps/server/src/` and the tests in `apps/server/test/`.

- Everything is JSON, snake_case on the wire. Times are UTC with microseconds: `2026-10-08T12:00:00.123000Z`.
- A refusal is `{ "error": { "code": "…" } }` with an HTTP status. The code is machine-readable and
  never repeats anything the rider typed.
- Every API answer carries `Cache-Control: no-store`.
- A JSON answer of 1 KB or more is gzipped (`Content-Encoding: gzip`) for a client that sends `Accept-Encoding: gzip`.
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
| `GET /api/system` | `{ name, version, schema, backups, update }`: `backups` is `{ enabled, last_at, last_file, count, next_at, failed }` (the nightly copy, [backup-and-restore.md](backup-and-restore.md)); `update` is `{ enabled, available, latest_version, release_url, checked_at }` (the update check, below). |
| `PATCH /api/system` `{ nightly_backups?, update_check? }` | Turns the nightly copy and the daily update check on or off (booleans; a field left out stays). Answers like `GET /api/system`; turning the update check on first asks GitHub if a check is due (see the update check below), so the answer carries the result. `400 invalid_body / invalid_nightly_backups / invalid_update_check`. |
| `GET /api/export` | One zip, `openhammy-export-<day>.zip`: `openhammy-export.json`, every ride as `rides/<rider>/….fit` and every own workout as `workouts/<rider>/….fit`. `507 export_too_large` past 4 GB. |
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
| `PUT /api/profiles/:profile/rides/:id/samples` | A finished ride's samples: a gzip body with its SHA-256 in `X-Content-SHA256`. Sent first. |
| `PUT /api/profiles/:profile/rides/:id` | A finished ride's row. Sent second; immutable, idempotent by id. Links the plan entry it names in `plan_entry_id`. |
| `GET /api/profiles/:profile/rides/:id/samples` | The samples object as stored (`application/gzip`, `X-Content-SHA256`). |
| `DELETE /api/profiles/:profile/rides/:id` | Deletes the ride: its row becomes a tombstone and its samples go. |
| `GET /api/access-tokens` | `{ tokens: [{ id, name, created_at, last_used_at }] }`, oldest first. A token reads every rider. |
| `POST /api/access-tokens` `{ name }` | Makes a personal access token (`201 { token, secret }`). The `secret` (`ohm_…`) is in this answer only. `400 invalid_name` (1 to 60 characters), `409 too_many_tokens` (20). |
| `GET /api/access-tokens/addresses` | `{ local, remote }`: the address an AI app on the computer that runs openHammy uses (`http://127.0.0.1:<OPENHAMMY_PORT>/mcp`, or `null` when the server serves HTTPS itself) and the addresses in `OPENHAMMY_ORIGIN` with `/mcp`. For the "Set up in…" screen. |
| `DELETE /api/access-tokens/:id` | Revokes the token and deletes its log. `404 unknown_token`. |
| `GET /api/access-tokens/:id/changes` | `{ changes: [{ id, at, tool, rider_id, kind, action, summary, state }] }`: the newest 50 changes an AI app made to what it had created, newest first. `kind` is `workout`, `plan_entry` or `collection`; `action` is `update`, `move` or `remove`; `state` is `available` (can be undone), `undone`, or `changed` (the item changed since, so undoing would lose that). Needs the sign-in. `404 unknown_token`. |
| `POST /api/access-tokens/:id/changes/:change/undo` | Puts the item back the way it was: `{ status: 'ok', restored_id }`, where `restored_id` is the id of the copy made when undoing a removal, else `null`. `409 changed_since` (the item was changed after the AI's change), `409 already_undone`, `404 unknown_token / unknown_change`, `400 invalid_change`. |
| `GET /api/access-tokens/:id/calls` | `{ calls: [{ at, tool, rider_id, outcome, detail }] }`: the newest 50 tool calls an AI app made with it, newest first; `outcome` is `ok` or `error`; `detail` says what a call that added something made, else `null`. |

A household holds at most 8 riders (`MAXIMUM_RIDERS` in `packages/domain/src/riders.ts`). A profile id
the household doesn't have is `404 not_your_profile`.

## Export, backups and the update check

`GET /api/export` streams the zip to a temporary file from the database (`apps/server/src/system/export.ts`) and serves it with `Content-Length`, then deletes the temporary file.
`openhammy-export.json` has `format: "openhammy-export"`, `version: 1`, `exportedAt`, `account: { id }`
and `riders`: each with `id`, `slot`, `name`, `details`, `ftpEntries` (oldest first), `workouts`,
`planEntries`, `collections` and `rides` (the sync rows without `samples_path`, plus `samples`, the
columnar samples document, or `null`). A rider who has not consented to saving heart rate, and a ride
whose heart rate was deleted, have no heart rate in the JSON, the samples or the FIT file. A ride whose
samples cannot be read has `samples: null` and `samplesUnreadable: true`.

The nightly copy (`apps/server/src/system/backups.ts`) is off by default. When on, the server
runs `VACUUM INTO backups/openhammy-YYYY-MM-DD.sqlite` (the date is the server's local one) once the
server's local clock has passed 03:00 since the last copy or since it was turned on, whichever is later, and keeps the newest 14 files of that name. Its
settings live in the `settings` table (`backups_*`). The copy before a schema change
(`backups/openhammy-before-<step>-<day>.sqlite`) is made by the database layer, always, and is never
pruned.

The update check (`apps/server/src/system/updates.ts`) is the server's only outbound call besides the
household's own Strava app and each rider's own intervals.icu account. Once a day, and an hour after a failed try, it sends
`GET https://api.github.com/repos/openhammy/openHammy/releases/latest` with a `User-Agent` of
`openHammy/<version>` and no other identifying header, then keeps the release's version and page.
Pre-releases, drafts and tags that are not `X.Y.Z` are ignored; a release page that is not on
`github.com/openhammy/openHammy/` is replaced by the tag's own address. It does not run until the
household exists, and not at all when turned off. The browser only reads the result from `/api/system`.

## The AI connection

`POST /mcp` (`apps/server/src/mcp/`) is a [Model Context Protocol](https://modelcontextprotocol.io)
server for AI apps, set up in [ai.md](ai.md). It reads, it can add workouts, plan entries and custom collections, it can change or delete only what an AI made, and it can leave an FTP suggestion; it can change no ride, no FTP and nothing the household made. It is outside the household's cookie and outside the
cross-site check: its only credential is an access token, `Authorization: Bearer ohm_…`, made with
`/api/access-tokens`. The cookie opens nothing there, and a token opens nothing else.

- Streamable HTTP with no sessions and no streams: one JSON answer for each POST. `GET` and `DELETE` are
  `405`; a message without an `id` is a notification, answered `202`. Messages are 64 KB at most, one at a time.
- Revision `2026-07-28` (every request names its version in `_meta` and in the `MCP-Protocol-Version`,
  `Mcp-Method` and `Mcp-Name` headers; `server/discover`; `400` for a mismatch or an unsupported version) and
  the earlier `2025-11-25`, `2025-06-18` and `2025-03-26` (`initialize`, answered without a session).
- An `Origin` header that is not the server's own address or one in `OPENHAMMY_ORIGIN` is `403`: AI apps send
  none. The address can be `http://127.0.0.1:<port>` or the Tailscale one.
- `401` with `WWW-Authenticate: Bearer` for no token, an unknown token or a revoked one; 20 such tries a
  minute for an address, then `429`. 600 calls a minute for a token, then `429` (both with `Retry-After`). `/.well-known/*` is `404`:
  there is no OAuth.
- Prompts: `prompts/list` and `prompts/get` (`explain_last_ride`, `review_week`, `plan_next_week`, `check_ftp`;
  `capabilities: { prompts: {} }`; `Mcp-Name` is checked for `prompts/get` as for `tools/call`). A prompt is one `user`
  message that tells the AI which tools to call. It carries only ids and days the server worked out and the
  rider's own `notes` quoted as JSON, never a name or note from the household's data. A bad argument is `-32602`.
  A call is logged as `prompt:<name>`.
- Tools: `list_riders`, `get_rider_profile`, `list_rides`, `get_ride`, `get_training_load`, `get_plan`,
  `list_workouts`, `get_workout`, `list_collections`, and the three that look into a ride, `get_ride_samples`,
  `get_power_curve` and `get_time_in_zones` (`readOnlyHint`); the five that add, `create_workout`,
  `schedule_workout`, `plan_week`, `create_collection` and `suggest_ftp` (`readOnlyHint: false`,
  `destructiveHint: false`); and the eight that change or remove what an AI made, `update_workout`,
  `delete_workout`, `move_plan_entry`, `move_plan_entries`, `remove_plan_entry`, `remove_plan_entries`, `update_collection` and `delete_collection`
  (`readOnlyHint: false`, `destructiveHint: true`, `idempotentHint: true`).
  `schedule_workout`, `plan_week` and `suggest_ftp` are `idempotentHint: true`: they skip a day and workout already planned, and the same watts again returns the waiting suggestion.
  `create_workout` and `create_collection` are `idempotentHint: false`: without an `id` they make a new one each time.
  `registry.ts` is the whole list; no tool reaches a ride, an FTP entry, a weight, heart-rate consent, Strava, the password or a setting. A tool answers with its JSON in `structuredContent` and
  as one block of text. A refusal (a rider that does not exist, a bad date) is a result with `isError`. Names and notes are returned as the values of fields,
  without control or hidden characters and at most 2,000 characters.
- The tools that add write through the same code as `PUT …/workouts/:id`, `PUT …/plan-entries/:id` and
  `PUT …/collections/:id` (`pushWorkout`, `pushPlanEntry`, `pushCollection`), as a new row at revision 1, with
  `made_by = 'ai'` (`workouts` and `plan_entries`, migration `0005`; `collections`, migration `0006`). `made_by` is in the changes feed and the export as `made_by` (`'ai'`, or `'intervals'` on a `plan_entries` row read from the rider's intervals.icu calendar, or
  `null`), is never written by a client, and stays when the rider edits the row. A retry with the same `id`
  returns the row it made; the same `id` on a row an AI did not make, or with other content, is a tool error.
  `create_collection` builds the collection with the same domain rules as the app's editor (a name of 1 to 60
  characters, a description of up to 500, a goal key or none, 1 to 100 workouts that are library workouts or the
  rider's own, each item's id derived from the collection's id and its place so a retry builds the same
  collection), then pushes it as above; a retry is the same when the name, description, goal and workouts match.
  Limits: 500 workouts and 100 collections for a rider, 10 plan entries on a day, 100 in `plan_week`, 50 in `move_plan_entries` and `remove_plan_entries`, 400 in an answer of `get_plan` (`more_entries_exist` says there are more), steps of 100
  at the top, 8 hours, targets up to 3 × FTP. A ride is never written.
- The tools that change write through the same push as the app (`pushWorkout`, `pushPlanEntry`, `pushCollection`) with
  the `base_revision` the AI names, in one transaction with the log row, and only on a row whose `made_by` is `'ai'`
  (otherwise a tool error); a stale `base_revision`, a row the rider deleted and a plan entry that has a ride are
  tool errors too. A plan entry with a `ride_id` is never moved or removed. `move_plan_entries` and
  `remove_plan_entries` apply the same checks to each entry of a list in one transaction: a tool error for any entry
  rolls all of them back, and each entry moved or removed has its own `ai_changes` row. Each change adds a row to `ai_changes`
  (migration `0007`: token, time, tool, rider, kind, action, item id, summary, the content before as JSON, the
  revision before and after, `undone_at`, `restored_id`), and the call's `ai_audit.detail` names the revisions
  ("Changed workout “X” (revision 1 → 2)"). Undo is the same push with the old content at the current revision, and
  only while the revision is still the one the AI's change made. Undoing a removal makes a copy of the content under a new id with
  `made_by = 'ai'`, since a tombstone never changes. `ai_changes` rows go with the token and, like `ai_audit`, after 180 days.
- `suggest_ftp` adds a row to `ai_ftp_suggestions` (migration `0007`: rider, id `ai-<uuid>`, watts 50 to 2000,
  reason up to 300 characters, time, `seq`). It writes no `ftp_entries` row. The rider's answer is a row in
  `ftp_test_decisions` whose `ride_id` is the suggestion's id, through `POST …/ftp-test-decisions/:id`, so the first answer
  wins on every device; accepting is the app adding the `ftp_entries` row (with the suggestion's id as its id) and recording
  the decision with that `entry_id`. A suggestion is waiting while it has no decision. A rider has one waiting at a time and at
  most three in 24 hours; the watts must differ from the current FTP and not by more than 40%. The row is in the changes
  feed as `kind: 'ftp_suggestion'`, `{ id, watts, reason, created_at }`.
- `get_ride_samples` reads the ride's stored samples object (gunzip capped at 64 MB, the format of `rideSamples.ts`),
  and cuts it into bins of 5, 15 or 30 seconds by the ride page's time model (`rideAnalysis.ts`, on `rideChart.timeline`);
  at most 2,000 bins a call. Heart rate is in the columns only when `keepsHeartRate` allows it. `get_power_curve` and
  `get_time_in_zones` decode the newest 60 rides of the range one after the other.
- Heart rate is in a ride only when `keepsHeartRate` allows it for the rider (consent given and not erased
  through that ride), as for the export. Weight and age are never returned.
- Every `tools/call` adds a row to `ai_audit` (token, time, tool, rider, `ok` or `error`, and for a call that
  added something a `detail` such as `Workout “Sweet spot”`); rows go with the
  token, and each new call deletes rows older than 180 days (so does opening a token's calls). A password change or `openhammy reset-password` deletes every token.

## Strava

The household's own Strava app, each rider's connection and the upload queue (`apps/server/src/strava/`,
the guide for the household is [strava.md](strava.md)). All of it needs a sign-in. No answer ever carries a
token or the client secret.

| Request | |
|---|---|
| `GET /api/strava/app` | `{ configured, client_id, callback_domain, redirect_uri }`: what the household must tell Strava. The domain and address come from `OPENHAMMY_ORIGIN` when it matches the host the request came to, else from the request itself. |
| `PUT /api/strava/app` `{ client_id, client_secret }` | Saves the app. `400 invalid_client_id / invalid_client_secret`. Another client id while a rider is connected is `409 riders_connected`. |
| `DELETE /api/strava/app` | Forgets the id and secret. `409 riders_connected` while any rider is connected. |
| `GET /api/strava/profiles/:profile` | `{ configured, connected, athlete_name, connected_at, reconnect_needed, others_connected }` |
| `POST /api/strava/profiles/:profile/authorize` `{ time_zone? }` | `{ url }`: Strava's authorize address (scope `activity:write`, a random single-use `state` good for ten minutes and for this browser session). `409 strava_not_set_up / disconnect_first`. |
| `GET /strava/callback?state&code&scope` | Not an API call: where Strava sends the browser back. The server trades the code for tokens itself, then answers `303` to `/profile/strava?strava=<outcome>` with `connected`, `denied`, `scope`, `expired`, `taken`, `rejected` or `unavailable`. Signed out, it answers `303` to `/`. |
| `DELETE /api/strava/profiles/:profile/connection` | Revokes at Strava (`POST oauth/revoke`), then deletes the tokens and the upload records. `503 strava_unavailable` when Strava can't be reached, with nothing deleted. |
| `GET /api/strava/profiles/:profile/uploads` | `{ uploads: [{ ride_id, state, activity_id, attempts, next_attempt_at, detail }] }`; `state` is `queued`, `processing`, `uploaded`, `failed` or `reconnect`. |
| `POST /api/strava/profiles/:profile/rides/:ride/upload` `{ time_zone? }` | The rider's Upload to Strava, or Retry: `{ upload }`. `409 not_connected / reconnect_required`, `404 ride_not_found`, `400 ride_has_no_samples`. |

A ride stored by `PUT …/rides/:id` while its rider is connected, ridden after they connected, with
samples and not simulated, joins the queue by itself. The server works the queue: it posts the FIT file
(`data_type=fit`, `trainer=1`, the workout's name, `external_id=openhammy-<ride id>.fit`), asks Strava
about the upload ten seconds later, and counts a "duplicate" answer as done. A failure waits 15 s,
30 s, 60 s and so on, up to an hour. A 401 that a renewal confirms drops the connection, holds the rides (`reconnect`), and keeps asking to
reconnect until the rider reconnects or disconnects; rides finished in the meantime are held too and
upload on their own after reconnecting, including rides started before reconnecting and saved after
it. Deleting a ride removes its record.

## intervals.icu

Each rider's own intervals.icu connection and upload queue (`apps/server/src/intervals/`, the guide for
the household is [intervals.md](intervals.md)). All of it needs a sign-in. No answer ever carries the API key.

| Request | |
|---|---|
| `GET /api/intervals/profiles/:profile` | `{ connected, athlete_name, connected_at, reconnect_needed }` |
| `PUT /api/intervals/profiles/:profile/connection` `{ api_key, time_zone? }` | Checks the key with `GET /api/v1/athlete/0` at intervals.icu, then keeps it. `400 invalid_api_key` (the shape is wrong, nothing is asked), `400 api_key_rejected` (intervals.icu says 401 or 403), `503 intervals_unavailable`, `409 disconnect_first / athlete_taken` (the athlete belongs to another rider). Nothing is stored on a refusal. |
| `DELETE /api/intervals/profiles/:profile/connection` | Deletes the key, the upload records and the records of sent and read workouts, and takes the workouts read from intervals.icu out of Plan unless they were ridden; those stay as the rider's own. Nothing is sent to intervals.icu, which has no call to end a key. Events openHammy made stay on the calendar. |
| `GET /api/intervals/profiles/:profile/uploads` | `{ uploads: [{ ride_id, state, activity_id, attempts, next_attempt_at, detail }] }`; `state` is `queued`, `uploaded`, `failed` or `reconnect`; `activity_id` is intervals.icu's text id such as `i123456`. |
| `GET /api/intervals/profiles/:profile/plan` | `{ not_synced: [{ direction, day, name, reason }] }`: workouts that did not cross, `in` for a calendar event openHammy cannot ride, `out` for a plan entry that cannot be made into a file. |
| `POST /api/intervals/profiles/:profile/plan/sync` | `204`. The Plan was opened: the calendar is read at the next tick instead of at the next 15 minutes. Nothing for a rider who has not connected. |
| `POST /api/intervals/profiles/:profile/rides/:ride/upload` `{ time_zone? }` | The rider's Upload to intervals.icu, or Retry: `{ upload }`. `409 not_connected / reconnect_required`, `404 ride_not_found`, `400 ride_has_no_samples`. |

The calls to intervals.icu carry the key as HTTP Basic with the user name `API_KEY`, to the athlete id `0`
(the key's owner). A ride stored by `PUT …/rides/:id` while its rider is connected, ridden after they
connected, with samples and not simulated, joins the queue by itself. The server posts the FIT file to
`POST /api/v1/athlete/0/activities` with `name`, `external_id=openhammy-<ride id>` and
`device_name=openHammy`; a `200` with no new activity is a file intervals.icu already has and counts as
done. A failure waits 15 s, 30 s, 60 s and so on, up to an hour; a `401` or `403` drops the connection
and holds the rides (`reconnect`); any other refusal is `failed` with intervals.icu's words. Deleting a ride
removes its record.

On connecting, and whenever the rider's FTP entries or details are written, the worker compares the FTP
and weight in effect with what it last sent and sends only what differs: `PUT
/api/v1/athlete/0/sport-settings/Ride` with `{ indoor_ftp }` and `PUT /api/v1/athlete/0/wellness/<day>`
with `{ weight }`. A failure is retried on the same waits; a refusal other than the key's is not retried
until the value changes.

Planned workouts go both ways, each side editing what it made (`intervals/planSync.ts`). The worker reads the
calendar every 15 minutes, after a change to a plan entry and when the Plan opens. First it sends the entries
openHammy made: `POST /api/v1/athlete/0/events` for a new one from the connection day on (a `WORKOUT`,
`indoor`, `external_id=openhammy-plan-<entry id>`, the FIT workout in `file_contents_base64`), `PUT …/events/<id>`
when its day or workout changed, `DELETE` when it was removed. The event id is kept in `intervals_events`, so
this works with an API key. A `404` on a change means the event was deleted on intervals.icu: the entry is kept
and not sent again. A ridden entry's event is left alone. The ride's upload carries `paired_event_id` when the ride is linked to the entry (`ride_id`), which the ride's own row sets (`plan_entry_id`) before the upload is queued.
Then it reads `GET /api/v1/athlete/0/events?category=WORKOUT&ext=fit` from seven days back to 28 ahead, skips
events openHammy made (by id or by an `openhammy-` `external_id`), converts each FIT workout with the importer
and writes it as a plan entry with `made_by = 'intervals'` (id `intervals-<event id>`), keeping the ones it
cannot ride in `intervals_skipped` with the reason. A client change to such an entry other than linking a ride
is refused with `403 owned_by_intervals`.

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
| collection | `name` (1–60), `goal` (a goal key or null), `document` (an object under 1 MB: `schemaVersion`, `about` ≤500, and up to 100 `items`, each `{ id, source, snapshot, isEdited? }`) |
| details | `unit`, `age` (13–100), `goals`, `weights` (uuid, date, 20–300 kg), `onboarding_step`, `onboarded_at`, `heart_rate_consent`, `heart_rate_consent_at`, `heart_rate_erased_through` |

Plan entries: a ride rides at most one live entry (`409 ride_already_planned`). `origin` is
`{ "collection_id", "item_id" }` to set a collection origin, `{}` to clear it, and absent to keep the
stored one while the entry's workout stays the same (another workout drops it).

Collections: a document of the layout this server knows (`schemaVersion` 1, or none) has to be one the
app can read, otherwise `400 invalid_document`; a newer `schemaVersion` is stored as it came. A
collection edited on two devices is kept twice: the device that loses the compare-and-set makes its
version a new collection named "… (conflict copy)".

Details: a push without a heart rate answer leaves the stored answer; an answer older than the stored
one is ignored; the deletion boundary only moves later (`storedConsentAfterPush` in the domain package).

## Rides

A finished ride is two uploads, in this order, each idempotent, so a browser that lost an answer or went
offline in between just sends them again. Rides are not compare-and-set documents: a stored ride never
changes, except to be deleted.

1. `PUT …/rides/:id/samples` with the gzip bytes as the body and their SHA-256 (hex) in `X-Content-SHA256`.
   The body is the samples object the browser writes (`RideSyncCodec` in `packages/ride/src/codec.ts`):
   gzip of columnar JSON `{ "version": 1, "count": n, "t": […], "power": […], … }`, up to 10 MiB.
   `400 invalid_checksum / checksum_mismatch` when the header is missing or is not the hash of the body,
   `400 invalid_samples` when it is not gzip of a samples document, `413 samples_too_large`.
   The same bytes again are `200` and change nothing; other bytes for a ride that has no row yet replace
   the first; other bytes for a stored ride are `409 samples_changed`.
2. `PUT …/rides/:id` with the row, in the columns the Swift app's `rides` table has, snake_case:
   `started_at`, `ftp_watts` (absent only with `schema_version` 2: a Ramp Test ridden before an FTP was
   entered), `workout_id`, `workout_name`, `source` (`trainer` or `simulated`), `planned_seconds`,
   `tolerance`, `ending` (`completed`, `ended_early` or `interrupted`), `duration_seconds`, `summary`,
   `step_results`, `events` (each under 1 MB), `sample_count`, `samples_sha256`, `samples_bytes`,
   `schema_version` (1 or 2), `calc_version`. A ride with samples names the object it uploaded: if the
   server does not have samples with that hash and count, the row is refused with `409 samples_missing`
   (the browser starts over from the samples). The same ride again is `200`; another ride under the same
   id is `409 ride_exists`. The server sets `created_at` and ignores `profile_id`, `samples_path` and
   anything else it does not know. A ride ridden from a plan entry also names it in `plan_entry_id`, which is
   not a column: a new ride sets that entry's `ride_id`, with a new revision, in the same transaction, so the
   entry is Done before anything reads the ride. Only an entry of the same rider that is not removed and has
   no ride, or only one the rider deleted, is linked, and only when no other entry holds the ride; otherwise
   the ride is stored unlinked.
   `400 invalid_plan_entry_id` when it is not an id.

Both answer `200 { "status": "ok" }`, or `200 { "status": "deleted" }` when the rider deleted this ride (on
another device, say): nothing is stored, and the browser can forget the ride.

`DELETE …/rides/:id` answers `200 { "status": "ok", "deleted_at": … }`. The row becomes a **tombstone**:
the id and the server's time of the delete, with every other field emptied, so nothing of the ride is
kept; its samples are deleted in the same transaction. A tombstone never changes again (deleting twice
answers with the first time), and a ride the server never received gets one too, so a device that still
holds it can't bring it back. Other devices see the delete as a `ride` change with `deleted_at` set.

Limits, to keep a script or a stuck browser from filling the disk, applied to the whole household in any
24 hours: **50 new rides** (a tombstone for a ride the server never had counts, a ride deleted the same
day still counts, a ride that is already stored does not) and **50 new samples objects** (an object the
server already has is not new, and deleting objects frees no place). Past either, the answer is
`400 daily_ride_limit` or `400 daily_samples_limit`: a 400 and not a 429, because the browser retries a 429
with a backoff, while a 400 is a refusal of that one ride, which it keeps and tries again the next time the
app is opened. Samples whose row never came are removed after a day.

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
- `kind` is one of `profile_details`, `ftp_entry`, `ftp_test_decision`, `ftp_suggestion`, `workout`, `plan_entry`,
  `collection`, `ride`; a client skips a kind it doesn't know and moves its cursor past it.
- A `ride` change is the row as the Rides section lists it, plus `id`, `created_at`, `deleted_at` (null) and
  `samples_path`, the path the samples are fetched from (null for a ride without samples); the summary,
  step results and events are real JSON. A deleted ride is only `{ id, deleted_at }`. The web reads a
  live row with the reader the Swift app's rows use (`parseRideDetail`), and skips a `schema_version` it
  doesn't know.
- `cursor` is the last returned `seq`, or `after` when there were none. Page while `has_more` is true.
- `head` is the latest `seq` in the house. A client whose cursor is **above** `head` is talking to a
  server restored from an older copy and should pull again from 0.
- There is no push channel. The client pulls on focus, after each write and every 60 seconds while the
  page is visible.
