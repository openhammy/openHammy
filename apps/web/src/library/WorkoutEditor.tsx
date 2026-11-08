import { useEffect, useMemo, useRef, useState } from 'react'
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
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { Icon } from '../ui/Icon'
import type { SaveOutcome } from './libraryStore'
import { ProfileChart, ZoneLegend } from './ProfileChart'
import { StepInspector } from './StepInspector'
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
 * The workout editor, in a panel beside the page (full screen on a phone). The chart is drawn to scale
 * at the rider's FTP and the summary follows every change; nothing is saved until Save, and Cancel with
 * changes asks first.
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
  const panel = useRef<HTMLElement>(null)
  const nameField = useRef<HTMLInputElement>(null)

  const content = useMemo(() => editorContent(draft.steps, ftpWatts), [draft.steps, ftpWatts])
  const segments = useMemo(() => (content.flat === null ? [] : relativeSegments(content.flat)), [content.flat])
  const dirty = draft.hasChanges(original, name, initialName)
  const gate = saveGate(name, draft.canSave)

  const change = (apply: (copy: WorkoutDraft) => void): void => setDraft((current) => edit(current, apply))

  const requestClose = (): void => {
    if (saving) return
    if (dirty) setConfirmDiscard(true)
    else onClose()
  }

  // Focus the name of a new workout (or the panel), and keep the page from scrolling behind it.
  useEffect(() => {
    if (mode === 'new') nameField.current?.focus()
    else panel.current?.focus()
    const before = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = before
    }
  }, [mode])

  // Leaving the page with unsaved changes is asked about by the browser.
  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent): void => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  const closeRef = useRef(requestClose)
  closeRef.current = requestClose
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault()
        closeRef.current()
        return
      }
      const key = event.key.toLowerCase()
      if ((event.metaKey || event.ctrlKey) && (key === 'z' || key === 'y') && !isTyping(event.target)) {
        event.preventDefault()
        change((copy) => (key === 'y' || event.shiftKey ? copy.redo() : copy.undo()))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Tab stays inside the panel.
  const trapTab = (event: React.KeyboardEvent): void => {
    if (event.key !== 'Tab' || panel.current === null) return
    const focusable = [...panel.current.querySelectorAll<HTMLElement>('button, input, [href], [tabindex]:not([tabindex="-1"])')].filter(
      (element) => !element.hasAttribute('disabled') && element.offsetParent !== null,
    )
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    if (first === undefined || last === undefined) return
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  }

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

  const stat = (label: string, value: string | null, unit?: string) => (
    <div className="stat">
      <b className="t">{value === null ? '—' : unit === undefined ? value : `${value} ${unit}`}</b>
      <span>{label}</span>
    </div>
  )

  return (
    <>
      <div className="scrim drawer-scrim" onClick={requestClose} />
      <aside
        ref={panel}
        className="drawer"
        role="dialog"
        aria-modal="true"
        aria-label={titles[mode]}
        tabIndex={-1}
        onKeyDown={trapTab}
      >
        <header className="drawer-head">
          <div className="name-field">
            <label className="sr-only" htmlFor="workout-name">
              Workout name
            </label>
            <input
              id="workout-name"
              ref={nameField}
              type="text"
              placeholder="Name your workout"
              maxLength={120}
              value={name}
              aria-invalid={nameNeeded && name.trim() === ''}
              aria-describedby={nameNeeded && name.trim() === '' ? 'name-needed' : undefined}
              onChange={(event) => {
                setName(event.target.value)
                if (event.target.value.trim() !== '') setNameNeeded(false)
              }}
            />
            {nameNeeded && name.trim() === '' && (
              <p id="name-needed" className="field-error" role="alert">
                A name is needed to save.
              </p>
            )}
          </div>
          <button type="button" className="icon-button" aria-label="Close editor" onClick={requestClose}>
            <Icon name="close" size={20} />
          </button>
        </header>

        <div className="drawer-body">
          <p className="eyebrow">{titles[mode]}</p>
          <div className="stats" role="group" aria-label={summaryLabel(content)}>
            {stat('Duration', contentDuration(content) === '—' ? null : contentDuration(content))}
            {stat('Intensity (IF)', contentIntensity(content))}
            {stat('TSS', contentStress(content))}
            {stat('Peak', contentPeak(content), 'W')}
          </div>
          {ftpWatts === null && <p className="muted ftp-note">No FTP set: watts and the FTP line appear once you enter one on Profile.</p>}

          <div className="card chart-card">
            <ProfileChart
              segments={segments}
              label={`Workout profile. ${summaryLabel(content)}`}
              height={190}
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
            <ZoneLegend />
          </div>

          <StepInspector draft={draft} content={content} ftpWatts={ftpWatts} onChange={change} />

          <StepList draft={draft} content={content} onChange={change} />

          <div className="add-row">
            <button type="button" className="btn btn-soft btn-small" onClick={() => change((copy) => copy.insert(newStep))}>
              <Icon name="plus" size={18} /> Add step
            </button>
            <button type="button" className="btn btn-soft btn-small" onClick={() => change((copy) => copy.addRepeat())}>
              <Icon name="plus" size={18} /> Add repeat
            </button>
          </div>
          {content.flat === null && draft.steps.length === 0 && <p className="muted">Add a step to start.</p>}
          {draft.steps.length > 0 && !draft.canSave && (
            <p className="field-error" role="alert">
              These steps can&apos;t be saved. Check the durations and targets.
            </p>
          )}
          {selectedPath === null && draft.steps.length > 0 && <p className="muted">Select a step to change its name, duration and target.</p>}
        </div>

        <footer className="drawer-foot">
          <div className="history-buttons">
            <button type="button" className="btn btn-ghost btn-small" aria-label="Undo" disabled={!draft.canUndo} onClick={() => change((copy) => copy.undo())}>
              <Icon name="undo" size={18} /> <span className="btn-label">Undo</span>
            </button>
            <button type="button" className="btn btn-ghost btn-small" aria-label="Redo" disabled={!draft.canRedo} onClick={() => change((copy) => copy.redo())}>
              <Icon name="redo" size={18} /> <span className="btn-label">Redo</span>
            </button>
          </div>
          {error !== null && (
            <p className="field-error foot-error" role="alert">
              {error}
            </p>
          )}
          <span className="foot-note">Saves to your Library and syncs to the app.</span>
          <button type="button" className="btn btn-ghost btn-small" onClick={requestClose} disabled={saving}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary btn-small" onClick={() => void submit()} disabled={saving || gate === 'invalidSteps'}>
            {saving ? 'Saving…' : 'Save workout'}
          </button>
        </footer>
      </aside>
      {confirmDiscard && (
        <ConfirmDialog
          title="Discard your changes?"
          confirmLabel="Discard"
          cancelLabel="Keep editing"
          destructive
          onCancel={() => setConfirmDiscard(false)}
          onConfirm={onClose}
        >
          <p>Your changes to this workout haven&apos;t been saved.</p>
        </ConfirmDialog>
      )}
    </>
  )
}
