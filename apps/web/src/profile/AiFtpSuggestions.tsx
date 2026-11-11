import { currentFtp } from '@openhammy/domain'
import { ftpNowText } from '@openhammy/ride/ftpTestResult'
import styles from '../ride/ftpTestCard.module.css'
import { Button } from '../ui/controls/Button'
import { useFtpSuggestions, useProfileState, useSuggestionsState } from './profile-context'

/**
 * The FTPs an AI app suggested that the rider has not answered, each with its reason and Accept and Dismiss,
 * like an FTP test's result. The suggestion is the AI's and nothing has checked it: FTP sets the targets ERG
 * holds the trainer to, so it changes only if the rider accepts. Answered like a test ride's, under the suggestion's id.
 */
export function AiFtpSuggestions() {
  const suggestions = useFtpSuggestions()
  const state = useSuggestionsState()
  const profile = useProfileState()
  const watts = currentFtp(profile.ftp)?.watts ?? null
  const waiting = state.aiSuggestions.filter((suggestion) => !state.decisions.has(suggestion.id))
  if (waiting.length === 0) return null
  const blocked = state.status === 'unavailable' ? state.error : null

  return (
    <>
      {waiting.map((suggestion) => {
        const saving = state.saving.has(suggestion.id)
        const failure = state.failures.get(suggestion.id) ?? null
        return (
          <section key={suggestion.id} className={`${styles.card} ${styles.inset}`} aria-label="FTP suggested by an AI" data-testid="ai-ftp-suggestion">
            <h3 className={styles.heading}>Suggested by an AI app</h3>
            <p className={styles.figure} aria-label={`Suggested FTP ${suggestion.watts} watts`}>
              <b>{suggestion.watts}</b>
              <span>W suggested</span>
            </p>
            <p className={styles.text} data-testid="ai-ftp-reason">
              {suggestion.reason}
            </p>
            <p className={styles.text}>{ftpNowText(watts)}</p>
            {blocked !== null && (
              <p className={styles.error} role="alert">
                {blocked}
              </p>
            )}
            {failure !== null && (
              <p className={styles.error} role="alert">
                {failure}
              </p>
            )}
            <div className={styles.actions}>
              <Button onClick={() => void suggestions.accept(suggestion, suggestion.id)} disabled={saving || blocked !== null || state.status !== 'ready'}>
                Use {suggestion.watts} W as my FTP
              </Button>
              <Button variant="plain" onClick={() => void suggestions.dismiss(suggestion, suggestion.id)} disabled={saving || blocked !== null || state.status !== 'ready'}>
                Dismiss
              </Button>
            </div>
            <p className={styles.waits}>Your FTP changes only if you use this. An AI app suggested it and openHammy has not checked it.</p>
          </section>
        )
      })}
    </>
  )
}
