# packages/ride

The ride engine's pure parts. Nothing here touches the DOM or calls the Web Bluetooth API: bytes
come in, the clock is a number or an injected scheduler, and the adapter that does the I/O (later)
drives these modules.

| Module | What it holds | Swift source (ported one to one) |
|---|---|---|
| `src/sensors.ts` | Bluetooth measurement parsing (Indoor Bike Data, Heart Rate, Cycling Power, CSC), `SensorObservationBuffer`, `SensorConnectionLifecycle`, `SensorPairing`, and the adapter's pure policy: role routing, FTMS-versus-Cycling-Power dedupe, the 12 s connect timeout, the 3 s reconnect | `BluetoothMeasurements`, `SensorObservationBuffer`, `SensorConnectionLifecycle`, `SensorPairing`, `App/BluetoothSensors.swift` |
| `src/ftms.ts` | The FTMS wire contract, `Capabilities`, `TrainerCapabilityStore`, and `TrainerControlSession`: one command in flight, 5 s timeout, clamping and quantising, retries in place | `FTMSControl`, `TrainerCapabilityStore`, `TrainerControlSession` |
| `src/simulatedTrainer.ts` | A scripted FTMS trainer (control point responses, coast, stall and pedal packets) for tests and the browser fake | Mirrors the scripted trainer of the iOS test builds; `DebugSimulatedTrainer` itself is a later slice |
| `src/runtime.ts` | `WorkoutRuntime`: the workout clock and the rider's controls (pause, skip, skip to a step, extend, intensity), resolved targets on the flattened workout from `@openhammy/domain`; `ReadOnlyRideDriver` | `WorkoutRuntime`, `ReadOnlyRideDriver` |
| `src/clock.ts` | `RideClock` (an injected monotonic clock and wall clock), `PedallingStartGate`, `RideSampleSchedule` (the 1 Hz sample slots) | `RideClock`, `PedallingStartGate`, `RideSampleSchedule` |
| `src/erg.ts` | `ErgBailout` (the request planner: idle floor, spin-up, return ramp, lockout, held off), `ErgRideControl` (workout state to planner) and `FreeEffortRelease`. It plans requests; sending them through `TrainerControlSession` and acknowledging them from the trainer's response is the engine's job | `ErgBailout`, `ErgRideControl` |
| `src/testing.ts` | A scripted clock for timers, a settable `TestClock`, and the `expectKind` helper | |

Every Swift test is a Vitest case with the same name and the same scripted inputs. The test files
follow the Swift suites: `sensors.test.ts` and `ftms.test.ts` (first slice), `runtime.test.ts`
(WorkoutRuntimeTests), `clock.test.ts` (PedallingStartGateTests and RideBackgroundTests),
`ergBailout.test.ts`, `ergHeldOff.test.ts` and `ergRideControl.test.ts` (the three ERG suites). A
Swift test that needs a module not ported yet is an `it.todo` under its Swift name.
`sensorPolicy.test.ts`, `simulatedTrainer.test.ts` and `ergSession.test.ts` (the planner driving a
`TrainerControlSession` and the scripted trainer) cover code that had no Swift test of its own.

Still to come in this package: the ride engine, the journal, the sync codec, summaries, FIT, the FTP
test, `DebugSimulatedTrainer`, and the Web Bluetooth adapter.
