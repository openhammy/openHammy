import { describe, expect, it } from 'vitest'
import type { SensorTile } from './rideModel'
import { splitNext, visibleSensorTiles } from './sensorTiles'

const tile = (value: string | null, note: string): SensorTile => ({ value, note })

const empty = {
  cadence: tile(null, 'No sensor'),
  heartRate: tile(null, 'No strap'),
  wattsPerKilogram: tile(null, 'No weight'),
  calories: tile(null, 'Energy'),
}

describe('the sensor tiles the phone board draws', () => {
  it('draws none of them for a ride with no sensor, no strap, no weight and no energy yet', () => {
    expect(visibleSensorTiles(empty)).toEqual([])
  })

  it('draws a tile once it has a reading', () => {
    expect(visibleSensorTiles({ ...empty, heartRate: tile('140', 'HR strap'), cadence: tile('90', 'Trainer') })).toEqual(['cadence', 'heartRate'])
  })

  it('draws the heart rate of a strap that is connected and has no reading yet, and the cadence of a source that has gone quiet', () => {
    expect(visibleSensorTiles({ ...empty, heartRate: tile(null, 'No reading'), cadence: tile(null, 'No reading') })).toEqual(['cadence', 'heartRate'])
  })

  it('draws W/kg for a rider with a weight, from the first stroke or before', () => {
    expect(visibleSensorTiles({ ...empty, wattsPerKilogram: tile(null, '72.0 kg') })).toEqual(['wattsPerKilogram'])
    expect(visibleSensorTiles({ ...empty, wattsPerKilogram: tile('2.50', '72.0 kg') })).toEqual(['wattsPerKilogram'])
  })

  it('draws calories only once there is a figure, and keeps the order cadence, heart rate, W/kg, calories', () => {
    expect(visibleSensorTiles({ ...empty, calories: tile('12', 'Energy') })).toEqual(['calories'])
    expect(
      visibleSensorTiles({ cadence: tile('88', 'Trainer'), heartRate: tile('130', 'HR strap'), wattsPerKilogram: tile('2.10', '72.0 kg'), calories: tile('12', 'Energy') }),
    ).toEqual(['cadence', 'heartRate', 'wattsPerKilogram', 'calories'])
  })
})

describe('the next line on the state card', () => {
  it('splits the step from its length and target', () => {
    expect(splitNext('Endurance · 0:30 · 175 W')).toEqual({ name: 'Endurance', detail: '0:30 · 175 W' })
  })

  it('has no detail for a step named alone', () => {
    expect(splitNext('Cool-down')).toEqual({ name: 'Cool-down', detail: null })
  })
})
