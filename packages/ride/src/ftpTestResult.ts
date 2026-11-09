// What a rider reads about an FTP test ride's result, ported from the Swift `FTPTestResult` in
// CompletionPresentation.swift: the heading, the basis of the suggestion, the buttons, the line after
// an answer and the rule for when Completion waits for one. It only words what `evaluateFtpTest`
// worked out; nothing here changes an FTP.

import { roundHalfAway } from '@openhammy/domain/format'
import { type FtpSuggestionDecision, type FtpTest, type FtpTestOutcome, type FtpTestSuggestion } from './ftpTest'

/** "FTP test · Ramp Test". */
export function ftpTestHeading(test: FtpTest): string {
  return `FTP test · ${test.name}`
}

/** "75% of your best recorded minute, 300 W". */
export function ftpTestBasis(suggestion: FtpTestSuggestion): string {
  const measured = roundHalfAway(suggestion.measuredWatts)
  return suggestion.test.kind === 'twentyMinute'
    ? `95% of your recorded 20-minute average, ${measured} W`
    : `75% of your best recorded minute, ${measured} W`
}

/** "Your FTP now: 250 W", or "No FTP is entered yet.". */
export function ftpNowText(watts: number | null): string {
  return watts === null ? 'No FTP is entered yet.' : `Your FTP now: ${watts} W`
}

/** The accept button: "Use 225 W as my FTP". */
export function ftpAcceptTitle(suggestion: FtpTestSuggestion): string {
  return `Use ${suggestion.watts} W as my FTP`
}

/** Under a result with no suggestion: "Your FTP stays 250 W.", or "Your FTP is unchanged.". */
export function ftpUnchangedText(watts: number | null): string {
  return watts === null ? 'Your FTP is unchanged.' : `Your FTP stays ${watts} W.`
}

/** The decision's line and its footnote (`decided`). `locale` formats the date. */
export function ftpDecidedWords(decision: Pick<FtpSuggestionDecision, 'choice' | 'watts' | 'date'>, locale?: string): { title: string; note: string } {
  if (decision.choice === 'accepted') {
    const day = decision.date.toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' })
    return {
      title: `FTP set to ${decision.watts} W from this ride`,
      note: `Added to your FTP history on ${day}. Rides you saved earlier keep the FTP they were ridden with.`,
    }
  }
  return { title: 'Dismissed · FTP unchanged', note: `The suggestion of ${decision.watts} W was not used.` }
}

/**
 * Whether the result still waits for an answer the rider can actually give: Completion's Done waits
 * for it, unless answers can't be recorded at all or saving the last one failed.
 */
export function ftpAwaitsDecision(args: {
  readonly outcome: FtpTestOutcome | undefined
  readonly canDecide: boolean
  readonly decision: FtpSuggestionDecision | undefined
  readonly saveFailure: string | undefined
}): boolean {
  if (args.saveFailure !== undefined || !args.canDecide || args.outcome?.kind !== 'suggestion') return false
  return args.decision === undefined
}
