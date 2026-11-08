# packages/ride

The ride engine's pure parts. Nothing here touches the DOM or calls the Web Bluetooth API: bytes
come in, the clock is a number or an injected scheduler, and the adapter that does the I/O (later)
drives these modules.

| Module | What it holds | Swift source (ported one to one) |
|---|---|---|
| `src/sensors.ts` | Bluetooth measurement parsing (Indoor Bike Data, Heart Rate, Cycling Power, CSC), `SensorObservationBuffer`, `SensorConnectionLifecycle`, `SensorPairing`, and the adapter's pure policy: role routing, FTMS-versus-Cycling-Power dedupe, the 12 s connect timeout, the 3 s reconnect | `BluetoothMeasurements`, `SensorObservationBuffer`, `SensorConnectionLifecycle`, `SensorPairing`, `App/BluetoothSensors.swift` |
| `src/ftms.ts` | The FTMS wire contract, `Capabilities`, `TrainerCapabilityStore`, and `TrainerControlSession`: one command in flight, 5 s timeout, clamping and quantising, retries in place | `FTMSControl`, `TrainerCapabilityStore`, `TrainerControlSession` |
| `src/simulatedTrainer.ts` | A scripted FTMS trainer (control point responses, coast, stall and pedal packets) for tests and the browser fake | Mirrors the scripted trainer of the iOS test builds; `DebugSimulatedTrainer` itself arrives with the ERG bail-out |
| `src/testing.ts` | A scripted clock | |

Every Swift test is a Vitest case with the same name and the same scripted inputs (`sensors.test.ts`,
`ftms.test.ts`). A Swift test that needs a module not ported yet is an `it.todo` under its Swift name.
`sensorPolicy.test.ts` and `simulatedTrainer.test.ts` cover code that had no Swift test of its own.

Still to come in this package: the ERG bail-out, the runtime and engine, the journal, the sync codec,
summaries, FIT, the FTP test, and the Web Bluetooth adapter.
