# packages/ride

The ride engine's pure parts. Nothing here touches the DOM or calls the Web Bluetooth API: bytes
come in, the clock is a number or an injected scheduler, and the adapter that does the I/O (later)
drives these modules.

| Module | What it holds | Swift source (ported one to one) |
|---|---|---|
| `src/sensors.ts` | Bluetooth measurement parsing (Indoor Bike Data, Heart Rate, Cycling Power, CSC), `SensorObservationBuffer`, `SensorConnectionLifecycle`, `SensorPairing`, and the adapter's pure policy: role routing, FTMS-versus-Cycling-Power dedupe, the 12 s connect timeout, the 3 s reconnect | `BluetoothMeasurements`, `SensorObservationBuffer`, `SensorConnectionLifecycle`, `SensorPairing`, `App/BluetoothSensors.swift` |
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
| `src/summary.ts` | What a saved ride says about itself, worked out on read from its journal and the FTP stored on the ride: `RideSummaryMetrics` (NP, IF, TSS, work, calories, heart rate, cadence), `RideIntervalResults` (each step, and the ERG-release and dropout spans), `RideCompletion` (the Completion screen's ring, 20 s bins, gaps and intensity), `rideTimeInZone`, and the ride's derived `rideBlocks`, `endingOf` and `recordedSecondsOf`. The 20 s bins and the zone seconds are the domain's (`@openhammy/domain/rideChart`), which the web client draws from too | `RideSummaryMetrics`, `RideIntervalResults`, `RideCompletion`, `TimeInZone`, `RideRecord` (its derived figures) |
| `src/fit.ts` | The FIT activity file of a saved ride (`encodeFitActivity`), hand-written with no FIT SDK, and its `FitWriter`; byte for byte what the Swift encoder writes given its product name (the default names openHammy). `fitFileName` and `fitBlocker` | `FITActivityEncoder`, `FITWriter` |
| `src/haptics.ts` | `RideHapticMoment` and the two rules that pick one (a step change, an ERG event) | `RideHaptics` |
| `src/recovery.ts` | `RideRecovery`: which interrupted ride is offered at the next visit, and its words | `RideRecovery` |
| `src/testing.ts` | A scripted clock for timers, a settable `TestClock`, the `expectKind` helper, and the engine tests' in-memory journal (`MemoryJournal`, `MemoryJournalStore`) | |
| `fit-roundtrip/` | `verify_fit.py` decodes the FIT files that `fitRoundTrip.test.ts` writes with three independent decoders (fitdecode, fitparse and the official FIT SDK) and compares them with the rides. CI runs it in a throwaway virtual environment (`requirements.txt`); to run it by hand see the script's header | `Tests/FITRoundTrip/verify_fit.py` |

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
(RideCompletionTests) and `fit.test.ts` (FITActivityEncoderTests: 23 of its 27 cases; the three
share-file cases belong to the app's share sheet and heart rate consent, and the fourth writes the
fixtures that `fitRoundTrip.test.ts` writes here). Two cases differ in how the ride is saved: the
Swift ones write a journal file and read it back, and the summary tests build the record directly,
so the record stands in for the saved ride. A Swift test that needs a module not ported yet is an
`it.todo` (or an `it.skip` with its expectation in place) under its Swift name; the codec's four
are the sync client's server page and the FTP stores. `sensorPolicy.test.ts`,
`simulatedTrainer.test.ts`, `ergSession.test.ts`, `engineSession.test.ts` (the engine over a real
`TrainerControlSession`), `engineLoop.test.ts` (the event loop that replaces Combine and
Dispatch), `indexedDbStorage.test.ts` (the journal's storage contract, in memory and over IndexedDB)
and `journalRecording.test.ts` (the recorder-to-journal bridge) cover code that had no Swift test of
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

Still to come in this package: the FTP test, the FIT workout export, and the Web Bluetooth adapter.
