// What the editor shows of the steps as they stand: the flattened profile, the planned load, each
// row's outline and its summary line. A port of `EditorContent` and the step wording in
// `WorkoutEditorPresentation.swift`.

import { stepSeconds } from './editorValues'
import { clock, intensityText, targetText } from './format'
import { type OutlineRow, buildOutline } from './outline'
import { type PlannedMetrics, plannedMetricsOf } from './plannedMetrics'
import { zoneName } from './powerZones'
import { type FlattenedWorkout, type Step, flatten, makeWorkout } from './workout'

export interface EditorContent {
  readonly steps: readonly Step[]
  readonly flat: FlattenedWorkout | null
  readonly metrics: PlannedMetrics | null
  /** The outline row of each step, by its path ("0", "1,0", …). */
  readonly rows: ReadonlyMap<string, OutlineRow>
  readonly ftpWatts: number | null
}

export const pathKey = (path: readonly number[]): string => path.join(',')

export function editorContent(steps: readonly Step[], ftpWatts: number | null): EditorContent {
  const workout = makeWorkout(steps)
  let flat: FlattenedWorkout | null = null
  let metrics: PlannedMetrics | null = null
  const rows = new Map<string, OutlineRow>()
  if (steps.length > 0) {
    try {
      flat = flatten(workout)
      metrics = plannedMetricsOf(flat, ftpWatts)
      for (const row of buildOutline(workout, ftpWatts)) if (!rows.has(pathKey(row.path))) rows.set(pathKey(row.path), row)
    } catch {
      flat = null
      metrics = null
      rows.clear()
    }
  }
  return { steps, flat, metrics, rows, ftpWatts }
}

/** The workout's length, "1:04:00", or "—" without a step. */
export const contentDuration = (content: EditorContent): string => (content.flat === null ? '—' : clock(content.flat.totalSeconds))

/** The summary's figures, null where an FTP is needed: IF "0.84", TSS "76" and Peak "236". */
export const contentIntensity = (content: EditorContent, locale?: string): string | null =>
  content.metrics?.displayed.intensityFactor == null ? null : intensityText(content.metrics.displayed.intensityFactor, locale)
export const contentStress = (content: EditorContent): string | null =>
  content.metrics?.displayed.trainingStressScore == null ? null : String(content.metrics.displayed.trainingStressScore)
export const contentPeak = (content: EditorContent): string | null =>
  content.metrics?.displayed.peakWatts == null ? null : String(content.metrics.displayed.peakWatts)

/** "Duration 1:04:00, IF 0.84, TSS 76, Peak 236 W", with "needs FTP" for what can't be known. */
export function summaryLabel(content: EditorContent, locale?: string): string {
  const missing = 'needs FTP'
  const peak = contentPeak(content)
  return `Duration ${contentDuration(content)}, IF ${contentIntensity(content, locale) ?? missing}, TSS ${contentStress(content) ?? missing}, Peak ${peak === null ? missing : `${peak} W`}`
}

/** "Z3 Tempo · 236 W at FTP 262": the zone and the watts of the step at `path`. */
export function zoneLine(content: EditorContent, path: readonly number[]): string {
  const row = content.rows.get(pathKey(path))
  const startZone = row?.target?.startZone ?? null
  const endZone = row?.target?.endZone ?? null
  const parts: string[] = []
  if (startZone !== null && endZone !== null) {
    parts.push(startZone === endZone ? `Z${endZone} ${zoneName(endZone)}` : `Z${startZone} → Z${endZone}`)
  }
  const start = row?.target?.startWatts ?? null
  const end = row?.target?.endWatts ?? null
  if (start !== null && end !== null && content.ftpWatts !== null) {
    parts.push(`${start === end ? `${end} W` : `${start} → ${end} W`} at FTP ${content.ftpWatts}`)
  } else {
    parts.push('Enter your FTP to see watts')
  }
  return parts.join(' · ')
}

/** What a handle reads: "92% · 241 W" (or "60% · 157 W → 92% · 241 W" on a ramp) for the target, "12:15" for the duration. */
export function targetSummary(step: Step, ftpWatts: number | null): string {
  switch (step.type) {
    case 'steady':
      return targetText(step.target, ftpWatts)
    case 'ramp':
      return `${targetText(step.from, ftpWatts)} → ${targetText(step.to, ftpWatts)}`
    case 'repeat':
      return ''
  }
}

export const durationSummary = (step: Step): string => clock(stepSeconds(step) ?? 0)
