/** Rides saved on this device that the server doesn't have yet. */
export function Waiting({ count }: { count: number }) {
  if (count === 0) return null
  return (
    <p className="muted small" role="status" data-testid="history-waiting">
      {count === 1
        ? '1 ride is saved on this device and waiting to upload. It shows here once openHammy can be reached.'
        : `${count} rides are saved on this device and waiting to upload. They show here once openHammy can be reached.`}
    </p>
  )
}

/** Rides written by a newer version of openHammy than this page understands. */
export function Unreadable({ count }: { count: number }) {
  if (count === 0) return null
  return (
    <p className="muted small" data-testid="history-unreadable">
      {count === 1
        ? '1 ride was saved by a newer version of openHammy than this page understands, so it is not shown.'
        : `${count} rides were saved by a newer version of openHammy than this page understands, so they are not shown.`}
    </p>
  )
}
