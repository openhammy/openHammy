// "Export my data": everything the household holds for its riders, as one JSON file built in the
// browser from the riders' own rows and ride samples. Nothing is sent anywhere. Heart rate is in the
// file only for a rider who consents and has not had it deleted from that ride, as for every other way
// a ride leaves the app.
import {
  type FtpEntry,
  type ProfileDetails,
  type Rider,
  type Timestamp,
  ftpHistory,
  keepsHeartRate,
  normalizeTimestamp,
} from '@openhammy/domain'
import { EXPORT_PAGE_SIZE, type ExportRow, type ExportTable, type ProfileBackend, ProfileBackendError } from './backend'
import { readSamples, withoutHeartRate } from './samples'

export const EXPORT_FORMAT = 'openhammy-export'
export const EXPORT_VERSION = 1

export interface ExportProgress {
  readonly rider: string
  readonly done: number
  readonly total: number
}

/** The server's own bookkeeping, which means nothing outside it. */
function cleaned(row: ExportRow): ExportRow {
  const { sync_tx: _tx, profile_id: _profile, ...rest } = row
  return rest
}

async function allRows(backend: ProfileBackend, table: ExportTable, profileId: string): Promise<ExportRow[]> {
  const rows: ExportRow[] = []
  for (let page = 0; ; page += 1) {
    const rowsOfPage = await backend.fetchExportPage(table, profileId, page)
    rows.push(...rowsOfPage)
    if (rowsOfPage.length < EXPORT_PAGE_SIZE) return rows
  }
}

function detailsDocument(details: ProfileDetails): Record<string, unknown> {
  return {
    unit: details.unit,
    age: details.age,
    goals: details.goals,
    weights: details.weights,
    onboardingStep: details.onboardingStep,
    onboardedAt: details.onboardedAt,
    heartRateConsent: details.heartRateConsent,
  }
}

export async function buildAccountExport(options: {
  backend: ProfileBackend
  account: { id: string }
  riders: readonly Rider[]
  now: Date
  onProgress?: (progress: ExportProgress) => void
}): Promise<Blob> {
  const { backend, account, riders, now, onProgress } = options
  const json = JSON.stringify
  const parts: string[] = [
    `{"format":${json(EXPORT_FORMAT)},"version":${EXPORT_VERSION},"exportedAt":${json(now.toISOString())},"account":${json(account)},"riders":[`,
  ]
  for (const [riderIndex, rider] of riders.entries()) {
    const [row, ftp, workouts, planEntries, rides] = await Promise.all([
      backend.fetchDetails(rider.id),
      backend.fetchFtp(rider.id),
      allRows(backend, 'workouts', rider.id),
      allRows(backend, 'plan_entries', rider.id),
      allRows(backend, 'rides', rider.id),
    ])
    const details = row?.details ?? null
    const consent = details?.heartRateConsent ?? null
    const entries: FtpEntry[] = ftpHistory(ftp).reverse()
    parts.push(
      `${riderIndex === 0 ? '' : ','}{"id":${json(rider.id)},"slot":${rider.slot},"name":${json(rider.name)},` +
        `"details":${json(details === null ? null : detailsDocument(details))},` +
        `"ftpEntries":${json(entries.map((entry) => ({ id: entry.id, date: entry.date, watts: entry.watts })))},` +
        `"workouts":${json(workouts.map(cleaned))},"planEntries":${json(planEntries.map(cleaned))},` +
        `"rides":[`,
    )
    for (const [rideIndex, ride] of rides.entries()) {
      onProgress?.({ rider: rider.name, done: rideIndex, total: rides.length })
      const startedAt: Timestamp | null = typeof ride['started_at'] === 'string' ? normalizeTimestamp(ride['started_at']) : null
      const keeps = startedAt !== null && keepsHeartRate(consent, startedAt)
      let summary = ride['summary']
      if (!keeps && typeof summary === 'object' && summary !== null) {
        const { averageHeartRate: _a, maximumHeartRate: _m, ...rest } = summary as Record<string, unknown>
        summary = rest
      }
      let samples: unknown = null
      const path = ride['samples_path']
      if (typeof path === 'string') {
        let document = await readSamples(await backend.downloadSamples(path)).catch(() => {
          throw new ProfileBackendError('export_failed')
        })
        if (!keeps) document = withoutHeartRate(document)
        samples = document
      }
      parts.push(`${rideIndex === 0 ? '' : ','}${json({ ...cleaned(ride), summary, samples })}`)
    }
    onProgress?.({ rider: rider.name, done: rides.length, total: rides.length })
    parts.push(']}')
  }
  parts.push(']}')
  return new Blob(parts, { type: 'application/json' })
}

/** "openhammy-export-2026-10-30.json" */
export function exportFileName(now: Date): string {
  return `openhammy-export-${now.toISOString().slice(0, 10)}.json`
}

/** Hands `blob` to the browser as a download. */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.hidden = true
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
