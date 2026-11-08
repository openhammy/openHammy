// Rides for the screen tests: the Swift-written fixtures as the Data API returns them, with the
// dates and ids the test wants. Test support only.
import { asDataApiRow, type FixtureName, loadFixture } from '@openhammy/domain/fixtures/rides'
import { type RideDetail, parseRideDetail } from '@openhammy/domain/rideRows'
import type { FakeHistory } from './fakeHistory'

export const profileId = 'rider-a'

/** The fixture as a ride of `profileId`, started at a local time, with its samples object stored in the fake. */
export function addRide(
  fake: FakeHistory,
  name: FixtureName,
  options: { id?: string; startedAt?: Date; profile?: string; patch?: Record<string, unknown> } = {},
): RideDetail {
  const fixture = loadFixture(name)
  const row = { ...asDataApiRow(fixture), ...options.patch }
  if (options.id !== undefined) row['id'] = options.id
  if (options.startedAt !== undefined) row['started_at'] = options.startedAt.toISOString()
  const ride = parseRideDetail(row)
  fake.add(options.profile ?? profileId, ride)
  if (ride.samplesPath !== null && fixture.samplesObject !== null) fake.objects.set(ride.samplesPath, fixture.samplesObject)
  return ride
}
