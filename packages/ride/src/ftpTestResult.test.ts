// The words of an FTP test ride's result (the Swift `FTPTestResult`), and when Completion waits for an answer.
import { describe, expect, it } from 'vitest'
import { FtpTest, type FtpSuggestionDecision, type FtpTestOutcome, type FtpTestSuggestion } from './ftpTest'
import { ftpAcceptTitle, ftpAwaitsDecision, ftpDecidedWords, ftpNowText, ftpTestBasis, ftpTestHeading, ftpUnchangedText } from './ftpTestResult'

const suggestion = (test: FtpTest, watts: number, measuredWatts: number): FtpTestSuggestion => ({ test, watts, measuredWatts, windowStart: 0, coverage: 1 })
const suggested: FtpTestOutcome = { kind: 'suggestion', suggestion: suggestion(FtpTest.ramp, 225, 300) }
const none: FtpTestOutcome = { kind: 'unavailable', reason: { kind: 'noPower' } }
const decision = (choice: 'accepted' | 'dismissed'): FtpSuggestionDecision => ({ rideId: 'r', choice, watts: 225, date: new Date(Date.UTC(2026, 9, 12, 12)), entryId: null })

describe('FTPTestResult', () => {
  it('headingNamesTheTest', () => {
    expect(ftpTestHeading(FtpTest.ramp)).toBe('FTP test · Ramp Test')
    expect(ftpTestHeading(FtpTest.ftpRamp)).toBe('FTP test · Ramp Test (FTP-based)')
    expect(ftpTestHeading(FtpTest.twentyMinute)).toBe('FTP test · 20-Minute Test')
  })

  it('basisStatesTheShareAndTheRecordedFigure', () => {
    expect(ftpTestBasis(suggestion(FtpTest.ramp, 225, 300))).toBe('75% of your best recorded minute, 300 W')
    expect(ftpTestBasis(suggestion(FtpTest.ftpRamp, 420, 560.4))).toBe('75% of your best recorded minute, 560 W')
    expect(ftpTestBasis(suggestion(FtpTest.twentyMinute, 285, 300))).toBe('95% of your recorded 20-minute average, 300 W')
  })

  it('currentFTPAcceptTitleAndUnchangedLine', () => {
    expect(ftpNowText(250)).toBe('Your FTP now: 250 W')
    expect(ftpNowText(null)).toBe('No FTP is entered yet.')
    expect(ftpAcceptTitle(suggestion(FtpTest.ramp, 225, 300))).toBe('Use 225 W as my FTP')
    expect(ftpUnchangedText(250)).toBe('Your FTP stays 250 W.')
    expect(ftpUnchangedText(null)).toBe('Your FTP is unchanged.')
  })

  it('decidedWordsSayWhatHappenedToTheFTP', () => {
    expect(ftpDecidedWords(decision('accepted'), 'en-GB')).toEqual({
      title: 'FTP set to 225 W from this ride',
      note: 'Added to your FTP history on 12 Oct 2026. Rides you saved earlier keep the FTP they were ridden with.',
    })
    expect(ftpDecidedWords(decision('dismissed'))).toEqual({ title: 'Dismissed · FTP unchanged', note: 'The suggestion of 225 W was not used.' })
  })

  it('completionWaitsOnlyForASuggestionTheRiderCanStillAnswer', () => {
    const base = { outcome: suggested, canDecide: true, decision: undefined, saveFailure: undefined }
    expect(ftpAwaitsDecision(base)).toBe(true)
    expect(ftpAwaitsDecision({ ...base, decision: decision('dismissed') })).toBe(false)
    expect(ftpAwaitsDecision({ ...base, canDecide: false })).toBe(false)
    expect(ftpAwaitsDecision({ ...base, saveFailure: 'The decision wasn’t saved' })).toBe(false)
    expect(ftpAwaitsDecision({ ...base, outcome: none })).toBe(false)
    expect(ftpAwaitsDecision({ ...base, outcome: undefined })).toBe(false)
  })
})
