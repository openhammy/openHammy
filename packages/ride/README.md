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
| `src/recorder.ts` | `RideRecorder`: writes the runtime events and 1 Hz samples to a journal as they happen. The journal itself is a later slice; the recorder writes through the `RideJournal` and `RideJournalStore` ports defined here. Also `RideEventKind` | `RideRecorder` (in `RideEngine.swift`) |
| `src/energy.ts` | `RideEnergy`: kilocalories from the power on each 1 Hz sample | `RideEnergy` |
| `src/haptics.ts` | `RideHapticMoment` and the two rules that pick one (a step change, an ERG event) | `RideHaptics` |
| `src/recovery.ts` | `RideRecovery`: which interrupted ride is offered at the next visit, and its words | `RideRecovery` |
| `src/testing.ts` | A scripted clock for timers, a settable `TestClock`, the `expectKind` helper, and the in-memory journal (`MemoryJournal`, `MemoryJournalStore`) | |

Every Swift test is a Vitest case with the same name and the same scripted inputs; a Swift name that
contains the Hammy name gets a neutral one, with the Swift name in a comment above it. The test files
follow the Swift suites: `sensors.test.ts` and `ftms.test.ts` (first slice), `runtime.test.ts`
(WorkoutRuntimeTests), `clock.test.ts` (PedallingStartGateTests and RideBackgroundTests),
`ergBailout.test.ts`, `ergHeldOff.test.ts` and `ergRideControl.test.ts` (the three ERG suites),
`engine.test.ts` (the whole of `RideEngineTests.swift`: RideEngineTests, RideRecoveryTests and
SensorPairingTests) and `debugSimulatedTrainer.test.ts` (DebugSimulatedTrainerTests). A Swift test
that needs a module not ported yet is an `it.todo` under its Swift name. `sensorPolicy.test.ts`,
`simulatedTrainer.test.ts`, `ergSession.test.ts`, `engineSession.test.ts` (the engine over a real
`TrainerControlSession`) and `engineLoop.test.ts` (the event loop that replaces Combine and
Dispatch) cover code that had no Swift test of its own.

`rideEngineReplay.test.ts` is the second kind of check on the engine: 36 rides the Swift `RideEngine`
played once, frozen in `src/fixtures/ride-engine` (its README says where they come from and that
nothing regenerates them), replayed through the TypeScript engine on the same scripted trainer, ticker
and clock. Per scenario the target-power requests, the releases from ERG, the engine's trace, the
journal's events and samples and the end state must equal what Swift did; the summary figures, the
ride's blocks and the FIT file are skipped tests that name the module they wait for.
`src/rideEngineReplay.ts` and `src/fixtures/rideEngine.ts` are test support and are not exported.

The engine's tests check the ride, not the screen: what `RideStatus`, `RideBoard` and
`RideEndSummary` say about it is the UI's, and each such expectation is left out of `engine.test.ts`
at the place it stood, marked `UI, later slice`. The ride's journal is a `MemoryJournalStore`
(`src/testing.ts`) until the journal slice lands.

Still to come in this package: the journal, the sync codec, summaries, FIT, the FTP test, and the
Web Bluetooth adapter.
