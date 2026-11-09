import { useEffect, useMemo, useRef, useState } from 'react'
import { FTP_RANGE_MESSAGE, type LibraryWorkout, type Step, isSavableFtp } from '@openhammy/domain'
import { unreadableFitImport } from '@openhammy/ride/fitImportUnreadable'
import { InsetSection, Row } from '../ui/controls/InsetList'
import { TextField } from '../ui/controls/TextField'
import { Sheet } from '../ui/sheet/Sheet'
import type { SaveOutcome } from './libraryStore'

type Presentation = typeof import('@openhammy/ride/fitImportPresentation')
type Importer = typeof import('@openhammy/ride/fitWorkoutImport')

/** What was loaded for the chosen file: the FIT reader, and the file's bytes (not read when the file is too big to be a workout). */
type Loaded =
  | { readonly kind: 'read'; readonly presentation: Presentation; readonly bytes: Uint8Array }
  | { readonly kind: 'refused'; readonly message: string }

/**
 * A FIT workout file on its way into My workouts: what it holds and what had to change so it can be
 * ridden, then Save. A workout in watts needs an FTP to turn them into a share of it, so the sheet
 * uses the rider's and, without one, asks for it and reads the file again. The reader is loaded when
 * the first file is chosen. Nothing leaves the page.
 */
export function ImportFitSheet({
  file,
  ftpWatts,
  save,
  onClose,
  onSaved,
}: {
  file: File
  /** The rider's FTP, or null when none was entered. */
  ftpWatts: number | null
  /** Saves the workout into My workouts; `source` is the workout as the editor would open it. */
  save: (request: { id: string; source: LibraryWorkout; name: string; steps: readonly Step[] }) => Promise<SaveOutcome>
  onClose: () => void
  onSaved: (outcome: Extract<SaveOutcome, { kind: 'saved' }>) => void
}) {
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [ftpText, setFtpText] = useState('')
  const [asked, setAsked] = useState<number | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // One id per sheet, so saving again after a lost answer adds the workout once.
  const ids = useRef({ row: crypto.randomUUID(), source: crypto.randomUUID() })

  useEffect(() => {
    let current = true
    void (async () => {
      let result: Loaded
      try {
        const [presentation, importer]: [Presentation, Importer] = await Promise.all([import('@openhammy/ride/fitImportPresentation'), import('@openhammy/ride/fitWorkoutImport')])
        if (file.size > importer.FitWorkoutImport.maximumBytes) {
          result = { kind: 'refused', message: importer.fitImportErrorText({ kind: 'fileTooLarge' }) }
        } else {
          result = { kind: 'read', presentation, bytes: new Uint8Array(await file.arrayBuffer()) }
        }
      } catch {
        // The file couldn't be read (moved, not downloaded yet, no permission), or the reader didn't load.
        result = { kind: 'refused', message: unreadableFitImport.message }
      }
      if (current) setLoaded(result)
    })()
    return () => {
      current = false
    }
  }, [file])

  const ftp = asked ?? ftpWatts
  const stage = useMemo(
    () => (loaded === null ? null : loaded.kind === 'refused' ? ({ kind: 'refused', message: loaded.message } as const) : loaded.presentation.readFitImport(loaded.bytes, file.name, ftp)),
    [loaded, file.name, ftp],
  )

  const importWorkout = async (): Promise<void> => {
    if (stage?.kind !== 'ready' || loaded?.kind !== 'read') return
    const { summary } = stage
    setSaving(true)
    setError(null)
    const source = loaded.presentation.importedLibraryWorkout(summary, ids.current.source)
    const outcome = await save({ id: ids.current.row, source, name: summary.workoutName, steps: summary.steps })
    setSaving(false)
    if (outcome.kind === 'failed') return setError(outcome.message)
    onSaved(outcome)
  }

  const typedFtp = ftpText.trim()
  const ftpProblem = typedFtp !== '' && !isSavableFtp(typedFtp) ? FTP_RANGE_MESSAGE : undefined

  return (
    <Sheet title="Import workout" subtitle={file.name} onClose={onClose} wide>
      {stage === null && (
        <p className="muted" role="status">
          Reading the file…
        </p>
      )}

      {stage?.kind === 'refused' && (
        <p className="import-refusal" role="alert">
          {stage.message}
        </p>
      )}

      {stage?.kind === 'needsFTP' && (
        <form
          className="dialog-form"
          onSubmit={(event) => {
            event.preventDefault()
            if (isSavableFtp(typedFtp)) setAsked(Number(typedFtp))
          }}
        >
          <p role="alert">{stage.message}</p>
          <TextField
            label="Your FTP (watts)"
            inputMode="numeric"
            autoComplete="off"
            value={ftpText}
            problem={ftpProblem}
            hint="Used to read this file only. It isn't saved to your profile."
            onChange={(event) => setFtpText(event.target.value)}
          />
          <div className="modal-actions">
            <button type="button" className="btn btn-soft btn-small" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary btn-small" disabled={!isSavableFtp(typedFtp)}>
              Read the file
            </button>
          </div>
        </form>
      )}

      {stage?.kind === 'ready' && (
        <div className="dialog-form">
          <section className="import-summary" aria-label="Summary">
            <h3 className="import-name">{stage.summary.workoutName}</h3>
            <p className="t">{stage.summary.headline}</p>
            <p className="muted small">{stage.summary.detail}</p>
          </section>
          {stage.summary.changesHeading === null ? (
            <p className="muted small">{loaded?.kind === 'read' ? loaded.presentation.unchangedLine : ''}</p>
          ) : (
            <InsetSection header={stage.summary.changesHeading}>
              {stage.summary.changes.map((change) => (
                <Row key={change} title={change} />
              ))}
            </InsetSection>
          )}
          {error !== null && (
            <p className="field-error" role="alert">
              {error}
            </p>
          )}
          <div className="modal-actions">
            <button type="button" className="btn btn-soft btn-small" onClick={onClose} disabled={saving}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary btn-small" disabled={saving} onClick={() => void importWorkout()}>
              {saving ? 'Saving…' : 'Save to My workouts'}
            </button>
          </div>
        </div>
      )}

      {(stage?.kind === 'refused' || stage === null) && (
        <div className="modal-actions">
          <button type="button" className="btn btn-soft btn-small" onClick={onClose}>
            {stage === null ? 'Cancel' : 'Done'}
          </button>
        </div>
      )}
    </Sheet>
  )
}
