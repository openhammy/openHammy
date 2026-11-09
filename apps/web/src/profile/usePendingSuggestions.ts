import { useEffect, useState } from 'react'
import { useRideHost } from '../ride/RideProvider'
import { type PendingSuggestion, findPendingSuggestions } from './pendingSuggestions'
import { useFtpSuggestions, useSuggestionsState } from './profile-context'

/** The rider's saved FTP test rides whose suggestion is still unanswered, newest first. Empty where riding isn't offered. */
export function usePendingSuggestions(): readonly PendingSuggestion[] {
  const host = useRideHost()
  const suggestions = useFtpSuggestions()
  const { status, decisions } = useSuggestionsState()
  const [pending, setPending] = useState<readonly PendingSuggestion[]>([])

  useEffect(() => {
    // Until the answers are known, a result already answered elsewhere would be offered again.
    if (host === null || status !== 'ready') {
      setPending([])
      return
    }
    let current = true
    findPendingSuggestions(host, suggestions.profileId, decisions).then(
      (found) => {
        if (current) setPending(found)
      },
      () => {
        if (current) setPending([])
      },
    )
    return () => {
      current = false
    }
  }, [host, suggestions, status, decisions])

  return pending
}
