import { useState } from 'react'
import {
  type AddStepForm,
  type EditorValue,
  type Step,
  chipText,
  durationChoices,
  durationRange,
  durationText,
  formApply,
  formIsFree,
  formIsRamp,
  formSetFree,
  formNudgeTarget,
  formSeconds,
  formSetRamp,
  formSetSeconds,
  formSetZone,
  formTargetField,
  formTargetText,
  formWattsText,
  formZone,
  parseDuration,
  repeatTimesRange,
  targetRange,
  zoneKeyWattsText,
  zoneKeys,
  zoneRowTitle,
  aimTarget,
} from '@openhammy/domain'
import { SegmentedControl } from '../ui/controls/SegmentedControl'
import { CommitField } from './fields'
import { zoneFill } from './ProfileChart'
import { TargetFields } from './StepInspector'

// What Add step and Add repeat open (a sheet on a phone, a card on the button on a wider window), and
// the keys the step's details and several selected steps share: the seven zone keys and the length chips.

/**
 * Seven keys, Z1 to Z7, each in its zone's colour with its target ("100%") and, with an FTP, its watts:
 * one press sets a step to the zone. `selected` is the zone shown as chosen, if any.
 */
export function ZoneKeys({ selected, ftpWatts, onChoose, label = 'Zone' }: { selected: number | null; ftpWatts: number | null; onChoose: (zone: number) => void; label?: string }) {
  return (
    <div className="zone-keys" role="group" aria-label={label}>
      {zoneKeys().map((key) => {
        const watts = zoneKeyWattsText(key, ftpWatts)
        return (
          <button
            key={key.zone}
            type="button"
            className={`zone-key${selected === key.zone ? ' on' : ''}`}
            style={{ background: zoneFill(key.zone) }}
            aria-pressed={selected === key.zone}
            aria-label={watts === null ? key.spokenName : `${key.spokenName}, ${watts}`}
            data-zone={key.zone}
            onClick={() => onChoose(key.zone)}
          >
            <b>{key.title}</b>
            <span>{key.percentText}</span>
            {watts !== null && <span className="watts">{watts}</span>}
          </button>
        )
      })}
    </div>
  )
}

/** The length chips (1′ 3′ 5′ 8′ 10′ 20′), the chosen one filled, and a last chip that asks for any other length. */
export function DurationChips({ selected, onChoose, onOther, otherOpen = false }: { selected: number | null; onChoose: (seconds: number) => void; onOther: () => void; otherOpen?: boolean }) {
  return (
    <div className="duration-chips" role="group" aria-label="Length">
      {durationChoices.map((seconds) => (
        <button key={seconds} type="button" className={`chip${selected === seconds ? ' on' : ''}`} aria-pressed={selected === seconds} aria-label={`${Math.trunc(seconds / 60)} minutes`} data-seconds={seconds} onClick={() => onChoose(seconds)}>
          {chipText(seconds)}
        </button>
      ))}
      <button type="button" className={`chip${otherOpen ? ' on' : ''}`} aria-label="Other length" aria-expanded={otherOpen} onClick={onOther}>
        …
      </button>
    </div>
  )
}

/** The length typed as mm:ss, for a length no chip has. */
function OtherLength({ seconds, onSet }: { seconds: number; onSet: (seconds: number) => void }) {
  return (
    <CommitField
      label="Length (mm:ss)"
      value={durationText(seconds)}
      inputMode="text"
      parse={parseDuration}
      onCommit={(value) => onSet(value)}
      errorText={`Enter ${durationText(durationRange.min)} to ${durationText(durationRange.max)}, with seconds under 60.`}
    />
  )
}

/** "Target" with − value +, the value pressed to type it in % of FTP or watts, and the watts at the rider's FTP under it. */
export function FineTune({ value, watts, canDecrease, canIncrease, onNudge, typing, onToggleTyping, label }: { value: string; watts: string | null; canDecrease: boolean; canIncrease: boolean; onNudge: (steps: number) => void; typing: boolean; onToggleTyping: () => void; label: string }) {
  return (
    <div className="fine-tune">
      <div className="fine-tune-text">
        <span>Fine-tune</span>
        <span className="muted small">{watts === null ? 'Press the value to type it' : `${watts} · press the value to type % or W`}</span>
      </div>
      <div className="stepper" role="group" aria-label={label}>
        <button type="button" className="icon-button" aria-label={`Lower the ${label.toLowerCase()} by 1%`} disabled={!canDecrease} onClick={() => onNudge(-1)}>
          −
        </button>
        <button type="button" className="fine-tune-value t" aria-label={`${label}: ${value}`} aria-expanded={typing} onClick={onToggleTyping}>
          {value}
        </button>
        <button type="button" className="icon-button" aria-label={`Raise the ${label.toLowerCase()} by 1%`} disabled={!canIncrease} onClick={() => onNudge(1)}>
          +
        </button>
      </div>
    </div>
  )
}

/** Add repeat's choices beyond its step: how many times, and whether it repeats the selected step instead of a new one. */
export interface AddRepeatChoice {
  readonly times: number
  readonly wrapsSelected: boolean
}

/**
 * The choices of Add step and Add repeat: Steady or Ramp, a length, a zone and a fine-tuned target, then
 * Add (which closes it) or, for Add step only, Add another (which keeps it open for the next one). Add
 * repeat also asks how many times and, with a step selected, can repeat that step instead.
 */
export function AddStepPanel({
  form,
  onForm,
  repeat,
  onRepeat,
  canWrap = false,
  ftpWatts,
  onAdd,
}: {
  form: AddStepForm
  onForm: (form: AddStepForm) => void
  /** Add repeat's choices; undefined for Add step. */
  repeat?: AddRepeatChoice | undefined
  onRepeat?: ((choice: AddRepeatChoice) => void) | undefined
  /** Whether Add repeat can repeat the selected step. */
  canWrap?: boolean
  ftpWatts: number | null
  /** Inserts the step; `another` keeps the panel open. */
  onAdd: (another: boolean) => void
}) {
  const [other, setOther] = useState(false)
  const [typing, setTyping] = useState(false)
  const wraps = canWrap && repeat?.wrapsSelected === true
  const ramp = formIsRamp(form)
  const free = formIsFree(form)
  const seconds = formSeconds(form)
  const aimed = aimTarget(form.step) ?? 0
  const prefix = repeat === undefined ? 'add-step' : 'add-repeat'
  const apply = (value: EditorValue): void => onForm(formApply(form, value))

  return (
    <div className="add-step" data-testid={`${prefix}-panel`}>
      <div className="add-step-choices">
        {repeat !== undefined && onRepeat !== undefined && (
          <>
            {canWrap && (
              <SegmentedControl
                label="Repeat"
                segments={[
                  { value: 'new', label: 'New step' },
                  { value: 'selected', label: 'Selected step' },
                ]}
                value={repeat.wrapsSelected ? 'selected' : 'new'}
                onChange={(value) => onRepeat({ ...repeat, wrapsSelected: value === 'selected' })}
              />
            )}
            <div className="add-row-line">
              <span className="section-label">Repetitions</span>
              <div className="stepper" role="group" aria-label="Repetitions">
                <button type="button" className="icon-button" aria-label="Fewer repetitions" disabled={repeat.times <= repeatTimesRange.min} onClick={() => onRepeat({ ...repeat, times: repeat.times - 1 })}>
                  −
                </button>
                <output aria-live="polite" data-testid="add-repeat-times-value">
                  ×{repeat.times}
                </output>
                <button type="button" className="icon-button" aria-label="More repetitions" disabled={repeat.times >= repeatTimesRange.max} onClick={() => onRepeat({ ...repeat, times: repeat.times + 1 })}>
                  +
                </button>
              </div>
            </div>
          </>
        )}
        {!wraps && (
          <>
            <SegmentedControl
              label="Step type"
              segments={[
                { value: 'steady', label: 'Steady' },
                { value: 'ramp', label: 'Ramp' },
                { value: 'free', label: 'Free ride' },
              ]}
              value={ramp ? 'ramp' : free ? 'free' : 'steady'}
              onChange={(kind) => onForm(kind === 'free' ? formSetFree(form, true) : formSetFree(formSetRamp(form, kind === 'ramp'), false))}
            />
            <div className="add-group">
              <div className="add-row-line">
                <span className="section-label">Length</span>
                <span className="muted small t" data-testid={`${prefix}-duration`}>
                  {durationText(seconds)}
                </span>
              </div>
              <DurationChips selected={durationChoices.includes(seconds) ? seconds : null} onChoose={(value) => onForm(formSetSeconds(form, value))} onOther={() => setOther((open) => !open)} otherOpen={other} />
              {other && <OtherLength seconds={seconds} onSet={(value) => apply({ kind: 'seconds', seconds: value })} />}
            </div>
            <div className="add-group">
              <div className="add-row-line">
                <span className="section-label">{ramp ? 'Zone · ramp ends in it' : free ? 'Aim · zone' : 'Zone'}</span>
                <span className="muted small">{zoneRowTitle(formZone(form))}</span>
              </div>
              <ZoneKeys selected={formZone(form)} ftpWatts={ftpWatts} onChoose={(zone) => onForm(formSetZone(form, zone))} />
            </div>
            <FineTune
              label={ramp ? 'End' : free ? 'Aim' : 'Target'}
              value={formTargetText(form)}
              watts={formWattsText(form, ftpWatts)}
              canDecrease={aimed > targetRange.min}
              canIncrease={aimed < targetRange.max}
              onNudge={(steps) => onForm(formNudgeTarget(form, steps))}
              typing={typing}
              onToggleTyping={() => setTyping((open) => !open)}
            />
            {typing && (
              <TargetFields
                key={formTargetField(form)}
                step={form.step as Step}
                field={formTargetField(form)}
                title={ramp ? 'End' : free ? 'Aim' : 'Target'}
                ftpWatts={ftpWatts}
                onSet={(target) => apply({ kind: 'target', target })}
              />
            )}
          </>
        )}
      </div>
      <div className="add-buttons">
        {/* Add another is Add step's alone: one repeat at a time reads more clearly. */}
        {repeat === undefined && (
          <button type="button" className="btn btn-gray" data-testid="add-step-another" onClick={() => onAdd(true)}>
            Add another
          </button>
        )}
        <button type="button" className="btn btn-primary" data-testid={`${prefix}-add`} data-autofocus="" onClick={() => onAdd(false)}>
          Add
        </button>
      </div>
    </div>
  )
}
