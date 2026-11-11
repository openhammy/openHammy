import { MANUAL_WATTS } from '@openhammy/domain'
import { addSuggestion, pendingSuggestions, suggestionsSince } from '../ai/suggestions'
import { type Tool, ToolError, clean, currentFtpWatts, rider, riderOf, tool } from './tools'
import { words } from './writeTools'

// The one tool that touches FTP, and it does not change it: it leaves a suggestion on Profile for the rider to
// accept or dismiss, like the one an FTP test ride gives. FTP sets the targets ERG holds the trainer to, so a
// number only reaches it when the rider says yes. Nothing here writes an FTP entry.

export const MAXIMUM_REASON = 300
/** A suggestion further than this from the current FTP is more likely a mistake of units than a finding. */
const MAXIMUM_CHANGE = 0.4
const SUGGESTIONS_PER_DAY = 3
const DAY_MILLISECONDS = 24 * 60 * 60 * 1000

const suggestFtp = tool({
  name: 'suggest_ftp',
  title: 'Suggest an FTP',
  description:
    'Suggests a new FTP for a rider, with the reason. It does not change their FTP: the app shows the suggestion on their Profile as coming from an AI, and they accept or dismiss it. ' +
    'Only a rider who accepts gets the new number, and it sets their workout targets from then on, so base it on evidence (get_power_curve, get_rider_profile, their rides) and say what that is in the reason. ' +
    `A rider has one suggestion waiting at a time (asking again for the same watts returns it), at most ${SUGGESTIONS_PER_DAY} a day, and not further than 40% from the current FTP.`,
  creates: true,
  inputSchema: {
    type: 'object',
    properties: {
      rider,
      watts: { type: 'integer', minimum: MANUAL_WATTS.min, maximum: MANUAL_WATTS.max, description: 'The suggested FTP, in whole watts.' },
      reason: { type: 'string', minLength: 1, maxLength: MAXIMUM_REASON, description: 'One or two sentences the rider reads next to the suggestion: what you saw and why this number.' },
    },
    required: ['watts', 'reason'],
    additionalProperties: false,
  },
  run: (context, args) => {
    const profile = riderOf(context, args)
    const watts = args['watts']
    if (typeof watts !== 'number' || !Number.isInteger(watts) || watts < MANUAL_WATTS.min || watts > MANUAL_WATTS.max) {
      throw new ToolError(`watts must be a whole number from ${MANUAL_WATTS.min} to ${MANUAL_WATTS.max}.`)
    }
    const reason = words(args, 'reason', MAXIMUM_REASON)
    const current = currentFtpWatts(context, profile.id)
    if (current !== null) {
      if (watts === current) throw new ToolError(`${watts} W is the rider’s FTP already.`)
      if (Math.abs(watts - current) > current * MAXIMUM_CHANGE) throw new ToolError(`${watts} W is more than 40% away from the current FTP of ${current} W: check the number.`)
    }
    const answer = (created: boolean, suggested: { watts: number; reason: string; created_at: string }) => ({
      rider: { id: profile.id, name: clean(profile.name, 80) },
      created,
      suggestion: { watts: suggested.watts, reason: clean(suggested.reason, MAXIMUM_REASON), status: 'waiting for the rider', current_ftp_watts: current, suggested_at: suggested.created_at },
      note: 'The rider sees this on their Profile and decides. Their FTP does not change unless they accept.',
    })
    const waiting = pendingSuggestions(context.db, profile.id)
    const same = waiting.find((suggestion) => suggestion.watts === watts)
    if (same !== undefined) return { data: answer(false, same), riderId: profile.id, detail: `FTP suggestion ${watts} W was already waiting` }
    if (waiting.length > 0) throw new ToolError(`The rider already has a suggestion of ${waiting[0]!.watts} W waiting: they have to accept or dismiss it before another can be made.`)
    if (suggestionsSince(context.db, profile.id, new Date(context.now.getTime() - DAY_MILLISECONDS)) >= SUGGESTIONS_PER_DAY) {
      throw new ToolError(`${SUGGESTIONS_PER_DAY} FTP suggestions were made for this rider in the last day: wait until tomorrow.`)
    }
    const row = addSuggestion(context.db, context.now, profile.id, watts, reason)
    return { data: answer(true, row), riderId: profile.id, detail: `FTP suggestion ${watts} W${current === null ? '' : ` (now ${current} W)`}` }
  },
})

export const FTP_TOOLS: readonly Tool[] = [suggestFtp]
