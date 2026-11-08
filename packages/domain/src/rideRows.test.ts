import { describe, expect, it } from 'vitest'
import { asDataApiRow, fixtureNames, loadFixture } from './fixtures/rides'
import { RowError, parseRideDetail, parseRideListItem } from './rideRows'

describe('a rides row from the app', () => {
  it.each(fixtureNames)('%s reads, in the shape the app uploads and the Data API returns', (name) => {
    const fixture = loadFixture(name)
    for (const row of [fixture.row, asDataApiRow(fixture)]) {
      const ride = parseRideDetail(row)
      expect(ride.id).toBe(String(row['id']))
      expect(ride.startedAt.toISOString()).toBe(new Date(String(fixture.row['started_at'])).toISOString())
      expect(ride.sampleCount).toBe(fixture.expected.samples.length)
      expect(ride.samplesPath === null).toBe(fixture.samplesObject === null)
    }
  })

  it('shows the figures the phone stored, as they are', () => {
    const ride = parseRideDetail(loadFixture('structured-intervals').row)
    const stored = loadFixture('structured-intervals').row['summary'] as Record<string, number>
    expect(ride.summary.trainingStressScore).toBe(stored['trainingStressScore'])
    expect(ride.summary.normalizedPower).toBe(stored['normalizedPower'])
    expect(ride.summary.intensityFactor).toBe(stored['intensityFactor'])
    expect(ride.summary.workKilojoules).toBe(stored['workKilojoules'])
    expect(ride.summary.duration).toBe(1499)
    expect(ride.ftpWatts).toBe(250)
  })

  it('carries the interval results and events', () => {
    const ride = parseRideDetail(loadFixture('structured-intervals').row)
    expect(ride.intervals.steps.map((step) => step.index)).toEqual([0, 1, 2, 3])
    expect(ride.intervals.spans.map((span) => span.kind)).toEqual(['erg_released'])
    expect(ride.events.map((event) => event.kind)).toContain('workout_completed')
  })

  it('reads a ride without an FTP (schema 2) and a ride without a context', () => {
    const ramp = parseRideDetail(loadFixture('ramp-without-ftp').row)
    expect(ramp.ftpWatts).toBeNull()
    expect(ramp.summary.trainingStressScore).toBeNull()
    const bare = parseRideListItem(loadFixture('no-samples').row)
    expect(bare.workoutName).toBeNull()
    expect(bare.source).toBeNull()
  })

  it('reads a simulated ride and one that ended early', () => {
    const ride = parseRideListItem(loadFixture('ended-early').row)
    expect(ride.source).toBe('simulated')
    expect(ride.ending).toBe('ended_early')
  })

  describe('a row the app would skip as unreadable', () => {
    const base = () => ({ ...loadFixture('structured-intervals').row })

    it('written by a newer version', () => {
      expect(() => parseRideListItem({ ...base(), schema_version: 3 })).toThrow(RowError)
    })

    it('with no FTP on a schema 1 row', () => {
      expect(() => parseRideListItem({ ...base(), ftp_watts: null })).toThrow(RowError)
    })

    it('with an ending it does not know', () => {
      expect(() => parseRideListItem({ ...base(), ending: 'abandoned' })).toThrow(RowError)
    })

    it('with samples named but no hash', () => {
      expect(() => parseRideDetail({ ...base(), samples_sha256: null })).toThrow(RowError)
    })

    it('that is a tombstone with its fields emptied', () => {
      expect(() => parseRideListItem({ id: 'x', deleted_at: '2026-10-30T10:00:00Z', summary: {}, step_results: {}, events: [] })).toThrow(RowError)
    })
  })
})
