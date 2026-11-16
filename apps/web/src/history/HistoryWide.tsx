import { useEffect, useRef } from 'react'
import type { Rider } from '@openhammy/domain'
import { settledRide, shownRide } from '@openhammy/domain/historySelection'
import { useSelection, withSelection } from '../nav/selection'
import { replaceAddress } from '../router'
import { Icon } from '../ui/Icon'
import { PhoneEmpty } from '../ui/PhoneParts'
import { SplitView } from '../ui/SplitView'
import type { RideList } from './backend'
import { describeHistoryError } from './errors'
import { Unreadable, Waiting } from './HistoryNotes'
import { HistoryPhone } from './HistoryPhone'
import { RideDetailPage } from './RideDetailPage'
import type { Loadable } from './useLoad'

/**
 * History on a wide screen (a computer, an iPad in landscape), as Hammy's iPad and Mac have it: the column is History's list (the month's
 * totals, its calendar, its rides as rows led by their profiles, and Training load), the pane is the ride chosen in it, the newest
 * until one is. The chosen ride is named in the address (`?ride=`); a ride's own address (`/history/<id>`) chooses it too. A deleted
 * ride gives its place to the next older one.
 */
export function HistoryWide({
  rider,
  state,
  retry,
  refresh,
  now,
  routedRide,
}: {
  rider: Rider
  state: Loadable<RideList>
  retry: () => void
  refresh: () => void
  now: Date
  routedRide: string | null
}) {
  const selection = useSelection('ride', true)
  const rides = state.status === 'loaded' ? state.value.rides : []
  // Newest first: the pane shows the most recent ride until one is chosen.
  const ids = [...rides].sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime()).map((ride) => ride.id)
  const selected = routedRide ?? selection.id
  const shown = shownRide(selected, ids)

  // A ride's own address opens History on it: the address becomes the list's with the ride chosen.
  useEffect(() => {
    if (routedRide !== null) replaceAddress(withSelection('/history', 'ride', routedRide))
  }, [routedRide])
  // The ride that was chosen is gone (deleted here, or on another device): the next older one takes its place.
  const before = useRef<readonly string[]>(ids)
  const key = ids.join('|')
  useEffect(() => {
    const old = before.current
    before.current = ids
    if (state.status !== 'loaded' || selection.id === null) return
    const next = settledRide(selection.id, old, ids)
    if (next !== selection.id) replaceAddress(withSelection('/history', 'ride', next))
    // `key` stands for the list of rides.
  }, [key])

  const column = (
    <>
      <header className="page-head history-bar">
        <h1>History</h1>
      </header>
      {state.status === 'loading' && (
        <p className="muted" role="status">
          Loading rides…
        </p>
      )}
      {state.status === 'failed' && (
        <section className="card" aria-label="Rides couldn't be loaded">
          <div className="empty-state" role="alert">
            <span className="icon-tile">
              <Icon name="history" />
            </span>
            <p>
              <b>Rides couldn&apos;t be loaded</b>
              {describeHistoryError(state.error)}
            </p>
            <button type="button" className="btn btn-primary btn-small" onClick={retry}>
              Try again
            </button>
          </div>
        </section>
      )}
      {state.status === 'loaded' && (
        <>
          <Waiting count={state.value.waiting} />
          {rides.length > 0 && <HistoryPhone rider={rider} rides={rides} now={now} column={{ shown, open: selection.select }} />}
          <Unreadable count={state.value.unreadable} />
        </>
      )}
    </>
  )
  const pane =
    shown !== null ? (
      <RideDetailPage key={shown} rider={rider} rideId={shown} embedded onDeleted={refresh} />
    ) : state.status === 'loaded' ? (
      <PhoneEmpty icon="history" title="No rides yet" href="/library" action="Ride something" testId="history-empty">
        Rides you record show here with their training load. Load is never estimated.
      </PhoneEmpty>
    ) : null
  return <SplitView label="History" paneLabel="Ride" column={column} pane={pane} />
}
