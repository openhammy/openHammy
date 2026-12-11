import {
  type EditorContent,
  type Step,
  type TargetField,
  type WorkoutDraft,
  aimTarget,
  aiming,
  durationRange,
  freed,
  durationText,
  nudgedDuration,
  nudgedTarget,
  parseDuration,
  parseTarget,
  pathKey,
  repeatTimesRange,
  roundHalfAway,
  settingSeconds,
  settingTarget,
  stepSeconds,
  switchingKind,
  zoneForRatio,
  zoneKeyTarget,
  zoneLine,
  roleTitle,
} from '@openhammy/domain'
import { SegmentedControl } from '../ui/controls/SegmentedControl'
import { Switch } from '../ui/controls/Switch'
import { Icon } from '../ui/Icon'
import { ZoneKeys } from './AddStep'
import { CommitField } from './fields'

type Change = (change: (draft: WorkoutDraft) => void) => void

const percentOf = (target: number): string => String(roundHalfAway(target * 100))

/** One target (a steady step's, or a ramp's start or end) as a percent of FTP and, with an FTP, as watts. */
export function TargetFields({
  step,
  field,
  title,
  ftpWatts,
  onSet,
}: {
  step: Step
  field: TargetField
  title: string
  ftpWatts: number | null
  onSet: (target: number, session: string) => void
}) {
  const target = step.type === 'steady' ? step.target : step.type === 'ramp' ? (field === 'end' ? step.to : step.from) : 0
  return (
    <div className="target-fields">
      <CommitField
        label={`${title} (% of FTP)`}
        value={percentOf(target)}
        suffix="%"
        parse={(text) => parseTarget(text, 'percent', ftpWatts)}
        onCommit={onSet}
        errorText="Enter 20 to 300%."
      />
      {ftpWatts !== null && (
        <CommitField
          label={`${title} (watts)`}
          value={String(roundHalfAway(target * ftpWatts))}
          suffix="W"
          parse={(text) => parseTarget(text, 'watts', ftpWatts)}
          onCommit={onSet}
          errorText={`Enter ${Math.trunc(ftpWatts / 5)} to ${ftpWatts * 3} W: 20 to 300% of your FTP.`}
        />
      )}
    </div>
  )
}

/** What the details of the selected step are called: its name, or its role ("Warm-up ramp"), or the repeat. */
export function stepTitle(draft: WorkoutDraft, content: EditorContent): string {
  const path = draft.selection
  const step = draft.selectedStep
  if (path === null || step === null) return 'Step'
  if (step.type === 'repeat') return `Repeat ×${step.times}`
  const row = content.rows.get(pathKey(path))
  return row === undefined ? 'Step' : (step.name ?? roleTitle(row))
}

/**
 * The selected step: its name, kind, duration and target, and what can be done with it. Beside the
 * steps at regular widths; on a phone it is the content of a sheet (`inSheet`), which carries its title.
 */
export function StepInspector({
  draft,
  content,
  ftpWatts,
  onChange,
  inSheet = false,
}: {
  draft: WorkoutDraft
  content: EditorContent
  ftpWatts: number | null
  onChange: Change
  inSheet?: boolean
}) {
  const path = draft.selection
  const step = draft.selectedStep
  if (path === null || step === null) return null
  const stepId = draft.id(path) ?? 0
  const set = (next: Step, session: string): void => onChange((copy) => void copy.replaceSelected(next, session))
  const canMoveUp = (() => {
    const copy = draft.clone()
    return copy.moveRow(path, -1)
  })()
  const canMoveDown = (() => {
    const copy = draft.clone()
    return copy.moveRow(path, 1)
  })()

  return (
    <section className={`inspector${inSheet ? ' in-sheet' : ''}`} aria-label="Step details">
      {!inSheet && (
        <header>
          <h3>{stepTitle(draft, content)}</h3>
          <p className="muted">{draft.placeText(path)}</p>
        </header>
      )}

      {step.type === 'repeat' ? (
        <div className="repeat-field">
          <span id={`times-${stepId}`}>Repeats</span>
          <div className="stepper" role="group" aria-labelledby={`times-${stepId}`}>
            <button
              type="button"
              className="icon-button"
              aria-label="Fewer repeats"
              disabled={step.times <= repeatTimesRange.min}
              onClick={() => onChange((copy) => void copy.setRepeatTimes(path, step.times - 1))}
            >
              −
            </button>
            <output aria-live="polite">×{step.times}</output>
            <button
              type="button"
              className="icon-button"
              aria-label="More repeats"
              disabled={step.times >= repeatTimesRange.max}
              onClick={() => onChange((copy) => void copy.setRepeatTimes(path, step.times + 1))}
            >
              +
            </button>
          </div>
          <button type="button" className="btn btn-soft btn-small" onClick={() => onChange((copy) => copy.ungroup(path))}>
            Ungroup
          </button>
        </div>
      ) : (
        <>
          <CommitField
            key={`name-${stepId}`}
            label="Name"
            value={step.name ?? ''}
            inputMode="text"
            className="wide"
            parse={(text) => text}
            onCommit={(text, session) => onChange((copy) => void copy.renameSelected(text, session))}
            errorText=""
          />
          <div className="kind-field">
            <span id={`kind-${stepId}`}>
              Type
            </span>
            <SegmentedControl
              labelledBy={`kind-${stepId}`}
              segments={[
                { value: 'steady', label: 'Steady' },
                { value: 'ramp', label: 'Ramp' },
              ]}
              value={step.type}
              onChange={(kind) => {
                const next = switchingKind(step, kind === 'ramp')
                if (next !== null) onChange((copy) => void copy.replaceSelected(next))
              }}
            />
          </div>
          {step.type === 'steady' && (
            <div className="free-field">
              <span id={`free-${stepId}`}>Free ride</span>
              <Switch label="Free ride" checked={step.free === true} onChange={(on) => onChange((copy) => void copy.replaceSelected(freed(step, on)))} />
              <p className="muted small">You set the resistance with the virtual gears. The target is only an aim.</p>
            </div>
          )}
          <div className="duration-field">
            <CommitField
              key={`duration-${stepId}`}
              label="Duration (mm:ss)"
              value={durationText(stepSeconds(step) ?? 0)}
              inputMode="text"
              parse={parseDuration}
              onCommit={(seconds, session) => set(settingSeconds(step, seconds), session)}
              errorText={`Enter ${durationText(durationRange.min)} to ${durationText(durationRange.max)}, with seconds under 60.`}
            />
            <div className="nudges">
              <button
                type="button"
                className="icon-button"
                aria-label="Shorter by 15 seconds"
                onClick={() => set(settingSeconds(step, nudgedDuration(stepSeconds(step) ?? 0, -1)), '')}
              >
                −15 s
              </button>
              <button
                type="button"
                className="icon-button"
                aria-label="Longer by 15 seconds"
                onClick={() => set(settingSeconds(step, nudgedDuration(stepSeconds(step) ?? 0, 1)), '')}
              >
                +15 s
              </button>
            </div>
          </div>
          {step.type === 'steady' ? (
            <TargetFields
              key={`target-${stepId}`}
              step={step}
              field="target"
              title={step.free === true ? 'Aim' : 'Target'}
              ftpWatts={ftpWatts}
              onSet={(target, session) => set(settingTarget(step, target, 'target'), session)}
            />
          ) : (
            <>
              <TargetFields
                key={`start-${stepId}`}
                step={step}
                field="start"
                title="Start"
                ftpWatts={ftpWatts}
                onSet={(target, session) => set(settingTarget(step, target, 'start'), session)}
              />
              <TargetFields
                key={`end-${stepId}`}
                step={step}
                field="end"
                title="End"
                ftpWatts={ftpWatts}
                onSet={(target, session) => set(settingTarget(step, target, 'end'), session)}
              />
            </>
          )}
          <div className="target-nudges">
            <button
              type="button"
              className="icon-button"
              aria-label="Lower the target by 1%"
              onClick={() => onChange((copy) => void copy.replaceSelected(nudgeStep(step, -1)))}
            >
              −1%
            </button>
            <button
              type="button"
              className="icon-button"
              aria-label="Raise the target by 1%"
              onClick={() => onChange((copy) => void copy.replaceSelected(nudgeStep(step, 1)))}
            >
              +1%
            </button>
          </div>
          <ZoneKeys selected={zoneForRatio(aimTarget(step) ?? 0)} ftpWatts={ftpWatts} onChoose={(zone) => onChange((copy) => void copy.replaceSelected(aiming(step, zoneKeyTarget(zone))))} />
          <p className="zone-line">{zoneLine(content, path)}</p>
        </>
      )}

      <div className="inspector-actions">
        <button type="button" className="btn btn-soft btn-small" disabled={!canMoveUp} onClick={() => onChange((copy) => void copy.moveRow(path, -1))}>
          <Icon name="up" size={18} /> Move up
        </button>
        <button type="button" className="btn btn-soft btn-small" disabled={!canMoveDown} onClick={() => onChange((copy) => void copy.moveRow(path, 1))}>
          <Icon name="down" size={18} /> Move down
        </button>
        <button type="button" className="btn btn-soft btn-small" onClick={() => onChange((copy) => copy.duplicate())}>
          <Icon name="copy" size={18} /> Duplicate
        </button>
        <button type="button" className="btn btn-soft btn-small danger" onClick={() =>
            onChange((copy) => {
              // The panel closes with its step rather than moving on to a neighbour.
              copy.delete()
              copy.deselect()
            })
          }
        >
          <Icon name="trash" size={18} /> Delete
        </button>
      </div>
    </section>
  )
}

/** The step with its target moved by `steps` whole percents (a ramp moves both ends). */
function nudgeStep(step: Step, steps: number): Step {
  switch (step.type) {
    case 'steady':
      return { ...step, target: nudgedTarget(step.target, steps) }
    case 'ramp':
      return { ...step, from: nudgedTarget(step.from, steps), to: nudgedTarget(step.to, steps) }
    case 'repeat':
      return step
  }
}
