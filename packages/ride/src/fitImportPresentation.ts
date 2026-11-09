// A FIT workout file on its way into My workouts: what the summary sheet says about it, what it says
// when the file can't be imported, and where a file opened from outside the app goes. A port of the
// Swift FITImportPresentation. The decoder (`FitWorkoutImport`) does the reading; this file is the
// words and the routing. The routing (`routeIncomingLink`, `canPresentFitImport`) is ported for parity
// only and is not wired into the web app, which imports only through the Library's Import FIT workout chooser.

import { type LibraryWorkout, type Step, clock, customFocus, flatten, makeWorkout } from '@openhammy/domain'
import { FitWorkoutImport, type ImportedWorkout, fitImportChangeText, fitImportErrorText } from './fitWorkoutImport'

/** The summary sheet's content for a file that was read: the workout as it will open in the editor, and every change the importer made so it could be ridden. */
export interface FitImportSummary {
  /** The name the editor opens with: the file's workout name, else the file's own name. */
  readonly workoutName: string
  /** "Imported from intervals.fit", the saved workout's description. */
  readonly detail: string
  readonly steps: readonly Step[]
  /** "Imported 14 steps · 58:00": the steps once repeats are played out, and the length. */
  readonly headline: string
  /** One sentence per kind of change, in the order the importer made them; empty when the file mapped exactly. */
  readonly changes: readonly string[]
  /** What the sheet says over the list of changes, or null when there are none. */
  readonly changesHeading: string | null
}

/** What the sheet says when nothing was changed. (The web saves the workout from the sheet; the Swift app opens it in the editor, and its line says so.) */
export const unchangedLine = 'Nothing was changed. The workout is saved as the file describes it.'

/** The longest name the workout editor takes, in UTF-16 units as its field counts them. */
const maximumNameLength = 120

/** The workout name from the file, else the file's name without its extension, cut to what the editor takes without splitting a character. */
export function importedWorkoutName(fromFile: string | null, fileName: string): string {
  const named = fromFile?.trim() ?? ''
  const stem = fileName.toLowerCase().endsWith('.fit') ? fileName.slice(0, -4) : fileName
  const base = named !== '' ? named : stem.trim()
  if (base === '') return 'Imported workout'
  let name = ''
  for (const character of base) {
    if (name.length + character.length > maximumNameLength) break
    name += character
  }
  return name.trimEnd()
}

/** Null when the steps can't make a workout, which the importer's own limits should rule out. */
export function fitImportSummary(imported: ImportedWorkout, fileName: string): FitImportSummary | null {
  let profile: ReturnType<typeof flatten>
  try {
    profile = flatten(makeWorkout(imported.steps))
  } catch {
    return null
  }
  const count = profile.steps.length
  const length = clock(profile.totalSeconds)
  const changes = imported.notes.map(fitImportChangeText)
  return {
    workoutName: importedWorkoutName(imported.name, fileName),
    detail: `Imported from ${fileName}`,
    steps: imported.steps,
    headline: count === 1 ? `Imported 1 step · ${length}` : `Imported ${count} steps · ${length}`,
    changes,
    changesHeading: changes.length === 0 ? null : 'What openHammy changed',
  }
}

/** The workout the editor opens, a new one in the Custom focus. */
export function importedLibraryWorkout(summary: FitImportSummary, id: string): LibraryWorkout {
  return {
    id,
    name: summary.workoutName,
    focus: customFocus,
    detail: summary.detail,
    document: makeWorkout(summary.steps),
    test: null,
    openEnded: false,
    curated: false,
  }
}

/** Where a chosen or opened file stands: ready for the editor, waiting for an FTP, or refused. */
export type FitImportStage =
  /** Read; the summary says what it holds and what changed. */
  | { readonly kind: 'ready'; readonly summary: FitImportSummary }
  /** The workout is in watts and there is no FTP to turn them into a share of. The sheet asks for one, then reads the file again. */
  | { readonly kind: 'needsFTP'; readonly message: string }
  /** Not imported, with one plain sentence saying why. */
  | { readonly kind: 'refused'; readonly message: string }

/** Reads `data` at the FTP the rider has (null for none). */
export function readFitImport(data: Uint8Array, fileName: string, ftpWatts: number | null): FitImportStage {
  const result = FitWorkoutImport.decode(data, ftpWatts)
  if (result.ok) {
    const summary = fitImportSummary(result.workout, fileName)
    return summary === null ? { kind: 'refused', message: fitImportErrorText({ kind: 'noSteps' }) } : { kind: 'ready', summary }
  }
  if (result.error.kind === 'ftpRequired') return { kind: 'needsFTP', message: fitImportErrorText(result.error) }
  return { kind: 'refused', message: fitImportErrorText(result.error) }
}

export { unreadableFitImport } from './fitImportUnreadable'

/** A URL the app was opened with, as the app acts on it. Ported for parity; the web app doesn't route links through it. */
export type IncomingLink =
  /** A FIT file from the file manager, the share sheet or another app. */
  | { readonly kind: 'fitFile'; readonly url: URL }
  /** Anything else; sign-in callbacks are handled where they start, not here. */
  | { readonly kind: 'ignored' }

/** A file URL ending in `.fit`, in any case, is a FIT file. */
export function routeIncomingLink(url: URL): IncomingLink {
  const name = decodeURIComponent(url.pathname).split('/').at(-1) ?? ''
  const dot = name.lastIndexOf('.')
  const extension = dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
  return url.protocol === 'file:' && extension === 'fit' ? { kind: 'fitFile', url } : { kind: 'ignored' }
}

/**
 * When a file opened from outside the app may show its summary: over the tabs, once the app has let
 * the rider in and nothing else is covering them (a ride, an editor, a sheet). A file opened before then waits.
 */
export const canPresentFitImport = (stageIsHome: boolean, modalIsUp: boolean): boolean => stageIsHome && !modalIsUp
