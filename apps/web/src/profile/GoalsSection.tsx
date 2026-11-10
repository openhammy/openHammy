import { useEffect, useState } from 'react'
import { GOALS, goalsSummary } from '@openhammy/domain'
import { goalTint, rowTint } from '../ui/colors'
import { TileIcon } from '../ui/TileIcon'
import { Footnote, Status } from './parts'
import { useProfileState, useProfileStore } from './profile-context'

export const goalsTitle = 'What are you training for?'

/**
 * What the rider is training for, picked from the cards onboarding shows. They only choose what Today and the Library suggest; changing them never changes the Plan.
 * With `bare` the section has no title of its own: it is in the desktop's inspector, whose bar says it.
 */
export function GoalsSection({ bare = false }: { bare?: boolean } = {}) {
  const store = useProfileStore()
  const { details, saving } = useProfileState()
  const saved = details.goals.join(',')
  const [picked, setPicked] = useState<readonly string[]>(details.goals)

  // Goals changed elsewhere (another device, a merge) replace the picks that were not changed here.
  useEffect(() => {
    setPicked(saved === '' ? [] : saved.split(','))
  }, [saved])

  const changed = [...picked].sort().join(',') !== saved

  function toggle(key: string): void {
    setPicked((current) => (current.includes(key) ? current.filter((goal) => goal !== key) : [...current, key]))
  }

  return (
    <section className="card" aria-labelledby={bare ? undefined : 'goals-title'} aria-label={bare ? goalsTitle : undefined}>
      {!bare && (
        <div className="card-title">
          <TileIcon glyph="target" color={rowTint.goal} />
          <h2 id="goals-title">{goalsTitle}</h2>
        </div>
      )}
      <p className="muted">
        openHammy suggests collections and workouts for these on Today and in the Library. Changing them never changes your Plan.
      </p>
      <ul className="goal-grid" aria-label="Goals">
        {GOALS.map((goal) => {
          const on = picked.includes(goal.key)
          return (
            <li key={goal.key}>
              <button
                type="button"
                className="goal-card"
                aria-pressed={on}
                style={{ ['--goal' as string]: goalTint(goal.key) }}
                onClick={() => toggle(goal.key)}
              >
                <TileIcon glyph={goal.icon} color={goalTint(goal.key)} />
                <span>{goal.title}</span>
                {on && (
                  <svg className="goal-check" width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
                    <circle cx="12" cy="12" r="11" fill="currentColor" />
                    <path d="M7 12.5l3.5 3.5L17 9" fill="none" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                )}
              </button>
            </li>
          )
        })}
      </ul>
      <Status source="goals" />
      <div className="form-actions">
        <button type="button" className="btn btn-primary btn-small" disabled={!changed || saving} onClick={() => void store.setGoals(picked)}>
          Save goals
        </button>
        <span className="muted" data-testid="goals-summary">
          {goalsSummary(details.goals)}
        </span>
      </div>
      <Footnote>Goals are kept with this rider and synced to your account.</Footnote>
    </section>
  )
}
