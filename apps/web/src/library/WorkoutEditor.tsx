import { type ReactNode, type RefObject, useEffect, useId, useMemo, useRef, useState } from 'react'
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
import { holdScreen } from '../nav/leaveGuard'
import { Inspector } from '../shell/Inspector'
import { useModalDialog, useOverlay, useSheetHistory } from '../ui/sheet/overlay'
import { Sheet } from '../ui/sheet/Sheet'
import { Icon } from '../ui/Icon'
import { compactQuery, useDesktop, useMediaQuery } from '../ui/useMediaQuery'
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

interface EditorProps {
  request: EditorRequest
  ftpWatts: number | null
  save: (name: string, steps: WorkoutDraft['steps']) => Promise<SaveOutcome>
  onClose: () => void
  onSaved: (outcome: Extract<SaveOutcome, { kind: 'saved' }>) => void
}

/**
 * One go at editing a workout: the draft with its undo history, the name, what the chart and the summary
 * show, and saving and closing. The sheet and the page below are two ways of drawing it, so it outlives
 * a window that is resized from one to the other.
 */
function useEditorSession({ request, ftpWatts, save, onClose, onSaved }: EditorProps) {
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
  const nameField = useRef<HTMLInputElement>(null)
  const compact = useMediaQuery(compactQuery)
  /** The editor is going (saved, discarded, or closed unchanged): a move elsewhere is no longer asked about. */
  const closing = useRef(false)
  /** The move that was held back to ask about unsaved changes, to go on with after Discard. */
  const pendingLeave = useRef<(() => void) | null>(null)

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

  const close = (): void => {
    closing.current = true
    onClose()
  }
  const requestClose = (): void => {
    if (saving || confirmDiscard) return
    if (dirty) setConfirmDiscard(true)
    else close()
  }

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
    if (outcome.kind === 'saved') {
      closing.current = true
      onSaved(outcome)
    } else setError(outcome.message)
  }

  const describe = (index: number): string => {
    const flatStep = content.flat?.steps[index]
    if (flatStep === undefined) return ''
    const authored = draft.step(flatStep.sourcePath)
    const row = content.rows.get(pathKey(flatStep.sourcePath))
    const title = authored === null || authored.type === 'repeat' ? 'Step' : (authored.name ?? (row === undefined ? 'Step' : roleTitle(row)))
    const zone = row?.target?.endZone
    return `${title} · ${clock(flatStep.seconds)} · ${authored === null ? '' : targetSummary(authored, ftpWatts)}${zone == null ? '' : ` · Z${zone} ${zoneName(zone)}`}`
  }

  /**
   * Asked to let go of the screen (nav/leaveGuard.ts): at once when nothing has changed or the editor is
   * closing already, after Discard when something has, and not at all while a save is on its way.
   */
  const askToLeave = (proceed: () => void): void => {
    if (closing.current) return proceed()
    if (saving) return
    if (!dirty) {
      close()
      return proceed()
    }
    pendingLeave.current = proceed
    setConfirmDiscard(true)
  }

  const discardAlert = confirmDiscard && (
    <Alert
      title="Discard your changes?"
      confirmLabel="Discard"
      cancelLabel="Keep editing"
      destructive
      onCancel={() => {
        pendingLeave.current = null
        setConfirmDiscard(false)
      }}
      onConfirm={() => {
        const leave = pendingLeave.current
        pendingLeave.current = null
        close()
        leave?.()
      }}
    >
      <p>Your changes to this workout haven&apos;t been saved.</p>
    </Alert>
  )

  return {
    mode,
    ftpWatts,
    titleId,
    nameField,
    compact,
    draft,
    content,
    segments,
    name,
    missingName: nameNeeded && name.trim() === '',
    rename: (next: string): void => {
      setName(next)
      if (next.trim() !== '') setNameNeeded(false)
    },
    saving,
    error,
    gate,
    sheetOpen,
    change,
    reshape,
    travel,
    requestClose,
    submit,
    describe,
    askToLeave,
    discardAlert,
  }
}

type Session = ReturnType<typeof useEditorSession>

const saveLabel = (saving: boolean): ReactNode =>
  saving ? (
    'Saving…'
  ) : (
    <>
      Save <span className="sr-only">workout</span>
    </>
  )

function HistoryButtons({ session, className, size }: { session: Session; className: string; size: number }) {
  return (
    <>
      <button type="button" className={className} aria-label="Undo" disabled={!session.draft.canUndo} onClick={() => session.travel('undo')}>
        <Icon name="undo" size={size} />
      </button>
      <button type="button" className={className} aria-label="Redo" disabled={!session.draft.canRedo} onClick={() => session.travel('redo')}>
        <Icon name="redo" size={size} />
      </button>
    </>
  )
}

/**
 * What the sheet and the page both hold: the name, the chart drawn to scale with the summary that follows
 * every change, and the steps. The page (`page`) has Undo and Redo in its bar, Add step and Add repeat
 * over the steps, and the selected step's details in the inspector; the sheet has them here.
 */
function EditorContent({ session, page }: { session: Session; page: boolean }) {
  const { draft, content, ftpWatts, titleId, compact, name, missingName, change } = session
  const duration = contentDuration(content)
  const intensity = contentIntensity(content)
  const stress = contentStress(content)
  const peak = contentPeak(content)
  const addStep = (): void => change((copy) => copy.insert(newStep))
  const addRepeat = (): void => change((copy) => copy.addRepeat())
  return (
    <>
      {session.error !== null && (
        <p className="field-error" role="alert">
          {session.error}
        </p>
      )}

      <section className="card editor-name" data-problem={missingName ? '' : undefined}>
        <label className="field-label" htmlFor="workout-name">
          Name
        </label>
        <input
          id="workout-name"
          ref={session.nameField}
          type="text"
          aria-label="Workout name"
          placeholder={titles.new}
          maxLength={120}
          autoComplete="off"
          enterKeyHint="done"
          value={name}
          aria-invalid={missingName}
          aria-describedby={missingName ? 'name-needed' : undefined}
          onChange={(event) => session.rename(event.target.value)}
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
          segments={session.segments}
          label={`Workout profile. ${summaryLabel(content)}`}
          height={page ? 200 : 150}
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
          describe={session.describe}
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

      {!page && !compact && <StepInspector draft={draft} content={content} ftpWatts={ftpWatts} onChange={change} />}

      <section className="grouped" aria-labelledby={`${titleId}-steps`}>
        <div className="steps-head">
          <h3 id={`${titleId}-steps`} className="grouped-header">
            Steps · drag to reorder
          </h3>
          {page ? (
            <div className="steps-add">
              <button type="button" className="btn btn-soft btn-small" aria-label="Add step" onClick={addStep}>
                <Icon name="plus" size={14} /> Step
              </button>
              <button type="button" className="btn btn-soft btn-small" aria-label="Add repeat" onClick={addRepeat}>
                <Icon name="plus" size={14} /> Repeat
              </button>
            </div>
          ) : (
            <div className="history-buttons">
              <HistoryButtons session={session} className="round-button" size={20} />
            </div>
          )}
        </div>
        {draft.steps.length > 0 && <StepList draft={draft} content={content} onChange={session.reshape} onSelect={(path) => change((copy) => copy.select(path))} />}
        {content.flat === null && draft.steps.length === 0 && <p className="muted grouped-footer">Add a step to start.</p>}
        {draft.steps.length > 0 && !draft.canSave && (
          <p className="field-error grouped-footer" role="alert">
            These steps can&apos;t be saved. Check the durations and targets.
          </p>
        )}
        {draft.selection === null && draft.steps.length > 0 && (
          <p className="muted grouped-footer">{compact ? 'Tap a step to change its name, duration and target.' : 'Select a step to change its name, duration and target. Drag a step to move it, or select it and press Alt + ↑ or ↓.'}</p>
        )}
      </section>

      {!page && (
        <div className="add-row">
          <button type="button" className="btn btn-soft" onClick={addStep}>
            Add step
          </button>
          <button type="button" className="btn btn-gray" onClick={addRepeat}>
            Add repeat
          </button>
        </div>
      )}
    </>
  )
}

/** The editor as a sheet: full-screen on a phone, a large card over the page on an iPad in landscape. */
function EditorSheet({ session }: { session: Session }) {
  const { draft, content, mode, titleId, saving, change, requestClose } = session
  const dialog = useRef<HTMLDialogElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const selectedPath = draft.selection

  // A modal sheet: the page under it is inert, Escape and Android's back ask to close, focus goes to the
  // name of a new workout (or the sheet) and comes back after.
  const id = useModalDialog(dialog, panel, mode === 'new' ? (session.nameField as RefObject<HTMLElement | null>) : 'panel', requestClose)
  useSheetHistory(id, requestClose)

  // The page doesn't scroll behind it.
  useEffect(() => {
    const before = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = before
    }
  }, [])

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
          <button type="button" className="bar-button prominent" onClick={() => void session.submit()} disabled={saving || session.gate === 'invalidSteps'}>
            {saveLabel(saving)}
          </button>
        </header>

        <div className="editor-body">
          <EditorContent session={session} page={false} />
        </div>
      </div>

      {session.sheetOpen && selectedPath !== null && (
        <Sheet
          title={stepTitle(draft, content)}
          subtitle={draft.placeText(selectedPath)}
          detents={['medium', 'large']}
          onClose={() => change((copy) => copy.deselect())}
        >
          <StepInspector draft={draft} content={content} ftpWatts={session.ftpWatts} onChange={change} inSheet />
        </Sheet>
      )}

      {session.discardAlert}
    </dialog>
  )
}

/**
 * The editor as a page, on a computer: it takes the Library's place under a bar with Undo, Redo, Cancel
 * and Save, and the selected step's details are in the inspector. The sidebar stays live around it, so it
 * holds the screen (nav/leaveGuard.ts): going elsewhere with unsaved changes asks first, as Cancel,
 * Escape and the browser's Back do. Back closes the page: while it is open its own entry is on the
 * browser's history, as a sheet's is on Android.
 */
function EditorPage({ session }: { session: Session }) {
  const { draft, content, mode, titleId, saving, change, requestClose } = session
  const page = useRef<HTMLElement>(null)
  const selectedPath = draft.selection

  const id = useOverlay(requestClose)
  useSheetHistory(id, requestClose, true)

  const ask = useRef(session.askToLeave)
  ask.current = session.askToLeave
  useEffect(() => holdScreen((proceed) => ask.current(proceed)), [])

  // It opens at its top, on its name for a new workout; the screen under it comes back where it was.
  // The scroll is read while rendering, before the editor takes the screen's place: by the time an effect
  // runs the shorter page is laid out and the browser has already cut the scroll down to fit it.
  const [before] = useState(() => window.scrollY)
  useEffect(() => {
    const from = window.location.pathname
    if (window.scrollY !== 0) window.scrollTo(0, 0)
    if (mode === 'new') session.nameField.current?.focus({ preventScroll: true })
    else page.current?.focus({ preventScroll: true })
    return () => {
      if (before !== 0 && window.location.pathname === from) window.scrollTo(0, before)
    }
  }, [])

  return (
    <section ref={page} className="editor-page" aria-labelledby={titleId} tabIndex={-1}>
      <header className="page-head pushed-bar">
        <span className="bar-crumb" aria-hidden="true">
          Library
        </span>
        <h2 id={titleId} className="bar-title">
          {titles[mode]}
        </h2>
        <div className="bar-actions">
          <HistoryButtons session={session} className="btn btn-soft btn-small square" size={16} />
          <button type="button" className="btn btn-soft btn-small" onClick={requestClose} disabled={saving}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary btn-small" onClick={() => void session.submit()} disabled={saving || session.gate === 'invalidSteps'}>
            {saveLabel(saving)}
          </button>
        </div>
      </header>

      <EditorContent session={session} page />

      {selectedPath !== null && draft.selectedStep !== null && (
        <Inspector label="Step" title={`Step · ${stepTitle(draft, content)}`} onClose={() => change((copy) => copy.deselect())}>
          <p className="pane-note">{draft.placeText(selectedPath)}</p>
          <StepInspector draft={draft} content={content} ftpWatts={session.ftpWatts} onChange={change} inSheet />
        </Inspector>
      )}

      {session.discardAlert}
    </section>
  )
}

/**
 * The workout editor, as Hammy's: a full-screen sheet on a phone (a large card over the page on an iPad
 * in landscape) with Cancel and Save in its top bar, the name, the chart drawn to scale at the rider's FTP
 * with the summary that follows every change, and the steps, with Undo and Redo over them. Tapping a step
 * opens its details in a sheet on a phone; at regular widths they sit beside the steps. On a computer it
 * is a page with the step's details in the inspector. Nothing is saved until Save, and closing with
 * changes (Cancel, Escape, Back, going elsewhere) asks first.
 */
export function WorkoutEditor(props: EditorProps) {
  const session = useEditorSession(props)
  return useDesktop() ? <EditorPage session={session} /> : <EditorSheet session={session} />
}
