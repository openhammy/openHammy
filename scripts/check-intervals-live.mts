// A live check of the intervals.icu connection against a real account, run by hand: INTERVALS_KEY=<key> npx tsx scripts/check-intervals-live.mts
// It uploads one generated test ride twice, writes an indoor FTP and today's weight, then restores the earlier values and deletes
// every test activity it made, and prints what stayed. Statuses and trimmed bodies are printed, never the key. Use a test account.
import { IntervalsApi } from '../apps/server/src/intervals/api'
import { encodeFitActivity } from '../packages/ride/src/fit'
import { fitSample } from '../packages/ride/src/fitFixtures'
import { rideOf } from '../packages/ride/src/rideFixtures'
import { VERSION } from '../apps/server/src/version'

const key = process.env['INTERVALS_KEY'] ?? ''
if (key === '') throw new Error('no key')
const base = 'https://intervals.icu'
const api = new IntervalsApi(base)
const say = (step: string, data: unknown): void => console.log(JSON.stringify({ step, data }).split(key).join('[key]').slice(0, 1500))
const raw = async (method: string, path: string, body?: unknown): Promise<{ status: number; body: unknown }> => {
  const response = await fetch(`${base}/api/v1${path}`, {
    method,
    headers: { Authorization: `Basic ${Buffer.from(`API_KEY:${key}`).toString('base64')}`, 'User-Agent': `openHammy/${VERSION}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const text = await response.text()
  let parsed: unknown = text
  try { parsed = JSON.parse(text) } catch { /* keep text */ }
  return { status: response.status, body: parsed }
}

const today = new Date().toISOString().slice(0, 10)
const NAME = 'openHammy check ride (delete me)'
const created: string[] = []
const idOf = (body: Record<string, unknown>): string | null => {
  const list = body['activities']
  const id = Array.isArray(list) ? (list[0] as Record<string, unknown> | undefined)?.['id'] : undefined
  return typeof id === 'string' || typeof id === 'number' ? String(id) : null
}
const rideEntry = (body: unknown): Record<string, unknown> | undefined => (Array.isArray(body) ? (body as Record<string, unknown>[]) : []).find((entry) => Array.isArray(entry['types']) && (entry['types'] as unknown[]).includes('Ride'))
const externalId = `openhammy-check-${Date.now()}`
let previousFtp: number | null = null
let previousWeight: number | null = null
let ftpSent = false
let weightSent = false
let uploadStarted = false
try {
  const athlete = await api.athlete(key)
  say('athlete', athlete)

  // Both earlier values must be read before anything is written.
  const settings = await raw('GET', '/athlete/0/sport-settings')
  if (settings.status !== 200 || !Array.isArray(settings.body)) throw new Error(`sport-settings read answered ${settings.status}; nothing written`)
  const ride = rideEntry(settings.body)
  const ftpBefore = ride?.['indoor_ftp']
  previousFtp = typeof ftpBefore === 'number' ? ftpBefore : null
  say('sport-settings', { status: settings.status, rideEntryFound: ride !== undefined, previousIndoorFtp: previousFtp, keys: ride === undefined ? null : Object.keys(ride).slice(0, 12) })
  // A day with no wellness record may answer 404: that is "no earlier weight", not a failed read.
  const wellness = await raw('GET', `/athlete/0/wellness/${today}`)
  if (wellness.status !== 200 && wellness.status !== 404) throw new Error(`wellness read answered ${wellness.status}; nothing written`)
  const weightBefore = wellness.status === 200 ? (wellness.body as Record<string, unknown>)['weight'] : null
  previousWeight = typeof weightBefore === 'number' ? weightBefore : null
  say('wellness-before', { status: wellness.status, weight: previousWeight })

  // A minute of riding that started a few minutes ago, so the file is new to intervals.icu.
  const start = Date.now() / 1000 - 600
  const samples = Array.from({ length: 60 }, (_, second) => fitSample(start + second, second, { power: 180 + (second % 10), heartRate: 120 + (second % 8), cadence: 85 + (second % 4) }))
  const bytes = encodeFitActivity(rideOf({ id: '5b7f0c1e-2d3a-4b5c-8d9e-0a1b2c3d4e5f', startedAt: new Date(start * 1000), ftpWatts: 250, context: { workoutId: 'check', workoutName: 'openHammy check ride', plannedSeconds: 60, source: 'trainer' }, samples }))
  uploadStarted = true
  const first = await api.upload(key, { bytes, name: NAME, externalId })
  say('upload-first', { status: first.status, retryAfter: first.retryAfterSeconds, body: first.body })
  const activityId = idOf(first.body)
  if (activityId !== null) created.push(activityId)
  const second = await api.upload(key, { bytes, name: NAME, externalId })
  say('upload-second', { status: second.status, body: second.body })
  const secondId = idOf(second.body)
  if (secondId !== null && !created.includes(secondId)) created.push(secondId)
  if (activityId !== null) {
    const seen = await raw('GET', `/activity/${activityId}`)
    const a = seen.body as Record<string, unknown>
    say('activity', { status: seen.status, external_id: a['external_id'], device_name: a['device_name'], type: a['type'], average_watts: a['icu_average_watts'], average_hr: a['average_heartrate'], cadence: a['average_cadence'], moving_time: a['moving_time'] })
  }

  const testFtp = previousFtp === null ? 200 : previousFtp + 1
  ftpSent = true
  const ftp = await api.setIndoorFtp(key, testFtp)
  say('set-indoor-ftp', { status: ftp.status, sent: testFtp })
  weightSent = true
  const weight = await api.setWeight(key, today, 70.1)
  say('set-weight', { status: weight.status, sent: 70.1, day: today })
  const afterSettings = await raw('GET', '/athlete/0/sport-settings')
  say('read-back-ftp', { indoor_ftp: rideEntry(afterSettings.body)?.['indoor_ftp'] ?? null })
  const afterWellness = await raw('GET', `/athlete/0/wellness/${today}`)
  say('read-back-weight', { weight: (afterWellness.body as Record<string, unknown>)['weight'] ?? null })
} catch (error) {
  say('stopped', { error: error instanceof Error ? error.message : 'unknown' })
  process.exitCode = 1
} finally {
  // Restore exactly the writes that were sent, to the earlier value or to null.
  if (ftpSent) say('restore-ftp', { status: (await raw('PUT', '/athlete/0/sport-settings/Ride?recalcHrZones=false', { indoor_ftp: previousFtp })).status, restoredTo: previousFtp })
  if (weightSent) say('restore-weight', { status: (await raw('PUT', `/athlete/0/wellness/${today}`, { weight: previousWeight })).status, restoredTo: previousWeight })
  for (const id of created) say('delete-activity', { status: (await raw('DELETE', `/activity/${id}`)).status, id })
  if (uploadStarted) {
    // An upload whose answer was lost may still have made an activity: find it by the run's external_id or name.
    const day = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)
    const listed = await raw('GET', `/athlete/0/activities?oldest=${day}`)
    const mine = (Array.isArray(listed.body) ? (listed.body as Record<string, unknown>[]) : []).filter((a) => a['external_id'] === externalId || a['name'] === NAME)
    say('leftover-found', { status: listed.status, count: mine.length })
    for (const a of mine) say('delete-leftover', { status: (await raw('DELETE', `/activity/${String(a['id'])}`)).status })
  }
  // Read back what stayed.
  const settings = await raw('GET', '/athlete/0/sport-settings')
  const wellness = await raw('GET', `/athlete/0/wellness/${today}`)
  const listed = await raw('GET', `/athlete/0/activities?oldest=${new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)}`)
  const stayed = (Array.isArray(listed.body) ? (listed.body as Record<string, unknown>[]) : []).filter((a) => a['external_id'] === externalId || a['name'] === NAME)
  say('stayed', { indoorFtp: rideEntry(settings.body)?.['indoor_ftp'] ?? null, earlierIndoorFtp: previousFtp, weight: wellness.status === 200 ? ((wellness.body as Record<string, unknown>)['weight'] ?? null) : null, earlierWeight: previousWeight, testActivities: stayed.length })
}
