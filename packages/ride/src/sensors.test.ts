// Ported one to one from the Swift suites BluetoothMeasurementsTests (14 cases) and
// SensorRecoveryHintTests (1 case). Each case keeps its Swift name and its scripted inputs.
//
// The two BluetoothMeasurementsTests cases that write a ride to the journal (testMeasuredJournal...
// and testIndependentStreams...) are ported with the journal; the Swift temporary folder becomes a
// `MemoryJournalStorage`. The one that needs ErgBailout was ported with the ERG slice.
import { flatten, makeWorkout, steady } from '@openhammy/domain/workout'
import { describe, expect, it } from 'vitest'
import { ErgBailout } from './erg'
import { RideJournal, averageCadence, averageHeartRate, averagePower, rideSample } from './journal'
import { MemoryJournalStorage } from './journalStorage'
import { ReadOnlyRideDriver } from './runtime'
import { TestClock } from './testing'
import {
  BluetoothMeasurements,
  BluetoothParseError,
  SensorConnectionLifecycle,
  SensorObservationBuffer,
  type SensorReadings,
} from './sensors'

/** Swift's `XCTAssertEqual(_, _, accuracy:)`: within `accuracy`, inclusive. */
function expectNear(actual: number | undefined, expected: number, accuracy: number): void {
  expect(actual).toBeDefined()
  expect(Math.abs((actual as number) - expected)).toBeLessThanOrEqual(accuracy)
}

/** Swift's `XCTAssertThrowsError`. */
function expectParseError(action: () => unknown): void {
  expect(action).toThrow(BluetoothParseError)
}

/** A CSC packet with crank data only: revolutions, then the event time in 1/1024 s. */
function crank(revolutions: number, ticks: number): number[] {
  return [2, revolutions & 0xff, revolutions >> 8, ticks & 0xff, ticks >> 8]
}

describe('BluetoothMeasurementsTests', () => {
  it('testIndoorBikeOptionalOffsetsAndSignedPower', () => {
    // speed, average speed, cadence, average cadence, distance, resistance, power,
    // average power, energy, HR, MET, elapsed and remaining time.
    const packet = [
      0xfe, 0x1f, 0x10, 0x27, 0x10, 0x27, 180, 0, 160, 0, 1, 2, 3, 10, 0, 250, 0, 200, 0, 1, 0, 2, 0, 3, 145, 10, 60, 0, 120, 0,
    ]
    expect(BluetoothMeasurements.indoorBike(packet)).toStrictEqual({ power: 250, cadence: 90, heartRate: 145 })
    for (let length = 0; length < packet.length; length += 1) {
      expectParseError(() => BluetoothMeasurements.indoorBike(packet.slice(0, length)))
    }
    expect(BluetoothMeasurements.indoorBike([1, 0])).toStrictEqual({})
    expect(BluetoothMeasurements.indoorBike([0x45, 0, 180, 0, 0xff, 0xff])).toStrictEqual({ cadence: 90 })
    // Actual reported zero is different from an absent reading.
    expect(BluetoothMeasurements.indoorBike([0x41, 0, 0, 0]).power).toBe(0)
    expect(BluetoothMeasurements.indoorBike([0x41, 0, 180, 0])).toStrictEqual({ power: 180 })
  })

  it('testHeartRateWidthsContactAndOptionalFields', () => {
    expect(BluetoothMeasurements.heartRate([0, 140])).toBe(140)
    expect(BluetoothMeasurements.heartRate([0x19, 0x2c, 1, 10, 0, 0, 4])).toBe(300)
    expect(BluetoothMeasurements.heartRate([4, 90])).toBeUndefined()
    expect(BluetoothMeasurements.heartRate([6, 90])).toBe(90)
    expectParseError(() => BluetoothMeasurements.heartRate([1, 90]))
    expectParseError(() => BluetoothMeasurements.heartRate([16, 90, 1]))
  })

  it('testCyclingPowerCrankDeltaWrapAndWheelOffset', () => {
    const parser = new BluetoothMeasurements.CyclingPower()
    // pedal balance, torque, wheel revolutions+time, crank revolutions+time
    const prefix = [0x35, 0, 180, 0, 50, 0, 0, 1, 0, 0, 0, 0, 0]
    expect(parser.decode([...prefix, 0xff, 0xff, 0, 0xfc]).cadence).toBeUndefined()
    const value = parser.decode([...prefix, 0, 0, 0, 0])
    expect(value.power).toBe(180)
    expect(value.cadence).toBe(60)
    expect(parser.decode([...prefix, 0, 0, 0, 0]).cadence).toBeUndefined()
    parser.reset()
    expect(parser.decode([...prefix, 1, 0, 0, 4]).cadence).toBeUndefined()
    expectParseError(() => parser.decode([32, 0, 180, 0, 2]))
    // A malformed packet must not replace the previous cadence baseline.
    expect(parser.decode([...prefix, 2, 0, 0, 8]).cadence).toBe(60)
  })

  it('testCrankCadenceFromRevolutionsAndEventTime', () => {
    const parser = new BluetoothMeasurements.CrankCadence()
    // the first packet is the baseline
    expect(parser.decode(crank(10, 1024), 0)).toBeUndefined()
    // 1.5 revolutions a second.
    expect(parser.decode(crank(13, 3072), 2)).toBe(90)
    expectNear(parser.decode(crank(14, 3755), 2.7), 90, 0.1)
    // Wheel data comes first and is skipped.
    expectNear(parser.decode([3, 1, 0, 0, 0, 0, 4, ...crank(15, 4438).slice(1)], 3.4), 90, 0.1)
    // truncated
    expectParseError(() => parser.decode([2, 15, 0, 0x56], 3.5))
    expectParseError(() => parser.decode([4, ...crank(16, 5000).slice(1)], 3.5))
    // A malformed packet doesn't move the baseline.
    expectNear(parser.decode(crank(16, 5121), 4.1), 90, 0.1)
  })

  it('testCrankCadenceRollsOverBothCounters', () => {
    const parser = new BluetoothMeasurements.CrankCadence()
    parser.decode(crank(0xffff, 0xfe00), 0)
    // 2 revolutions over 1.5 s across both wraps: 0xFE00 + 1536 ticks = 0x0400.
    expect(parser.decode(crank(1, 0x0400), 1.5)).toBe(80)
  })

  it('testCrankCadenceHoldsOnRepeatedPacketsThenReadsZeroWhileCoasting', () => {
    const parser = new BluetoothMeasurements.CrankCadence()
    parser.decode(crank(100, 0), 0)
    expect(parser.decode(crank(101, 1024), 1)).toBe(60)
    // The same packet again, as a sensor repeats it between revolutions: no change.
    expect(parser.decode(crank(101, 1024), 1.5)).toBe(60)
    expect(parser.decode(crank(101, 1024), 3.9)).toBe(60)
    // No new revolution for three seconds: coasting.
    expect(parser.decode(crank(101, 1024), 4)).toBe(0)
    expect(parser.decode(crank(101, 1024), 9)).toBe(0)
    // Pedalling again reads at once, from the time since the last revolution.
    expect(parser.decode(crank(102, 1024 + 6144), 7)).toBe(10)
    expectNear(parser.decode(crank(103, 1024 + 6144 + 683), 7.7), 90, 0.1)
    // A sensor that only ever repeats one packet never reads a cadence it didn't measure.
    const idle = new BluetoothMeasurements.CrankCadence()
    expect(idle.decode(crank(5, 5), 0)).toBeUndefined()
    expect(idle.decode(crank(5, 5), 1)).toBeUndefined()
    expect(idle.decode(crank(5, 5), 3)).toBe(0)
  })

  it('testCrankCadenceIgnoresJumpsAndRevolutionsAfterALongGap', () => {
    const parser = new BluetoothMeasurements.CrankCadence()
    parser.decode(crank(100, 0), 0)
    expect(parser.decode(crank(101, 1024), 1)).toBe(60)
    // The sensor restarted: its counter went back, which reads as a huge jump. A new baseline.
    expect(parser.decode(crank(3, 2048), 2)).toBeUndefined()
    expect(parser.decode(crank(4, 3072), 3)).toBe(60)
    // Past the event time's 64 s span the interval can't be timed: a new baseline, no reading.
    expect(parser.decode(crank(4, 3072), 10)).toBe(0)
    expect(parser.decode(crank(5, 3072 + 1024), 80)).toBeUndefined()
    expect(parser.decode(crank(6, 3072 + 2048), 81)).toBe(60)
    parser.reset()
    expect(parser.decode(crank(7, 6144), 82)).toBeUndefined()
    expect(parser.decode(crank(8, 7168), 83)).toBe(60)
    // A sensor that went silent while the crank stood still doesn't report the old rpm on waking.
    expect(parser.decode(crank(9, 8192), 160)).toBeUndefined()
  })

  it('testCadenceSensorWinsWhileFreshAndTrainerCadenceOtherwise', () => {
    const buffer = new SensorObservationBuffer()
    // Trainer only.
    buffer.receive({ power: 180, cadence: 90 }, 0)
    expect(buffer.cadenceSource(0.5)).toBe('trainer')
    expect(buffer.display(0.5).cadence).toBe(90)
    expect(buffer.consume(0.5).cadence).toBe(90)
    // Sensor present: display, recording (and with it ERG bail-out) use the sensor.
    buffer.receive({ power: 180, cadence: 90 }, 1)
    buffer.receiveSensorCadence(86, 1.2)
    expect(buffer.cadenceSource(1.5)).toBe('sensor')
    expect(buffer.display(1.5)).toStrictEqual({ power: 180, cadence: 86 })
    expect(buffer.consume(1.5)).toStrictEqual({ power: 180, cadence: 86 })
    // A sensor reading of 0 while coasting is a reading, not a gap.
    buffer.receive({ cadence: 70 }, 2)
    buffer.receiveSensorCadence(0, 2)
    expect(buffer.consume(2.5).cadence).toBe(0)
    // Sensor stale (quiet for 3 s): the trainer's fresh cadence shows and is recorded.
    buffer.receive({ cadence: 88 }, 4.5)
    expect(buffer.cadenceSource(5)).toBe('trainer')
    expect(buffer.display(5).cadence).toBe(88)
    expect(buffer.consume(5).cadence).toBe(88)
    // Sensor back.
    buffer.receive({ cadence: 89 }, 5.5)
    buffer.receiveSensorCadence(91, 5.6)
    expect(buffer.consume(6).cadence).toBe(91)
    // Sensor disconnected: cleared at once, the trainer's reading is used again.
    buffer.receive({ cadence: 92 }, 6.5)
    buffer.receiveSensorCadence(93, 6.5)
    buffer.clearCadenceSensor()
    expect(buffer.cadenceSource(7)).toBe('trainer')
    expect(buffer.consume(7).cadence).toBe(92)
    // Sensor alone, without trainer cadence.
    buffer.clearTrainer()
    buffer.receiveSensorCadence(80, 8)
    expect(buffer.consume(8.5)).toStrictEqual({ cadence: 80 })
    // A tick without a sensor packet while the sensor is fresh records its latest rpm, not the
    // trainer's cadence and not a gap.
    buffer.receive({ cadence: 70 }, 8.8)
    expect(buffer.consume(9)).toStrictEqual({ cadence: 80 })
    expect(buffer.display(9).cadence).toBe(80)
    expect(buffer.cadenceSource(12)).toBeUndefined()
    expect(buffer.display(12)).toStrictEqual({})
    expect(buffer.consume(12)).toStrictEqual({})
  })

  it('testOneHertzCadenceSensorBuildsALowCadenceStallRelease', () => {
    const machine = new ErgBailout(0, 200, 200)
    machine.start(0, 200)
    machine.tick(1.5, 200)
    machine.tick(3, 200)
    machine.acknowledge(machine.request.id, true, 3)
    expect(machine.state).toBe('active')
    const buffer = new SensorObservationBuffer()
    // Grinding at 35 rpm on a high target, past the lockout. The sensor's packets drift against
    // the 1 Hz tick, so some ticks get none; the trainer reports cadence at 4 Hz.
    let packet = 13
    let trainer = 13
    for (let tick = 14; tick <= 24; tick += 1) {
      const time = tick
      while (trainer <= time) {
        buffer.receive({ power: 180, cadence: 50 }, trainer)
        trainer += 0.25
      }
      while (packet <= time) {
        buffer.receiveSensorCadence(35, packet)
        packet += 1.3
      }
      const readings = buffer.consume(time)
      expect(readings.cadence).toBe(35)
      machine.sample(time, readings.cadence, readings.power, 200, 200)
      if (machine.state === 'released') break
    }
    expect(machine.state).toBe('released')
    expect(machine.events.at(-1)?.kind).toStrictEqual({ type: 'released', reason: 'stalled' })
  })

  it('testMeasuredJournalKeepsGapsAndAveragesOnlyReceivedSamples', async () => {
    const storage = new MemoryJournalStorage()
    const journal = await RideJournal.create(storage, {
      startedAt: 10,
      ftpWatts: 250,
      context: { workoutId: 'fixture', workoutName: 'Measured fixture', plannedSeconds: 3, source: 'trainer' },
    })
    const buffer = new SensorObservationBuffer()
    for (let tick = 0; tick < 3; tick += 1) {
      if (tick === 0) buffer.receive({ power: 100, cadence: 80, heartRate: 120 }, tick)
      if (tick === 2) buffer.receive({ power: 200, heartRate: 140 }, tick)
      const value = buffer.consume(tick)
      await journal.recordSample(
        rideSample(tick + 10, { power: value.power ?? null, targetPower: 250, cadence: value.cadence ?? null, heartRate: value.heartRate ?? null, elapsed: tick }),
      )
    }
    await journal.finalize()
    const ride = await RideJournal.load(storage, journal.name)
    expect(ride.context?.source).toBe('trainer')
    expect(ride.samples[1]!.power).toBeNull()
    expect(ride.samples[2]!.cadence).toBeNull()
    expect(averagePower(ride)).toBe(150)
    expect(averageCadence(ride)).toBe(80)
    expect(averageHeartRate(ride)).toBe(130)
  })

  it('testIndependentStreamsKeepTimingTargetsAndMeasuredAverageWithoutCadence', async () => {
    const clock = new TestClock()
    const driver = new ReadOnlyRideDriver(flatten(makeWorkout([steady(3, 0.5), steady(3, 0.75)])), 250, clock.source)
    const buffer = new SensorObservationBuffer()
    const storage = new MemoryJournalStorage()
    const journal = await RideJournal.create(storage, { startedAt: 0, ftpWatts: 250 })
    const elapsed: number[] = []
    const steps: (number | undefined)[] = []
    for (let tick = 1; tick <= 6; tick += 1) {
      // Several irregular trainer notifications and one separate HR notification per tick.
      for (const offset of [0.15, 0.42, 0.77]) {
        const watts = tick <= 3 ? 180 : 0
        const packet = BluetoothMeasurements.indoorBike([0x41, 0, watts, 0])
        buffer.receive(packet.power === undefined ? {} : { power: packet.power }, tick - 1 + offset)
      }
      const heartRate = BluetoothMeasurements.heartRate([0, 138 + tick * 2])
      buffer.receive(heartRate === undefined ? {} : { heartRate }, tick - 1 + 0.91)
      clock.time = tick
      const state = driver.poll().workout
      elapsed.push(state.elapsedSeconds)
      steps.push(state.stepIndex ?? undefined)
      const measured = buffer.consume(clock.time)
      expect(measured.cadence).toBeUndefined()
      await journal.recordSample(
        rideSample(clock.time, {
          power: measured.power ?? null,
          targetPower: state.currentTarget?.watts ?? null,
          cadence: measured.cadence ?? null,
          heartRate: measured.heartRate ?? null,
          elapsed: state.elapsedSeconds,
        }),
      )
    }
    await journal.finalize()
    const ride = await RideJournal.load(storage, journal.name)
    expect(elapsed).toEqual([1, 2, 3, 4, 5, 6])
    expect(steps).toEqual([0, 0, 1, 1, 1, undefined])
    expect(ride.samples).toHaveLength(6)
    expect(ride.samples.map((sample) => sample.targetPower).filter((target) => target !== null)).toEqual([125, 125, 187.5, 187.5, 187.5])
    expect(averagePower(ride)).toBe(90) // Three received 180 W and three received 0 W samples.
    expect(averageHeartRate(ride)).toBe(145)
    expect(averageCadence(ride)).toBeNull()
    expect(driver.poll().workout.completed).toBe(true)
  })

  it('testObservationFreshnessConsumptionAndIndependentDisconnect', () => {
    const buffer = new SensorObservationBuffer()
    buffer.receive({ power: 180, cadence: 90 }, 10)
    buffer.receive({ heartRate: 140 }, 11)
    expect(buffer.consume(11)).toStrictEqual({ power: 180, cadence: 90, heartRate: 140 })
    expect(buffer.consume(12)).toStrictEqual({} satisfies SensorReadings) // no repeated recording
    expect(buffer.display(13)).toStrictEqual({ heartRate: 140 })
    buffer.clearHeartRate()
    expect(buffer.display(13)).toStrictEqual({})
    buffer.receive({ power: 0, heartRate: 150 }, 14)
    buffer.clearTrainer()
    expect(buffer.consume(14)).toStrictEqual({ heartRate: 150 })
  })

  it('testStaleConnectionTimeoutCannotCancelNewerAttempt', () => {
    const lifecycle = new SensorConnectionLifecycle()
    const trainer = 'trainer-id'
    const strap = 'strap-id'
    const first = lifecycle.beginAttempt(trainer)
    const strapAttempt = lifecycle.beginAttempt(strap)
    lifecycle.endAttempt(trainer) // failed to connect
    expect(lifecycle.timeoutApplies(trainer, first)).toBe(false)
    const retry = lifecycle.beginAttempt(trainer)
    expect(lifecycle.timeoutApplies(trainer, first)).toBe(false)
    expect(lifecycle.timeoutApplies(trainer, retry)).toBe(true)
    expect(lifecycle.timeoutApplies(strap, strapAttempt)).toBe(true)
    lifecycle.endAttempt(trainer) // connected
    expect(lifecycle.timeoutApplies(trainer, retry)).toBe(false)
  })

  it('testReleasedSensorsStaySuspendedUntilResumed', () => {
    const lifecycle = new SensorConnectionLifecycle()
    const trainer = 'trainer-id'
    const attempt = lifecycle.beginAttempt(trainer)
    lifecycle.suspend()
    expect(lifecycle.suspended).toBe(true)
    expect(lifecycle.timeoutApplies(trainer, attempt)).toBe(false)
    lifecycle.resume()
    expect(lifecycle.suspended).toBe(false)
    expect(lifecycle.timeoutApplies(trainer, attempt)).toBe(false)
  })
})

describe('SensorRecoveryHintTests', () => {
  it('timeoutHintSurvivesRecoveryUntilConnectionOrPairingChange', () => {
    const device = 'device-id'
    const lifecycle = new SensorConnectionLifecycle()
    const first = lifecycle.beginAttempt(device)
    const firstTimedOut = lifecycle.markTimeout(device, first)
    expect(firstTimedOut).toBe(true)
    lifecycle.endAttempt(device) // The timeout's cancellation reports disconnect/failure.
    expect(lifecycle.hasTimedOut(device)).toBe(true)
    lifecycle.suspend() // End/background must not erase the recovery action.
    lifecycle.resume()
    const retry = lifecycle.beginAttempt(device)
    expect(lifecycle.hasTimedOut(device)).toBe(true)
    const staleTimedOut = lifecycle.markTimeout(device, first)
    expect(staleTimedOut).toBe(false)
    lifecycle.deviceConnected(device)
    expect(lifecycle.hasTimedOut(device)).toBe(false)
    const next = lifecycle.beginAttempt(device)
    const nextTimedOut = lifecycle.markTimeout(device, next)
    expect(nextTimedOut).toBe(true)
    lifecycle.forget(device)
    expect(lifecycle.hasTimedOut(device)).toBe(false)
    const forgottenTimedOut = lifecycle.markTimeout(device, retry)
    expect(forgottenTimedOut).toBe(false)
  })
})
