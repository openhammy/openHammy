# Ride-engine fixtures

36 scripted rides that were played once through the Swift `RideEngine` (the app this project is
ported from) and written down, so the TypeScript ride engine can replay the same scripts and be
checked against what the Swift engine did. They are a frozen reference.

- **Origin:** the Swift repository's `Tests/WorkoutDomainTests/Fixtures/ride-engine` folder at
  commit `75415839b216dc49525efef4cdf268fc59f61446` (a test-only export of the Swift engine's rides).
- **Frozen:** the files are copied byte for byte and are never regenerated; the export does not
  exist on this side of the split. Never edit one to make a test pass: if the replay disagrees, the
  TypeScript port is wrong. A change to ride behaviour that is meant to differ from Swift is a
  decision, and gets new fixtures written down as such, not a changed file here.

## Files

| File | What it holds |
| --- | --- |
| `index.json` | The scenarios in order: name, what each shows, what it `covers`, its files and sample count. |
| `<name>.json` | One scenario: its `setup` and `script`, and everything the Swift engine did with it. |
| `<name>.fit` | The FIT activity file Swift's encoder wrote for the saved ride, with a UTC offset of 0. Absent when the ride saved nothing. The scenario's `fit` entry gives its size and SHA-256. |

A scenario file holds:

- `setup`: the workout (`document` in the workout JSON format, or `builtInTest` naming an FTP
  test), the rider's `ftpWatts` (null for the Ramp Test ridden before an FTP was entered), the
  ride's `source`, whether heart rate may be saved, `clockOrigin`, and the trainer (whether it can
  be controlled, how it leaves ERG for a free effort, its power range, whether control is granted).
- `script`: what the rider and the trainer did, in order, each with its time `t` on the scripted
  clock: `start`, `pedal`, `ride`, `notifications`, `away`, the rider's controls, ending the ride
  and the trainer's drop-outs, reconnects, grants and answers.
- `ergRequests`, `releases`: every target power the engine asked the trainer for, and every release
  from ERG for a free effort, with the trainer's answers.
- `trace`: how the engine's visible state moved (the ERG planner's state, the step, paused,
  completed, waiting for the first stroke, connection, control, free effort and recording).
- `events`, `samples`: what the engine wrote to the ride's journal.
- `summary`: whether the ride was saved and how it ended, its figures (`metrics`), its `blocks`
  and the engine's end state.
- `fit`: the FIT file's name, size and SHA-256, or null.

Times are seconds on the scripted monotonic clock since the script began; numbers are rounded to a
microsecond. The scripted trainer answers each command at once unless the script says otherwise,
and reports the first power reading only through `pedal`; the replay plays the same trainer.

## How the tests use them

`src/rideEngineReplay.ts` plays a scenario through the TypeScript engine and `src/rideEngineReplay.test.ts`
compares the result with the file. Per scenario, these parts are asserted exactly: `ergRequests`,
`releases`, `trace`, `events`, `samples`, the end state of the ride, its `metrics` and `blocks`
(computed by the ride summary on the saved ride) and the `.fit` file (the TypeScript encoder's bytes
equal the committed file's, the saved ride dated as the Swift export dated it: the scripted clock's
zero on 2026-10-14 17:30:00 UTC, the ride id the scenario names). The ride is journalled through
the real `RideJournal` and read back from its frames. The committed `.fit` files are
checked against the size and SHA-256 in their scenario, so an accidental edit shows at once.
