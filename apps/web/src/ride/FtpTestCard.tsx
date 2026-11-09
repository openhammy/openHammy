import { currentFtp } from '@openhammy/domain'
import type { FtpSuggestionDecision, FtpTest, FtpTestOutcome, FtpTestSuggestion } from '@openhammy/ride/ftpTest'
import { ftpTestUnavailableText } from '@openhammy/ride/ftpTest'
import {
  ftpAcceptTitle,
  ftpAwaitsDecision,
  ftpDecidedWords,
  ftpNowText,
  ftpTestBasis,
  ftpTestHeading,
  ftpUnchangedText,
} from '@openhammy/ride/ftpTestResult'
import { useFtpSuggestions, useProfileState, useSuggestionsState, useSuggestionsStateIfAny } from '../profile/profile-context'
import { Button } from '../ui/controls/Button'
import { RideIcon } from './glyphs'
import styles from './ftpTestCard.module.css'

/** The answer to a ride's suggestion, in the app's words. */
function Decided({ decision }: { decision: FtpSuggestionDecision }) {
  const words = ftpDecidedWords(decision, undefined)
  return (
    <div data-testid="ftp-test-decided">
      <p className={`${styles.title} ${decision.choice === 'accepted' ? styles.accepted : ''}`}>
        <RideIcon name="check-circle" size={20} /> {words.title}
      </p>
      <p className={styles.text}>{words.note}</p>
    </div>
  )
}

/**
 * What an FTP test ride gave: the suggestion with the evidence behind it and Accept and Dismiss, the
 * rider's answer once there is one, or the reason there is no suggestion. FTP changes only when the
 * rider accepts. Used by Completion, and by Profile for a result still waiting.
 */
export function FtpTestCard({
  test,
  outcome,
  rideId,
  inset = false,
  testId = 'ftp-test-card',
}: {
  test: FtpTest
  outcome: FtpTestOutcome
  rideId: string
  /** Drawn on Profile's own card rather than on the grouped background. */
  inset?: boolean
  testId?: string
}) {
  const suggestions = useFtpSuggestions()
  const state = useSuggestionsState()
  const profile = useProfileState()
  const watts = currentFtp(profile.ftp)?.watts ?? null
  const decision = state.decisions.get(rideId)
  const failure = state.failures.get(rideId)
  const saving = state.saving.has(rideId)
  const className = `${styles.card} ${inset ? styles.inset : ''}`

  if (outcome.kind === 'unavailable') {
    return (
      <section className={className} aria-label={ftpTestHeading(test)} data-testid={testId}>
        <h3 className={styles.heading}>{ftpTestHeading(test)}</h3>
        <p className={styles.title}>No FTP suggested</p>
        <p className={styles.text} data-testid="ftp-test-none">
          {ftpTestUnavailableText(outcome.reason)}
        </p>
        <p className={styles.text}>{ftpUnchangedText(watts)}</p>
      </section>
    )
  }

  const { suggestion } = outcome
  return (
    <section className={className} aria-label={ftpTestHeading(test)} data-testid={testId}>
      <h3 className={styles.heading}>{ftpTestHeading(test)}</h3>
      {decision !== undefined ? (
        <Decided decision={decision} />
      ) : (
        <Suggestion
          suggestion={suggestion}
          watts={watts}
          saving={saving}
          unavailable={state.status === 'unavailable' ? state.error : null}
          failure={failure ?? null}
          onAccept={() => void suggestions.accept(suggestion, rideId)}
          onDismiss={() => void suggestions.dismiss(suggestion, rideId)}
          ready={state.status === 'ready'}
        />
      )}
    </section>
  )
}

function Suggestion({
  suggestion,
  watts,
  saving,
  unavailable,
  failure,
  ready,
  onAccept,
  onDismiss,
}: {
  suggestion: FtpTestSuggestion
  watts: number | null
  saving: boolean
  unavailable: string | null
  failure: string | null
  ready: boolean
  onAccept: () => void
  onDismiss: () => void
}) {
  const blocked = unavailable !== null
  return (
    <>
      <p className={styles.figure} data-testid="ftp-test-suggestion" aria-label={`Suggested FTP ${suggestion.watts} watts`}>
        <b>{suggestion.watts}</b>
        <span>W suggested</span>
      </p>
      <p className={styles.text}>{ftpTestBasis(suggestion)}</p>
      <p className={styles.text} data-testid="ftp-test-now">
        {ftpNowText(watts)}
      </p>
      {blocked && (
        <p className={styles.error} role="alert" data-testid="ftp-test-blocked">
          {unavailable}
        </p>
      )}
      {failure !== null && (
        <p className={styles.error} role="alert" data-testid="ftp-test-failure">
          {failure}
        </p>
      )}
      <div className={styles.actions}>
        <Button onClick={onAccept} disabled={saving || blocked || !ready} data-testid="ftp-test-accept">
          {ftpAcceptTitle(suggestion)}
        </Button>
        <Button variant="plain" onClick={onDismiss} disabled={saving || blocked || !ready} data-testid="ftp-test-dismiss">
          Dismiss
        </Button>
      </div>
      <p className={styles.waits}>Your FTP changes only if you use this result.</p>
    </>
  )
}

/** Whether Completion has to wait for the rider's answer to this ride's suggestion (the Swift `awaitsDecision`). */
export function useAwaitsDecision(rideId: string, outcome: FtpTestOutcome | undefined): boolean {
  const state = useSuggestionsStateIfAny()
  if (state === null) return false
  return ftpAwaitsDecision({
    outcome,
    // While the answers are still being read the rider can't answer yet, but will be able to: Done waits.
    canDecide: state.status !== 'unavailable',
    decision: state.decisions.get(rideId),
    saveFailure: state.failures.get(rideId),
  })
}
