import { type LibraryWorkout, type OutlineRow, clock, freeRowDetail, freeRowTitle, isFreeEffort, openEndedTitle, repeatSummary, rowDepth, rowTitle, structureItems, targetShareText, targetWattsText, zoneName } from '@openhammy/domain'
import { zoneFill } from './ProfileChart'

const none = '–'

/**
 * A workout's steps as a table, as its page shows them on a computer: the block (each repeat followed by
 * its own steps one level deeper), its target as a share of FTP, the watts that is at the rider's FTP,
 * and its length. The watts have their column once any are known. A repeat's row sums up one pass.
 */
export function StructureTable({ workout, rows, ftpWatts, labelledBy }: { workout: LibraryWorkout; rows: readonly OutlineRow[]; ftpWatts: number | null; labelledBy: string }) {
  const items = structureItems(workout, rows)
  const withWatts = rows.some((row) => targetWattsText(row) !== null)
  return (
    <table className="data-table structure-table" aria-labelledby={labelledBy}>
      <thead>
        <tr>
          <th scope="col">Block</th>
          <th scope="col">Target</th>
          {withWatts && <th scope="col">{ftpWatts === null ? 'Power' : `Power at FTP ${ftpWatts} W`}</th>}
          <th scope="col" className="num">
            Time
          </th>
        </tr>
      </thead>
      <tbody>
        {items.map((item, index) => {
          if (item.kind === 'openEnded') {
            return (
              <tr key={`open-${index}`}>
                <th scope="row" colSpan={withWatts ? 4 : 3}>
                  <i className="bar" style={{ background: 'var(--label-3)' }} aria-hidden="true" />
                  {openEndedTitle}
                </th>
              </tr>
            )
          }
          const row = item.row
          const free = isFreeEffort(workout, row)
          const zone = row.target?.endZone ?? null
          const repeat = row.role.kind === 'repeat'
          return (
            <tr key={row.path.join('.')} data-depth={rowDepth(row)} className={repeat ? 'repeat' : undefined}>
              <th scope="row" style={{ '--depth': rowDepth(row) } as React.CSSProperties}>
                <i className="bar" style={{ background: row.target === null ? 'var(--label-3)' : zoneFill(zone) }} aria-hidden="true" />
                {free ? freeRowTitle(row) : rowTitle(row)}
                {zone !== null && !free && !repeat && <span className="sr-only"> {zoneName(zone)}</span>}
              </th>
              <td className="dim">{free ? freeRowDetail(row) : repeat ? repeatSummary(rows, row) : (targetShareText(row) ?? none)}</td>
              {withWatts && <td className="dim t">{free || repeat ? '' : (targetWattsText(row) ?? none)}</td>}
              <td className="num t">{clock(row.seconds)}</td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}
