import { useState } from 'react'
import {
  type Step,
  aimTarget,
  aiming,
  durationChoices,
  durationRange,
  durationText,
  freed,
  isFreeStep,
  keying,
  nudgingTarget,
  parseDuration,
  parseTarget,
  roundHalfAway,
  settingSeconds,
  stepSeconds,
  targetRange,
  targetWatts,
  zoneForRatio,
  zoneKeyTarget,
} from '@openhammy/domain'
import { Switch } from '../ui/controls/Switch'
import { DurationChips, FineTune, ZoneKeys } from './AddStep'
import { CommitField } from './fields'

/** The one value every step has, or null when they differ. */
function shared<T>(values: readonly T[]): T | null {
  const first = values[0]
  return first !== undefined && values.every((value) => value === first) ? first : null
}

/**
 * The panel while several steps are picked: their count, the zone keys, the length chips and the target
 * typed in % or watts, each applied to all of them as one change that one Undo puts back. Done ends the
 * selection.
 */
export function BulkStepPanel({ steps, ftpWatts, onEdit, onDone }: { steps: readonly Step[]; ftpWatts: number | null; onEdit: (apply: (step: Step) => Step, session?: string) => void; onDone: () => void }) {
  const [other, setOther] = useState(false)
  const [typing, setTyping] = useState(false)
  const targets = steps.flatMap((step) => aimTarget(step) ?? [])
  const lengths = steps.flatMap((step) => stepSeconds(step) ?? [])
  const zone = shared(targets.map(zoneForRatio))
  const seconds = shared(lengths)
  const target = shared(targets)
  const none = steps.length === 0
  const steady = steps.filter((step) => step.type === 'steady')
  const allFree = steady.length > 0 && steady.every(isFreeStep)
  const label = none ? 'Tap steps to select them' : `Set ${steps.length} ${steps.length === 1 ? 'step' : 'steps'} to`
  return (
    <section className="bulk-panel" aria-label="Selected steps" data-testid="bulk-panel">
      <div className="bulk-head">
        <h3 data-testid="bulk-title">{label}</h3>
        <span className="muted small">One undo puts all back</span>
      </div>
      <fieldset className="bulk-fields" disabled={none}>
        <ZoneKeys selected={zone} ftpWatts={ftpWatts} onChoose={(chosen) => onEdit((step) => aiming(step, zoneKeyTarget(chosen)))} />
        <div className="add-group">
          <span className="section-label">Length</span>
          <DurationChips selected={seconds !== null && durationChoices.includes(seconds) ? seconds : null} onChoose={(chosen) => onEdit((step) => settingSeconds(step, chosen))} onOther={() => setOther((open) => !open)} otherOpen={other} />
          {other && (
            <CommitField
              label="Length (mm:ss)"
              value={durationText(seconds ?? 300)}
              inputMode="text"
              parse={parseDuration}
              onCommit={(value, session) => onEdit((step) => settingSeconds(step, value), session)}
              errorText={`Enter ${durationText(durationRange.min)} to ${durationText(durationRange.max)}, with seconds under 60.`}
            />
          )}
        </div>
        {steady.length > 0 && (
          <div className="free-field">
            <span>Free ride</span>
            <Switch label="Free ride" checked={allFree} onChange={(on) => onEdit((step) => freed(step, on))} />
          </div>
        )}
        <FineTune
          label="Target"
          value={target === null ? 'Mixed' : `${roundHalfAway(target * 100)}%`}
          watts={ftpWatts !== null && target !== null ? `${roundHalfAway(targetWatts(target, ftpWatts))} W` : null}
          canDecrease
          canIncrease
          onNudge={(by) => onEdit((step) => nudgingTarget(step, by))}
          typing={typing}
          onToggleTyping={() => setTyping((open) => !open)}
        />
        {typing && (
          <div className="target-fields">
            <CommitField
              label="Target (% of FTP)"
              value={target === null ? '' : String(roundHalfAway(target * 100))}
              suffix="%"
              parse={(text) => parseTarget(text, 'percent', ftpWatts)}
              onCommit={(value, session) => onEdit((step) => keying(step, { kind: 'target', target: value }), session)}
              errorText={`Enter ${Math.round(targetRange.min * 100)} to ${Math.round(targetRange.max * 100)}%.`}
            />
            {ftpWatts !== null && (
              <CommitField
                label="Target (watts)"
                value={target === null ? '' : String(roundHalfAway(target * ftpWatts))}
                suffix="W"
                parse={(text) => parseTarget(text, 'watts', ftpWatts)}
                onCommit={(value, session) => onEdit((step) => keying(step, { kind: 'target', target: value }), session)}
                errorText={`Enter ${Math.trunc(ftpWatts / 5)} to ${ftpWatts * 3} W: 20 to 300% of your FTP.`}
              />
            )}
          </div>
        )}
      </fieldset>
      <button type="button" className="btn btn-primary" data-testid="bulk-done" onClick={onDone}>
        Done
      </button>
    </section>
  )
}
