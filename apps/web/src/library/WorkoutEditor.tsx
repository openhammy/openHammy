import { useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  type EditMode,
  type LibraryWorkout,
  WorkoutDraft,
  contentDuration,
  contentIntensity,
  contentPeak,
  contentStress,
  edit,
  editorContent,
  initialEditorName,
  newStep,
  pathKey,
  relativeSegments,
  roleTitle,
  saveGate,
  summaryLabel,
  targetSummary,
  clock,
  zoneName,
} from '@openhammy/domain'
import { Alert } from '../ui/sheet/Alert'
import { useModalDialog, useSheetHistory } from '../ui/sheet/overlay'
import { Sheet } from '../ui/sheet/Sheet'
import { Icon } from '../ui/Icon'
import { compactQuery, useMediaQuery } from '../ui/useMediaQuery'
import type { SaveOutcome } from './libraryStore'
import { ProfileChart } from './ProfileChart'
import { StepInspector, stepTitle } from './StepInspector'
import { StepList } from './StepList'

export interface EditorRequest {
  /** The id a workout saved from this session gets, if it adds one. */
  readonly id: string
  readonly mode: EditMode
  /** The workout the editor opened: the curated one, the rider's own, or the "New workout" draft. */
  readonly source: LibraryWorkout
}

const titles: Record<EditMode, string> = { new: 'New workout', copy: 'Edit a copy', edit: 'Edit workout' }
const isTyping = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)

/**
 * The workout editor, as Hammy's: a full-screen sheet on a phone (a large card over the page at regular
 * widths) with Cancel and Save in its top bar, the name, the chart drawn to scale at the rider's FTP with
 * the summary that follows every change, and the steps, with Undo and Redo over them. Tapping a step opens
 * its details in a sheet on a phone; at regular widths they sit beside the steps. Nothing is saved until
 * Save, and closing with changes (Cancel, Escape, Android's back) asks first.
 */
export function WorkoutEditor({
  request,
  ftpWatts,
  save,
  onClose,
  onSaved,
}: {
  request: EditorRequest
  ftpWatts: number | null
  save: (name: string, steps: WorkoutDraft['steps']) => Promise<SaveOutcome>
  onClose: () => void
  onSaved: (outcome: Extract<SaveOutcome, { kind: 'saved' }>) => void
}) {
  const { mode, source } = request
  const original = source.document.structure.steps
  const initialName = initialEditorName(mode, source.name)
  const [draft, setDraft] = useState(() => new WorkoutDraft(original))
  const [name, setName] = useState(initialName)
  const [nameNeeded, setNameNeeded] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const titleId = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const nameField = useRef<HTMLInputElement>(null)
  const compact = useMediaQuery(compactQuery)

  const content = useMemo(() => editorContent(draft.steps, ftpWatts), [draft.steps, ftpWatts])
  const segments = useMemo(() => (content.flat === null ? [] : relativeSegments(content.flat)), [content.flat])
  const dirty = draft.hasChanges(original, name, initialName)
  const gate = saveGate(name, draft.canSave)

  // On a phone the step's details are a sheet over the editor. Undo and Redo bring back a selection
  // without opening it: the sheet stays as it was before, open or closed.
  const [sheetHeld, setSheetHeld] = useState(false)
  const sheetOpen = compact && draft.selection !== null && !sheetHeld
  const sheetWasOpen = useRef(sheetOpen)
  sheetWasOpen.current = sheetOpen

  const reshape = (apply: (copy: WorkoutDraft) => void): void => setDraft((current) => edit(current, apply))
  const change = (apply: (copy: WorkoutDraft) => void): void => {
    setSheetHeld(false)
    reshape(apply)
  }
  const travel = (to: 'undo' | 'redo'): void => {
    setSheetHeld(!sheetWasOpen.current)
    setDraft((current) => edit(current, (copy) => (to === 'undo' ? copy.undo() : copy.redo())))
  }

  const requestClose = (): void => {
    if (saving || confirmDiscard) return
    if (dirty) setConfirmDiscard(true)
    else onClose()
  }

  // A modal sheet: the page under it is inert, Escape and Android's back ask to close, focus goes to the
  // name of a new workout (or the sheet) and comes back after.
  const id = useModalDialog(dialog, panel, mode === 'new' ? nameField : 'panel', requestClose)
  useSheetHistory(id, requestClose)

  // The page doesn't scroll behind it.
  useEffect(() => {
    const before = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = before
    }
  }, [])

  // Leaving the page with unsaved changes is asked about by the browser.
  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent): void => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  // ⌘Z and ⌘⇧Z (Ctrl+Z, Ctrl+Y) undo and redo, outside a text field.
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      const key = event.key.toLowerCase()
      if ((event.metaKey || event.ctrlKey) && (key === 'z' || key === 'y') && !isTyping(event.target)) {
        event.preventDefault()
        travel(key === 'y' || event.shiftKey ? 'redo' : 'undo')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const submit = async (): Promise<void> => {
    if (saving || gate === 'invalidSteps') return
    if (gate === 'needsName') {
      setDraft((current) => edit(current, (copy) => copy.deselect()))
      setNameNeeded(true)
      nameField.current?.focus()
      return
    }
    setSaving(true)
    setError(null)
    const outcome = await save(name.trim(), draft.steps)
    setSaving(false)
    if (outcome.kind === 'saved') onSaved(outcome)
    else setError(outcome.message)
  }

  const selectedPath = draft.selection
  const describe = (index: number): string => {
    const flatStep = content.flat?.steps[index]
    if (flatStep === undefined) return ''
    const authored = draft.step(flatStep.sourcePath)
    const row = content.rows.get(pathKey(flatStep.sourcePath))
    const title = authored === null || authored.type === 'repeat' ? 'Step' : (authored.name ?? (row === undefined ? 'Step' : roleTitle(row)))
    const zone = row?.target?.endZone
    return `${title} · ${clock(flatStep.seconds)} · ${authored === null ? '' : targetSummary(authored, ftpWatts)}${zone == null ? '' : ` · Z${zone} ${zoneName(zone)}`}`
  }

  const duration = contentDuration(content)
  const intensity = contentIntensity(content)
  const stress = contentStress(content)
  const peak = contentPeak(content)
  const missingName = nameNeeded && name.trim() === ''

  return (
    <dialog ref={dialog} className="editor" aria-modal="true" aria-labelledby={titleId}>
      <div className="editor-scrim" aria-hidden="true" onClick={requestClose} />
      <div ref={panel} className="editor-panel" tabIndex={-1}>
        <header className="editor-bar">
          <button type="button" className="bar-button" onClick={requestClose} disabled={saving}>
            Cancel
          </button>
          <h2 id={titleId} className="editor-title">
            {titles[mode]}
          </h2>
          <button type="button" className="bar-button prominent" onClick={() => void submit()} disabled={saving || gate === 'invalidSteps'}>
            {saving ? (
              'Saving…'
            ) : (
              <>
                Save <span className="sr-only">workout</span>
              </>
            )}
          </button>
        </header>

        <div className="editor-body">
          {error !== null && (
            <p className="field-error" role="alert">
              {error}
            </p>
          )}

          <section className="card editor-name" data-problem={missingName ? '' : undefined}>
            <label className="field-label" htmlFor="workout-name">
              Name
            </label>
            <input
              id="workout-name"
              ref={nameField}
              type="text"
              aria-label="Workout name"
              placeholder={titles.new}
              maxLength={120}
              autoComplete="off"
              enterKeyHint="done"
              value={name}
              aria-invalid={missingName}
              aria-describedby={missingName ? 'name-needed' : undefined}
              onChange={(event) => {
                setName(event.target.value)
                if (event.target.value.trim() !== '') setNameNeeded(false)
              }}
            />
            {missingName ? (
              <p id="name-needed" className="field-error" role="alert">
                A name is needed to save.
              </p>
            ) : (
              name.trim() === '' && <p className="muted small">A name is needed to save.</p>
            )}
          </section>

          <section className="card chart-card" aria-label="Profile">
            <ProfileChart
              segments={segments}
              label={`Workout profile. ${summaryLabel(content)}`}
              height={150}
              ftpWatts={ftpWatts}
              showFtpLine
              showAxis
              isSelected={(index) => {
                const flatStep = content.flat?.steps[index]
                return flatStep !== undefined && draft.selectionContains(flatStep.sourcePath)
              }}
              onSelect={(index) => {
                const flatStep = content.flat?.steps[index]
                if (flatStep !== undefined) change((copy) => copy.select(flatStep.sourcePath))
              }}
              describe={describe}
            />
            <div className="editor-summary t" role="group" aria-label={summaryLabel(content)}>
              <span>
                <b>{duration}</b>
              </span>
              <span>
                IF <b>{intensity ?? '—'}</b>
              </span>
              <span>
                TSS <b>{stress ?? '—'}</b>
              </span>
              <span>
                Peak <b>{peak === null ? '—' : `${peak} W`}</b>
              </span>
            </div>
          </section>
          {ftpWatts === null && <p className="muted ftp-note">No FTP set: watts and the FTP line appear once you enter one on Profile.</p>}

          {!compact && <StepInspector draft={draft} content={content} ftpWatts={ftpWatts} onChange={change} />}

          <section className="grouped" aria-labelledby={`${titleId}-steps`}>
            <div className="steps-head">
              <h3 id={`${titleId}-steps`} className="grouped-header">
                Steps · drag to reorder
              </h3>
              <div className="history-buttons">
                <button type="button" className="round-button" aria-label="Undo" disabled={!draft.canUndo} onClick={() => travel('undo')}>
                  <Icon name="undo" size={20} />
                </button>
                <button type="button" className="round-button" aria-label="Redo" disabled={!draft.canRedo} onClick={() => travel('redo')}>
                  <Icon name="redo" size={20} />
                </button>
              </div>
            </div>
            {draft.steps.length > 0 && <StepList draft={draft} content={content} onChange={reshape} onSelect={(path) => change((copy) => copy.select(path))} />}
            {content.flat === null && draft.steps.length === 0 && <p className="muted grouped-footer">Add a step to start.</p>}
            {draft.steps.length > 0 && !draft.canSave && (
              <p className="field-error grouped-footer" role="alert">
                These steps can&apos;t be saved. Check the durations and targets.
              </p>
            )}
            {selectedPath === null && draft.steps.length > 0 && (
              <p className="muted grouped-footer">{compact ? 'Tap a step to change its name, duration and target.' : 'Select a step to change its name, duration and target. Drag a step to move it, or select it and press Alt + ↑ or ↓.'}</p>
            )}
          </section>

          <div className="add-row">
            <button type="button" className="btn btn-soft" onClick={() => change((copy) => copy.insert(newStep))}>
              Add step
            </button>
            <button type="button" className="btn btn-gray" onClick={() => change((copy) => copy.addRepeat())}>
              Add repeat
            </button>
          </div>
        </div>
      </div>

      {sheetOpen && selectedPath !== null && (
        <Sheet
          title={stepTitle(draft, content)}
          subtitle={draft.placeText(selectedPath)}
          detents={['medium', 'large']}
          onClose={() => change((copy) => copy.deselect())}
        >
          <StepInspector draft={draft} content={content} ftpWatts={ftpWatts} onChange={change} inSheet />
        </Sheet>
      )}

      {confirmDiscard && (
        <Alert
          title="Discard your changes?"
          confirmLabel="Discard"
          cancelLabel="Keep editing"
          destructive
          onCancel={() => setConfirmDiscard(false)}
          onConfirm={onClose}
        >
          <p>Your changes to this workout haven&apos;t been saved.</p>
        </Alert>
      )}
    </dialog>
  )
}
