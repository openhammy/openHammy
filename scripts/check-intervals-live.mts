// A live check of the intervals.icu connection against a real account, run by hand: INTERVALS_KEY=<key> npx tsx scripts/check-intervals-live.mts <new transcript file>
// (INTERVALS_URL points a dry run at a stand-in). When the key comes from the app's secrets tool, the program's own output is private, so
// every line is also written to the transcript file, which must not exist yet. The exit status is 0 only when the closing read-back
// shows the earlier FTP and weight back and no test activity left.
// It uploads one generated test ride twice, writes an indoor FTP and today's weight, then puts the earlier values back and deletes
// every test activity it made, and prints what stayed. A value is written only when the account already has one to put back:
// intervals.icu keeps a value sent as null (seen live), so a first value could never be taken back and its write is skipped. Statuses and trimmed bodies are printed, never the key. Use a test account.
import { appendFileSync, writeFileSync } from 'node:fs'
import { IntervalsApi } from '../apps/server/src/intervals/api'
import { encodeFitActivity } from '../packages/ride/src/fit'
import { fitSample } from '../packages/ride/src/fitFixtures'
import { rideOf } from '../packages/ride/src/rideFixtures'
import { VERSION } from '../apps/server/src/version'

const key = process.env['INTERVALS_KEY'] ?? ''
if (key === '') throw new Error('no key')
const transcript = process.argv[2] ?? ''
if (transcript === '') throw new Error('name a new transcript file as the argument')
// A new file only: this fails, with nothing sent, when it exists or cannot be made.
writeFileSync(transcript, '', { flag: 'wx' })
const base = process.env['INTERVALS_URL'] ?? 'https://intervals.icu'
const api = new IntervalsApi(base)
const say = (step: string, data: unknown): void => {
  const line = JSON.stringify({ step, data }).split(key).join('[key]').slice(0, 1500)
  console.log(line)
  appendFileSync(transcript, `${line}\n`)
}
// A call that never throws: no answer in 20 s, like IntervalsApi, counts as status 0, so one lost call cannot stop the cleanup.
const raw = async (method: string, path: string, body?: unknown): Promise<{ status: number; body: unknown }> => {
  try {
    const response = await fetch(`${base}/api/v1${path}`, {
      method,
      headers: { Authorization: `Basic ${Buffer.from(`API_KEY:${key}`).toString('base64')}`, 'User-Agent': `openHammy/${VERSION}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(20_000),
    })
    const text = await response.text()
    let parsed: unknown = text
    try {
      parsed = JSON.parse(text)
    } catch {
      /* keep text */
    }
    return { status: response.status, body: parsed }
  } catch {
    return { status: 0, body: null }
  }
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

  if (previousFtp === null) {
    say('set-indoor-ftp', { skipped: 'the account has no earlier indoor FTP, and a written one could not be taken back' })
  } else {
    ftpSent = true
    const ftp = await api.setIndoorFtp(key, previousFtp + 1)
    say('set-indoor-ftp', { status: ftp.status, sent: previousFtp + 1 })
  }
  if (previousWeight === null) {
    say('set-weight', { skipped: 'the day has no earlier weight, and a written one could not be taken back', day: today })
  } else {
    weightSent = true
    const testWeight = Math.round((previousWeight + 0.1) * 10) / 10
    const weight = await api.setWeight(key, today, testWeight)
    say('set-weight', { status: weight.status, sent: testWeight, day: today })
  }
  const afterSettings = await raw('GET', '/athlete/0/sport-settings')
  say('read-back-ftp', { indoor_ftp: rideEntry(afterSettings.body)?.['indoor_ftp'] ?? null })
  const afterWellness = await raw('GET', `/athlete/0/wellness/${today}`)
  say('read-back-weight', { weight: (afterWellness.body as Record<string, unknown>)['weight'] ?? null })
} catch (error) {
  say('stopped', { error: error instanceof Error ? error.message : 'unknown' })
  process.exitCode = 1
} finally {
  const day = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)
  const records = (body: unknown): Record<string, unknown>[] => (Array.isArray(body) ? (body as Record<string, unknown>[]) : [])
  const ours = (body: unknown): Record<string, unknown>[] => records(body).filter((a) => a['external_id'] === externalId || a['name'] === NAME)
  // Every cleanup step stands alone: one that fails is reported and the rest still run.
  const step = async (name: string, work: () => Promise<unknown>): Promise<void> => {
    try {
      say(name, await work())
    } catch (error) {
      say(name, { failed: error instanceof Error ? error.message : 'unknown' })
    }
  }
  // Restore exactly the writes that were sent, each to the earlier value.
  if (ftpSent) await step('restore-ftp', async () => ({ status: (await raw('PUT', '/athlete/0/sport-settings/Ride?recalcHrZones=false', { indoor_ftp: previousFtp })).status, restoredTo: previousFtp }))
  if (weightSent) await step('restore-weight', async () => ({ status: (await raw('PUT', `/athlete/0/wellness/${today}`, { weight: previousWeight })).status, restoredTo: previousWeight }))
  for (const id of created) await step('delete-activity', async () => ({ status: (await raw('DELETE', `/activity/${id}`)).status, id }))
  if (uploadStarted) {
    // An upload whose answer was lost may still have made an activity: find it by the run's external_id or name.
    await step('delete-leftovers', async () => {
      const listed = await raw('GET', `/athlete/0/activities?oldest=${day}`)
      const mine = ours(listed.body)
      const statuses: number[] = []
      for (const a of mine) statuses.push((await raw('DELETE', `/activity/${String(a['id'])}`)).status)
      return { listStatus: listed.status, found: listed.status === 200 ? mine.length : 'unknown', deleteStatuses: statuses }
    })
  }
  // Read back what stayed. A value is unknown unless its read answered 200; a day with no wellness record answers 404.
  await step('stayed', async () => {
    const settings = await raw('GET', '/athlete/0/sport-settings')
    const wellness = await raw('GET', `/athlete/0/wellness/${today}`)
    const listed = await raw('GET', `/athlete/0/activities?oldest=${day}`)
    const ftpBack = settings.status === 200 && (rideEntry(settings.body)?.['indoor_ftp'] ?? null) === previousFtp
    const weightBack =
      wellness.status === 404 ? previousWeight === null : wellness.status === 200 && ((wellness.body as Record<string, unknown>)['weight'] ?? null) === previousWeight
    const none = listed.status === 200 && ours(listed.body).length === 0
    if (!(ftpBack && weightBack && none)) process.exitCode = 1
    return {
      settingsStatus: settings.status,
      indoorFtp: settings.status === 200 ? (rideEntry(settings.body)?.['indoor_ftp'] ?? null) : 'unknown',
      earlierIndoorFtp: previousFtp,
      wellnessStatus: wellness.status,
      weight: wellness.status === 200 ? ((wellness.body as Record<string, unknown>)['weight'] ?? null) : wellness.status === 404 ? 'no record' : 'unknown',
      earlierWeight: previousWeight,
      activitiesStatus: listed.status,
      testActivities: listed.status === 200 ? ours(listed.body).length : 'unknown',
    }
  })
}
