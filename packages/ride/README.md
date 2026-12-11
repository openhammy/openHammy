# packages/ride

The ride engine. Nothing here touches the DOM, and only `src/webBluetooth.ts` reaches Web Bluetooth,
through the small structural types it declares and never through the DOM typings: bytes come in, the
clock is a number or an injected scheduler, and that adapter does the I/O and drives the other modules.

| Module | What it holds | Swift source (ported one to one) |
|---|---|---|
| `src/sensors.ts` | Bluetooth measurement parsing (Indoor Bike Data, Heart Rate, Cycling Power, CSC), `SensorObservationBuffer`, `SensorConnectionLifecycle`, `SensorPairing`, and the adapter's pure policy: role routing, FTMS-versus-Cycling-Power dedupe, the 12 s connect timeout, the 3 s reconnect | `BluetoothMeasurements`, `SensorObservationBuffer`, `SensorConnectionLifecycle`, `SensorPairing`, `App/BluetoothSensors.swift` |
| `src/gears.ts` | Virtual gears for a free ride: Zwift's 24 ratios, the road steepness that matches a gear at the trainer's real speed, the steepness-only and resistance-level fallbacks, and `GearControl` (the rider's gear and when to send it) | none (new in openHammy) |
| `src/ftms.ts` | The FTMS wire contract, `Capabilities`, `TrainerCapabilityStore`, and `TrainerControlSession`: one command in flight, 5 s timeout, clamping and quantising, retries in place | `FTMSControl`, `TrainerCapabilityStore`, `TrainerControlSession` |
| `src/simulatedTrainer.ts` | A scripted FTMS trainer (control point responses, coast, stall and pedal packets) for tests and the browser fake | Mirrors the scripted trainer of the iOS test builds |
| `src/debugSimulatedTrainer.ts` | A scripted transport that drives the ERG planner and the workout runtime together: the caller advances the clock and supplies observations and command outcomes. For tests and demos | `DebugSimulatedTrainer` (DEBUG-only there) |
| `src/runtime.ts` | `WorkoutRuntime`: the workout clock and the rider's controls (pause, skip, skip to a step, extend, intensity), resolved targets on the flattened workout from `@openhammy/domain`; `ReadOnlyRideDriver` | `WorkoutRuntime`, `ReadOnlyRideDriver` |
| `src/clock.ts` | `RideClock` (an injected monotonic clock and wall clock), `PedallingStartGate`, `RideSampleSchedule` (the 1 Hz sample slots) | `RideClock`, `PedallingStartGate`, `RideSampleSchedule` |
| `src/erg.ts` | `ErgBailout` (the request planner: idle floor, spin-up, return ramp, lockout, held off), `ErgRideControl` (workout state to planner) and `FreeEffortRelease`. It plans requests; sending them through `TrainerControlSession` and acknowledging them from the trainer's response is the engine's job | `ErgBailout`, `ErgRideControl` |
| `src/engine.ts` | `RideEngine`: the ride's state and its three drivers (sensor notifications, the one-second ticker, a refresh on return to the foreground), wired to the runtime, ERG control, the free-effort release and the recorder. `Signal` (Combine's `PassthroughSubject`), `RideTicking` and `IntervalRideTicker` (the Dispatch timer), the injected `nextTurn`, and the `RideTrainer` interface the Bluetooth adapter implements | `RideEngine`, `RideTrainer`, `RideTicking`, `RideTicker` |
| `src/recorder.ts` | `RideRecorder`: writes the runtime events and 1 Hz samples to a journal as they happen, through the synchronous `RecordingJournal` and `RideJournalStore` ports defined here. Also `RideEventKind` | `RideRecorder` (in `RideEngine.swift`) |
| `src/journal.ts` | `RideJournal`: one append-only file per ride of framed, checksummed JSON records; a torn final frame is ignored and cut off before the next append. `StoredRide` (the ride as its file holds it), its observed averages, and `rideRecord`, which hands it to the summary's `RideRecord` for the ending, the recorded seconds and the blocks, `RideDeletion` (tombstones), the `unfinished`, `saved` and `savedRideCount` scans and `importFinalized`. Everything that touches storage is async | `RideJournal`, `RideDeletion` |
| `src/journalStorage.ts` | `JournalStorage`: the few operations the journal needs from a folder of files, instead of POSIX calls; `MemoryJournalStorage` for tests | |
| `src/indexedDbStorage.ts` | `IndexedDbStorage`: the journal's files in IndexedDB, a chunk per append and one transaction per operation. It takes the `indexedDB` object as an argument | |
| `src/journalRecording.ts` | `StorageJournalStore`: the bridge from the engine's synchronous recorder to the async journal. Input is checked on the spot and written in order; a storage failure shows on the next call and from `flush()` | |
| `src/codec.ts` | `RideSyncCodec`: a finished ride as a metadata row plus one gzip object of its samples in columns (`Gzip`, `SyncHash`, `SyncDate`, the wire events and the row). Reads the object with the reader in `@openhammy/domain/rideSamples`. The row's summary and interval results come from a function the caller passes; `summarizeRide` works them out with `RideSummaryMetrics` and `RideIntervalResults` | `RideSyncCodec`, `summarizeRide` |
| `src/energy.ts` | `RideEnergy`: kilocalories from the power on each 1 Hz sample | `RideEnergy` |
| `src/heartRateTrace.ts` | `HeartRateTrace`: the heart rate read over the ride so far, kept live in memory (whether or not the rider saves heart rate, and never written down), for the line over the ride's profile. Each reading remembers its step and the seconds into it, so `runs(shown)` maps them through the strip as laid out now (a skip or +1:00 moves the line), breaking the line where the strap went quiet; `HeartRateScale` is the fixed 100 to 180 bpm range that only grows in steps of 20 | `HeartRateTrace` |
| `src/summary.ts` | What a saved ride says about itself, worked out on read from its journal and the FTP stored on the ride: `RideSummaryMetrics` (NP, IF, TSS, work, calories, heart rate, cadence), `RideIntervalResults` (each step, and the ERG-release and dropout spans), `RideCompletion` (the Completion screen's ring, 20 s bins, gaps and intensity), `rideTimeInZone`, and the ride's derived `rideBlocks`, `endingOf` and `recordedSecondsOf`. The 20 s bins and the zone seconds are the domain's (`@openhammy/domain/rideChart`), which the web client draws from too | `RideSummaryMetrics`, `RideIntervalResults`, `RideCompletion`, `TimeInZone`, `RideRecord` (its derived figures) |
| `src/webBluetooth.ts` | `WebBluetoothSensors`, the `navigator.bluetooth` adapter that implements the engine's `RideTrainer` and the control session's `TrainerControlLink`: pairing through the chooser (`pair(role)`, every service named by its full 128-bit UUID string, the form Bluefy needs), connecting with the 12 s timeout, the services and characteristics of the table in the plan (Indoor Bike Data, Cycling Power, Heart Rate and CSC notifications, Feature and range reads, Control Point write with response plus indications, Machine Status), one command in flight, `gattserverdisconnected` handling and the 3 s reconnect to the same `BluetoothDevice` with no chooser, a remembered device found again with `getDevices()` where the browser has it, Bluetooth switched off and on. `webBluetoothSupport()` reports "not available" for Safari, Firefox, iPhone browsers other than Bluefy and insecure addresses | `App/BluetoothSensors.swift` (the policy it follows is in `sensors.ts` and `ftms.ts`) |
| `src/fakeBluetooth.ts` | `FakeBluetooth`, a fake `navigator.bluetooth` over `SimulatedFtmsTrainer`, a heart rate strap and a cadence sensor, for Vitest and for Playwright (`installFakeBluetooth` puts it on a page's `navigator`). Coast 0 W, stall 30 W, pedal 180 W; refused, refused three times, failed, late and unanswered control; dropouts, out-of-range and hanging connects; Bluetooth off. It answers as Chrome does (a service the chooser did not allow is a `SecurityError`, a call on a dropped link a `NetworkError`), or with `bluefy` as Bluefy on iPhone does (a service named by anything but its full 128-bit UUID string is refused with a bare `2`, and characteristic UUIDs come back as `2AD2`). Not exported from the package index | The scripted trainer of the iOS test builds |
| `src/fit.ts` | The FIT activity file of a saved ride (`encodeFitActivity`), hand-written with no FIT SDK, and its `FitWriter`; byte for byte what the Swift encoder writes given its product name (the default names openHammy) and no version. With `softwareVersion` (`fitSoftwareVersion('1.4.2')` is 104, the major and the minor in hundredths) it also writes a `file_creator` message and the version on `device_info`; the manufacturer stays FIT's development id. `fitFileName` and `fitBlocker` | `FITActivityEncoder`, `FITWriter` |
| `src/fitWorkoutImport.ts` | `FitWorkoutImport`: reads a FIT workout file into workout steps with a small reader of its own (both CRCs, definition and data messages, compressed timestamps and developer fields skipped, only `file_id`, `workout` and `workout_step` kept). Heart-rate targets, open durations and open targets are converted and listed as changes; distance, calorie and conditional durations, speed, grade and resistance targets, and bad repeats are refused, each with one plain sentence (`fitImportErrorText`); watts become a share of the FTP it is given. Files over 1 MB are refused unread | `FITWorkoutImport` |
| `src/fitImportPresentation.ts` | What the import sheet says: the summary (name, "Imported 14 steps · 58:00", the changes), the stage a file is in (ready, needs an FTP, refused), the sentence for a file that can't be opened, and the routing of a file opened from outside the app by its extension, ported for parity only: the web app doesn't use it, and imports only through the Library's Import FIT workout chooser | `FITImportPresentation` |
| `src/fitWorkout.ts` | `encodeFitWorkout`: a workout as a FIT workout file, hand-written like `fit.ts` and on its `FitWriter`; `file_id`, `workout` and `workout_step` only. Steps are time steps with a power target as a band (the workout's tolerance) around the target, in percent of FTP, or watts plus 1000 for a fixed-watts workout; a ramp is sent as one-minute steps at the mean of each part, a repeat as a repeat step, a cadence as a secondary target. The importer above reads it back | |
| `src/ftpTest.ts` | `FtpTest` (the built-in FTP tests as workouts: the Ramp Test, the FTP-based Ramp Test and the 20-minute test), the result worked out from the power recorded on a saved ride (`evaluateFtpTest`, `FtpTestOutcome`, `FtpTestSuggestion`), `readyForRide`, and `FtpSuggestionStore`: the rider's accept or dismiss answer per ride, through the `FtpDecisionStorage` and `FtpProfileWriter` ports (`MemoryFtpDecisionStorage` for tests). FTP never changes without an explicit accept | `FTPTest`, `FTPTestSuggestion`, `FTPTestOutcome`, `FTPTestCalculator`, `FTPSuggestionStore`, `FTPProfile.readyForRide` |
| `src/ftpTestResult.ts` | What Completion says about an FTP test ride's result: the heading, the basis of the suggestion, the accept button, the line after an answer, and `ftpAwaitsDecision`, the rule for when Done waits for an answer. It only words what `evaluateFtpTest` worked out | `FTPTestResult` (in `CompletionPresentation.swift`) |
| `src/haptics.ts` | `RideHapticMoment` and the two rules that pick one (a step change, an ERG event) | `RideHaptics` |
| `src/recovery.ts` | `RideRecovery`: which interrupted ride is offered at the next visit, and its words | `RideRecovery` |
| `src/testing.ts` | A scripted clock for timers, a settable `TestClock`, the `expectKind` helper, the in-memory journal (`MemoryJournal`, `MemoryJournalStore`) and `MemoryCapabilityStorage` | |
| `fit-roundtrip/` | `verify_fit.py` decodes the FIT files that `fitRoundTrip.test.ts` writes (recorded rides, and every curated and test workout in `workouts/`) with three independent decoders (fitdecode, fitparse and the official FIT SDK) and compares them with the rides and with the steps each workout is ridden as. CI runs it in a throwaway virtual environment (`requirements.txt`); to run it by hand see the script's header | `Tests/FITRoundTrip/verify_fit.py` |

Every Swift test is a Vitest case with the same name and the same scripted inputs; a Swift name that
contains the Hammy name gets a neutral one, with the Swift name in a comment above it. The test files
follow the Swift suites: `sensors.test.ts` and `ftms.test.ts` (first slice), `runtime.test.ts`
(WorkoutRuntimeTests), `clock.test.ts` (PedallingStartGateTests and RideBackgroundTests),
`ergBailout.test.ts`, `ergHeldOff.test.ts` and `ergRideControl.test.ts` (the three ERG suites),
`engine.test.ts` (the whole of `RideEngineTests.swift`: RideEngineTests, RideRecoveryTests and
SensorPairingTests), `debugSimulatedTrainer.test.ts` (DebugSimulatedTrainerTests), `journal.test.ts`
(RideJournalTests), `codec.test.ts` (RideSyncCodecTests and SyncLocalAdoptionTests), `energy.test.ts`
(RideEnergyTests), `summaryMetrics.test.ts` (RideSummaryMetricsTests), `timeInZone.test.ts`
(TimeInZoneTests), `intervalResults.test.ts` (RideIntervalResultsTests), `completion.test.ts`
(RideCompletionTests), `ftpTest.test.ts` (FTPTestTests), `rampTestWithoutFtp.test.ts`
(RampTestWithoutFTPTests), `fitWorkoutImport.test.ts` (FITWorkoutImportTests, with its three golden `.fit` files in `src/fixtures/fit-workouts`, copied byte for byte), `fitImportPresentation.test.ts` (FITImportPresentationTests) and `fit.test.ts` (FITActivityEncoderTests: 23 of its 27 cases; the three
share-file cases belong to the app's share sheet and heart rate consent, and the fourth writes the
fixtures that `fitRoundTrip.test.ts` writes here). Two cases differ in how the ride is saved: the
Swift ones write a journal file and read it back, and the summary tests build the record directly,
so the record stands in for the saved ride. A Swift test that needs a module not ported yet is an
`it.todo` (or an `it.skip` with its expectation in place) under its Swift name; the codec's two
are the sync client's server page. `sensorPolicy.test.ts`,
`simulatedTrainer.test.ts`, `ergSession.test.ts`, `engineSession.test.ts` (the engine over a real
`TrainerControlSession`), `engineLoop.test.ts` (the event loop that replaces Combine and
Dispatch), `indexedDbStorage.test.ts` (the journal's storage contract, in memory and over IndexedDB),
`gears.test.ts` (virtual gears), `journalRecording.test.ts` (the recorder-to-journal bridge) and `fitWorkout.test.ts` (the workout encoder: a second reader of the format, and every curated and test workout through the importer) cover code that had no Swift test of
its own.

`rideEngineReplay.test.ts` is the second kind of check on the engine: 36 rides the Swift `RideEngine`
played once, frozen in `src/fixtures/ride-engine` (its README says where they come from and that
nothing regenerates them), replayed through the TypeScript engine on the same scripted trainer, ticker
and clock. Per scenario the target-power requests, the releases from ERG, the engine's trace, the
journal's events and samples (as the engine hands them over and as the journal file reads back), the
end state, the ride's summary figures and blocks, and the FIT file (byte for byte, dated as the Swift
export dated the ride) must equal what Swift did.
`src/rideEngineReplay.ts` and `src/fixtures/rideEngine.ts` are test support and are not exported.

The engine's tests check the ride, not the screen: what `RideStatus`, `RideBoard` and
`RideEndSummary` say about it is the UI's, and each such expectation is left out of `engine.test.ts`
at the place it stood, marked `UI, later slice`. They run on the engine's `MemoryJournalStore`
(`src/testing.ts`); the replay runs on the real journal.

`webBluetooth.test.ts` runs the adapter against the fake (pairing, the control point, refusals, dropouts,
the connect timeout, the next visit), `webBluetoothRide.test.ts` runs a whole `RideEngine` over the adapter
and the fake trainer, and `fakeBluetooth.test.ts` checks the fake as a browser. None has a Swift
counterpart: the Swift adapter was exercised through the UI tests. The same fake runs in Chrome in
`apps/e2e/test/bluetooth.e2e.ts`.

What the adapter does not do: it has no UI and no Wake Lock (the Preflight, ride and Completion screens, the
screen wake lock and the vibration are in `apps/web/src/ride`), and it keeps what it remembers in a
`CapabilityStorage` that the app supplies (the browser's `localStorage` there, a map in tests).
